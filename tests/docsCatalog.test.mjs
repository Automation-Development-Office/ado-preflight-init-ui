import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DOC_CATEGORIES, parseFrontmatter, categorizeDocument, documentTitle, buildDocsToc,
  searchDocuments, groupSearchResults, relatedDocuments, extractHelpId, parseDocBlocks,
  parseDocInlines, findComponentDocument, friendlyRoleName, documentRoleLabel, suggestDocQueries,
  prepareArticleView, highlightMatches, guideNavigationTarget
} from '../src/docsCatalog.mjs';
import { loadAssistantKnowledge } from '../src/docsKnowledge.mjs';
import { answerQuestion } from '../src/assistantKnowledge.mjs';

const G = 'ado-preflight-ui/docs/preflight-user-guide';
const docs = [
  { path: `${G}/README.md`, text: '---\nkeywords: overview, start\n---\n\n# Preflight Init user guide\n\nThis guide explains the preflight form from start to finish.\n' },
  { path: `${G}/toolbar-and-json.md`, text: '---\nkeywords: download json, import json\n---\n\n# Toolbar and JSON\n\n## Download JSON\n<!-- help-id: toolbar.download_json -->\n\nDownload the scrubbed preflight JSON for the CLI.\n' },
  { path: `${G}/install-aap.md`, text: '# Install AAP\n\nInstall a new Ansible Automation Platform on OpenShift.\n' },
  { path: `${G}/onboarding.md`, text: '# Onboarding\n\nOnboard an existing AAP into ADO.\n' },
  { path: `${G}/configure-openshift.md`, text: '# Configure OpenShift\n\nConfigure an existing cluster.\n' },
  { path: `${G}/git-configuration.md`, text: '# Git configuration\n\nConfigure auto-push and tokens.\n' },
  { path: `${G}/components.md`, text: '# Components\n\nPick the apps to bootstrap.\n' },
  { path: 'infra.automation_development_office/roles/ocp_nfs_storage/README.md', text: '# ocp_nfs_storage\n\nInstalls the NFS CSI driver and a StorageClass.\n' },
  { path: 'ado-preflight-ui/docs/troubleshooting/aap-inventory-timeout.md', text: '---\nid: aap-inventory-timeout\ncomponent: aap\nkeywords: inventory, timeout\n---\n\n# AAP inventory request timeout\n\n## Problem\n\nBootstrap fails while syncing the inventory because the request times out.\n' },
  { path: 'ado-preflight-ui/docs/troubleshooting/git-tls.md', text: '---\nid: git-tls\nkeywords: tls, git, certificate\n---\n\n# Git TLS failures\n\n## Problem\n\nGit push fails with a certificate error against the SCM host.\n' },
  { path: 'ado-preflight-ui/known-bugs.md', text: '# Known bugs\n\nA list of known issues in this build of the form.\n' },
  { path: 'infra.automation_development_office/.pytest_cache/README.md', text: '# pytest cache directory' },
  { path: 'infra.automation_development_office/AGENTS.md', text: '# AGENTS' },
  { path: 'infra.automation_development_office/roles/x/molecule/README.md', text: '# molecule' }
];

test('categorizeDocument follows path rules and skips unrelated files', () => {
  const cat = p => categorizeDocument(p, '');
  assert.equal(cat('ado-preflight-ui/docs/troubleshooting/git-tls.md'), 'troubleshooting');
  assert.equal(cat('ado-preflight-ui/docs/TROUBLESHOOTING.md'), 'troubleshooting');
  assert.equal(cat('ado-preflight-ui/known-bugs.md'), 'known-bugs');
  assert.equal(cat('x/KNOWN_BUGS.md'), 'known-bugs');
  assert.equal(cat(`${G}/install-openshift.md`), 'install-onboard');
  assert.equal(cat(`${G}/onboarding.md`), 'install-onboard');
  assert.equal(cat(`${G}/configure-aap.md`), 'platform-guides');
  assert.equal(cat(`${G}/git-configuration.md`), 'platform-guides');
  assert.equal(cat(`${G}/git-integration.md`), 'platform-guides');
  assert.equal(cat(`${G}/components.md`), 'components');
  assert.equal(cat('infra.automation_development_office/roles/install_rhbk/README.md'), 'components');
  assert.equal(cat(`${G}/README.md`), 'getting-started');
  assert.equal(cat(`${G}/ado-product-roadmap.md`), 'getting-started');
  assert.equal(cat(`${G}/ado-roadmap-gap-analysis.md`), 'getting-started');
  assert.equal(cat(`${G}/wizard.md`), 'getting-started');
  assert.equal(cat(`${G}/toolbar-and-json.md`), 'getting-started');
  assert.equal(cat(`${G}/troubleshooting.md`), 'troubleshooting');
  assert.equal(cat('infra.automation_development_office/AGENTS.md'), '');
  assert.equal(cat('infra.automation_development_office/.pytest_cache/README.md'), '');
  assert.equal(cat('ado-preflight-ui/docs/RELEASING.md'), '');
  assert.equal(cat('infra.automation_development_office/roles/x/molecule/README.md'), '');
});

test('parseFrontmatter, extractHelpId and documentTitle', () => {
  const { meta, body } = parseFrontmatter('---\nid: a\nkeywords: x, y\n---\n# Hi\n');
  assert.equal(meta.id, 'a');
  assert.equal(meta.keywords, 'x, y');
  assert.equal(body.trim(), '# Hi');
  assert.deepEqual(parseFrontmatter('no fm').meta, {});
  assert.equal(extractHelpId('x\n<!-- help-id: toolbar.ado_assistant -->\n'), 'toolbar.ado_assistant');
  assert.equal(extractHelpId('nothing'), '');
  assert.equal(documentTitle('a/b.md', '---\ntitle: Custom\n---\n# Other'), 'Custom');
  assert.equal(documentTitle('a/b.md', '```\n# not me\n```\n# Real `Title`'), 'Real Title');
  assert.equal(documentTitle('a/roles/foo/README.md', 'no heading'), 'Foo');
  assert.equal(documentTitle('a/roles/install_grafana/README.md', '# Role: infra.ado.install_grafana'), 'Grafana');
  assert.equal(documentRoleLabel('a/roles/install_grafana/README.md'), 'infra.ado.install_grafana');
  assert.equal(friendlyRoleName('ocp_gitops'), 'OpenShift GitOps');
  assert.equal(documentTitle('a/git-tls.md', ''), 'Git TLS');
});

test('buildDocsToc groups, orders, and omits empty categories', () => {
  const toc = buildDocsToc(docs);
  assert.deepEqual(toc.map(g => g.categoryId), DOC_CATEGORIES.map(c => c.id));
  const gs = toc.find(g => g.categoryId === 'getting-started');
  assert.deepEqual(gs.items.map(i => i.title), ['Preflight Init user guide', 'Toolbar and JSON']);
  assert.equal(gs.items[0].keywords[0], 'overview');
  assert.ok(gs.items[0].snippet.startsWith('This guide explains'));
  assert.equal(toc.find(g => g.categoryId === 'install-onboard').items[0].title, 'Install AAP');
  const components = toc.find(g => g.categoryId === 'components');
  assert.equal(components.collapsible, true);
  assert.equal(components.items.find(i => i.path.includes('ocp_nfs_storage')).title, 'NFS Storage');
  assert.equal(components.items.find(i => i.path.includes('ocp_nfs_storage')).roleLabel, 'infra.ado.ocp_nfs_storage');
  const all = toc.flatMap(g => g.items.map(i => i.path));
  assert.ok(!all.some(p => /pytest_cache|AGENTS|molecule/.test(p)));

  const partial = buildDocsToc(docs.filter(d => /known-bugs/.test(d.path)));
  assert.deepEqual(partial.map(g => g.categoryId), ['known-bugs']);
  assert.deepEqual(buildDocsToc([]), []);
  assert.deepEqual(buildDocsToc(null), []);
});

test('groupSearchResults, findComponentDocument, and suggestDocQueries', () => {
  const hits = searchDocuments(docs, 'nfs');
  const grouped = groupSearchResults(hits);
  assert.ok(grouped.some(g => g.categoryId === 'components' && g.items.length));
  assert.deepEqual(groupSearchResults([]), []);

  const grafanaDocs = [
    ...docs,
    {
      path: 'infra.automation_development_office/roles/install_grafana/README.md',
      text: '# Role: infra.ado.install_grafana\n\nDeploys Grafana on OpenShift with OIDC options.\n'
    }
  ];
  const hit = findComponentDocument(grafanaDocs, 'grafana');
  assert.equal(hit.roleName, 'install_grafana');
  assert.equal(hit.title, 'Grafana');
  assert.equal(findComponentDocument(docs, 'missing-component-xyz'), null);

  const suggestions = suggestDocQueries(docs, 'inventory');
  assert.ok(suggestions.length > 0);
  assert.ok(suggestions[0].title);
  assert.deepEqual(suggestDocQueries(docs, 'x'), []);
});

test('searchDocuments ranks title and keyword hits first', () => {
  const hits = searchDocuments(docs, 'inventory timeout');
  assert.ok(hits.length > 0);
  assert.equal(hits[0].path, 'ado-preflight-ui/docs/troubleshooting/aap-inventory-timeout.md');
  assert.equal(hits[0].categoryId, 'troubleshooting');
  assert.ok(hits[0].score > 0 && hits[0].snippet);

  assert.equal(searchDocuments(docs, 'download json')[0].path, `${G}/toolbar-and-json.md`);
  assert.equal(searchDocuments(docs, 'nfs csi')[0].categoryId, 'components');
  assert.deepEqual(searchDocuments(docs, ''), []);
  assert.deepEqual(searchDocuments(docs, 'zzzzqqqq'), []);
  assert.ok(searchDocuments(docs, 'git').every(h => h.score > 0));
});

test('relatedDocuments excludes self and prefers same folder/keywords', () => {
  const rel = relatedDocuments(docs, 'ado-preflight-ui/docs/troubleshooting/git-tls.md', 5);
  assert.ok(rel.length >= 1);
  assert.equal(rel[0].path, 'ado-preflight-ui/docs/troubleshooting/aap-inventory-timeout.md');
  assert.ok(!rel.some(r => r.path.endsWith('git-tls.md')));
  assert.ok(relatedDocuments(docs, `${G}/README.md`, 2).length <= 2);
  assert.deepEqual(relatedDocuments(docs, 'missing.md'), []);
});

test('markdown blocks: headings, lists, code, tables, no raw HTML', () => {
  const blocks = parseDocBlocks([
    '---', 'keywords: a', '---', '# Title', '<!-- help-id: a.b -->', '',
    'Para with `code` and **bold** and [site](https://x.test) and [rel](other.md).', '',
    '- one', '- two', '', '1. first', '2. second', '',
    '```bash', 'echo "<script>alert(1)</script>"', '```', '',
    '| A | B |', '|---|---|', '| 1 | 2 |', '', '<img src=x onerror=alert(1)>'
  ].join('\n'));
  assert.deepEqual(blocks.map(b => b.type), ['heading', 'paragraph', 'list', 'list', 'code', 'table', 'paragraph']);
  assert.equal(blocks[2].ordered, false);
  assert.equal(blocks[3].ordered, true);
  assert.equal(blocks[4].lang, 'bash');
  assert.deepEqual(blocks[5].header, ['A', 'B']);
  assert.deepEqual(blocks[5].rows, [['1', '2']]);
  assert.ok(!JSON.stringify(blocks).includes('help-id'));

  const inl = parseDocInlines(blocks[1].text);
  // A relative link to another document is a link (the viewer opens it in the workspace).
  assert.deepEqual(inl.map(t => t.type), ['text', 'code', 'text', 'strong', 'text', 'link', 'text', 'link', 'text']);
  assert.deepEqual(inl.filter(t => t.type === 'link').map(t => t.href), ['https://x.test', 'other.md']);
  assert.deepEqual(parseDocInlines('[sec](#a-section) [doc](p.md#s)').map(t => t.type), ['link', 'text', 'link']);
  // A link to a file that is not documentation stays plain text.
  assert.deepEqual(parseDocInlines('[script](../../restart_pod.sh)').map(t => t.type), ['text']);
  assert.ok(!parseDocInlines('[bad](javascript:alert(1))').some(t => t.type === 'link'));
});

test('loadAssistantKnowledge falls back and reports clear errors', async () => {
  const calls = [];
  const ok = { ok: true, status: 200, json: async () => ({ documents: [{ path: 'a.md', text: 'x' }] }) };
  const loaded = await loadAssistantKnowledge(async url => {
    calls.push(url);
    return url === '/api/assistant/knowledge' ? { ok: false, status: 404 } : ok;
  });
  assert.deepEqual(calls, ['/api/assistant/knowledge', '/assistant-knowledge.json']);
  assert.equal(loaded.source, '/assistant-knowledge.json');
  assert.deepEqual(loaded.documents, [{ path: 'a.md', text: 'x' }]);

  const primary = await loadAssistantKnowledge(async () => ok);
  assert.equal(primary.source, '/api/assistant/knowledge');

  await assert.rejects(
    loadAssistantKnowledge(async () => { throw new Error('offline'); }),
    /Documentation bundle unavailable.*offline/
  );
  await assert.rejects(loadAssistantKnowledge(async () => ({ ok: true, json: async () => ({}) })), /no documents/);
});

test('prepareArticleView drops duplicate title and merges meta headings', () => {
  const md = [
    '# Bootstrap Execution & Monitoring',
    '',
    'Run your generated automation and monitor progress.',
    '',
    '## What is it?',
    '',
    'A guide for Step 6 execution.',
    '',
    '## What does it do?',
    '',
    'Shows logs and workflow progress.',
    '',
    '## How it works',
    '',
    'Preflight Init generates and runs bootstrap.',
    '',
    '1. Review',
    '2. Generate',
    '3. Run',
    '4. Monitor',
    '',
    '## Before clearing the workspace',
    '',
    'Check for an active bootstrap run.',
    '',
    '## Workspace cleanup',
    '',
    'Flushing clears local artifacts only.'
  ].join('\n');

  const view = prepareArticleView(md, 'Bootstrap Execution & Monitoring');
  assert.equal(view.lede, 'Run your generated automation and monitor progress.');
  assert.ok(!view.blocks.some(b => b.type === 'heading' && /Bootstrap Execution/i.test(b.title || b.text || '')));
  const overview = view.blocks.find(b => b.type === 'section' && b.quiet);
  assert.ok(overview);
  assert.equal(overview.title, 'Overview');
  assert.ok(overview.blocks.some(b => b.type === 'heading' && /What does it do/i.test(b.text)));
  const how = view.blocks.find(b => b.type === 'procedure' && /How it works/i.test(b.title));
  assert.ok(how);
  assert.ok(how.blocks.some(b => b.type === 'list' && b.ordered));
  const warn = view.blocks.find(b => b.type === 'callout' && b.tone === 'warning');
  assert.ok(warn);
  assert.match(warn.title, /Before clearing/i);
  assert.ok(view.outline.some(o => /How it works/i.test(o.title)));
  assert.ok(!view.outline.some(o => o.title === 'Overview'));
});

test('highlightMatches marks search tokens', () => {
  const parts = highlightMatches('Bootstrap Execution & Monitoring', 'bootstrap monitor');
  assert.ok(parts.some(p => p.type === 'mark' && /Bootstrap/i.test(p.text)));
  assert.ok(parts.some(p => p.type === 'mark' && /Monitor/i.test(p.text)));
  assert.deepEqual(highlightMatches('plain', 'x'), [{ type: 'text', text: 'plain' }]);
  assert.deepEqual(highlightMatches('', 'bootstrap'), [{ type: 'text', text: '' }]);
});

test('guideNavigationTarget maps known guides', () => {
  assert.deepEqual(
    guideNavigationTarget(`${G}/bootstrap-execution.md`),
    { type: 'wizard', step: 'execution' }
  );
  assert.deepEqual(
    guideNavigationTarget(`${G}/git-configuration.md`),
    { type: 'wizard', step: 'path' }
  );
  assert.equal(guideNavigationTarget(`${G}/configure-openshift.md`).type, 'help');
  assert.equal(guideNavigationTarget('roles/install_grafana/README.md'), null);
});

test('real bundle builds a TOC and answerQuestion is unaffected', () => {
  const { documents } = JSON.parse(readFileSync(new URL('../public/assistant-knowledge.json', import.meta.url)));
  const toc = buildDocsToc(documents);
  assert.ok(toc.length >= 5);
  assert.ok(toc.find(g => g.categoryId === 'troubleshooting').items.length >= 5);
  assert.ok(searchDocuments(documents, 'inventory timeout')[0].categoryId === 'troubleshooting');
  assert.equal(typeof answerQuestion('inventory timeout', documents, []).answer, 'string');
});
