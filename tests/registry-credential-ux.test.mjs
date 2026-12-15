import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REGISTRY_AUTH_MODE,
  REGISTRY_CREDENTIAL_GAP_LABEL,
  applyRegistryCredentialFallbacksForExecution,
  evaluateRegistryCredentialAdmission,
  resolveRegistryAuthMode,
  resolveRegistryAuthentication,
  registryCredentialAdmissionGap
} from '../src/aapSharedToken.mjs';
import { mapEditTarget } from '../src/runPlanNavigation.mjs';
import { resolveFieldMeta } from '../src/fieldFocus.mjs';
import { resolveRunPlan, ACTION_IDS } from '../src/runPlan.mjs';

const OAUTH = 'CANARY-oauth-token-registry-ux';
const ADMIN_PW = 'admin-secret';

function baseAap(overrides = {}) {
  return {
    enabled: true,
    hostname: 'https://aap.example.com',
    organization: 'DEV',
    oauth_token: OAUTH,
    admin_username: 'admin',
    admin_password: ADMIN_PW,
    hub_push_ee: true,
    hub_ee_source_image: 'docker-archive:/opt/ado-ee/ado-ee.docker.tar',
    container_registry_credential: {
      enabled: true,
      name: 'DEV-EE',
      host: 'aap.example.com',
      username: 'admin',
      password: OAUTH,
      verify_ssl: false
    },
    ...overrides
  };
}

test('imported OAuth leftover defaults to administrator mode and is ignored', () => {
  const aap = baseAap();
  assert.equal(resolveRegistryAuthMode(aap), REGISTRY_AUTH_MODE.ADMIN);
  const resolved = resolveRegistryAuthentication(aap);
  assert.equal(resolved.satisfied, true);
  assert.equal(resolved.source, 'admin');
  assert.equal(resolved.password, ADMIN_PW);
  assert.equal(resolved.leftoverIgnored, true);
  assert.equal(resolved.password === OAUTH, false);
});

test('same-instance administrator authentication satisfies Hub EE without custom fields', () => {
  const aap = baseAap({
    container_registry_credential: {
      enabled: true,
      name: 'DEV-EE',
      host: 'aap.example.com',
      auth_mode: REGISTRY_AUTH_MODE.ADMIN,
      username: '',
      password: ''
    }
  });
  const admission = evaluateRegistryCredentialAdmission(aap, {
    includedOperationIds: [ACTION_IDS.hubPushEe]
  });
  assert.equal(admission.block, false);
  assert.equal(admission.mode, REGISTRY_AUTH_MODE.ADMIN);
  assert.equal(admission.source, 'admin');
});

test('custom credentials are preserved and used when selected', () => {
  const aap = baseAap({
    container_registry_credential: {
      enabled: true,
      name: 'DEV-EE',
      host: 'aap.example.com',
      auth_mode: REGISTRY_AUTH_MODE.CUSTOM,
      username: 'registry-user',
      password: 'registry-secret'
    }
  });
  assert.equal(resolveRegistryAuthMode(aap), REGISTRY_AUTH_MODE.CUSTOM);
  const resolved = resolveRegistryAuthentication(aap);
  assert.equal(resolved.satisfied, true);
  assert.equal(resolved.username, 'registry-user');
  assert.equal(resolved.password, 'registry-secret');
  assert.equal(resolved.source, 'custom');
});

test('custom mode rejects OAuth/Galaxy as registry password', () => {
  const aap = baseAap({
    container_registry_credential: {
      enabled: true,
      name: 'DEV-EE',
      host: 'aap.example.com',
      auth_mode: REGISTRY_AUTH_MODE.CUSTOM,
      username: 'admin',
      password: OAUTH
    }
  });
  const admission = evaluateRegistryCredentialAdmission(aap, {
    includedOperationIds: [ACTION_IDS.hubPushEe]
  });
  assert.equal(admission.block, true);
  assert.equal(admission.code, 'registry-credential-unsatisfied');
  assert.match(admission.message, /cannot be the Contoller OAuth/i);
});

test('OAuth-only config without admin password blocks Hub EE until custom or admin is set', () => {
  const aap = baseAap({
    admin_password: '',
    container_registry_credential: {
      enabled: true,
      name: 'DEV-EE',
      host: 'aap.example.com',
      password: OAUTH,
      username: 'admin'
    }
  });
  const admission = evaluateRegistryCredentialAdmission(aap, {
    includedOperationIds: [ACTION_IDS.hubPushEe]
  });
  assert.equal(admission.block, true);
  assert.equal(admission.code, 'registry-credential-unsatisfied');
  assert.match(admission.message, /Admin password|custom registry/i);
  const gap = registryCredentialAdmissionGap(admission, aap);
  assert.equal(gap.label, REGISTRY_CREDENTIAL_GAP_LABEL);
});

test('hostname change to a different registry blocks admin reuse', () => {
  const aap = baseAap({
    container_registry_credential: {
      enabled: true,
      name: 'DEV-EE',
      host: 'other-registry.example.com',
      auth_mode: REGISTRY_AUTH_MODE.ADMIN,
      username: '',
      password: ''
    }
  });
  const resolved = resolveRegistryAuthentication(aap);
  assert.equal(resolved.adminEligible, false);
  assert.equal(resolved.satisfied, false);
  assert.equal(resolved.code, 'registry-credential-host-mismatch');
  const admission = evaluateRegistryCredentialAdmission(aap, {
    includedOperationIds: [ACTION_IDS.hubPushEe]
  });
  assert.equal(admission.block, true);
  assert.equal(admission.code, 'registry-credential-host-mismatch');
});

test('execution payload resolves admin credentials and ignores OAuth leftover', () => {
  const data = {
    aap: baseAap()
  };
  applyRegistryCredentialFallbacksForExecution(data);
  assert.equal(data.aap.container_registry_credential.password, ADMIN_PW);
  assert.equal(data.aap.container_registry_credential.username, 'admin');
  assert.equal(data.aap.container_registry_credential.password === OAUTH, false);
});

test('Step 5 edit target opens Configure AAP → Hub → Execution Environment', () => {
  const target = mapEditTarget(
    {
      workspace: 'configure-aap',
      tab: 'hub',
      field: 'aap.container_registry_credential.password'
    },
    { operation: 'configure-aap' }
  );
  assert.equal(target.action, 'configure-aap');
  assert.equal(target.aapTab, 'hub');
  assert.equal(target.hubSubTab, 'execution_environment');
  assert.match(target.label, /Hub/);
  assert.match(target.label, /Execution Environment/);
});

test('field meta for registry auth gap focuses Hub EE auth mode', () => {
  const meta = resolveFieldMeta('aap', REGISTRY_CREDENTIAL_GAP_LABEL);
  assert.equal(meta.aapConfigTab, 'hub');
  assert.equal(meta.hubSubTab, 'execution_environment');
  assert.equal(meta.focusId, 'field-aap-registry-auth-mode');
});

test('run plan reports unsatisfied registry auth for Hub EE, not General missing OAuth', () => {
  const plan = resolveRunPlan({
    data: {
      aap: baseAap({ admin_password: '' }),
      environment: 'dev',
      git: { url: 'https://git.example/repo.git' }
    },
    preferredOperation: 'configure-aap'
  });
  const issue = (plan.issues || []).find((i) => (
    String(i.code || '').startsWith('registry-credential')
  ));
  assert.ok(issue, 'expected registry credential issue');
  assert.equal(issue.edit.workspace, 'configure-aap');
  assert.equal(issue.edit.tab, 'hub');
  assert.doesNotMatch(String(issue.message || ''), /confirm or replace/i);

  const cleared = resolveRunPlan({
    data: {
      aap: baseAap(),
      environment: 'dev',
      git: { url: 'https://git.example/repo.git' }
    },
    preferredOperation: 'configure-aap'
  });
  assert.equal(
    (cleared.issues || []).some((i) => String(i.code || '').startsWith('registry-credential')),
    false
  );
});
