/**
 * TLS / Skip-verify overview for Step 1.
 *
 * Each row mirrors one existing per-connection form field. The global checkbox is a
 * shortcut that writes those same fields (see applyGlobalSkipTls); it keeps no state of
 * its own, so a connection edited afterwards simply wins and the checkbox shows "mixed".
 */

import { GATEWAY_TLS_MODE, gatewayTlsIsSkipped, gatewayTlsMode } from './keycloakGatewayTls.mjs';
import {
  idmSkipTls,
  keycloakSkipTls,
  ldapFederationSkipTls
} from './platformSkipTls.mjs';
import { grafanaOidcRequested, grafanaOidcSkipTls } from './grafanaOidc.mjs';

export function buildTlsOverview(source = {}) {
  const gitSkip = source?.git?.skip_tls_verify === true
    || source?.git?.skip_tls_verify === 'true'
    || source?.git?.skip_tls_verify === 1;
  const rows = [
    {
      id: 'aap',
      label: 'AAP / Controller API',
      path: 'aap.skip_tls_verify',
      skipVerify: source?.aap?.skip_tls_verify === true,
      editableIn: 'Configure AAP → General'
    },
    {
      id: 'openshift',
      label: 'OpenShift API',
      path: 'openshift.skip_tls_verify',
      skipVerify: source?.openshift?.skip_tls_verify !== false,
      editableIn: 'Configure OpenShift → General'
    },
    {
      id: 'git',
      label: 'Git (SCM clone / push)',
      path: 'git.skip_tls_verify',
      skipVerify: gitSkip,
      editableIn: 'Step 2 → Git configuration'
    },
    {
      id: 'keycloak',
      label: 'Existing Keycloak',
      path: 'component_config.rhbk.skip_tls_verify',
      skipVerify: keycloakSkipTls(source),
      editableIn: 'RHBK → Existing Keycloak connection'
    },
    {
      id: 'ldap_federation',
      label: 'LDAP Federation',
      path: 'component_config.rhbk.federation_skip_tls_verify',
      skipVerify: ldapFederationSkipTls(source),
      editableIn: 'RHBK → LDAP Federation'
    },
    {
      id: 'idm',
      label: 'IdM',
      path: 'component_config.idm.skip_tls_verify',
      skipVerify: idmSkipTls(source),
      editableIn: 'IdM platform configuration'
    },
    {
      id: 'grafana_oidc',
      label: 'Grafana OIDC → Keycloak',
      path: 'component_config.grafana.oidc.skip_tls_verify',
      skipVerify: grafanaOidcSkipTls(source),
      editableIn: 'Grafana → OIDC Auth',
      applicable: grafanaOidcRequested(source)
    },
    {
      id: 'keycloak_gateway',
      label: 'AAP Gateway → Keycloak',
      path: 'aap.auth.keycloak_oidc.verify_ssl (inverted)',
      // The collection reads "is not True" as skip, so a missing value is skip too (legacy).
      skipVerify: source?.aap?.auth?.keycloak_oidc?.enabled === true
        && gatewayTlsIsSkipped(source?.aap?.auth?.keycloak_oidc?.verify_ssl),
      legacyDefault: source?.aap?.auth?.keycloak_oidc?.enabled === true
        && gatewayTlsMode(source?.aap?.auth?.keycloak_oidc?.verify_ssl) !== GATEWAY_TLS_MODE.verify
        && gatewayTlsMode(source?.aap?.auth?.keycloak_oidc?.verify_ssl) !== GATEWAY_TLS_MODE.skip,
      editableIn: 'Configure AAP → Authentication',
      applicable: source?.aap?.auth?.keycloak_oidc?.enabled === true
    }
  ].filter(row => row.applicable !== false);

  return {
    rows,
    preference: {
      // Remembered default for connections added later (UI only, never sent to Bootstrap).
      default_skip_verify: source?.tls_preferences?.default_skip_verify === true,
      // What the connections say right now: 'all' | 'none' | 'mixed'.
      state: tlsPreferenceState(rows)
    },
    note: 'Checking the box below sets Skip TLS verify to yes on every connection listed here. Unchecking it sets them all to no. After that, each connection can still be changed in its own form, and its value wins.'
  };
}

/** 'all' when every connection skips verification, 'none' when none do, otherwise 'mixed'. */
export function tlsPreferenceState(rows = []) {
  if (!rows.length) return 'none';
  const skipping = rows.filter(row => row.skipVerify === true).length;
  if (skipping === rows.length) return 'all';
  return skipping === 0 ? 'none' : 'mixed';
}

/**
 * Return a copy of the form data with Skip TLS verify set on every connection row.
 * Only fields that already have a row are written: the Keycloak gateway row is stored
 * inverted (verify_ssl) and is left alone when Keycloak sign-in is not enabled.
 */
export function applyGlobalSkipTls(source = {}, skip = false) {
  const next = JSON.parse(JSON.stringify(source || {}));
  const flag = skip === true;
  for (const key of ['aap', 'openshift', 'git', 'tls_preferences', 'component_config']) {
    if (!next[key] || typeof next[key] !== 'object') next[key] = {};
  }
  if (!next.component_config.rhbk || typeof next.component_config.rhbk !== 'object') {
    next.component_config.rhbk = {};
  }
  if (!next.component_config.idm || typeof next.component_config.idm !== 'object') {
    next.component_config.idm = {};
  }
  if (!next.component_config.grafana || typeof next.component_config.grafana !== 'object') {
    next.component_config.grafana = {};
  }
  if (!next.component_config.grafana.oidc || typeof next.component_config.grafana.oidc !== 'object') {
    next.component_config.grafana.oidc = {};
  }
  next.aap.skip_tls_verify = flag;
  next.openshift.skip_tls_verify = flag;
  next.git.skip_tls_verify = flag;
  next.tls_preferences.default_skip_verify = flag;
  next.component_config.rhbk.skip_tls_verify = flag;
  next.component_config.rhbk.federation_skip_tls_verify = flag;
  next.component_config.idm.skip_tls_verify = flag;
  next.component_config.grafana.oidc.skip_tls_verify = flag;
  next.component_config.grafana.oidc.verify_ssl = !flag;
  const keycloak = next.aap.auth?.keycloak_oidc;
  if (keycloak && keycloak.enabled === true) keycloak.verify_ssl = !flag;
  return next;
}
