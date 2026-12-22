import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  applyConfigureExecutionSelection,
  hasSavedConfigureAap,
  hasSavedConfigureOpenShift,
  isConfigureAapSelectedForExecution,
  isConfigureOpenShiftSelectedForExecution,
  setConfigureExecutionSelected
} from '../src/configureExecutionSelection.mjs';
import { configureSelectionCounts } from '../src/configureSelectionCounts.mjs';
import { resolveRunPlan } from '../src/runPlan.mjs';
import { unrelatedSelectedComponents } from '../src/runScopeSession.mjs';
import { bootstrapExecutionFingerprint } from '../src/bootstrapConfigIdentity.mjs';

const clone = (value) => JSON.parse(JSON.stringify(value));
const ids = (ops) => (ops || []).map((op) => op.id).sort();

function saved() {
  return {
    environment: 'dev',
    components: ['openshift', 'provision'],
    component_apps: {
      openshift: ['rhbk'],
      provision: ['openshift_virt'],
      rhel: [],
      patching: [],
      satellite: [],
      aws: []
    },
    component_options: {
      openshift: ['oauth_rhbk'],
      provision: [],
      rhel: [],
      patching: [],
      satellite: [],
      aws: []
    },
    component_config: {
      rhbk: {
        hostname: 'keycloak.apps.example.test',
        realm: 'rhdev',
        admin_user: 'admin',
        admin_password: 'secret'
      },
      openshift_virt: { vm_name: 'web-01' }
    },
    openshift: {
      api_host: 'https://api.example.test:6443',
      token: 'sha256~token',
      oauth_rhbk: {
        idp_name: 'Keycloak',
        client_id: 'OpenshiftDev',
        realm: 'rhdev'
      }
    },
    aap: {
      enabled: true,
      hostname: 'https://aap.example.test',
      organization: 'DEV',
      galaxy_setup_enabled: true,
      auth: {
        keycloak_oidc: {
          enabled: true,
          authorization_url: 'https://keycloak.apps.example.test/realms/rhdev/protocol/openid-connect/auth'
        }
      }
    }
  };
}

test('missing execution_selection keeps Configure OpenShift and Configure AAP selected', () => {
  const data = saved();
  assert.equal(isConfigureOpenShiftSelectedForExecution(data), true);
  assert.equal(isConfigureAapSelectedForExecution(data), true);
  assert.equal(configureSelectionCounts(data).openshift, 1);
  assert.equal(configureSelectionCounts(data).aap, 2);
});

test('unselecting Configure OpenShift keeps saved OAuth settings and Step 4 options', () => {
  const data = saved();
  const before = clone(data);
  const next = setConfigureExecutionSelected(data, 'configure-openshift', false);
  assert.deepEqual(data, before, 'the input is not mutated');
  assert.equal(next.execution_selection.configure_openshift, false);
  assert.deepEqual(next.component_options.openshift, ['oauth_rhbk']);
  assert.equal(next.openshift.oauth_rhbk.client_id, 'OpenshiftDev');
  assert.equal(next.openshift.oauth_rhbk.realm, 'rhdev');
  assert.equal(next.component_config.rhbk.realm, 'rhdev');
  assert.equal(hasSavedConfigureOpenShift(next), true);
  assert.equal(configureSelectionCounts(next).openshift, 0);
  assert.deepEqual(configureSelectionCounts(next).openshiftIds, ['oauth_rhbk']);
});

test('unselecting Configure AAP keeps saved Galaxy and Keycloak settings', () => {
  const next = setConfigureExecutionSelected(saved(), 'configure-aap', false);
  assert.equal(next.aap.galaxy_setup_enabled, true);
  assert.equal(next.aap.auth.keycloak_oidc.enabled, true);
  assert.equal(
    next.aap.auth.keycloak_oidc.authorization_url,
    'https://keycloak.apps.example.test/realms/rhdev/protocol/openid-connect/auth'
  );
  assert.equal(hasSavedConfigureAap(next), true);
  assert.equal(configureSelectionCounts(next).aap, 0);
});

test('wizard run leaves unselected Configure OpenShift and Configure AAP out and keeps other components', () => {
  const data = setConfigureExecutionSelected(
    setConfigureExecutionSelected(saved(), 'configure-openshift', false),
    'configure-aap',
    false
  );
  const before = clone(data);
  const plan = resolveRunPlan({ data, scope: { mode: 'wizard' }, selection: 'strict' });
  assert.deepEqual(data, before, 'saved configuration is not mutated');
  assert.equal(ids(plan.included).includes('option:openshift/oauth_rhbk'), false);
  assert.equal(ids(plan.included).includes('aap.galaxy_setup'), false);
  assert.equal(ids(plan.included).includes('aap.gateway_auth'), false);
  assert.equal(ids(plan.included).includes('component:openshift_virt'), true);
  assert.equal(ids(plan.included).includes('component:rhbk'), true);
  const oauth = plan.excluded.find((op) => op.id === 'option:openshift/oauth_rhbk');
  assert.equal(oauth.code, 'execution-unselected');
  assert.match(oauth.reason, /saved configuration is kept/i);
  assert.equal(plan.effectiveData.component_options.openshift.includes('oauth_rhbk'), false);
  assert.equal(plan.effectiveData.aap.galaxy_setup_enabled, false);
  assert.equal(plan.effectiveData.aap.auth.keycloak_oidc.enabled, false);
  assert.equal(plan.effectiveData.openshift.oauth_rhbk.client_id, 'OpenshiftDev');
});

test('Configure OpenShift only does not run saved OAuth until that workspace is selected', () => {
  const data = setConfigureExecutionSelected(saved(), 'configure-openshift', false);
  const plan = resolveRunPlan({
    data,
    scope: { mode: 'quick-only', entry: 'configure-openshift' },
    selection: 'strict'
  });
  assert.equal(ids(plan.included).includes('option:openshift/oauth_rhbk'), false);
  assert.equal(plan.effectiveData.component_options.openshift.includes('oauth_rhbk'), false);
  assert.equal(plan.effectiveData.openshift.oauth_rhbk.client_id, 'OpenshiftDev');
  assert.equal(data.component_config.rhbk.realm, 'rhdev');
  assert.equal(data.component_config.rhbk.hostname, 'keycloak.apps.example.test');
  assert.deepEqual(data.component_options.openshift, ['oauth_rhbk']);
});

test('Configure AAP only does not run saved Galaxy until that workspace is selected', () => {
  const data = setConfigureExecutionSelected(saved(), 'configure-aap', false);
  const plan = resolveRunPlan({
    data,
    scope: { mode: 'quick-only', entry: 'configure-aap' },
    selection: 'strict'
  });
  assert.equal(ids(plan.included).includes('aap.galaxy_setup'), false);
  assert.equal(plan.effectiveData.aap.galaxy_setup_enabled, false);
  assert.equal(data.aap.galaxy_setup_enabled, true);
  assert.equal(
    data.aap.auth.keycloak_oidc.authorization_url,
    'https://keycloak.apps.example.test/realms/rhdev/protocol/openid-connect/auth'
  );
});

test('selecting Configure OpenShift again runs the saved OAuth settings', () => {
  const unselected = setConfigureExecutionSelected(saved(), 'configure-openshift', false);
  const selected = setConfigureExecutionSelected(unselected, 'configure-openshift', true);
  const plan = resolveRunPlan({
    data: selected,
    scope: { mode: 'quick-only', entry: 'configure-openshift' },
    selection: 'strict'
  });
  assert.equal(ids(plan.included).includes('option:openshift/oauth_rhbk'), true);
  assert.equal(plan.effectiveData.openshift.oauth_rhbk.client_id, 'OpenshiftDev');
  assert.equal(plan.effectiveData.component_config.rhbk.hostname, 'keycloak.apps.example.test');
});

test('Without AAP still leaves unselected Configure OpenShift out of the run', () => {
  const data = setConfigureExecutionSelected(saved(), 'configure-openshift', false);
  data.aap.enabled = false;
  const plan = resolveRunPlan({ data, scope: { mode: 'wizard' }, selection: 'strict' });
  assert.equal(ids(plan.included).includes('option:openshift/oauth_rhbk'), false);
  assert.equal(plan.effectiveData.component_options.openshift.includes('oauth_rhbk'), false);
  assert.equal(data.openshift.oauth_rhbk.client_id, 'OpenshiftDev');
});

test('unselecting Configure OpenShift removes OAuth from the Configure AAP scope question', () => {
  const data = saved();
  const before = unrelatedSelectedComponents(data, 'configure-aap').map((item) => item.id);
  assert.equal(before.includes('option:openshift/oauth_rhbk'), true);
  const next = setConfigureExecutionSelected(data, 'configure-openshift', false);
  const after = unrelatedSelectedComponents(next, 'configure-aap').map((item) => item.id);
  assert.equal(after.includes('option:openshift/oauth_rhbk'), false);
  assert.equal(after.includes('component:rhbk'), true);
});

test('execution selection changes the structural fingerprint and does not change saved OAuth fields', () => {
  const data = saved();
  const selected = bootstrapExecutionFingerprint(data);
  const unselected = bootstrapExecutionFingerprint(
    setConfigureExecutionSelected(data, 'configure-openshift', false)
  );
  assert.equal(selected.configure_openshift_selected, true);
  assert.equal(unselected.configure_openshift_selected, false);
  assert.equal(unselected.oauth_realm, selected.oauth_realm);
});

test('App.jsx exposes the same unselect control for Configure OpenShift and Configure AAP', () => {
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /Configuration actions selected for execution/);
  assert.match(app, /data-testid="configure-execution-selection"/);
  assert.match(app, /execution-select-\$\{row.id\}/);
  assert.match(app, /Unselecting an action keeps its saved configuration/);
  assert.match(app, /renderConfigureExecutionSelection\(\['configure-openshift'\]\)/);
  assert.match(app, /renderConfigureExecutionSelection\(\['configure-aap'\]\)/);
});

test('parking a run copy does not rewrite the saved object', () => {
  const data = setConfigureExecutionSelected(saved(), 'configure-aap', false);
  const live = clone(data);
  applyConfigureExecutionSelection(live, { mode: 'wizard' });
  assert.equal(data.aap.galaxy_setup_enabled, true);
  assert.equal(live.aap.galaxy_setup_enabled, false);
});

test('a second resolve of the parked run copy keeps the same included operations', () => {
  const data = setConfigureExecutionSelected(
    setConfigureExecutionSelected(saved(), 'configure-openshift', false),
    'configure-aap',
    false
  );
  const first = resolveRunPlan({ data, scope: { mode: 'wizard' }, selection: 'strict' });
  const second = resolveRunPlan({ data: first.effectiveData, scope: { mode: 'wizard' }, selection: 'strict' });
  assert.equal(ids(first.included).includes('option:openshift/oauth_rhbk'), false);
  assert.deepEqual(ids(second.included), ids(first.included));
});

test('unselecting Configure OpenShift also leaves saved HTPasswd cluster prep out of the run', () => {
  const data = saved();
  data.component_options.openshift = ['admin_htpasswd', 'oauth_rhbk'];
  data.openshift.install_htpasswd_during_bootstrap = true;
  data.openshift.htpasswd = { username: 'devadmin', password: 'secret' };
  const next = setConfigureExecutionSelected(data, 'configure-openshift', false);
  const plan = resolveRunPlan({ data: next, scope: { mode: 'wizard' }, selection: 'strict' });
  assert.equal(ids(plan.included).includes('option:openshift/admin_htpasswd'), false);
  assert.equal(ids(plan.included).includes('cluster:openshift/admin_htpasswd'), false);
  assert.equal(plan.effectiveData.openshift.install_htpasswd_during_bootstrap, false);
  assert.deepEqual(next.component_options.openshift, ['admin_htpasswd', 'oauth_rhbk']);
});
