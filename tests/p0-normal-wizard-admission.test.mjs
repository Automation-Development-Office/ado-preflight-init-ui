/**
 * P0 regression gate — real POST /api/bootstrap admission for the normal wizard.
 *
 * These tests exercise server execution admission (not helper-only gaps).
 * They start the real server.js on an ephemeral port (never 8080/8099).
 * Ansible / live Contoller are never reached for the rejection cases.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startPreflight } from './helpers/preflightServer.mjs';
import { loadServerFunctions } from './helpers/serverFunctions.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const adoRoot = path.join(root, '../../ado');

const serverFns = loadServerFunctions(['normalizePreflightPayload', 'pruneInactiveComponentApps']);

let server;

before(async () => {
  server = await startPreflight();
});

after(async () => {
  await server?.stop();
});

async function postBootstrap(body) {
  const res = await fetch(`http://127.0.0.1:${server.port}/api/bootstrap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

function wizardPayload(overrides = {}) {
  const {
    aap: aapOver = {},
    git: gitOver = {},
    openshift: openshiftOver = {},
    component_config: componentConfigOver,
    ...rest
  } = overrides;
  return {
    environment: 'dev',
    deployment_mode: 'disconnected',
    domain: 'example.test',
    components: ['openshift'],
    component_apps: { openshift: ['cert_manager'] },
    component_config: {
      cert_manager: { mode: 'idm_acme', update_default_ingress: false },
      ...(componentConfigOver || {})
    },
    aap: {
      enabled: true,
      hostname: 'https://127.0.0.1:9',
      organization: 'DEV',
      project: 'DEV-project',
      inventory: 'DEV',
      version: '27',
      vault_password: 'CANARY-admission-vault',
      oauth_token: 'CANARY-admission-oauth',
      admin_password: '',
      admin_username: '',
      git_url: 'https://git.example.test/bootstrap.git',
      skip_tls_verify: true,
      ...aapOver
    },
    git: {
      auto_push: false,
      skip_tls_verify: true,
      controller_skip_tls_verify: false,
      token: '',
      ...gitOver
    },
    openshift: {
      api_host: 'https://api.example.test:6443',
      token: 'CANARY-admission-ocp',
      apps_domain: 'apps.example.test',
      skip_tls_verify: true,
      ...openshiftOver
    },
    vault: { encrypt: true },
    pre_installs: { install_aap: false, attach_aap_license: false },
    ...rest
  };
}

test('DISPATCH: normal wizard Using AAP + admin credentials only — rejected at server admission', async () => {
  const body = wizardPayload({
    aap: {
      oauth_token: '',
      admin_username: 'admin',
      admin_password: 'CANARY-admission-admin'
    }
  });
  const { status, json } = await postBootstrap(body);
  assert.equal(status, 400);
  assert.match(String(json.error || ''), /AAP OAuth token is required for the normal wizard when Using AAP/i);
  assert.equal(/project_sync_timeout|ansible-playbook|Bootstrap started/i.test(String(json.error || '')), false);
});

test('DISPATCH: normal wizard Using AAP + OAuth — not rejected for Contoller auth', async () => {
  const body = wizardPayload();
  const { status, json } = await postBootstrap(body);
  // May fail later prerequisites (connectivity / git / empty gate), but must not be the OAuth gate.
  const err = String(json.error || json.code || '');
  assert.equal(/AAP OAuth token is required for the normal wizard/i.test(err), false);
  // 202 = accepted into async run; 400/409 = other admission — either is fine if not OAuth auth.
  assert.ok([200, 202, 400, 409].includes(status), `unexpected status ${status}: ${err}`);
});

test('DISPATCH: normal wizard Without AAP — Contoller OAuth not required', async () => {
  const body = wizardPayload({
    aap: {
      enabled: false,
      oauth_token: '',
      admin_password: '',
      vault_password: 'CANARY-admission-vault',
      hostname: '',
      organization: ''
    }
  });
  const { status, json } = await postBootstrap(body);
  const err = String(json.error || '');
  assert.equal(/AAP OAuth token is required for the normal wizard/i.test(err), false);
  assert.ok([200, 202, 400, 409].includes(status), `unexpected status ${status}: ${err}`);
});

test('DISPATCH: Hub EE with OAuth leftover uses admin credentials; ack no longer required', async () => {
  const {
    detectSuspiciousRegistryPassword,
    resolveRegistryAuthentication
  } = await import('../src/aapSharedToken.mjs');
  const token = 'CANARY-shared-token';
  const body = wizardPayload({
    aap: {
      hostname: 'https://hub.example.test',
      oauth_token: token,
      admin_password: 'CANARY-admin-pw',
      admin_username: 'admin',
      hub_push_ee: true,
      container_registry_credential: {
        enabled: true,
        name: 'DEV-EE',
        host: 'hub.example.test',
        username: 'admin',
        password: token
      }
    }
  });
  assert.equal(detectSuspiciousRegistryPassword(body.aap).suspicious, true);
  assert.equal(resolveRegistryAuthentication(body.aap).source, 'admin');
  const admitted = await postBootstrap(body);
  assert.notEqual(admitted.json.code, 'registry-credential-ambiguous');
  assert.notEqual(admitted.json.code, 'registry-credential-unsatisfied');
  assert.equal(JSON.stringify(admitted.json).includes(token), false);
  assert.equal(/AAP OAuth token is required for the normal wizard/i.test(String(admitted.json.error || '')), false);

  // Without admin password, leftover OAuth alone cannot satisfy registry auth.
  const blocked = await postBootstrap(wizardPayload({
    aap: {
      hostname: 'https://hub.example.test',
      oauth_token: token,
      admin_password: '',
      hub_push_ee: true,
      container_registry_credential: {
        enabled: true,
        name: 'DEV-EE',
        host: 'hub.example.test',
        username: 'admin',
        password: token
      }
    }
  }));
  assert.equal(blocked.status, 400);
  assert.equal(blocked.json.code, 'registry-credential-unsatisfied');
  assert.equal(JSON.stringify(blocked.json).includes(token), false);
});

test('DISPATCH: live-shaped leftover registry (host+name+oauth match) does not block cert-manager', async () => {
  // This is the fixture shape that previously false-passed with empty host/name.
  const token = 'CANARY-shared-token';
  const body = wizardPayload({
    aap: {
      oauth_token: token,
      hub_push_ee: false,
      container_registry_credential: {
        enabled: true,
        name: 'DEV-EE',
        host: 'aap-test-aap-test.apps.ocp.prod.example.com',
        username: 'admin',
        password: token,
        verify_ssl: false,
        credential_type: 'Container Registry'
      }
    }
  });
  const { status, json } = await postBootstrap(body);
  assert.notEqual(json.code, 'registry-credential-ambiguous');
  assert.equal(JSON.stringify(json).includes(token), false);
  assert.ok([200, 202, 400, 409].includes(status));
});

test('DISPATCH: normalization-filled registry host/name does not invent a registry requirement', async () => {
  const token = 'CANARY-normalize-registry';
  const raw = wizardPayload({
    aap: {
      oauth_token: token,
      hub_push_ee: false,
      hostname: 'https://controller.example.test',
      organization: 'DEV',
      container_registry_credential: {
        enabled: true,
        name: '',
        host: '',
        username: 'admin',
        password: token
      }
    }
  });
  const normalized = serverFns.normalizePreflightPayload(raw);
  const registry = normalized.aap.container_registry_credential;
  // Normalize may retain or fill host/name; either way must not block without Hub EE.
  assert.equal(normalized.aap.hub_push_ee, false);
  const { status, json } = await postBootstrap(normalized);
  assert.notEqual(json.code, 'registry-credential-ambiguous');
  assert.equal(JSON.stringify(json).includes(token), false);
  assert.ok([200, 202, 400, 409].includes(status));
  // Execution path must strip unused registry secrets (form/saved state is separate).
  void registry;
});

test('DISPATCH: Using AAP with controller_apply requires Contoller hostname at server admission', async () => {
  const body = wizardPayload({
    aap: {
      enabled: true,
      hostname: '',
      oauth_token: 'CANARY-admission-oauth',
      admin_password: 'CANARY-admission-admin',
      vault_password: 'CANARY-admission-vault'
    }
  });
  const res = await postBootstrap(body);
  assert.equal(res.status, 400);
  assert.equal(res.json.code, 'controller-hostname-required');
});

test('DISPATCH: Without AAP does not require Contoller hostname at server admission', async () => {
  const body = wizardPayload({
    aap: {
      enabled: false,
      hostname: '',
      oauth_token: '',
      admin_password: '',
      vault_password: 'CANARY-admission-vault'
    }
  });
  const res = await postBootstrap(body);
  assert.notEqual(res.json.code, 'controller-hostname-required');
  assert.equal(/AAP OAuth token is required for the normal wizard/i.test(String(res.json.error || '')), false);
});

test('PROPAGATION: normalize keeps controller_skip_tls_verify opt-in and never inherits Preflight skip', () => {
  const withPreflightSkipOnly = serverFns.normalizePreflightPayload(wizardPayload({
    git: { skip_tls_verify: true, controller_skip_tls_verify: undefined }
  }));
  assert.equal(withPreflightSkipOnly.git.skip_tls_verify, true);
  assert.equal(withPreflightSkipOnly.git.controller_skip_tls_verify, false);

  const optedIn = serverFns.normalizePreflightPayload(wizardPayload({
    git: { skip_tls_verify: false, controller_skip_tls_verify: true }
  }));
  assert.equal(optedIn.git.skip_tls_verify, false);
  assert.equal(optedIn.git.controller_skip_tls_verify, true);

  const legacyImport = serverFns.normalizePreflightPayload(wizardPayload({
    aap: { version: '26' },
    git: { skip_tls_verify: true }
  }));
  assert.equal(legacyImport.aap.version, '26');
  assert.equal(legacyImport.git.controller_skip_tls_verify, false);
});

test('PROPAGATION: collection vars template reads only git.controller_skip_tls_verify', () => {
  const tpl = readFileSync(
    path.join(adoRoot, 'roles/bootstrap_generate_env_vars/templates/aap_config_vars.yml.j2'),
    'utf8'
  );
  assert.match(tpl, /bootstrap_controller_git_skip_tls_verify:\s*\{\{\s*bootstrap_generate_env_vars_controller_git_skip_tls/);
  assert.match(tpl, /preflight_git\.controller_skip_tls_verify/);
  assert.equal(/\|\s*default\(\s*preflight_git\.skip_tls_verify/.test(tpl), false);

  const envTasks = readFileSync(
    path.join(adoRoot, 'roles/bootstrap_controller/tasks/controller_git_tls_env.yml'),
    'utf8'
  );
  // Merge must combine into existing AWX_TASK_ENV, never replace wholesale with only GIT_SSL_NO_VERIFY.
  assert.match(envTasks, /combine\(\{'GIT_SSL_NO_VERIFY':\s*'true'\}\)/);
  assert.match(envTasks, /bootstrap_controller_awx_task_env/);
  assert.match(envTasks, /will not clear/);
});

test('SCOPE: Configure AAP run_scope still allows admin-only Contoller auth at listRequiredSecretGaps', async () => {
  // Server admission uses resolveAapAuthWorkflow(run_scope.entry). Admin-only is OK for configure-aap.
  const { listRequiredSecretGaps } = await import('../src/preflightSecrets.mjs');
  const gaps = listRequiredSecretGaps({
    aap: {
      enabled: true,
      hostname: 'https://aap.example',
      organization: 'DEV',
      vault_password: 'v',
      oauth_token: '',
      admin_password: 'admin-pass'
    },
    git: { auto_push: false }
  }, { preferredOperation: 'configure-aap' });
  assert.equal(gaps.some((g) => g.path === 'aap.oauth_token'), false);
});
