/**
 * Grafana OIDC reuses saved RHBK / Keycloak configuration without selecting
 * RHBK for execution. Discovery credentials stay on the shared resolver.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  grafanaOidcConnectionFingerprint,
  grafanaOidcDiscoveryCredentials,
  grafanaOidcAttachGroupsScope,
  grafanaOidcGroupsScopeReport,
  grafanaOidcIdentityFields,
  grafanaOidcListedClients,
  grafanaOidcRoleMappingRequiresGroups,
  grafanaOidcMissingDiscoveryFields,
  grafanaOidcMode,
  grafanaOidcNeedsSupportingRhbk,
  grafanaOidcRedirectCheck,
  grafanaOidcRequested,
  grafanaOidcSkipTls,
  resolveGrafanaOidcSettings,
  validateGrafanaOidcConnection
} from '../src/grafanaOidc.mjs';
import { bootstrapExecutionFingerprint } from '../src/bootstrapConfigIdentity.mjs';
import { playbookAllowedForSelection } from '../src/playbookRunnerMapping.mjs';
import { resolveRunPlan } from '../src/runPlan.mjs';

const SECRET = 'CANARY-grafana-oidc-secret';
const ADMIN = 'CANARY-grafana-oidc-admin';

function savedRhbk(overrides = {}) {
  return {
    hostname: 'keycloak.apps.example.test',
    realm: 'rhdev',
    admin_user: 'admin',
    admin_password: ADMIN,
    ...overrides
  };
}

function grafanaOidcRun(overrides = {}) {
  return {
    environment: 'dev',
    aap: { enabled: overrides.aapEnabled !== false, hostname: 'https://aap.example', organization: 'DEV' },
    openshift: { apps_domain: 'apps.example.test', skip_tls_verify: false },
    components: ['openshift'],
    component_apps: { openshift: ['grafana'], rhel: [] },
    component_options: { grafana: ['oidc'] },
    component_config: {
      grafana: {
        hostname: 'grafana.apps.example.test',
        admin_password: 'grafana-admin',
        oidc: {
          enabled: true,
          client_id: 'grafana-client',
          client_secret: SECRET,
          ...(overrides.oidc || {})
        }
      },
      rhbk: overrides.rhbk === null ? undefined : savedRhbk(overrides.rhbk || {})
    },
    ...overrides.state
  };
}

test('Grafana OIDC reuses saved RHBK without selecting RHBK for execution', () => {
  for (const aapEnabled of [true, false]) {
    const state = grafanaOidcRun({ aapEnabled });
    assert.equal(grafanaOidcMode(state), 'configured');
    assert.equal(grafanaOidcRequested(state), true);
    assert.equal(grafanaOidcNeedsSupportingRhbk(state), true);
    const settings = resolveGrafanaOidcSettings(state);
    assert.equal(settings.hostname, 'keycloak.apps.example.test');
    assert.equal(settings.realm, 'rhdev');
    assert.equal(settings.issuer, 'https://keycloak.apps.example.test/realms/rhdev');
    assert.equal(settings.rhbkSelected, false);
    assert.deepEqual(validateGrafanaOidcConnection(state), []);
    assert.equal((state.component_apps.openshift || []).includes('rhbk'), false);
  }
});

test('Grafana OIDC configured mode does not invent a realm', () => {
  const state = grafanaOidcRun({ rhbk: { realm: '' } });
  const errors = validateGrafanaOidcConnection(state);
  assert.equal(errors.some((row) => row.kind === 'missing-realm'), true);
  assert.equal(JSON.stringify(errors).includes('Dev'), false);
  assert.equal(JSON.stringify(errors).includes('rhlab'), false);
  assert.equal(resolveGrafanaOidcSettings(state).realm, '');
  assert.equal(resolveGrafanaOidcSettings(state).hostname, 'keycloak.apps.example.test');
});

test('manual Grafana OIDC keeps pasted issuer and secret', () => {
  const state = grafanaOidcRun({
    rhbk: null,
    oidc: {
      keycloak_mode: 'manual',
      issuer: 'https://sso.corp.example.test/realms/corp',
      issuer_manual: true,
      client_secret: SECRET,
      client_secret_manual: true
    }
  });
  assert.equal(grafanaOidcMode(state), 'manual');
  assert.equal(grafanaOidcNeedsSupportingRhbk(state), false);
  assert.deepEqual(validateGrafanaOidcConnection(state), []);
  assert.equal(resolveGrafanaOidcSettings(state).issuer, 'https://sso.corp.example.test/realms/corp');
});

test('external Grafana OIDC does not send inherited RHBK credentials to another host', () => {
  const state = grafanaOidcRun({
    oidc: {
      keycloak_url: 'https://sso.corp.example.test',
      realm: 'corp',
      admin_user: 'kcadmin',
      admin_password: 'external-admin'
    }
  });
  const creds = grafanaOidcDiscoveryCredentials(state);
  assert.equal(creds.sendInherited, false);
  assert.equal(creds.username, 'kcadmin');
  assert.equal(creds.password, 'external-admin');
  assert.notEqual(creds.password, ADMIN);
});

test('changing the Keycloak URL does not send the saved RHBK password', () => {
  const state = grafanaOidcRun({
    oidc: {
      keycloak_url: 'https://sso.corp.example.test',
      realm: 'corp'
    }
  });
  const creds = grafanaOidcDiscoveryCredentials(state);
  assert.equal(creds.sendInherited, false);
  assert.notEqual(creds.password, ADMIN);
  assert.equal(Boolean(creds.password), false);
  assert.deepEqual(
    grafanaOidcMissingDiscoveryFields(state),
    ['Administrator password']
  );
});

test('live Grafana JSON inherits leftover issuer host and leaves realm editable', () => {
  const state = grafanaOidcRun({
    rhbk: null,
    oidc: {
      client_id: 'grafana',
      client_secret: SECRET,
      client_secret_manual: false,
      fetch_secret_from_rhbk: true,
      issuer: 'https://keycloak.apps.ocp-dev.dev.rhlab/',
      issuer_manual: true
    },
    state: {
      openshift: { apps_domain: 'apps.ocp-dev.dev.rhlab', skip_tls_verify: true }
    }
  });
  const settings = resolveGrafanaOidcSettings(state);
  assert.equal(settings.hostname, 'keycloak.apps.ocp-dev.dev.rhlab');
  assert.equal(settings.realm, '');
  assert.equal(settings.issuer, '');
  assert.equal(grafanaOidcNeedsSupportingRhbk(state), false);
  const errors = validateGrafanaOidcConnection(state);
  assert.equal(errors.some((row) => row.kind === 'missing-realm'), true);
  assert.deepEqual(
    grafanaOidcMissingDiscoveryFields(state).sort(),
    ['Administrator password', 'Realm'].sort()
  );
});

test('legacy RHBK aliases populate hostname and realm', () => {
  const state = grafanaOidcRun({
    rhbk: {
      hostname: '',
      rhbk_hostname: 'keycloak.apps.example.test',
      realm: '',
      rhbk_realm: 'rhdev',
      admin_user: 'admin',
      admin_password: ADMIN
    }
  });
  const settings = resolveGrafanaOidcSettings(state);
  assert.equal(settings.hostname, 'keycloak.apps.example.test');
  assert.equal(settings.realm, 'rhdev');
  assert.equal(settings.issuer, 'https://keycloak.apps.example.test/realms/rhdev');
});

test('partial saved RHBK hostname does not invent a realm or lock discovery fields', () => {
  const state = grafanaOidcRun({ rhbk: { realm: '' } });
  const settings = resolveGrafanaOidcSettings(state);
  assert.equal(settings.hostname, 'keycloak.apps.example.test');
  assert.equal(settings.realm, '');
  assert.equal(settings.inherited, true);
});

test('configured Grafana OIDC inherits RHBK credentials only for the matching host', () => {
  const state = grafanaOidcRun();
  const creds = grafanaOidcDiscoveryCredentials(state);
  assert.equal(creds.source, 'rhbk');
  assert.equal(creds.sendInherited, true);
  assert.equal(creds.password, ADMIN);
});

test('Grafana OIDC TLS follows the Grafana checkbox after the global default', () => {
  const inherited = grafanaOidcRun({
    state: {
      tls_preferences: { default_skip_verify: true },
      openshift: { apps_domain: 'apps.example.test', skip_tls_verify: true }
    }
  });
  assert.equal(grafanaOidcSkipTls(inherited), true);
  inherited.component_config.grafana.oidc.skip_tls_verify = false;
  inherited.component_config.grafana.oidc.verify_ssl = true;
  assert.equal(grafanaOidcSkipTls(inherited), false);
});

test('Grafana callback redirect check reports a missing URI without claiming Keycloak was changed', () => {
  const state = grafanaOidcRun();
  const miss = grafanaOidcRedirectCheck(['https://other.example.test/*'], state);
  assert.equal(miss.status, 'warn');
  assert.match(miss.detail, /does not change the client/);
  const hit = grafanaOidcRedirectCheck(['https://grafana.apps.example.test/*'], state);
  assert.equal(hit.status, 'pass');
});

test('discovery fingerprint changes when connection settings change and identity hides secrets', () => {
  const state = grafanaOidcRun({ oidc: { client_secret: SECRET } });
  const before = grafanaOidcConnectionFingerprint(state);
  state.component_config.rhbk.realm = 'other';
  assert.notEqual(grafanaOidcConnectionFingerprint(state), before);
  const identity = grafanaOidcIdentityFields(grafanaOidcRun({ oidc: { client_secret: SECRET } }));
  const blob = JSON.stringify(identity);
  assert.equal(blob.includes(SECRET), false);
  assert.equal(blob.includes(ADMIN), false);
  assert.equal(identity.grafana_oidc_client_secret_set, true);
  assert.equal(identity.grafana_oidc_admin_password_set, true);
  assert.equal(identity.grafana_oidc_attach_groups_scope, false);
  const fingerprint = JSON.stringify(bootstrapExecutionFingerprint(grafanaOidcRun({ oidc: { client_secret: SECRET } })));
  assert.equal(fingerprint.includes(SECRET), false);
  assert.equal(fingerprint.includes(ADMIN), false);
});

test('Discover Clients reads the shared discovery client list, not a nested Grafana shape', () => {
  const listed = grafanaOidcListedClients({
    clients: [{ clientId: 'grafana-client', redirectUris: ['https://grafana.apps.example.test/login/generic_oauth'] }],
    extended: { signedIn: true, clientsState: 'discovered' }
  });
  assert.equal(listed.length, 1);
  assert.equal(listed[0].clientId, 'grafana-client');
  assert.deepEqual(grafanaOidcListedClients({ extended: { clients: [{ clientId: 'wrong-place' }] } }), []);
});

test('Grafana OIDC attach groups scope stays off unless explicitly authorized', () => {
  const state = grafanaOidcRun();
  assert.equal(grafanaOidcAttachGroupsScope(state), false);
  assert.equal(grafanaOidcRoleMappingRequiresGroups(state), true);
  const missing = grafanaOidcGroupsScopeReport({
    fields: [{ id: 'groups_scope', state: 'not_discovered', value: '', detail: 'Discovery does not attach it.' }]
  }, state);
  assert.equal(missing.assigned, false);
  assert.equal(missing.requires, true);
  state.component_config.grafana.oidc.attach_groups_scope = true;
  assert.equal(grafanaOidcAttachGroupsScope(state), true);
  assert.equal(grafanaOidcIdentityFields(state).grafana_oidc_attach_groups_scope, true);
});

test('manual Grafana OIDC does not require attach authorization or Keycloak admin password', () => {
  const state = grafanaOidcRun({
    rhbk: {},
    oidc: {
      enabled: true,
      client_id: 'grafana-client',
      client_secret: SECRET,
      issuer: 'https://sso.corp.example.test/realms/corp',
      issuer_manual: true,
      keycloak_hostname: '',
      admin_password: ''
    }
  });
  delete state.component_config.rhbk;
  assert.equal(grafanaOidcAttachGroupsScope(state), false);
  assert.equal(validateGrafanaOidcConnection(state).length, 0);
  assert.equal(grafanaOidcIdentityFields(state).grafana_oidc_attach_groups_scope, false);
});

test('OIDC-only Grafana maps the Day-2 playbook in AAP and Without AAP', () => {
  for (const aapEnabled of [true, false]) {
    const state = grafanaOidcRun({ aapEnabled });
    state.component_options.grafana = ['oidc'];
    assert.equal(
      playbookAllowedForSelection('playbooks/grafana/ado-deploy-oidc-bootstrap.yml', state),
      true
    );
    assert.equal(
      playbookAllowedForSelection('playbooks/grafana/ado-deploy-install-bootstrap.yml', state),
      false
    );
    assert.equal(
      playbookAllowedForSelection('playbooks/rhbk/ado-deploy-and-configure-bootstrap.yml', state),
      false
    );
  }
});

test('run plan keeps saved RHBK for Grafana OIDC and does not add RHBK to the run', () => {
  const data = grafanaOidcRun();
  data.aap = {
    enabled: true,
    hostname: 'https://aap.example',
    organization: 'DEV',
    admin_password: 'aap-admin',
    vault_password: 'vault',
    galaxy_setup_enabled: false
  };
  data.git = { auto_push: false, vars_only: false, branch: 'main' };
    const plan = resolveRunPlan({ data, scope: { mode: 'wizard' }, selection: 'strict' });
  assert.equal(plan.effectiveData.component_config.rhbk.realm, 'rhdev');
  assert.equal((plan.effectiveData.component_apps?.openshift || []).includes('rhbk'), false);
  assert.equal(plan.effectiveData.component_options?.rhbk, undefined);
  assert.equal(
    plan.effectiveData.component_config.grafana.oidc.issuer,
    'https://keycloak.apps.example.test/realms/rhdev'
  );
});
