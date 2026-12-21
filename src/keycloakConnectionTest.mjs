/**
 * Read-only Existing Keycloak connection test.
 *
 * Reuses the Keycloak transport: GET realm / OpenID discovery, administrator
 * token, then a bounded admin GET. It never creates or changes Keycloak objects.
 * Messages never include passwords, tokens, or response bodies.
 */

import { KC_ERROR, KC_ERROR_MESSAGE } from './keycloakTransport.mjs';

function text(value) {
  return String(value ?? '').trim();
}

function result({
  ok,
  code,
  summary,
  realmExists = false,
  adminApi = false
} = {}) {
  return {
    ok: ok === true,
    code: code || (ok ? 'connected' : 'failed'),
    summary: summary || (ok ? 'Connected — Admin API access verified' : 'Keycloak connection failed.'),
    realmExists: realmExists === true,
    adminApi: adminApi === true
  };
}

function tlsFailure(kind) {
  return [
    KC_ERROR.TLS_UNTRUSTED,
    KC_ERROR.TLS_EXPIRED,
    KC_ERROR.TLS_HOSTNAME
  ].includes(kind);
}

function unreachable(kind) {
  return [
    KC_ERROR.TIMEOUT,
    KC_ERROR.DNS,
    KC_ERROR.REFUSED,
    KC_ERROR.NETWORK,
    KC_ERROR.BLOCKED
  ].includes(kind);
}

/**
 * @param {object} options
 * @param {{ realm: string }} options.target
 * @param {{ get: Function, postToken: Function }} options.transport
 * @param {string} [options.username]
 * @param {string} [options.password]
 */
export async function runKeycloakConnectionTest({
  target,
  transport,
  username = '',
  password = ''
} = {}) {
  const realm = text(target?.realm);
  if (!realm) {
    return result({
      ok: false,
      code: 'missing-realm',
      summary: 'Enter the Keycloak realm name.'
    });
  }
  if (!text(username) || !password) {
    return result({
      ok: false,
      code: 'missing-credentials',
      summary: 'Enter the Keycloak administrator user name and password.'
    });
  }
  if (!transport || typeof transport.get !== 'function' || typeof transport.postToken !== 'function') {
    return result({
      ok: false,
      code: 'transport-missing',
      summary: 'Connection test is unavailable.'
    });
  }

  const realmPath = `/realms/${realm}`;
  const wellKnown = `/realms/${realm}/.well-known/openid-configuration`;
  const reachable = await transport.get(wellKnown);
  const realmRead = reachable.ok ? reachable : await transport.get(realmPath);
  if (!realmRead.ok) {
    if (tlsFailure(realmRead.kind)) {
      return result({
        ok: false,
        code: 'tls-failed',
        summary: realmRead.message || KC_ERROR_MESSAGE[KC_ERROR.TLS_UNTRUSTED]
      });
    }
    if (unreachable(realmRead.kind)) {
      return result({
        ok: false,
        code: 'unreachable',
        summary: realmRead.message || KC_ERROR_MESSAGE[KC_ERROR.NETWORK]
      });
    }
    if (realmRead.kind === KC_ERROR.NOT_FOUND || reachable.kind === KC_ERROR.NOT_FOUND) {
      return result({
        ok: false,
        code: 'missing-realm',
        summary: `Keycloak is reachable, but realm "${realm}" was not found.`
      });
    }
    return result({
      ok: false,
      code: realmRead.kind || 'failed',
      summary: realmRead.message || 'Keycloak connection failed.'
    });
  }

  const signedIn = await transport.postToken('master', {
    username: text(username),
    password: String(password),
    clientId: 'admin-cli'
  });
  if (!signedIn.ok) {
    if (signedIn.kind === KC_ERROR.UNAUTHORIZED || signedIn.status === 401 || signedIn.status === 400) {
      return result({
        ok: false,
        code: 'invalid-credentials',
        summary: 'Keycloak rejected the administrator user name or password.',
        realmExists: true
      });
    }
    if (tlsFailure(signedIn.kind)) {
      return result({
        ok: false,
        code: 'tls-failed',
        summary: signedIn.message || KC_ERROR_MESSAGE[KC_ERROR.TLS_UNTRUSTED],
        realmExists: true
      });
    }
    return result({
      ok: false,
      code: signedIn.kind || 'invalid-credentials',
      summary: signedIn.message || 'Keycloak administrator authentication failed.',
      realmExists: true
    });
  }

  const token = text(signedIn.body?.access_token);
  if (!token) {
    return result({
      ok: false,
      code: 'invalid-credentials',
      summary: 'Keycloak accepted the sign-in but returned no access token.',
      realmExists: true
    });
  }

  const admin = await transport.get(`/admin/realms/${realm}/clients?max=1`, { bearer: token });
  if (!admin.ok) {
    if (admin.kind === KC_ERROR.FORBIDDEN || admin.status === 403) {
      return result({
        ok: false,
        code: 'insufficient-permissions',
        summary: 'The administrator signed in, but this account cannot read the realm admin API.',
        realmExists: true
      });
    }
    if (admin.kind === KC_ERROR.UNAUTHORIZED || admin.status === 401) {
      return result({
        ok: false,
        code: 'invalid-credentials',
        summary: 'Keycloak rejected the administrator credentials for the admin API.',
        realmExists: true
      });
    }
    if (admin.kind === KC_ERROR.NOT_FOUND || admin.status === 404) {
      return result({
        ok: false,
        code: 'missing-realm',
        summary: `Keycloak is reachable, but realm "${realm}" was not found.`
      });
    }
    return result({
      ok: false,
      code: admin.kind || 'admin-api-failed',
      summary: admin.message || 'Keycloak admin API access could not be verified.',
      realmExists: true
    });
  }

  return result({
    ok: true,
    code: 'connected',
    summary: 'Connected — Admin API access verified',
    realmExists: true,
    adminApi: true
  });
}
