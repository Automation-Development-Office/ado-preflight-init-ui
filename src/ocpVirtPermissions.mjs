/**
 * "Verify create permissions" for the OpenShift Virt VM form (server side).
 *
 * This is the one place Preflight sends a POST to the cluster, and only on an
 * explicit click. It asks the API server whether the connection's identity may
 * perform each action the existing provisioning automation performs, by sending
 * SelfSubjectAccessReview requests. The API server answers and discards each
 * review. Nothing is created or changed.
 *
 * The permission list comes from what the provisioning automation does:
 *   ocp_namespace      reads the namespace, creates it when missing
 *   ocp_virtualization looks up and creates the VirtualMachine, looks up the
 *                      network attachment (bridge) and creates it when missing,
 *                      and the VM clones its root disk from a DataSource, which
 *                      CDI authorizes with `datavolumes/source` create in the
 *                      boot image namespace
 *   self-service       reads the quota and limit ranges (read-only, optional)
 *
 * Results are conservative. Only an explicit `allowed: true` is Allowed. A
 * denial and "could not be evaluated" are never shown as allowed.
 *
 * Text in results is fixed. Reasons never repeat cluster messages.
 */

import { PERMISSION_STATE, cleanNamespaceList } from './ocpVirtResourceStates.mjs';
import { DEFAULT_OS_IMAGES_NAMESPACE } from './ocpVirtDiscovery.mjs';
import { ERROR_KIND, buildSsarBody } from './ocpApiTransport.mjs';

export const MAX_PERMISSION_NAMESPACES = 5;

/**
 * @param {{ namespace: string, sourceNamespace?: string, networkMode?: string,
 *   namespaceExists?: boolean|null }} input
 *   namespaceExists: true = it exists (create is not needed), false = it does not,
 *   null = could not tell.
 */
export function requiredVmPermissions({
  namespace,
  sourceNamespace = DEFAULT_OS_IMAGES_NAMESPACE,
  networkMode = 'bridge',
  namespaceExists = null
}) {
  const mode = String(networkMode || '').toLowerCase();
  const bridged = mode === 'bridge' || mode === 'multus';
  const checks = [
    {
      id: 'namespace-get',
      label: 'Read the namespace',
      why: 'The namespace step looks the namespace up first.',
      requirement: 'required',
      verb: 'get', group: '', resource: 'namespaces', name: namespace
    },
    {
      id: 'namespace-create',
      label: 'Create the namespace if it is missing',
      why: namespaceExists === true
        ? 'The namespace already exists, so it is not created.'
        : 'The namespace step creates the namespace when it does not exist.',
      requirement: namespaceExists === true
        ? 'not_needed'
        : (namespaceExists === false ? 'required' : 'if_namespace_missing'),
      verb: 'create', group: '', resource: 'namespaces'
    },
    {
      id: 'vm-get',
      label: 'Look up an existing virtual machine',
      why: 'The VM step checks whether the VM already exists before creating it.',
      requirement: 'required',
      verb: 'get', group: 'kubevirt.io', resource: 'virtualmachines', namespace
    },
    {
      id: 'vm-create',
      label: 'Create the virtual machine',
      why: 'The VM step creates the VirtualMachine.',
      requirement: 'required',
      verb: 'create', group: 'kubevirt.io', resource: 'virtualmachines', namespace
    },
    {
      id: 'boot-image-clone',
      label: 'Clone the boot image into the VM disk',
      why: `CDI checks this in ${sourceNamespace} when the VM clones its root disk from a DataSource.`,
      requirement: 'required',
      verb: 'create', group: 'cdi.kubevirt.io', resource: 'datavolumes', subresource: 'source',
      namespace: sourceNamespace
    }
  ];
  if (bridged) {
    checks.push(
      {
        id: 'network-attachment-get',
        label: 'Look up the network attachment',
        why: 'Bridge networking looks the attachment up in the VM namespace first.',
        requirement: 'required',
        verb: 'get', group: 'k8s.cni.cncf.io', resource: 'network-attachment-definitions', namespace
      },
      {
        id: 'network-attachment-create',
        label: 'Create the network attachment if it is missing',
        why: 'Only used when the attachment does not already exist in the VM namespace.',
        requirement: 'optional',
        verb: 'create', group: 'k8s.cni.cncf.io', resource: 'network-attachment-definitions', namespace
      }
    );
  }
  checks.push(
    {
      id: 'quota-read',
      label: 'Read resource quotas',
      why: 'Optional. The Self Service pre-check skips itself when quotas cannot be read.',
      requirement: 'optional',
      verb: 'list', group: '', resource: 'resourcequotas', namespace
    },
    {
      id: 'limitrange-read',
      label: 'Read limit ranges',
      why: 'Optional. Used only to report limits.',
      requirement: 'optional',
      verb: 'list', group: '', resource: 'limitranges', namespace
    }
  );
  return checks;
}

/** One SelfSubjectAccessReview answer to Allowed, Denied or Unable to verify. Conservative. */
export function interpretAccessReview(response) {
  if (!response || !response.ok) {
    const kind = response?.kind;
    let reason = 'The permission could not be evaluated.';
    if (kind === ERROR_KIND.UNAUTHORIZED) reason = 'Authentication failed: the token was rejected.';
    else if (kind === ERROR_KIND.FORBIDDEN) reason = 'The identity is not allowed to run access reviews.';
    else if (kind === ERROR_KIND.TIMEOUT || kind === ERROR_KIND.NETWORK || kind === ERROR_KIND.TLS) {
      reason = 'The OpenShift API could not be reached.';
    }
    return { state: PERMISSION_STATE.UNABLE, reason };
  }
  const status = response.body?.status;
  if (status?.denied === true) {
    return { state: PERMISSION_STATE.DENIED, reason: 'The cluster explicitly denies this action for the identity.' };
  }
  if (status?.allowed === true) return { state: PERMISSION_STATE.ALLOWED, reason: '' };
  if (status?.allowed === false && !status?.evaluationError) {
    return { state: PERMISSION_STATE.DENIED, reason: 'The cluster did not allow this action for the identity.' };
  }
  return { state: PERMISSION_STATE.UNABLE, reason: 'The cluster could not evaluate this permission.' };
}

/**
 * Overall answer for one namespace from its checks. Allowed only when every
 * required check is Allowed and nothing conditional is in doubt.
 */
export function summarizePermissions(checks) {
  const of = (requirement) => checks.filter((check) => check.requirement === requirement);
  const required = of('required');
  const conditional = of('if_namespace_missing');
  if (required.some((check) => check.state === PERMISSION_STATE.DENIED)) return PERMISSION_STATE.DENIED;
  if (required.some((check) => check.state !== PERMISSION_STATE.ALLOWED)) return PERMISSION_STATE.UNABLE;
  // The namespace may or may not need creating and we could not tell: a denied or
  // unverified create means we cannot say the run would work.
  if (conditional.some((check) => check.state !== PERMISSION_STATE.ALLOWED)) return PERMISSION_STATE.UNABLE;
  return PERMISSION_STATE.ALLOWED;
}

async function readIdentity(get) {
  const response = await get('/apis/user.openshift.io/v1/users/~');
  if (response.ok && typeof response.body?.metadata?.name === 'string' && response.body.metadata.name) {
    return { state: 'known', username: response.body.metadata.name };
  }
  return { state: 'unknown', username: null };
}

async function namespaceExists(get, namespace) {
  const response = await get(`/api/v1/namespaces/${encodeURIComponent(namespace)}`);
  if (response.ok) return true;
  return response.kind === ERROR_KIND.NOT_FOUND ? false : null;
}

/**
 * @param {{ get: Function, selfSubjectAccessReview: Function, namespaces: string[],
 *   sourceNamespace?: string, networkMode?: string, now?: () => Date }} options
 *   `namespaces` is the explicit list from the click: the selected namespace plus
 *   any the user added. Nothing is checked across discovered namespaces.
 */
export async function runPermissionVerification({
  get,
  selfSubjectAccessReview,
  namespaces,
  sourceNamespace = DEFAULT_OS_IMAGES_NAMESPACE,
  networkMode = 'bridge',
  now = () => new Date()
}) {
  const selected = cleanNamespaceList(namespaces, MAX_PERMISSION_NAMESPACES);
  const source = String(sourceNamespace || '').trim() || DEFAULT_OS_IMAGES_NAMESPACE;
  let requests = 0;
  const review = async (check) => {
    requests += 1;
    return selfSubjectAccessReview(buildSsarBody(check));
  };

  const identity = await readIdentity(get);
  const results = await Promise.all(selected.map(async (namespace) => {
    const exists = await namespaceExists(get, namespace);
    const planned = requiredVmPermissions({ namespace, sourceNamespace: source, networkMode, namespaceExists: exists });
    const checks = await Promise.all(planned.map(async (check) => {
      const base = {
        id: check.id,
        label: check.label,
        why: check.why,
        requirement: check.requirement,
        verb: check.verb,
        group: check.group,
        resource: check.resource,
        ...(check.subresource ? { subresource: check.subresource } : {}),
        ...(check.namespace ? { namespace: check.namespace } : {})
      };
      if (check.requirement === 'not_needed') {
        return { ...base, state: PERMISSION_STATE.NOT_NEEDED, reason: '' };
      }
      return { ...base, ...interpretAccessReview(await review(check)) };
    }));
    return {
      namespace,
      namespaceExists: exists,
      overall: summarizePermissions(checks),
      checks
    };
  }));

  return {
    kind: 'permission-verification',
    method: 'SelfSubjectAccessReview',
    // Reviews are answered and discarded by the API server.
    persistent: false,
    identity,
    sourceNamespace: source,
    networkMode: String(networkMode || ''),
    checkedAt: now().toISOString(),
    requestCount: requests,
    namespaces: results
  };
}
