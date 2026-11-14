/**
 * Generate Only + Apply separation regressions.
 * Proves Generate Only cannot push/apply/sync/launch, and Apply guards refuse
 * stale candidates / dry-run Contoller mutation by default.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

const {
  deriveScaffoldingFlags,
  deriveGenerateOnlyScaffoldingFlags,
  deriveApplyOnlyScaffoldingFlags,
  prepareGenerateOnlyPayload,
  generateOnlyExecutionBlockers,
  applyOnlyExecutionBlockers,
  isGenerationOnlySafe,
  recommendNextWorkflowAction,
  GENERATE_ONLY_RESULT_LABEL
} = await import('../src/bootstrapSafety.mjs');
const {
  buildGenerationArtifact,
  validateArtifactContinuity
} = await import('../src/artifactContinuity.mjs');

function phaseALivePayload() {
  return {
    aap: {
      enabled: true,
      hostname: 'https://aap.example.invalid',
      organization: 'DEV',
      project: 'DEV-project',
      vault_password: 'vault-test',
      git_url: 'https://gitlab.example.invalid/bootstrap-sample.git',
      git_branch: 'summit-connect'
    },
    git: {
      auto_push: true,
      vars_only: false,
      token: 'x',
      url: 'https://gitlab.example.invalid/bootstrap-sample.git',
      branch: 'summit-connect'
    },
    components: ['provision', 'patching', 'satellite'],
    environment: 'dev'
  };
}

test('Generate Only forces Contoller apply and Git push off while keeping Using AAP generate', () => {
  const prepared = prepareGenerateOnlyPayload(phaseALivePayload());
  assert.equal(prepared.safe, true, prepared.blockers.join('; '));
  assert.equal(prepared.mode, 'generate_only');
  assert.equal(prepared.label, GENERATE_ONLY_RESULT_LABEL);
  assert.equal(prepared.data.git.auto_push, false);
  assert.equal(prepared.data.aap.enabled, true);
  assert.equal(prepared.data.aap.git_url, 'https://gitlab.example.invalid/bootstrap-sample.git');
  assert.equal(prepared.syntheticVault, false);
  assert.equal(prepared.data.aap.vault_password, 'vault-test');

  const flags = prepared.scaffoldingFlags;
  assert.equal(flags.generate_playbooks, true);
  assert.equal(flags.generate_aap_configs, true);
  assert.equal(flags.apply_aap_configs, false);
  assert.equal(flags.bootstrap_apply_aap_configs, false);
  assert.equal(flags.bootstrap_controller_apply_aap_configs, false);
  assert.equal(flags.generate_playbook_repo_git_push, false);
  assert.equal(flags.autoGitPush, false);
  assert.deepEqual(generateOnlyExecutionBlockers(flags), []);
  assert.equal(isGenerationOnlySafe(prepared.data, { simulation: true }), true);
});

test('Generate Only rejects missing vault (no synthetic secret for publishable path)', () => {
  const raw = phaseALivePayload();
  delete raw.aap.vault_password;
  const prepared = prepareGenerateOnlyPayload(raw);
  assert.equal(prepared.safe, false);
  assert.ok(prepared.blockers.some((b) => /vault password/i.test(b)));
});

test('live Run Bootstrap still couples Contoller apply to Using AAP (compat preserved)', () => {
  const flags = deriveScaffoldingFlags(phaseALivePayload());
  assert.equal(flags.apply_aap_configs, true);
  assert.equal(flags.autoGitPush, true);
});

test('Generate Only flags differ from live but match Contoller-safe simulation flags', () => {
  const live = deriveScaffoldingFlags(phaseALivePayload());
  const gen = deriveGenerateOnlyScaffoldingFlags(phaseALivePayload());
  assert.equal(live.apply_aap_configs, true);
  assert.equal(gen.apply_aap_configs, false);
  assert.equal(gen.generate_aap_configs, true);
  assert.equal(gen.generate_playbook_repo_git_push, false);
});

test('Apply Only never regenerates, pushes, or launches smoke-test jobs', () => {
  const flags = deriveApplyOnlyScaffoldingFlags(phaseALivePayload());
  assert.equal(flags.generate_playbooks, false);
  assert.equal(flags.generate_aap_configs, false);
  assert.equal(flags.apply_aap_configs, true);
  assert.equal(flags.generate_playbook_repo_git_push, false);
  assert.equal(flags.bootstrap_controller_aap_smoke_test_enabled, false);
  assert.equal(flags.launch_jobs, false);
  assert.deepEqual(applyOnlyExecutionBlockers(flags), []);
});

test('progressive next-action advances Generate → Review → Publish → Sync → Apply', () => {
  assert.equal(recommendNextWorkflowAction({}).id, 'generate_only');
  assert.equal(
    recommendNextWorkflowAction({ generationMode: 'generate_only' }).id,
    'review'
  );
  assert.equal(
    recommendNextWorkflowAction({ generationMode: 'generate_only', hasCandidate: true }).id,
    'publish'
  );
  assert.equal(
    recommendNextWorkflowAction({ published: true }).id,
    'sync'
  );
  assert.equal(
    recommendNextWorkflowAction({ published: true, synced: true }).id,
    'apply'
  );
  assert.equal(
    recommendNextWorkflowAction({ published: true, synced: true, applied: true }).id,
    'done'
  );
});

test('artifact continuity detects fingerprint drift and Contoller destination mismatch', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-gen-art-'));
  fs.mkdirSync(path.join(root, 'playbooks'), { recursive: true });
  fs.writeFileSync(path.join(root, 'playbooks', 'a.yml'), '---\n- hosts: localhost\n');
  const artifact = buildGenerationArtifact({
    repoDir: root,
    mode: 'generate_only',
    environment: 'dev',
    aapHostname: 'https://aap.example.invalid',
    organization: 'DEV',
    project: 'DEV-project',
    gitUrl: 'https://gitlab.example.invalid/bootstrap-sample.git',
    gitBranch: 'summit-connect'
  });
  assert.ok(artifact.fingerprint);

  const ok = validateArtifactContinuity(artifact, {
    repoDir: root,
    aapHostname: 'https://aap.example.invalid',
    organization: 'DEV',
    project: 'DEV-project',
    gitUrl: 'https://gitlab.example.invalid/bootstrap-sample.git',
    gitBranch: 'summit-connect',
    requirePublished: false
  });
  assert.equal(ok.ok, true);

  fs.writeFileSync(path.join(root, 'playbooks', 'a.yml'), '---\n- hosts: localhost\n  tasks: []\n');
  const drifted = validateArtifactContinuity(artifact, { repoDir: root });
  assert.equal(drifted.ok, false);
  assert.match(drifted.error, /changed since/i);

  // Restore content then trip destination mismatch
  fs.writeFileSync(path.join(root, 'playbooks', 'a.yml'), '---\n- hosts: localhost\n');
  const restored = buildGenerationArtifact({
    repoDir: root,
    mode: 'generate_only',
    aapHostname: 'https://aap.example.invalid',
    organization: 'DEV',
    project: 'DEV-project',
    gitUrl: 'https://gitlab.example.invalid/bootstrap-sample.git',
    gitBranch: 'summit-connect'
  });
  const dest = validateArtifactContinuity(restored, {
    repoDir: root,
    aapHostname: 'https://other-aap.example.invalid',
    project: 'DEV-project'
  });
  assert.equal(dest.ok, false);
  assert.match(dest.error, /hostname/i);

  const unpublished = validateArtifactContinuity(restored, {
    repoDir: root,
    requirePublished: true
  });
  assert.equal(unpublished.ok, false);
  assert.match(unpublished.error, /not been published/i);

  fs.rmSync(root, { recursive: true, force: true });
});

test('server contract: generate-only and apply routes exist and stay separated', () => {
  const server = fs.readFileSync(path.join(HERE, '..', 'server.js'), 'utf8');
  assert.match(server, /app\.post\('\/api\/bootstrap\/generate-only'/);
  assert.match(server, /app\.post\('\/api\/controller\/apply'/);
  assert.match(server, /app\.get\('\/api\/workflow\/state'/);

  const generateOnlyFn = server.slice(
    server.indexOf('app.post(\'/api/bootstrap/generate-only\''),
    server.indexOf('app.get(\'/api/workflow/state\'')
  );
  assert.match(generateOnlyFn, /generateOnly:\s*true/);

  const applyFn = server.slice(
    server.indexOf('app.post(\'/api/controller/apply\''),
    server.indexOf('app.post(\'/api/bootstrap\'')
  );
  assert.match(applyFn, /ADO_PREFLIGHT_ALLOW_CONTROLLER_APPLY/);
  assert.match(applyFn, /validateArtifactContinuity/);
  assert.match(applyFn, /requireAapConfigManifest:\s*true/);
  assert.match(applyFn, /buildApplyPreview/);
  assert.match(applyFn, /assessControllerPlaybookReadiness/);
  assert.match(applyFn, /jobsLaunched:\s*false/);
  assert.match(applyFn, /deriveApplyOnlyScaffoldingFlags/);
  // Default path is dry-run — live Contoller mutate is gated.
  assert.match(applyFn, /dryRun/);

  // Generate Only path in handleScaffoldingRequest must force apply/push false.
  assert.match(server, /\$\{modeLabel\} aborted: external apply\/push flag leaked true/);
  assert.match(server, /generateOnlyRequested/);
  assert.match(server, /disableControllerSmokeTest = true/);
  assert.match(server, /bootstrap_controller_aap_smoke_test_enabled=\$\{disableControllerSmokeTest/);
});

test('publication-sequence BLOCKER remains documented for legacy live bootstrap', () => {
  // Compatibility: /api/bootstrap still applies when Using AAP — Generate Only is the safe path.
  const flags = deriveScaffoldingFlags({
    aap: { enabled: true },
    git: { auto_push: false }
  });
  assert.equal(flags.apply_aap_configs, true);
  assert.equal(flags.autoGitPush, false);
});
