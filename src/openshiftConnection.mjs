/**
 * One place that answers "which OpenShift connection is this?" for the Step 3 platform
 * configuration, the Configure OpenShift Quick Action and the OpenShift Virt component.
 *
 * Precedence, highest first:
 *   1. override   an explicit, operation-specific connection (none exists in the saved
 *                 configuration today; callers pass it in so the rule is testable and ready)
 *   2. shared     the OpenShift connection on Step 3 (`openshift.api_host`, `token`,
 *                 `skip_tls_verify`). Step 3 and the Quick Action edit the same fields.
 *   3. imported   a connection found on a component (`component_config.openshift_virt`), offered
 *                 as a SUGGESTION. It is never applied on its own.
 *   4. missing    nothing usable. The user has to configure it.
 *
 * Nothing here writes. `acceptImportedConnection` returns a new copy that fills the shared
 * connection from a suggestion the user accepted; it never touches component configuration.
 *
 * Secrets: a token is "set", "missing" or "placeholder". A placeholder (`redacted`, `[redacted]`,
 * `***`, `(set)`, a row of mask characters) came from a scrubbed export and is not a credential,
 * so it counts as missing. No function here returns a token value for display.
 */

export const CONNECTION_SOURCE = Object.freeze({
  OVERRIDE: 'override',
  SHARED: 'shared',
  IMPORTED: 'imported',
  MISSING: 'missing'
});

export const TOKEN_STATE = Object.freeze({
  SET: 'set',
  MISSING: 'missing',
  PLACEHOLDER: 'placeholder'
});

const PLACEHOLDER_WORDS = new Set([
  'redacted', '[redacted]', '<redacted>', '(redacted)', '{redacted}',
  '***', '(set)', '[set]', 'masked', '[masked]', 'hidden', '(hidden)', 'secret', '<token>',
  'changeme', 'null', 'undefined', 'none'
].map((word) => word.toLowerCase()));

function text(value) {
  return String(value ?? '').trim();
}

/** Does this look like a scrubbed or masked value instead of a credential? */
export function isPlaceholderToken(value) {
  const t = text(value).toLowerCase();
  if (!t) return false;
  if (PLACEHOLDER_WORDS.has(t)) return true;
  // A row of one mask character: ****, ••••, ......
  return t.length >= 3 && /^([*•●x#.\-_])\1+$/.test(t);
}

export function tokenState(value) {
  const t = text(value);
  if (!t) return TOKEN_STATE.MISSING;
  return isPlaceholderToken(t) ? TOKEN_STATE.PLACEHOLDER : TOKEN_STATE.SET;
}

/** The token when it is a real credential, otherwise ''. */
export function usableToken(value) {
  return tokenState(value) === TOKEN_STATE.SET ? text(value) : '';
}

/**
 * `https://API.Example.com:6443/` -> `https://api.example.com:6443`. '' when it is not an address.
 * Credentials, path, query and fragment are dropped so two spellings of one endpoint compare equal.
 */
export function normalizeApiEndpoint(value) {
  let raw = text(value);
  if (!raw) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;
  try {
    const url = new URL(raw);
    if (!url.hostname) return '';
    return `${url.protocol}//${url.host}`.toLowerCase();
  } catch {
    return '';
  }
}

export function sameEndpoint(a, b) {
  const left = normalizeApiEndpoint(a);
  const right = normalizeApiEndpoint(b);
  return Boolean(left) && left === right;
}

/** Components that carry their own cluster connection: [id, label, host key, token key]. */
export const COMPONENT_CONNECTIONS = Object.freeze([
  Object.freeze({ id: 'openshift_virt', label: 'OpenShift Virt VM', hostKey: 'api_host', tokenKey: 'api_token' })
]);

/**
 * Connections found on components. Only the address, token STATE and TLS flag are returned, never
 * the token value. Components without an address are not candidates.
 */
export function importedConnectionCandidates(data = {}, connections = COMPONENT_CONNECTIONS) {
  const config = data?.component_config && typeof data.component_config === 'object' ? data.component_config : {};
  const out = [];
  connections.forEach(({ id, label, hostKey, tokenKey }) => {
    const row = config[id];
    if (!row || typeof row !== 'object') return;
    const apiHost = text(row[hostKey]);
    const endpoint = normalizeApiEndpoint(apiHost);
    if (!apiHost || !endpoint) return;
    const tls = row.skip_tls_verify;
    out.push({
      id,
      label,
      apiHost,
      endpoint,
      tokenState: tokenState(row[tokenKey]),
      // null = the component did not say. Anything else is its explicit choice.
      skipTlsVerify: tls === undefined || tls === null || tls === '' ? null : tls !== false
    });
  });
  return out;
}

/** The shared Step 3 connection exactly as saved (token as state only). */
export function sharedConnectionView(data = {}) {
  const openshift = data?.openshift || {};
  return {
    apiHost: text(openshift.api_host),
    endpoint: normalizeApiEndpoint(openshift.api_host),
    tokenState: tokenState(openshift.token),
    skipTlsVerify: openshift.skip_tls_verify !== false
  };
}

/**
 * Resolve the connection with the documented precedence.
 *
 * @param {object} data    saved configuration (or a Quick Action draft)
 * @param {{ apiHost?: string, token?: string, skipTlsVerify?: boolean }} [override]
 * @returns {{
 *   source: 'override'|'shared'|'imported'|'missing',
 *   apiHost: string, tokenState: string, skipTlsVerify: boolean|null, insecureTls: boolean,
 *   suggestion: object|null,
 *   conflict: null|{ kind: 'candidates'|'differs', candidates: object[] },
 *   missing: string[]
 * }}
 *   `apiHost`/`tokenState`/`skipTlsVerify` describe the connection that WOULD be used right now.
 *   For `imported` they are the suggestion's values, and `suggestion` is set: it is not applied
 *   until the user accepts it. For a candidate conflict nothing is chosen for the user.
 */
export function resolveSharedConnection(data = {}, override = null, { connections = COMPONENT_CONNECTIONS } = {}) {
  const shared = sharedConnectionView(data);
  const candidates = importedConnectionCandidates(data, connections);
  const missingFor = (view) => {
    const missing = [];
    if (!view.apiHost) missing.push('OpenShift API URL');
    if (view.tokenState !== TOKEN_STATE.SET) missing.push('OpenShift API token');
    return missing;
  };

  const ov = override && typeof override === 'object' ? override : null;
  const ovHost = text(ov?.apiHost);
  const ovToken = text(ov?.token);
  if (ov && (ovHost || ovToken)) {
    const view = {
      apiHost: ovHost || shared.apiHost,
      tokenState: ovToken ? tokenState(ovToken) : shared.tokenState,
      skipTlsVerify: typeof ov.skipTlsVerify === 'boolean' ? ov.skipTlsVerify : shared.skipTlsVerify
    };
    return {
      source: CONNECTION_SOURCE.OVERRIDE,
      apiHost: view.apiHost,
      tokenState: view.tokenState,
      skipTlsVerify: view.skipTlsVerify,
      insecureTls: view.skipTlsVerify === true,
      suggestion: null,
      conflict: null,
      missing: missingFor(view)
    };
  }

  if (shared.apiHost) {
    const differing = candidates.filter((candidate) => candidate.endpoint !== shared.endpoint);
    return {
      source: CONNECTION_SOURCE.SHARED,
      apiHost: shared.apiHost,
      tokenState: shared.tokenState,
      skipTlsVerify: shared.skipTlsVerify,
      insecureTls: shared.skipTlsVerify === true,
      suggestion: null,
      conflict: differing.length ? { kind: 'differs', candidates: differing } : null,
      missing: missingFor(shared)
    };
  }

  const distinct = [...new Map(candidates.map((candidate) => [candidate.endpoint, candidate])).values()];
  if (distinct.length === 1) {
    const [suggestion] = distinct;
    return {
      source: CONNECTION_SOURCE.IMPORTED,
      apiHost: suggestion.apiHost,
      tokenState: suggestion.tokenState,
      skipTlsVerify: suggestion.skipTlsVerify,
      insecureTls: suggestion.skipTlsVerify === true,
      suggestion,
      conflict: null,
      missing: missingFor({ apiHost: suggestion.apiHost, tokenState: suggestion.tokenState })
    };
  }
  return {
    source: CONNECTION_SOURCE.MISSING,
    apiHost: '',
    tokenState: shared.tokenState,
    skipTlsVerify: shared.skipTlsVerify,
    insecureTls: shared.skipTlsVerify === true,
    suggestion: null,
    conflict: distinct.length > 1 ? { kind: 'candidates', candidates: distinct } : null,
    missing: missingFor(shared)
  };
}

/**
 * Fill the shared connection from the candidate the user accepted. Returns a new copy. The
 * component configuration (VM name, namespace, storage, network, SSH key, its own connection keys)
 * is not touched.
 *
 *   - the API URL becomes the shared one;
 *   - TLS follows the candidate only when the candidate stated a choice;
 *   - a usable token is copied only when the shared token is not already a real credential, or the
 *     address changed (a token for another cluster must not stay attached to this address). A
 *     placeholder is never copied.
 */
export function acceptImportedConnection(data, candidateId, { connections = COMPONENT_CONNECTIONS } = {}) {
  const candidate = importedConnectionCandidates(data, connections).find((item) => item.id === candidateId);
  const copy = JSON.parse(JSON.stringify(data || {}));
  if (!candidate) return copy;
  if (!copy.openshift || typeof copy.openshift !== 'object') copy.openshift = {};
  // Only an address that was already there and differs counts as a change of cluster.
  const hadAddress = Boolean(normalizeApiEndpoint(copy.openshift.api_host));
  const addressChanged = hadAddress && !sameEndpoint(copy.openshift.api_host, candidate.apiHost);
  copy.openshift.api_host = candidate.apiHost;
  if (candidate.skipTlsVerify !== null) copy.openshift.skip_tls_verify = candidate.skipTlsVerify;
  const source = copy.component_config?.[candidate.id] || {};
  const tokenKey = connections.find((item) => item.id === candidate.id)?.tokenKey;
  const candidateToken = usableToken(source[tokenKey]);
  if (candidateToken && (addressChanged || !usableToken(copy.openshift.token))) {
    copy.openshift.token = candidateToken;
  } else if (addressChanged && !candidateToken) {
    // Do not keep a token that belonged to another address.
    copy.openshift.token = '';
  }
  return copy;
}

/** One sentence per state, for the form. No values other than the address. */
export function describeTokenState(state) {
  if (state === TOKEN_STATE.SET) return 'A token is set.';
  if (state === TOKEN_STATE.PLACEHOLDER) return 'The token is a placeholder from a redacted export. Enter a real token.';
  return 'No token is set.';
}
