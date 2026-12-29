import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildRhbkExecutionPlan,
  rhbkAuthorizedPlaybooks,
  resolveRhbkSelectedOptions
} from '../src/rhbkExecutionPlan.mjs';
import {
  filterPlanStepsForSelection,
  recommendedStepsForSelection,
  RHBK_ORCHESTRATE_PLAYBOOK
} from '../src/playbookRunnerMapping.mjs';

const FULL_PLAN = {
  planId: 'rhbk-scope',
  steps: [
    {
      id: RHBK_ORCHESTRATE_PLAYBOOK,
      playbook: RHBK_ORCHESTRATE_PLAYBOOK,
      title: 'ADO | RHBK Orchestrate',
      component: 'rhbk_orchestrate',
      available: true,
      recommended: true
    },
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
      id: 'playbooks/rhbk/ado-realm-bootstrap.yml',
      playbook: 'playbooks/rhbk/ado-realm-bootstrap.yml',
      title: 'ADO | Federation',
      component: 'rhbk_federation',
      available: true,
      recommended: true
    },
    {
      id: 'playbooks/rhbk/ado-setup-mapper-bootstrap.yml',
      playbook: 'playbooks/rhbk/ado-setup-mapper-bootstrap.yml',
      title: 'ADO | Mapper',
      component: 'rhbk_mapper',
      available: true,
      recommended: true
    },
    {
      id: 'playbooks/rhbk/ado-manage-client-bootstrap.yml',
      playbook: 'playbooks/rhbk/ado-manage-client-bootstrap.yml',
      title: 'ADO | Client',
      component: 'rhbk_client',
      available: true,
      recommended: true
    },
    {
      id: 'playbooks/rhbk/ado-manage-entraid-idp.yml',
      playbook: 'playbooks/rhbk/ado-manage-entraid-idp.yml',
      title: 'ADO | IDP',
      component: 'rhbk_idp',
      available: true,
      recommended: true
    },
    {
      id: 'playbooks/rhbk/ado-manage-client-scope-bootstrap.yml',
      playbook: 'playbooks/rhbk/ado-manage-client-scope-bootstrap.yml',
      title: 'ADO | Scopes',
      component: 'rhbk_client_scopes',
      available: true,
      recommended: true
    }
  ]
};

function base(opts, extra = {}) {
  return {
    components: ['openshift'],
    component_apps: { openshift: ['rhbk'] },
    component_options: { rhbk: opts },
    aap: { enabled: false },
    environment: 'DEV',
    component_config: { rhbk: { realm: 'rhdev' } },
    ...extra
  };
}

const CASES = [
  { name: 'Install only', opts: ['install'], expect: ['install'] },
  { name: 'Install + Realm', opts: ['install', 'realm'], expect: ['install', 'realm'] },
  { name: 'Realm only', opts: ['realm'], expect: ['realm'] },
  { name: 'Federation only', opts: ['federation'], expect: ['federation'] },
  { name: 'Client only', opts: ['client'], expect: ['client'] },
  { name: 'IDP only', opts: ['idp'], expect: ['idp'] },
  { name: 'Group Mapper only', opts: ['group_mapper'], expect: ['group_mapper'] },
  { name: 'Client Scopes only', opts: ['client_scopes'], expect: ['client_scopes'] },
  { name: 'Client Mappers only', opts: ['client_mappers'], expect: ['client_mappers'] },
  {
    name: 'Select All',
    opts: [
      'install', 'realm', 'client', 'idp', 'federation',
      'group_mapper', 'client_scopes', 'client_mappers'
    ],
    expect: [
      'install', 'realm', 'client', 'idp', 'federation',
      'group_mapper', 'client_scopes', 'client_mappers'
    ]
  },
  {
    name: 'Select All then deselect Federation',
    opts: [
      'install', 'realm', 'client', 'idp',
      'group_mapper', 'client_scopes', 'client_mappers'
    ],
    expect: [
      'install', 'realm', 'client', 'idp',
      'group_mapper', 'client_scopes', 'client_mappers'
    ],
    notExpect: ['federation']
  }
];

for (const c of CASES) {
  test(`execution plan: ${c.name}`, () => {
    const data = base(c.opts);
    const plan = buildRhbkExecutionPlan(data);
    assert.deepEqual(plan.steps.map((s) => s.option), c.expect);
    if (c.notExpect) {
      for (const n of c.notExpect) {
        assert.ok(!plan.selected.includes(n));
        assert.ok(!plan.steps.some((s) => s.option === n));
      }
    }
  });
}

test('Install + Realm review shows unselected Day-2 ops', () => {
  const plan = buildRhbkExecutionPlan(base(['install', 'realm']));
  assert.equal(plan.steps.length, 2);
  assert.equal(plan.steps[0].option, 'install');
  assert.equal(plan.steps[1].option, 'realm');
  assert.match(plan.steps[1].detail, /rhdev/i);
  assert.match(plan.willNotExecuteLabel, /Federation/i);
  assert.match(plan.willNotExecuteLabel, /Client/i);
  assert.ok(!plan.selected.includes('federation'));
});

test('legacy missing options is Install only, not Select All', () => {
  const data = {
    components: ['openshift'],
    component_apps: { openshift: ['rhbk'] },
    // no component_options.rhbk
    aap: { enabled: false }
  };
  assert.deepEqual(resolveRhbkSelectedOptions(data), ['install']);
  const plan = buildRhbkExecutionPlan(data);
  assert.deepEqual(plan.steps.map((s) => s.option), ['install']);
});

test('explicit empty options authorizes no operations', () => {
  assert.deepEqual(resolveRhbkSelectedOptions(base([])), []);
  const plan = buildRhbkExecutionPlan(base([]));
  assert.deepEqual(plan.steps, []);
  assert.equal(plan.noAuthorizedOps, true);
  assert.match(plan.emptySelectionLabel, /No authorized RHBK operations/i);
  assert.equal(plan.orchestrator, null);
  assert.equal(rhbkAuthorizedPlaybooks(base([])).length, 0);
});

test('stale LDAP config does not authorize Federation playbook', () => {
  const data = base(['install', 'realm'], {
    component_config: {
      rhbk: {
        realm: 'rhdev',
        federation_ldap_url: 'ldap://stale.lab',
        federation_bind_dn: 'cn=Directory Manager',
        federation_users_dn: 'cn=users,dc=example,dc=com'
      }
    }
  });
  const recommended = recommendedStepsForSelection(FULL_PLAN, data);
  assert.deepEqual(recommended, [RHBK_ORCHESTRATE_PLAYBOOK]);
  assert.deepEqual(rhbkAuthorizedPlaybooks(data), [RHBK_ORCHESTRATE_PLAYBOOK]);
  const filtered = filterPlanStepsForSelection(FULL_PLAN, data);
  assert.equal(
    filtered.steps.find((s) => s.component === 'rhbk_federation').selectionMatch,
    false
  );
  const plan = buildRhbkExecutionPlan(data);
  assert.equal(plan.orchestrator.kind, 'playbook');
  assert.equal(plan.steps.map((s) => s.option).join(','), 'install,realm');
});

test('Federation without Realm notes dependency', () => {
  const plan = buildRhbkExecutionPlan(base(['federation']));
  assert.equal(plan.steps[0].option, 'federation');
  assert.ok(plan.steps[0].missingDependencies.includes('realm'));
  assert.match(plan.dependencyNotes[0], /Realm/i);
});

test('Using AAP mode label', () => {
  const plan = buildRhbkExecutionPlan(base(['install'], { aap: { enabled: true } }));
  assert.match(plan.headline, /Using AAP/);
});
