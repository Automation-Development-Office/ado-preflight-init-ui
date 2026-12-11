/**
 * PriorRunNotice — collapsible presentation contract (Step 6).
 * Presentation only: expansion is local and collapsed by default; comparison/actions unchanged.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../src/PriorRunNotice.jsx', import.meta.url), 'utf8');

test('PriorRunNotice uses PatternFly ExpandableSection collapsed by default', () => {
  assert.match(src, /from '@patternfly\/react-core'/);
  assert.match(src, /ExpandableSection/);
  assert.match(src, /const \[expanded, setExpanded\] = useState\(false\)/);
  assert.match(src, /toggleContent=/);
  assert.match(src, /data-testid="prior-run-notice-toggle"/);
  assert.match(src, /onToggle=\{\(_, next\) => setExpanded\(Boolean\(next\)\)\}/);
  assert.doesNotMatch(src, /useEffect\s*\(/, 'expansion must not react to polling props');
  assert.doesNotMatch(src, /setExpanded\s*\(\s*true\s*\)/, 'must not auto-expand');
});

test('PriorRunNotice keeps title and short description in the toggle header', () => {
  assert.match(src, /\{copy\.title\}/);
  assert.match(src, /\{copy\.body\}/);
  const titleAt = src.indexOf('{copy.title}');
  const bodyAt = src.indexOf('{copy.body}');
  const comparisonAt = src.indexOf('data-testid="prior-run-comparison"');
  assert.ok(titleAt > 0 && bodyAt > titleAt && comparisonAt > bodyAt);
  assert.ok(titleAt < comparisonAt, 'title stays in the header above the comparison');
});

test('PriorRunNotice keeps comparison, actions, and View changes behind the expand', () => {
  const expandOpen = src.indexOf('<ExpandableSection');
  const expandClose = src.indexOf('</ExpandableSection>');
  assert.ok(expandOpen > 0 && expandClose > expandOpen);
  const children = src.slice(expandOpen, expandClose);
  assert.match(children, /data-testid="prior-run-comparison"/);
  assert.match(children, /data-testid="prior-run-view"/);
  assert.match(children, /data-testid="prior-run-back"/);
  assert.match(children, /data-testid="prior-run-review"/);
  assert.match(children, /data-testid="prior-run-changes"/);
  assert.match(children, /View previous run/);
  assert.match(children, /Review &amp; Validate/);
  assert.match(children, /View changes/);
});

test('PriorRunNotice preserves card chrome and mode test ids', () => {
  assert.match(src, /role="status"/);
  assert.match(src, /prior-run-notice/);
  assert.match(src, /prior-run-history-banner/);
  assert.match(src, /active-run-notice/);
  assert.match(src, /#f5f9ff/);
  assert.match(src, /borderRadius: 6/);
  assert.match(src, /data-expanded=\{expanded \? 'true' : 'false'\}/);
});
