import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOOTSTRAP_STATUS,
  configurationFingerprintDigest,
  emptyBootstrapPayloadRejection,
  buildAcceptedRunSnapshot,
  preflightDebugMissingMessage,
  reconcileBootstrapUiStatus,
  formatElapsedMs,
  lastEventLineFrom,
  nonSecretConfigurationFingerprint
} from '../src/bootstrapRunState.mjs';
import { preparePayloadForExecution, exportPreflightPayload,
  cloneLivePayloadForVaultEncrypt
} from '../src/preflightSecrets.mjs';
import { markWorkflowRows } from '../src/controllerWorkflowCatalog.mjs';

const SAMPLE = {
  environment: 'dev',
  domain: 'example.com',
  components: ['openshift'],
  platform: ['openshift'],
  component_apps: { openshift: ['grafana'], rhel: [], patching: [], aws: [], provision: [], satellite: [] },
  selected_component_apps: ['grafana'],
  aap: {
    enabled: true,
    hostname: 'https://aap.example.com',
    git_url: 'https://git.example.com/org/repo.git',
    vault_password: 'vault-secret',
    oauth_token: 'oauth-secret-token'
  },
  git: { token: 'glpat-secret-token', auto_push: false },
  openshift: { token: 'sha256~ocp-secret' }
};

test('public fingerprint digest does not change with secret values and does not echo them', () => {
  const a = configurationFingerprintDigest(SAMPLE);
  const b = configurationFingerprintDigest({
    ...SAMPLE,
    aap: { ...SAMPLE.aap, vault_password: 'different-vault', oauth_token: 'different-oauth' },
    git: { ...SAMPLE.git, token: 'different-git' }
  });
  assert.equal(a, b);
  assert.match(a, /^[a-f0-9]{64}$/);
  assert.doesNotMatch(a, /vault-secret|oauth-secret|glpat-secret|ocp-secret/);
  const fp = nonSecretConfigurationFingerprint(SAMPLE);
  assert.equal(fp.vault_set, true);
  assert.equal(fp.oauth_set, true);
  assert.doesNotMatch(JSON.stringify(fp), /vault-secret|oauth-secret|glpat-secret|ocp-secret/);
});

test('fingerprint changes when components change', () => {
  const a = configurationFingerprintDigest(SAMPLE);
  const b = configurationFingerprintDigest({
    ...SAMPLE,
    component_apps: { ...SAMPLE.component_apps, openshift: ['quay'] },
    selected_component_apps: ['quay']
  });
  assert.notEqual(a, b);
});

test('empty {} payload is rejected', () => {
  const r = emptyBootstrapPayloadRejection({});
  assert.ok(r);
  assert.match(r.error, /empty/i);
});

test('payload with no components is rejected (non-standalone)', () => {
  const r = emptyBootstrapPayloadRejection({
    environment: 'dev',
    aap: { vault_password: 'x', git_url: 'https://git.example.com/r.git' },
    components: [],
    platform: [],
    component_apps: { openshift: [] }
  });
  assert.ok(r);
  assert.match(r.error, /incomplete|components/i);
});

test('standalone hub-only with empty components is allowed by empty check', () => {
  const r = emptyBootstrapPayloadRejection({
    environment: 'dev',
    aap: { standalone_run: true, hub_update_collection_only: true },
    components: []
  });
  assert.equal(r, null);
});

test('license-only attach with empty components is allowed by empty check', () => {
  const r = emptyBootstrapPayloadRejection({
    environment: 'dev',
    aap: { enabled: true, hostname: 'https://aap.example' },
    pre_installs: { attach_aap_license: true, install_aap: false },
    components: [],
    platform: []
  });
  assert.equal(r, null);
});

test('focused Hub publish flags with empty components are allowed (planner ACTION_DEFS)', () => {
  const r = emptyBootstrapPayloadRejection({
    environment: 'dev',
    aap: {
      enabled: true,
      hostname: 'https://aap.example',
      standalone_run: false,
      hub_update_collection_only: false,
      hub_publish_ado_collection: true,
      hub_publish_preflight_collections: true,
      hub_push_ee: true
    },
    components: [],
    platform: [],
    component_apps: { openshift: [], satellite: [] }
  });
  assert.equal(r, null);
});

test('focused Galaxy setup with empty components is allowed', () => {
  const r = emptyBootstrapPayloadRejection({
    environment: 'dev',
    aap: {
      enabled: true,
      galaxy_setup_enabled: true,
      standalone_run: false
    },
    components: []
  });
  assert.equal(r, null);
});

test('focused gateway auth with empty components is allowed', () => {
  const r = emptyBootstrapPayloadRejection({
    environment: 'dev',
    aap: {
      enabled: true,
      auth: { keycloak_oidc: { enabled: true, client_id: 'preflight' } },
      standalone_run: false
    },
    components: []
  });
  assert.equal(r, null);
});

test('focused run_scope.includeActions (controller_apply) with empty components is allowed', () => {
  const r = emptyBootstrapPayloadRejection({
    environment: 'dev',
    aap: { enabled: true, standalone_run: false },
    components: [],
    run_scope: {
      mode: 'quick-only',
      entry: 'configure-aap',
      includeActions: ['aap.controller_apply']
    }
  });
  assert.equal(r, null);
});

test('accepted run snapshot has runId and fingerprint, no secrets', () => {
  const snap = buildAcceptedRunSnapshot({ data: SAMPLE, mode: 'bootstrap' });
  assert.match(snap.runId, /^run-/);
  assert.equal(snap.status, BOOTSTRAP_STATUS.running);
  assert.equal(snap.fingerprintDigest, configurationFingerprintDigest(SAMPLE));
  assert.deepEqual(snap.selectedComponents, ['openshift']);
  const json = JSON.stringify(snap);
  assert.doesNotMatch(json, /vault-secret|oauth-secret|glpat-secret|ocp-secret/);
});

test('preflight debug missing message must not claim Ansible received {}', () => {
  const msg = preflightDebugMissingMessage({ preflightPath: '/workspace/x.json', runId: '' });
  assert.match(msg, /not evidence that Ansible received \{\}/i);
  assert.doesNotMatch(msg.trim().split('\n').pop() || '', /^\{}$/);
  assert.ok(!msg.includes('"aap"'));
});

test('UI running + API idle => interrupted, not failed', () => {
  const r = reconcileBootstrapUiStatus({
    uiStatus: BOOTSTRAP_STATUS.running,
    apiStatus: BOOTSTRAP_STATUS.idle,
    apiRunning: false
  });
  assert.equal(r.status, BOOTSTRAP_STATUS.interrupted);
  assert.match(r.message, /Interrupted/i);
  assert.match(r.message, /run state lost/i);
  assert.doesNotMatch(r.message, /Bootstrap Failed/i);
});

test('empty logs while API running stays running with optional stall warning', () => {
  const now = Date.now();
  const quiet = reconcileBootstrapUiStatus({
    uiStatus: BOOTSTRAP_STATUS.running,
    apiStatus: BOOTSTRAP_STATUS.running,
    apiRunning: true,
    lastEventAt: now - 130_000,
    now,
    stallWarnMs: 120_000,
    lastEventLine: 'Reading collection versions'
  });
  assert.equal(quiet.status, BOOTSTRAP_STATUS.running);
  assert.match(quiet.stallWarning, /No new Bootstrap events/i);
  assert.match(quiet.stallWarning, /not an automatic failure/i);

  const fresh = reconcileBootstrapUiStatus({
    uiStatus: BOOTSTRAP_STATUS.running,
    apiRunning: true,
    lastEventAt: now - 5_000,
    now,
    stallWarnMs: 120_000
  });
  assert.equal(fresh.status, BOOTSTRAP_STATUS.running);
  assert.equal(fresh.stallWarning, '');
});

test('Ansible log activity prevents stall warning when Bootstrap events are quiet', () => {
  const now = Date.now();
  const active = reconcileBootstrapUiStatus({
    uiStatus: BOOTSTRAP_STATUS.running,
    apiRunning: true,
    lastEventAt: now - 200_000,
    lastLogAt: now - 3_000,
    now,
    stallWarnMs: 120_000,
    lastEventLine: 'Starting Ansible'
  });
  assert.equal(active.status, BOOTSTRAP_STATUS.running);
  assert.equal(active.stallWarning, '');

  const bothQuiet = reconcileBootstrapUiStatus({
    uiStatus: BOOTSTRAP_STATUS.running,
    apiRunning: true,
    lastEventAt: now - 200_000,
    lastLogAt: now - 180_000,
    now,
    stallWarnMs: 120_000
  });
  assert.match(bothQuiet.stallWarning, /Ansible log activity|Bootstrap events/i);
});

test('formatElapsedMs and lastEventLineFrom helpers', () => {
  assert.equal(formatElapsedMs(1_000, 1_000 + 45_000), '45s');
  assert.equal(formatElapsedMs(1_000, 1_000 + 125_000), '2m 5s');
  assert.equal(lastEventLineFrom('a\n\nb\n'), 'b');
});

test('Step 5 → execution payload preserves components and credentials', () => {
  const step5 = SAMPLE;
  const step6 = preparePayloadForExecution(step5);
  assert.deepEqual(step6.components, step5.components);
  assert.deepEqual(step6.component_apps.openshift, ['grafana']);
  assert.equal(step6.aap.oauth_token, 'oauth-secret-token');
  assert.equal(step6.git.token, 'glpat-secret-token');
  assert.equal(
    configurationFingerprintDigest(step5),
    configurationFingerprintDigest(step6)
  );
});

test('full Download JSON keeps secrets; redacted scrubs — no confirm required by helpers', () => {
  const full = cloneLivePayloadForVaultEncrypt(SAMPLE);
  const redacted = exportPreflightPayload(SAMPLE, { includeSecrets: false });
  assert.equal(full.aap.oauth_token, 'oauth-secret-token');
  assert.equal(redacted.aap.oauth_token, '[redacted]');
  assert.equal(full.git.token, 'glpat-secret-token');
  assert.equal(redacted.git.token, '[redacted]');
});

test('markWorkflowRows: empty logs stay 0%; activity advances without inventing mid %', () => {
  const base = [
    { id: 'bs-preflight', label: 'Write preflight', kind: 'bootstrap', expected: 1 },
    { id: 'bs-env', label: 'Generate env vars', kind: 'bootstrap', expected: 3 }
  ];
  const idle = markWorkflowRows(base, '', 'running');
  assert.ok(idle.every((r) => r.percent === 0 && r.state === 'pending'));

  const active = markWorkflowRows(base, 'Writing preflight JSON ado-preflight-dev.json\nok: [localhost]', 'running');
  const write = active.find((r) => r.id === 'bs-preflight');
  assert.ok(write);
  assert.ok(write.state === 'running' || write.state === 'done');
  assert.ok(write.percent > 0);
});

test('Install OpenShift is install-only work: the empty-payload check accepts it (Review already did)', () => {
  const body = {
    environment: 'prod',
    components: [],
    platform: [],
    pre_installs: { install_aap: false, openshift_agent_enabled: true, openshift_agent_flag: true },
    aap: { enabled: false }
  };
  assert.equal(emptyBootstrapPayloadRejection(body), null);
  // Still rejected when nothing at all is selected, and the message names both installs.
  const none = emptyBootstrapPayloadRejection({
    environment: 'prod',
    components: [],
    pre_installs: { install_aap: false, openshift_agent_enabled: false }
  });
  assert.match(none.error, /Install AAP.*license attach.*Install OpenShift|Install AAP, license attach, or Install OpenShift/i);
});
