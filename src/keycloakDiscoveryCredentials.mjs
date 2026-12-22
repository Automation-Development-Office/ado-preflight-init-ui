/**
 * AAP Keycloak discovery credential reuse.
 *
 * When Preflight already has RHBK hostname, realm and administrator credentials,
 * discovery of that same Keycloak instance can reuse them. Inherited credentials
 * are never attached to a different host. Manual credentials remain available
 * for an external Keycloak or an explicit override.
 *
 * This file does no I/O. The browser form and the discover API share the host
 * comparison so the UI and the server refuse the same mismatch.
 */

const text = (value) => (typeof value === 'string' ? value.trim() : '');

/**
 * Host key used to decide whether two Keycloak addresses name the same server.
 * Scheme is ignored. Default https port 443 is implied. Empty input is ''.
 */
export function keycloakHostKey(value) {
  const raw = text(value);
  if (!raw) return '';
  try {
    const parsed = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
    const host = parsed.hostname.replace(/\.$/, '').toLowerCase();
    if (!host) return '';
    const port = parsed.port || (parsed.protocol === 'http:' ? '80' : '443');
    return `${host}:${port}`;
  } catch {
    return raw.replace(/^https?:\/\//i, '').split('/')[0].toLowerCase();
  }
}

export function discoveryHostsMatch(left, right) {
  const a = keycloakHostKey(left);
  const b = keycloakHostKey(right);
  return Boolean(a && b && a === b);
}

/**
 * Configured RHBK connection that discovery may inherit.
 * Password presence is reported as a boolean. Callers that send the password
 * read it from the form for that one request; this helper never returns it
 * in a display object meant for logs.
 */
export function rhbkDiscoveryProfile(rhbk = {}, appsDomain = '') {
  const explicit = text(rhbk.hostname);
  const configuredRhbk = Boolean(explicit || text(rhbk.realm) || text(rhbk.admin_password));
  const host = explicit || (configuredRhbk && text(appsDomain) ? `keycloak.${text(appsDomain)}` : '');
  const user = text(rhbk.admin_user) || (host ? 'admin' : '');
  const password = text(rhbk.admin_password);
  return {
    hostname: host,
    realm: text(rhbk.realm),
    adminUser: user,
    hasPassword: Boolean(password),
    password,
    configured: Boolean(host)
  };
}

/**
 * Decide which administrator credentials discovery may send.
 *
 * @param {{
 *   discoveryUrl: string,
 *   rhbk?: object,
 *   appsDomain?: string,
 *   useManual?: boolean,
 *   manualUser?: string,
 *   manualPassword?: string,
 *   manualToken?: string,
 *   inspect?: boolean,
 *   readSecret?: boolean,
 * }} input
 */
export function resolveDiscoveryCredentials(input = {}) {
  const profile = rhbkDiscoveryProfile(input.rhbk, input.appsDomain);
  const hostsMatch = profile.configured && discoveryHostsMatch(input.discoveryUrl, profile.hostname);
  const manualToken = text(input.manualToken);
  const manualUser = text(input.manualUser);
  const manualPassword = text(input.manualPassword);
  const hasManual = Boolean(manualToken || (manualUser && manualPassword));
  const wantManual = input.useManual === true || input.inspect === true;
  const inheritReady = hostsMatch && profile.hasPassword && !wantManual;

  if (wantManual) {
    return {
      source: 'manual',
      hostsMatch,
      inheritReady: false,
      sendInherited: false,
      username: manualUser,
      password: manualPassword,
      token: manualToken,
      enabled: hasManual,
      retrieveSecret: input.readSecret === true,
      inheritedHost: profile.hostname,
      adminUserDisplay: manualUser || (manualToken ? 'token' : ''),
      passwordSource: hasManual ? 'this discovery form' : 'not set'
    };
  }

  if (inheritReady) {
    return {
      source: 'rhbk',
      hostsMatch: true,
      inheritReady: true,
      sendInherited: true,
      username: profile.adminUser,
      password: profile.password,
      token: '',
      enabled: true,
      retrieveSecret: input.readSecret === true,
      inheritedHost: profile.hostname,
      adminUserDisplay: profile.adminUser,
      passwordSource: 'the RHBK section'
    };
  }

  return {
    source: 'none',
    hostsMatch,
    inheritReady: false,
    sendInherited: false,
    username: '',
    password: '',
    token: '',
    enabled: false,
    retrieveSecret: false,
    inheritedHost: profile.hostname,
    adminUserDisplay: profile.adminUser,
    passwordSource: profile.hasPassword ? 'the RHBK section' : 'not set'
  };
}

/**
 * Server-side guard. Inherited RHBK credentials are accepted only when the
 * discovery target host matches the declared RHBK host.
 *
 * @returns {{ ok: true } | { ok: false, error: string }}
 */
export function assertInheritedCredentialIsolation({
  credentialSource,
  discoveryHost,
  inheritedHost
} = {}) {
  if (credentialSource !== 'rhbk') return { ok: true };
  if (!text(inheritedHost)) {
    return { ok: false, error: 'Inherited RHBK credentials need the configured Keycloak hostname.' };
  }
  if (!discoveryHostsMatch(discoveryHost, inheritedHost)) {
    return {
      ok: false,
      error: 'Inherited RHBK administrator credentials are not sent to a different Keycloak host. Enter credentials for this Keycloak instance, or point discovery at the configured RHBK host.'
    };
  }
  return { ok: true };
}
