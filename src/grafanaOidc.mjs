/**
 * Grafana OIDC Keycloak settings.
 *
 * Grafana reuses the saved RHBK / Keycloak connection, an external Keycloak, or
 * a pasted OIDC issuer. Selecting Grafana OIDC never selects RHBK for execution.
 * Discovery reads Keycloak through the shared transport; this file does no I/O.
 */

import {
  discoveryHostsMatch,
  resolveDiscoveryCredentials,
  rhbkDiscoveryProfile
} from './keycloakDiscoveryCredentials.mjs';
import { skipTlsEnabled, tlsModeFromSkip } from './platformSkipTls.mjs';

const text = (value) => String(value ?? '').trim();
const CREATE_CLIENT_FALSE = new Set(['0', 'false', 'no', 'off', 'n']);

/** Route host only: no scheme, no path. Same rule as OpenShift OIDC. */
export function normalizeKeycloakHost(value) {
  return text(value)
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .trim();
}

function grafanaOidcIsEnabled(state) {
  const raw = grafanaOidcConfig(state).enabled;
  if (raw === false || raw === 0) return false;
  if (raw === true || raw === 1) return true;
  if (raw === undefined || raw === null) return optionsOf(state, 'grafana').includes('oidc');
  const token = String(raw).trim().toLowerCase();
  if (CREATE_CLIENT_FALSE.has(token)) return false;
  if (['1', 'true', 'yes', 'y', 'on'].includes(token)) return true;
  return Boolean(raw);
}

export const GRAFANA_OIDC_MODES = Object.freeze(['configured', 'external', 'manual']);

const MODE_SET = new Set(GRAFANA_OIDC_MODES);

function cfgOf(state, key) {
  const cfg = state?.component_config?.[key];
  return cfg && typeof cfg === 'object' ? cfg : {};
}

function optionsOf(state, key) {
  const options = state?.component_options?.[key];
  return Array.isArray(options) ? options : [];
}

function grafanaSelected(state) {
  const components = Array.isArray(state?.components) ? state.components : [];
  if (components.includes('all') || components.includes('grafana')) return true;
  const openshift = state?.component_apps?.openshift || [];
  const rhel = state?.component_apps?.rhel || [];
  return openshift.includes('grafana') || rhel.includes('grafana');
}

function rhbkSelected(state) {
  const components = Array.isArray(state?.components) ? state.components : [];
  if (components.includes('all') || components.includes('rhbk')) return true;
  return (state?.component_apps?.openshift || []).includes('rhbk');
}

export function grafanaOidcConfig(state) {
  const oidc = cfgOf(state, 'grafana').oidc;
  return oidc && typeof oidc === 'object' ? oidc : {};
}

/** Saved RHBK hostname, realm or admin password — configuration, not execution. */
export function savedRhbkKeycloakConfigured(state) {
  const rhbk = cfgOf(state, 'rhbk');
  return Boolean(
    text(rhbk.hostname)
    || text(rhbk.rhbk_hostname)
    || text(rhbk.realm)
    || text(rhbk.rhbk_realm)
    || text(rhbk.admin_password)
  );
}

/**
 * Keycloak mode for Grafana OIDC.
 * Explicit radio wins. A leftover form with a saved RHBK connection uses that
 * connection even when RHBK is not selected. Otherwise a pasted issuer is manual.
 */
export function grafanaOidcMode(state) {
  const oidc = grafanaOidcConfig(state);
  const explicit = text(oidc.keycloak_mode).toLowerCase();
  if (MODE_SET.has(explicit)) return explicit;
  if (savedRhbkKeycloakConfigured(state) || rhbkSelected(state)) return 'configured';
  return 'manual';
}

export function grafanaOidcRequested(state) {
  if (!grafanaSelected(state)) return false;
  if (optionsOf(state, 'grafana').includes('standalone')) return false;
  return grafanaOidcIsEnabled(state);
}

/** Grafana OIDC consumes saved RHBK settings without putting RHBK in the run. */
export function grafanaOidcNeedsSupportingRhbk(state) {
  if (!grafanaOidcRequested(state)) return false;
  if (rhbkSelected(state)) return false;
  if (grafanaOidcMode(state) !== 'configured') return false;
  return savedRhbkKeycloakConfigured(state);
}

export function grafanaOidcIssuerFromHostRealm(hostname, realm) {
  const host = normalizeKeycloakHost(hostname);
  const name = text(realm);
  if (!host || !name) return '';
  return `https://${host}/realms/${name}`;
}

export function grafanaOidcCallbackUrl(state) {
  const grafana = cfgOf(state, 'grafana');
  const appsDomain = text(state?.openshift?.apps_domain);
  const host = normalizeKeycloakHost(
    text(grafana.hostname) || (appsDomain ? `grafana.${appsDomain}` : '')
  );
  if (!host) return '';
  return `https://${host}/login/generic_oauth`;
}

function redirectCoversCallback(uris, callbackUrl) {
  const wanted = text(callbackUrl);
  if (!wanted) return null;
  let origin = '';
  try {
    origin = new URL(wanted).origin;
  } catch {
    return null;
  }
  const list = Array.isArray(uris) ? uris : [];
  return list.some((uri) => {
    const value = text(uri);
    if (!value) return false;
    if (value === '*' || value === wanted) return true;
    if (value.endsWith('*')) {
      const prefix = value.slice(0, -1);
      return wanted.startsWith(prefix) || prefix.startsWith(origin);
    }
    return value === wanted || value.startsWith(`${origin}/`);
  });
}

export function grafanaOidcRedirectCheck(redirectUris, state) {
  const callback = grafanaOidcCallbackUrl(state);
  if (!callback) {
    return {
      status: 'not_checked',
      detail: 'Grafana hostname is not set, so the callback URL cannot be compared.',
      callback
    };
  }
  const covered = redirectCoversCallback(redirectUris, callback);
  if (covered === null) {
    return { status: 'not_checked', detail: 'The Grafana callback URL is not a valid address.', callback };
  }
  return {
    status: covered ? 'pass' : 'warn',
    detail: covered
      ? `A valid redirect URI covers the Grafana callback ${callback}.`
      : `None of the client's valid redirect URIs covers the Grafana callback ${callback}. Preflight does not change the client.`,
    callback
  };
}

function grafanaHost(state) {
  const grafana = cfgOf(state, 'grafana');
  const appsDomain = text(state?.openshift?.apps_domain);
  return normalizeKeycloakHost(
    text(grafana.hostname) || (appsDomain ? `grafana.${appsDomain}` : '')
  );
}

/**
 * Effective Grafana OIDC connection. Does not invent a realm from the
 * environment name. Does not select RHBK.
 */
export function resolveGrafanaOidcSettings(state) {
  const oidc = grafanaOidcConfig(state);
  const rhbk = cfgOf(state, 'rhbk');
  const appsDomain = text(state?.openshift?.apps_domain);
  const mode = grafanaOidcMode(state);
  const profile = rhbkDiscoveryProfile(rhbk, appsDomain);

  const ownHost = normalizeKeycloakHost(
    text(oidc.keycloak_hostname) || text(oidc.keycloak_url)
  );
  const ownRealm = text(oidc.realm);
  const ownUser = text(oidc.admin_user);
  const ownPassword = text(oidc.admin_password);

  let hostname = '';
  let realm = '';
  let adminUser = '';
  let adminPassword = '';
  let passwordSource = '';
  let inherited = false;

  if (mode === 'configured') {
    hostname = normalizeKeycloakHost(
      profile.hostname || (appsDomain ? `keycloak.${appsDomain}` : '')
    );
    realm = text(profile.realm);
    adminUser = text(profile.adminUser) || (hostname ? 'admin' : '');
    adminPassword = text(rhbk.admin_password);
    passwordSource = adminPassword ? 'rhbk' : '';
    inherited = Boolean(profile.configured || hostname || realm);
  } else if (mode === 'external') {
    hostname = ownHost;
    realm = ownRealm;
    adminUser = ownUser || 'admin';
    adminPassword = ownPassword;
    passwordSource = adminPassword ? 'grafana' : '';
  }

  const derivedIssuer = grafanaOidcIssuerFromHostRealm(hostname, realm);
  const issuerManual = oidc.issuer_manual === true || mode === 'manual';
  const issuer = issuerManual
    ? text(oidc.issuer)
    : (text(oidc.issuer) && oidc.issuer_manual === true ? text(oidc.issuer) : (derivedIssuer || text(oidc.issuer)));

  const skipTls = grafanaOidcSkipTls(state);
  const retrieveSecret = oidc.retrieve_client_secret === true
    || oidc.fetch_secret_from_rhbk === true;
  const secretManual = oidc.client_secret_manual === true
    || mode === 'manual'
    || (!retrieveSecret && Boolean(text(oidc.client_secret)));

  return {
    mode,
    hostname,
    realm,
    adminUser,
    adminPassword,
    passwordSource,
    inherited,
    clientId: text(oidc.client_id) || 'grafana-client',
    clientSecret: text(oidc.client_secret),
    retrieveSecret: retrieveSecret && !secretManual,
    secretManual,
    issuer: issuerManual ? text(oidc.issuer) : (derivedIssuer || text(oidc.issuer)),
    derivedIssuer,
    issuerManual,
    skipTls,
    verifySsl: !skipTls,
    tlsMode: tlsModeFromSkip(skipTls),
    caPem: text(oidc.ca_pem || oidc.ca_bundle_pem),
    grafanaHost: grafanaHost(state),
    callbackUrl: grafanaOidcCallbackUrl(state),
    rhbkSelected: rhbkSelected(state),
    supportingRhbk: grafanaOidcNeedsSupportingRhbk(state)
  };
}

/**
 * Grafana OIDC Skip TLS. An explicit Grafana checkbox wins. When unset, the
 * saved Keycloak connection or the Step 1 default is used.
 */
export function grafanaOidcSkipTls(state) {
  const oidc = grafanaOidcConfig(state);
  if (oidc.skip_tls_verify === true || oidc.skip_tls_verify === false) {
    return oidc.skip_tls_verify === true;
  }
  if (oidc.verify_ssl === false || oidc.verify_ssl === 'false') return true;
  if (oidc.verify_ssl === true || oidc.verify_ssl === 'true') return false;
  const mode = grafanaOidcMode(state);
  if (mode === 'configured' && skipTlsEnabled(cfgOf(state, 'rhbk').skip_tls_verify)) {
    return true;
  }
  return state?.tls_preferences?.default_skip_verify === true
    || state?.openshift?.skip_tls_verify === true;
}

/**
 * Shared POST /api/keycloak/discover puts the client list on `clients`.
 * `extended` only reports sign-in and list state. A Grafana-specific discovery
 * engine is not used.
 */
export function grafanaOidcListedClients(result) {
  return Array.isArray(result?.clients) ? result.clients : [];
}

/** UI-only fingerprint. Includes secrets so a password change clears Test Connection. */
export function grafanaOidcConnectionFingerprint(state) {
  const s = resolveGrafanaOidcSettings(state);
  return [
    s.mode,
    s.hostname.toLowerCase(),
    s.realm,
    s.adminUser,
    s.adminPassword,
    s.tlsMode,
    s.clientId
  ].join('\0');
}

export function grafanaOidcDiscoveryCredentials(state, { useManual = false, manualUser = '', manualPassword = '', readSecret = false } = {}) {
  const s = resolveGrafanaOidcSettings(state);
  const url = s.hostname ? `https://${s.hostname}` : '';
  if (s.mode === 'external') {
    return {
      source: 'manual',
      hostsMatch: false,
      inheritReady: false,
      sendInherited: false,
      username: s.adminUser,
      password: s.adminPassword,
      token: '',
      enabled: Boolean(s.adminUser && s.adminPassword),
      retrieveSecret: readSecret === true,
      inheritedHost: '',
      url,
      realm: s.realm
    };
  }
  const resolved = resolveDiscoveryCredentials({
    discoveryUrl: url,
    rhbk: cfgOf(state, 'rhbk'),
    appsDomain: state?.openshift?.apps_domain,
    useManual,
    inspect: useManual,
    manualUser,
    manualPassword,
    readSecret
  });
  return { ...resolved, url, realm: s.realm };
}

export function grafanaOidcInheritedHostMatches(state) {
  const s = resolveGrafanaOidcSettings(state);
  const profile = rhbkDiscoveryProfile(cfgOf(state, 'rhbk'), state?.openshift?.apps_domain);
  if (s.mode !== 'configured' || !profile.configured) return false;
  return discoveryHostsMatch(s.hostname, profile.hostname);
}

/**
 * Missing Grafana OIDC connection inputs. Manual mode needs issuer, client ID
 * and secret. Configured / external need hostname and realm. Does not invent
 * a realm.
 */
export function validateGrafanaOidcConnection(state, { isSelected } = {}) {
  const selected = typeof isSelected === 'function'
    ? isSelected('grafana')
    : grafanaSelected(state);
  if (!selected) return [];
  if (optionsOf(state, 'grafana').includes('standalone')) return [];
  if (!grafanaOidcIsEnabled(state)) return [];

  const s = resolveGrafanaOidcSettings(state);
  const errors = [];
  const add = (kind, message) => errors.push({
    component: 'grafana', label: 'Grafana', clientId: s.clientId, kind, message
  });

  if (s.mode === 'manual') {
    if (!s.issuer) add('missing-issuer', 'Grafana OIDC: paste the OIDC issuer URL, or choose a Keycloak connection.');
    if (!s.clientId) add('missing-client', 'Grafana OIDC: enter the OIDC client ID.');
    if (!s.clientSecret) add('missing-client-secret', 'Grafana OIDC: enter the OIDC client secret for manual configuration.');
    return errors;
  }

  if (!s.hostname) {
    add(
      'missing-hostname',
      s.mode === 'configured'
        ? 'Grafana OIDC: no Keycloak hostname. Save the RHBK hostname, or choose External Keycloak / Manual OIDC.'
        : 'Grafana OIDC: enter the external Keycloak URL.'
    );
  }
  if (!s.realm) {
    add(
      'missing-realm',
      s.mode === 'configured'
        ? 'Grafana OIDC: no Keycloak realm. Set the saved RHBK realm. Preflight does not invent a realm name.'
        : 'Grafana OIDC: enter the external Keycloak realm.'
    );
  }
  if (!s.clientId) add('missing-client', 'Grafana OIDC: enter or discover the OIDC client ID.');
  if (s.secretManual && !s.clientSecret) {
    add('missing-client-secret', 'Grafana OIDC: enter the client secret, or allow retrieval of the existing secret.');
  }
  if (!s.secretManual && s.retrieveSecret && !s.adminPassword) {
    add(
      'missing-admin-password',
      s.mode === 'configured'
        ? 'Grafana OIDC: retrieving the client secret needs the saved RHBK administrator password, or enter the secret yourself.'
        : 'Grafana OIDC: retrieving the client secret needs the Keycloak administrator password, or enter the secret yourself.'
    );
  }
  return errors;
}

/** Non-secret identity fields. Secrets are presence flags only. */
export function grafanaOidcIdentityFields(state) {
  const requested = grafanaOidcRequested(state);
  if (!requested) {
    return {
      grafana_oidc_enabled: false,
      grafana_oidc_mode: '',
      grafana_oidc_hostname: '',
      grafana_oidc_realm: '',
      grafana_oidc_client_id: '',
      grafana_oidc_issuer: '',
      grafana_oidc_skip_tls: false,
      grafana_oidc_ca_set: false,
      grafana_oidc_client_secret_set: false,
      grafana_oidc_admin_password_set: false,
      grafana_oidc_retrieve_secret: false
    };
  }
  const s = resolveGrafanaOidcSettings(state);
  return {
    grafana_oidc_enabled: true,
    grafana_oidc_mode: s.mode,
    grafana_oidc_hostname: s.hostname,
    grafana_oidc_realm: s.realm,
    grafana_oidc_client_id: s.clientId,
    grafana_oidc_issuer: s.issuer,
    grafana_oidc_skip_tls: s.skipTls,
    grafana_oidc_ca_set: Boolean(s.caPem),
    grafana_oidc_client_secret_set: Boolean(s.clientSecret && s.clientSecret !== '[redacted]'),
    grafana_oidc_admin_password_set: Boolean(s.adminPassword && s.adminPassword !== '[redacted]'),
    grafana_oidc_retrieve_secret: s.retrieveSecret === true
  };
}

/** Strip UI-only Grafana OIDC keys from a generate payload copy. Secrets stay. */
export const GRAFANA_OIDC_UI_ONLY_KEYS = Object.freeze([
  'keycloak_mode',
  'discovery_fingerprint',
  'discovery_summary'
]);
