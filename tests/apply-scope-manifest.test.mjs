/**
 * Contoller Apply must use the approved generation artifact manifest —
 * never every Contoller YAML left in a shared bootstrap workspace.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

const {
  buildAapConfigManifest,
  validateAapConfigManifest,
  quarantineNonManifestConfigs,
  restoreAapConfigQuarantine,
  listOrphanedAapConfigQuarantines,
  recoverOrphanedAapConfigQuarantines,
  buildApplyPreview,
  decideConfigInclusion
} = await import('../src/aapConfigManifest.mjs');
const {
  buildGenerationArtifact,
  validateArtifactContinuity
} = await import('../src/artifactContinuity.mjs');

function write(repo, rel, content) {
  const abs = path.join(repo, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
}

function seedPhaseAWorkspace(repo, {
  includeForeignWorkflows = true,
  includeOrphanDevJt = false
} = {}) {
  write(repo, 'component-run-plan.json', JSON.stringify({
    version: 1,
    environment: 'dev',
    steps: [
      {
        id: 'playbooks/provision/ado-provision-openshift-virt-vm-bootstrap.yml',
        playbook: 'playbooks/provision/ado-provision-openshift-virt-vm-bootstrap.yml',
        component: 'openshift_virt',
        available: true
      },
      {
        id: 'playbooks/rhel/ado-patch-host-bootstrap.yml',
        playbook: 'playbooks/rhel/ado-patch-host-bootstrap.yml',
        component: 'rhel',
        available: true
      },
      {
        id: 'playbooks/satellite/ado-register-to-satellite-bootstrap.yml',
        playbook: 'playbooks/satellite/ado-register-to-satellite-bootstrap.yml',
        component: 'satellite',
        available: true
      }
    ]
  }, null, 2));

  write(repo, 'playbooks/provision/ado-provision-openshift-virt-vm-bootstrap.yml', '---\n- hosts: localhost\n');
  write(repo, 'playbooks/rhel/ado-patch-host-bootstrap.yml', '---\n- hosts: localhost\n');
  write(repo, 'playbooks/satellite/ado-register-to-satellite-bootstrap.yml', '---\n- hosts: localhost\n');
  write(repo, 'group_vars/all/dev/vars.yml', '---\nfoo: bar\n');

  write(repo, 'configs/controller/organizations.yml', '---\ncontroller_organizations:\n  - name: LabOrg\n');
  write(repo, 'configs/controller/inventories.yml', `---
controller_bootstrap_controller_inventories:
  - name: LabOrg-inventory
    organization: LabOrg
  - name: LabOrg-RHEL-Inventory
    organization: LabOrg
`);
  write(repo, 'configs/controller/credentials.yml', `---
controller_credentials:
  - name: LabOrg-vault
    organization: LabOrg
  - name: LabOrg-machine
    organization: LabOrg
`);
  write(repo, 'configs/controller/projects.yml', `---
controller_projects:
  - name: LabOrg-project
    organization: LabOrg
`);

  write(repo, 'configs/job_templates/ado-provision-openshift-virt-vm-bootstrap.jt.yml', `---
controller_templates:
  - name: LabOrg | Provision OpenShift Virt VM
    organization: LabOrg
    playbook: playbooks/provision/ado-provision-openshift-virt-vm-bootstrap.yml
    inventory: LabOrg-inventory
    project: LabOrg-project
`);
  write(repo, 'configs/job_templates/ado-rhel-patch-host-bootstrap.jt.yml', `---
controller_templates:
  - name: LabOrg | RHEL Patch Host
    organization: LabOrg
    playbook: playbooks/rhel/ado-patch-host-bootstrap.yml
    inventory: LabOrg-RHEL-Inventory
    project: LabOrg-project
`);
  write(repo, 'configs/job_templates/ado-satellite-register-host-bootstrap.jt.yml', `---
controller_templates:
  - name: LabOrg | Register Host to Satellite
    organization: LabOrg
    playbook: playbooks/satellite/ado-register-to-satellite-bootstrap.yml
    inventory: LabOrg-RHEL-Inventory
    project: LabOrg-project
`);

  write(repo, 'configs/workflows/bootstrap_workflows.yml', '---\nbootstrap_controller_workflow_job_templates: []\n');

  if (includeForeignWorkflows) {
    write(repo, 'configs/workflows/ado-grafana-workflow-bootstrap.wf.yml', `---
controller_workflow_job_templates:
  - name: OtherOrg | Grafana Workflow
    organization: OtherOrg
    inventory: OtherOrg-inventory
    labels: [LabOrg, OtherOrg]
    simplified_workflow_nodes:
      - identifier: Deploy Grafana
        unified_job_template: OtherOrg | Deploy Grafana
        lookup_organization: OtherOrg
        labels: [LabOrg]
`);
    write(repo, 'configs/workflows/ado-openshift-workflow-bootstrap.wf.yml', `---
controller_workflow_job_templates:
  - name: OtherOrg | OpenShift Workflow
    organization: OtherOrg
    inventory: OtherOrg-inventory
    labels: [LabOrg, OtherOrg]
    simplified_workflow_nodes:
      - identifier: Grafana Workflow
        unified_job_template: OtherOrg | Grafana Workflow
        lookup_organization: OtherOrg
`);
  }

  if (includeOrphanDevJt) {
    write(repo, 'configs/job_templates/ado-deploy-grafana-bootstrap.jt.yml', `---
controller_templates:
  - name: LabOrg | Deploy Grafana
    organization: LabOrg
    playbook: playbooks/grafana/ado-deploy-install-bootstrap.yml
    inventory: LabOrg-inventory
    project: LabOrg-project
`);
  }
}

test('manifest excludes other-organization workflows from a Phase-A style workspace', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-apply-scope-'));
  seedPhaseAWorkspace(repo, { includeForeignWorkflows: true });

  const manifest = buildAapConfigManifest({
    repoDir: repo,
    organization: 'LabOrg',
    environment: 'dev',
    selectedComponents: ['provision', 'patching', 'satellite'],
    selectedComponentApps: ['openshift_virt', 'patching', 'satellite']
  });

  assert.equal(manifest.ok, true);
  const paths = manifest.files.map((f) => f.path);
  assert.ok(paths.includes('configs/job_templates/ado-provision-openshift-virt-vm-bootstrap.jt.yml'));
  assert.ok(paths.includes('configs/job_templates/ado-rhel-patch-host-bootstrap.jt.yml'));
  assert.ok(paths.includes('configs/job_templates/ado-satellite-register-host-bootstrap.jt.yml'));
  assert.ok(!paths.includes('configs/workflows/ado-grafana-workflow-bootstrap.wf.yml'));
  assert.ok(!paths.includes('configs/workflows/ado-openshift-workflow-bootstrap.wf.yml'));

  const excluded = manifest.excluded.map((f) => f.path);
  assert.ok(excluded.includes('configs/workflows/ado-grafana-workflow-bootstrap.wf.yml'));
  assert.ok(
    manifest.excluded.some((f) => /organization mismatch/i.test(f.reason || '')),
    'foreign workflows should cite organization mismatch'
  );

  fs.rmSync(repo, { recursive: true, force: true });
});

test('same-organization leftover job templates outside the run plan are excluded', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-apply-orphan-'));
  seedPhaseAWorkspace(repo, { includeForeignWorkflows: false, includeOrphanDevJt: true });

  const manifest = buildAapConfigManifest({
    repoDir: repo,
    organization: 'LabOrg',
    environment: 'dev',
    selectedComponents: ['provision', 'patching', 'satellite']
  });

  assert.equal(manifest.ok, true);
  assert.ok(
    !manifest.files.some((f) => f.path.includes('ado-deploy-grafana')),
    'orphan same-org JT must not enter Apply manifest'
  );
  assert.ok(
    manifest.excluded.some((f) => f.path.includes('ado-deploy-grafana')),
    'orphan JT should be listed as excluded'
  );

  fs.rmSync(repo, { recursive: true, force: true });
});

test('quarantine removes non-manifest configs and restore puts them back', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-apply-quar-'));
  seedPhaseAWorkspace(repo, { includeForeignWorkflows: true });
  const manifest = buildAapConfigManifest({
    repoDir: repo,
    organization: 'LabOrg',
    environment: 'dev',
    selectedComponents: ['provision', 'patching', 'satellite']
  });

  const beforeForeign = path.join(repo, 'configs/workflows/ado-grafana-workflow-bootstrap.wf.yml');
  assert.equal(fs.existsSync(beforeForeign), true);

  const quarantine = quarantineNonManifestConfigs(repo, manifest);
  assert.ok(quarantine.moved.length >= 2);
  assert.equal(fs.existsSync(beforeForeign), false);
  assert.equal(
    fs.existsSync(path.join(repo, 'configs/job_templates/ado-provision-openshift-virt-vm-bootstrap.jt.yml')),
    true
  );
  assert.equal(
    fs.existsSync(path.join(quarantine.quarantineRoot, 'manifest.json')),
    true,
    'quarantine must persist a restore manifest for crash recovery'
  );

  const restored = restoreAapConfigQuarantine(repo, quarantine);
  assert.ok(restored.restored.includes('configs/workflows/ado-grafana-workflow-bootstrap.wf.yml'));
  assert.equal(fs.existsSync(beforeForeign), true);

  fs.rmSync(repo, { recursive: true, force: true });
});

test('interrupted Apply quarantine can be recovered without the original process finally block', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-apply-crash-'));
  seedPhaseAWorkspace(repo, { includeForeignWorkflows: true });
  const manifest = buildAapConfigManifest({
    repoDir: repo,
    organization: 'LabOrg',
    environment: 'dev',
    selectedComponents: ['provision', 'patching', 'satellite']
  });

  const foreign = 'configs/workflows/ado-grafana-workflow-bootstrap.wf.yml';
  const foreignAbs = path.join(repo, foreign);
  const original = fs.readFileSync(foreignAbs, 'utf8');

  // Simulate Apply crash: quarantine completes, process dies before restore.
  quarantineNonManifestConfigs(repo, manifest);
  assert.equal(fs.existsSync(foreignAbs), false);
  assert.ok(listOrphanedAapConfigQuarantines(repo).length >= 1);

  // New process / server startup recovery path.
  const recovered = recoverOrphanedAapConfigQuarantines(repo);
  assert.equal(recovered.recovered, 1);
  assert.equal(fs.existsSync(foreignAbs), true);
  assert.equal(fs.readFileSync(foreignAbs, 'utf8'), original);
  assert.equal(listOrphanedAapConfigQuarantines(repo).length, 0);

  // Idempotent: second recovery is a no-op.
  const again = recoverOrphanedAapConfigQuarantines(repo);
  assert.equal(again.recovered, 0);
  assert.equal(fs.readFileSync(foreignAbs, 'utf8'), original);

  fs.rmSync(repo, { recursive: true, force: true });
});

test('validateAapConfigManifest rejects altered or missing approved files', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-apply-val-'));
  seedPhaseAWorkspace(repo, { includeForeignWorkflows: true });
  const manifest = buildAapConfigManifest({
    repoDir: repo,
    organization: 'LabOrg',
    environment: 'dev',
    selectedComponents: ['provision']
  });
  assert.equal(validateAapConfigManifest(manifest, repo).ok, true);

  const jt = path.join(repo, 'configs/job_templates/ado-provision-openshift-virt-vm-bootstrap.jt.yml');
  fs.appendFileSync(jt, '\n# drifted\n');
  const altered = validateAapConfigManifest(manifest, repo);
  assert.equal(altered.ok, false);
  assert.match(altered.error, /missing or changed/i);

  // Restore content hash by rebuilding, then delete a file.
  const fresh = buildAapConfigManifest({
    repoDir: repo,
    organization: 'LabOrg',
    environment: 'dev',
    selectedComponents: ['provision']
  });
  fs.unlinkSync(jt);
  const missing = validateAapConfigManifest(fresh, repo);
  assert.equal(missing.ok, false);

  fs.rmSync(repo, { recursive: true, force: true });
});

test('Apply preview classifies create vs update and lists excluded files', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-apply-prev-'));
  seedPhaseAWorkspace(repo, { includeForeignWorkflows: true });
  const manifest = buildAapConfigManifest({
    repoDir: repo,
    organization: 'LabOrg',
    environment: 'dev',
    selectedComponents: ['provision', 'patching', 'satellite']
  });
  const validation = validateAapConfigManifest(manifest, repo);
  const preview = buildApplyPreview({
    manifest,
    validation,
    controllerHostname: 'https://aap.example.invalid',
    existingByKey: {
      'job_template:LabOrg | Provision OpenShift Virt VM': { id: 452, name: 'LabOrg | Provision OpenShift Virt VM' },
      'inventory:LabOrg-RHEL-Inventory': { id: 13, name: 'LabOrg-RHEL-Inventory' },
      'credential:LabOrg-machine': { id: 60, name: 'LabOrg-machine' }
    }
  });

  assert.equal(preview.controller, 'https://aap.example.invalid');
  assert.equal(preview.organization, 'LabOrg');
  assert.ok(preview.update.some((o) => o.name.includes('Provision OpenShift Virt VM')));
  assert.ok(preview.create.length >= 1);
  assert.ok(preview.filesExcluded.some((f) => String(f.path || f).includes('grafana')));
  assert.equal(preview.jobsLaunched, false);

  fs.rmSync(repo, { recursive: true, force: true });
});

test('generation artifact continuity ignores leftover foreign workflows outside the manifest', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-apply-art-'));
  seedPhaseAWorkspace(repo, { includeForeignWorkflows: true });

  const artifact = buildGenerationArtifact({
    repoDir: repo,
    mode: 'generate_only',
    environment: 'dev',
    aapHostname: 'https://aap.example.invalid',
    organization: 'LabOrg',
    project: 'LabOrg-project',
    gitUrl: 'https://gitlab.example.invalid/bootstrap.git',
    gitBranch: 'main',
    selectedComponents: ['provision', 'patching', 'satellite'],
    selectedComponentApps: ['openshift_virt', 'patching', 'satellite']
  });

  assert.ok(artifact.aapConfigManifest);
  assert.ok(artifact.aapConfigManifest.files.length >= 3);
  assert.ok(
    artifact.aapConfigManifest.excluded.some((f) => f.path.includes('grafana'))
  );

  // Adding another leftover foreign file must not break scoped fingerprint continuity.
  write(repo, 'configs/workflows/ado-extra-other-org.wf.yml', `---
controller_workflow_job_templates:
  - name: OtherOrg | Extra
    organization: OtherOrg
`);
  const continuity = validateArtifactContinuity(artifact, {
    repoDir: repo,
    aapHostname: 'https://aap.example.invalid',
    organization: 'LabOrg',
    project: 'LabOrg-project',
    requireAapConfigManifest: true
  });
  assert.equal(continuity.ok, true, continuity.error);

  // Altering an approved JT must fail.
  fs.appendFileSync(
    path.join(repo, 'configs/job_templates/ado-provision-openshift-virt-vm-bootstrap.jt.yml'),
    '\n# change\n'
  );
  const drifted = validateArtifactContinuity(artifact, {
    repoDir: repo,
    requireAapConfigManifest: true
  });
  assert.equal(drifted.ok, false);

  fs.rmSync(repo, { recursive: true, force: true });
});

test('Apply refuses artifacts without a manifest (no broad workspace fallback)', () => {
  const continuity = validateArtifactContinuity({
    id: 'legacy',
    fingerprint: 'abc',
    repoDir: '/tmp',
    aapConfigManifest: null
  }, {
    requireAapConfigManifest: true
  });
  // Fingerprint path may fail first on missing repo — either way Apply must not proceed silently.
  assert.equal(continuity.ok, false);

  const decision = decideConfigInclusion(
    'configs/workflows/ado-grafana-workflow-bootstrap.wf.yml',
    'organization: OtherOrg\n- name: OtherOrg | Grafana Workflow\n',
    { organization: 'LabOrg', plannedPlaybooks: [], includedJobTemplateNames: [] }
  );
  assert.equal(decision.include, false);

  const server = fs.readFileSync(path.join(HERE, '..', 'server.js'), 'utf8');
  assert.match(server, /requireAapConfigManifest:\s*true/);
  assert.match(server, /quarantineNonManifestConfigs/);
  assert.match(server, /buildApplyPreview/);
  assert.match(server, /aapConfigManifest/);
});

test('retry preview keeps existing Phase-A job templates as update (idempotent)', () => {
  const preview = buildApplyPreview({
    manifest: {
      environment: 'dev',
      organization: 'LabOrg',
      selectedComponents: ['provision', 'patching', 'satellite'],
      files: [
        { path: 'configs/job_templates/a.jt.yml' },
        { path: 'configs/job_templates/b.jt.yml' },
        { path: 'configs/job_templates/c.jt.yml' }
      ],
      excluded: [],
      objects: [
        { type: 'job_template', name: 'LabOrg | Provision OpenShift Virt VM', file: 'a.jt.yml' },
        { type: 'job_template', name: 'LabOrg | RHEL Patch Host', file: 'b.jt.yml' },
        { type: 'job_template', name: 'LabOrg | Register Host to Satellite', file: 'c.jt.yml' }
      ],
      warnings: []
    },
    existingByKey: {
      'job_template:LabOrg | Provision OpenShift Virt VM': { id: 452 },
      'job_template:LabOrg | RHEL Patch Host': { id: 453 },
      'job_template:LabOrg | Register Host to Satellite': { id: 454 }
    }
  });
  assert.equal(preview.summary.create, 0);
  assert.equal(preview.summary.update, 3);
  assert.deepEqual(
    preview.update.map((o) => o.existingId).sort(),
    [452, 453, 454]
  );
});
