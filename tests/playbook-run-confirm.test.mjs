import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildPlaybookRunConfirmModel,
  playbookPreviewNeedsRefresh,
  playbookRunConfirmLabels,
  redactPlaybookCommandPreview
} from '../src/playbookRunConfirm.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('confirm helpers remain available for tooling / absent summaries', () => {
  const first = playbookRunConfirmLabels({ again: false });
  const again = playbookRunConfirmLabels({ again: true });
  assert.equal(first.confirmButton, 'Run Selected Playbooks');
  assert.equal(again.confirmButton, 'Run Again');
});

test('confirm model redacts secrets in preview text', () => {
  const model = buildPlaybookRunConfirmModel({
    again: true,
    plan: {
      environment: 'dev',
      steps: [{
        id: 'cert_manager',
        title: 'ADO | Deploy cert-manager',
        playbook: 'playbooks/openshift/ado-deploy-cert-manager-bootstrap.yml'
      }]
    },
    stepIds: ['cert_manager'],
    data: { aap: { enabled: false }, ansible: { state: 'present' }, environment: 'dev' },
    previewText: "ansible-playbook -e env=dev -e state=present -e oauth_token=super-secret",
    extraArgs: '-e state=present'
  });
  assert.equal(model.summaryLine, 'ADO | Deploy cert-manager');
  assert.equal(model.executionMode, 'Local / No AAP');
  assert.match(model.previewText, /\[redacted\]/);
  assert.doesNotMatch(model.previewText, /super-secret/);
});

test('cleared preview needs refresh detection', () => {
  assert.equal(playbookPreviewNeedsRefresh(''), true);
  assert.equal(
    playbookPreviewNeedsRefresh('# Extra options changed or preview cleared.\n# Click Preview'),
    true
  );
  assert.equal(
    playbookPreviewNeedsRefresh("# Single-playbook preview — secrets redacted\n\nansible-playbook 'x.yml'"),
    false
  );
});

test('redactPlaybookCommandPreview masks common secret shapes', () => {
  const out = redactPlaybookCommandPreview(
    "ansible-playbook -e api_token=abc123 --vault-password-file /tmp/vault Bearer eyJhbGciOiJIUzI1NiJ9.xx"
  );
  assert.match(out, /\[redacted\]/);
  assert.doesNotMatch(out, /abc123/);
  assert.doesNotMatch(out, /eyJhbGci/);
});

test('App.jsx: present runs execute directly; absent keeps a confirmation modal', () => {
  const app = readFileSync(join(root, 'src/App.jsx'), 'utf8');
  assert.match(app, /const runSelectedPlaybooks = async/);
  assert.match(app, /executeSelectedPlaybooks/);
  // No present-state Run Selected confirmation modal / helpers.
  assert.doesNotMatch(app, /openPlaybookRunConfirm/);
  assert.doesNotMatch(app, /confirmPlaybookRunFromModal/);
  assert.doesNotMatch(app, /Cancel closes this dialog without running anything/);
  assert.doesNotMatch(app, /Refreshing command preview/);
  assert.doesNotMatch(app, /window\.confirm\(\s*`Run \$\{steps\.length\}/);
  assert.doesNotMatch(app, /state=absent is selected for this run\. Selected playbooks may uninstall/);
  // Destructive absent uses a dedicated PatternFly modal (not the old present preview modal).
  assert.match(app, /playbookAbsentConfirm/);
  assert.match(app, /Confirm uninstall \(state=absent\)/);
  assert.match(app, /setPlaybookAbsentConfirm\(\{ plan, steps \}\)/);
  assert.match(app, /await executeSelectedPlaybooks\(\{ plan, steps \}\)/);
});
