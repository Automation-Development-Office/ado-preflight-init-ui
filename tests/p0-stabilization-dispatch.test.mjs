/**
 * P0-D: Stabilization regression — dispatch admission, generated config signals,
 * and workflow scope boundaries (not review-only).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listRequiredSecretGaps } from '../src/preflightSecrets.mjs';
import { resolveRunPlan, ACTION_IDS } from '../src/runPlan.mjs';
import { wizardPlatformConfigGaps } from '../src/wizardArchitecture.mjs';
import { applyImportedGitFlags } from '../git-tls.js';
import {
  AAP_AUTH_WORKFLOW,
  aapControllerAuthConfigured,
  resolveAapAuthWorkflow
} from '../src/aapControllerAuth.mjs';
import { detectSuspiciousRegistryPassword } from '../src/aapSharedToken.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));

function basePayload(overrides = {}) {
  return {
    environment: 'dev',
    deployment_mode: 'disconnected',
    aap: {
      enabled: true,
      hostname: 'https://aap.example',
      organization: 'DEV',
      project: 'DEV-project',
      inventory: 'DEV',
      version: '27',
      vault_password: 'vault-pass',
      oauth_token: 'oauth-token',
      admin_password: '',
      skip_tls_verify: true,
      ...(overrides.aap || {})
    },
    git: {
      auto_push: true,
      skip_tls_verify: true,
      controller_skip_tls_verify: false,
      token: 'glpat-test',
      ...(overrides.git || {})
    },
    openshift: {
      api_host: 'https://api.example:6443',
      token: 'sha256~token',
      apps_domain: 'apps.example',
      skip_tls_verify: true,
      ...(overrides.openshift || {})
    },
    components: ['openshift'],
    component_apps: { openshift: ['cert_manager'] },
    component_config: {
      cert_manager: { mode: 'idm_acme', update_default_ingress: false },
      ...(overrides.component_config || {})
    },
    ...overrides
  };
}

test('1. Normal wizard Using AAP with OAuth is admitted by secret gaps', () => {
  const gaps = listRequiredSecretGaps(basePayload(), { preferredOperation: null });
  assert.equal(gaps.some((g) => g.path === 'aap.oauth_token'), false);
  assert.equal(
    aapControllerAuthConfigured(basePayload().aap, { workflow: AAP_AUTH_WORKFLOW.NORMAL_AAP }),
    true
  );
});

test('2. Normal wizard Using AAP with administrator credentials only is rejected', () => {
  const payload = basePayload({
    aap: { oauth_token: '', admin_password: 'admin-pass', admin_username: 'admin' }
  });
  const gaps = listRequiredSecretGaps(payload, { preferredOperation: null });
  assert.ok(gaps.some((g) => g.path === 'aap.oauth_token'));
  assert.equal(
    aapControllerAuthConfigured(payload.aap, { workflow: AAP_AUTH_WORKFLOW.NORMAL_AAP }),
    false
  );
  const platformGaps = wizardPlatformConfigGaps(payload, { aapAuthWorkflow: 'normal-aap' });
  assert.ok(platformGaps.includes('AAP OAuth token'));
});

test('3. Normal wizard Without AAP requires no Contoller auth', () => {
  const payload = basePayload({ aap: { enabled: false, vault_password: 'vault', oauth_token: '', admin_password: '' } });
  const gaps = listRequiredSecretGaps(payload, { preferredOperation: null });
  assert.equal(gaps.some((g) => String(g.path || '').startsWith('aap.') && g.path !== 'aap.vault_password'), false);
  assert.equal(resolveAapAuthWorkflow({ data: payload }), AAP_AUTH_WORKFLOW.WITHOUT_AAP);
});

test('4. OpenShift cert-manager / IDM ACME remains in effective run plan', () => {
  const plan = resolveRunPlan({
    data: basePayload(),
    scope: { mode: 'wizard', entry: null, includeActions: [], excludeActions: [] },
    selection: 'strict'
  });
  const ids = plan.included.map((op) => op.id);
  assert.ok(ids.some((id) => id.includes('cert_manager') || id.includes('openshift')));
  assert.equal(plan.effectiveData?.component_config?.cert_manager?.mode, 'idm_acme');
});

test('5. Connected and disconnected modes preserve deployment_mode on effective data', () => {
  for (const mode of ['connected', 'disconnected']) {
    const plan = resolveRunPlan({
      data: basePayload({ deployment_mode: mode }),
      scope: { mode: 'wizard' },
      selection: 'strict'
    });
    assert.equal(plan.effectiveData.deployment_mode, mode);
  }
});

test('6–8. Preflight Git TLS and Controller Git TLS stay independent in payload + import', () => {
  const payload = basePayload({
    git: { skip_tls_verify: true, controller_skip_tls_verify: false, auto_push: true, token: 'x' }
  });
  assert.equal(payload.git.skip_tls_verify, true);
  assert.equal(payload.git.controller_skip_tls_verify, false);

  const imported = applyImportedGitFlags(
    { skip_tls_verify: true, auto_push: true },
    { skip_tls_verify: true, auto_push: true }
  );
  assert.equal(imported.controller_skip_tls_verify, false);

  const optedIn = applyImportedGitFlags(
    {},
    { skip_tls_verify: true, controller_skip_tls_verify: true }
  );
  assert.equal(optedIn.controller_skip_tls_verify, true);
});

test('10. Configure AAP focused scope uses configure-aap auth workflow', () => {
  assert.equal(
    resolveAapAuthWorkflow({
      data: basePayload(),
      runScope: { mode: 'quick-only', entry: 'configure-aap' }
    }),
    AAP_AUTH_WORKFLOW.CONFIGURE_AAP
  );
  const gaps = listRequiredSecretGaps(
    basePayload({ aap: { oauth_token: '', admin_password: 'admin-pass' } }),
    { preferredOperation: 'configure-aap' }
  );
  assert.equal(gaps.some((g) => g.path === 'aap.oauth_token'), false);
});

test('11. Install AAP requires admin password, not OAuth', () => {
  const gaps = listRequiredSecretGaps(
    {
      aap: { enabled: true, vault_password: 'v', admin_password: '', oauth_token: 'tok' },
      git: { auto_push: false },
      pre_installs: { install_aap: true },
      openshift: { api_host: 'https://api', token: 't' }
    },
    { preferredOperation: 'install-aap' }
  );
  assert.ok(gaps.some((g) => g.path === 'aap.admin_password'));
});

test('14. Legacy import stale AAP version + registry suspicion stay detectable', () => {
  const legacy = basePayload({
    aap: {
      version: '26',
      oauth_token: 'same-token',
      galaxy_hub_token: 'same-token',
      container_registry_credential: {
        enabled: true,
        name: 'DEV-EE',
        host: 'hub.example',
        username: '',
        password: 'same-token'
      }
    }
  });
  assert.equal(legacy.aap.version, '26');
  const suspicious = detectSuspiciousRegistryPassword(legacy.aap);
  assert.equal(suspicious.suspicious, true);
  assert.equal(JSON.stringify(suspicious).includes('same-token'), false);
});

test('16. Switching Configure AAP vs normal wizard does not leak admin-as-auth into normal', () => {
  const withAdmin = basePayload({
    aap: { oauth_token: '', admin_password: 'admin-pass', admin_username: 'admin' }
  });
  assert.equal(
    aapControllerAuthConfigured(withAdmin.aap, {
      workflow: resolveAapAuthWorkflow({
        data: withAdmin,
        runScope: { mode: 'quick-only', entry: 'configure-aap' }
      })
    }),
    true
  );
  assert.equal(
    aapControllerAuthConfigured(withAdmin.aap, {
      workflow: resolveAapAuthWorkflow({ data: withAdmin })
    }),
    false
  );
});

test('server admission source requires OAuth for normal wizard and Controller Git TLS extra-var', () => {
  const serverSrc = readFileSync(path.join(root, '../server.js'), 'utf8');
  assert.match(serverSrc, /AAP OAuth token is required for the normal wizard when Using AAP/);
  assert.match(serverSrc, /registry-credential-unsatisfied/);
  assert.match(serverSrc, /bootstrap_controller_git_skip_tls_verify=/);
  assert.match(serverSrc, /require_oauth/);
  // Ensure Contoller apply still listed for wizard paths that need it.
  assert.equal(ACTION_IDS.controllerApply.includes('aap.'), true);
});
