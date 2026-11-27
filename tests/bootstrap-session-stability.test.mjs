/**
 * Bootstrap/AAP install session stability while the React app stays mounted.
 * Browser refresh / container restart may reset — that is out of scope.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isBootstrapRunStaleForForm,
  bootstrapExecutionFingerprintDigest,
  resolveSubmittedExecutionConsoleView,
  BOOTSTRAP_CONFIG_CHANGED_TITLE
} from '../src/bootstrapConfigIdentity.mjs';
import { buildPlannedAutomationSummary } from '../src/plannedAutomation.mjs';

function installForm(overrides = {}) {
  return {
    environment: 'dev',
    domain: 'dev.rhlab',
    components: [],
    component_apps: {},
    component_options: {},
    pre_installs: { install_aap: true, aap: { install_target: 'openshift' } },
    component_config: {
      aap: {
        namespace: 'aap-chad',
        install_mode: 'fresh',
        install_controller: true,
        install_hub: true,
        install_eda: false,
        storage: 'nfs-csi',
        postgres_storage: 'synology-iscsi-storage',
        ...overrides.aapCfg
      }
    },
    openshift: {
      api_host: 'https://api.ocp-dev.dev.rhlab:6443',
      token: 'tok'
    },
    aap: { enabled: false, admin_password: 'x', vault_password: 'y' },
    git: { auto_push: false, token: '' },
    ...overrides
  };
}

/**
 * Simulate N console re-renders / draft edits / poll merges while a run is active.
 * Returns the last console view — must never invent idle over the submitted run.
 */
function simulateMountedSession({
  submittedStatus = 'running',
  runId = 'run-session-1',
  fingerprintDigest = null,
  draftEdits = 5,
  pollTicks = 5
} = {}) {
  const base = installForm();
  const digest = fingerprintDigest || bootstrapExecutionFingerprintDigest(base);
  const lastBootstrapResult = {
    status: submittedStatus,
    runId,
    fingerprintDigest: digest
  };
  let events = 'Starting Install AAP…\n';
  let preview = 'TASK [bootstrap] ****\n';
  let bootstrapStatus = submittedStatus;
  let draft = base;
  let view = null;

  for (let i = 0; i < draftEdits; i += 1) {
    // Unrelated draft sync / field tweak while run is active.
    draft = installForm({
      aapCfg: { postgres_storage_size: `${20 + i}Gi` }
    });
    const stale = isBootstrapRunStaleForForm({
      formData: draft,
      runFingerprintDigest: digest
    });
    // Polling appends logs; never replaces status with idle.
    preview += `ok: [localhost] poll=${i}\n`;
    events += `poll ${i}\n`;
    view = resolveSubmittedExecutionConsoleView({
      bootstrapConfigStale: stale,
      bootstrapStatus: stale && bootstrapStatus === 'idle' ? 'idle' : bootstrapStatus,
      lastBootstrapResult,
      events,
      preview,
      componentPlan: { planId: 'plan-1', fingerprintDigest: digest }
    });
    assert.notEqual(view.consoleBootstrapStatus, 'idle');
    assert.match(view.consoleWorkflowLog, /poll=/);
  }

  for (let i = 0; i < pollTicks; i += 1) {
    preview += `RUNNING ${i}\n`;
    view = resolveSubmittedExecutionConsoleView({
      bootstrapConfigStale: true,
      // Bug pattern: a wrong effect demotes live status to idle mid-session.
      bootstrapStatus: 'idle',
      lastBootstrapResult: { ...lastBootstrapResult, status: submittedStatus },
      events,
      preview
    });
    assert.equal(view.consoleBootstrapStatus, submittedStatus);
    assert.equal(view.viewingSubmittedRun, true);
  }

  return view;
}

test('active running install survives repeated draft edits and poll ticks', () => {
  const view = simulateMountedSession({ submittedStatus: 'running' });
  assert.equal(view.consoleBootstrapStatus, 'running');
  assert.doesNotMatch(BOOTSTRAP_CONFIG_CHANGED_TITLE, /not started/i);
});

test('complete result survives navigation-style re-renders with draft divergence', () => {
  const view = simulateMountedSession({
    submittedStatus: 'complete',
    draftEdits: 8,
    pollTicks: 3
  });
  assert.equal(view.consoleBootstrapStatus, 'complete');
  assert.match(view.consoleWorkflowLog, /RUNNING|poll=/);
});

test('failed result is preserved while draft keeps changing', () => {
  const view = simulateMountedSession({
    submittedStatus: 'failed',
    draftEdits: 4,
    pollTicks: 2
  });
  assert.equal(view.consoleBootstrapStatus, 'failed');
});

test('matching draft never invents a new run id via console view helper', () => {
  const form = installForm();
  const digest = bootstrapExecutionFingerprintDigest(form);
  const a = resolveSubmittedExecutionConsoleView({
    bootstrapConfigStale: false,
    bootstrapStatus: 'running',
    lastBootstrapResult: { status: 'running', runId: 'run-stable', fingerprintDigest: digest },
    preview: 'a'
  });
  const b = resolveSubmittedExecutionConsoleView({
    bootstrapConfigStale: false,
    bootstrapStatus: 'running',
    lastBootstrapResult: { status: 'running', runId: 'run-stable', fingerprintDigest: digest },
    preview: 'a\nb'
  });
  assert.equal(a.consoleBootstrapStatus, 'running');
  assert.equal(b.consoleBootstrapStatus, 'running');
  assert.equal(a.viewingSubmittedRun, false);
  assert.equal(b.viewingSubmittedRun, false);
});

test('Planned Automation does not label a complete submitted run as Not started when draft diverges', () => {
  const summary = buildPlannedAutomationSummary({
    data: installForm(),
    preferredOperation: 'install-aap',
    bootstrapStatus: 'complete',
    bootstrapConfigStale: true
  });
  assert.notEqual(summary.statusLabel, 'Not started');
  assert.equal(summary.statusLabel, 'Generated');
});

test('Planned Automation shows draft-changed label only when status is still idle', () => {
  const summary = buildPlannedAutomationSummary({
    data: installForm(),
    preferredOperation: 'install-aap',
    bootstrapStatus: 'idle',
    bootstrapConfigStale: true
  });
  assert.equal(summary.statusLabel, 'Submitted run (draft changed)');
  assert.notEqual(summary.statusLabel, 'Not started');
});
