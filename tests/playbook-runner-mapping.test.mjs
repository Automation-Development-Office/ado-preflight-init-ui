import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CERT_MANAGER_DEPLOY_PLAYBOOK,
  DEFAULT_INGRESS_PLAYBOOK,
  describePlaybookRunOutcome,
  filterPlanStepsForSelection,
  playbookAllowedForSelection,
  recommendedStepsForSelection,
  resolveCertManagerPlaybookIntent,
  validatePlaybookSelectionMatch
} from '../src/playbookRunnerMapping.mjs';

const PLAN = {
  planId: 'test',
  environment: 'dev',
  steps: [
    {
      id: CERT_MANAGER_DEPLOY_PLAYBOOK,
      playbook: CERT_MANAGER_DEPLOY_PLAYBOOK,
      title: 'ADO | Deploy cert-manager',
      component: 'cert_manager',
      available: true,
      recommended: true
    },
    {
      id: DEFAULT_INGRESS_PLAYBOOK,
      playbook: DEFAULT_INGRESS_PLAYBOOK,
      title: 'ADO | Update Default Ingress Certificate',
      component: 'cert_manager',
      available: true,
      recommended: true
    },
    {
      id: 'playbooks/grafana/ado-deploy-and-configure-bootstrap.yml',
      playbook: 'playbooks/grafana/ado-deploy-and-configure-bootstrap.yml',
      title: 'ADO | Deploy Grafana',
      component: 'grafana',
      available: true,
      recommended: true
    }
  ]
};

test('ingress-only intent does not want Certificate Manager deploy', () => {
  const intent = resolveCertManagerPlaybookIntent({
    component_apps: { openshift: [] },
    component_options: { openshift: ['update_default_ingress'] },
    component_config: { cert_manager: { update_default_ingress: true } }
  });
  assert.equal(intent.wantIngress, true);
  assert.equal(intent.wantDeploy, false);
  assert.equal(
    playbookAllowedForSelection(CERT_MANAGER_DEPLOY_PLAYBOOK, {
      component_options: { openshift: ['update_default_ingress'] },
      component_config: { cert_manager: { update_default_ingress: true } }
    }),
    false
  );
  assert.equal(
    playbookAllowedForSelection(DEFAULT_INGRESS_PLAYBOOK, {
      component_options: { openshift: ['update_default_ingress'] },
      component_config: { cert_manager: { update_default_ingress: true } }
    }),
    true
  );
});

test('Certificate Manager alone allows deploy, not ingress', () => {
  const data = {
    component_apps: { openshift: ['cert_manager'] },
    component_options: { openshift: [] },
    component_config: { cert_manager: { update_default_ingress: false, mode: 'cert' } }
  };
  const intent = resolveCertManagerPlaybookIntent(data);
  assert.equal(intent.wantDeploy, true);
  assert.equal(intent.wantIngress, false);
  assert.equal(playbookAllowedForSelection(CERT_MANAGER_DEPLOY_PLAYBOOK, data), true);
  assert.equal(playbookAllowedForSelection(DEFAULT_INGRESS_PLAYBOOK, data), false);
});

test('both Certificate Manager and Default Ingress allow both playbooks', () => {
  const data = {
    component_apps: { openshift: ['cert_manager'] },
    component_options: { openshift: ['update_default_ingress'] },
    component_config: { cert_manager: { update_default_ingress: true } }
  };
  assert.equal(playbookAllowedForSelection(CERT_MANAGER_DEPLOY_PLAYBOOK, data), true);
  assert.equal(playbookAllowedForSelection(DEFAULT_INGRESS_PLAYBOOK, data), true);
});

test('filterPlanStepsForSelection: ingress-only recommends only ingress playbook', () => {
  const data = {
    component_apps: { openshift: [] },
    component_options: { openshift: ['update_default_ingress'] },
    component_config: { cert_manager: { update_default_ingress: true } }
  };
  const filtered = filterPlanStepsForSelection(PLAN, data);
  const deploy = filtered.steps.find((s) => s.playbook === CERT_MANAGER_DEPLOY_PLAYBOOK);
  const ingress = filtered.steps.find((s) => s.playbook === DEFAULT_INGRESS_PLAYBOOK);
  const grafana = filtered.steps.find((s) => s.component === 'grafana');
  assert.equal(deploy.available, false);
  assert.equal(deploy.selectionMatch, false);
  assert.equal(ingress.available, true);
  assert.equal(ingress.selectionMatch, true);
  assert.equal(grafana.available, false);
  assert.deepEqual(recommendedStepsForSelection(PLAN, data), [DEFAULT_INGRESS_PLAYBOOK]);
});

test('validate rejects deploy playbook when only Default Ingress Certificate selected', () => {
  const data = {
    component_apps: { openshift: [] },
    component_options: { openshift: ['update_default_ingress'] },
    component_config: { cert_manager: { update_default_ingress: true } }
  };
  const bad = validatePlaybookSelectionMatch({
    data,
    plan: PLAN,
    selectedStepIds: [CERT_MANAGER_DEPLOY_PLAYBOOK]
  });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /do not match|Certificate Manager deploy|Default Ingress/i);

  const good = validatePlaybookSelectionMatch({
    data,
    plan: PLAN,
    selectedStepIds: [DEFAULT_INGRESS_PLAYBOOK]
  });
  assert.equal(good.ok, true);
});

test('multi-select Grafana + ingress keeps both matching playbooks', () => {
  const data = {
    component_apps: { openshift: ['grafana'] },
    component_options: { openshift: ['update_default_ingress'] },
    component_config: { cert_manager: { update_default_ingress: true } }
  };
  const ids = recommendedStepsForSelection(PLAN, data);
  assert.ok(ids.includes(DEFAULT_INGRESS_PLAYBOOK));
  assert.ok(ids.includes('playbooks/grafana/ado-deploy-and-configure-bootstrap.yml'));
  assert.ok(!ids.includes(CERT_MANAGER_DEPLOY_PLAYBOOK));
});

test('exit 0 of wrong playbook is not presented as ingress success', () => {
  const data = {
    component_apps: { openshift: [] },
    component_options: { openshift: ['update_default_ingress'] },
    component_config: { cert_manager: { update_default_ingress: true } }
  };
  const wrong = describePlaybookRunOutcome({
    data,
    selectedStepIds: [CERT_MANAGER_DEPLOY_PLAYBOOK],
    exitCode: 0
  });
  assert.equal(wrong.componentDeployed, false);
  assert.match(wrong.message, /Do not treat this as a successful ingress/i);

  const right = describePlaybookRunOutcome({
    data,
    selectedStepIds: [DEFAULT_INGRESS_PLAYBOOK],
    exitCode: 0
  });
  assert.equal(right.componentDeployed, true);
  assert.match(right.message, /Default Ingress Certificate/);
});

const RHBK_OAUTH_PLAN = {
  planId: 'rhbk-oauth',
  steps: [
    {
      id: 'playbooks/rhbk/ado-deploy-and-configure-bootstrap.yml',
      playbook: 'playbooks/rhbk/ado-deploy-and-configure-bootstrap.yml',
      title: 'ADO | Deploy RHBK',
      component: 'rhbk',
      available: true,
      recommended: true
    },
    {
      id: 'playbooks/rhbk/ado-manage-realm-bootstrap.yml',
      playbook: 'playbooks/rhbk/ado-manage-realm-bootstrap.yml',
      title: 'ADO | Deploy RHBK Realm',
      component: 'rhbk_realm',
      available: true,
      recommended: true
    },
    {
      id: 'playbooks/rhbk/ado-enable-realm-bootstrap.yml',
      playbook: 'playbooks/rhbk/ado-enable-realm-bootstrap.yml',
      title: 'ADO | Enable RHBK Realm',
      component: 'rhbk_realm',
      available: true,
      recommended: true
    },
    {
      id: 'playbooks/rhbk/ado-manage-client-scope-bootstrap.yml',
      playbook: 'playbooks/rhbk/ado-manage-client-scope-bootstrap.yml',
      title: 'ADO | RHBK Client Scopes',
      component: 'rhbk_client_scopes',
      available: true,
      recommended: true
    },
    {
      id: 'playbooks/rhbk/ado-manage-client-bootstrap.yml',
      playbook: 'playbooks/rhbk/ado-manage-client-bootstrap.yml',
      title: 'ADO | Deploy RHBK Client',
      component: 'rhbk_client',
      available: true,
      recommended: true
    },
    {
      id: 'playbooks/openshift/ado-configure-oauth-with-rhbk-bootstrap.yml',
      playbook: 'playbooks/openshift/ado-configure-oauth-with-rhbk-bootstrap.yml',
      title: 'ADO | Configure OAuth/RHBK in OpenShift',
      component: 'openshift_oauth_rhbk',
      available: true,
      recommended: true
    }
  ]
};

function rhbkOauthSelection(overrides = {}) {
  return {
    components: ['openshift'],
    component_apps: { openshift: ['rhbk'] },
    component_options: {
      openshift: ['oauth_rhbk'],
      rhbk: ['install', 'client_scopes', 'realm', 'client']
    },
    aap: { enabled: false },
    ...overrides
  };
}

test('RHBK install only allows Deploy RHBK, not OAuth or client playbooks', () => {
  const data = rhbkOauthSelection({
    component_options: { openshift: [], rhbk: ['install'] }
  });
  const filtered = filterPlanStepsForSelection(RHBK_OAUTH_PLAN, data);
  const byComponent = Object.fromEntries(filtered.steps.map((s) => [s.component + s.playbook, s]));
  assert.equal(
    filtered.steps.find((s) => s.component === 'rhbk').selectionMatch,
    true
  );
  assert.equal(
    filtered.steps.find((s) => s.component === 'openshift_oauth_rhbk').selectionMatch,
    false
  );
  assert.equal(
    filtered.steps.find((s) => s.component === 'rhbk_client').selectionMatch,
    false
  );
  assert.ok(byComponent);
});

test('OpenShift OAuth only allows the OAuth playbook', () => {
  const data = {
    components: ['openshift'],
    component_apps: { openshift: [] },
    component_options: { openshift: ['oauth_rhbk'], rhbk: [] },
    aap: { enabled: false }
  };
  const filtered = filterPlanStepsForSelection(RHBK_OAUTH_PLAN, data);
  assert.equal(
    filtered.steps.find((s) => s.component === 'openshift_oauth_rhbk').available,
    true
  );
  assert.equal(
    filtered.steps.find((s) => s.component === 'rhbk').available,
    false
  );
  assert.deepEqual(
    recommendedStepsForSelection(RHBK_OAUTH_PLAN, data),
    ['playbooks/openshift/ado-configure-oauth-with-rhbk-bootstrap.yml']
  );
});

test('RHBK + OAuth + realm/client/scopes exposes all selected playbooks', () => {
  const data = rhbkOauthSelection();
  const filtered = filterPlanStepsForSelection(RHBK_OAUTH_PLAN, data);
  const oauth = filtered.steps.find((s) => s.component === 'openshift_oauth_rhbk');
  const client = filtered.steps.find((s) => s.component === 'rhbk_client');
  const scopes = filtered.steps.find((s) => s.component === 'rhbk_client_scopes');
  const realm = filtered.steps.find((s) => s.playbook.includes('ado-manage-realm'));
  const enable = filtered.steps.find((s) => s.playbook.includes('ado-enable-realm'));
  const deploy = filtered.steps.find((s) => s.component === 'rhbk');

  assert.equal(deploy.available, true);
  assert.equal(oauth.available, true);
  assert.equal(oauth.selectionMatch, true);
  assert.equal(client.available, true);
  assert.equal(scopes.available, true);
  assert.equal(realm.available, true);
  assert.equal(enable.available, true);
  // Realm work is already in Deploy RHBK — keep available, do not auto-select.
  assert.equal(realm.recommended, false);
  assert.equal(enable.recommended, false);
  assert.match(realm.reason, /Included in ADO \| Deploy RHBK/i);

  const recommended = recommendedStepsForSelection(RHBK_OAUTH_PLAN, data);
  assert.deepEqual(recommended, [
    'playbooks/rhbk/ado-deploy-and-configure-bootstrap.yml',
    'playbooks/rhbk/ado-manage-client-scope-bootstrap.yml',
    'playbooks/rhbk/ado-manage-client-bootstrap.yml',
    'playbooks/openshift/ado-configure-oauth-with-rhbk-bootstrap.yml'
  ]);
  assert.equal(recommended.length, 4);
  assert.ok(!recommended.some((id) => String(id).includes('manage-realm')));
  assert.ok(!recommended.some((id) => String(id).includes('enable-realm')));
});

test('server-recommended=true realm steps are still not auto-selected when Install is on', () => {
  // component-run-plan.json from Bootstrap often marks manage-realm recommended.
  const plan = {
    steps: RHBK_OAUTH_PLAN.steps.map((step) => ({
      ...step,
      recommended: true,
      available: true
    }))
  };
  const data = rhbkOauthSelection();
  const filtered = filterPlanStepsForSelection(plan, data);
  assert.equal(
    filtered.steps.find((s) => s.playbook.includes('ado-manage-realm')).recommended,
    false
  );
  assert.equal(
    filtered.steps.find((s) => s.playbook.includes('ado-enable-realm')).recommended,
    false
  );
  const recommended = recommendedStepsForSelection(plan, data);
  assert.equal(recommended.length, 4);
  assert.ok(recommended.every((id) => !String(id).includes('realm')));
});

test('realm-only selection (no Install) still auto-selects manage-realm', () => {
  // Day-2: RHBK app + realm option, Install unchecked.
  const dataRealmOnly = {
    components: ['openshift'],
    component_apps: { openshift: ['rhbk'] },
    component_options: { openshift: [], rhbk: ['realm'] },
    aap: { enabled: false }
  };
  const recommended = recommendedStepsForSelection(RHBK_OAUTH_PLAN, dataRealmOnly);
  assert.ok(recommended.some((id) => String(id).includes('ado-manage-realm')));
  assert.ok(!recommended.some((id) => String(id).includes('ado-deploy-and-configure')));
  // Install + realm: Deploy covers realm — do not auto-check manage-realm.
  const withInstall = recommendedStepsForSelection(
    RHBK_OAUTH_PLAN,
    {
      ...dataRealmOnly,
      component_options: { openshift: [], rhbk: ['install', 'realm'] }
    }
  );
  assert.ok(withInstall.some((id) => String(id).includes('ado-deploy-and-configure')));
  assert.ok(!withInstall.some((id) => String(id).includes('ado-manage-realm')));
});

test('option id oauth_rhbk matches plan component openshift_oauth_rhbk', () => {
  const data = rhbkOauthSelection();
  assert.equal(
    playbookAllowedForSelection(
      'playbooks/openshift/ado-configure-oauth-with-rhbk-bootstrap.yml',
      data,
      { component: 'openshift_oauth_rhbk' }
    ),
    true
  );
  assert.equal(
    playbookAllowedForSelection(
      'playbooks/rhbk/ado-manage-client-bootstrap.yml',
      data,
      { component: 'rhbk_client' }
    ),
    true
  );
});
