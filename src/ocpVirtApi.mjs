/**
 * Read-only OpenShift Virtualization discovery and readiness (server side).
 *
 * Both runners take ONLY a `get(path)` function. They are never handed the
 * access-review method, so they cannot send anything but GET. Nothing here
 * writes to the cluster, to disk or to the preflight JSON.
 *
 * API versions are not assumed. `/apis` says which groups exist and which
 * version each prefers, and `/apis/<group>/<version>` says which resources it
 * serves. A resource is `api_missing` only when that discovery was readable and
 * did not list it. A 404 on a list that discovery said exists is `unavailable`.
 * A 404 never turns into "none found".
 *
 * Safe text only: messages are fixed sentences. No URL, token or response body
 * is copied into a result.
 */

import {
  DEFAULT_OS_IMAGES_NAMESPACE,
  buildVirtDiscovery,
  parseDataVolumes,
  parseLimitRanges,
  parseNamespacedInstanceTypes,
  parsePreferences,
  parsePvcs,
  parseResourceQuotas,
  parseStorageClasses,
  parseStorageProfiles,
  parseVirtualMachines,
  parseVmTemplates,
  vmCountLimit
} from './ocpVirtDiscovery.mjs';
import {
  OCP_VIRT_OPERATOR_NAMESPACE,
  classifyOcpVirtualization
} from './ocpVirtualizationCheck.mjs';
import {
  RESOURCE_LABELS,
  RESOURCE_STATE,
  cleanNamespaceList,
  isUnreadableState
} from './ocpVirtResourceStates.mjs';
import { ERROR_KIND, SAFE_KIND_MESSAGE } from './ocpApiTransport.mjs';

const enc = (value) => encodeURIComponent(String(value));
const LIST_LIMIT = 'limit=500';

/**
 * Where each list lives. `group` is the API group, `plural` the resource name that
 * discovery must list, and `path(version, scope)` builds the GET path for the
 * version discovery chose. Core resources are always v1.
 */
export const DISCOVERY_RESOURCES = Object.freeze({
  namespaces: { core: true, plural: 'namespaces', path: () => `/api/v1/namespaces?${LIST_LIMIT}` },
  pvcs: {
    core: true,
    plural: 'persistentvolumeclaims',
    path: (v, s) => `/api/v1/namespaces/${enc(s.namespace)}/persistentvolumeclaims?${LIST_LIMIT}`
  },
  resourceQuotas: {
    core: true,
    plural: 'resourcequotas',
    path: (v, s) => `/api/v1/namespaces/${enc(s.namespace)}/resourcequotas`
  },
  limitRanges: {
    core: true,
    plural: 'limitranges',
    path: (v, s) => `/api/v1/namespaces/${enc(s.namespace)}/limitranges`
  },
  storageClasses: {
    group: 'storage.k8s.io',
    plural: 'storageclasses',
    path: (v) => `/apis/storage.k8s.io/${v}/storageclasses`
  },
  storageProfiles: {
    group: 'cdi.kubevirt.io',
    plural: 'storageprofiles',
    path: (v) => `/apis/cdi.kubevirt.io/${v}/storageprofiles`
  },
  networkAttachments: {
    group: 'k8s.cni.cncf.io',
    plural: 'network-attachment-definitions',
    path: (v) => `/apis/k8s.cni.cncf.io/${v}/network-attachment-definitions?${LIST_LIMIT}`
  },
  dataSources: {
    group: 'cdi.kubevirt.io',
    plural: 'datasources',
    path: (v, s) => `/apis/cdi.kubevirt.io/${v}/namespaces/${enc(s.namespace)}/datasources?${LIST_LIMIT}`
  },
  dataVolumes: {
    group: 'cdi.kubevirt.io',
    plural: 'datavolumes',
    path: (v, s) => `/apis/cdi.kubevirt.io/${v}/namespaces/${enc(s.namespace)}/datavolumes?${LIST_LIMIT}`
  },
  templates: {
    group: 'template.openshift.io',
    plural: 'templates',
    path: (v) => `/apis/template.openshift.io/${v}/namespaces/openshift/templates`
      + `?labelSelector=${enc('template.kubevirt.io/type=base')}&${LIST_LIMIT}`
  },
  instanceTypes: {
    group: 'instancetype.kubevirt.io',
    plural: 'virtualmachineclusterinstancetypes',
    path: (v) => `/apis/instancetype.kubevirt.io/${v}/virtualmachineclusterinstancetypes?${LIST_LIMIT}`
  },
  namespacedInstanceTypes: {
    group: 'instancetype.kubevirt.io',
    plural: 'virtualmachineinstancetypes',
    path: (v) => `/apis/instancetype.kubevirt.io/${v}/virtualmachineinstancetypes?${LIST_LIMIT}`
  },
  clusterPreferences: {
    group: 'instancetype.kubevirt.io',
    plural: 'virtualmachineclusterpreferences',
    path: (v) => `/apis/instancetype.kubevirt.io/${v}/virtualmachineclusterpreferences?${LIST_LIMIT}`
  },
  namespacedPreferences: {
    group: 'instancetype.kubevirt.io',
    plural: 'virtualmachinepreferences',
    path: (v) => `/apis/instancetype.kubevirt.io/${v}/virtualmachinepreferences?${LIST_LIMIT}`
  },
  virtualMachines: {
    group: 'kubevirt.io',
    plural: 'virtualmachines',
    path: (v, s) => `/apis/kubevirt.io/${v}/namespaces/${enc(s.namespace)}/virtualmachines?${LIST_LIMIT}`
  },
  operatorCsv: {
    group: 'operators.coreos.com',
    plural: 'clusterserviceversions',
    path: (v, s) => `/apis/operators.coreos.com/${v}/namespaces/${enc(s.namespace)}/clusterserviceversions`
  },
  hyperconverged: {
    group: 'hco.kubevirt.io',
    plural: 'hyperconvergeds',
    path: (v, s) => `/apis/hco.kubevirt.io/${v}/namespaces/${enc(s.namespace)}/hyperconvergeds`
  },
  kubevirt: {
    group: 'kubevirt.io',
    plural: 'kubevirts',
    path: (v, s) => `/apis/kubevirt.io/${v}/namespaces/${enc(s.namespace)}/kubevirts`
  }
});

/** APIs the VM role needs. Reported in the readiness answer. */
const REQUIRED_APIS = Object.freeze([
  { key: 'virtualMachines', label: 'VirtualMachine (kubevirt.io)' },
  { key: 'dataSources', label: 'DataSource (cdi.kubevirt.io)' },
  { key: 'instanceTypes', label: 'VirtualMachineClusterInstancetype (instancetype.kubevirt.io)' },
  { key: 'clusterPreferences', label: 'VirtualMachineClusterPreference (instancetype.kubevirt.io)' }
]);

/* ----------------------------------------------------------- API discovery */

function stateForFailure(failure) {
  if (failure?.kind === ERROR_KIND.UNAUTHORIZED) return RESOURCE_STATE.UNAUTHORIZED;
  if (failure?.kind === ERROR_KIND.FORBIDDEN) return RESOURCE_STATE.ACCESS_DENIED;
  return RESOURCE_STATE.UNAVAILABLE;
}

/**
 * One API context per run. `/apis` and each `/apis/<group>/<version>` are read once
 * and shared by every resource that needs them.
 */
export function createApiContext(get) {
  let groupsRead;
  const groupVersionReads = new Map();
  const readGroups = () => {
    if (!groupsRead) groupsRead = get('/apis');
    return groupsRead;
  };
  const readGroupVersion = (group, version) => {
    const key = `${group}/${version}`;
    if (!groupVersionReads.has(key)) groupVersionReads.set(key, get(`/apis/${enc(group)}/${enc(version)}`));
    return groupVersionReads.get(key);
  };
  const resolutions = new Map();

  const resolve = (definition) => {
    if (definition.core) return Promise.resolve({ state: RESOURCE_STATE.OK, version: 'v1' });
    const key = `${definition.group}/${definition.plural}`;
    if (!resolutions.has(key)) {
      resolutions.set(key, (async () => {
        const groups = await readGroups();
        if (!groups.ok) return { state: stateForFailure(groups), failure: groups };
        const known = Array.isArray(groups.body?.groups) ? groups.body.groups : [];
        const group = known.find((item) => item?.name === definition.group);
        if (!group) return { state: RESOURCE_STATE.API_MISSING };
        const versions = [
          group.preferredVersion?.version,
          ...(Array.isArray(group.versions) ? group.versions.map((v) => v?.version) : [])
        ].filter((v, i, all) => v && all.indexOf(v) === i).slice(0, 4);
        for (const version of versions) {
          // eslint-disable-next-line no-await-in-loop
          const served = await readGroupVersion(definition.group, version);
          if (!served.ok) {
            if (served.kind === ERROR_KIND.NOT_FOUND) continue;
            return { state: stateForFailure(served), failure: served };
          }
          const names = Array.isArray(served.body?.resources) ? served.body.resources.map((r) => r?.name) : [];
          if (names.includes(definition.plural)) return { state: RESOURCE_STATE.OK, version };
        }
        return { state: RESOURCE_STATE.API_MISSING };
      })());
    }
    return resolutions.get(key);
  };

  return { get, resolve };
}

/**
 * Read one list. Never throws.
 * @returns {Promise<{ key: string, state: string, version?: string, list: object,
 *   truncated: boolean, kind?: string, status?: number }>}
 */
export async function readResource(ctx, key, scope = {}) {
  const definition = DISCOVERY_RESOURCES[key];
  const empty = { items: [] };
  const resolved = await ctx.resolve(definition);
  if (resolved.state !== RESOURCE_STATE.OK) {
    return { key, state: resolved.state, list: empty, truncated: false, kind: resolved.failure?.kind, status: resolved.failure?.status };
  }
  const response = await ctx.get(definition.path(resolved.version, scope));
  if (!response.ok) {
    // A 404 here is not "none found": discovery said this API exists.
    return {
      key,
      state: stateForFailure(response),
      version: resolved.version,
      list: empty,
      truncated: false,
      kind: response.kind,
      status: response.status
    };
  }
  const list = response.body && typeof response.body === 'object' ? response.body : empty;
  const count = Array.isArray(list.items) ? list.items.length : 0;
  return {
    key,
    state: count ? RESOURCE_STATE.OK : RESOURCE_STATE.EMPTY,
    version: resolved.version,
    list,
    truncated: Boolean(list?.metadata?.continue)
  };
}

const KIND_MESSAGE_FOR_UNAVAILABLE = (kind) => SAFE_KIND_MESSAGE[kind] || SAFE_KIND_MESSAGE[ERROR_KIND.SERVER];

/** Fixed, safe sentence for one outcome. Never carries cluster data. */
export function describeOutcome(outcome) {
  const label = RESOURCE_LABELS[outcome.key] || outcome.key;
  const count = Array.isArray(outcome.list?.items) ? outcome.list.items.length : 0;
  let message = '';
  switch (outcome.state) {
    case RESOURCE_STATE.EMPTY:
      message = `No ${label} found.`;
      break;
    case RESOURCE_STATE.API_MISSING:
      message = `The ${label} API is not installed on this cluster.`;
      break;
    case RESOURCE_STATE.UNAUTHORIZED:
      message = `Authentication failed: the token was rejected, so ${label} could not be read.`;
      break;
    case RESOURCE_STATE.ACCESS_DENIED:
      message = `Access denied: the identity cannot list ${label}. This is not the same as none existing.`;
      break;
    case RESOURCE_STATE.UNAVAILABLE:
      message = `${label[0].toUpperCase()}${label.slice(1)} could not be read. ${KIND_MESSAGE_FOR_UNAVAILABLE(outcome.kind)}`;
      break;
    default:
      message = outcome.truncated ? `Only the first ${count} ${label} were read.` : '';
  }
  return {
    state: outcome.state,
    count,
    ...(outcome.version ? { version: outcome.version } : {}),
    truncated: Boolean(outcome.truncated),
    message
  };
}

/* ---------------------------------------------------------------- Readiness */

/**
 * OpenShift Virtualization readiness: operator, HyperConverged, KubeVirt, and the
 * APIs the VM role needs. Used by both /api/openshift/virtualization-check and
 * the discovery run, so they cannot disagree.
 */
export async function runVirtualizationReadiness(ctx) {
  const scope = { namespace: OCP_VIRT_OPERATOR_NAMESPACE };
  const [csv, hco, kubevirt, ...apiStates] = await Promise.all([
    readResource(ctx, 'operatorCsv', scope),
    readResource(ctx, 'hyperconverged', scope),
    readResource(ctx, 'kubevirt', scope),
    ...REQUIRED_APIS.map((api) => ctx.resolve(DISCOVERY_RESOURCES[api.key]))
  ]);

  const errors = [csv, hco, kubevirt]
    .filter((outcome) => isUnreadableState(outcome.state))
    .map((outcome) => ({
      path: outcome.key,
      error: describeOutcome(outcome).message,
      kind: outcome.kind,
      status: outcome.status
    }));

  const classified = classifyOcpVirtualization({
    csvList: csv.list,
    hyperconvergedList: hco.list,
    // Not read (API absent or unreadable) means KubeVirt is not part of the verdict.
    kubevirtList: kubevirt.state === RESOURCE_STATE.OK || kubevirt.state === RESOURCE_STATE.EMPTY
      ? kubevirt.list
      : undefined,
    errors
  });

  const apis = REQUIRED_APIS.map((api, index) => ({
    key: api.key,
    label: api.label,
    state: apiStates[index].state,
    ...(apiStates[index].version ? { version: apiStates[index].version } : {})
  }));
  return { ...classified, apis };
}

/** Body for POST /api/openshift/virtualization-check. */
export async function runVirtualizationCheck({ get }) {
  return runVirtualizationReadiness(createApiContext(get));
}

/* ----------------------------------------------------------------- Discovery */

const UNREADABLE_BY_KIND = {
  [ERROR_KIND.UNAUTHORIZED]: 'authentication_failed',
  [ERROR_KIND.TIMEOUT]: 'api_unavailable',
  [ERROR_KIND.NETWORK]: 'api_unavailable',
  [ERROR_KIND.TLS]: 'api_unavailable'
};

const emptySection = () => ({ state: RESOURCE_STATE.UNAVAILABLE, count: 0, truncated: false, message: '' });

function itemsOf(outcome) {
  return Array.isArray(outcome?.list?.items) ? outcome.list : { items: [] };
}

/**
 * Full read-only discovery for the Step 4 form.
 *
 * @param {{ get: Function, sourceNamespace?: string, namespaces?: string[],
 *   vmName?: string, now?: () => Date }} options
 *   `namespaces` is the explicit list the user selected. Only these get
 *   quota, limit range and VM reads. Nothing is read across every namespace.
 */
export async function runVirtDiscovery({
  get,
  sourceNamespace = DEFAULT_OS_IMAGES_NAMESPACE,
  namespaces = [],
  vmName = '',
  now = () => new Date()
}) {
  const source = String(sourceNamespace || '').trim() || DEFAULT_OS_IMAGES_NAMESPACE;
  const selected = cleanNamespaceList(namespaces);
  const discoveredAt = now().toISOString();

  // Is the API answering, and is the token accepted? Stop here if not.
  const version = await get('/version');
  if (!version.ok && UNREADABLE_BY_KIND[version.kind]) {
    const errors = Object.fromEntries(
      ['namespaces', 'storageClasses', 'networkAttachments', 'guestOsImages', 'instanceTypes']
        .map((key) => [key, version.message])
    );
    return {
      ...buildVirtDiscovery({}, { errors, sourceNamespace: source }),
      schemaVersion: 2,
      status: UNREADABLE_BY_KIND[version.kind],
      connection: { kind: version.kind, message: version.message },
      scope: { sourceNamespace: source, namespaces: selected },
      resources: {},
      discoveredAt
    };
  }

  const ctx = createApiContext(get);
  const clusterKeys = [
    'namespaces', 'storageClasses', 'storageProfiles', 'networkAttachments', 'dataSources',
    'dataVolumes', 'pvcs', 'templates', 'instanceTypes', 'namespacedInstanceTypes',
    'clusterPreferences', 'namespacedPreferences'
  ];
  const scopeFor = (key) => (['dataSources', 'dataVolumes', 'pvcs'].includes(key) ? { namespace: source } : {});

  const [readiness, clusterOutcomes, perNamespaceOutcomes] = await Promise.all([
    runVirtualizationReadiness(ctx),
    Promise.all(clusterKeys.map((key) => readResource(ctx, key, scopeFor(key)))),
    Promise.all(selected.map(async (namespace) => {
      const [quotas, limits, vms] = await Promise.all([
        readResource(ctx, 'resourceQuotas', { namespace }),
        readResource(ctx, 'limitRanges', { namespace }),
        readResource(ctx, 'virtualMachines', { namespace })
      ]);
      return { namespace, quotas, limits, vms };
    }))
  ]);

  const by = Object.fromEntries(clusterOutcomes.map((outcome) => [outcome.key, outcome]));
  const resources = Object.fromEntries(clusterOutcomes.map((outcome) => [outcome.key, describeOutcome(outcome)]));

  const perNamespace = {};
  perNamespaceOutcomes.forEach(({ namespace, quotas, limits, vms }) => {
    const quotaItems = parseResourceQuotas(itemsOf(quotas));
    const vmItems = parseVirtualMachines(itemsOf(vms));
    const vmsRead = vms.state === RESOURCE_STATE.OK || vms.state === RESOURCE_STATE.EMPTY;
    perNamespace[namespace] = {
      resourceQuotas: { ...describeOutcome(quotas), items: quotaItems },
      limitRanges: { ...describeOutcome(limits), items: parseLimitRanges(itemsOf(limits)) },
      virtualMachines: { ...describeOutcome(vms), items: vmItems },
      vmCountLimit: vmCountLimit(quotaItems),
      // null = unknown (the VM list could not be read). Never "no conflict".
      nameConflict: vmName && vmsRead ? vmItems.some((vm) => vm.name === vmName) : null
    };
  });

  // The five lists the form already used keep their shape; `errors` says why a list is missing.
  const errors = {};
  clusterOutcomes.forEach((outcome) => {
    if (isUnreadableState(outcome.state)) errors[outcome.key] = describeOutcome(outcome).message;
  });

  const legacy = buildVirtDiscovery(
    {
      namespaces: itemsOf(by.namespaces),
      networkAttachments: itemsOf(by.networkAttachments),
      dataSources: itemsOf(by.dataSources),
      instanceTypes: itemsOf(by.instanceTypes)
    },
    {
      storageClasses: parseStorageClasses(itemsOf(by.storageClasses)).map((sc) => ({ name: sc.name, default: sc.default })),
      errors,
      sourceNamespace: source
    }
  );

  const unreadable = [
    ...Object.values(resources),
    ...Object.values(perNamespace).flatMap((ns) => [ns.resourceQuotas, ns.limitRanges, ns.virtualMachines])
  ].some((section) => isUnreadableState(section.state) || section.truncated);

  const other = (key, items) => ({ ...(resources[key] || emptySection()), items });
  return {
    ...legacy,
    schemaVersion: 2,
    status: unreadable ? 'partial' : 'complete',
    discoveredAt,
    cluster: {
      version: String(version.ok ? version.body?.gitVersion || '' : ''),
      platform: String(version.ok ? version.body?.platform || '' : '')
    },
    scope: { sourceNamespace: source, namespaces: selected },
    readiness,
    resources,
    storage: {
      classes: parseStorageClasses(itemsOf(by.storageClasses)),
      profiles: parseStorageProfiles(itemsOf(by.storageProfiles))
    },
    instanceTypeDetails: {
      namespaced: parseNamespacedInstanceTypes(itemsOf(by.namespacedInstanceTypes)),
      clusterPreferences: parsePreferences(itemsOf(by.clusterPreferences)),
      namespacedPreferences: parsePreferences(itemsOf(by.namespacedPreferences))
    },
    // Found, but the VM role boots from a DataSource only, so none of these are choices.
    otherBootSources: {
      note: 'The provisioning role boots from a DataSource only. These are listed for information.',
      pvcs: other('pvcs', parsePvcs(itemsOf(by.pvcs))),
      dataVolumes: other('dataVolumes', parseDataVolumes(itemsOf(by.dataVolumes))),
      templates: other('templates', parseVmTemplates(itemsOf(by.templates)))
    },
    perNamespace
  };
}
