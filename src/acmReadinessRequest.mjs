/**
 * The request allowlist for POST /api/openshift-agent/acm-readiness (O4.4).
 *
 * The readiness endpoint is server-authoritative. It accepts the FORM STATE and nothing that
 * claims a result. This module is the whole boundary: it copies the fields the validators read
 * and drops everything else. There is no field for a validation result, a compatibility
 * assessment, a readiness state, a hub discovery finding or an evidence record, so none of them
 * can be accepted, even by mistake.
 *
 * Also dropped, on purpose:
 *   - the pull secret (no ACM validator reads it)
 *   - BMC user names and passwords (only the BMC address is read)
 *   - repository paths and Git URLs for the server to fetch (a Git URL is read as TEXT to be
 *     checked and written into a values file. The server never fetches it.)
 *
 * Pure. Never throws: a missing or malformed field becomes an empty value, and the validators
 * report it.
 */

import { AUTOSHIFT_DEFAULTS } from './openshiftInstallMethods.mjs';
import { NODE_VALIDATION_NODE_FIELDS } from './agentNodes.mjs';

const MAX_NODES = 64;
const SHORT = 4096;
const LONG = 20000;
const CERTIFICATE = 100000;

/** `openshift.agent_installer` keys the ACM validators and generators read. */
export const ACM_REQUEST_AGENT_FIELDS = Object.freeze({
  install_method: SHORT,
  cluster_name: SHORT,
  base_domain: SHORT,
  openshift_version: SHORT,
  machine_network_cidr: SHORT,
  cluster_network_cidr: SHORT,
  cluster_network_host_prefix: SHORT,
  service_network_cidr: SHORT,
  api_vip: SHORT,
  ingress_vip: SHORT,
  ntp_sources: SHORT,
  kernel_arguments: SHORT,
  boot_artifacts_base_url: SHORT,
  ssh_public_key: SHORT,
  additional_trust_bundle: CERTIFICATE,
  proxy_http: SHORT,
  proxy_https: SHORT,
  proxy_no_proxy: SHORT,
  disconnected_registry: LONG
});

/** Node fields: the node validation allowlist plus the BMC address. Never a BMC credential. */
export const ACM_REQUEST_NODE_FIELDS = Object.freeze([...new Set([...NODE_VALIDATION_NODE_FIELDS, 'bmcIP'])]);

export const ACM_REQUEST_AUTOSHIFT_FIELDS = Object.freeze(Object.keys(AUTOSHIFT_DEFAULTS));

export const ACM_REQUEST_FIELDS = Object.freeze({
  top: Object.freeze(['deployment_mode', 'connectivity', 'openshift', 'aap', 'git']),
  openshift: Object.freeze(['api_host', 'token', 'skip_tls_verify', 'agent_installer']),
  aap: Object.freeze(['git_url']),
  git: Object.freeze(['url']),
  agent_installer: Object.freeze([...Object.keys(ACM_REQUEST_AGENT_FIELDS), 'disconnected', 'nodes', 'autoshift']),
  node: ACM_REQUEST_NODE_FIELDS,
  autoshift: ACM_REQUEST_AUTOSHIFT_FIELDS
});

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** A scalar becomes a bounded string. An object, array or function becomes empty. */
function scalar(value, max) {
  if (typeof value === 'string') return value.slice(0, max);
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

/** Copy only the allowlisted keys that are present. */
function pickScalars(input, keys, max) {
  const out = {};
  if (!isObject(input)) return out;
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(input, key)) continue;
    const limit = typeof max === 'function' ? max(key) : max;
    out[key] = scalar(input[key], limit);
  }
  return out;
}

function pickNode(node) {
  const out = {};
  if (!isObject(node)) return out;
  for (const key of ACM_REQUEST_NODE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(node, key)) continue;
    const value = node[key];
    // A bond switch is a boolean. Everything else a node carries is text.
    out[key] = key === 'bondEnabled' ? value === true : scalar(value, 1024);
  }
  return out;
}

/**
 * @param {unknown} body  the parsed JSON body
 * @returns {{ ok: boolean, source: object, ignoredFieldCount: number }}
 */
export function pickAcmReadinessRequest(body) {
  if (!isObject(body)) return { ok: false, source: {}, ignoredFieldCount: 0 };

  const shared = isObject(body.openshift) ? body.openshift : {};
  const agent = isObject(shared.agent_installer) ? shared.agent_installer : {};

  const agentOut = pickScalars(agent, Object.keys(ACM_REQUEST_AGENT_FIELDS), (key) => ACM_REQUEST_AGENT_FIELDS[key]);
  if (Object.prototype.hasOwnProperty.call(agent, 'disconnected') && typeof agent.disconnected === 'boolean') {
    agentOut.disconnected = agent.disconnected;
  }
  agentOut.nodes = Array.isArray(agent.nodes) ? agent.nodes.slice(0, MAX_NODES).map(pickNode) : [];
  agentOut.autoshift = pickScalars(
    agent.autoshift,
    ACM_REQUEST_AUTOSHIFT_FIELDS,
    (key) => (key === 'labels' || key === 'exclude_policies' ? LONG : SHORT)
  );

  const source = {
    openshift: {
      ...pickScalars(shared, ['api_host', 'token'], SHORT),
      // Absent means "verify off", the form default the existing hub endpoints use. Only an
      // explicit false asks for the opposite, matching `skip_tls_verify !== false`.
      skip_tls_verify: shared.skip_tls_verify === false ? false : true,
      agent_installer: agentOut
    },
    aap: pickScalars(body.aap, ['git_url'], SHORT),
    git: pickScalars(body.git, ['url'], SHORT)
  };
  const mode = scalar(body.deployment_mode, 64) || scalar(body.connectivity, 64);
  if (mode) source.deployment_mode = mode;

  const known = new Set(ACM_REQUEST_FIELDS.top);
  const ignored = Object.keys(body).filter((key) => !known.has(key)).length
    + Object.keys(shared).filter((key) => !ACM_REQUEST_FIELDS.openshift.includes(key)).length
    + Object.keys(agent).filter((key) => !ACM_REQUEST_FIELDS.agent_installer.includes(key)).length;
  return { ok: true, source, ignoredFieldCount: ignored };
}

const KUBERNETES_NAME = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;

/**
 * The GitOps namespace a hub check is bound to. The hub-discovery handler uses the same rule
 * (a valid Kubernetes name, else `openshift-gitops`), so the two sides name the same evidence.
 * @param {object} source  the result of pickAcmReadinessRequest().source
 */
export function acmGitopsNamespace(source) {
  const requested = String(source?.openshift?.agent_installer?.autoshift?.gitops_namespace || '').trim();
  return requested && requested.length <= 253 && KUBERNETES_NAME.test(requested) ? requested : 'openshift-gitops';
}
