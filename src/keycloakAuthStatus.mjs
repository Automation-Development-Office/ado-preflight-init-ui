/**
 * Status of the Keycloak OIDC authentication setting. Pure: no I/O, no React.
 *
 * Four states, and the rule that keeps them honest:
 *
 *   configured_locally  Saved in Preflight. Something required is missing, so it cannot be
 *                       applied yet. Lists what.
 *   ready_to_apply      Every required value is present and valid. Not yet in AAP, or AAP has
 *                       not been checked.
 *   applied             AAP itself confirmed: an authenticator with this slug exists and its
 *                       settings match. Only a read from AAP can produce this state. A saved
 *                       flag, a finished run or a green log line cannot.
 *   needs_attention     A value is invalid, or AAP holds an authenticator with this slug that
 *                       differs from the form.
 *
 * Plus `disabled` when the method is not switched on.
 *
 * AAP never returns the client secret, so a match never proves the secret. That is reported,
 * not hidden: every result carries `secretConfirmed: false`, and an Applied result says so.
 *
 * "Applied" is claimed only when AAP answered and every setting it returned matches. When AAP
 * cannot be read the status says "Applied status unknown" and why, and `appliedKnown` is false:
 *   unauthorized  AAP rejected the credentials (HTTP 401).
 *   forbidden     AAP refused this account the read (HTTP 403).
 *   unavailable   AAP has no Gateway authenticators API (HTTP 404).
 *   unreachable   No HTTP answer (network, timeout, certificate).
 *   error         Any other HTTP answer.
 *   unreadable    The answer was not an authenticator list.
 *   unverifiable  AAP returned the authenticator but left out, or masked, a setting that
 *                 would have to be compared, so a match cannot be claimed.
 *
 * The AAP read (GET only) is done by the server. This file builds the one path it may read,
 * and compares what came back with the form.
 */

import { normalizePublicKey } from './keycloakShared.mjs';

export const AUTH_STATE = Object.freeze({
  disabled: 'disabled',
  configuredLocally: 'configured_locally',
  readyToApply: 'ready_to_apply',
  applied: 'applied',
  needsAttention: 'needs_attention'
});

export const AUTH_STATE_LABEL = Object.freeze({
  [AUTH_STATE.disabled]: 'Not enabled',
  [AUTH_STATE.configuredLocally]: 'Configured locally',
  [AUTH_STATE.readyToApply]: 'Ready to apply',
  [AUTH_STATE.applied]: 'Applied',
  [AUTH_STATE.needsAttention]: 'Needs attention'
});

export const AUTHENTICATOR_TYPE = 'ansible_base.authentication.authenticator_plugins.keycloak';

const text = (value) => (typeof value === 'string' ? value.trim() : '');
const SLUG = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

function validUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

/** The values the server requires before it applies Keycloak OIDC (server.js, "Keycloak OIDC is enabled but missing"). */
export function validateKeycloakOidc(config = {}) {
  const missing = [];
  const errors = [];
  const required = [
    ['key', 'Client ID'],
    ['secret', 'Client secret'],
    ['authorization_url', 'Authorization URL'],
    ['access_token_url', 'Access token URL'],
    ['public_key', 'Realm public key']
  ];
  required.forEach(([id, label]) => { if (!text(config[id])) missing.push(label); });

  if (text(config.authorization_url) && !validUrl(text(config.authorization_url))) errors.push('The authorization URL is not a valid address.');
  if (text(config.access_token_url) && !validUrl(text(config.access_token_url))) errors.push('The access token URL is not a valid address.');
  if (text(config.public_key)) {
    const key = normalizePublicKey(config.public_key);
    if (!key.ok) errors.push(`The realm public key is not usable: ${key.reason}`);
  }
  const slug = text(config.slug);
  if (slug && !SLUG.test(slug)) errors.push('The slug may contain letters, digits, dash and underscore only.');
  return { missing, errors };
}

/** What Preflight needs from General before Bootstrap can apply Gateway authenticators. */
export function aapPrerequisites(aap = {}) {
  const missing = [];
  if (aap.enabled !== true) missing.push('Using AAP is off');
  if (!text(aap.hostname)) missing.push('AAP hostname');
  if (!text(aap.oauth_token) && !(text(aap.admin_username) && text(aap.admin_password))) {
    missing.push('AAP OAuth token or admin user name and password');
  }
  return missing;
}

/** The authenticator Bootstrap would write for this form (src: generate_gateway_auth.yml). Secret excluded. */
export function desiredAuthenticator(config = {}) {
  return {
    name: text(config.name) || 'Keycloak OIDC',
    slug: text(config.slug) || 'keycloak-oidc',
    type: AUTHENTICATOR_TYPE,
    enabled: true,
    configuration: {
      ACCESS_TOKEN_URL: text(config.access_token_url),
      AUTHORIZATION_URL: text(config.authorization_url),
      KEY: text(config.key),
      PUBLIC_KEY: text(config.public_key),
      GROUPS_CLAIM: text(config.groups_claim) || 'Group',
      VERIFY_SSL: config.verify_ssl === true
    }
  };
}

/** A string that changes when any compared value changes. Lets the screen drop a stale AAP check. */
export function authenticatorSignature(config = {}) {
  const wanted = desiredAuthenticator(config);
  const key = normalizePublicKey(wanted.configuration.PUBLIC_KEY);
  return JSON.stringify({
    ...wanted,
    configuration: { ...wanted.configuration, PUBLIC_KEY: key.ok ? key.base64 : wanted.configuration.PUBLIC_KEY }
  });
}

/** The only AAP path the check reads. The slug is validated, then URL-encoded. */
export function gatewayAuthenticatorPath(slug) {
  const clean = text(slug) || 'keycloak-oidc';
  if (!SLUG.test(clean)) return '';
  return `/api/gateway/v1/authenticators/?slug=${encodeURIComponent(clean)}`;
}

const COMPARED = [
  ['ACCESS_TOKEN_URL', 'Access token URL'],
  ['AUTHORIZATION_URL', 'Authorization URL'],
  ['KEY', 'Client ID'],
  ['PUBLIC_KEY', 'Realm public key'],
  ['GROUPS_CLAIM', 'Groups claim'],
  ['VERIFY_SSL', 'TLS verification']
];

function remoteValue(configuration, name) {
  if (name === 'VERIFY_SSL') return configuration?.ADDITIONAL_UNVERIFIED_ARGS?.VERIFY_SSL !== false;
  return configuration?.[name];
}

/** AAP masks write-only values as this. Not a value to compare. */
const MASKED = '$encrypted$';
const notReturned = (value) => value === undefined || value === null || value === MASKED;

/**
 * Compare the AAP authenticator list (the body of GET /api/gateway/v1/authenticators/?slug=...)
 * with the form. Reports which settings differ by name only. No values.
 *
 * A setting AAP did not return (missing, null or masked) is never a match. It is listed in
 * `unverifiable`. A real difference outranks that: `differs` is certain, `matches` needs every
 * compared setting to have been read.
 *
 * @returns {{ state: 'absent'|'matches'|'differs'|'unverifiable'|'unreadable', differences: string[], unverifiable: string[], secretVerified: false }}
 */
export function compareAuthenticator(config, body) {
  const result = (state, differences = [], unverifiable = []) => ({ state, differences, unverifiable, secretVerified: false });
  if (!body || typeof body !== 'object' || !Array.isArray(body.results)) return result('unreadable');
  const wanted = desiredAuthenticator(config);
  const found = body.results.filter((entry) => entry && typeof entry === 'object' && entry.slug === wanted.slug);
  if (!found.length) return result('absent');

  const entry = found[0];
  const differences = [];
  const unverifiable = [];
  if (notReturned(entry.type)) unverifiable.push('Authenticator type');
  else if (entry.type !== wanted.type) differences.push('Authenticator type');
  if (typeof entry.enabled !== 'boolean') unverifiable.push('Enabled');
  else if (entry.enabled !== true) differences.push('Enabled');

  const configuration = entry.configuration && typeof entry.configuration === 'object' && !Array.isArray(entry.configuration)
    ? entry.configuration
    : null;
  COMPARED.forEach(([name, label]) => {
    if (!configuration) {
      unverifiable.push(label);
      return;
    }
    const remote = remoteValue(configuration, name);
    const local = wanted.configuration[name];
    if (name !== 'VERIFY_SSL' && notReturned(remote)) {
      unverifiable.push(label);
      return;
    }
    if (name === 'PUBLIC_KEY') {
      const a = normalizePublicKey(remote);
      const b = normalizePublicKey(local);
      if (!(a.ok && b.ok ? a.base64 === b.base64 : text(remote) === text(local))) differences.push(label);
      return;
    }
    if (name === 'VERIFY_SSL') {
      if (remote !== local) differences.push(label);
      return;
    }
    if (text(remote) !== text(local)) differences.push(label);
  });
  if (differences.length) return result('differs', differences, unverifiable);
  return unverifiable.length ? result('unverifiable', [], unverifiable) : result('matches');
}

/** Remote states that mean AAP was not read, or not read completely. Applied status is unknown. */
const UNKNOWN_REMOTE = Object.freeze({
  unauthorized: 'AAP rejected the credentials.',
  forbidden: 'AAP does not let this account read authenticators.',
  denied: 'AAP refused the credentials for reading authenticators.',
  unavailable: 'This AAP has no Gateway authenticators API.',
  unreachable: 'AAP could not be reached.',
  error: 'AAP answered with an error.',
  unreadable: 'AAP answered, but not with an authenticator list.',
  unverifiable: 'AAP did not return every setting that has to be compared.'
});

/**
 * @param {object} args
 * @param {object} args.config      the form's keycloak_oidc block
 * @param {object} [args.aap]       the form's aap block (for the General prerequisites)
 * @param {{ state: string, differences?: string[], message?: string, signature?: string }|null} [args.remote]
 *   the last AAP check, or null when none was made. Ignored when its signature no longer matches the form.
 * @returns {{ state: string, label: string, detail: string, missing: string[], errors: string[], notes: string[], appliedKnown: boolean, secretConfirmed: false }}
 *   `appliedKnown` is true only when AAP was read and gave a definite answer (applied, differs or absent).
 */
export function deriveKeycloakAuthStatus({ config = {}, aap = {}, remote = null } = {}) {
  const notes = [];
  const base = { appliedKnown: false, secretConfirmed: false };
  if (config.enabled !== true) {
    return { ...base, state: AUTH_STATE.disabled, label: AUTH_STATE_LABEL.disabled, detail: 'Keycloak OIDC authentication is not switched on.', missing: [], errors: [], notes };
  }
  const { missing, errors } = validateKeycloakOidc(config);
  const prerequisites = aapPrerequisites(aap);
  const make = (state, detail, extra = {}) => ({
    ...base, ...(extra.known ? { appliedKnown: true } : {}),
    state, label: AUTH_STATE_LABEL[state], detail, missing: extra.missing || [], errors: extra.errors || [], notes
  });

  if (errors.length) return make(AUTH_STATE.needsAttention, errors[0], { errors });
  if (missing.length || prerequisites.length) {
    const all = [...missing, ...prerequisites];
    return make(AUTH_STATE.configuredLocally, `Saved in Preflight. Still needed: ${all.join(', ')}.`, { missing: all });
  }

  const current = remote && remote.signature === authenticatorSignature(config) ? remote : null;
  if (current?.state === 'matches') {
    notes.push('AAP does not return the client secret, so the secret itself is not confirmed.');
    return make(
      AUTH_STATE.applied,
      'AAP has an authenticator with this slug and every setting AAP returned matches this form. The client secret is not confirmed: AAP never returns it.',
      { known: true }
    );
  }
  if (current?.state === 'differs') {
    return make(AUTH_STATE.needsAttention, `AAP has an authenticator with this slug that differs: ${(current.differences || []).join(', ') || 'settings'}. Apply to update it.`, { known: true });
  }
  if (current?.state === 'absent') {
    return make(AUTH_STATE.readyToApply, 'All required values are present. AAP has no authenticator with this slug yet.', { known: true });
  }
  if (current && UNKNOWN_REMOTE[current.state]) {
    let reason = current.message || UNKNOWN_REMOTE[current.state];
    if (current.state === 'unverifiable' && Array.isArray(current.unverifiable) && current.unverifiable.length) {
      reason = `${UNKNOWN_REMOTE.unverifiable} Not returned: ${current.unverifiable.join(', ')}.`;
    }
    notes.push(`AAP was not checked successfully: ${reason}`);
    return make(AUTH_STATE.readyToApply, `All required values are present. Applied status unknown: ${reason}`);
  }
  return make(AUTH_STATE.readyToApply, 'All required values are present. Applied status unknown: AAP has not been checked.');
}
