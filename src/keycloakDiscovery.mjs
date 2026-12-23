/**
 * Read-only discovery of the Keycloak settings an AAP Keycloak OIDC authenticator needs.
 *
 * Two levels, kept apart on purpose:
 *
 *   Basic     No credentials. Reads the public OpenID Connect discovery document, the realm
 *             page and the JWKS key set:
 *               issuer, authorization endpoint, token endpoint,
 *               the realm signing public key (in the format AAP stores in PUBLIC_KEY),
 *               what the realm says it supports.
 *   Extended  Optional. Needs an authorized Keycloak administrator account or a short-lived
 *             token. Reads (GET only):
 *               the OIDC clients and their authentication settings,
 *               the client secret, only when asked for and only when permitted,
 *               group-membership mappers (the groups claim name and path style),
 *               whether the selected client already has the realm groups client scope,
 *               the realm's groups.
 *
 * What it never does: create, change, rotate or delete anything in Keycloak, invent a client
 * secret, or treat a public signing key as a client secret. The public key goes to
 * `public_key`. The secret goes to `secret` and only from the client-secret endpoint.
 *
 * Every value is reported with a state, so the screen can say exactly what was and was not found:
 *   discovered     Keycloak provided it and nothing contradicts it.
 *   unverified     Keycloak provided it, but it could not be cross-checked or proven usable.
 *   ambiguous      More than one candidate. Nothing is chosen. The user chooses.
 *   not_discovered Keycloak was asked and does not provide it.
 *   not_checked    Not asked: it needs input or administrator access.
 *   denied         Asked, and Keycloak refused this account (401 or 403).
 *   failed         Asked, and no usable answer (network, TLS, malformed).
 *
 * The transport is injected (src/keycloakTransport.mjs), so this file does no I/O of its own.
 * Credentials are used for the requests and are not in any value built here.
 */

import crypto from 'node:crypto';

import { FIELD_STATE, keycloakTargetFromOidcUrl, normalizePublicKey } from './keycloakShared.mjs';

import {
  KC_ERROR,
  KC_ERROR_MESSAGE,
  hostMatchesAllowList,
  isBlockedAddress
} from './keycloakTransport.mjs';

// The field states, the saved-URL reader and the public key check are shared with the browser form.
export { FIELD_STATE, keycloakTargetFromOidcUrl, normalizePublicKey };

const REALM_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
const MAX_JWKS_KEYS = 50;
const MAX_CLIENTS = 200;
const MAX_GROUPS = 500;
const MAX_SCOPES = 40;
const MIN_RSA_BITS = 2048;
const MIN_USABLE_RSA_BITS = 1024;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value) => (typeof value === 'string' ? value.trim() : '');
const list = (value) => (Array.isArray(value) ? value : []);

/* ------------------------------------------------------------------ target */

/**
 * Turn what the user typed (a Keycloak URL and a realm) into the one place discovery connects.
 *
 * Accepts `https://host`, `host`, `https://host/realms/<realm>` and the legacy
 * `https://host/auth/realms/<realm>`. Plain http, credentials in the URL, another port than
 * the operator allows, this host and link-local addresses are refused.
 *
 * @returns {{ ok: true, origin: string, host: string, contextPath: string, realm: string, realmUrl: string }
 *   | { ok: false, reason: string }}
 */
export function normalizeKeycloakTarget({ url, realm } = {}, policy = { ports: [443, 8443], allowedHosts: [], allowLoopback: false }) {
  let raw = text(url);
  if (!raw) return { ok: false, reason: 'Enter the Keycloak URL.' };
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, reason: 'The Keycloak URL is not a valid address.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Use an https:// Keycloak URL. Discovery does not use plain http.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'Remove the user name and password from the Keycloak URL.' };
  }

  const pathMatch = /^(\/auth)?(?:\/realms\/([^/]+))?\/?$/.exec(parsed.pathname);
  if (!pathMatch) {
    return { ok: false, reason: 'The Keycloak URL should be the server address, for example https://keycloak.apps.example.com. A realm path is accepted.' };
  }
  const contextPath = pathMatch[1] || '';
  let pathRealm = '';
  try {
    pathRealm = pathMatch[2] ? decodeURIComponent(pathMatch[2]) : '';
  } catch {
    return { ok: false, reason: 'The realm in the Keycloak URL is not valid.' };
  }
  const typedRealm = text(realm);
  if (pathRealm && typedRealm && pathRealm !== typedRealm) {
    return { ok: false, reason: 'The realm in the URL and the Realm field are different. Use one.' };
  }
  const chosenRealm = typedRealm || pathRealm;
  if (!chosenRealm) return { ok: false, reason: 'Enter the realm name.' };
  if (!REALM_PATTERN.test(chosenRealm)) {
    return { ok: false, reason: 'The realm name may contain letters, digits, dot, dash and underscore.' };
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
  const port = Number(parsed.port || 443);
  if (!policy.ports.includes(port)) {
    return { ok: false, reason: `Port ${port} is not an allowed Keycloak port (${policy.ports.join(', ')}).` };
  }
  if (!hostMatchesAllowList(hostname, policy.allowedHosts)) {
    return { ok: false, reason: 'That host is not on the list of Keycloak hosts this Preflight allows.' };
  }
  if (/^[\d.]+$|:/.test(hostname) && isBlockedAddress(hostname, { allowLoopback: policy.allowLoopback })) {
    return { ok: false, reason: KC_ERROR_MESSAGE[KC_ERROR.BLOCKED] };
  }
  if (!/^[\d.]+$/.test(hostname) && !hostname.includes(':') && /^(localhost|localhost\.localdomain)$/i.test(hostname) && !policy.allowLoopback) {
    return { ok: false, reason: KC_ERROR_MESSAGE[KC_ERROR.BLOCKED] };
  }

  const origin = `https://${parsed.host}`;
  return {
    ok: true,
    origin,
    host: parsed.host,
    contextPath,
    realm: chosenRealm,
    realmUrl: `${origin}${contextPath}/realms/${encodeURIComponent(chosenRealm)}`
  };
}

/* -------------------------------------------------------------- public key */

function keyFromJwk(jwk) {
  try {
    const key = crypto.createPublicKey({ key: jwk, format: 'jwk' });
    const der = key.export({ type: 'spki', format: 'der' });
    return {
      base64: der.toString('base64'),
      bits: key.asymmetricKeyDetails?.modulusLength || 0,
      fingerprint: crypto.createHash('sha256').update(der).digest('hex').slice(0, 16)
    };
  } catch {
    return null;
  }
}

/** Sort the JWKS into signing candidates AAP can use (RSA, RS256, signing) and everything else. */
export function readJwks(body) {
  if (!isObject(body) || !Array.isArray(body.keys)) {
    return { ok: false, reason: 'The key set has no "keys" list.' };
  }
  const keys = body.keys.slice(0, MAX_JWKS_KEYS);
  const candidates = [];
  const others = [];
  let unreadable = 0;
  keys.forEach((jwk) => {
    if (!isObject(jwk)) { unreadable += 1; return; }
    const summary = { kid: text(jwk.kid).slice(0, 80), kty: text(jwk.kty), use: text(jwk.use), alg: text(jwk.alg) };
    const signing = summary.kty === 'RSA' && (!summary.use || summary.use === 'sig') && (!summary.alg || summary.alg === 'RS256');
    if (!signing) { others.push(summary); return; }
    const key = keyFromJwk(jwk);
    // A modulus under 1024 bits is not a real signing key; a corrupt n value can still parse.
    if (!key || key.bits < MIN_USABLE_RSA_BITS) { unreadable += 1; return; }
    candidates.push({ ...summary, ...key });
  });
  return { ok: true, candidates, others, unreadable, truncated: body.keys.length > MAX_JWKS_KEYS };
}

function describeOthers(others) {
  const algs = [...new Set(others.map((entry) => entry.alg || entry.kty).filter(Boolean))];
  return algs.length ? algs.join(', ') : 'none';
}

/**
 * Pick the realm signing key, or say why it cannot be picked.
 *
 * `realmKey` is the public_key the realm page publishes (the active signing key). It breaks a
 * tie between several RS256 keys, which happens while keys are being rotated. With no way to
 * break the tie, nothing is chosen.
 */
export function chooseSigningKey({ jwks, realmKey }) {
  const realm = realmKey ? normalizePublicKey(realmKey) : null;
  const realmUsable = realm && realm.ok ? realm : null;

  if (!jwks || !jwks.ok) {
    if (realmUsable) {
      return {
        state: FIELD_STATE.unverified,
        value: realmUsable.base64,
        bits: realmUsable.bits,
        detail: 'Read from the realm page. The key set (JWKS) could not be read, so the key was not cross-checked.',
        candidates: []
      };
    }
    return { state: FIELD_STATE.failed, value: '', detail: 'The key set (JWKS) could not be read and the realm page has no usable public key.', candidates: [] };
  }

  const { candidates, others } = jwks;
  const summaries = candidates.map(({ kid, alg, use, fingerprint, bits, base64 }) => ({ kid, alg, use, fingerprint, bits, value: base64 }));

  if (!candidates.length) {
    return {
      state: FIELD_STATE.notDiscovered,
      value: '',
      detail: `The realm publishes no RSA RS256 signing key. AAP needs one. Key types found: ${describeOthers(others)}.`,
      candidates: []
    };
  }

  const matched = realmUsable ? candidates.find((entry) => entry.base64 === realmUsable.base64) : null;
  if (realmUsable && !matched) {
    return {
      state: FIELD_STATE.ambiguous,
      value: '',
      detail: 'The realm page and the key set (JWKS) name different keys. Nothing was chosen.',
      candidates: summaries
    };
  }
  if (candidates.length === 1) {
    const only = candidates[0];
    return {
      state: FIELD_STATE.discovered,
      value: only.base64,
      bits: only.bits,
      detail: matched
        ? 'One RS256 signing key. The realm page and the key set agree.'
        : 'One RS256 signing key, from the key set. The realm page was not available to cross-check.',
      candidates: summaries
    };
  }
  if (matched) {
    return {
      state: FIELD_STATE.discovered,
      value: matched.base64,
      bits: matched.bits,
      detail: `${candidates.length} RS256 signing keys exist (key rotation). Chose the key the realm page publishes as active. AAP holds one key, so after Keycloak rotates keys this value must be refreshed.`,
      candidates: summaries
    };
  }
  return {
    state: FIELD_STATE.ambiguous,
    value: '',
    detail: `${candidates.length} RS256 signing keys exist and the realm page did not say which is active. Choose one.`,
    candidates: summaries
  };
}

/* ------------------------------------------------------------------- helpers */

function sameOriginHttps(candidate, origin) {
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === 'https:' && `https://${parsed.host}` === origin;
  } catch {
    return false;
  }
}

function endpointField(id, label, value, target) {
  const raw = text(value);
  if (!raw) {
    return { id, label, state: FIELD_STATE.notDiscovered, value: '', detail: 'Keycloak does not list this in its discovery document.' };
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return { id, label, state: FIELD_STATE.notDiscovered, value: '', detail: 'Keycloak lists this, but the address is not valid.' };
  }
  if (parsed.protocol !== 'https:') {
    return { id, label, state: FIELD_STATE.unverified, value: raw, detail: 'Keycloak publishes a plain http address. Check the Keycloak hostname settings.' };
  }
  if (`https://${parsed.host}` !== target.origin) {
    return {
      id, label, state: FIELD_STATE.unverified, value: raw,
      detail: `Keycloak publishes a different host (${parsed.host}) than the one you entered. AAP must be able to reach that name.`
    };
  }
  return { id, label, state: FIELD_STATE.discovered, value: raw, detail: 'From the OpenID Connect discovery document.' };
}

function failedField(id, label, error, { notChecked = false } = {}) {
  if (notChecked) return { id, label, state: FIELD_STATE.notChecked, value: '', detail: error };
  const denied = error?.kind === KC_ERROR.UNAUTHORIZED || error?.kind === KC_ERROR.FORBIDDEN;
  return {
    id, label,
    state: denied ? FIELD_STATE.denied : FIELD_STATE.failed,
    value: '',
    detail: error?.message || 'Not available.'
  };
}

function errorSummary(result) {
  return { kind: result.kind, status: result.status, message: result.message };
}

const FORM_PATHS = Object.freeze({
  issuer: null,
  authorization_url: 'authorization_url',
  access_token_url: 'access_token_url',
  public_key: 'public_key',
  key: 'key',
  secret: 'secret',
  groups_claim: 'groups_claim'
});

const withPath = (field) => ({ ...field, formPath: FORM_PATHS[field.id] ?? null });

/* --------------------------------------------------------------- basic stage */

async function discoverBasic({ target, transport }) {
  const base = `${target.contextPath}/realms/${encodeURIComponent(target.realm)}`;
  const wellKnown = await transport.get(`${base}/.well-known/openid-configuration`);
  if (!wellKnown.ok) return { ok: false, error: errorSummary(wellKnown) };
  const doc = wellKnown.body;
  if (!isObject(doc) || !text(doc.issuer) || !text(doc.authorization_endpoint) || !text(doc.token_endpoint)) {
    return {
      ok: false,
      error: { kind: KC_ERROR.BAD_RESPONSE, message: 'Keycloak answered, but the document is not an OpenID Connect discovery document for this realm.' }
    };
  }

  const warnings = [];
  const expectedIssuer = target.realmUrl;
  const issuer = text(doc.issuer);
  const issuerField = (() => {
    if (issuer === expectedIssuer) {
      return { id: 'issuer', label: 'Issuer', state: FIELD_STATE.discovered, value: issuer, detail: 'Matches the URL you entered.' };
    }
    warnings.push(`Keycloak reports the issuer ${issuer}, which differs from ${expectedIssuer}. Use the names Keycloak publishes, and check that AAP can reach them.`);
    return { id: 'issuer', label: 'Issuer', state: FIELD_STATE.unverified, value: issuer, detail: 'Differs from the URL you entered.' };
  })();

  const realmPage = await transport.get(base);
  const realmKey = realmPage.ok && isObject(realmPage.body) ? text(realmPage.body.public_key) : '';

  let jwksResult;
  let jwksNote = '';
  const jwksUri = text(doc.jwks_uri);
  if (!jwksUri) {
    jwksResult = { ok: false, reason: 'The discovery document has no jwks_uri.' };
    jwksNote = jwksResult.reason;
  } else if (!sameOriginHttps(jwksUri, target.origin)) {
    jwksResult = { ok: false, reason: 'The key set address is on a different host. Preflight reads only the Keycloak host you entered.' };
    jwksNote = jwksResult.reason;
  } else {
    const jwksPath = new URL(jwksUri).pathname;
    const fetched = await transport.get(jwksPath);
    if (!fetched.ok) {
      jwksResult = { ok: false, reason: fetched.message };
      jwksNote = fetched.message;
    } else {
      jwksResult = readJwks(fetched.body);
      if (!jwksResult.ok) jwksNote = jwksResult.reason;
      else if (jwksResult.unreadable) warnings.push(`${jwksResult.unreadable} key(s) in the key set could not be read and were ignored.`);
    }
  }
  if (jwksNote) warnings.push(`Key set: ${jwksNote}`);

  const choice = chooseSigningKey({ jwks: jwksResult, realmKey });
  const publicKey = {
    id: 'public_key',
    label: 'Realm public key',
    state: choice.state,
    value: choice.value,
    detail: choice.detail,
    candidates: choice.candidates,
    ...(choice.bits ? { bits: choice.bits } : {})
  };
  if (choice.bits && choice.bits < MIN_RSA_BITS) {
    publicKey.state = FIELD_STATE.unverified;
    warnings.push(`The signing key is ${choice.bits} bits. ${MIN_RSA_BITS} or more is expected.`);
  }

  const methods = list(doc.token_endpoint_auth_methods_supported).filter((v) => typeof v === 'string');
  const idAlgs = list(doc.id_token_signing_alg_values_supported).filter((v) => typeof v === 'string');
  const checks = [];
  checks.push({
    id: 'client_auth_methods',
    label: 'Client secret authentication supported',
    status: !methods.length ? 'not_checked' : (methods.some((m) => m === 'client_secret_post' || m === 'client_secret_basic') ? 'pass' : 'warn'),
    detail: methods.length
      ? `Token endpoint accepts: ${methods.join(', ')}.`
      : 'The discovery document does not list token endpoint authentication methods.'
  });
  checks.push({
    id: 'id_token_alg',
    label: 'ID tokens signed with RS256',
    status: !idAlgs.length ? 'not_checked' : (idAlgs.includes('RS256') ? 'pass' : 'warn'),
    detail: idAlgs.length ? `Signing algorithms: ${idAlgs.join(', ')}.` : 'The discovery document does not list ID token signing algorithms.'
  });

  return {
    ok: true,
    fields: [
      issuerField,
      endpointField('authorization_url', 'Authorization URL', doc.authorization_endpoint, target),
      endpointField('access_token_url', 'Access token URL', doc.token_endpoint, target),
      publicKey
    ],
    checks,
    warnings,
    info: {
      jwksUri: sameOriginHttps(jwksUri, target.origin) ? jwksUri : '',
      tokenEndpointAuthMethods: methods.slice(0, 12),
      idTokenSigningAlgs: idAlgs.slice(0, 12),
      keys: jwksResult.ok
        ? [...jwksResult.candidates.map(({ kid, alg, use, fingerprint }) => ({ kid, alg, use, kty: 'RSA', fingerprint, usable: true })),
          ...jwksResult.others.map((entry) => ({ ...entry, usable: false }))]
        : []
    }
  };
}

/* ------------------------------------------------------------ extended stage */

const MAPPER_GROUPS = 'oidc-group-membership-mapper';
const MAPPER_AUDIENCE = 'oidc-audience-mapper';
const MAPPER_PROPERTY = 'oidc-usermodel-property-mapper';

const pathSegment = (value) => encodeURIComponent(String(value));

function clientSummary(client) {
  // An allowlist. A full client record can hold the client secret, which must not pass through.
  return {
    id: text(client.id).slice(0, 64),
    clientId: text(client.clientId).slice(0, 256),
    name: text(client.name).slice(0, 256),
    enabled: client.enabled !== false,
    publicClient: client.publicClient === true,
    standardFlowEnabled: client.standardFlowEnabled !== false,
    serviceAccountsEnabled: client.serviceAccountsEnabled === true,
    clientAuthenticatorType: text(client.clientAuthenticatorType),
    redirectUris: list(client.redirectUris).filter((v) => typeof v === 'string').slice(0, 30),
    lightweight: isObject(client.attributes) && client.attributes['client.use.lightweight.access.token.enabled'] === 'true'
  };
}

function redirectCovers(uris, aapHostname) {
  let host;
  try {
    host = new URL(/^[a-z]+:\/\//i.test(aapHostname) ? aapHostname : `https://${aapHostname}`).host;
  } catch {
    return null;
  }
  const origin = `https://${host}`;
  return uris.some((uri) => {
    if (uri === '*') return true;
    if (uri.endsWith('*')) {
      const prefix = uri.slice(0, -1);
      return `${origin}/`.startsWith(prefix) || prefix.startsWith(origin);
    }
    return uri.startsWith(`${origin}/`) || uri === origin;
  });
}

function groupMapperFindings(mappers) {
  const groups = mappers.filter((m) => m.protocolMapper === MAPPER_GROUPS);
  const claims = [...new Set(groups.map((m) => text(m.config?.['claim.name'])).filter(Boolean))];
  const fullPath = groups.some((m) => m.config?.['full.path'] === 'true');
  const plainName = groups.some((m) => m.config?.['full.path'] === 'false');
  const flags = groups.map((m) => ({
    access: m.config?.['access.token.claim'] !== 'false',
    id: m.config?.['id.token.claim'] !== 'false',
    userinfo: m.config?.['userinfo.token.claim'] !== 'false'
  }));
  return { claims, count: groups.length, fullPath, plainName, flags };
}

async function obtainAdminToken({ extended, transport }) {
  if (text(extended.token)) return { ok: true, token: text(extended.token) };
  if (!text(extended.username) || !extended.password) {
    return { ok: false, error: { kind: KC_ERROR.BAD_REQUEST, message: 'Enter an administrator user name and password, or a short-lived token.' }, notChecked: true };
  }
  const result = await transport.postToken(text(extended.admin_realm) || 'master', {
    username: text(extended.username),
    password: String(extended.password),
    clientId: text(extended.admin_client_id) || 'admin-cli'
  });
  if (!result.ok) return { ok: false, error: errorSummary(result) };
  const token = isObject(result.body) ? text(result.body.access_token) : '';
  if (!token) {
    return { ok: false, error: { kind: KC_ERROR.BAD_RESPONSE, message: 'Keycloak accepted the sign-in but returned no access token.' } };
  }
  return { ok: true, token };
}

async function discoverExtended({ target, transport, extended, aapHostname }) {
  const fields = [];
  const checks = [];
  const warnings = [];
  const out = { fields, checks, warnings, clients: [], groups: [], clientsState: FIELD_STATE.notChecked };

  const auth = await obtainAdminToken({ extended, transport });
  if (!auth.ok) {
    const reason = auth.error.message;
    out.error = auth.error;
    ['key', 'secret', 'groups_claim', 'groups_scope'].forEach((id) => {
      const label = { key: 'Client ID', secret: 'Client secret', groups_claim: 'Groups claim', groups_scope: 'Groups client scope' }[id];
      fields.push(failedField(id, label, auth.notChecked ? reason : auth.error, { notChecked: Boolean(auth.notChecked) }));
    });
    return out;
  }
  const bearer = auth.token;
  const admin = `${target.contextPath}/admin/realms/${encodeURIComponent(target.realm)}`;

  // ---- clients
  const wanted = text(extended.client_id);
  let selected = null;
  if (wanted) {
    const found = await transport.get(`${admin}/clients?clientId=${encodeURIComponent(wanted)}`, { bearer });
    if (!found.ok) {
      out.clientsState = found.kind === KC_ERROR.FORBIDDEN || found.kind === KC_ERROR.UNAUTHORIZED ? FIELD_STATE.denied : FIELD_STATE.failed;
      fields.push(failedField('key', 'Client ID', found));
    } else {
      const match = list(found.body).filter(isObject).find((c) => c.clientId === wanted);
      out.clientsState = FIELD_STATE.discovered;
      if (match) {
        selected = clientSummary(match);
        out.clients = [selected];
        fields.push({ id: 'key', label: 'Client ID', state: FIELD_STATE.discovered, value: selected.clientId, detail: 'The client exists in this realm.' });
      } else {
        fields.push({ id: 'key', label: 'Client ID', state: FIELD_STATE.notDiscovered, value: '', detail: `No client named "${wanted}" exists in realm ${target.realm}.` });
      }
    }
  } else {
    const all = await transport.get(`${admin}/clients?max=${MAX_CLIENTS}`, { bearer });
    if (!all.ok) {
      out.clientsState = all.kind === KC_ERROR.FORBIDDEN || all.kind === KC_ERROR.UNAUTHORIZED ? FIELD_STATE.denied : FIELD_STATE.failed;
      fields.push(failedField('key', 'Client ID', all));
    } else {
      out.clientsState = FIELD_STATE.discovered;
      out.clients = list(all.body).filter((c) => isObject(c) && c.protocol !== 'saml').map(clientSummary).slice(0, MAX_CLIENTS);
      fields.push({
        id: 'key',
        label: 'Client ID',
        state: out.clients.length ? FIELD_STATE.ambiguous : FIELD_STATE.notDiscovered,
        value: '',
        detail: out.clients.length
          ? 'Preflight does not guess which client AAP should use. Choose one below.'
          : 'This realm has no OpenID Connect clients.',
        candidates: out.clients.filter((c) => !c.publicClient && c.enabled).map((c) => ({ value: c.clientId, label: c.name || c.clientId }))
      });
    }
  }

  // ---- the selected client: settings, secret, mappers
  if (selected) {
    checks.push({
      id: 'client_enabled', label: 'Client is enabled',
      status: selected.enabled ? 'pass' : 'fail',
      detail: selected.enabled ? 'The client is enabled.' : 'The client is disabled in Keycloak.'
    });
    checks.push({
      id: 'client_confidential', label: 'Client is confidential (has a secret)',
      status: selected.publicClient ? 'fail' : 'pass',
      detail: selected.publicClient ? 'The client is public, so it has no secret. AAP needs a client with client authentication on.' : 'Client authentication is on.'
    });
    checks.push({
      id: 'client_authenticator', label: 'Client authenticates with a secret',
      status: !selected.clientAuthenticatorType ? 'not_checked' : (selected.clientAuthenticatorType === 'client-secret' ? 'pass' : 'warn'),
      detail: selected.clientAuthenticatorType
        ? `Client authenticator: ${selected.clientAuthenticatorType}.`
        : 'Keycloak did not report the client authenticator.'
    });
    checks.push({
      id: 'client_standard_flow', label: 'Standard flow (authorization code) enabled',
      status: selected.standardFlowEnabled ? 'pass' : 'fail',
      detail: selected.standardFlowEnabled ? 'Enabled.' : 'Standard flow is off. Users cannot sign in to AAP with this client.'
    });
    if (text(aapHostname)) {
      const covered = redirectCovers(selected.redirectUris, text(aapHostname));
      checks.push({
        id: 'client_redirect', label: 'Redirect URIs cover the AAP host',
        status: covered === null ? 'not_checked' : (covered ? 'pass' : 'warn'),
        detail: covered === null
          ? 'The AAP hostname is not a valid address.'
          : (covered ? 'A valid redirect URI matches the AAP host.' : 'None of the client\'s valid redirect URIs matches the AAP host. Preflight does not change the client.')
      });
    } else {
      checks.push({ id: 'client_redirect', label: 'Redirect URIs cover the AAP host', status: 'not_checked', detail: 'The AAP hostname is not set in General.' });
    }

    // secret: asked for explicitly, read with GET (which does not rotate it), never invented
    if (extended.retrieve_secret === true) {
      if (selected.publicClient) {
        fields.push({ id: 'secret', label: 'Client secret', state: FIELD_STATE.notDiscovered, value: '', detail: 'A public client has no secret.' });
      } else {
        const secret = await transport.get(`${admin}/clients/${pathSegment(selected.id)}/client-secret`, { bearer });
        if (!secret.ok) {
          const field = failedField('secret', 'Client secret', secret);
          if (field.state === FIELD_STATE.denied) field.detail = 'This account cannot read client secrets. Reading a secret needs the manage-clients role. Enter the secret yourself.';
          fields.push(field);
        } else {
          const value = isObject(secret.body) ? text(secret.body.value) : '';
          if (!value || /^\*+$/.test(value)) {
            fields.push({ id: 'secret', label: 'Client secret', state: FIELD_STATE.notDiscovered, value: '', detail: 'Keycloak returned no secret for this client. Enter the secret yourself.' });
          } else {
            fields.push({ id: 'secret', label: 'Client secret', state: FIELD_STATE.discovered, value, secret: true, detail: 'Read from Keycloak. Reading does not change or rotate it.' });
          }
        }
      }
    } else {
      fields.push({
        id: 'secret',
        label: 'Client secret',
        state: FIELD_STATE.notChecked,
        value: '',
        detail: 'Not requested. Tick “Also read the client secret”, run Discover again, then apply the secret to the AAP OIDC form. Reading the secret does not rotate it. You can also enter the secret yourself.'
      });
    }

    // mappers: the client's own plus its default client scopes
    const mappers = [];
    let mappersComplete = true;
    let denied = false;
    const own = await transport.get(`${admin}/clients/${pathSegment(selected.id)}/protocol-mappers/models`, { bearer });
    if (own.ok) mappers.push(...list(own.body).filter(isObject));
    else { mappersComplete = false; denied = denied || own.kind === KC_ERROR.FORBIDDEN || own.kind === KC_ERROR.UNAUTHORIZED; }
    const scopes = await transport.get(`${admin}/clients/${pathSegment(selected.id)}/default-client-scopes`, { bearer });
    if (scopes.ok) {
      const scopeList = list(scopes.body).filter((s) => isObject(s) && text(s.id)).slice(0, MAX_SCOPES);
      for (const scope of scopeList) {
        // sequential: a handful of small reads, and it keeps the load on Keycloak low
        const found = await transport.get(`${admin}/client-scopes/${pathSegment(scope.id)}/protocol-mappers/models`, { bearer });
        if (found.ok) mappers.push(...list(found.body).filter(isObject));
        else { mappersComplete = false; denied = denied || found.kind === KC_ERROR.FORBIDDEN || found.kind === KC_ERROR.UNAUTHORIZED; }
      }
    } else {
      mappersComplete = false;
      denied = denied || scopes.kind === KC_ERROR.FORBIDDEN || scopes.kind === KC_ERROR.UNAUTHORIZED;
    }

    // groups client scope: default or optional assignment. Discovery never attaches it.
    const scopeNames = [];
    let scopesReadable = scopes.ok;
    let scopesDenied = denied;
    if (scopes.ok) {
      scopeNames.push(...list(scopes.body).filter(isObject).map((s) => text(s.name)).filter(Boolean));
    }
    const optionalScopes = await transport.get(`${admin}/clients/${pathSegment(selected.id)}/optional-client-scopes`, { bearer });
    if (optionalScopes.ok) {
      scopeNames.push(...list(optionalScopes.body).filter(isObject).map((s) => text(s.name)).filter(Boolean));
    } else if (optionalScopes.kind !== KC_ERROR.NOT_FOUND) {
      scopesReadable = false;
      scopesDenied = scopesDenied || optionalScopes.kind === KC_ERROR.FORBIDDEN || optionalScopes.kind === KC_ERROR.UNAUTHORIZED;
    }
    const groupsScopeAssigned = scopeNames.includes('groups');
    if (groupsScopeAssigned) {
      fields.push({
        id: 'groups_scope',
        label: 'Groups client scope',
        state: FIELD_STATE.discovered,
        value: 'assigned',
        detail: 'The selected client already allows the groups scope as a default or optional client scope. Discovery does not change the client.'
      });
      checks.push({
        id: 'groups_scope',
        label: 'Groups client scope assigned',
        status: 'pass',
        detail: 'groups is a default or optional client scope on the selected client.'
      });
    } else if (scopesDenied) {
      fields.push({
        id: 'groups_scope',
        label: 'Groups client scope',
        state: FIELD_STATE.denied,
        value: '',
        detail: 'This account cannot read the client scopes. Discovery does not change the client.'
      });
      checks.push({
        id: 'groups_scope',
        label: 'Groups client scope assigned',
        status: 'not_checked',
        detail: 'Could not read the client scopes.'
      });
    } else if (!scopesReadable) {
      fields.push({
        id: 'groups_scope',
        label: 'Groups client scope',
        state: FIELD_STATE.failed,
        value: '',
        detail: 'The client scopes could not be read. Discovery does not change the client.'
      });
      checks.push({
        id: 'groups_scope',
        label: 'Groups client scope assigned',
        status: 'not_checked',
        detail: 'Could not read every client scope.'
      });
    } else {
      fields.push({
        id: 'groups_scope',
        label: 'Groups client scope',
        state: FIELD_STATE.notDiscovered,
        value: '',
        detail: 'The selected client does not have the groups client scope. Discovery does not attach it. Ask a Keycloak administrator to add the existing realm groups scope, or authorize Grafana OIDC to attach it.'
      });
      checks.push({
        id: 'groups_scope',
        label: 'Groups client scope assigned',
        status: 'warn',
        detail: 'groups is not a default or optional client scope on the selected client.'
      });
    }

    const findings = groupMapperFindings(mappers);
    if (findings.claims.length === 1) {
      fields.push({
        id: 'groups_claim', label: 'Groups claim',
        state: mappersComplete ? FIELD_STATE.discovered : FIELD_STATE.unverified,
        value: findings.claims[0],
        detail: `From a group membership mapper. Group values use ${findings.fullPath && !findings.plainName ? 'the full path (for example /team/admins)' : (findings.plainName && !findings.fullPath ? 'the plain group name' : 'a mix of full paths and plain names')}.${mappersComplete ? '' : ' Some mappers could not be read.'}`,
        groupValueStyle: findings.fullPath && !findings.plainName ? 'path' : (findings.plainName && !findings.fullPath ? 'name' : 'mixed')
      });
    } else if (findings.claims.length > 1) {
      fields.push({
        id: 'groups_claim', label: 'Groups claim', state: FIELD_STATE.ambiguous, value: '',
        detail: `${findings.claims.length} group membership mappers use different claim names. Choose one.`,
        candidates: findings.claims.map((value) => ({ value, label: value }))
      });
    } else if (denied) {
      fields.push({ id: 'groups_claim', label: 'Groups claim', state: FIELD_STATE.denied, value: '', detail: 'This account cannot read the client\'s mappers.' });
    } else if (!mappersComplete) {
      fields.push({ id: 'groups_claim', label: 'Groups claim', state: FIELD_STATE.failed, value: '', detail: 'The client\'s mappers could not be read.' });
    } else {
      fields.push({ id: 'groups_claim', label: 'Groups claim', state: FIELD_STATE.notDiscovered, value: '', detail: 'No group membership mapper is attached to this client or its default scopes, so tokens carry no groups. Preflight does not add one.' });
    }
    checks.push({
      id: 'groups_mapper', label: 'Group membership mapper present',
      status: findings.count ? 'pass' : (mappersComplete ? 'warn' : 'not_checked'),
      detail: findings.count
        ? `${findings.count} group membership mapper(s) found.${findings.flags.some((f) => !f.access && !f.id && !f.userinfo) ? ' One adds the claim to no token.' : ''}`
        : (mappersComplete ? 'No group membership mapper found.' : 'Could not read every mapper.')
    });

    if (selected.lightweight) {
      const hasAudience = mappers.some((m) => m.protocolMapper === MAPPER_AUDIENCE);
      const hasUsername = mappers.some((m) => m.protocolMapper === MAPPER_PROPERTY && m.config?.['user.attribute'] === 'username');
      checks.push({
        id: 'lightweight_audience', label: 'Lightweight access token has an audience mapper',
        status: hasAudience ? 'pass' : (mappersComplete ? 'warn' : 'not_checked'),
        detail: hasAudience ? 'An audience mapper is attached.' : 'The client uses lightweight access tokens and no audience mapper was found.'
      });
      checks.push({
        id: 'lightweight_username', label: 'Lightweight access token has a username mapper',
        status: hasUsername ? 'pass' : (mappersComplete ? 'warn' : 'not_checked'),
        detail: hasUsername ? 'A username mapper is attached.' : 'The client uses lightweight access tokens and no username mapper was found.'
      });
    }
  } else if (!fields.some((f) => f.id === 'secret')) {
    const why = wanted
      ? 'The client was not found.'
      : 'Choose a client first, then tick “Also read the client secret” and discover again if you want the secret. Reading the secret does not rotate it.';
    fields.push({ id: 'secret', label: 'Client secret', state: FIELD_STATE.notChecked, value: '', detail: why });
    fields.push({ id: 'groups_claim', label: 'Groups claim', state: FIELD_STATE.notChecked, value: '', detail: why });
    fields.push({ id: 'groups_scope', label: 'Groups client scope', state: FIELD_STATE.notChecked, value: '', detail: why });
  }

  // ---- groups
  const groups = await transport.get(`${admin}/groups?briefRepresentation=true&first=0&max=${MAX_GROUPS}`, { bearer });
  if (groups.ok) {
    out.groups = list(groups.body).filter(isObject).map((g) => ({
      name: text(g.name).slice(0, 256),
      path: text(g.path).slice(0, 512),
      subGroupCount: Number.isInteger(g.subGroupCount) ? g.subGroupCount : 0
    })).filter((g) => g.name).slice(0, MAX_GROUPS);
    out.groupsState = FIELD_STATE.discovered;
    if (out.groups.some((g) => g.subGroupCount > 0)) warnings.push('Some groups have sub-groups. Only top-level groups are listed.');
  } else {
    out.groupsState = groups.kind === KC_ERROR.FORBIDDEN || groups.kind === KC_ERROR.UNAUTHORIZED ? FIELD_STATE.denied : FIELD_STATE.failed;
    out.groupsError = groups.message;
  }
  return out;
}

/* ------------------------------------------------------------------- driver */

/**
 * @param {object} args
 * @param {ReturnType<typeof normalizeKeycloakTarget> & { ok: true }} args.target
 * @param {{ get: Function, postToken: Function }} args.transport
 * @param {{ enabled?: boolean, username?: string, password?: string, token?: string, admin_realm?: string,
 *   admin_client_id?: string, client_id?: string, retrieve_secret?: boolean }} [args.extended]
 * @param {string} [args.aapHostname]  used only to check the client's redirect URIs
 * @param {Date} [args.now]
 */
export async function discoverKeycloak({ target, transport, extended = {}, aapHostname = '', now = new Date() }) {
  const basic = await discoverBasic({ target, transport });
  const base = {
    level: extended.enabled === true ? 'extended' : 'basic',
    target: { origin: target.origin, realm: target.realm, realmUrl: target.realmUrl },
    checkedAt: now.toISOString()
  };
  if (!basic.ok) {
    const notChecked = (id, label, detail) => withPath({ id, label, state: FIELD_STATE.notChecked, value: '', detail });
    return {
      ...base,
      overall: 'failed',
      error: basic.error,
      fields: [
        withPath({ id: 'authorization_url', label: 'Authorization URL', state: FIELD_STATE.failed, value: '', detail: basic.error.message }),
        withPath({ id: 'access_token_url', label: 'Access token URL', state: FIELD_STATE.failed, value: '', detail: basic.error.message }),
        withPath({ id: 'public_key', label: 'Realm public key', state: FIELD_STATE.failed, value: '', detail: basic.error.message, candidates: [] }),
        notChecked('key', 'Client ID', 'Needs a working connection first.'),
        notChecked('secret', 'Client secret', 'Needs a working connection first.'),
        notChecked('groups_claim', 'Groups claim', 'Needs a working connection first.'),
        notChecked('groups_scope', 'Groups client scope', 'Needs a working connection first.')
      ],
      checks: [],
      clients: [],
      groups: [],
      warnings: [],
      info: { jwksUri: '', tokenEndpointAuthMethods: [], idTokenSigningAlgs: [], keys: [] }
    };
  }

  const fields = [...basic.fields];
  const checks = [...basic.checks];
  const warnings = [...basic.warnings];
  let clients = [];
  let groups = [];
  let extendedState = null;

  if (extended.enabled === true) {
    const more = await discoverExtended({ target, transport, extended, aapHostname });
    fields.push(...more.fields);
    checks.push(...more.checks);
    warnings.push(...more.warnings);
    clients = more.clients;
    groups = more.groups;
    extendedState = {
      signedIn: !more.error,
      error: more.error ? { kind: more.error.kind, message: more.error.message } : null,
      clientsState: more.clientsState,
      groupsState: more.groupsState || FIELD_STATE.notChecked,
      groupsError: more.groupsError || ''
    };
  } else {
    fields.push(
      { id: 'key', label: 'Client ID', state: FIELD_STATE.notChecked, value: '', detail: 'Keycloak does not publish client IDs. Enter it, or use extended discovery.' },
      { id: 'secret', label: 'Client secret', state: FIELD_STATE.notChecked, value: '', detail: 'Not requested. Use inherited RHBK administrator credentials on the matching Keycloak host, or inspect with administrator access, then tick “Also read the client secret” and discover again. You can also enter the secret yourself. Reading the secret does not rotate it.' },
      { id: 'groups_claim', label: 'Groups claim', state: FIELD_STATE.notChecked, value: '', detail: 'Needs mapper inspection (extended discovery) or a token you inspect yourself.' },
      { id: 'groups_scope', label: 'Groups client scope', state: FIELD_STATE.notChecked, value: '', detail: 'Needs client-scope inspection (extended discovery). Discovery does not attach scopes.' }
    );
  }

  const shaped = fields.map(withPath);
  const required = ['authorization_url', 'access_token_url', 'public_key'];
  const overall = required.every((id) => {
    const field = shaped.find((f) => f.id === id);
    return field && (field.state === FIELD_STATE.discovered || field.state === FIELD_STATE.unverified);
  }) ? 'complete' : 'partial';

  return {
    ...base,
    overall,
    fields: shaped,
    checks,
    clients,
    groups,
    warnings,
    info: basic.info,
    ...(extendedState ? { extended: extendedState } : {})
  };
}

/**
 * Replace every submitted credential in the finished result with a marker. The result is built
 * from allowlisted fields so none should be there; this is the check that proves it. The one
 * value that may legitimately hold a secret is `fields[id=secret].value`, which came from
 * Keycloak and is not one of the values the browser sent.
 */
export function withholdCredentials(result, credentials) {
  const needles = [...new Set((credentials || []).map((v) => String(v ?? '')).filter((v) => v.length >= 4))];
  if (!needles.length) return result;
  let json = JSON.stringify(result);
  needles.forEach((needle) => {
    json = json.split(JSON.stringify(needle).slice(1, -1)).join('[value withheld]');
  });
  return JSON.parse(json);
}
