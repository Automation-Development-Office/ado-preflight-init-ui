import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { applyQuickOperationIntent } from '../src/quickOperationRecap.mjs';
import { detectQuickOperations } from '../src/importQuickOperation.mjs';
import { bootstrapWorkflowRows } from '../src/controllerWorkflowCatalog.mjs';

const srcDir = new URL('../src/', import.meta.url).pathname;
const read = (name) => fs.readFileSync(path.join(srcDir, name), 'utf8');

function sourceFiles() {
  return fs.readdirSync(srcDir).filter((name) => /\.(jsx|js|mjs)$/.test(name));
}

test('no source file opens a native browser dialog (confirm / alert / prompt)', () => {
  const offenders = [];
  for (const name of sourceFiles()) {
    const code = read(name)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/\s\/\/ .*$/gm, '');
    if (/window\.(confirm|alert|prompt)\s*\(/.test(code)) offenders.push(`${name}: window dialog`);
    if (/(^|[^.\w$])(confirm|alert|prompt)\s*\(/m.test(code.replace(/askConfirm|useConfirmDialog/g, ''))) {
      // The in-page hook exposes `confirm` as a destructured alias; a bare call to
      // it is only allowed inside useConfirmDialog.jsx itself.
      if (name !== 'useConfirmDialog.jsx' && name !== 'vaultPasswordGenerator.mjs') {
        offenders.push(`${name}: bare dialog call`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test('plaintext JSON With Secrets export uses in-page confirm, not window.confirm', () => {
  const app = read('App.jsx');
  assert.match(app, /Download JSON — With Secrets/);
  assert.match(app, /const downloadJson = async/);
  assert.match(app, /askConfirm\(\{\s*title: 'Download JSON with secrets\?'/);
  assert.match(app, /Download JSON — Without Secrets/);
  assert.match(app, /\{confirmDialogElement\}/);
  assert.doesNotMatch(app, /window\.confirm\(/);
});

test('every confirm handler is async so the answer is awaited', () => {
  const app = read('App.jsx');
  assert.match(app, /const flushPodWorkspace = async/);
  assert.match(app, /const generateVaultPasswordClick = async/);
  assert.match(app, /const onSpecifyUsernameChange = async/);
  assert.match(app, /onChange=\{async \(_, v\) => \{\s*if \(v === true\) \{\s*const ok = await askConfirm/);
  for (const name of ['GitReviewPublish.jsx', 'ProvisionVirtLaunchPanel.jsx']) {
    const code = read(name);
    assert.match(code, /useConfirmDialog\(\)/, name);
    assert.match(code, /await askConfirm\(\{/, name);
    assert.match(code, /\{confirmDialog\}/, name);
  }
});

test('useConfirmDialog resolves false on close and never leaves a caller waiting', () => {
  const hook = read('useConfirmDialog.jsx');
  assert.match(hook, /onClose=\{\(\) => settle\(false\)\}/);
  assert.match(hook, /resolve\(answer === true\)/);
  assert.match(hook, /resolveRef\.current\(false\)/);
  assert.match(hook, /notice/);
  assert.match(hook, /whiteSpace: 'pre-line'/);
});

test('applying Install OpenShift switches Install AAP off, and the reverse', () => {
  // Shape of the file exported after an Install AAP run, then Install OpenShift.
  const both = {
    pre_installs: {
      install_aap: true,
      openshift_agent_enabled: true,
      openshift_agent_flag: true,
      aap: { license_mode: 'rhn', license_only: false, install_target: 'openshift' }
    },
    aap: { enabled: false },
    component_config: { aap: { install_during_bootstrap: true } },
    components: []
  };
  assert.deepEqual(detectQuickOperations(both).sort(), ['install-aap', 'install-openshift']);

  const ocp = applyQuickOperationIntent(both, 'install-openshift');
  assert.equal(ocp.pre_installs.install_aap, false);
  assert.equal(ocp.component_config.aap.install_during_bootstrap, false);
  assert.equal(ocp.pre_installs.openshift_agent_enabled, true);
  assert.deepEqual(detectQuickOperations(ocp), ['install-openshift']);
  // License mode the user typed is kept; only the install intent is cleared.
  assert.equal(ocp.pre_installs.aap.license_mode, 'rhn');

  const aap = applyQuickOperationIntent(both, 'install-aap');
  assert.equal(aap.pre_installs.install_aap, true);
  assert.equal(aap.pre_installs.openshift_agent_enabled, false);
  assert.equal(aap.pre_installs.openshift_agent_flag, false);
  assert.deepEqual(detectQuickOperations(aap), ['install-aap']);
});

test('after Install OpenShift the console no longer builds AAP install rows', () => {
  const both = {
    pre_installs: { install_aap: true, openshift_agent_enabled: true },
    aap: { enabled: false },
    component_config: { aap: {} },
    components: []
  };
  const ctx = { environment: 'prod', usingAap: false, gitAutoPush: true, gitUrl: 'https://git.example.invalid/r.git' };
  const stale = bootstrapWorkflowRows(both, ctx);
  assert.ok(stale.some((row) => row.kind === 'aap-install'), 'precondition: both flags show AAP rows');
  const fixed = bootstrapWorkflowRows(applyQuickOperationIntent(both, 'install-openshift'), ctx);
  assert.ok(!fixed.some((row) => row.kind === 'aap-install'));
  assert.ok(!fixed.some((row) => row.group === 'AAP install'));
});
