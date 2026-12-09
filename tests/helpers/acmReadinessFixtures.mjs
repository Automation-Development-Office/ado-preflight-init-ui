/**
 * Fixtures for the O4.4 ACM readiness tests. Reports are built by the real discovery module
 * from realistic probes, and evidence goes through the real store, so a change to either is noticed.
 * Strings that look like secrets are assembled at run time so this file is not itself a secret.
 */
import { fixtureSource } from '../../scripts/lib/autoshiftFixtures.mjs';
import { buildHubDiscovery, failedProbe } from '../../src/hubDiscovery.mjs';
import { buildEnrollmentFacts } from '../../src/acmEnrollment.mjs';
import { createHubEvidenceStore } from '../../src/hubEvidence.mjs';
import { pickAcmReadinessRequest } from '../../src/acmReadinessRequest.mjs';
import { buildAcmReadiness } from '../../src/acmReadiness.mjs';
import { healthyProbes, TARGET_URL } from './enrollmentFixtures.mjs';

export const HUB_HOST = 'https://api.hub.example.com:6443';
export const HUB_TOKEN = ['sha256', '~ACMREADINESSHUBTOKEN0123456789abcdefghijk'].join('');

/** Strings that must never come back out of the endpoint, the store or a log. */
export const CANARIES = Object.freeze({
  hubToken: HUB_TOKEN,
  pullSecret: ['{"auths":{"registry.example.com":{"auth":"', 'Q0FOQVJZUFVMTFNFQ1JFVFZBTFVFMDEyMzQ1Njc4OQ==', '"}}}'].join(''),
  bmcPassword: ['bmc', '-pass-', 'CANARY0123456789'].join(''),
  gitUserinfo: ['https://deploy:', 'GitPassCanary0123456789', '@git.example.com/site.git'].join(''),
  gitPassword: ['GitPass', 'Canary0123456789'].join(''),
  privateKey: ['-----BEGIN ', 'OPENSSH PRIVATE KEY-----\nCANARYPRIVATEKEYBODY0123456789\n-----END ', 'OPENSSH PRIVATE KEY-----'].join(''),
  trustBundle: ['-----BEGIN ', 'CERTIFICATE-----\nMIICANARYTRUSTBUNDLE0123456789\n-----END ', 'CERTIFICATE-----'].join(''),
  ghToken: ['ghp', '_CanaryGithubToken0123456789abcdefgh'].join('')
});

/** A form for method B or C with the hub connection set. */
export function readinessSource(method = 'agent_autoshift', { disconnected = false, autoshift = {}, agent = {}, release, legacy } = {}) {
  const source = fixtureSource(method, disconnected, autoshift);
  source.openshift.token = HUB_TOKEN;
  source.openshift.skip_tls_verify = true;
  Object.assign(source.openshift.agent_installer, agent);
  if (release !== undefined) {
    source.openshift.agent_installer.openshift_version = release;
    source.openshift.agent_installer.autoshift.openshift_patch_version = '';
  }
  if (legacy !== undefined) source.openshift.agent_installer.autoshift.openshift_patch_version = legacy;
  return source;
}

/** What the server would hold after Check hub for these probes. */
export function discoveryFor(probes = healthyProbes(), { includeEnrollment = true, target = { state: 'reachable', httpStatus: 401, scope: 'preflight-server' } } = {}) {
  const discovery = buildHubDiscovery({ probes, targetCluster: 'edge-1', labels: '' });
  if (!includeEnrollment) return discovery;
  const enrollmentFacts = buildEnrollmentFacts(probes);
  enrollmentFacts.targetApi = target ? { apiUrl: TARGET_URL.replace('edge-1', 'edge-1'), ...target } : undefined;
  return { ...discovery, enrollmentFacts };
}

export const deniedProbes = () => Object.fromEntries(Object.keys(healthyProbes()).map((key) => [key, failedProbe(new Error('HTTP 403 forbidden'))]));
export const unreachableProbes = () => Object.fromEntries(Object.keys(healthyProbes()).map((key) => [key, failedProbe(new Error('connect ECONNREFUSED'))]));

/** A store with an injectable clock. */
export function clockedStore(options = {}) {
  const clock = { now: 1_800_000_000_000 };
  const store = createHubEvidenceStore({ now: () => clock.now, ...options });
  return { store, clock };
}

const connectionOf = (source) => ({
  apiHost: source.openshift.api_host,
  token: source.openshift.token,
  skipTlsVerify: source.openshift.skip_tls_verify !== false
});

/**
 * Run the request pipeline the endpoint runs, without a socket: allowlist, evidence lookup,
 * readiness. `checks` are recorded first, the way Check hub would.
 */
export function readinessFor(source, { store = null, discovery = null, gitopsNamespace = '' } = {}) {
  const picked = pickAcmReadinessRequest(source);
  const ns = gitopsNamespace || picked.source.openshift.agent_installer.autoshift?.gitops_namespace || 'openshift-gitops';
  let hubEvidence = null;
  if (store) {
    if (discovery) store.record(connectionOf(picked.source), ns, discovery);
    hubEvidence = store.lookup(connectionOf(picked.source), ns);
  }
  return buildAcmReadiness({ source: picked.source, hubEvidence });
}

export const capability = (result, id) => result.capabilities.find((entry) => entry.id === id);
export const rowOf = (result, capabilityId, rowId) => capability(result, capabilityId)?.rows.find((row) => row.id === rowId);
export const allRows = (result) => result.capabilities.flatMap((entry) => entry.rows.map((row) => ({ ...row, capability: entry.id })));
