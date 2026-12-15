import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REGISTRY_CREDENTIAL_AMBIGUOUS_LABEL,
  applyRegistryCredentialFallbacksForExecution,
  detectSuspiciousRegistryPassword,
  evaluateRegistryCredentialAdmission,
  registryCredentialAdmissionGap,
  registryCredentialAckFingerprint
} from '../src/aapSharedToken.mjs';
import { mapEditTarget } from '../src/runPlanNavigation.mjs';
import { resolveFieldMeta } from '../src/fieldFocus.mjs';
import { resolveRunPlan, ACTION_IDS } from '../src/runPlan.mjs';

const OAUTH = 'CANARY-oauth-token-registry-ux';

function aapWithAmbiguousRegistry(overrides = {}) {
  return {
    enabled: true,
    hostname: 'https://aap.example.com',
    organization: 'DEV',
    oauth_token: OAUTH,
    admin_username: 'admin',
    admin_password: 'admin-secret',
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

test('ambiguous registry password is not reported as a missing Contoller field', () => {
  const aap = aapWithAmbiguousRegistry();
  const admission = evaluateRegistryCredentialAdmission(aap, {
    includedOperationIds: [ACTION_IDS.hubPushEe]
  });
  assert.equal(admission.block, true);
  assert.equal(admission.code, 'registry-credential-ambiguous');
  const gap = registryCredentialAdmissionGap(admission, aap);
  assert.equal(gap.kind, 'ambiguous');
  assert.equal(gap.label, REGISTRY_CREDENTIAL_AMBIGUOUS_LABEL);
  assert.match(gap.message, /Contoller API authentication/i);
  assert.match(gap.message, /separate from container registry/i);
  assert.doesNotMatch(gap.message, /missing required/i);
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

test('field meta for ambiguous registry label focuses registry password', () => {
  const meta = resolveFieldMeta('aap', REGISTRY_CREDENTIAL_AMBIGUOUS_LABEL);
  assert.equal(meta.aapConfigTab, 'hub');
  assert.equal(meta.hubSubTab, 'execution_environment');
  assert.equal(meta.focusId, 'field-aap-registry-password');
  assert.match(meta.error, /Contoller OAuth is separate/);
});

test('execution fallback fills empty registry password from admin, never from OAuth', () => {
  const data = {
    aap: aapWithAmbiguousRegistry({
      container_registry_credential: {
        enabled: true,
        name: 'DEV-EE',
        host: '',
        username: '',
        password: '',
        verify_ssl: false
      }
    })
  };
  applyRegistryCredentialFallbacksForExecution(data);
  assert.equal(data.aap.container_registry_credential.password, 'admin-secret');
  assert.equal(data.aap.container_registry_credential.username, 'admin');
  assert.ok(data.aap.container_registry_credential.host);

  const leftover = {
    aap: aapWithAmbiguousRegistry()
  };
  applyRegistryCredentialFallbacksForExecution(leftover);
  assert.equal(leftover.aap.container_registry_credential.password, OAUTH);
  assert.equal(detectSuspiciousRegistryPassword(leftover.aap).reason, 'matches-oauth');
});

test('run plan issue for Hub EE points at Hub registry password, not General', () => {
  const plan = resolveRunPlan({
    data: {
      aap: aapWithAmbiguousRegistry(),
      environment: 'dev',
      git: { url: 'https://git.example/repo.git' }
    },
    preferredOperation: 'configure-aap',
    registryAck: { acknowledged: false, ackFingerprint: '' }
  });
  const issue = (plan.issues || []).find((i) => i.code === 'registry-credential-ambiguous');
  assert.ok(issue, 'expected registry-credential-ambiguous issue');
  assert.equal(issue.edit.workspace, 'configure-aap');
  assert.equal(issue.edit.tab, 'hub');
  assert.equal(issue.edit.field, 'aap.container_registry_credential.password');
  assert.equal(issue.kind, 'ambiguous');

  const fp = registryCredentialAckFingerprint(aapWithAmbiguousRegistry());
  const cleared = resolveRunPlan({
    data: {
      aap: aapWithAmbiguousRegistry(),
      environment: 'dev',
      git: { url: 'https://git.example/repo.git' }
    },
    preferredOperation: 'configure-aap',
    registryAck: { acknowledged: true, ackFingerprint: fp }
  });
  assert.equal(
    (cleared.issues || []).some((i) => i.code === 'registry-credential-ambiguous'),
    false
  );
});
