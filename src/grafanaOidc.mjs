/**
 * Grafana OIDC Keycloak settings.
 *
 * Grafana uses one editable Keycloak connection. Saved RHBK hostname, realm
 * and administrator credentials populate empty fields, even when RHBK is not
 * selected for execution. Selecting Grafana OIDC never selects RHBK.
 * Discovery reads Keycloak through the shared transport; this file does no I/O.
 */

import {
  discoveryHostsMatch,
  resolveDiscoveryCredentials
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

function firstText(...values) {
  for (const value of values) {
    const item = text(value);
    if (item) return item;
  }
  return '';
}

export function grafanaOidcConfig(state) {
  const oidc = cfgOf(state, 'grafana').oidc;
  return oidc && typeof oidc === 'object' ? oidc : {};
}

/**
 * Saved RHBK / Keycloak connection, including legacy aliases.
 * Does not invent a hostname from the apps domain or a realm from the
 * environment name.
 */
export function savedRhbkConnection(state) {
  const rhbk = cfgOf(state, 'rhbk');
  const hostname = normalizeKeycloakHost(
    firstText(rhbk.hostname, rhbk.rhbk_hostname, rhbk.ocp_rhbk_hostname)
  );
  const realm = firstText(rhbk.realm, rhbk.rhbk_realm, rhbk.ocp_rhbk_realm);
  const adminUser = firstText(rhbk.admin_user, rhbk.rhbk_admin_user, hostname ? 'admin' : '');
  const adminPassword = firstText(rhbk.admin_password, rhbk.rhbk_admin_password);
  return {
    hostname,
    realm,
    adminUser,
    adminPassword,
    configured: Boolean(hostname || realm || adminPassword)
  };
}

/** Saved RHBK hostname, realm or admin password — configuration, not execution. */
export function savedRhbkKeycloakConfigured(state) {
  return savedRhbkConnection(state).configured;
}

export function grafanaOidcIssuerHasRealm(issuer) {
  return /\/realms\/[^/?#]+/i.test(text(issuer));
}

export function grafanaOidcHostFromIssuer(issuer) {
  return normalizeKeycloakHost(issuer);
}

/**
 * Internal execution shape. The form no longer asks for a mode.
 * configured = matching saved RHBK host; external = a different or new host;
 * manual = pasted issuer / client with no Keycloak connection fields.
 */
export function grafanaOidcMode(state) {
  const oidc = grafanaOidcConfig(state);
  const ownHost = grafanaOidcOwnHost(oidc);
  const saved = savedRhbkConnection(state);
  const pastedIssuer = grafanaOidcIssuerHasRealm(oidc.issuer);
  if (!ownHost && !text(oidc.realm) && !saved.hostname && !saved.realm
    && (oidc.keycloak_mode === 'manual' || pastedIssuer || oidc.issuer_manual === true)) {
    return 'manual';
  }
  const settingsHost = ownHost || saved.hostname || grafanaOidcHostFromIssuer(oidc.issuer);
  const settingsRealm = text(oidc.realm) || saved.realm;
  if (saved.hostname && settingsHost && discoveryHostsMatch(settingsHost, saved.hostname)) {
    return 'configured';
  }
  if (settingsHost || settingsRealm) return 'external';
  if (saved.configured) return 'configured';
  return 'manual';
}

function grafanaOidcOwnHost(oidc) {
  return normalizeKeycloakHost(text(oidc.keycloak_hostname) || text(oidc.keycloak_url));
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
  if (!savedRhbkKeycloakConfigured(state)) return false;
  const settingsHost = grafanaOidcOwnHost(grafanaOidcConfig(state))
    || savedRhbkConnection(state).hostname
    || grafanaOidcHostFromIssuer(grafanaOidcConfig(state).issuer);
  const savedHost = savedRhbkConnection(state).hostname;
  if (settingsHost && savedHost && !discoveryHostsMatch(settingsHost, savedHost)) {
    return false;
  }
  return true;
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
 * Effective Grafana OIDC connection. Empty Grafana fields inherit saved RHBK
 * values. Does not invent a hostname from the apps domain or a realm name.
 */
export function resolveGrafanaOidcSettings(state) {
  const oidc = grafanaOidcConfig(state);
  const saved = savedRhbkConnection(state);
  const ownHost = grafanaOidcOwnHost(oidc);
  const leftoverHost = grafanaOidcHostFromIssuer(oidc.issuer);
  const hostname = ownHost || saved.hostname || leftoverHost;
  const realm = text(oidc.realm) || saved.realm;
  const hostsMatchSaved = Boolean(saved.hostname && hostname && discoveryHostsMatch(hostname, saved.hostname));
  const ownUser = text(oidc.admin_user);
  const ownPassword = text(oidc.admin_password);
  const adminUser = ownUser || (hostsMatchSaved || (!ownHost && saved.hostname) ? saved.adminUser : '') || (hostname ? 'admin' : '');
  const inheritPassword = !ownPassword && Boolean(saved.adminPassword) && (hostsMatchSaved || (!ownHost && Boolean(saved.hostname)));
  const adminPassword = ownPassword || (inheritPassword ? saved.adminPassword : '');
  const passwordSource = ownPassword ? 'grafana' : (inheritPassword ? 'rhbk' : '');
  const derivedIssuer = grafanaOidcIssuerFromHostRealm(hostname, realm);
  const pastedComplete = grafanaOidcIssuerHasRealm(oidc.issuer);
  const issuerManual = oidc.issuer_manual === true && pastedComplete;
  const issuer = issuerManual
    ? text(oidc.issuer)
    : (derivedIssuer || (pastedComplete ? text(oidc.issuer) : ''));
  const skipTls = grafanaOidcSkipTls(state);
  const secretManual = oidc.client_secret_manual === true
    || Boolean(text(oidc.client_secret));
  const mode = grafanaOidcMode(state);

  return {
    mode,
    hostname,
    realm,
    adminUser,
    adminPassword,
    passwordSource,
    inherited: Boolean(saved.configured && (hostsMatchSaved || !ownHost)),
    hostsMatchSaved,
    clientId: text(oidc.client_id) || 'grafana-client',
    clientSecret: text(oidc.client_secret),
    retrieveSecret: false,
    secretManual,
    issuer,
    derivedIssuer,
    issuerManual,
    skipTls,
    verifySsl: !skipTls,
    tlsMode: tlsModeFromSkip(skipTls),
    caPem: text(oidc.ca_pem || oidc.ca_bundle_pem),
    grafanaHost: grafanaHost(state),
    callbackUrl: grafanaOidcCallbackUrl(state),
    rhbkSelected: rhbkSelected(state),
    supportingRhbk: grafanaOidcNeedsSupportingRhbk(state),
    keycloakUrl: hostname ? `https://${hostname}` : ''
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
  if (skipTlsEnabled(cfgOf(state, 'rhbk').skip_tls_verify)) {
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

/** Grafana group-to-role mapping needs the groups claim unless scopes and role_map omit it. */
export function grafanaOidcRoleMappingRequiresGroups(state) {
  const oidc = grafanaOidcConfig(state);
  const scopes = Array.isArray(oidc.scopes) ? oidc.scopes.map((item) => String(item || '').trim()) : [];
  const roleMap = Array.isArray(oidc.role_map) ? oidc.role_map : [];
  if (scopes.includes('groups')) return true;
  if (roleMap.some((item) => String(item?.group || '').trim())) return true;
  // Default Grafana OIDC always requests groups for role_map.
  if (!scopes.length && !roleMap.length) return true;
  return false;
}

/** Explicit Keycloak client change. Default off. Discovery never sets this. */
export function grafanaOidcAttachGroupsScope(state) {
  return grafanaOidcConfig(state).attach_groups_scope === true;
}

export function grafanaOidcGroupsScopeField(result) {
  const fields = Array.isArray(result?.fields) ? result.fields : [];
  return fields.find((field) => field.id === 'groups_scope') || null;
}

/**
 * Read-only groups-scope report for the Grafana OIDC panel.
 * Does not authorize a Keycloak change.
 */
export function grafanaOidcGroupsScopeReport(result, state) {
  const field = grafanaOidcGroupsScopeField(result);
  const requires = grafanaOidcRoleMappingRequiresGroups(state);
  if (!field) {
    return {
      assigned: null,
      requires,
      state: 'not_checked',
      detail: requires
        ? 'Role mapping uses Keycloak groups. Discover a client to see whether the groups scope is assigned. Discovery does not change Keycloak.'
        : 'Role mapping does not require the groups scope.'
    };
  }
  const assigned = field.state === 'discovered' && field.value === 'assigned';
  return {
    assigned: field.state === 'discovered' || field.state === 'not_discovered' ? assigned : null,
    requires,
    state: field.state,
    detail: field.detail || ''
  };
}

/** UI-only fingerprint. Includes secrets so a password change clears Test Connection. */
export function grafanaOidcConnectionFingerprint(state) {
  const s = resolveGrafanaOidcSettings(state);
  return [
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
  const url = s.keycloakUrl;
  const ownPassword = text(grafanaOidcConfig(state).admin_password);
  const ownUser = text(grafanaOidcConfig(state).admin_user);
  if (ownPassword || useManual) {
    return {
      source: 'manual',
      hostsMatch: s.hostsMatchSaved,
      inheritReady: false,
      sendInherited: false,
      username: ownUser || manualUser || s.adminUser,
      password: ownPassword || manualPassword,
      token: '',
      enabled: Boolean((ownUser || manualUser || s.adminUser) && (ownPassword || manualPassword)),
      retrieveSecret: readSecret === true,
      inheritedHost: '',
      url,
      realm: s.realm
    };
  }
  const saved = savedRhbkConnection(state);
  const resolved = resolveDiscoveryCredentials({
    discoveryUrl: url,
    rhbk: {
      hostname: saved.hostname,
      realm: saved.realm,
      admin_user: saved.adminUser,
      admin_password: saved.adminPassword
    },
    appsDomain: '',
    useManual: false,
    inspect: false,
    manualUser,
    manualPassword,
    readSecret
  });
  if (resolved.sendInherited && !discoveryHostsMatch(url, resolved.inheritedHost)) {
    return {
      ...resolved,
      source: 'none',
      sendInherited: false,
      username: '',
      password: '',
      enabled: false,
      retrieveSecret: false,
      url,
      realm: s.realm
    };
  }
  if (!resolved.enabled && s.adminUser && s.adminPassword && s.hostsMatchSaved) {
    return {
      source: 'rhbk',
      hostsMatch: true,
      inheritReady: true,
      sendInherited: true,
      username: s.adminUser,
      password: s.adminPassword,
      token: '',
      enabled: true,
      retrieveSecret: readSecret === true,
      inheritedHost: saved.hostname,
      url,
      realm: s.realm
    };
  }
  return { ...resolved, url, realm: s.realm };
}

export function grafanaOidcInheritedHostMatches(state) {
  const s = resolveGrafanaOidcSettings(state);
  return s.hostsMatchSaved === true;
}

export function grafanaOidcMissingDiscoveryFields(state, { forDiscover = false } = {}) {
  const s = resolveGrafanaOidcSettings(state);
  const creds = grafanaOidcDiscoveryCredentials(state, { readSecret: forDiscover });
  const missing = [];
  if (!s.hostname) missing.push('Keycloak URL');
  if (!s.realm) missing.push('Realm');
  if (!s.adminUser) missing.push('Administrator username');
  if (!creds.password && !s.adminPassword) missing.push('Administrator password');
  return missing;
}

/**
 * Missing Grafana OIDC inputs. A pasted issuer, client ID and secret is enough.
 * Discovery needs an editable Keycloak URL and realm. Does not invent a realm.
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

  const pastedReady = grafanaOidcIssuerHasRealm(s.issuer) && Boolean(s.clientId) && Boolean(s.clientSecret);
  if (pastedReady) return errors;

  if (!s.hostname && !grafanaOidcIssuerHasRealm(s.issuer)) {
    add('missing-hostname', 'Grafana OIDC: enter the Keycloak URL, or paste a complete issuer URL.');
  }
  if (!s.realm && !grafanaOidcIssuerHasRealm(s.issuer)) {
    add('missing-realm', 'Grafana OIDC: enter the Keycloak realm. Preflight does not invent a realm name.');
  }
  if (!s.clientId) add('missing-client', 'Grafana OIDC: enter or discover the OIDC client ID.');
  if (!s.clientSecret) {
    add('missing-client-secret', 'Grafana OIDC: enter the client secret, or use a discovered client to retrieve the existing secret.');
  }
  if (!s.issuer) {
    add('missing-issuer', 'Grafana OIDC: enter the complete realm issuer URL, or select a discovered client.');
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
      grafana_oidc_retrieve_secret: false,
      grafana_oidc_attach_groups_scope: false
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
    grafana_oidc_retrieve_secret: false,
    grafana_oidc_attach_groups_scope: grafanaOidcAttachGroupsScope(state)
  };
}

/** Strip UI-only Grafana OIDC keys from a generate payload copy. Secrets stay. */
export const GRAFANA_OIDC_UI_ONLY_KEYS = Object.freeze([
  'keycloak_mode',
  'discovery_fingerprint',
  'discovery_summary',
  'retrieve_client_secret'
]);
