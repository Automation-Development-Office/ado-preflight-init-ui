/**
 * AutoShift v2 values schema, pinned to a reviewed upstream revision.
 *
 * Nothing here is invented. Every list is copied from AutoShift's own render-time
 * validation, `autoshift/templates/_validate-cluster-install.tpl`, at the commit below.
 * That template rejects any key it does not recognise when a cluster sets
 * `clusterInstall.createCluster: 'true'`, so these lists are the real contract for the
 * per-cluster values file this module family generates.
 *
 * `tests/autoshift-values.test.mjs` re-reads the upstream template when a checkout is
 * available (AUTOSHIFT_SRC, or /tmp/autoshift-src/autoshiftv2) and fails if these lists
 * drift from it, so a future upstream change is noticed instead of generating files
 * AutoShift would reject.
 *
 * Pure. No I/O.
 */

export const AUTOSHIFT_SCHEMA_REVISION = {
  repository: 'https://github.com/auto-shift/autoshiftv2.git',
  commit: 'afa72330a2d9e09cc51dbd2ebed96345e0f863bc',
  reviewed: '2026-11-25',
  source: 'autoshift/templates/_validate-cluster-install.tpl, _validate-disconnected.tpl'
};

export const AUTOSHIFT_SCHEMA = {
  clusterInstall: [
    'createCluster', 'platform', 'baseDomain', 'openshiftVersion', 'cpuArch', 'clusterImageSet',
    'openshiftChannel', 'controlPlaneAgents', 'workerAgents', 'apiVip', 'ingressVip',
    'mastersSchedulable', 'cpuPartitioning', 'fips', 'installAttemptsLimit', 'pullSecretRef',
    'bmcCredentialRef', 'bmcEndpoint', 'secretSourceNamespace', 'sshPublicKey', 'sshPublicKeyRef',
    'ntpSources', 'klusterletAddons', 'diskPartitions'
  ],
  host: [
    'role', 'bmcIP', 'bmcPrefix', 'bmcEndpoint', 'bmcCredentialRef', 'bootMACAddress', 'primaryMac',
    'rootDeviceHints', 'interfaces', 'networking'
  ],
  networking: [
    'clusterNetwork', 'machineNetwork', 'serviceNetwork', 'interfaces', 'routes', 'dns',
    'ovsBridges', 'ovnMappings', 'nodeSelector'
  ],
  interface: ['type', 'name', 'state', 'mode', 'mtu', 'mac', 'miimon', 'ports', 'ipv4', 'ipv6', 'id', 'base'],
  route: ['destination', 'gateway', 'interface', 'metric', 'tableId'],
  disconnected: ['mirrorRegistry', 'useIDMS', 'disableDefaultCatalogs', 'catalogs', 'osImages', 'releaseSignatures'],
  mirrorRegistry: ['host', 'path', 'ca', 'caRef', 'mirrors', 'tagMirrors', 'releaseImage'],
  mirrorEntry: ['source', 'mirror'],
  caRef: ['name', 'key', 'namespace'],
  clusterConfig: ['clusterSet', 'versionTag', 'images', 'networking', 'hosts', 'disconnected', 'clusterInstall']
};

/** Keys the per-cluster file may carry at `clusters.<name>`. */
export const AUTOSHIFT_CLUSTER_KEYS = ['config', 'labels'];

/** Chart-level keys the generated global.yaml may carry (autoshift/values/global.yaml). */
export const AUTOSHIFT_GLOBAL_KEYS = [
  'autoshift', 'autoshiftGitRepo', 'autoshiftGitBranchTag', 'autoshiftOciRepo', 'autoshiftOciVersion',
  'gitopsNamespace', 'policyGenerator', 'versionedClusterSets', 'excludePolicies', 'revisionHistoryLimit'
];

const LABEL_KEY = /^[A-Za-z0-9]([-A-Za-z0-9_.]*[A-Za-z0-9])?(\/[A-Za-z0-9]([-A-Za-z0-9_.]*[A-Za-z0-9])?)?$/;

export function isValidLabelName(name) {
  return LABEL_KEY.test(String(name ?? ''));
}

function unknownKeys(object, allowed, path, issues) {
  if (!object || typeof object !== 'object' || Array.isArray(object)) return;
  for (const name of Object.keys(object)) {
    if (!allowed.includes(name)) {
      issues.push({
        path: `${path}.${name}`,
        message: `${path}.${name} is not a field AutoShift recognises (valid: ${allowed.join(', ')}).`
      });
    }
  }
}

/**
 * Check one generated per-cluster values document against the pinned schema.
 * Mirrors the structure checks AutoShift runs; it does not run Helm.
 *
 * @returns {{ ok: boolean, issues: Array<{path: string, message: string}>, revision: object }}
 */
export function validateClusterValuesDocument(doc) {
  const issues = [];
  const clusters = doc?.clusters;
  if (!clusters || typeof clusters !== 'object' || Array.isArray(clusters)) {
    issues.push({ path: 'clusters', message: 'clusters must be a map keyed by cluster name.' });
  } else {
    for (const [name, cluster] of Object.entries(clusters)) {
      const base = `clusters.${name}`;
      unknownKeys(cluster, AUTOSHIFT_CLUSTER_KEYS, base, issues);
      const config = cluster?.config || {};
      unknownKeys(config, AUTOSHIFT_SCHEMA.clusterConfig, `${base}.config`, issues);
      unknownKeys(config.clusterInstall, AUTOSHIFT_SCHEMA.clusterInstall, `${base}.config.clusterInstall`, issues);
      unknownKeys(config.networking, AUTOSHIFT_SCHEMA.networking, `${base}.config.networking`, issues);
      for (const [host, hostValue] of Object.entries(config.hosts || {})) {
        unknownKeys(hostValue, AUTOSHIFT_SCHEMA.host, `${base}.config.hosts.${host}`, issues);
      }
      for (const [id, iface] of Object.entries(config.networking?.interfaces || {})) {
        unknownKeys(iface, AUTOSHIFT_SCHEMA.interface, `${base}.config.networking.interfaces.${id}`, issues);
      }
      for (const [id, route] of Object.entries(config.networking?.routes || {})) {
        unknownKeys(route, AUTOSHIFT_SCHEMA.route, `${base}.config.networking.routes.${id}`, issues);
      }
      const disconnected = config.disconnected;
      if (disconnected) {
        unknownKeys(disconnected, AUTOSHIFT_SCHEMA.disconnected, `${base}.config.disconnected`, issues);
        const registry = disconnected.mirrorRegistry;
        unknownKeys(registry, AUTOSHIFT_SCHEMA.mirrorRegistry, `${base}.config.disconnected.mirrorRegistry`, issues);
        (registry?.mirrors || []).forEach((entry, index) => {
          unknownKeys(entry, AUTOSHIFT_SCHEMA.mirrorEntry, `${base}.config.disconnected.mirrorRegistry.mirrors[${index}]`, issues);
          if (!entry?.source) {
            issues.push({ path: `${base}.config.disconnected.mirrorRegistry.mirrors[${index}].source`, message: 'mirror source is required.' });
          }
        });
        unknownKeys(registry?.caRef, AUTOSHIFT_SCHEMA.caRef, `${base}.config.disconnected.mirrorRegistry.caRef`, issues);
        if ((registry?.mirrors || []).length && !registry?.host) {
          issues.push({ path: `${base}.config.disconnected.mirrorRegistry.host`, message: 'mirrorRegistry.host is required when mirrors are defined.' });
        }
      }
      for (const labelName of Object.keys(cluster?.labels || {})) {
        if (!LABEL_KEY.test(labelName)) {
          issues.push({ path: `${base}.labels.${labelName}`, message: `Label "${labelName}" is not a valid label name.` });
        }
      }
      const install = config.clusterInstall;
      if (install) {
        if (!install.openshiftVersion && !install.clusterImageSet) {
          issues.push({ path: `${base}.config.clusterInstall.openshiftVersion`, message: 'openshiftVersion or clusterImageSet is required.' });
        }
        if ((install.platform || 'baremetal') === 'baremetal' && !install.sshPublicKey && !install.sshPublicKeyRef) {
          issues.push({ path: `${base}.config.clusterInstall.sshPublicKey`, message: 'sshPublicKey or sshPublicKeyRef is required.' });
        }
        if (!install.pullSecretRef) {
          issues.push({ path: `${base}.config.clusterInstall.pullSecretRef`, message: 'pullSecretRef is required.' });
        }
      }
    }
  }
  return { ok: issues.length === 0, issues, revision: AUTOSHIFT_SCHEMA_REVISION };
}

export function validateGlobalValuesDocument(doc) {
  const issues = [];
  unknownKeys(doc, AUTOSHIFT_GLOBAL_KEYS, 'global', issues);
  return { ok: issues.length === 0, issues, revision: AUTOSHIFT_SCHEMA_REVISION };
}
