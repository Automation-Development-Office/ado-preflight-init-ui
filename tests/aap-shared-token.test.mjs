/**
 * Shared AAP OAuth ↔ Galaxy token resolution contract.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyEffectiveGalaxyAuthForExecution,
  classifyGalaxyTargetHost,
  galaxyCompatibilityFingerprint,
  galaxyTokenSatisfied,
  isGalaxyInheritEligible,
  resolveEffectiveGalaxyToken,
  resolveRegistryPassword
} from '../src/aapSharedToken.mjs';
import { galaxyApiTokenRequired } from '../src/aapTokenAcquisition.mjs';
import { wizardPlatformConfigGaps } from '../src/wizardArchitecture.mjs';
import { resolveRunPlan, ACTION_IDS } from '../src/runPlan.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('classifyGalaxyTargetHost distinguishes community, Red Hat, and private Hub', () => {
  assert.equal(classifyGalaxyTargetHost('galaxy.ansible.com'), 'community-galaxy');
  assert.equal(classifyGalaxyTargetHost('console.redhat.com'), 'redhat-console');
  assert.equal(classifyGalaxyTargetHost('aap.apps.example.com'), 'private-hub');
});

test('same-instance private Hub inherits General OAuth; override wins', () => {
  const base = {
    hostname: 'https://aap.example.com',
    oauth_token: 'CANARY-oauth',
    galaxy_hub_token: '',
    galaxy_setup_enabled: true
  };
  assert.equal(isGalaxyInheritEligible(base), true);
  const inherited = resolveEffectiveGalaxyToken(base);
  assert.equal(inherited.source, 'inherited');
  assert.equal(inherited.token, 'CANARY-oauth');
  assert.match(inherited.message, /Inherited from General/);

  const overridden = resolveEffectiveGalaxyToken({
    ...base,
    galaxy_hub_token: 'CANARY-galaxy-override'
  });
  assert.equal(overridden.source, 'override');
  assert.equal(overridden.token, 'CANARY-galaxy-override');

  const cleared = resolveEffectiveGalaxyToken({ ...base, galaxy_hub_token: '' });
  assert.equal(cleared.source, 'inherited');
  assert.equal(cleared.token, 'CANARY-oauth');
});

test('external Hub and Red Hat Automation Hub never inherit General OAuth', () => {
  const external = resolveEffectiveGalaxyToken({
    hostname: 'https://aap.example.com',
    hub_hostname: 'https://hub.other.example.com',
    oauth_token: 'CANARY-oauth',
    galaxy_hub_token: '',
    galaxy_setup_enabled: true
  });
  assert.equal(external.inheritEligible, false);
  assert.equal(external.source, 'none');
  assert.equal(external.token, '');

  const rh = resolveEffectiveGalaxyToken({
    hostname: 'https://aap.example.com',
    hub_hostname: 'https://console.redhat.com',
    oauth_token: 'CANARY-oauth',
    galaxy_hub_token: ''
  });
  assert.equal(rh.inheritEligible, false);
  assert.equal(rh.token, '');
});

test('Community Galaxy allows anonymous access without a token', () => {
  const aap = {
    hostname: 'https://galaxy.ansible.com',
    hub_hostname: 'galaxy.ansible.com',
    oauth_token: '',
    galaxy_hub_token: '',
    galaxy_setup_enabled: true
  };
  const resolved = resolveEffectiveGalaxyToken(aap);
  assert.equal(resolved.source, 'anonymous');
  assert.equal(galaxyTokenSatisfied(aap), true);
  assert.equal(galaxyApiTokenRequired(aap), false);
});

test('galaxyTokenSatisfied and galaxyApiTokenRequired honor inheritance', () => {
  const missing = {
    hostname: 'https://aap.example.com',
    oauth_token: '',
    galaxy_hub_token: '',
    galaxy_setup_enabled: true,
    galaxy_credentials: []
  };
  assert.equal(galaxyTokenSatisfied(missing), false);
  assert.equal(galaxyApiTokenRequired(missing), true);

  const withOauth = { ...missing, oauth_token: 'CANARY-oauth' };
  assert.equal(galaxyTokenSatisfied(withOauth), true);
  assert.equal(galaxyApiTokenRequired(withOauth), false);
});

test('wizard platform gaps omit Galaxy API token when General OAuth is inheritable', () => {
  const gapsMissing = wizardPlatformConfigGaps({
    aap: {
      enabled: true,
      hostname: 'https://aap.example.com',
      organization: 'DEV',
      vault_password: 'CANARY-vault',
      oauth_token: '',
      galaxy_setup_enabled: true,
      galaxy_hub_token: ''
    }
  });
  assert.ok(gapsMissing.includes('Galaxy API token'));

  const gapsInherited = wizardPlatformConfigGaps({
    aap: {
      enabled: true,
      hostname: 'https://aap.example.com',
      organization: 'DEV',
      vault_password: 'CANARY-vault',
      oauth_token: 'CANARY-oauth',
      galaxy_setup_enabled: true,
      galaxy_hub_token: ''
    }
  });
  assert.ok(!gapsInherited.includes('Galaxy API token'));
});

test('runPlan galaxy-only review is satisfied by inherited General OAuth', () => {
  const data = {
    environment: 'dev',
    components: [],
    aap: {
      enabled: true,
      hostname: 'https://aap.example.com',
      organization: 'DEV',
      project: 'DEV-project',
      inventory: 'DEV-inv',
      vault_password: 'CANARY-vault',
      oauth_token: 'CANARY-oauth',
      admin_username: 'admin',
      admin_password: 'CANARY-admin',
      galaxy_setup_enabled: true,
      galaxy_hub_token: '',
      hub_publish_ado_collection: false,
      hub_push_ee: false
    },
    git: { auto_push: false },
    openshift: {}
  };
  const plan = resolveRunPlan({
    data,
    scope: { mode: 'wizard' },
    selection: 'strict'
  });
  assert.ok(
    plan.included.some((op) => op.id === ACTION_IDS.galaxySetup),
    `expected galaxy_setup in ${plan.included.map((op) => op.id).join(',')}`
  );
  const galaxyDep = plan.dependencies.find((dep) => dep.id === 'dependency:galaxy-token');
  assert.ok(galaxyDep);
  assert.equal(galaxyDep.satisfied, true);
  assert.deepEqual(galaxyDep.missing, []);
  assert.ok(!plan.issues.some((issue) => /Galaxy API token/i.test(issue.message || '')));
});

test('applyEffectiveGalaxyAuthForExecution injects OAuth and keeps registry on admin password', () => {
  const data = {
    aap: {
      hostname: 'https://aap.example.com',
      oauth_token: 'CANARY-oauth',
      admin_username: 'admin',
      admin_password: 'CANARY-admin-pw',
      galaxy_hub_token: '',
      galaxy_setup_enabled: true,
      container_registry_credential: {
        enabled: true,
        name: 'DEV-EE',
        host: 'aap.example.com',
        username: '',
        password: ''
      }
    }
  };
  applyEffectiveGalaxyAuthForExecution(data);
  assert.equal(data.aap.galaxy_hub_token, 'CANARY-oauth');
  assert.equal(data.aap.container_registry_credential.username, 'admin');
  assert.equal(data.aap.container_registry_credential.password, 'CANARY-admin-pw');
  assert.equal(resolveRegistryPassword(data.aap), 'CANARY-admin-pw');
});

test('compatibility fingerprint changes when hostname or token changes', () => {
  const a = galaxyCompatibilityFingerprint({
    hostname: 'https://aap.example.com',
    oauth_token: 'tok-a',
    skip_tls_verify: false
  });
  const b = galaxyCompatibilityFingerprint({
    hostname: 'https://aap.example.com',
    oauth_token: 'tok-b',
    skip_tls_verify: false
  });
  const c = galaxyCompatibilityFingerprint({
    hostname: 'https://aap.other.example.com',
    oauth_token: 'tok-a',
    skip_tls_verify: false
  });
  assert.notEqual(a, b);
  assert.notEqual(a, c);
});

test('App wires inherit label and automated Get AAP OAuth token control', () => {
  const app = fs.readFileSync(path.join(root, 'src/App.jsx'), 'utf8');
  assert.match(app, /get-aap-oauth-token/);
  assert.match(app, /\/api\/aap\/oauth-token/);
  assert.match(app, /galaxy-token-inherited/);
  assert.match(app, /Inherited from General AAP settings/);
  assert.match(app, /manage-aap-oauth-tokens/);
  assert.match(app, /resolveEffectiveGalaxyToken/);
});

test('collection vault inherits OAuth and does not use Hub token for registry password', () => {
  const vault = fs.readFileSync(
    path.join(root, '../ado/roles/bootstrap_generate_env_vars/templates/aap_vault.yml.j2'),
    'utf8'
  );
  assert.match(vault, /preflight_galaxy_inherit_eligible/);
  assert.match(vault, /preflight_oauth_token/);
  assert.match(vault, /vault_galaxy_registry_password:.*admin_password/s);
  assert.doesNotMatch(
    vault,
    /vault_galaxy_registry_password: "\{\{ preflight_galaxy_registry\.password \| default\(preflight_galaxy_hub_token/
  );
});
