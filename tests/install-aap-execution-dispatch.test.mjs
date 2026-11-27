/**
 * Install AAP Step 6 dispatch — target resolution + primary action (no live run).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildBootstrapConsoleSummary,
  resolvePreferredOperation
} from '../src/executionContext.mjs';
import { resolveStep6PrimaryAction, step6PhaseStatusChips } from '../src/step6ConsolePhase.mjs';
import { applyQuickOperationIntent } from '../src/quickOperationRecap.mjs';
import { buildPlannedAutomationSummary } from '../src/plannedAutomation.mjs';

const appSrc = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../src/App.jsx'),
  'utf8'
);

test('Run AAP Install click path has no browser confirm before execution', () => {
  assert.match(appSrc, /runBootstrapInsideContainer/);
  assert.match(
    appSrc,
    /Do not invent a browser confirm\(\) that rephrases Git\/AAP flags/
  );
  // Primary Step 6 button calls runBootstrapInsideContainer (or playbooks) — not navigation-only.
  assert.match(appSrc, /runBootstrapInsideContainer\(\)/);
});

test('Install AAP intent forces local generate (aap.enabled false) and keeps OpenShift API', () => {
  const next = applyQuickOperationIntent({
    environment: 'prod',
    aap: { enabled: true, hostname: 'https://aap-aap.apps.ocp.prod.rhlab' },
    openshift: { api_host: 'https://api.ocp-dev.dev.rhlab:6443' },
    pre_installs: {},
    component_config: {}
  }, 'install-aap');
  assert.equal(next.pre_installs.install_aap, true);
  assert.equal(next.aap.enabled, false);
  assert.equal(next.openshift.api_host, 'https://api.ocp-dev.dev.rhlab:6443');
  assert.equal(
    resolvePreferredOperation({ activeQuickOperation: 'install-aap', data: next }),
    'install-aap'
  );
});

test('Bootstrap console summary Target OpenShift API ignores aap.hostname', () => {
  const data = {
    environment: 'prod',
    pre_installs: { install_aap: true, aap: { install_target: 'openshift' } },
    component_config: {
      aap: {
        install_controller: true,
        install_hub: true,
        install_eda: false,
        hub_storage_type: 'file'
      }
    },
    openshift: { api_host: 'https://api.ocp-dev.dev.rhlab:6443' },
    aap: { enabled: false, hostname: 'https://aap-aap.apps.ocp.prod.rhlab' },
    components: []
  };
  const summary = buildBootstrapConsoleSummary({
    data,
    activeQuickOperation: 'install-aap',
    bootstrapStatus: 'idle'
  });
  assert.equal(summary.preferredOperation, 'install-aap');
  assert.equal(summary.targetApiHost, 'https://api.ocp-dev.dev.rhlab:6443');
  assert.equal(summary.primaryLabel, 'Run AAP Install');
  assert.equal(summary.primaryDisabled, false);
  assert.match(summary.selectionDetail, /Controller/);
});

test('Idle + stale fingerprint looks like Not started — not an in-flight install', () => {
  const chips = step6PhaseStatusChips({
    bootstrapStatus: 'idle',
    aapEnabled: false,
    componentPlan: null,
    playbooksExecutedOnce: false,
    playbookExecutionStatus: 'idle'
  });
  assert.equal(chips.find((c) => c.id === 'bootstrap')?.value, 'Not started');
  assert.equal(chips.find((c) => c.id === 'generated')?.value, '—');
  assert.equal(chips.find((c) => c.id === 'execution')?.value, 'Not started');

  const primary = resolveStep6PrimaryAction({
    bootstrapStatus: 'idle',
    aapEnabled: false,
    installAapMode: true,
    preferredOperation: 'install-aap',
    data: { pre_installs: { install_aap: true } }
  });
  assert.equal(primary.label, 'Run AAP Install');
  assert.equal(primary.disabled, false);
});

test('Planned Automation + console summary agree on OpenShift API for Install AAP', () => {
  const data = {
    environment: 'prod',
    pre_installs: { install_aap: true, aap: { install_target: 'openshift' } },
    component_config: {
      aap: { install_during_bootstrap: true, install_controller: true, install_hub: true }
    },
    openshift: { api_host: 'https://api.ocp-dev.dev.rhlab:6443' },
    aap: { enabled: false, hostname: 'https://aap-aap.apps.ocp.prod.rhlab' }
  };
  const planned = buildPlannedAutomationSummary({
    data,
    preferredOperation: 'install-aap',
    bootstrapStatus: 'idle'
  });
  const console = buildBootstrapConsoleSummary({
    data,
    activeQuickOperation: 'install-aap'
  });
  assert.equal(planned.target, console.targetApiHost);
  assert.equal(planned.target, 'https://api.ocp-dev.dev.rhlab:6443');
});
