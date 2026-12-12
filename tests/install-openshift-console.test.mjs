import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildInstallStageRows,
  resolveInstallOpenShiftPrimaryAction,
  buildInstallOpenShiftExecutionSummary,
  buildIsoCompletionGuide,
  countInstallNodes,
  formatIsoBytes,
  BOOTSTRAP_ONLY_CONTROLS,
  SHARED_CONSOLE_CONTROLS,
  INSTALL_PRIMARY
} from '../src/installOpenShiftConsole.mjs';
import {
  buildInstallHistoryStart,
  buildInstallHistoryFinish
} from '../src/installOpenShiftHistory.mjs';

test('stage rows mark ISO generation ready when assessment passes', () => {
  const rows = buildInstallStageRows({
    assessment: { ok: true },
    job: { state: 'idle', phases: {} }
  });
  assert.equal(rows.find((r) => r.id === 'generate_iso')?.state, 'ready');
  assert.equal(rows.find((r) => r.id === 'monitor_bootstrap')?.state, 'pending');
  assert.equal(rows.find((r) => r.id === 'monitor_install')?.state, 'pending');
});

test('O5.2.2 stage rows use lifecycle labels and never fabricate percentages', () => {
  const rows = buildInstallStageRows({
    assessment: { ok: true },
    job: {
      state: 'complete',
      iso: { ready: true, fileName: 'agent.x86_64.iso', bytes: 1610612736 },
      phases: { prepare_tools: 'complete', generate_config: 'complete', generate_iso: 'complete' }
    },
    monitor: { status: 'idle', active: false }
  });
  assert.equal(rows.length, 7);
  assert.equal(rows.find((r) => r.id === 'boot_machines')?.state, 'waiting');
  assert.equal(rows.find((r) => r.id === 'boot_machines')?.statusLabel, 'Waiting');
  assert.equal(rows.find((r) => r.id === 'monitor_bootstrap')?.statusLabel, 'Ready');
  assert.equal(rows.find((r) => r.id === 'monitor_install')?.statusLabel, 'Pending');
  assert.match(rows.find((r) => r.id === 'monitor_install')?.detail || '', /DEBUG/i);
  for (const row of rows) {
    assert.equal(row.percent, null, `${row.id} must not expose a fabricated percent`);
  }
});

test('stage rows split bootstrap / installation / verify progression', () => {
  const bootstrapping = buildInstallStageRows({
    job: { state: 'complete', iso: { ready: true } },
    assessment: { ok: true },
    monitor: { status: 'bootstrap', stage: 'bootstrap', active: true, bootstrapComplete: false }
  });
  assert.equal(bootstrapping.find((r) => r.id === 'monitor_bootstrap')?.state, 'active');
  assert.equal(bootstrapping.find((r) => r.id === 'monitor_install')?.state, 'pending');
  assert.equal(bootstrapping.find((r) => r.id === 'verify')?.state, 'pending');

  const installing = buildInstallStageRows({
    job: { state: 'complete', iso: { ready: true } },
    assessment: { ok: true },
    monitor: { status: 'installing', stage: 'install', active: true, bootstrapComplete: true }
  });
  assert.equal(installing.find((r) => r.id === 'monitor_bootstrap')?.state, 'done');
  assert.equal(installing.find((r) => r.id === 'monitor_install')?.state, 'active');
  assert.equal(installing.find((r) => r.id === 'verify')?.state, 'pending');
});

test('O5.2.2 completion guide counts nodes and warns about disk overwrite', () => {
  const nodes = [
    { role: 'master' }, { role: 'master' }, { role: 'master' },
    { role: 'worker' }, { role: 'worker' }, { role: 'worker' },
    { role: 'worker' }, { role: 'worker' }
  ];
  assert.deepEqual(countInstallNodes(nodes), {
    controlPlane: 3, workers: 5, total: 8, knownRoles: 8
  });
  assert.equal(formatIsoBytes(1610612736), '1.50 GB');
  const guide = buildIsoCompletionGuide({
    nodes,
    iso: { fileName: 'agent.x86_64.iso', bytes: 1610612736, architecture: 'x86_64' }
  });
  assert.equal(guide.title, 'Bootable ISO successfully generated');
  assert.equal(guide.fileName, 'agent.x86_64.iso');
  assert.equal(guide.metaLine, '1.50 GB · x86_64');
  assert.match(guide.steps[2], /8 configured nodes \(3 control plane, 5 workers\)/);
  assert.match(guide.diskWarning, /overwrite target disks/i);
  assert.match(guide.persistenceNote, /not persistent across pod replacement/i);
});

test('O5.2.2 primary action prefers Download until download is initiated', () => {
  const base = {
    job: { state: 'complete', media: 'iso', iso: { ready: true } },
    assessment: { ok: true },
    monitor: { active: false, status: 'idle' }
  };
  const before = resolveInstallOpenShiftPrimaryAction({ ...base, downloadInitiated: false });
  assert.equal(before.phase, INSTALL_PRIMARY.download_iso);
  assert.equal(before.label, 'Download ISO');
  const after = resolveInstallOpenShiftPrimaryAction({ ...base, downloadInitiated: true });
  assert.equal(after.phase, INSTALL_PRIMARY.start_monitoring);
  assert.equal(after.label, 'Start monitoring');
});

test('Generate ISO primary is disabled when credential protection is unbound', () => {
  const primary = resolveInstallOpenShiftPrimaryAction({
    assessment: { ok: true },
    media: 'iso',
    credentialProtectionBound: false
  });
  assert.equal(primary.disabled, true);
  assert.equal(primary.phase, INSTALL_PRIMARY.idle);
  assert.match(primary.title, /Installation Security|Install OpenShift/i);
});

test('O5.3A: PXE primary actions and completion guide adapt to media', () => {
  const job = {
    state: 'complete',
    media: 'pxe',
    pxe: {
      ready: true,
      files: [
        { kind: 'kernel', fileName: 'agent.x86_64-vmlinuz', bytes: 1024 },
        { kind: 'initrd', fileName: 'agent.x86_64-initrd.img', bytes: 2048 },
        { kind: 'rootfs', fileName: 'agent.x86_64-rootfs.img', bytes: 4096 }
      ],
      archive: { fileName: 'cluster-pxe-boot-files.zip', bytes: 8192 },
      bootConfig: '#!ipxe\nboot'
    }
  };
  const primary = resolveInstallOpenShiftPrimaryAction({
    job,
    assessment: { ok: true, media: 'pxe' },
    monitor: { active: false, status: 'idle' },
    media: 'pxe',
    downloadInitiated: false
  });
  assert.equal(primary.label, 'Download PXE archive');
  const rows = buildInstallStageRows({ job, assessment: { ok: true }, media: 'pxe' });
  assert.match(rows.find((r) => r.id === 'generate_iso')?.label || '', /PXE/i);
  const guide = buildIsoCompletionGuide({ media: 'pxe', pxe: job.pxe, nodes: [{ role: 'master' }] });
  assert.match(guide.title, /PXE/i);
  assert.match(guide.diskWarning, /root device|overwrite/i);
  assert.equal(guide.files.length, 3);
});

test('primary action is Stop monitoring while monitor is active', () => {
  const primary = resolveInstallOpenShiftPrimaryAction({
    job: { state: 'complete', iso: { ready: true } },
    assessment: { ok: true },
    monitor: { active: true, status: 'bootstrap' }
  });
  assert.equal(primary.phase, INSTALL_PRIMARY.stop_monitoring);
  assert.match(primary.title, /does not stop the cluster installation/i);
});

test('execution summary uses Install OpenShift mode for shared ExecutionSummary', () => {
  const summary = buildInstallOpenShiftExecutionSummary({
    clusterName: 'ocp-dev',
    release: '4.22.24',
    installationId: 'iso-1',
    job: { state: 'complete', iso: { ready: true } },
    persistence: { persistent: false, warning: 'ephemeral' }
  });
  assert.equal(summary.mode, 'install-openshift');
  assert.equal(summary.operation, 'Install OpenShift');
  assert.equal(summary.environment, 'ocp-dev');
  assert.equal(summary.simulation, false);
  assert.equal(summary.message, '', 'persistence notice must not repeat in Execution Summary');
  assert.ok(summary.statusRows.some((r) => r.id === 'persistence'));
});

test('shared vs bootstrap-only control inventory is explicit', () => {
  assert.ok(SHARED_CONSOLE_CONTROLS.includes('execution-summary'));
  assert.ok(SHARED_CONSOLE_CONTROLS.includes('download-log'));
  assert.ok(BOOTSTRAP_ONLY_CONTROLS.includes('simulation'));
  assert.ok(BOOTSTRAP_ONLY_CONTROLS.includes('ansible-verbosity'));
  assert.ok(!SHARED_CONSOLE_CONTROLS.includes('simulation'));
});

test('history records never embed kubeconfig or pull secrets', () => {
  const start = buildInstallHistoryStart({
    installationId: 'iso-abc',
    clusterName: 'ocp-dev',
    release: '4.22.24',
    fingerprint: 'deadbeef'
  });
  assert.equal(start.kind, 'install-openshift');
  assert.doesNotMatch(JSON.stringify(start), /kubeconfig|pullSecret|BEGIN |password/i);

  const finish = buildInstallHistoryFinish({
    status: 'complete',
    job: {
      installationId: 'iso-abc',
      clusterName: 'ocp-dev',
      release: '4.22.24',
      iso: { ready: true, bytes: 12 },
      monitor: { status: 'complete' },
      verification: { status: 'healthy' }
    },
    logs: 'token=supersecret password=nope KUBECONFIG=/tmp/x'
  });
  assert.doesNotMatch(JSON.stringify(finish.result), /supersecret/i);
  assert.doesNotMatch(finish.logs, /supersecret|password=nope/);
});

test('App.jsx reuses Bootstrap Console for Install OpenShift Step 6', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /data-testid=\{installOpenShiftOwned \? 'install-openshift-step6' : 'bootstrap-console-step6'\}/);
  assert.match(app, /ADO Bootstrap Console/);
  assert.match(app, /InstallIsoConsole/);
  assert.match(app, /InstallMonitorTerminal/);
  assert.match(app, /buildInstallOpenShiftExecutionSummary/);
  assert.match(app, /handleInstallConsoleSnapshot/);
  // Step 6 uses the shared Bootstrap Console title, not a parallel Install OpenShift chrome card
  assert.match(app, /labelWithHelp\('ADO Bootstrap Console'/);
  assert.match(app, /data-testid=\{installOpenShiftOwned \? 'install-openshift-step6'/);
  // Ansible-only controls gated
  assert.match(app, /\{!installOpenShiftOwned && \(/);
  assert.match(app, /ado-simulation-toggle/);
  assert.match(app, /assistant-workflow-preview/);
  assert.match(app, /install-openshift-primary/);
  assert.match(app, /install-openshift-action-regenerate/);
  assert.match(app, /Regenerate ISO/);
  // App must not declare a second Advanced test id; InstallIsoConsole owns the one section
  assert.doesNotMatch(
    app,
    /data-testid="install-openshift-step6-advanced"/,
    'App must not add a second Advanced block; InstallIsoConsole owns one'
  );
});

test('InstallIsoConsole ships O5.2.2 completion card without fabricated percent UI', () => {
  const src = readFileSync(new URL('../src/InstallIsoConsole.jsx', import.meta.url), 'utf8');
  assert.match(src, /install-iso-complete/);
  assert.match(src, /buildIsoCompletionGuide/);
  assert.match(src, /install-iso-next-steps/);
  assert.match(src, /install-iso-disk-warning/);
  assert.match(src, /downloadInitiated/);
  assert.match(src, /regenerate/);
  assert.doesNotMatch(src, /ado-workflow-pct|aria-valuenow=\{.*percent/);
  assert.doesNotMatch(src, /%\s*<\/span>/);
});

test('Download ISO must not buffer the image with fetch+blob (freezes the tab)', () => {
  const src = readFileSync(new URL('../src/InstallIsoConsole.jsx', import.meta.url), 'utf8');
  const ops = readFileSync(new URL('../src/installOpenShiftOps.mjs', import.meta.url), 'utf8');
  assert.match(src, /startBrowserFileDownload/);
  assert.match(ops, /export function startBrowserFileDownload/);
  // downloadIso path must stream via <a download>, never res.blob() for the multi‑GiB ISO
  const downloadFn = src.slice(src.indexOf('const downloadIso'), src.indexOf('const startMonitoring'));
  assert.match(downloadFn, /startBrowserFileDownload/);
  assert.doesNotMatch(downloadFn, /\.blob\s*\(/);
  assert.doesNotMatch(downloadFn, /createObjectURL/);
});
