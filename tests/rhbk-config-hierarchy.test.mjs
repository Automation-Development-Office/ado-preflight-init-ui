import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyApplicationMapperPreset,
  deriveLdapGroupsDn,
  effectiveLdapGroupMapperConfig,
  missingRhbkSelectedOperations,
  normalizeLdapGroupMapperMode,
  rhbkApplicationTokenMappers,
  rhbkConfiguredClientChoices,
  rhbkOptionDisplayLabel,
  rhbkOptionGridCells,
  rhbkPrimaryConfigTabs,
  resolveRhbkConfigOperation,
  RHBK_IDP_MAPPERS_SUPPORTED
} from '../src/rhbkConfigHierarchy.mjs';
import { componentReadiness } from '../src/componentReadiness.mjs';
import { buildRhbkExecutionPlan } from '../src/rhbkExecutionPlan.mjs';
import { playbookAllowedForSelection } from '../src/playbookRunnerMapping.mjs';

test('option IDs stay stable while labels stay compact', () => {
  assert.equal(rhbkOptionDisplayLabel('install'), 'Install RHBK');
  assert.equal(rhbkOptionDisplayLabel('realm'), 'Realm');
  assert.equal(rhbkOptionDisplayLabel('client'), 'Application Clients');
  assert.equal(rhbkOptionDisplayLabel('client_mappers'), 'Token Mappers');
  assert.equal(rhbkOptionDisplayLabel('idp'), 'Identity Providers');
  assert.equal(rhbkOptionDisplayLabel('federation'), 'LDAP Federation');
  assert.equal(rhbkOptionDisplayLabel('group_mapper'), 'Group Mapping');
  assert.equal(rhbkOptionDisplayLabel('client_scopes'), 'Shared Client Scopes');
});

test('compact grid nests mapper checkboxes under their parent options', () => {
  const cells = rhbkOptionGridCells([
    'install', 'realm', 'client', 'idp', 'federation', 'group_mapper', 'client_scopes', 'client_mappers'
  ]);
  assert.deepEqual(cells.map(cell => cell.option), [
    'install', 'realm', 'client', 'idp', 'federation', 'client_scopes'
  ]);
  assert.deepEqual(cells.find(cell => cell.option === 'client').children, ['client_mappers']);
  assert.deepEqual(cells.find(cell => cell.option === 'federation').children, ['group_mapper']);
  assert.deepEqual(cells.find(cell => cell.option === 'idp').children, []);
  assert.equal(RHBK_IDP_MAPPERS_SUPPORTED, false);
});

test('child-only selection opens the parent tab without checking the parent', () => {
  const mapperOnly = rhbkPrimaryConfigTabs(['client_mappers']);
  assert.deepEqual(mapperOnly.map(tab => tab.id), ['clients']);
  assert.deepEqual(mapperOnly[0].secondary.map(tab => tab.id), ['client_mappers']);
  assert.equal(resolveRhbkConfigOperation(['client_mappers'], 'client'), 'client_mappers');

  const groupsOnly = rhbkPrimaryConfigTabs(['group_mapper']);
  assert.deepEqual(groupsOnly.map(tab => tab.id), ['federation']);
  assert.deepEqual(groupsOnly[0].secondary.map(tab => tab.id), ['group_mapper']);

  const bothClients = rhbkPrimaryConfigTabs(['client', 'client_mappers']);
  assert.deepEqual(bothClients[0].secondary.map(tab => tab.title), ['Clients', 'Token Mappers']);

  const clientsOnly = rhbkPrimaryConfigTabs(['client']);
  assert.deepEqual(clientsOnly[0].secondary, []);
});

test('LDAP group mapper mode dropdown values match Keycloak modes', () => {
  assert.equal(normalizeLdapGroupMapperMode('IMPORT'), 'IMPORT');
  assert.equal(normalizeLdapGroupMapperMode('READ_ONLY'), 'READ_ONLY');
  assert.equal(normalizeLdapGroupMapperMode('INHERIT'), 'READ_ONLY');
});

test('groups DN derives from FreeIPA users DN', () => {
  assert.equal(
    deriveLdapGroupsDn('cn=users,cn=accounts,dc=example,dc=com'),
    'cn=groups,cn=accounts,dc=example,dc=com'
  );
  assert.equal(
    deriveLdapGroupsDn('CN=Users,DC=ad,DC=example,DC=com', 'ad'),
    'CN=Users,DC=ad,DC=example,DC=com'
  );
});

test('effective LDAP group mapping uses form values and defaults', () => {
  const effective = effectiveLdapGroupMapperConfig({
    federation_name: 'IDM',
    federation_users_dn: 'cn=users,cn=accounts,dc=example,dc=com',
    group_mapper_sync_mode: 'LDAP_ONLY'
  });
  assert.equal(effective.federation_name, 'IDM');
  assert.equal(effective.groups_dn, 'cn=groups,cn=accounts,dc=example,dc=com');
  assert.equal(effective.mode, 'LDAP_ONLY');
  assert.equal(effective.mapper_name, 'ldap-group-mapper');
});

test('legacy client mapper fields migrate onto a target client', () => {
  const rows = rhbkApplicationTokenMappers({
    client: 'grafana-client',
    client_mapper_name: 'groups',
    client_mapper_claim: 'groups'
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].client_id, 'grafana-client');
  assert.equal(rows[0].mapper_type, 'oidc-group-membership-mapper');
});

test('configured clients are offered as mapper targets', () => {
  const choices = rhbkConfiguredClientChoices({
    clients: [{ id: 'grafana-client', name: 'Grafana' }, { id: '', name: '' }]
  });
  assert.deepEqual(choices.map((row) => row.id), ['grafana-client']);
});

test('username preset is a user-property mapper', () => {
  const row = applyApplicationMapperPreset({ client_id: 'app' }, 'username');
  assert.equal(row.mapper_type, 'oidc-usermodel-property-mapper');
  assert.equal(row.user_attribute, 'username');
  assert.equal(row.claim, 'preferred_username');
});

test('RHBK is not Ready when selected LDAP Group Mapping lacks groups DN', () => {
  const data = {
    component_options: { rhbk: ['group_mapper'] },
    component_config: {
      rhbk: {
        hostname: 'keycloak.apps.example.test',
        realm: 'rhdev',
        admin_user: 'admin',
        admin_password: 'secret',
        federation_name: 'LDAP'
      }
    }
  };
  const missing = missingRhbkSelectedOperations(data);
  assert.ok(missing.includes('LDAP groups DN'));
  const readiness = componentReadiness('rhbk', data, { selected: true });
  assert.equal(readiness.status, 'needs');
  assert.notEqual(readiness.label, 'Ready');
});

test('Application Token Mappers require a target client and do not select Client', () => {
  const data = {
    components: ['openshift'],
    component_apps: { openshift: ['rhbk'] },
    component_options: { rhbk: ['client_mappers'] },
    component_config: {
      rhbk: {
        hostname: 'keycloak.apps.example.test',
        realm: 'rhdev',
        admin_password: 'secret',
        application_token_mappers: []
      }
    }
  };
  const missing = missingRhbkSelectedOperations(data);
  assert.ok(missing.includes('Application token mapper target client'));
  const plan = buildRhbkExecutionPlan(data);
  assert.deepEqual(plan.selected, ['client_mappers']);
  assert.ok(!plan.selected.includes('client'));
  assert.equal(
    plan.steps[0].playbook,
    'playbooks/rhbk/ado-manage-application-token-mappers-bootstrap.yml'
  );
});

test('client mapper playbook is authorized only by client_mappers', () => {
  const data = {
    component_apps: { openshift: ['rhbk'] },
    component_options: { rhbk: ['client_mappers'] }
  };
  assert.equal(
    playbookAllowedForSelection(
      'playbooks/rhbk/ado-manage-application-token-mappers-bootstrap.yml',
      data
    ),
    true
  );
  assert.equal(
    playbookAllowedForSelection('playbooks/rhbk/ado-setup-mapper-bootstrap.yml', data),
    false
  );
  assert.equal(
    playbookAllowedForSelection('playbooks/rhbk/ado-manage-client-bootstrap.yml', data),
    false
  );
});
