/**
 * MinIO OIDC: inherit RHBK vs existing Keycloak on the MinIO form.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  minioOidcIsEnabled,
  minioOidcRequested,
  resolveMinioKeycloakSettings,
  resolveMinioOidcDiscoveryUrl,
  syncMinioOidcDiscovery,
  validateMinioKeycloakSettings,
  validateOidcInputs
} from '../src/rhbkClients.mjs';

const isSelected = (state) => (key) => {
  const components = state.components || [];
  if (key === 'rhbk') {
    return components.includes('rhbk') || components.includes('all')
      || (state.component_apps?.openshift || []).includes('rhbk');
  }
  return components.includes(key) || components.includes('all');
};

function base(extra = {}) {
  return {
    components: ['minio'],
    component_apps: { openshift: ['minio'] },
    component_options: { minio: ['oidc'] },
    openshift: { apps_domain: 'apps.example.test' },
    component_config: {
      minio: {
        oidc_enabled: true,
        oidc_client_id: 'minio',
        keycloak_realm: 'rhlab',
        fetch_oidc_secret_from_rhbk: true,
        root_password: 'root-pass'
      }
    },
    ...extra
  };
}

test('OIDC disabled: no Keycloak validation required', () => {
  const state = base();
  state.component_config.minio.oidc_enabled = false;
  assert.equal(minioOidcIsEnabled(state), false);
  assert.equal(minioOidcRequested(state, { isSelected: isSelected(state) }), false);
  assert.deepEqual(
    validateMinioKeycloakSettings(state, { isSelected: isSelected(state) }),
    []
  );
});

test('RHBK selected: inherits hostname/realm/password; no duplicate external gaps', () => {
  const state = base({
    components: ['minio', 'rhbk'],
    component_apps: { openshift: ['minio', 'rhbk'] },
    component_config: {
      rhbk: {
        hostname: 'keycloak.apps.example.test',
        realm: 'demo',
        admin_user: 'admin',
        admin_password: 'rhbk-secret'
      },
      minio: {
        oidc_enabled: true,
        oidc_client_id: 'minio',
        keycloak_realm: '',
        fetch_oidc_secret_from_rhbk: true
      }
    }
  });
  const helpers = { isSelected: isSelected(state) };
  const settings = resolveMinioKeycloakSettings(state, helpers);
  assert.equal(settings.mode, 'rhbk');
  assert.equal(settings.hostname, 'keycloak.apps.example.test');
  assert.equal(settings.realm, 'demo');
  assert.equal(settings.adminPasswordSource, 'rhbk');
  assert.deepEqual(validateMinioKeycloakSettings(state, helpers), []);
  assert.equal(
    validateOidcInputs(state, helpers).some((e) => e.component === 'minio'),
    false
  );
});

test('RHBK unselected: external fields required and mapped', () => {
  const incomplete = base();
  const helpers = { isSelected: isSelected(incomplete) };
  const gaps = validateMinioKeycloakSettings(incomplete, helpers);
  assert.ok(gaps.some((e) => e.kind === 'missing-hostname'));
  assert.ok(gaps.some((e) => e.kind === 'missing-admin-password'));
  assert.ok(gaps.every((e) => !/configure RHBK separately/i.test(e.message)));

  const complete = base();
  complete.component_config.minio.keycloak_hostname = 'keycloak.lab.example';
  complete.component_config.minio.keycloak_realm = 'lab';
  complete.component_config.minio.keycloak_admin_user = 'admin';
  complete.component_config.minio.keycloak_admin_password = 'kc-pass';
  const settings = resolveMinioKeycloakSettings(complete, {
    isSelected: isSelected(complete)
  });
  assert.equal(settings.mode, 'external');
  assert.equal(settings.hostname, 'keycloak.lab.example');
  assert.equal(settings.realm, 'lab');
  assert.equal(settings.adminPasswordSource, 'minio');
  assert.deepEqual(
    validateMinioKeycloakSettings(complete, { isSelected: isSelected(complete) }),
    []
  );
});

test('import/export shaped JSON keeps external Keycloak secrets on minio config', () => {
  const exported = {
    components: ['minio'],
    component_config: {
      minio: {
        oidc_enabled: true,
        oidc_client_id: 'minio',
        keycloak_hostname: 'keycloak.apps.example.test',
        keycloak_realm: 'rhlab',
        keycloak_admin_user: 'admin',
        keycloak_admin_password: 'keep-me',
        keycloak_verify_ssl: false,
        fetch_oidc_secret_from_rhbk: false,
        oidc_client_secret: 'client-secret'
      }
    }
  };
  const roundTrip = JSON.parse(JSON.stringify(exported));
  assert.equal(roundTrip.component_config.minio.keycloak_admin_password, 'keep-me');
  assert.equal(roundTrip.component_config.minio.oidc_client_secret, 'client-secret');
  assert.equal(roundTrip.component_config.minio.keycloak_verify_ssl, false);
  const helpers = { isSelected: isSelected(roundTrip) };
  assert.deepEqual(validateMinioKeycloakSettings(roundTrip, helpers), []);
});

test('Skip Keycloak TLS checkbox maps to rhbk_verify_ssl via keycloak_verify_ssl', () => {
  const skipDefault = base({
    component_config: {
      minio: {
        oidc_enabled: true,
        oidc_client_id: 'minio',
        keycloak_hostname: 'keycloak.lab.example',
        keycloak_realm: 'lab',
        keycloak_admin_user: 'admin',
        keycloak_admin_password: 'kc-pass'
        // keycloak_verify_ssl omitted → MinIO default skip (verifySsl false)
      }
    }
  });
  const helpers = { isSelected: isSelected(skipDefault) };
  assert.equal(resolveMinioKeycloakSettings(skipDefault, helpers).verifySsl, false);

  const skipOn = base({
    component_config: {
      minio: {
        oidc_enabled: true,
        oidc_client_id: 'minio',
        keycloak_hostname: 'keycloak.lab.example',
        keycloak_realm: 'lab',
        keycloak_admin_user: 'admin',
        keycloak_admin_password: 'kc-pass',
        keycloak_verify_ssl: false
      }
    }
  });
  assert.equal(resolveMinioKeycloakSettings(skipOn, helpers).verifySsl, false);

  const verifyOn = JSON.parse(JSON.stringify(skipOn));
  verifyOn.component_config.minio.keycloak_verify_ssl = true;
  assert.equal(
    resolveMinioKeycloakSettings(verifyOn, { isSelected: isSelected(verifyOn) }).verifySsl,
    true
  );

  // Persistence: both states survive JSON round-trip
  for (const value of [false, true]) {
    const exported = {
      components: ['minio'],
      component_config: {
        minio: {
          oidc_enabled: true,
          keycloak_verify_ssl: value
        }
      }
    };
    const roundTrip = JSON.parse(JSON.stringify(exported));
    assert.equal(roundTrip.component_config.minio.keycloak_verify_ssl, value);
  }
});

test('RHBK selected does not inherit OpenShift/RHBK verify_ssl over MinIO setting', () => {
  const state = base({
    components: ['minio', 'rhbk'],
    component_apps: { openshift: ['minio', 'rhbk'] },
    openshift: {
      apps_domain: 'apps.example.test',
      oauth_rhbk: { verify_ssl: true }
    },
    component_config: {
      rhbk: {
        hostname: 'keycloak.apps.example.test',
        realm: 'demo',
        admin_user: 'admin',
        admin_password: 'rhbk-secret'
      },
      minio: {
        oidc_enabled: true,
        oidc_client_id: 'minio',
        keycloak_verify_ssl: false
      }
    }
  });
  const helpers = { isSelected: isSelected(state) };
  assert.equal(resolveMinioKeycloakSettings(state, helpers).verifySsl, false);
  state.component_config.minio.keycloak_verify_ssl = true;
  assert.equal(resolveMinioKeycloakSettings(state, helpers).verifySsl, true);
});

test('App MinIO form wires Skip TLS checkbox to keycloak_verify_ssl', async () => {
  const { readFileSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const root = dirname(fileURLToPath(import.meta.url));
  const appSrc = readFileSync(join(root, '../src/App.jsx'), 'utf8');
  assert.match(appSrc, /Skip Keycloak TLS certificate verification/);
  assert.match(appSrc, /minio-keycloak-skip-tls-verify/);
  assert.match(appSrc, /keycloak_verify_ssl:\s*false/);
  assert.match(appSrc, /skip \? false : true/);
  assert.match(appSrc, /self-signed or privately issued/);
});

test('discovery URL from hostname + custom realm; empty import does not wipe it', () => {
  const state = base({
    component_config: {
      minio: {
        oidc_enabled: true,
        oidc_client_id: 'minio',
        keycloak_hostname: 'keycloak.apps.ocp-dev.dev.rhlab',
        keycloak_realm: 'Dev',
        keycloak_admin_user: 'admin',
        keycloak_admin_password: 'kc-pass',
        oidc_config_url: '',
        oidc_issuer: ''
      }
    }
  });
  const helpers = { isSelected: isSelected(state) };
  const expected = 'https://keycloak.apps.ocp-dev.dev.rhlab/realms/Dev/.well-known/openid-configuration';
  const settings = resolveMinioKeycloakSettings(state, helpers);
  assert.equal(settings.discoveryUrl, expected);
  assert.equal(settings.issuer, 'https://keycloak.apps.ocp-dev.dev.rhlab/realms/Dev');
  assert.equal(resolveMinioOidcDiscoveryUrl(state, helpers), expected);
  assert.deepEqual(validateMinioKeycloakSettings(state, helpers), []);

  const synced = syncMinioOidcDiscovery(JSON.parse(JSON.stringify(state)), helpers);
  assert.equal(synced.component_config.minio.oidc_config_url, expected);
  assert.equal(synced.component_config.minio.oidc_issuer, settings.issuer);

  const roundTrip = JSON.parse(JSON.stringify(synced));
  assert.equal(
    resolveMinioOidcDiscoveryUrl(roundTrip, { isSelected: isSelected(roundTrip) }),
    expected
  );
});

test('explicit oidc_config_url wins over hostname/realm', () => {
  const explicit = 'https://sso.corp.example/realms/corp/.well-known/openid-configuration';
  const state = base({
    component_config: {
      minio: {
        oidc_enabled: true,
        oidc_client_id: 'minio',
        keycloak_hostname: 'ignored.example',
        keycloak_realm: 'ignored',
        keycloak_admin_user: 'admin',
        keycloak_admin_password: 'kc-pass',
        oidc_config_url: explicit
      }
    }
  });
  assert.equal(
    resolveMinioOidcDiscoveryUrl(state, { isSelected: isSelected(state) }),
    explicit
  );
});
