import test from 'node:test';
import assert from 'node:assert/strict';
import {
  foldedSection,
  isLocalDocHref,
  parseAssistantMarkdown,
  parseInlines,
  sanitizeHref
} from '../src/assistantMarkdown.mjs';

test('markdown keeps bold and inline code without raw markers or html', () => {
  const inlines = parseInlines('Use **Client** and `options` <script>alert(1)</script>');
  assert.deepEqual(inlines.map(token => token.type), ['text', 'strong', 'text', 'code', 'text']);
  assert.equal(inlines.find(token => token.type === 'strong').text, 'Client');
  assert.equal(inlines.find(token => token.type === 'code').text, 'options');
  assert.equal(inlines.some(token => token.text.includes('<')), false);
  assert.equal(inlines.some(token => String(token.text).includes('**')), false);
});

test('inline links are sanitized and javascript hrefs are dropped', () => {
  const safe = parseInlines('See [docs](docs/preflight-user-guide/assistant.md) and [x](javascript:alert(1))');
  assert.equal(safe.find(t => t.type === 'link')?.href, 'docs/preflight-user-guide/assistant.md');
  assert.equal(safe.some(t => t.type === 'link' && /javascript/i.test(t.href || '')), false);
  assert.equal(sanitizeHref('javascript:alert(1)'), '');
  assert.equal(sanitizeHref('https://example.invalid/path'), 'https://example.invalid/path');
  assert.equal(isLocalDocHref('docs/assistant.md'), true);
  assert.equal(isLocalDocHref('https://example.invalid'), false);
});

test('lists, headings, tables, quotes, hr, and fenced command are blocks', () => {
  const blocks = parseAssistantMarkdown([
    '# Create Admin HTPasswd User',
    '',
    'Creates a user.',
    '',
    'Problem',
    'The **client** failed.',
    '',
    '## Current configuration',
    '',
    '| Setting | Value |',
    '| --- | --- |',
    '| OpenShift API | https://api.example:6443 |',
    '| State | present |',
    '',
    '> Ask a follow-up.',
    '',
    '---',
    '',
    'Resolution',
    '1. Check the token',
    '- Retry the sync',
    '',
    'Verification',
    'Run the check.',
    '',
    '```bash',
    'oc get route',
    '```'
  ].join('\n'));

  assert.equal(blocks[0].type, 'heading');
  assert.equal(blocks[0].level, 1);
  assert.equal(blocks[0].text, 'Create Admin HTPasswd User');
  assert.equal(blocks.some(block => block.type === 'table' && block.rows.length === 2), true);
  assert.equal(blocks.some(block => block.type === 'blockquote'), true);
  assert.equal(blocks.some(block => block.type === 'hr'), true);
  assert.equal(
    blocks.filter(block => block.type === 'heading').map(block => block.text).join('|'),
    'Create Admin HTPasswd User|Problem|Current configuration|Resolution|Verification'
  );
  assert.equal(blocks.some(block => block.type === 'list' && block.ordered), true);
  assert.equal(blocks.some(block => block.type === 'list' && !block.ordered), true);
  const code = blocks.find(block => block.type === 'code');
  assert.equal(code?.language, 'bash');
  assert.equal(code?.text, 'oc get route');
  assert.equal(foldedSection('Verification'), 'Verification');
  assert.equal(foldedSection('Problem'), '');
  assert.equal(foldedSection('Additional details'), 'Additional details');
});
