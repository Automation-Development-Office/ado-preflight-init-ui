/**
 * Keycloak OIDC client presets offered by the RHBK Add Client menu.
 *
 * A preset is available when the matching platform or component is selected
 * and a supported callback URL can be resolved from existing form fields.
 * Availability does not create a client, enable component execution, or
 * turn on AAP / OpenShift OIDC by itself.
 */

import { suggestAppsDomain } from './appsDomain.mjs';
import { OIDC_DEFAULT_CLIENT_IDS } from './oidcClientDefaults.generated.mjs';
import {
  grafanaOidcIsExplicitlyDisabled,
  openshiftOauthRedirectUri,
  resolveDevHubKeycloakClientId,
  resolveMinioOidcClientId,
  resolveOpenShiftOidcClientId,
  resolveOpenShiftOidcIdpName
} from './rhbkClients.mjs';
import { selectedTargetPlatforms } from './wizardArchitecture.mjs';

const text = value => String(value ?? '').trim();

function hostnameFromUrl(value) {
  const raw = text(value);
  if (!raw) return '';
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
    return new URL(withScheme).host || '';
  } catch {
    return raw.replace(/^https?:\/\//i, '').split('/')[0].trim();
  }
}

function httpsOriginFromHost(value) {
  const host = hostnameFromUrl(value);
  return host ? `https://${host}` : '';
}

function listIncludes(list, name) {
  return Array.isArray(list) && list.includes(name);
}

/** Same selection test the form already uses: group id, all, or a platform app list. */
export function isOidcConsumerSelected(source, name) {
  const components = Array.isArray(source?.components) ? source.components : [];
  if (components.includes('all') || components.includes(name)) return true;
  const apps = source?.component_apps || {};
  return Object.values(apps).some(list => listIncludes(list, name));
}

export function resolveRhbkPresetAppsDomain(source) {
  const apps = text(source?.openshift?.apps_domain).replace(/^\.+|\.+$/g, '');
  if (apps) return apps;
  return suggestAppsDomain({
    apiHost: source?.openshift?.api_host,
    domain: source?.domain
  }).value || '';
}

function resolveComponentHostname(source, component) {
  const cfg = source?.component_config?.[component] || {};
  if (component === 'bookstack') {
    return hostnameFromUrl(cfg.route_host || cfg.hostname);
  }
  if (component === 'minio') {
    return hostnameFromUrl(cfg.console_hostname || cfg.hostname);
  }
  if (component === 'aap') {
    return hostnameFromUrl(source?.aap?.hostname || cfg.hostname);
  }
  return hostnameFromUrl(cfg.hostname);
}

function rhbkEnvClientLabel(env, product) {
  const e = text(env).toLowerCase();
  const suffix = e === 'dev' ? 'Dev' : e === 'prod' ? 'Prod' : (e ? e.charAt(0).toUpperCase() + e.slice(1) : 'Lab');
  return `${product}${suffix}`;
}

/** Dropdown label such as ``OpenShift — DEV``. */
export function rhbkOidcPresetMenuLabel(name, env) {
  const product = text(name);
  const environment = text(env).toUpperCase();
  return environment ? `${product} — ${environment}` : product;
}

function openShiftPlatformSelected(source) {
  return selectedTargetPlatforms(source).includes('openshift')
    || isOidcConsumerSelected(source, 'openshift');
}

/**
 * AAP is selected for Keycloak login when Using AAP, Install AAP, or AAP is
 * an explicit component. Without AAP still allows OpenShift and app presets.
 */
export function aapOidcPlatformSelected(source) {
  if (source?.aap?.enabled !== false) return true;
  if (source?.pre_installs?.install_aap === true) return true;
  return isOidcConsumerSelected(source, 'aap');
}

function openShiftOidcOptionSelected(source) {
  return listIncludes(source?.component_options?.openshift, 'oauth_rhbk');
}

function aapKeycloakOidcEnabled(source) {
  return source?.aap?.auth?.keycloak_oidc?.enabled === true;
}

function configuredOrDefault(value, fallback) {
  return text(value) || fallback;
}

function pushPlatform(presets, preset) {
  presets.push({ ...preset, kind: 'platform' });
}

function pushComponent(presets, preset) {
  presets.push({ ...preset, kind: 'component' });
}

/**
 * Build Keycloak OIDC client presets from the current platform and component
 * selection. Leftover hostnames alone do not offer a client. GitLab is omitted:
 * no GitLab OIDC role consumes a Keycloak client.
 */
export function buildRhbkOidcClientPresets(source) {
  const env = source?.environment || '';
  const apps = resolveRhbkPresetAppsDomain(source);
  const presets = [];

  if (openShiftPlatformSelected(source) && apps) {
    const oauthHost = `oauth-openshift.${apps}`;
    const oauthOrigin = `https://${oauthHost}`;
    const defaultId = rhbkEnvClientLabel(env, 'Openshift');
    const clientId = configuredOrDefault(resolveOpenShiftOidcClientId(source), defaultId);
    pushPlatform(presets, {
      key: 'openshift',
      label: rhbkOidcPresetMenuLabel('OpenShift', env),
      hint: oauthHost,
      // Auto-add only when OpenShift OIDC is selected. Platform selection alone
      // only makes the preset available in Add Client.
      autoAdd: openShiftOidcOptionSelected(source),
      client: {
        id: clientId,
        name: clientId,
        redirect_uris: openshiftOauthRedirectUri(apps, resolveOpenShiftOidcIdpName(source)),
        web_origins: oauthOrigin,
        source: 'openshift'
      }
    });
  }

  if (aapOidcPlatformSelected(source)) {
    const aapHost = resolveComponentHostname(source, 'aap')
      || (apps ? `aap-aap.${apps}` : '');
    const origin = httpsOriginFromHost(aapHost);
    if (origin) {
      const clientId = configuredOrDefault(
        source?.aap?.auth?.keycloak_oidc?.key,
        'aap-gateway'
      );
      pushPlatform(presets, {
        key: 'aap',
        label: rhbkOidcPresetMenuLabel('Ansible Automation Platform', env),
        hint: hostnameFromUrl(aapHost),
        // Auto-add only when AAP Keycloak OIDC is already enabled.
        autoAdd: aapKeycloakOidcEnabled(source),
        client: {
          id: clientId,
          name: rhbkEnvClientLabel(env, 'AAP'),
          // Documented AAP Gateway callback pattern in configure-aap.md.
          redirect_uris: `${origin}/*`,
          web_origins: origin,
          source: 'aap'
        }
      });
    }
  }

  const routeDefaults = {
    grafana: apps ? `grafana.${apps}` : '',
    bookstack: apps ? `bookstack.${apps}` : '',
    netbox: apps ? `netbox-netbox.${apps}` : '',
    quay: apps ? `quay.${apps}` : '',
    minio: apps ? `minio-console-minio.${apps}` : ''
  };

  if (isOidcConsumerSelected(source, 'grafana')) {
    const grafanaHost = resolveComponentHostname(source, 'grafana') || routeDefaults.grafana;
    const origin = httpsOriginFromHost(grafanaHost);
    if (origin) {
      const clientId = configuredOrDefault(
        source?.component_config?.grafana?.oidc?.client_id,
        OIDC_DEFAULT_CLIENT_IDS.grafana || 'grafana-client'
      );
      pushComponent(presets, {
        key: 'grafana',
        label: rhbkOidcPresetMenuLabel('Grafana', env),
        hint: hostnameFromUrl(grafanaHost),
        autoAdd: !grafanaOidcIsExplicitlyDisabled(source),
        client: {
          id: clientId,
          name: rhbkEnvClientLabel(env, 'Grafana'),
          redirect_uris: `${origin}/login/generic_oauth,${origin}/*`,
          web_origins: origin,
          source: 'grafana'
        }
      });
    }
  }

  if (isOidcConsumerSelected(source, 'bookstack')) {
    const bookstackHost = resolveComponentHostname(source, 'bookstack') || routeDefaults.bookstack;
    const origin = httpsOriginFromHost(bookstackHost);
    if (origin) {
      const clientId = configuredOrDefault(
        source?.component_config?.bookstack?.oidc_client_id,
        OIDC_DEFAULT_CLIENT_IDS.bookstack || 'bookstack'
      );
      pushComponent(presets, {
        key: 'bookstack',
        label: rhbkOidcPresetMenuLabel('BookStack', env),
        hint: hostnameFromUrl(bookstackHost),
        autoAdd: true,
        client: {
          id: clientId,
          name: rhbkEnvClientLabel(env, 'BookStack'),
          redirect_uris: `${origin}/login/service`,
          web_origins: origin,
          source: 'bookstack'
        }
      });
    }
  }

  if (isOidcConsumerSelected(source, 'netbox')) {
    const netboxHost = resolveComponentHostname(source, 'netbox') || routeDefaults.netbox;
    const origin = httpsOriginFromHost(netboxHost);
    if (origin) {
      const clientId = configuredOrDefault(
        source?.component_config?.netbox?.oidc_client_id,
        OIDC_DEFAULT_CLIENT_IDS.netbox || 'netbox'
      );
      pushComponent(presets, {
        key: 'netbox',
        label: rhbkOidcPresetMenuLabel('NetBox', env),
        hint: hostnameFromUrl(netboxHost),
        autoAdd: true,
        client: {
          id: clientId,
          name: rhbkEnvClientLabel(env, 'NetBox'),
          redirect_uris: `${origin}/oauth/complete/oidc/`,
          web_origins: origin,
          source: 'netbox'
        }
      });
    }
  }

  if (isOidcConsumerSelected(source, 'quay')) {
    const quayHost = resolveComponentHostname(source, 'quay') || routeDefaults.quay;
    const origin = httpsOriginFromHost(quayHost);
    if (origin) {
      const clientId = configuredOrDefault(
        source?.component_config?.quay?.oidc_client_id,
        OIDC_DEFAULT_CLIENT_IDS.quay || 'quay'
      );
      pushComponent(presets, {
        key: 'quay',
        label: rhbkOidcPresetMenuLabel('Quay', env),
        hint: hostnameFromUrl(quayHost),
        autoAdd: true,
        client: {
          id: clientId,
          name: rhbkEnvClientLabel(env, 'Quay'),
          redirect_uris: [
            `${origin}/oauth2/keycloak/callback`,
            `${origin}/oauth2/keycloak/callback/attach`,
            `${origin}/oauth2/keycloak/callback/cli`
          ].join(','),
          web_origins: origin,
          source: 'quay'
        }
      });
    }
  }

  if (isOidcConsumerSelected(source, 'minio')) {
    const minioHost = resolveComponentHostname(source, 'minio') || routeDefaults.minio;
    const origin = httpsOriginFromHost(minioHost);
    if (origin) {
      const clientId = configuredOrDefault(
        resolveMinioOidcClientId(source),
        OIDC_DEFAULT_CLIENT_IDS.minio || 'minio'
      );
      pushComponent(presets, {
        key: 'minio',
        label: rhbkOidcPresetMenuLabel('MinIO console', env),
        hint: hostnameFromUrl(minioHost),
        autoAdd: true,
        client: {
          id: clientId,
          name: rhbkEnvClientLabel(env, 'MinIO'),
          redirect_uris: `${origin}/oauth_callback,${origin}/*`,
          web_origins: origin,
          source: 'minio'
        }
      });
    }
  }

  if (isOidcConsumerSelected(source, 'dev_hub')) {
    const instance = text(source?.component_config?.dev_hub?.instance_name) || 'chad-lab';
    const hubHost = resolveComponentHostname(source, 'dev_hub')
      || (apps ? `backstage-${instance}-rhdh.${apps}` : '');
    const origin = httpsOriginFromHost(hubHost);
    if (origin) {
      const clientId = configuredOrDefault(
        resolveDevHubKeycloakClientId(source),
        OIDC_DEFAULT_CLIENT_IDS.dev_hub || 'rhdh'
      );
      pushComponent(presets, {
        key: 'dev_hub',
        label: rhbkOidcPresetMenuLabel('Developer Hub', env),
        hint: hostnameFromUrl(hubHost),
        autoAdd: true,
        client: {
          id: clientId,
          name: rhbkEnvClientLabel(env, 'Developer Hub'),
          redirect_uris: `${origin}/api/auth/oidc/handler/frame,${origin}/*`,
          web_origins: origin,
          source: 'dev_hub'
        }
      });
    }
  }

  return presets;
}

export function rhbkOidcPresetClientIdsInList(clients) {
  return new Set(
    (Array.isArray(clients) ? clients : [])
      .map(row => text(row?.id))
      .filter(Boolean)
  );
}

export function rhbkOidcPresetAlreadyAdded(preset, clients) {
  const id = text(preset?.client?.id);
  return Boolean(id) && rhbkOidcPresetClientIdsInList(clients).has(id);
}
