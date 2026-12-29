/**
 * Registry credential isolation + administrator vs custom auth.
 *
 * Requirement for registry auth is driven by effective executable operations
 * (includedOperationIds), not by populated host/name/password alone.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectSuspiciousRegistryPassword,
  evaluateRegistryCredentialAdmission,
  registryAuthenticationRequiredForExecution,
  registryCredentialInUse,
  resolveRegistryAuthentication,
  resolveRegistryPassword,
  stripUnusedRegistryCredentialForExecution,
  REGISTRY_AUTH_MODE
} from '../src/aapSharedToken.mjs';
import { ACTION_IDS, resolveRunPlan } from '../src/runPlan.mjs';

/** Live-shaped leftover registry that previously false-passed empty host/name fixtures. */
function liveShapedRegistry(oauth, overrides = {}) {
  return {
    enabled: true,
    name: 'DEV-EE',
    host: 'aap-test-aap-test.apps.ocp.prod.example.com',
    username: 'admin',
    password: oauth,
    verify_ssl: false,
    credential_type: 'Container Registry',
    ...overrides
  };
}

test('detects OAuth/Galaxy copied into registry password without exposing secrets', () => {
  const oauth = 'oauth-token-value-KEEP';
  const result = detectSuspiciousRegistryPassword({
    oauth_token: oauth,
    galaxy_hub_token: '',
    container_registry_credential: { password: oauth, username: '', host: 'hub.example' }
  });
  assert.equal(result.suspicious, true);
  assert.equal(result.reason, 'matches-oauth');
  assert.equal(JSON.stringify(result).includes(oauth), false, 'must not serialize the secret');
  assert.match(result.message, /legacy leftover/i);
});

test('detects Galaxy token copied into registry password', () => {
  const galaxy = 'galaxy-token-value-KEEP';
  const result = detectSuspiciousRegistryPassword({
    oauth_token: 'other',
    galaxy_hub_token: galaxy,
    container_registry_credential: { password: galaxy }
  });
  assert.equal(result.suspicious, true);
  assert.equal(result.reason, 'matches-galaxy');
  assert.equal(JSON.stringify(result).includes(galaxy), false);
});

test('unused live-shaped registry secrets are stripped and disabled for execution', () => {
  const oauth = 'oauth-token';
  const data = {
    aap: {
      hub_push_ee: false,
      oauth_token: oauth,
      container_registry_credential: liveShapedRegistry(oauth)
    }
  };
  assert.equal(registryCredentialInUse(data.aap), true);
  const planIds = [];
  assert.equal(
    registryAuthenticationRequiredForExecution(data.aap, { includedOperationIds: planIds }),
    false
  );
  stripUnusedRegistryCredentialForExecution(data, { includedOperationIds: planIds });
  assert.equal(data.aap.container_registry_credential.password, '');
  assert.equal(data.aap.container_registry_credential.username, '');
  assert.equal(data.aap.container_registry_credential.enabled, false);
});

test('Hub EE execution resolves admin password over OAuth leftover', () => {
  const oauth = 'oauth-token';
  const data = {
    aap: {
      hostname: 'https://aap-test-aap-test.apps.ocp.prod.example.com',
      hub_push_ee: true,
      oauth_token: oauth,
      admin_username: 'admin',
      admin_password: 'admin-pass',
      container_registry_credential: liveShapedRegistry(oauth)
    }
  };
  const eeIds = [ACTION_IDS.hubPushEe];
  stripUnusedRegistryCredentialForExecution(data, { includedOperationIds: eeIds });
  assert.equal(data.aap.container_registry_credential.password, 'admin-pass');
  assert.equal(data.aap.container_registry_credential.password === oauth, false);
});

test('registry password never falls back to OAuth', () => {
  assert.equal(
    resolveRegistryPassword({
      hostname: 'https://aap.example.com',
      oauth_token: 'oauth',
      galaxy_hub_token: 'galaxy',
      admin_password: 'admin-pass',
      container_registry_credential: { password: '', host: 'aap.example.com' }
    }),
    'admin-pass'
  );
  assert.equal(
    resolveRegistryPassword({
      hostname: 'https://aap.example.com',
      oauth_token: 'oauth',
      admin_password: '',
      container_registry_credential: { password: '', host: 'aap.example.com' }
    }),
    ''
  );
});

test('admission uses administrator credentials for same-instance Hub EE; ignores leftover OAuth', () => {
  const oauth = 'oauth-token-KEEP';
  const aap = {
    hostname: 'https://aap-test-aap-test.apps.ocp.prod.example.com',
    hub_push_ee: true,
    oauth_token: oauth,
    admin_password: 'admin-pass',
    admin_username: 'admin',
    container_registry_credential: liveShapedRegistry(oauth)
  };
  const eeIds = [ACTION_IDS.hubPushEe];
  const ok = evaluateRegistryCredentialAdmission(aap, { includedOperationIds: eeIds });
  assert.equal(ok.block, false);
  assert.equal(ok.mode, REGISTRY_AUTH_MODE.ADMIN);
  assert.equal(ok.source, 'admin');
  assert.equal(ok.leftoverIgnored, true);
  assert.equal(JSON.stringify(ok).includes(oauth), false);

  // Without admin password, leftover OAuth alone does not satisfy.
  const blocked = evaluateRegistryCredentialAdmission(
    { ...aap, admin_password: '' },
    { includedOperationIds: eeIds }
  );
  assert.equal(blocked.block, true);
  assert.equal(blocked.code, 'registry-credential-unsatisfied');
});

test('live-shaped leftover registry does not block without Hub EE in the plan', () => {
  const oauth = 'oauth-token';
  const aap = {
    hub_push_ee: false,
    oauth_token: oauth,
    container_registry_credential: liveShapedRegistry(oauth)
  };
  assert.equal(registryAuthenticationRequiredForExecution(aap), false);
  const emptyPlan = evaluateRegistryCredentialAdmission(aap, { includedOperationIds: [] });
  assert.equal(emptyPlan.block, false);
  assert.equal(emptyPlan.required, false);
  assert.equal(emptyPlan.suspicious, true);

  const nonEe = evaluateRegistryCredentialAdmission(aap, {
    includedOperationIds: [ACTION_IDS.controllerApply, 'component:cert_manager']
  });
  assert.equal(nonEe.block, false);
  assert.equal(nonEe.required, false);
});

test('Review and server share the same ops-based registry requirement', () => {
  const oauth = 'CANARY-shared-review';
  const certManagerData = {
    environment: 'dev',
    components: ['openshift'],
    component_apps: { openshift: ['cert_manager'] },
    aap: {
      enabled: true,
      hostname: 'https://aap.example.test',
      organization: 'DEV',
      vault_password: 'vault',
      oauth_token: oauth,
      admin_password: 'admin-pass',
      hub_push_ee: false,
      container_registry_credential: liveShapedRegistry(oauth, { host: 'aap.example.test' })
    }
  };
  const certPlan = resolveRunPlan({
    data: certManagerData,
    scope: { mode: 'wizard', entry: null },
    selection: 'strict'
  });
  const certIds = (certPlan.included || []).map((op) => op.id);
  assert.equal(certIds.includes(ACTION_IDS.hubPushEe), false);
  assert.equal(
    evaluateRegistryCredentialAdmission(certManagerData.aap, { includedOperationIds: certIds }).block,
    false
  );
  assert.equal(
    (certPlan.issues || []).some((i) => String(i.code || '').startsWith('registry-credential')),
    false
  );

  const hubEeData = {
    ...certManagerData,
    aap: {
      ...certManagerData.aap,
      hub_push_ee: true,
      standalone_run: true,
      hub_update_collection_only: true,
      admin_password: ''
    }
  };
  const eePlan = resolveRunPlan({
    data: hubEeData,
    scope: { mode: 'quick-only', entry: 'configure-aap' },
    selection: 'strict'
  });
  const eeIds = (eePlan.included || []).map((op) => op.id);
  assert.equal(eeIds.includes(ACTION_IDS.hubPushEe), true);
  assert.equal(
    evaluateRegistryCredentialAdmission(hubEeData.aap, { includedOperationIds: eeIds }).block,
    true
  );
  assert.equal(
    (eePlan.issues || []).some((i) => String(i.code || '').startsWith('registry-credential')),
    true
  );
});

test('explicit custom registry credentials survive inference', () => {
  const resolved = resolveRegistryAuthentication({
    hostname: 'https://aap.example.com',
    admin_password: 'admin-pass',
    admin_username: 'admin',
    container_registry_credential: {
      host: 'aap.example.com',
      username: 'skopeo',
      password: 'custom-registry-pw'
    }
  });
  assert.equal(resolved.mode, REGISTRY_AUTH_MODE.CUSTOM);
  assert.equal(resolved.password, 'custom-registry-pw');
  assert.equal(resolved.satisfied, true);
});
