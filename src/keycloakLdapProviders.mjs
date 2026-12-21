/**
 * Read-only Keycloak lookup of existing LDAP user-federation providers.
 *
 * Used when Group Mapping is selected without creating Federation. GET only.
 * Bind passwords are not readable from Keycloak and are never returned.
 */

import { KC_ERROR, KC_ERROR_MESSAGE } from './keycloakTransport.mjs';

function text(value) {
  return String(value ?? '').trim();
}

function firstConfig(config, key) {
  const raw = config?.[key];
  if (Array.isArray(raw)) return text(raw[0]);
  return text(raw);
}

export function rhbkKeycloakOrigin(hostname) {
  const host = text(hostname).replace(/\/+$/, '');
  if (!host) return '';
  if (/^https?:\/\//i.test(host)) return host;
  return `https://${host}`;
}

export function summarizeLdapFederationProvider(component = {}) {
  const config = component.config && typeof component.config === 'object' ? component.config : {};
  return {
    id: text(component.id),
    name: text(component.name),
    vendor: firstConfig(config, 'vendor'),
    ldap_url: firstConfig(config, 'connectionUrl'),
    bind_dn: firstConfig(config, 'bindDn'),
    users_dn: firstConfig(config, 'usersDn'),
    enabled: firstConfig(config, 'enabled') !== 'false'
  };
}

async function obtainAdminToken({ transport, username, password, token, adminRealm, adminClientId }) {
  if (text(token)) return { ok: true, token: text(token) };
  if (!text(username) || !password) {
    return {
      ok: false,
      error: 'Enter the Keycloak administrator user name and password to read existing federation providers.'
    };
  }
  const result = await transport.postToken(text(adminRealm) || 'master', {
    username: text(username),
    password: String(password),
    clientId: text(adminClientId) || 'admin-cli'
  });
  if (!result.ok) {
    return { ok: false, error: result.message || KC_ERROR_MESSAGE[KC_ERROR.UNAUTHORIZED] };
  }
  const access = text(result.body?.access_token);
  if (!access) return { ok: false, error: 'Keycloak accepted the sign-in but returned no access token.' };
  return { ok: true, token: access };
}

/**
 * @param {{ target: { realm: string }, transport: { get: Function, postToken: Function },
 *   username?: string, password?: string, token?: string }} args
 */
export async function discoverKeycloakLdapProviders({
  target,
  transport,
  username = '',
  password = '',
  token = ''
} = {}) {
  const signedIn = await obtainAdminToken({ transport, username, password, token });
  if (!signedIn.ok) {
    return { ok: false, providers: [], error: signedIn.error };
  }
  const realm = text(target?.realm);
  const path = `/admin/realms/${realm}/components?type=org.keycloak.storage.UserStorageProvider`;
  const result = await transport.get(path, { bearer: signedIn.token });
  if (!result.ok) {
    return { ok: false, providers: [], error: result.message || 'Keycloak could not list federation providers.' };
  }
  const rows = Array.isArray(result.body) ? result.body : [];
  const providers = rows
    .filter((row) => text(row?.providerId) === 'ldap' || text(row?.providerType).includes('UserStorageProvider'))
    .map(summarizeLdapFederationProvider)
    .filter((row) => row.name);
  return { ok: true, providers, error: '' };
}

export function withholdLdapSecrets(result, secrets = []) {
  const needles = [...new Set(secrets.map((value) => String(value ?? '')).filter((value) => value.length >= 4))];
  if (!needles.length) return result;
  let json = JSON.stringify(result);
  needles.forEach((needle) => {
    json = json.split(JSON.stringify(needle).slice(1, -1)).join('[value withheld]');
  });
  return JSON.parse(json);
}
