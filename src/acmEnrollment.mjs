/**
 * ACM enrollment for Option B (Agent-Based Installer + AutoShift): planning, read-only
 * prerequisites and simulation. Milestone 3A, Phase 1.
 *
 * Nothing here enrolls a cluster. This module is pure: no network, no file, no process,
 * no clock, no randomness. The server does the read-only GETs (src/hubDiscovery.mjs and
 * `enrollmentProbePaths` below) and hands the answers in. A plan is built from those
 * answers and the form, is deterministic and serializable, and holds no credential: the
 * import credential is not a field anywhere in this phase, so there is nothing to leak.
 *
 * Ownership (decided for 3A):
 *   ADO         installs and upgrades ACM and OpenShift GitOps, and their foundation.
 *   Enrollment  (this design, a later phase) creates the ManagedCluster and what ACM needs
 *               to import it, once, and then stops.
 *   AutoShift   owns GitOps Applications, policies, placements and cluster configuration
 *               after enrollment. Enrollment never writes any of those, and ADO must not
 *               reapply them.
 *
 * Four prerequisite states, kept apart because the fix differs:
 *   ready        verified (or attested by a person, and labelled so) and met
 *   blocked      verified and NOT met
 *   unknown      could not be read, or cannot be read by Preflight. Never treated as ready.
 *   unsupported  the selected mechanism is not supported by what was discovered.
 *               There is no automatic fallback to the other import method.
 */

import { HUB_FACTS, compareMinor, isSafePathName, resolveHubConnection } from './hubDiscovery.mjs';
import {
  AUTOSHIFT_PROFILES,
  INSTALL_METHOD_AGENT,
  INSTALL_METHOD_AGENT_AUTOSHIFT,
  INSTALL_METHOD_AUTOSHIFT,
  disconnectedState,
  installMethodOf,
  normalizeAutoshift
} from './openshiftInstallMethods.mjs';
import { coverageFromForm, profileInheritance, profileInheritanceMessages } from './autoshiftProfileDefaults.mjs';
import { scanForSecrets } from './secretGuard.mjs';

// ---- what was verified, and where -------------------------------------------------------

/**
 * Facts about ACM-native import. Each one names where it came from. Nothing is here that
 * was not read from the documentation or the API types listed in `sources`; what could not
 * be confirmed is in `notVerified` and is not used to make a decision.
 */
export const ACM_IMPORT_FACTS = Object.freeze({
  reviewedOn: '2026-11-25',
  /** The oldest ACM release whose documentation was reviewed (multicluster engine 2.0). */
  documentedFromAcm: '2.5',
  /** The newest ACM release whose documentation was reviewed, and the one AutoShift pins. */
  reviewedThroughAcm: '2.17',
  importController: Object.freeze({
    namespace: 'multicluster-engine',
    podSelector: 'app=managedcluster-import-controller-v2',
    source: 'S3'
  }),
  managedCluster: Object.freeze({
    apiVersion: 'cluster.open-cluster-management.io/v1',
    kind: 'ManagedCluster',
    group: 'cluster.open-cluster-management.io',
    resource: 'managedclusters',
    hubAcceptsClient: true,
    namespaceLabel: 'cluster.open-cluster-management.io/managedCluster',
    clusterSetLabel: HUB_FACTS.clusterSetLabel,
    source: 'S1, S2, S4'
  }),
  klusterletAddonConfig: Object.freeze({
    apiVersion: 'agent.open-cluster-management.io/v1',
    kind: 'KlusterletAddonConfig',
    group: 'agent.open-cluster-management.io',
    resource: 'klusteletaddonconfigs',
    source: 'S2'
  }),
  autoImportSecret: Object.freeze({
    name: 'auto-import-secret',
    type: 'Opaque',
    /** Two documented forms. A form uses exactly one. */
    credentialForms: Object.freeze([
      Object.freeze({ id: 'kubeconfig', label: 'kubeconfig of the cluster to import', fields: Object.freeze(['kubeconfig']) }),
      Object.freeze({ id: 'server_token', label: 'API server URL and token of the cluster to import', fields: Object.freeze(['server', 'token']) })
    ]),
    /** Shown in the older (2.5 era) template. Not shown in the 2.17 page that was read. Not relied on. */
    optionalFieldsSeenInOlderDocs: Object.freeze(['autoImportRetry']),
    consumedOnce: true,
    keepAnnotation: 'managedcluster-import-controller.open-cluster-management.io/keeping-auto-import-secret',
    source: 'S1, S2, S3'
  }),
  manualImport: Object.freeze({
    generatedSecretSuffix: '-import',
    generatedKeys: Object.freeze(['crds.yaml', 'import.yaml']),
    applyOrder: Object.freeze(['crds.yaml', 'import.yaml']),
    agentNamespace: 'open-cluster-management-agent',
    addonNamespace: 'open-cluster-management-agent-addon',
    containsPullSecret: true,
    source: 'S2, S4'
  }),
  conditions: Object.freeze({
    accepted: 'HubAcceptedManagedCluster',
    denied: 'HubDeniedManagedCluster',
    joined: 'ManagedClusterJoined',
    available: 'ManagedClusterConditionAvailable',
    /** Documented for clusters that have an auto-import secret. Not expected after a manual import. */
    importSucceeded: 'ManagedClusterImportSucceeded',
    source: 'S5, S3'
  }),
  clusterSetJoinAccess: 'managedclustersets/join',
  sources: Object.freeze({
    S1: 'https://stolostron.github.io/mce-docs/import_cli.html (multicluster engine: importing with the auto import secret; manual commands; detach)',
    S2: 'https://github.com/stolostron/managedcluster-import-controller/blob/main/docs/managedcluster_manual_import.md',
    S3: 'Red Hat Advanced Cluster Management for Kubernetes 2.17, Troubleshooting: "Troubleshooting a managed cluster import failure" and "auto-import-secret-exists error"; and the 2.17 clusters guide, importing with the auto import secret (keeping-auto-import-secret annotation)',
    S4: 'Red Hat Advanced Cluster Management for Kubernetes 2.5, multicluster engine: Importing a cluster',
    S5: 'https://github.com/open-cluster-management-io/api/blob/main/cluster/v1/types.go (ManagedCluster condition names, managedClusterClientConfigs, hubAcceptsClient)',
    S6: 'https://open-cluster-management.io/docs/concepts/cluster-inventory/managedclusterset/ (adding a cluster to a set needs managedclustersets/join)'
  }),
  /** Not confirmed from a document or an API type. The plan says so and does not decide on them. */
  notVerified: Object.freeze([
    'The minimum permissions of the managed-cluster credential for auto-import. The pages reviewed do not state one, so none is assumed (not cluster-admin).',
    'Which ACM release introduced the keeping-auto-import-secret annotation. It appears in the 2.17 guide.',
    'Whether the autoImportRetry field is still read in 2.17. It appears in the 2.5 template and not in the 2.17 page that was read.',
    'The KlusterletAddonConfig spec fields for the hub release. The upstream sample pins an old version string, so the spec is read from the hub CRD in Phase 2, not copied.',
    'Whether AutoShift expects labels on the ManagedCluster other than the ClusterSet label. Phase 2 checks the pinned revision.',
    'Which images the klusterlet needs in a disconnected mirror. Preflight cannot list them.'
  ])
});

export const ENROLLMENT_STATES = Object.freeze({
  READY: 'ready',
  BLOCKED: 'blocked',
  UNKNOWN: 'unknown',
  UNSUPPORTED: 'unsupported'
});

export const IMPORT_METHODS = Object.freeze({
  AUTO: 'auto',
  MANUAL: 'manual'
});

export const IMPORT_METHOD_INFO = Object.freeze([
  Object.freeze({
    id: IMPORT_METHODS.AUTO,
    title: 'Auto-import (preferred)',
    summary: 'ACM installs the klusterlet using a credential for the target cluster that you supply when enrollment runs.'
  }),
  Object.freeze({
    id: IMPORT_METHODS.MANUAL,
    title: 'Manual import (fallback)',
    summary: 'ACM generates the import files. Someone applies them on the target cluster. No target credential reaches the hub.'
  })
]);

export const ENROLLMENT_LABELS = Object.freeze({
  ready: 'Ready',
  blocked: 'Blocked',
  unknown: 'Unknown',
  unsupported: 'Unsupported'
});

/** The sentence every surface repeats. */
export const NOTHING_ENROLLED = 'No enrollment has occurred. Phase 1 plans and simulates only: nothing was created, changed or imported.';
export const LIVE_EXECUTION = Object.freeze({
  available: false,
  reason: 'Live enrollment is not implemented. It needs an approved infra.ado role and Bootstrap integration.'
});

// ---- read-only requests -----------------------------------------------------------------

/**
 * The extra GETs enrollment checks make, on top of hub discovery. All GET, all names validated.
 * `subscriptions` is the answer of the existing hub discovery request.
 */
export function enrollmentProbePaths(first = {}) {
  const mce = mceSubscription(first.subscriptions?.body);
  const namespace = isSafePathName(mce?.namespace) ? mce.namespace : ACM_IMPORT_FACTS.importController.namespace;
  const selector = encodeURIComponent(ACM_IMPORT_FACTS.importController.podSelector);
  const out = {
    managedClusterApi: `/apis/${ACM_IMPORT_FACTS.managedCluster.group}/v1`,
    klusterletAddonApi: `/apis/${ACM_IMPORT_FACTS.klusterletAddonConfig.group}/v1`,
    importControllerPods: `/api/v1/namespaces/${namespace}/pods?labelSelector=${selector}`
  };
  if (mce && isSafePathName(mce.namespace) && isSafePathName(mce.csv)) {
    out.mceCsv = `/apis/operators.coreos.com/v1alpha1/namespaces/${mce.namespace}/clusterserviceversions/${mce.csv}`;
  }
  return out;
}

function mceSubscription(body) {
  const found = list(body?.items).find((item) => text(item?.spec?.name) === 'multicluster-engine');
  if (!found) return null;
  return {
    namespace: text(found.metadata?.namespace),
    channel: text(found.spec?.channel),
    csv: text(found.status?.installedCSV),
    state: text(found.status?.state)
  };
}

function versionFromCsv(name) {
  const match = /\.v(\d+\.\d+(?:\.\d+)?)/.exec(text(name));
  return match ? match[1] : '';
}

/**
 * Turn the probe answers into the facts enrollment needs. A fact the API could not give
 * carries the reason (`denied`, `unreachable`) so it is never mistaken for "absent".
 */
export function buildEnrollmentFacts(probes = {}) {
  const apiFact = (probe, resource) => {
    if (!probe) return { state: 'not_requested', served: null };
    if (probe.state !== 'ok') return { state: probe.state, served: probe.state === 'absent' ? false : null };
    const served = list(probe.body?.resources).some((entry) => text(entry?.name) === resource);
    return { state: 'ok', served };
  };
  const mce = mceSubscription(probes.subscriptions?.state === 'ok' ? probes.subscriptions.body : null);
  const pods = probes.importControllerPods;
  const podItems = pods?.state === 'ok' ? list(pods.body?.items) : [];
  const running = podItems.filter((pod) => text(pod?.status?.phase) === 'Running'
    && list(pod?.status?.containerStatuses).every((status) => status?.ready === true)).length;
  return {
    requested: Boolean(probes.managedClusterApi || probes.klusterletAddonApi || probes.importControllerPods),
    apis: {
      managedCluster: apiFact(probes.managedClusterApi, ACM_IMPORT_FACTS.managedCluster.resource),
      klusterletAddonConfig: apiFact(probes.klusterletAddonApi, ACM_IMPORT_FACTS.klusterletAddonConfig.resource)
    },
    mce: mce
      ? { found: true, namespace: mce.namespace, channel: mce.channel, version: versionFromCsv(mce.csv), state: mce.state, csvPhase: probes.mceCsv?.state === 'ok' ? text(probes.mceCsv.body?.status?.phase) : '' }
      : { found: false },
    importController: {
      state: pods ? pods.state : 'not_requested',
      pods: podItems.length,
      running
    }
  };
}

// ---- what the form says -----------------------------------------------------------------

const HOST_NAME = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)+$/;
const CLUSTER_NAME = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;

function text(value) {
  return String(value ?? '').trim();
}

function list(value) {
  return Array.isArray(value) ? value.filter(Boolean) : [];
}

/**
 * The target cluster's API address, derived the way OpenShift names it:
 * https://api.<cluster>.<base domain>:<port>. Anything that is not a plain host name is
 * refused, so the address can never carry a path, credentials or another host.
 */
export function deriveTargetApi({ clusterName, baseDomain, port = 6443 } = {}) {
  const name = text(clusterName).toLowerCase();
  const base = text(baseDomain).toLowerCase().replace(/\.$/, '');
  const apiPort = Number(port);
  if (!CLUSTER_NAME.test(name) || name.length > 63) {
    return { ok: false, reason: 'The cluster name is missing or is not a valid name (lowercase letters, numbers and hyphens).', apiUrl: '' };
  }
  if (!HOST_NAME.test(base) || base.length > 190) {
    return { ok: false, reason: 'The base domain is missing or is not a valid domain name.', apiUrl: '' };
  }
  if (!Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65535) {
    return { ok: false, reason: 'The API port is not a valid port.', apiUrl: '' };
  }
  return { ok: true, reason: '', apiUrl: `https://api.${name}.${base}:${apiPort}`, host: `api.${name}.${base}`, port: apiPort };
}

function normalizeUrl(value) {
  const raw = text(value);
  try {
    const url = new URL(raw);
    const port = url.port || (url.protocol === 'https:' ? '443' : '80');
    return `${url.protocol}//${url.hostname.toLowerCase()}:${port}`;
  } catch {
    return '';
  }
}

/**
 * Only an address with no credentials, no path and no query. Anything else is dropped,
 * because a host string typed into a form is not trusted to be clean.
 */
function originOnly(value) {
  try {
    const url = new URL(text(value));
    if (!/^https?:$/.test(url.protocol)) return '';
    return `${url.protocol}//${url.host}`;
  } catch {
    return '';
  }
}

/**
 * Everything the plan needs from the form, and nothing else. This is the allowlist: no
 * token, no pull secret, no SSH key, no trust bundle, no kubeconfig is read here.
 */
export function enrollmentInputsFromForm(data = {}) {
  const agent = data?.openshift?.agent_installer || {};
  const auto = normalizeAutoshift(agent.autoshift);
  const method = installMethodOf(agent);
  const connection = resolveHubConnection(data);
  const target = deriveTargetApi({ clusterName: agent.cluster_name, baseDomain: agent.base_domain });
  // O4.4: the one answer to "is this installation disconnected?" (an explicit choice for this
  // installation, else Step 1). Reading only `agent.disconnected` ignored Step 1.
  const disconnected = disconnectedState(data).value;
  const importMethod = auto.enrollment_method === IMPORT_METHODS.MANUAL ? IMPORT_METHODS.MANUAL : IMPORT_METHODS.AUTO;
  return {
    installMethod: method,
    clusterName: text(agent.cluster_name).toLowerCase(),
    baseDomain: text(agent.base_domain).toLowerCase(),
    target,
    clusterSet: text(auto.cluster_set),
    clusterSetManual: auto.cluster_set_manual === 'true',
    profile: text(auto.profile),
    examplesReviewed: auto.profile_examples_reviewed === 'true',
    labels: auto.labels,
    importMethod,
    disconnected,
    hub: {
      apiHost: originOnly(connection.apiHost),
      inherited: connection.inherited === true,
      usable: connection.usable,
      reason: connection.reason,
      message: connection.message
    },
    attested: {
      hubTargetPath: auto.enrollment_attest_hub_path === 'true',
      permissions: auto.enrollment_attest_permissions === 'true',
      images: auto.enrollment_attest_images === 'true'
    },
    coverage: coverageFromForm(agent, auto, { disconnected }),
    mirrorMappingsEntered: Boolean(text(agent.disconnected_registry))
  };
}

// ---- prerequisites ----------------------------------------------------------------------

/**
 * basis: verified (Preflight read it), derived (worked out from the form or from what was read),
 * attested (a person confirmed it, Preflight cannot check it), unverified (not known).
 */
function item(id, label, state, detail, extra = {}) {
  const basis = extra.basis || (state === ENROLLMENT_STATES.UNKNOWN ? 'unverified' : 'verified');
  return { id, label, state, detail, ...extra, basis };
}

const WORST = [ENROLLMENT_STATES.BLOCKED, ENROLLMENT_STATES.UNSUPPORTED, ENROLLMENT_STATES.UNKNOWN, ENROLLMENT_STATES.READY];

export function worstState(states) {
  for (const state of WORST) if (states.includes(state)) return state;
  return ENROLLMENT_STATES.UNKNOWN;
}

function discoveryItem(discovery, id) {
  return list(discovery?.items).find((entry) => entry.id === id) || null;
}

/** A discovery item (pass, fail, unknown) as an enrollment state. */
function fromDiscoveryItem(entry) {
  if (!entry) return ENROLLMENT_STATES.UNKNOWN;
  if (entry.state === 'pass') return ENROLLMENT_STATES.READY;
  if (entry.state === 'fail') return ENROLLMENT_STATES.BLOCKED;
  return ENROLLMENT_STATES.UNKNOWN;
}

/**
 * @param {object} args
 * @param {ReturnType<typeof enrollmentInputsFromForm>} args.inputs
 * @param {object|null} args.discovery  the hub-discovery response, with `enrollmentFacts` and `targetApi`
 */
export function evaluateEnrollmentPrerequisites({ inputs, discovery = null } = {}) {
  const items = [];
  const facts = discovery?.enrollmentFacts || null;
  const hub = discovery?.hub || null;
  const methodInfo = IMPORT_METHOD_INFO.find((entry) => entry.id === inputs.importMethod);

  // 1. Option gate. Option C stays blocked; Option A has no enrollment at all.
  if (inputs.installMethod === INSTALL_METHOD_AUTOSHIFT) {
    items.push(item('option', 'Installation method', ENROLLMENT_STATES.BLOCKED, 'AutoShift-managed provisioning (Option C) remains blocked. Enrollment applies to Agent-Based Installer + AutoShift only.'));
  } else if (inputs.installMethod === INSTALL_METHOD_AGENT) {
    items.push(item('option', 'Installation method', ENROLLMENT_STATES.UNSUPPORTED, 'The plain Agent-Based Installer (Option A) does not enroll a cluster.'));
  } else {
    items.push(item('option', 'Installation method', ENROLLMENT_STATES.READY, 'Agent-Based Installer + AutoShift (Option B).', { basis: 'derived' }));
  }

  // 2. The configured connection.
  if (!inputs.hub.usable) {
    items.push(item('hub-connection', 'Hub connection', ENROLLMENT_STATES.BLOCKED, inputs.hub.message || 'The hub connection is not configured.', { basis: 'derived' }));
  } else {
    items.push(item('hub-connection', 'Hub connection', ENROLLMENT_STATES.READY, `The configured connection to ${inputs.hub.apiHost || 'the hub'} is used (${inputs.hub.inherited ? 'Platform Configuration' : 'hub override with the Platform Configuration token'}). No other credential is accepted.`, { basis: 'derived' }));
  }

  // 3. Has the read-only check run, for this cluster?
  const stale = discovery && (
    discovery.apiHost && inputs.hub.apiHost && originOnly(discovery.apiHost) !== inputs.hub.apiHost
  );
  const targetMoved = discovery && facts?.targetApi && facts.targetApi.state !== 'not_checked'
    && (facts.targetApi.apiUrl || '') !== (inputs.target.apiUrl || '');
  if (!discovery || !facts?.requested) {
    items.push(item('hub-discovery', 'Hub check', ENROLLMENT_STATES.UNKNOWN, 'The read-only hub check has not run for enrollment. Press Check enrollment prerequisites.'));
  } else if (stale || targetMoved) {
    items.push(item('hub-discovery', 'Hub check', ENROLLMENT_STATES.UNKNOWN, 'The last check was for a different hub or cluster address. Run it again.'));
  } else if (discovery.overall?.status === 'unreachable') {
    items.push(item('hub-discovery', 'Hub check', ENROLLMENT_STATES.UNKNOWN, 'Nothing could be read from the hub (network, TLS or timeout). Nothing is known about it.'));
  } else if (discovery.overall?.status === 'permission_denied') {
    items.push(item('hub-discovery', 'Hub check', ENROLLMENT_STATES.BLOCKED, 'The approved hub connection cannot read the hub resources. Use a token that can read them. Nothing is known about this hub.'));
  } else {
    items.push(item('hub-discovery', 'Hub check', ENROLLMENT_STATES.READY, `Read ${list(discovery.items).length} hub facts at ${text(discovery.checkedAt) || 'an earlier time'}. Read only.`));
  }
  const hubRead = items[items.length - 1].state === ENROLLMENT_STATES.READY;
  const unreadable = (detail) => (hubRead ? detail : 'The hub could not be read, so this is not known.');

  // 4. ACM available and healthy.
  const acmOperator = discoveryItem(discovery, 'acm-operator');
  const acmHub = discoveryItem(discovery, 'acm-hub');
  if (!hubRead || !acmOperator || !acmHub) {
    items.push(item('acm-health', 'ACM available and healthy', ENROLLMENT_STATES.UNKNOWN, unreadable('The ACM operator or MultiClusterHub was not read.')));
  } else {
    const state = worstState([fromDiscoveryItem(acmOperator), fromDiscoveryItem(acmHub)]);
    items.push(item('acm-health', 'ACM available and healthy', state,
      state === ENROLLMENT_STATES.READY
        ? `${acmOperator.detail} ${acmHub.detail}`
        : `${acmOperator.state !== 'pass' ? acmOperator.detail : ''} ${acmHub.state !== 'pass' ? acmHub.detail : ''}`.trim()));
  }

  // 5. The ACM release, against the releases whose documentation was reviewed.
  const acmVersion = text(hub?.acm?.version) || text(hub?.acm?.hubVersion);
  if (!hubRead || !acmVersion) {
    items.push(item('acm-version', 'ACM release', ENROLLMENT_STATES.UNKNOWN, unreadable('The ACM release was not reported, so support for the import method cannot be confirmed.')));
  } else if (compareMinor(acmVersion, ACM_IMPORT_FACTS.documentedFromAcm) === -1) {
    items.push(item('acm-version', 'ACM release', ENROLLMENT_STATES.UNSUPPORTED, `ACM ${acmVersion} is older than ${ACM_IMPORT_FACTS.documentedFromAcm}, the oldest release whose import documentation was reviewed.`, { value: acmVersion }));
  } else if (compareMinor(acmVersion, ACM_IMPORT_FACTS.reviewedThroughAcm) === 1) {
    items.push(item('acm-version', 'ACM release', ENROLLMENT_STATES.UNKNOWN, `ACM ${acmVersion} is newer than ${ACM_IMPORT_FACTS.reviewedThroughAcm}, the newest release whose import documentation was reviewed. Review it before enrolling.`, { value: acmVersion }));
  } else {
    items.push(item('acm-version', 'ACM release', ENROLLMENT_STATES.READY, `ACM ${acmVersion} is within ${ACM_IMPORT_FACTS.documentedFromAcm} to ${ACM_IMPORT_FACTS.reviewedThroughAcm}, the releases whose import documentation was reviewed.`, { value: acmVersion, basis: 'derived' }));
  }

  // 6. The APIs the import uses.
  const apiState = (fact) => {
    if (!fact || fact.state === 'not_requested') return ENROLLMENT_STATES.UNKNOWN;
    if (fact.state === 'ok') return fact.served ? ENROLLMENT_STATES.READY : ENROLLMENT_STATES.BLOCKED;
    if (fact.state === 'absent') return ENROLLMENT_STATES.BLOCKED;
    return ENROLLMENT_STATES.UNKNOWN;
  };
  const mcApi = facts?.apis?.managedCluster;
  const kacApi = facts?.apis?.klusterletAddonConfig;
  const apiResult = worstState([apiState(mcApi), apiState(kacApi)]);
  items.push(item('import-apis', 'Import APIs on the hub', apiResult,
    apiResult === ENROLLMENT_STATES.READY
      ? `${ACM_IMPORT_FACTS.managedCluster.kind} (${ACM_IMPORT_FACTS.managedCluster.apiVersion}) and ${ACM_IMPORT_FACTS.klusterletAddonConfig.kind} (${ACM_IMPORT_FACTS.klusterletAddonConfig.apiVersion}) are served.`
      : apiResult === ENROLLMENT_STATES.BLOCKED
        ? 'A required API is not served by the hub (the API group answered without it, or does not exist).'
        : 'A required API could not be read (denied, unreachable, or not requested). That does not mean it is missing.'));

  // 7. The import controller.
  const controller = facts?.importController;
  if (!controller || controller.state === 'not_requested') {
    items.push(item('import-controller', 'Import controller', ENROLLMENT_STATES.UNKNOWN, 'The import controller was not checked.'));
  } else if (controller.state === 'denied' || controller.state === 'unreachable') {
    items.push(item('import-controller', 'Import controller', ENROLLMENT_STATES.UNKNOWN, `The import controller pods could not be read (${controller.state}). That does not mean it is down.`));
  } else if (controller.running > 0) {
    items.push(item('import-controller', 'Import controller', ENROLLMENT_STATES.READY, `${controller.running} of ${controller.pods} pod(s) labelled ${ACM_IMPORT_FACTS.importController.podSelector} are Running and ready in ${facts?.mce?.namespace || ACM_IMPORT_FACTS.importController.namespace}.`, { basis: 'verified' }));
  } else {
    items.push(item('import-controller', 'Import controller', ENROLLMENT_STATES.BLOCKED, `No ready pod with the label ${ACM_IMPORT_FACTS.importController.podSelector} was found. ACM cannot import a cluster without it.`));
  }

  // 8. The selected mechanism. It never falls back to the other one.
  const mechanism = [items.find((entry) => entry.id === 'acm-version'), items.find((entry) => entry.id === 'import-apis'), items.find((entry) => entry.id === 'import-controller')];
  const mechanismState = worstState(mechanism.map((entry) => entry.state));
  items.push(item('import-method', `Import method: ${methodInfo?.title || inputs.importMethod}`, mechanismState,
    mechanismState === ENROLLMENT_STATES.READY
      ? `${inputs.importMethod === IMPORT_METHODS.AUTO ? 'Auto-import' : 'Manual import'} is supported by this hub's ACM release, APIs and import controller.`
      : `${inputs.importMethod === IMPORT_METHODS.AUTO ? 'Auto-import' : 'Manual import'} is not confirmed on this hub. Preflight does not switch to the other method: choose it yourself if you want it.`,
    { derivedFrom: ['acm-version', 'import-apis', 'import-controller'] }));

  // 9. The ClusterSet.
  const sets = list(hub?.managedClusterSets);
  const setsItem = discoveryItem(discovery, 'managed-cluster-sets');
  if (!text(inputs.clusterSet)) {
    items.push(item('cluster-set', 'ClusterSet exists', ENROLLMENT_STATES.BLOCKED, 'No ClusterSet is chosen.', { basis: 'derived' }));
  } else if (!hubRead || !setsItem || setsItem.probe !== 'ok') {
    items.push(item('cluster-set', `ClusterSet "${inputs.clusterSet}" exists`, ENROLLMENT_STATES.UNKNOWN, unreadable('The ManagedClusterSets could not be read.')));
  } else if (sets.includes(inputs.clusterSet)) {
    items.push(item('cluster-set', `ClusterSet "${inputs.clusterSet}" exists`, ENROLLMENT_STATES.READY, 'The ManagedClusterSet exists on the hub. Enrollment never creates, binds or edits ClusterSets: AutoShift owns them.'));
  } else {
    items.push(item('cluster-set', `ClusterSet "${inputs.clusterSet}" exists`, ENROLLMENT_STATES.BLOCKED, `The hub has no ManagedClusterSet with this name (it has ${sets.length ? sets.join(', ') : 'none'}). Enrollment does not create one: AutoShift or the hub owner does.`));
  }

  // 10. The AutoShift profile against that ClusterSet.
  const shipped = AUTOSHIFT_PROFILES.some((profile) => profile.id === inputs.profile && profile.id !== 'custom');
  const inheritance = profileInheritance({ profile: inputs.profile, clusterSet: inputs.clusterSet, labelText: inputs.labels, covered: inputs.coverage });
  const inheritedMessages = profileInheritanceMessages(inheritance, { profile: inputs.profile, reviewed: inputs.examplesReviewed });
  if (shipped && text(inputs.clusterSet) && text(inputs.clusterSet) !== inputs.profile) {
    items.push(item('profile-clusterset', 'AutoShift profile fits the ClusterSet', ENROLLMENT_STATES.BLOCKED, `The "${inputs.profile}" profile applies only to the ClusterSet "${inputs.profile}", not "${inputs.clusterSet}". The cluster would not inherit it. Set the ClusterSet to "${inputs.profile}" or choose the custom profile.`, { basis: 'derived' }));
  } else if (inheritedMessages.errors.length) {
    items.push(item('profile-clusterset', 'AutoShift profile fits the ClusterSet', ENROLLMENT_STATES.BLOCKED, 'This cluster would inherit example values for another site from the profile. Replace them, choose the custom profile, or confirm you reviewed them in Install OpenShift.', { basis: 'derived' }));
  } else {
    items.push(item('profile-clusterset', 'AutoShift profile fits the ClusterSet', ENROLLMENT_STATES.READY,
      inputs.profile === 'custom' ? 'The custom profile takes its values from your own values repository. Preflight cannot read them.' : `The "${inputs.profile}" profile and the ClusterSet agree.${inputs.examplesReviewed ? ' You confirmed the example values were reviewed.' : ''}`,
      { basis: inputs.profile === 'custom' || inputs.examplesReviewed ? 'attested' : 'derived' }));
  }

  // 11. Existing ManagedCluster. Verify identity and state; never import a second time.
  const existing = existingClusterAssessment({ inputs, discovery, hubRead });
  items.push(item('existing-cluster', 'Existing ManagedCluster', existing.state, existing.detail, { outcome: existing.outcome }));

  // 12. The target API, from Preflight.
  const reach = facts?.targetApi || null;
  if (!inputs.target.ok) {
    items.push(item('target-api', 'Target cluster API reachable', ENROLLMENT_STATES.BLOCKED, inputs.target.reason, { basis: 'derived' }));
  } else if (!reach || !reach.state) {
    items.push(item('target-api', `Target cluster API ${inputs.target.apiUrl}`, ENROLLMENT_STATES.UNKNOWN, 'The target API was not checked.'));
  } else if (reach.state === 'not_checked') {
    items.push(item('target-api', `Target cluster API ${inputs.target.apiUrl}`, ENROLLMENT_STATES.UNKNOWN, `The target API was not checked. ${text(reach.reason)}`));
  } else if (reach.state === 'reachable') {
    items.push(item('target-api', `Target cluster API ${inputs.target.apiUrl}`, ENROLLMENT_STATES.READY, `Answered HTTP ${reach.httpStatus} to an unauthenticated GET /version from the Preflight server. No credential was sent. This says nothing about the path from the hub.`));
  } else {
    items.push(item('target-api', `Target cluster API ${inputs.target.apiUrl}`, ENROLLMENT_STATES.UNKNOWN, 'The Preflight server could not reach the API. The hub may still reach it, and Preflight cannot tell, so this is not known.'));
  }

  // 13. The network path that the import needs.
  const pathDetail = inputs.importMethod === IMPORT_METHODS.AUTO
    ? 'Auto-import needs the hub import controller to reach the target API, and the new klusterlet to reach the hub API.'
    : 'Manual import needs the klusterlet on the target to reach the hub API, and whoever applies the files to reach the target API.';
  items.push(inputs.attested.hubTargetPath
    ? item('hub-target-path', 'Network path between hub and target', ENROLLMENT_STATES.READY, `${pathDetail} You confirmed this. Preflight cannot check it.`, { basis: 'attested' })
    : item('hub-target-path', 'Network path between hub and target', ENROLLMENT_STATES.UNKNOWN, `${pathDetail} Preflight cannot check it from here. Confirm it in the form once you have.`));

  // 14. Permissions.
  const readDenied = discovery?.overall?.status === 'permission_denied';
  if (readDenied) {
    items.push(item('permissions', 'Hub permissions', ENROLLMENT_STATES.BLOCKED, 'The approved connection cannot even read the hub, so it cannot create the enrollment resources.'));
  } else if (inputs.attested.permissions) {
    items.push(item('permissions', 'Hub permissions', ENROLLMENT_STATES.READY, 'You confirmed the approved identity may create the enrollment resources and join the ClusterSet. Preflight cannot check it.', { basis: 'attested' }));
  } else {
    items.push(item('permissions', 'Hub permissions', ENROLLMENT_STATES.UNKNOWN, `Read access is checked. Create access is not: Preflight uses GET only, and a permission review is a POST. Confirm that the approved identity can create the resources in the plan and has ${ACM_IMPORT_FACTS.clusterSetJoinAccess} on the ClusterSet.`));
  }

  // 15. Disconnected installations.
  if (!inputs.disconnected) {
    items.push(item('disconnected-images', 'Images and artifacts in a disconnected installation', ENROLLMENT_STATES.READY, 'This installation is Connected. No mirror is needed.', { basis: 'derived' }));
  } else if (!inputs.mirrorMappingsEntered) {
    items.push(item('disconnected-images', 'Images and artifacts in a disconnected installation', ENROLLMENT_STATES.BLOCKED, 'Disconnected is on but no mirror registry mappings are entered.', { basis: 'derived' }));
  } else if (inputs.attested.images) {
    items.push(item('disconnected-images', 'Images and artifacts in a disconnected installation', ENROLLMENT_STATES.READY, 'You confirmed the klusterlet and add-on images and the import artifacts reach the target from your mirror. Preflight cannot check it.', { basis: 'attested' }));
  } else {
    items.push(item('disconnected-images', 'Images and artifacts in a disconnected installation', ENROLLMENT_STATES.UNKNOWN, 'Disconnected installations need the klusterlet and add-on images in the mirror, and a route to them from the target. Preflight cannot verify either. Confirm it in the form once you have.'));
  }

  const counts = items.reduce((acc, entry) => ({ ...acc, [entry.state]: (acc[entry.state] || 0) + 1 }), { ready: 0, blocked: 0, unknown: 0, unsupported: 0 });
  const state = worstState(items.map((entry) => entry.state));
  return {
    state,
    label: ENROLLMENT_LABELS[state],
    message: state === ENROLLMENT_STATES.READY
      ? 'Every prerequisite is ready. Live enrollment is still not available in this phase.'
      : `${counts.blocked} blocked, ${counts.unsupported} unsupported, ${counts.unknown} unknown. Live enrollment would not start. Unknown is not ready.`,
    counts,
    items,
    liveExecution: LIVE_EXECUTION
  };
}

/**
 * Is there already a ManagedCluster for this cluster, and is it this cluster?
 * Identity is the API address the hub holds for it (spec.managedClusterClientConfigs[].url).
 * A name match with no address on record cannot be verified.
 */
function existingClusterAssessment({ inputs, discovery, hubRead }) {
  const clusters = list(discovery?.hub?.managedClusters);
  const listed = discovery?.items && discoveryItem(discovery, 'managed-clusters');
  if (!hubRead || !listed || listed.probe !== 'ok') {
    return { state: ENROLLMENT_STATES.UNKNOWN, outcome: 'unknown', detail: 'The hub ManagedClusters could not be read, so whether this cluster is already enrolled is not known.' };
  }
  const wanted = normalizeUrl(inputs.target.apiUrl);
  const byName = clusters.find((cluster) => cluster.name === inputs.clusterName) || null;
  const byUrl = wanted ? clusters.filter((cluster) => list(cluster.apiUrls).map(normalizeUrl).includes(wanted) && cluster.name !== inputs.clusterName) : [];
  if (byUrl.length) {
    return { state: ENROLLMENT_STATES.BLOCKED, outcome: 'conflict', detail: `The target API address is already enrolled under another name (${byUrl.map((cluster) => cluster.name).join(', ')}). Enrolling it again would create a second identity for one cluster.` };
  }
  if (!byName) {
    return { state: ENROLLMENT_STATES.READY, outcome: 'create', detail: `No ManagedCluster named "${inputs.clusterName}" and none with this API address exists. Enrollment would create it.` };
  }
  const urls = list(byName.apiUrls).map(normalizeUrl).filter(Boolean);
  if (urls.length && wanted && !urls.includes(wanted)) {
    return { state: ENROLLMENT_STATES.BLOCKED, outcome: 'conflict', detail: `A ManagedCluster named "${inputs.clusterName}" exists with a different API address. It is a different cluster. Choose another cluster name or resolve it on the hub.` };
  }
  if (text(byName.clusterSet) !== text(inputs.clusterSet)) {
    return { state: ENROLLMENT_STATES.BLOCKED, outcome: 'conflict', detail: `"${inputs.clusterName}" is already a ManagedCluster in ${byName.clusterSet ? `the ClusterSet "${byName.clusterSet}"` : 'no ClusterSet'}, not "${inputs.clusterSet}". The ClusterSet decides which AutoShift profile it inherits, so enrollment does not relabel it.` };
  }
  if (!urls.length) {
    return { state: ENROLLMENT_STATES.UNKNOWN, outcome: 'identity_unverified', detail: `A ManagedCluster named "${inputs.clusterName}" exists in the right ClusterSet, but the hub holds no API address for it, so Preflight cannot show it is this cluster. It is not imported again.` };
  }
  if (byName.available === true && byName.joined !== false) {
    return { state: ENROLLMENT_STATES.READY, outcome: 'already_enrolled', detail: `"${inputs.clusterName}" is already enrolled: same API address, same ClusterSet, Available. It is not imported again.` };
  }
  return { state: ENROLLMENT_STATES.BLOCKED, outcome: 'needs_attention', detail: `"${inputs.clusterName}" is enrolled with the same address and ClusterSet but is not Available${byName.denied ? ' (the hub denied it)' : ''}. It is not imported again. Investigate it on the hub.` };
}

// ---- the plan ---------------------------------------------------------------------------

/** Stable JSON: keys sorted, no whitespace. The same plan always gives the same string. */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().filter((key) => value[key] !== undefined).map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

/** A short stable identifier. FNV-1a over the canonical text: not cryptographic, only an identifier. */
export function planFingerprint(textValue) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < textValue.length; index += 1) {
    hash ^= textValue.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function permissionList(inputs) {
  const mc = ACM_IMPORT_FACTS.managedCluster;
  const hubRows = [
    { resource: 'namespaces', group: '', verbs: ['get', 'create'], why: 'The cluster namespace.', verifiable: 'not_by_get' },
    { resource: mc.resource, group: mc.group, verbs: ['get', 'list', 'create'], why: 'The ManagedCluster.', verifiable: 'not_by_get' },
    { resource: ACM_IMPORT_FACTS.clusterSetJoinAccess, group: mc.group, verbs: ['create'], why: 'Adding the cluster to the ClusterSet. The upstream page names the access (managedclustersets/join), not the verb; create is how OCM RBAC grants it and is checked in the next phase.', verifiable: 'not_by_get' },
    { resource: ACM_IMPORT_FACTS.klusterletAddonConfig.resource, group: ACM_IMPORT_FACTS.klusterletAddonConfig.group, verbs: ['get', 'create'], why: 'The add-on configuration (policy and other add-ons).', verifiable: 'not_by_get' },
    { resource: 'managedclustersets', group: mc.group, verbs: ['get', 'list'], why: 'Checking the ClusterSet exists (read-only check).', verifiable: 'by_get' },
    { resource: 'managedclusters', group: mc.group, verbs: ['list'], why: 'Existing-cluster detection (read-only check).', verifiable: 'by_get' }
  ];
  if (inputs.importMethod === IMPORT_METHODS.AUTO) {
    hubRows.push({ resource: 'secrets', group: '', verbs: ['create', 'get', 'delete'], namespace: inputs.clusterName, why: `${ACM_IMPORT_FACTS.autoImportSecret.name}, in the cluster namespace only. The import controller uses it once; deleting is needed only if it is left behind.`, verifiable: 'not_by_get' });
  } else {
    hubRows.push({ resource: 'secrets', group: '', verbs: ['get'], namespace: inputs.clusterName, why: `Reading the generated ${inputs.clusterName}${ACM_IMPORT_FACTS.manualImport.generatedSecretSuffix} secret, in the cluster namespace only.`, verifiable: 'not_by_get' });
  }
  const targetRows = inputs.importMethod === IMPORT_METHODS.AUTO
    ? [{ who: 'the credential given to auto-import', needs: 'Enough access for the import controller to install the klusterlet on the target.', verified: false, note: ACM_IMPORT_FACTS.notVerified[0] }]
    : [{ who: 'the person applying the import files', needs: 'Access to apply crds.yaml and then import.yaml on the target.', verified: false, note: 'The documentation reviewed does not state a minimum role.' }];
  return { hub: hubRows, target: targetRows };
}

function secretReferences(inputs) {
  if (inputs.importMethod === IMPORT_METHODS.AUTO) {
    const secret = ACM_IMPORT_FACTS.autoImportSecret;
    return [{
      id: 'auto-import-credential',
      secretName: secret.name,
      namespace: inputs.clusterName,
      type: secret.type,
      credentialForms: secret.credentialForms.map((form) => ({ id: form.id, fields: [...form.fields] })),
      suppliedWhen: 'at enrollment time, by the operator, from the Vault. Never in this plan, the form, a preview, an export, Git or a log.',
      valuePresent: false,
      consumedOnce: secret.consumedOnce,
      afterImport: `The import controller deletes it when the import completes, unless it carries the annotation ${secret.keepAnnotation}. Enrollment does not add that annotation.`
    }];
  }
  const manual = ACM_IMPORT_FACTS.manualImport;
  return [{
    id: 'generated-import-files',
    secretName: `${inputs.clusterName}${manual.generatedSecretSuffix}`,
    namespace: inputs.clusterName,
    keys: [...manual.generatedKeys],
    suppliedWhen: 'generated by the hub import controller after the ManagedCluster exists.',
    valuePresent: false,
    warning: 'The files contain pull secret information that is copied to the imported cluster. They are never stored by Preflight, exported or logged. Whoever applies them handles them directly.'
  }];
}

function stageList(inputs, existing) {
  const mc = ACM_IMPORT_FACTS.managedCluster;
  const kac = ACM_IMPORT_FACTS.klusterletAddonConfig;
  const skip = existing.outcome === 'already_enrolled';
  const writes = (stage) => ({ ...stage, mutates: true, skip: skip, skipReason: skip ? 'The cluster is already enrolled.' : '' });
  const reads = (stage) => ({ ...stage, mutates: false, skip: false, skipReason: '' });
  const name = inputs.clusterName;
  const stages = [
    reads({ id: 'verify-prerequisites', title: 'Verify prerequisites', action: 'read', target: 'hub and target', detail: 'Repeat the read-only checks immediately before any write. Stop on anything that is not ready.' }),
    writes({ id: 'create-namespace', title: 'Create the cluster namespace', action: 'create', target: `Namespace/${name}`, detail: `Label ${mc.namespaceLabel}=${name}.` }),
    writes({ id: 'create-managed-cluster', title: 'Create the ManagedCluster', action: 'create', target: `${mc.kind}/${name}`, detail: `apiVersion ${mc.apiVersion}, spec.hubAcceptsClient: true, and the label ${mc.clusterSetLabel}=${inputs.clusterSet}. No other label is written: AutoShift owns the rest of the cluster configuration.` }),
    writes({ id: 'create-klusterlet-addon-config', title: 'Create the KlusterletAddonConfig', action: 'create', target: `${kac.kind}/${name} in ${name}`, detail: `apiVersion ${kac.apiVersion}. The spec is read from the hub's CRD in the next phase, not copied from an example.` })
  ];
  if (inputs.importMethod === IMPORT_METHODS.AUTO) {
    stages.push(writes({ id: 'create-auto-import-secret', title: 'Create the auto-import Secret', action: 'create', target: `Secret/${ACM_IMPORT_FACTS.autoImportSecret.name} in ${name}`, detail: 'One credential form: kubeconfig, or server and token. Supplied at that moment from the Vault.' }));
  } else {
    stages.push(reads({ id: 'read-import-files', title: 'Wait for the generated import files', action: 'wait', target: `Secret/${name}${ACM_IMPORT_FACTS.manualImport.generatedSecretSuffix} in ${name}`, detail: 'Read by whoever will apply them. Never stored, exported or logged.' }));
    stages.push(reads({ id: 'apply-on-target', title: 'Apply on the target cluster (a person)', action: 'manual', target: 'target cluster', detail: `Apply ${ACM_IMPORT_FACTS.manualImport.applyOrder.join(' then ')}. Check the pods in ${ACM_IMPORT_FACTS.manualImport.agentNamespace}.` }));
  }
  stages.push(reads({ id: 'verify-conditions', title: 'Verify the import', action: 'verify', target: `${mc.kind}/${name}`, detail: `Read the conditions in section verification.` }));
  if (inputs.importMethod === IMPORT_METHODS.AUTO) {
    stages.push({
      ...reads({ id: 'verify-secret-consumed', title: 'Verify the auto-import Secret was consumed', action: 'verify', target: `Secret/${ACM_IMPORT_FACTS.autoImportSecret.name} in ${name}`, detail: 'It should be gone after a successful import. If it remains, report it. Do not delete it automatically.' }),
      skip,
      skipReason: skip ? 'The cluster is already enrolled, so no Secret was created.' : ''
    });
  }
  stages.push(reads({ id: 'handoff', title: 'Hand over to AutoShift', action: 'handoff', target: 'AutoShift', detail: 'Enrollment stops here. AutoShift owns Applications, policies, placements and cluster configuration. ADO does not reapply them.' }));
  return stages.map((stage, index) => ({ order: index + 1, ...stage }));
}

function verificationConditions(inputs) {
  const c = ACM_IMPORT_FACTS.conditions;
  const rows = [
    { type: c.accepted, status: 'True', meaning: 'The hub accepted the cluster.' },
    { type: c.joined, status: 'True', meaning: 'The klusterlet joined the hub.' },
    { type: c.available, status: 'True', meaning: 'The cluster is available to the hub.' }
  ];
  if (inputs.importMethod === IMPORT_METHODS.AUTO) rows.push({ type: c.importSucceeded, status: 'True', meaning: 'The import controller finished the import. Documented for clusters that have an auto-import secret.' });
  return { conditions: rows, failureIndicators: [{ type: c.denied, status: 'True', meaning: 'The hub denied the cluster.' }], clusterSetLabel: { key: HUB_FACTS.clusterSetLabel, expected: inputs.clusterSet } };
}

function failureRecovery() {
  return [
    { when: 'A prerequisite is blocked, unsupported or unknown', then: 'Do not start. Report which one. No hub resource is touched.' },
    { when: 'A create stage fails', then: 'Stop. Report the stage and the API answer, scrubbed. Leave everything already created in place.' },
    { when: 'The import does not complete', then: 'Report the conditions and the import controller state. Leave the ManagedCluster, namespace and add-on configuration for diagnosis.' },
    { when: 'An auto-import Secret is left behind', then: 'Report that it remains. A person decides whether to delete it. It is not deleted automatically.' },
    { when: 'A ManagedCluster already exists', then: 'Verify identity and state. Never import it again. Never relabel it.' },
    { when: 'Anyone asks for rollback', then: 'There is no automatic rollback and no automatic destructive action. Detaching deletes the ManagedCluster and needs its own explicit approval in a later phase.' }
  ];
}

/**
 * The enrollment plan. Deterministic and serializable: the same inputs always give the same
 * plan, with no time, no random value and no secret.
 */
export function buildEnrollmentPlan({ inputs, discovery = null, prerequisites = null } = {}) {
  const prereq = prerequisites || evaluateEnrollmentPrerequisites({ inputs, discovery });
  const existingItem = prereq.items.find((entry) => entry.id === 'existing-cluster');
  const existing = { outcome: existingItem?.outcome || 'unknown', state: existingItem?.state || ENROLLMENT_STATES.UNKNOWN, detail: existingItem?.detail || '' };
  const hub = discovery?.hub || null;
  const facts = discovery?.enrollmentFacts || null;
  const base = {
    kind: 'ado.preflight/acm-enrollment-plan',
    schemaVersion: 1,
    phase: 1,
    option: inputs.installMethod === INSTALL_METHOD_AGENT_AUTOSHIFT ? 'B' : (inputs.installMethod === INSTALL_METHOD_AUTOSHIFT ? 'C' : 'A'),
    simulated: true,
    enrollmentPerformed: false,
    notice: NOTHING_ENROLLED,
    liveExecution: LIVE_EXECUTION,
    hub: {
      apiHost: inputs.hub.apiHost,
      identity: { source: inputs.hub.inherited ? 'platform-configuration' : 'hub-override-with-platform-configuration-token', credentialPersisted: false },
      openshiftVersion: text(hub?.openshift?.version) || null,
      acm: hub?.acm ? { channel: hub.acm.channel || null, version: hub.acm.version || null, hubVersion: hub.acm.hubVersion || null, namespace: hub.acm.namespace || null } : null,
      mce: facts?.mce?.found ? { channel: facts.mce.channel || null, version: facts.mce.version || null, namespace: facts.mce.namespace || null } : null,
      discoveryRead: Boolean(discovery && facts?.requested)
    },
    target: {
      clusterName: inputs.clusterName,
      namespace: inputs.clusterName,
      apiUrl: inputs.target.apiUrl || null
    },
    clusterSet: {
      name: inputs.clusterSet,
      origin: inputs.clusterSetManual ? 'typed-by-operator' : 'follows-profile',
      profile: inputs.profile,
      existsOnHub: discoveryItem(discovery, 'managed-cluster-sets')?.probe === 'ok' ? list(hub?.managedClusterSets).includes(inputs.clusterSet) : null
    },
    importMethod: {
      id: inputs.importMethod,
      title: IMPORT_METHOD_INFO.find((entry) => entry.id === inputs.importMethod)?.title,
      supported: prereq.items.find((entry) => entry.id === 'import-method')?.state || ENROLLMENT_STATES.UNKNOWN,
      fallback: 'none: the other method is never chosen automatically'
    },
    existingCluster: existing,
    permissions: permissionList(inputs),
    secretReferences: secretReferences(inputs),
    stages: stageList(inputs, existing),
    verification: verificationConditions(inputs),
    failureAndRecovery: failureRecovery(),
    ownership: {
      adoOwns: ['ACM installation, upgrades and foundational configuration', 'OpenShift GitOps installation, upgrades and foundational configuration'],
      enrollmentWrites: ['Namespace', 'ManagedCluster (with the ClusterSet label)', 'KlusterletAddonConfig', inputs.importMethod === IMPORT_METHODS.AUTO ? 'auto-import Secret (one time)' : 'nothing else'],
      autoshiftOwns: ['GitOps Applications', 'Governance policies', 'Placements', 'Cluster configuration after enrollment'],
      autoshiftAlreadyOnHub: hub ? hub.autoshiftApplicationSetFound === true : null
    },
    prerequisites: {
      state: prereq.state,
      counts: prereq.counts,
      items: prereq.items.map((entry) => ({ id: entry.id, state: entry.state, basis: entry.basis, detail: entry.detail }))
    },
    sources: { ...ACM_IMPORT_FACTS.sources },
    notVerified: [...ACM_IMPORT_FACTS.notVerified]
  };
  const fingerprint = planFingerprint(canonicalJson(base));
  return { ...base, planId: `acm-enroll-${fingerprint}` };
}

export function serializePlan(plan) {
  return `${JSON.stringify(sortKeysDeep(plan), null, 2)}\n`;
}

function sortKeysDeep(value) {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeysDeep(value[key])]));
  }
  return value;
}

// ---- plan validation --------------------------------------------------------------------

/**
 * Check a plan before simulating it. A plan that carries a secret, claims enrollment, lacks
 * a stage or a condition, or belongs to another option is not valid.
 */
export function validateEnrollmentPlan(plan) {
  const issues = [];
  if (!plan || typeof plan !== 'object') return { valid: false, issues: ['There is no plan.'] };
  if (plan.kind !== 'ado.preflight/acm-enrollment-plan') issues.push('The plan has the wrong kind.');
  if (plan.option !== 'B') issues.push(`The plan is for Option ${plan.option || '?'}. Enrollment planning exists for Option B only.`);
  if (plan.enrollmentPerformed !== false) issues.push('The plan claims enrollment was performed.');
  if (plan.simulated !== true) issues.push('The plan is not marked simulated.');
  if (plan.liveExecution?.available !== false) issues.push('The plan claims live execution is available.');
  if (!text(plan.target?.clusterName)) issues.push('The plan has no target cluster name.');
  if (!text(plan.clusterSet?.name)) issues.push('The plan has no ClusterSet.');
  if (!['auto', 'manual'].includes(plan.importMethod?.id)) issues.push('The plan has no import method.');
  const stages = list(plan.stages);
  for (const required of ['verify-prerequisites', 'create-managed-cluster', 'verify-conditions', 'handoff']) {
    if (!stages.some((stage) => stage.id === required)) issues.push(`The plan has no ${required} stage.`);
  }
  if (!list(plan.verification?.conditions).length) issues.push('The plan has no verification conditions.');
  if (plan.importMethod?.id === 'auto' && !list(plan.secretReferences).some((ref) => ref.id === 'auto-import-credential')) issues.push('Auto-import has no secret reference.');
  for (const reference of list(plan.secretReferences)) {
    if (reference.valuePresent !== false) issues.push(`Secret reference ${reference.id} claims to hold a value.`);
  }
  const serialized = JSON.stringify(plan);
  const found = scanForSecrets(serialized);
  if (found.length) issues.push(`The plan contains something that looks like ${found.join(', ')}.`);
  if (/"(token|password|kubeconfig|pullSecret|sshKey)"\s*:\s*"[^"]/i.test(serialized)) issues.push('The plan contains a credential field with a value.');
  return { valid: issues.length === 0, issues };
}

// ---- simulation -------------------------------------------------------------------------

export const SIMULATION_NOTICE = 'SIMULATION. Nothing was created, changed or imported. No request was made to any hub or cluster, and no Git change was made.';

/**
 * Walk the plan and say what would happen. Pure: it reads the plan and returns text and
 * counts. It calls nothing. `failAt` shows a failure at one stage and what is left in place.
 *
 * @param {object} plan  from buildEnrollmentPlan
 * @param {{failAt?: string}} [options]
 */
export function simulateEnrollment(plan, { failAt = '' } = {}) {
  const validation = validateEnrollmentPlan(plan);
  const base = { simulated: true, label: SIMULATION_NOTICE, requestsMade: 0, resourcesCreated: 0, validation };
  if (!validation.valid) {
    return { ...base, outcome: 'invalid_plan', actions: [], blockedBy: validation.issues, preserved: [], message: 'The plan is not valid, so nothing was simulated.' };
  }
  const blocking = list(plan.prerequisites?.items).filter((entry) => entry.state !== ENROLLMENT_STATES.READY);
  const actions = [];
  let stopped = null;
  let created = [];

  for (const stage of plan.stages) {
    let status;
    let reason = '';
    if (stopped) {
      status = 'not_reached';
      reason = `Not reached: stopped at ${stopped.id}.`;
    } else if (stage.id === 'verify-prerequisites') {
      if (blocking.length) {
        status = 'would_stop';
        reason = `Would stop: ${blocking.map((entry) => `${entry.id} is ${entry.state}`).join('; ')}.`;
        stopped = stage;
      } else {
        status = 'would_run';
        reason = 'Every prerequisite is ready, so enrollment would continue.';
      }
    } else if (stage.skip) {
      status = 'would_skip';
      reason = stage.skipReason;
    } else if (failAt && stage.id === failAt) {
      status = 'would_fail';
      reason = 'Failure injected for the simulation.';
      stopped = stage;
    } else {
      status = stage.mutates ? 'would_create' : (stage.action === 'manual' ? 'would_wait_for_person' : 'would_read');
      if (stage.mutates) created.push(stage.target);
      reason = stage.detail;
    }
    actions.push({ order: stage.order, stage: stage.id, title: stage.title, kind: stage.action, target: stage.target, status, reason, label: 'SIMULATED' });
  }

  const outcome = blocking.length ? 'would_not_start' : (stopped ? 'would_fail' : (plan.existingCluster?.outcome === 'already_enrolled' ? 'already_enrolled' : 'would_complete'));
  return {
    ...base,
    outcome,
    actions,
    blockedBy: blocking.map((entry) => ({ id: entry.id, state: entry.state, detail: entry.detail })),
    preserved: stopped && !blocking.length ? created : [],
    wouldHaveCreated: blocking.length ? [] : created,
    message: ({
      would_not_start: 'Live enrollment would not start. Fix every blocked, unsupported and unknown prerequisite first.',
      would_fail: `Enrollment would stop at ${stopped?.id}. Everything already created would be left in place. Nothing is rolled back automatically.`,
      already_enrolled: 'The cluster is already enrolled. Nothing would be created and it would not be imported again.',
      would_complete: 'Every stage would complete. Enrollment itself is not available in this phase.'
    })[outcome]
  };
}
