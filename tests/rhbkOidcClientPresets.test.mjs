import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  applyRhbkOidcClientPreset,
  autoAddRhbkClientPresets,
  rhbkClientOrigin,
  rhbkOidcPresetShouldAutoAdd
} from '../src/rhbkClients.mjs';
import {
  aapOidcPlatformSelected,
  buildRhbkOidcClientPresets,
  rhbkOidcPresetAlreadyAdded,
  rhbkOidcPresetMenuLabel
} from '../src/rhbkOidcClientPresets.mjs';

const clone = value => JSON.parse(JSON.stringify(value));
const keys = presets => presets.map(preset => preset.key);
const byKey = (presets, key) => presets.find(preset => preset.key === key);

function baseState(overrides = {}) {
  return {
    environment: 'dev',
    components: ['openshift'],
    component_apps: { openshift: ['rhbk'] },
    component_options: { rhbk: ['client'], openshift: [] },
    openshift: { apps_domain: 'apps.example.test' },
    aap: {
      enabled: true,
      hostname: 'https://aap.example.test',
      auth: { keycloak_oidc: { enabled: false, key: '' } }
    },
    component_config: { rhbk: { clients: [] } },
    ...overrides
  };
}

test('OpenShift and AAP appear when those platforms are selected', () => {
  const presets = buildRhbkOidcClientPresets(baseState());
  assert.deepEqual(keys(presets), ['openshift', 'aap']);
  assert.equal(byKey(presets, 'openshift').label, 'OpenShift — DEV');
  assert.equal(byKey(presets, 'aap').label, 'Ansible Automation Platform — DEV');
  assert.equal(byKey(presets, 'openshift').client.id, 'OpenshiftDev');
  assert.equal(
    byKey(presets, 'openshift').client.redirect_uris,
    'https://oauth-openshift.apps.example.test/oauth2callback/Keycloak'
  );
  assert.equal(byKey(presets, 'openshift').client.web_origins, 'https://oauth-openshift.apps.example.test');
  assert.equal(byKey(presets, 'aap').client.id, 'aap-gateway');
  assert.equal(byKey(presets, 'aap').client.redirect_uris, 'https://aap.example.test/*');
  assert.equal(byKey(presets, 'aap').client.web_origins, 'https://aap.example.test');
});

test('OpenShift is listed from platform selection without oauth_rhbk', () => {
  const presets = buildRhbkOidcClientPresets(baseState({
    component_options: { rhbk: ['client'], openshift: [] }
  }));
  assert.ok(byKey(presets, 'openshift'));
  assert.equal(byKey(presets, 'openshift').autoAdd, false);
});

test('OpenShift auto-add stays gated on the OpenShift OIDC option', () => {
  const withOauth = buildRhbkOidcClientPresets(baseState({
    component_options: { rhbk: ['client'], openshift: ['oauth_rhbk'] }
  }));
  assert.equal(byKey(withOauth, 'openshift').autoAdd, true);
  assert.equal(rhbkOidcPresetShouldAutoAdd(byKey(withOauth, 'openshift'), baseState()), true);
  const withoutOauth = buildRhbkOidcClientPresets(baseState());
  assert.equal(rhbkOidcPresetShouldAutoAdd(byKey(withoutOauth, 'openshift'), baseState()), false);
});

test('AAP stays dropdown-only until AAP Keycloak OIDC is enabled', () => {
  const disabled = buildRhbkOidcClientPresets(baseState());
  assert.equal(byKey(disabled, 'aap').autoAdd, false);
  assert.equal(rhbkOidcPresetShouldAutoAdd(byKey(disabled, 'aap'), baseState()), false);

  const enabledState = baseState({
    aap: {
      enabled: true,
      hostname: 'aap.example.test',
      auth: { keycloak_oidc: { enabled: true, key: 'corp-aap' } }
    }
  });
  const enabled = buildRhbkOidcClientPresets(enabledState);
  assert.equal(byKey(enabled, 'aap').autoAdd, true);
  assert.equal(byKey(enabled, 'aap').client.id, 'corp-aap');
});

test('Without AAP still offers OpenShift and selected apps, and hides AAP', () => {
  const presets = buildRhbkOidcClientPresets(baseState({
    aap: { enabled: false, hostname: 'aap.example.test' },
    component_apps: { openshift: ['rhbk', 'grafana'] }
  }));
  assert.deepEqual(keys(presets), ['openshift', 'grafana']);
  assert.equal(aapOidcPlatformSelected({ aap: { enabled: false } }), false);
});

test('Without AAP still offers AAP when Install AAP is selected', () => {
  const presets = buildRhbkOidcClientPresets(baseState({
    aap: { enabled: false, hostname: 'aap.example.test' },
    pre_installs: { install_aap: true }
  }));
  assert.ok(byKey(presets, 'aap'));
});

test('selected Grafana, Quay, and Developer Hub appear with environment labels', () => {
  const presets = buildRhbkOidcClientPresets(baseState({
    component_apps: { openshift: ['rhbk', 'grafana', 'quay', 'dev_hub'] }
  }));
  assert.deepEqual(keys(presets), ['openshift', 'aap', 'grafana', 'quay', 'dev_hub']);
  assert.equal(byKey(presets, 'grafana').label, 'Grafana — DEV');
  assert.equal(byKey(presets, 'quay').label, 'Quay — DEV');
  assert.equal(byKey(presets, 'dev_hub').label, 'Developer Hub — DEV');
  assert.equal(byKey(presets, 'grafana').client.id, 'grafana-client');
  assert.match(byKey(presets, 'quay').client.redirect_uris, /oauth2\/keycloak\/callback/);
  assert.equal(byKey(presets, 'dev_hub').client.id, 'rhdh');
});

test('leftover hostnames do not offer unselected component clients', () => {
  const presets = buildRhbkOidcClientPresets(baseState({
    component_config: {
      rhbk: { clients: [] },
      grafana: { hostname: 'grafana.leftover.test' }
    }
  }));
  assert.equal(byKey(presets, 'grafana'), undefined);
});

test('GitLab is not offered even when selected', () => {
  const presets = buildRhbkOidcClientPresets(baseState({
    component_apps: { openshift: ['rhbk', 'gitlab'] },
    component_config: {
      rhbk: { clients: [] },
      gitlab: { hostname: 'gitlab.example.test' }
    }
  }));
  assert.equal(byKey(presets, 'gitlab'), undefined);
  assert.equal(presets.some(preset => /gitlab/i.test(preset.key) || /gitlab/i.test(preset.label)), false);
});

test('AAP hostname can fall back to the existing aap-aap apps-domain route', () => {
  const presets = buildRhbkOidcClientPresets(baseState({
    aap: { enabled: true, hostname: '', auth: { keycloak_oidc: { enabled: false, key: '' } } }
  }));
  assert.equal(byKey(presets, 'aap').hint, 'aap-aap.apps.example.test');
  assert.equal(byKey(presets, 'aap').client.redirect_uris, 'https://aap-aap.apps.example.test/*');
});

test('platform presets do not auto-create clients or enable OIDC integrations', () => {
  const state = baseState();
  const presets = buildRhbkOidcClientPresets(state);
  const { copy } = autoAddRhbkClientPresets(clone(state), presets);
  assert.deepEqual(copy.component_config.rhbk.clients, []);
  assert.equal(copy.component_options.openshift.includes('oauth_rhbk'), false);
  assert.equal(copy.aap.auth.keycloak_oidc.enabled, false);
  assert.equal(copy.aap.auth.keycloak_oidc.key, '');
});

test('selecting the AAP preset populates the client without enabling AAP OIDC', () => {
  const state = baseState();
  const preset = byKey(buildRhbkOidcClientPresets(state), 'aap');
  const copy = applyRhbkOidcClientPreset(clone(state), preset.client, { origin: 'manual' });
  assert.equal(copy.component_config.rhbk.clients[0].id, 'aap-gateway');
  assert.equal(copy.component_config.rhbk.clients[0].redirect_uris, 'https://aap.example.test/*');
  assert.equal(copy.aap.auth.keycloak_oidc.key, 'aap-gateway');
  assert.equal(copy.aap.auth.keycloak_oidc.enabled, false);
  assert.equal(rhbkClientOrigin(copy.component_config.rhbk.clients[0]), 'manual');
});

test('duplicate client IDs are detected and are not added twice', () => {
  const state = baseState();
  const preset = byKey(buildRhbkOidcClientPresets(state), 'openshift');
  const once = applyRhbkOidcClientPreset(clone(state), preset.client, { origin: 'manual' });
  assert.equal(rhbkOidcPresetAlreadyAdded(preset, once.component_config.rhbk.clients), true);
  const twice = applyRhbkOidcClientPreset(clone(once), preset.client, { origin: 'manual' });
  assert.equal(twice.component_config.rhbk.clients.length, 1);
});

test('manual clients are preserved when platform selection changes', () => {
  let state = baseState({
    component_config: {
      rhbk: {
        clients: [{
          id: 'corp-custom',
          name: 'Corp Custom',
          redirect_uris: 'https://custom.example.test/cb',
          web_origins: 'https://custom.example.test',
          origin: 'manual'
        }]
      }
    }
  });
  state.components = [];
  state.aap.enabled = false;
  const presets = buildRhbkOidcClientPresets(state);
  assert.deepEqual(keys(presets), []);
  const { copy } = autoAddRhbkClientPresets(clone(state), presets, { prune: true });
  assert.equal(copy.component_config.rhbk.clients.length, 1);
  assert.equal(copy.component_config.rhbk.clients[0].id, 'corp-custom');
  assert.equal(rhbkClientOrigin(copy.component_config.rhbk.clients[0]), 'manual');
});

test('menu label includes the environment when one is set', () => {
  assert.equal(rhbkOidcPresetMenuLabel('OpenShift', 'dev'), 'OpenShift — DEV');
  assert.equal(rhbkOidcPresetMenuLabel('OpenShift', ''), 'OpenShift');
});

test('Add Client dropdown always offers Custom Client and uses the extracted presets', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /Custom Client/);
  assert.equal(app.includes('Blank client'), false);
  assert.match(app, /Selected platforms/);
  assert.match(app, /from '\.\/rhbkOidcClientPresets\.mjs'/);
  assert.equal(app.includes('function buildRhbkOidcClientPresets'), false);
});
