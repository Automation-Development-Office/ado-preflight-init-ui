/**
 * Bootstrap Console Logs toolbar: Expand Log only (page-level owns A± / download).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const appSrc = readFileSync(path.join(root, '../src/App.jsx'), 'utf8');

function logsConsoleToolbarBlock(src) {
  const start = src.indexOf('className="ado-logs-console-toolbar"');
  assert.ok(start >= 0, 'logs console toolbar present');
  const end = src.indexOf('ado-logs-console-search', start);
  assert.ok(end > start, 'toolbar ends before search');
  return src.slice(start, end);
}

test('Logs console toolbar keeps Expand Log only', () => {
  const block = logsConsoleToolbarBlock(appSrc);
  assert.match(block, /data-testid="logs-console-expand"/);
  assert.match(block, /Expand logs console|Restore logs console/);
  assert.doesNotMatch(block, /Decrease console text size/);
  assert.doesNotMatch(block, /Increase console text size/);
  assert.doesNotMatch(block, /Reset console text size/);
  assert.doesNotMatch(block, /aria-label="Download log"/);
  assert.doesNotMatch(block, />\s*A-\s*</);
  assert.doesNotMatch(block, />\s*A\+\s*</);
});

test('Page-level console toolbar still owns font size and download log', () => {
  assert.match(appSrc, /aria-label="Decrease console text size"/);
  assert.match(appSrc, /aria-label="Increase console text size"/);
  assert.match(appSrc, /aria-label="Download log"/);
  assert.match(appSrc, /zoomConsoleText/);
  // Log output still uses page-level consoleFontSize.
  assert.match(appSrc, /fontSize: `\$\{consoleFontSize\}px`/);
});

test('Logs and Events tabs remain', () => {
  const block = logsConsoleToolbarBlock(appSrc);
  assert.match(block, /eventKey="logs"/);
  assert.match(block, /eventKey="events"/);
});
