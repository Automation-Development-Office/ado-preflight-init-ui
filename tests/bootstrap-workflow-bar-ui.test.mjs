import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('BootstrapWorkflowBar no longer exposes Advanced Bootstrap actions UI', () => {
  const bar = readFileSync(join(root, 'src/BootstrapWorkflowBar.jsx'), 'utf8');
  assert.doesNotMatch(bar, /Advanced Bootstrap actions/);
  assert.doesNotMatch(bar, /Generate Only/);
  assert.doesNotMatch(bar, /Validate Apply/);
  assert.doesNotMatch(bar, /Apply AAP Configuration/);
  assert.doesNotMatch(bar, /\/api\/controller\/apply/);
  assert.doesNotMatch(bar, /Modal/);
  assert.match(bar, /Status/);
  assert.match(bar, /Wizard environment/);
  assert.match(bar, /Target OpenShift API/);
  assert.match(bar, /hideComponentCount/);
});

test('Step 6 Actions menu no longer lists Generate Only; inline playbook panel remains', () => {
  const app = readFileSync(join(root, 'src/App.jsx'), 'utf8');
  assert.doesNotMatch(app, /Generate Only\s*<\/DropdownItem>/);
  assert.doesNotMatch(app, /Advanced Bootstrap actions/);
  assert.doesNotMatch(app, /advancedOpenRequest/);
  assert.doesNotMatch(app, /engineeringToolsRequest/);
  // No-AAP playbook runner is inline on Step 6 (not a blocking modal).
  assert.match(app, /PlaybookRunnerPanel/);
  assert.doesNotMatch(app, /PlaybookRunnerModal/);
  assert.match(app, /shouldOfferPlaybookRunner/);
  assert.match(app, /resolveStep6PrimaryAction/);
  assert.match(app, /Run Selected Playbooks/);
});

test('GitReviewPublish is not mounted from App.jsx (component file may remain unused)', () => {
  const app = readFileSync(join(root, 'src/App.jsx'), 'utf8');
  assert.doesNotMatch(app, /import GitReviewPublish/);
  assert.doesNotMatch(app, /<GitReviewPublish/);
});
