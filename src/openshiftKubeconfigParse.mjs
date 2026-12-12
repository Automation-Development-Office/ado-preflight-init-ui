/**
 * Parse and validate an uploaded kubeconfig for SA token generation.
 * Untrusted input: reject exec plugins, external file refs, and unsafe auth.
 * Prefer in-memory credentials only (token or client-*-data).
 *
 * YAML parsing uses js-yaml so OpenShift installer kubeconfigs
 * (name sibling after nested cluster/context maps) parse correctly.
 */

import yaml from 'js-yaml';

const UNSAFE_USER_KEYS = Object.freeze([
  'exec',
  'auth-provider',
  'authProvider',
  'tokenFile',
  'token-file',
  'client-certificate',
  'client-key',
  'clientCertificate',
  'clientKey'
]);

/** Cluster-level file path CA references are unsupported (memory-only). */
const UNSAFE_CLUSTER_KEYS = Object.freeze([
  'certificate-authority',
  'certificateAuthority'
]);

function fail(code, message) {
  return { ok: false, code, error: message };
}

/**
 * Parse kubeconfig YAML or JSON into a plain object.
 * @param {string} raw
 */
export function parseKubeconfigYaml(raw) {
  const text = String(raw || '').replace(/^\uFEFF/, '');
  if (!text.trim()) return fail('empty', 'Kubeconfig is empty.');
  const trimmed = text.trim();
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed);
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
        return fail('invalid', 'Kubeconfig JSON must be an object.');
      }
      return { ok: true, doc: obj };
    } catch {
      return fail('invalid', 'Kubeconfig JSON could not be parsed.');
    }
  }
  try {
    // DEFAULT_SCHEMA (js-yaml 4) parses bools/ints safely without !!js/* types.
    const doc = yaml.load(trimmed, { schema: yaml.DEFAULT_SCHEMA });
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
      return fail('invalid', 'Kubeconfig YAML must be a mapping.');
    }
    return { ok: true, doc };
  } catch (err) {
    return fail('invalid', err?.message || 'Kubeconfig YAML could not be parsed.');
  }
}

function asList(value) {
  return Array.isArray(value) ? value : [];
}

function namedEntries(list, key = 'name') {
  return asList(list)
    .map((item) => (item && typeof item === 'object' ? item : null))
    .filter(Boolean)
    .map((item) => ({ name: String(item[key] || '').trim(), raw: item }))
    .filter((item) => item.name);
}

/**
 * @param {string} raw
 * @param {{ contextName?: string }} [opts]
 */
export function inspectKubeconfig(raw, opts = {}) {
  const parsed = parseKubeconfigYaml(raw);
  if (!parsed.ok) return parsed;
  const doc = parsed.doc;
  const contexts = namedEntries(doc.contexts);
  if (contexts.length === 0) return fail('no-contexts', 'Kubeconfig has no contexts.');

  const preferred = String(opts.contextName || doc['current-context'] || '').trim();
  const selected = contexts.find((c) => c.name === preferred) || contexts[0];
  const ctx = selected.raw.context || {};
  const clusterName = String(ctx.cluster || '').trim();
  const userName = String(ctx.user || '').trim();
  if (!clusterName || !userName) {
    return fail('incomplete-context', `Context "${selected.name}" is missing cluster or user.`);
  }

  const clusters = namedEntries(doc.clusters);
  const users = namedEntries(doc.users);
  const clusterEntry = clusters.find((c) => c.name === clusterName);
  const userEntry = users.find((u) => u.name === userName);
  if (!clusterEntry) return fail('missing-cluster', `Cluster "${clusterName}" was not found.`);
  if (!userEntry) return fail('missing-user', `User "${userName}" was not found.`);

  const cluster = clusterEntry.raw.cluster || {};
  const user = userEntry.raw.user || {};
  const server = String(cluster.server || '').trim();
  if (!server) return fail('missing-server', `Cluster "${clusterName}" has no server URL.`);

  for (const key of UNSAFE_CLUSTER_KEYS) {
    if (cluster[key] != null && String(cluster[key]).trim() !== '') {
      return fail(
        'unsafe-ca',
        'Kubeconfig references an external certificate-authority file. '
          + 'Provide certificate-authority-data embedded in the kubeconfig instead.'
      );
    }
  }

  for (const key of UNSAFE_USER_KEYS) {
    if (user[key] != null && String(user[key]).trim() !== '') {
      return fail(
        'unsafe-auth',
        'Kubeconfig uses an unsupported credential type (executable plugin, external file, or path-based cert). '
          + 'Provide a kubeconfig with an embedded token or client-certificate-data / client-key-data only.'
      );
    }
  }

  const token = String(user.token || '').trim();
  const clientCert = String(user['client-certificate-data'] || user.clientCertificateData || '').trim();
  const clientKey = String(user['client-key-data'] || user.clientKeyData || '').trim();
  if (!token && !(clientCert && clientKey)) {
    return fail(
      'no-credentials',
      'Selected kubeconfig user has no embedded token or client certificate data.'
    );
  }

  const caData = String(
    cluster['certificate-authority-data'] || cluster.certificateAuthorityData || ''
  ).trim();
  const insecureSkipTls = cluster['insecure-skip-tls-verify'] === true
    || cluster.insecureSkipTlsVerify === true;

  return {
    ok: true,
    contextName: selected.name,
    contexts: contexts.map((c) => c.name),
    clusterName,
    userName,
    server,
    // Disclosure only — never auto-applied; operator must confirm insecure TLS.
    insecureSkipTlsSuggested: insecureSkipTls,
    certificateAuthorityData: caData || '',
    credentials: token
      ? { type: 'token', token }
      : { type: 'client-cert', clientCertificateData: clientCert, clientKeyData: clientKey }
  };
}

/**
 * Compare kubeconfig server to configured API host (normalized).
 * @param {string} kubeServer
 * @param {string} configuredApiHost
 * @param {(raw: string) => string} normalizeHost
 */
export function kubeconfigMatchesApiHost(kubeServer, configuredApiHost, normalizeHost) {
  const a = normalizeHost(kubeServer);
  const b = normalizeHost(configuredApiHost);
  if (!a || !b) return { ok: false, code: 'invalid-host', kubeHost: a, formHost: b };
  if (a !== b) return { ok: false, code: 'cluster-mismatch', kubeHost: a, formHost: b };
  return { ok: true, kubeHost: a, formHost: b };
}
