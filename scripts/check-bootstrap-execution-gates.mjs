#!/usr/bin/env node
/**
 * Pre-replacement gate for restart_pod.sh: core Bootstrap execution readiness regressions.
 * Mocked only — does not start Ansible, pods, or live infrastructure.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const suites = [
  'tests/nfs-chart-readiness-framework.test.mjs',
  'tests/bootstrap-execution-workflow-gate.test.mjs',
  'tests/bootstrap-active-run-sync.test.mjs',
  'tests/nfs-csi-chart-availability.test.mjs',
  'tests/final-stabilization-execution-consistency.test.mjs',
  'tests/git-config-defaults.test.mjs',
  'tests/console-log-format.test.mjs',
  'tests/execution-completion-summary.test.mjs',
  'tests/console-run-progress.test.mjs',
  'tests/wizard-readiness-sync.test.mjs',
  'tests/nfs-chart-readiness-framework.test.mjs'
];

const result = spawnSync(
  process.execPath,
  ['--test', '--test-concurrency=2', ...suites],
  { cwd: root, stdio: 'inherit', env: process.env }
);

if (result.status !== 0) {
  console.error('Bootstrap execution gate failed. Left the running container untouched.');
  process.exit(result.status || 1);
}

console.log('Bootstrap execution gates passed.');
