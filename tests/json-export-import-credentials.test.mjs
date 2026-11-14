/**
 * JSON Download/Upload credential round-trip (Git PAT and peers).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyImportedCredentialPipeline,
  assertWithSecretsExportRetains,
  assertWithoutSecretsExportIsRedacted,
  buildJsonExportPayload,
  classifyCredentialLeaf,
  gitPatRequiredGaps,
  JSON_DOWNLOAD_MENU_ORDER,
  JSON_EXPORT_WITH_SECRETS_CONFIRM
} from '../src/preflightJsonCredentials.mjs';
import {
  hasConfiguredSecret,
  listRequiredSecretGaps,
  stripSecretsForBrowserPersistence
} from '../src/preflightSecrets.mjs';
import { credentialReviewStatuses } from '../src/preflightSecrets.mjs';

const PAT = 'glpat-ROUNDTRIP-SECRET-VALUE';
const OCP = 'sha256~OCP-ROUNDTRIP';

function liveConfig(overrides = {}) {
  return {
    environment: 'dev',
    domain: 'dev.rhlab',
    aap: {
      enabled: false,
      admin_password: 'admin-secret',
      vault_password: 'vault-secret',
      git_url: 'https://gitlab.example/group/repo.git',
      version: '27'
    },
    git: {
      token: PAT,
      auto_push: true,
      skip_tls_verify: true,
      url: 'https://gitlab.example/group/repo.git'
    },
    openshift: {
      api_host: 'https://api.ocp-dev.dev.rhlab:6443',
      token: OCP
    },
    pre_installs: { install_aap: true, aap: { install_target: 'openshift' } },
    component_config: {
      aap: {
        namespace: 'aap-chad',
        storage: 'nfs-csi',
        install_controller: true,
        install_hub: true,
        hub_storage_type: 'file'
      }
    },
    components: [],
    ...overrides
  };
}

const emptyDefaults = {
  git: { token: '', auto_push: true, skip_tls_verify: true },
  aap: { admin_password: '', vault_password: '', oauth_token: '' },
  openshift: { token: '', api_host: '' }
};

test('menu order puts With Secrets first', () => {
  assert.equal(JSON_DOWNLOAD_MENU_ORDER[0].includeSecrets, true);
  assert.equal(JSON_DOWNLOAD_MENU_ORDER[1].includeSecrets, false);
  assert.match(JSON_DOWNLOAD_MENU_ORDER[0].label, /With Secrets/);
  assert.match(JSON_DOWNLOAD_MENU_ORDER[1].label, /Without Secrets/);
  assert.match(JSON_EXPORT_WITH_SECRETS_CONFIRM, /plaintext credentials/i);
});

test('1. Export With Secrets keeps live Git PAT and OpenShift token', () => {
  const live = liveConfig();
  const exported = buildJsonExportPayload(live, { includeSecrets: true });
  assert.equal(exported.git.token, PAT);
  assert.equal(exported.openshift.token, OCP);
  assert.equal(exported.aap.admin_password, 'admin-secret');
  assert.notEqual(exported._scrubbed, true);
  const check = assertWithSecretsExportRetains(live, exported);
  assert.equal(check.ok, true, `missing ${check.missing.join(',')}`);
  // Live form must not be mutated by export snapshotting.
  assert.equal(live.git.token, PAT);
});

test('2. Import JSON containing a real PAT restores in-memory credentials', () => {
  const live = liveConfig();
  const exported = buildJsonExportPayload(live, { includeSecrets: true });
  const { data, summary, gitToken } = applyImportedCredentialPipeline({
    defaults: emptyDefaults,
    normalized: exported,
    liveBefore: {},
    rawImported: exported
  });
  assert.equal(gitToken, 'live');
  assert.equal(data.git.token, PAT);
  assert.equal(data.openshift.token, OCP);
  assert.equal(summary.kind, 'full-secrets');
  assert.equal(summary.gitPatRestored, true);
  assert.equal(gitPatRequiredGaps(data, 'install-aap').length, 0);
  const rows = credentialReviewStatuses(data, { preferredOperation: 'install-aap' });
  assert.equal(rows.find((r) => r.id === 'git.token').status, 'available');
  // Never leak the PAT into the summary message.
  assert.doesNotMatch(JSON.stringify(summary), new RegExp(PAT));
});

test('3. Export Without Secrets redacts credentials', () => {
  const exported = buildJsonExportPayload(liveConfig(), { includeSecrets: false });
  assert.equal(exported.git.token, '[redacted]');
  assert.equal(exported.openshift.token, '[redacted]');
  assert.equal(exported._scrubbed, true);
  const check = assertWithoutSecretsExportIsRedacted(exported);
  assert.equal(check.ok, true);
  assert.equal(classifyCredentialLeaf(exported.git, 'token'), 'redacted');
});

test('4. Import redacted JSON with existing live PAT preserves it', () => {
  const live = liveConfig();
  const redacted = buildJsonExportPayload(live, { includeSecrets: false });
  const { data, gitToken, summary } = applyImportedCredentialPipeline({
    defaults: emptyDefaults,
    normalized: redacted,
    liveBefore: live,
    rawImported: redacted
  });
  assert.equal(gitToken, 'preserved');
  assert.equal(data.git.token, PAT);
  assert.equal(data.openshift.token, OCP);
  assert.equal(summary.kind, 'redacted');
  assert.ok(summary.preservedCount >= 1);
  assert.equal(gitPatRequiredGaps(data, 'install-aap').length, 0);
});

test('5. Import redacted JSON without live PAT requires re-entry when auto_push on', () => {
  const redacted = buildJsonExportPayload(liveConfig(), { includeSecrets: false });
  const { data, gitToken, summary } = applyImportedCredentialPipeline({
    defaults: emptyDefaults,
    normalized: redacted,
    liveBefore: {},
    rawImported: redacted
  });
  assert.equal(gitToken, 'empty');
  assert.equal(hasConfiguredSecret(data.git.token), false);
  assert.equal(summary.kind, 'redacted');
  assert.equal(summary.gitPatNeedsReentry, true);
  assert.match(summary.message, /Git PAT|auto-push|With Secrets/i);
  assert.ok(gitPatRequiredGaps(data, 'install-aap').length >= 1);
  assert.ok(
    listRequiredSecretGaps(data, { preferredOperation: 'install-aap' })
      .some((g) => g.path === 'git.token')
  );
});

test('6. Download then upload Without Secrets while live PAT still present preserves PAT', () => {
  // Simulates: export redacted, immediately re-import without navigation clearing memory.
  const live = liveConfig();
  const file = buildJsonExportPayload(live, { includeSecrets: false });
  const { data } = applyImportedCredentialPipeline({
    defaults: emptyDefaults,
    normalized: file,
    liveBefore: live,
    rawImported: file
  });
  assert.equal(data.git.token, PAT);
});

test('7. After browser-draft strip, redacted import cannot invent a PAT', () => {
  const live = liveConfig();
  const stripped = stripSecretsForBrowserPersistence(live);
  assert.equal(stripped.git.token, '');
  const file = buildJsonExportPayload(live, { includeSecrets: false });
  const { data, summary } = applyImportedCredentialPipeline({
    defaults: emptyDefaults,
    normalized: file,
    liveBefore: stripped,
    rawImported: file
  });
  assert.equal(hasConfiguredSecret(data.git.token), false);
  assert.equal(summary.gitPatNeedsReentry, true);
});

test('7b. With Secrets file restores PAT after browser-draft strip (fresh session backup)', () => {
  const live = liveConfig();
  const stripped = stripSecretsForBrowserPersistence(live);
  const file = buildJsonExportPayload(live, { includeSecrets: true });
  const { data, gitToken } = applyImportedCredentialPipeline({
    defaults: emptyDefaults,
    normalized: file,
    liveBefore: stripped,
    rawImported: file
  });
  assert.equal(gitToken, 'live');
  assert.equal(data.git.token, PAT);
});

test('8. Install AAP ownership flags survive credential pipeline', () => {
  const live = liveConfig();
  const file = buildJsonExportPayload(live, { includeSecrets: true });
  const { data } = applyImportedCredentialPipeline({
    defaults: emptyDefaults,
    normalized: file,
    liveBefore: {},
    rawImported: file
  });
  assert.equal(data.pre_installs.install_aap, true);
  assert.equal(data.environment, 'dev');
  assert.equal(data.component_config.aap.install_hub, true);
});

test('9. Other credentials round-trip With Secrets; omitted PAT key preserves live', () => {
  const live = liveConfig();
  const file = buildJsonExportPayload(live, { includeSecrets: true });
  delete file.git.token;
  const { data, gitToken } = applyImportedCredentialPipeline({
    defaults: emptyDefaults,
    normalized: file,
    liveBefore: live,
    rawImported: file
  });
  assert.equal(gitToken, 'preserved');
  assert.equal(data.git.token, PAT);
  assert.equal(data.aap.vault_password, 'vault-secret');
});

test('10. No secrets in ordinary export or browser storage strip', () => {
  const live = liveConfig();
  const safe = buildJsonExportPayload(live, { includeSecrets: false });
  const blob = JSON.stringify(safe);
  assert.doesNotMatch(blob, new RegExp(PAT));
  assert.doesNotMatch(blob, new RegExp(OCP.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  const draft = stripSecretsForBrowserPersistence(live);
  assert.equal(draft.git.token, '');
  assert.equal(draft.openshift.token, '');
  assert.doesNotMatch(JSON.stringify(draft), new RegExp(PAT));
});

test('App wires With Secrets first, confirm, liveBefore from resolveLiveFormSource', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const app = readFileSync(join(root, 'src/App.jsx'), 'utf8');
  assert.match(app, /Download JSON — With Secrets/);
  assert.match(app, /Download JSON — Without Secrets/);
  assert.match(app, /JSON_EXPORT_WITH_SECRETS_CONFIRM/);
  assert.match(app, /applyImportedCredentialPipeline/);
  assert.match(app, /resolveLiveFormSource\(\{\s*quickAction: quickActionRef\.current/);
  const withIdx = app.indexOf('Download JSON — With Secrets');
  const withoutIdx = app.indexOf('Download JSON — Without Secrets');
  assert.ok(withIdx > 0 && withoutIdx > withIdx);
});
