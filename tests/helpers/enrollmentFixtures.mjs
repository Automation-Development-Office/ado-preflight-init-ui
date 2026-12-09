/**
 * Fixtures for the ACM enrollment tests: a form, and a hub-discovery answer built by the
 * real discovery module from realistic probes, so a change to either module is noticed.
 */
import { buildHubDiscovery, okProbe } from '../../src/hubDiscovery.mjs';
import { buildEnrollmentFacts } from '../../src/acmEnrollment.mjs';

export const CANARY = {
  hubToken: 'sha256~FAKECANARYHUBTOKEN0123456789abcdefghijklmnop',
  pullSecret: '{"auths":{"registry.example.com":{"auth":"Q0FOQVJZUFVMTFNFQ1JFVFZBTFVFMDEyMzQ1Njc4OQ=="}}}',
  sshKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAICANARYSSHKEY0123456789abcdefghijklmnop canary@example',
  trustBundle: '-----BEGIN CERTIFICATE-----\nMIICANARYTRUSTBUNDLE0123456789\n-----END CERTIFICATE-----',
  kubeconfigToken: 'eyJhbGciOiJSUzI1NiJ9.CANARYKUBECONFIGTOKEN0123456789.signature0123456789abcdef'
};

export function formData({ method = 'agent_autoshift', importMethod = 'auto', clusterSet = 'managed', profile = 'managed', disconnected = false, attest = {}, extra = {}, autoshift = {} } = {}) {
  return {
    openshift: {
      api_host: 'https://api.hub.example.com:6443',
      token: CANARY.hubToken,
      skip_tls_verify: true,
      agent_installer: {
        install_method: method,
        cluster_name: 'edge-1',
        base_domain: 'example.com',
        disconnected,
        disconnected_registry: disconnected ? 'quay.io/openshift-release-dev/ocp-release: registry.example.com:8443/ocp/release' : '',
        pull_secret: CANARY.pullSecret,
        ssh_public_key: CANARY.sshKey,
        additional_trust_bundle: CANARY.trustBundle,
        autoshift: {
          cluster_set: clusterSet,
          profile,
          enrollment_method: importMethod,
          enrollment_attest_hub_path: attest.hubTargetPath ? 'true' : '',
          enrollment_attest_permissions: attest.permissions ? 'true' : '',
          enrollment_attest_images: attest.images ? 'true' : '',
          labels: 'acm-channel=release-2.17',
          ...autoshift
        },
        ...extra
      }
    }
  };
}

export const TARGET_URL = 'https://api.edge-1.example.com:6443';

export function healthyProbes({ clusters = [], sets = ['managed'], acmVersion = '2.17.0', controllerPods = [{ status: { phase: 'Running', containerStatuses: [{ ready: true }] } }, { status: { phase: 'Running', containerStatuses: [{ ready: true }] } }], mce = true } = {}) {
  const subs = [
    { metadata: { name: 'acm', namespace: 'open-cluster-management' }, spec: { name: 'advanced-cluster-management', channel: 'release-2.17' }, status: { installedCSV: `advanced-cluster-management.v${acmVersion}`, state: 'AtLatestKnown' } },
    { metadata: { name: 'gitops', namespace: 'openshift-gitops-operator' }, spec: { name: 'openshift-gitops-operator', channel: 'gitops-1.22' }, status: { installedCSV: 'openshift-gitops-operator.v1.22.0', state: 'AtLatestKnown' } }
  ];
  if (mce) subs.push({ metadata: { name: 'mce', namespace: 'multicluster-engine' }, spec: { name: 'multicluster-engine', channel: 'stable-2.12' }, status: { installedCSV: 'multicluster-engine.v2.12.0', state: 'AtLatestKnown' } });
  return {
    clusterVersion: okProbe({ spec: { channel: 'stable-4.20' }, status: { desired: { version: '4.20.5' }, conditions: [] } }),
    subscriptions: okProbe({ items: subs }),
    multiClusterHubs: okProbe({ items: [{ metadata: { name: 'multiclusterhub', namespace: 'open-cluster-management' }, status: { phase: 'Running', currentVersion: acmVersion } }] }),
    argoCds: okProbe({ items: [{ metadata: { name: 'openshift-gitops' }, status: { phase: 'Available', repo: 'Running' } }] }),
    applicationSets: okProbe({ items: [] }),
    managedClusterSets: okProbe({ items: sets.map((name) => ({ metadata: { name } })) }),
    managedClusters: okProbe({ items: clusters }),
    acmCliDownloads: okProbe({ status: { availableReplicas: 1 } }),
    acmCsv: okProbe({ status: { phase: 'Succeeded' } }),
    gitopsCsv: okProbe({ status: { phase: 'Succeeded' } }),
    managedClusterApi: okProbe({ resources: [{ name: 'managedclusters' }, { name: 'managedclusters/status' }] }),
    klusterletAddonApi: okProbe({ resources: [{ name: 'klusteletaddonconfigs' }] }),
    importControllerPods: okProbe({ items: controllerPods }),
    mceCsv: okProbe({ status: { phase: 'Succeeded' } })
  };
}

export function managedCluster({ name = 'edge-1', clusterSet = 'managed', urls = [TARGET_URL], available = true, joined = true, denied = false, extra = [] } = {}) {
  const conditions = [
    { type: 'HubAcceptedManagedCluster', status: 'True' },
    { type: 'ManagedClusterJoined', status: joined ? 'True' : 'False' },
    { type: 'ManagedClusterConditionAvailable', status: available ? 'True' : 'False' },
    ...(denied ? [{ type: 'HubDeniedManagedCluster', status: 'True' }] : []),
    ...extra
  ];
  return {
    metadata: { name, labels: clusterSet ? { 'cluster.open-cluster-management.io/clusterset': clusterSet } : {} },
    spec: { hubAcceptsClient: true, managedClusterClientConfigs: urls.map((url) => ({ url })) },
    status: { conditions }
  };
}

/** The hub-discovery response the server would return, as the form receives it. */
export function discoveryFrom(probes, { target = { state: 'reachable', httpStatus: 401, scope: 'preflight-server' }, targetApiUrl = TARGET_URL, apiHost = 'https://api.hub.example.com:6443' } = {}) {
  const discovery = buildHubDiscovery({ probes, targetCluster: 'edge-1', labels: 'acm-channel=release-2.17' });
  const enrollmentFacts = buildEnrollmentFacts(probes);
  enrollmentFacts.targetApi = target ? { apiUrl: targetApiUrl, ...target } : undefined;
  return { ...discovery, enrollmentFacts, apiHost, checkedAt: '2026-11-25T00:00:00.000Z' };
}

export const READY_ATTEST = { hubTargetPath: true, permissions: true, images: true };
