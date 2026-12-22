import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  bootstrapExecutionFingerprint,
  describeFingerprintChanges,
  isBootstrapRunStaleForForm
} from '../src/bootstrapConfigIdentity.mjs';
import {
  buildAcceptedRunSnapshot,
  configurationFingerprintDigest
} from '../src/bootstrapRunState.mjs';

const submitted = {
  environment: 'prod',
  domain: 'example.com',
  components: [],
  pre_installs: { install_aap: true },
  aap: { enabled: false, git_branch: 'main' },
  git: {},
  openshift: { api_host: 'https://api.example.com:6443', apps_domain: 'apps.example.com' }
};

// What server.js does to the same body before it builds the run snapshot:
// fills Git defaults (auto_push) and AAP defaults.
const normalized = {
  ...submitted,
  git: { auto_push: true, vars_only: false },
  aap: { ...submitted.aap, standalone_run: true, hub_update_collection_only: true }
};

test('the server run digest equals the browser form digest even after normalization', () => {
  assert.notEqual(
    configurationFingerprintDigest(normalized),
    configurationFingerprintDigest(submitted),
    'precondition: normalization changes the fingerprint'
  );
  const snapshot = buildAcceptedRunSnapshot({ data: normalized, submittedData: submitted });
  assert.equal(snapshot.fingerprintDigest, configurationFingerprintDigest(submitted));
  assert.equal(
    isBootstrapRunStaleForForm({ formData: submitted, runFingerprintDigest: snapshot.fingerprintDigest }),
    false,
    'an untouched form must not show "Configuration changed"'
  );
  assert.deepEqual(snapshot.fingerprint, bootstrapExecutionFingerprint(submitted));
});

test('without submittedData the snapshot still fingerprints the data it is given', () => {
  const snapshot = buildAcceptedRunSnapshot({ data: normalized });
  assert.equal(snapshot.fingerprintDigest, configurationFingerprintDigest(normalized));
});

test('a real edit is still detected', () => {
  const snapshot = buildAcceptedRunSnapshot({ data: normalized, submittedData: submitted });
  const edited = { ...submitted, openshift: { ...submitted.openshift, apps_domain: 'apps.other.example' } };
  assert.equal(
    isBootstrapRunStaleForForm({ formData: edited, runFingerprintDigest: snapshot.fingerprintDigest }),
    true
  );
});

test('describeFingerprintChanges names the field that changed', () => {
  const run = bootstrapExecutionFingerprint(submitted);
  const edited = {
    ...submitted,
    openshift: { ...submitted.openshift, apps_domain: 'apps.other.example' },
    git: { auto_push: true }
  };
  const changes = describeFingerprintChanges({ runFingerprint: run, formData: edited });
  const byKey = Object.fromEntries(changes.map((c) => [c.key, c]));
  assert.equal(byKey.ocp_apps_domain.label, 'OpenShift apps domain');
  assert.equal(byKey.ocp_apps_domain.was, 'apps.example.com');
  assert.equal(byKey.ocp_apps_domain.now, 'apps.other.example');
  assert.equal(byKey.git_auto_push.was, 'off');
  assert.equal(byKey.git_auto_push.now, 'on');
  assert.deepEqual(describeFingerprintChanges({ runFingerprint: run, formData: submitted }), []);
  assert.deepEqual(describeFingerprintChanges({ runFingerprint: null, formData: submitted }), []);
});

test('secrets show as set / not set, never as values', () => {
  const run = bootstrapExecutionFingerprint({ ...submitted, git: { token: '' } });
  const changes = describeFingerprintChanges({
    runFingerprint: run,
    formData: { ...submitted, git: { token: 'ghp_supersecretvalue' } }
  });
  const token = changes.find((c) => c.key === 'git_token_set');
  assert.equal(token.was, 'not set');
  assert.equal(token.now, 'set');
  assert.ok(!JSON.stringify(changes).includes('supersecret'));
});

test('a replaced secret is reported without the secret value', () => {
  const runForm = { ...submitted, git: { token: 'ghp_oldsecretvalue' } };
  const changes = describeFingerprintChanges({
    runFingerprint: bootstrapExecutionFingerprint(runForm),
    formData: { ...submitted, git: { token: 'ghp_newsecretvalue' } },
    runFingerprintDigest: configurationFingerprintDigest(runForm),
    sessionPayload: runForm
  });
  assert.equal(changes.some((c) => c.key === 'execution_identity'), true);
  assert.ok(!JSON.stringify(changes).includes('oldsecret'));
  assert.ok(!JSON.stringify(changes).includes('newsecret'));
});

test('server fingerprints the submitted body and the banner lists what changed', () => {
  const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(server, /buildAcceptedRunSnapshot\(\{\s*data,\s*submittedData: body,/);
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /fingerprint: bootstrapExecutionFingerprint\(startPayload\)/);
  assert.match(app, /describeFingerprintChanges\(\{/);
  // The compact previous-run note lists what changed, in words, behind "View changes".
  assert.match(app, /readableChanges\(describeFingerprintChanges\(/);
  assert.match(fs.readFileSync(new URL('../src/PriorRunNotice.jsx', import.meta.url), 'utf8'), /data-testid="prior-run-changes"/);
});
