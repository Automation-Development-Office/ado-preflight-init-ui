import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildInstallStageRows,
  resolveInstallOpenShiftPrimaryAction,
  buildInstallOpenShiftExecutionSummary,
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
  assert.equal(rows.find((r) => r.id === 'monitor')?.state, 'pending');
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
    job: { state: 'complete', iso: { ready: true } }
  });
  assert.equal(summary.mode, 'install-openshift');
  assert.equal(summary.operation, 'Install OpenShift');
  assert.equal(summary.environment, 'ocp-dev');
  assert.equal(summary.simulation, false);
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
  // App must not declare a second Advanced test id; InstallIsoConsole owns the one section
  assert.doesNotMatch(
    app,
    /data-testid="install-openshift-step6-advanced"/,
    'App must not add a second Advanced block; InstallIsoConsole owns one'
  );
});
