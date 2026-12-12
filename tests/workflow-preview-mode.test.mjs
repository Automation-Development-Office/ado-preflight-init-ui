import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const previewSrc = fs.readFileSync(path.join(ROOT, 'src/ControllerWorkflowPreview.jsx'), 'utf8');

test('Workflow preview hides Controller tab markup when No AAP', () => {
  assert.match(previewSrc, /usingAap \? \(/);
  assert.match(previewSrc, /Contoller JT \/ workflow/);
  assert.match(previewSrc, /Execution plan/);
  assert.match(previewSrc, /selectedPlaybookLabels/);
  assert.match(previewSrc, /Local \/ No AAP/);
});
