// Documentation alignment: README, guides, component pages, in-app help links, and the
// offline Assistant must agree with each other and with the UI source.
//
// No DOM test runner is installed, so UI wiring is checked through the pure modules the
// components call (docsCatalog.mjs, componentHelp.mjs, uiHelpRegistry.mjs,
// assistantKnowledge.mjs) plus source checks that the JSX actually calls them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  assistantDocTarget,
  documentSectionIds,
  guideNavigationTarget,
  resolveDocLink,
  slugifyHeading
} from '../src/docsCatalog.mjs';
import { answerQuestion, isComponentGuidePath, rankDocuments } from '../src/assistantKnowledge.mjs';
import { findBrokenLinks, linksIn } from '../src/docChecks.mjs';
import {
  BUNDLE_PREFIX,
  CATALOG_COMPONENT_IDS,
  COMPONENT_SECTIONS,
  componentDocRelativePath,
  componentHelpLinks,
  fieldHelpTarget,
  isSecretFieldPath
} from '../src/componentHelp.mjs';
import { UI_HELP_ENTRIES } from '../src/uiHelpRegistry.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = rel => readFileSync(join(root, rel), 'utf8');
const bundle = JSON.parse(read('public/assistant-knowledge.json'));
const bundleByPath = new Map(bundle.documents.map(doc => [doc.path, doc]));

function markdownFiles(dir) {
  return readdirSync(join(root, dir))
    .filter(name => name.endsWith('.md'))
    .sort()
    .map(name => `${dir}/${name}`);
}

const GUIDE_FILES = markdownFiles('docs/preflight-user-guide');
const COMPONENT_FILES = markdownFiles('docs/components');
const SOURCE_FILES = ['README.md', ...GUIDE_FILES, ...COMPONENT_FILES];

const sectionIdsFor = rel => documentSectionIds(read(rel));
const bundlePathFor = rel => `${BUNDLE_PREFIX}${rel}`;

// ---------------------------------------------------------------------------
// Links and anchors
// ---------------------------------------------------------------------------

test('every relative link in the README, guides, and component pages resolves to a file and section', () => {
  // Same rule the build gate (scripts/check-docs-fresh.mjs) applies.
  const broken = findBrokenLinks(new Map(SOURCE_FILES.map(rel => [rel, read(rel)])), {
    read: rel => (existsSync(join(root, rel)) && statSync(join(root, rel)).isFile() ? read(rel) : null),
    exists: rel => existsSync(join(root, rel))
  });
  assert.deepEqual(broken, []);
});

test('every guide and component page is reachable from its index', () => {
  const guideIndex = read('docs/preflight-user-guide/README.md');
  const missing = GUIDE_FILES
    .filter(rel => !/README\.md$/.test(rel))
    // Roadmap and lifecycle pages are indexed; every guide must be linked from the index.
    .filter(rel => !guideIndex.includes(`](${rel.split('/').pop()})`));
  assert.deepEqual(missing, [], 'guides missing from docs/preflight-user-guide/README.md');
  const componentIndex = read('docs/components/README.md');
  const unlinked = CATALOG_COMPONENT_IDS.filter(id => !componentIndex.includes(`(${id}.md)`));
  assert.deepEqual(unlinked, [], 'component pages missing from docs/components/README.md');
});

// ---------------------------------------------------------------------------
// Help registry, component links, field links
// ---------------------------------------------------------------------------

test('every registry entry opens an existing guide and, when it names one, an existing section', () => {
  const problems = [];
  UI_HELP_ENTRIES.forEach(entry => {
    if (!existsSync(join(root, entry.doc))) {
      problems.push(`${entry.id}: missing doc ${entry.doc}`);
      return;
    }
    if (entry.section && !sectionIdsFor(entry.doc).has(entry.section)) {
      problems.push(`${entry.id}: no section "${entry.section}" in ${entry.doc}`);
    }
  });
  assert.deepEqual(problems, []);
});

test('every catalog component has a page with the standard sections and its help marker', () => {
  const required = [
    COMPONENT_SECTIONS.overview, COMPONENT_SECTIONS.required, COMPONENT_SECTIONS.fields,
    COMPONENT_SECTIONS.connectivity, COMPONENT_SECTIONS.runs, COMPONENT_SECTIONS.verify,
    COMPONENT_SECTIONS.troubleshooting, COMPONENT_SECTIONS.status, 'purpose', 'prerequisites'
  ];
  const problems = [];
  CATALOG_COMPONENT_IDS.forEach(id => {
    const rel = componentDocRelativePath(id);
    if (!existsSync(join(root, rel))) {
      problems.push(`${id}: missing ${rel}`);
      return;
    }
    const ids = sectionIdsFor(rel);
    required.filter(section => !ids.has(section)).forEach(section => problems.push(`${id}: no "${section}" section`));
    if (!read(rel).includes(`<!-- help-id: component.${id} -->`)) problems.push(`${id}: no help-id marker`);
  });
  assert.deepEqual(problems, []);
  assert.ok(CATALOG_COMPONENT_IDS.length >= 40, 'catalog unexpectedly small');
});

test('component card links (Ask, Configuration help, Troubleshooting) open real sections', () => {
  const problems = [];
  CATALOG_COMPONENT_IDS.forEach(id => {
    const links = componentHelpLinks(id);
    assert.deepEqual(links.map(link => link.text), ['What does this do?', 'Configuration help', 'Troubleshooting']);
    links.filter(link => link.kind === 'docs').forEach(link => {
      assert.ok(link.path.startsWith(BUNDLE_PREFIX));
      const rel = link.path.slice(BUNDLE_PREFIX.length);
      if (!bundleByPath.has(link.path)) problems.push(`${id}: ${link.path} not in the Assistant bundle`);
      if (!sectionIdsFor(rel).has(link.section)) problems.push(`${id}: ${rel} has no "${link.section}"`);
    });
    const ask = links.find(link => link.kind === 'ask');
    assert.ok(ask.ask.length > 10);
  });
  assert.deepEqual(problems, []);
});

test('field help resolves to a real section for component, OpenShift option, AAP, OpenShift, and Git fields', () => {
  const samples = [
    'component_config.grafana.hostname',
    'component_config.stig.mode',
    'component_config.satellite.organization',
    'component_config.cert_manager.ingress_tls_crt',
    'openshift.api_host',
    'openshift.nfs_server',
    'openshift.banner_text',
    'aap.hostname',
    'git.url'
  ];
  samples.forEach(path => {
    const target = fieldHelpTarget(path);
    assert.ok(target, `no help target for ${path}`);
    const rel = target.docPath.slice(BUNDLE_PREFIX.length);
    assert.ok(existsSync(join(root, rel)), `${path}: missing ${rel}`);
    if (target.section) assert.ok(sectionIdsFor(rel).has(target.section), `${path}: no "${target.section}" in ${rel}`);
  });
});

test('component pages carry exactly their own help marker', () => {
  const wrong = [];
  COMPONENT_FILES.filter(rel => !/README\.md$/.test(rel)).forEach(rel => {
    const id = rel.split('/').pop().replace(/\.md$/, '');
    const markers = [...read(rel).matchAll(/<!--\s*help-id:\s*([^\s]+)\s*-->/g)].map(match => match[1]);
    if (markers.length !== 1 || markers[0] !== `component.${id}`) wrong.push(`${rel}: ${markers.join(', ') || 'none'}`);
  });
  assert.deepEqual(wrong, []);
});

test('links from bundled guides open in the Documentation workspace (target is in the bundle)', () => {
  const unreachable = [];
  SOURCE_FILES.forEach(from => {
    linksIn(read(from)).forEach(href => {
      const doc = resolveDocLink(from, href);
      if (doc?.kind !== 'doc') return;
      if (!bundleByPath.has(bundlePathFor(doc.path))) unreachable.push(`${from}: ${href}`);
    });
  });
  // Repository-only pages (coverage matrices, release notes) are linked for maintainers on GitHub;
  // the in-app viewer cannot open them. Keep this list explicit so new ones are a decision.
  const allowed = new Set([
    'README.md: docs/RELEASING.md',
    'README.md: docs/ADO_DEVELOPMENT_MODEL.md'
  ]);
  const unexpected = unreachable.filter(item => !allowed.has(item) && !/\.\.\/coverage\//.test(item) && !/docs\/coverage\//.test(item));
  assert.deepEqual(unexpected, []);
});

// ---------------------------------------------------------------------------
// README / guides match the implementation
// ---------------------------------------------------------------------------

test('component pages are not stale relative to the form source and bundled collection', () => {
  const run = spawnSync(process.execPath, ['scripts/generate-component-docs.mjs', '--check'], { cwd: root, encoding: 'utf8' });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
});

test('the six step names in the UI, README, and wizard guide are identical and in order', () => {
  const app = read('src/App.jsx');
  const block = app.slice(app.indexOf('const initSteps = ['), app.indexOf('];', app.indexOf('const initSteps = [')));
  const titles = [...block.matchAll(/title: '([^']+)'/g)].map(match => match[1]);
  assert.equal(titles.length, 6);
  [read('README.md'), read('docs/preflight-user-guide/wizard.md')].forEach((text, index) => {
    let at = -1;
    titles.forEach(title => {
      const next = text.indexOf(`| ${title} |`, at + 1);
      assert.ok(next > at, `${index === 0 ? 'README.md' : 'wizard.md'} step table is missing or reorders "${title}"`);
      at = next;
    });
  });
  titles.forEach((title, index) => {
    // Step 2 is titled "Git configuration" in the step list; its card is "Git Configuration".
    assert.ok(read('README.md').includes(`### Step ${index + 1} — ${title}`), `README section for step ${index + 1}`);
  });
});

test('documentation does not describe the removed category-based UI or obsolete names', () => {
  const forbidden = [
    /Core Environment/,
    /OpenShift Options/,
    /Component Configuration/,
    /Run Components/,
    /OpenShift Apps\s*→/,
    /Bootstrap Components/,
    /Main Screen/,
    /Ansible Automation Platform Configuration/,
    /ADO Pre-Flight UI/
  ];
  const scanned = [...SOURCE_FILES, 'docs/ADO_ASSISTANT.md', 'src/AdoAssistant.jsx', 'src/playbookExplain.mjs',
    'src/assistantKnowledge.mjs', 'src/assistantAnswerProvider.mjs', 'src/assistantSessionContext.mjs'];
  const hits = [];
  scanned.forEach(rel => {
    const text = read(rel);
    forbidden.forEach(pattern => { if (pattern.test(text)) hits.push(`${rel}: ${pattern}`); });
  });
  assert.deepEqual(hits, []);
  const typo = ['src/AdoAssistant.jsx', 'src/playbookExplain.mjs', 'src/assistantKnowledge.mjs',
    'src/assistantAnswerProvider.mjs', 'src/assistantSessionContext.mjs', ...GUIDE_FILES, 'README.md']
    .filter(rel => /Contoller/.test(read(rel)));
  assert.deepEqual(typo, [], 'Assistant and guide text must spell Controller correctly');
});

test('README does not claim features the UI does not have', () => {
  const readme = read('README.md');
  // Removed or API-only: the README must not present them as UI controls.
  assert.doesNotMatch(readme, /Review & Publish panel (opens|lets|shows)/);
  assert.doesNotMatch(readme, /ADO_MOUNT_COLLECTIONS|ADO_INSTALL_COLLECTIONS_LOCAL/);
  // Things it does name as UI controls must exist in the UI source.
  const ui = read('src/App.jsx') + read('src/PlaybookRunnerPanel.jsx');
  ['Run Bootstrap', 'Run Selected Playbooks', 'Simulation Mode', 'Generated Playbooks', 'Common extra vars',
    'Show Collections', 'Import JSON', 'Download JSON', 'Flush', 'Run History', 'Documentation'
  ].forEach(label => assert.ok(ui.includes(label), `README names "${label}" but the UI source does not contain it`));
});

// ---------------------------------------------------------------------------
// One source: the Assistant bundle is the docs
// ---------------------------------------------------------------------------

test('the Assistant bundle contains the current text of the README, guides, and component pages', () => {
  const stale = [];
  SOURCE_FILES.forEach(rel => {
    const doc = bundleByPath.get(bundlePathFor(rel));
    if (!doc) stale.push(`${rel}: not in bundle`);
    else if (doc.text !== read(rel)) stale.push(`${rel}: bundle text differs (run scripts/build-assistant-knowledge.py)`);
  });
  assert.deepEqual(stale, []);
});

test('the Assistant keeps no separate copy of the documentation text', () => {
  // Hard-coded answers are only allowed for walkthrough intents and role-README facts.
  const source = read('src/assistantKnowledge.mjs');
  assert.doesNotMatch(source, /OpenShift Options|NFS CSI tab|Storage class → NFS/);
  assert.match(source, /pickUiGuideSection\(page/);
});

// ---------------------------------------------------------------------------
// Assistant retrieval and citations
// ---------------------------------------------------------------------------

const path = rel => bundlePathFor(rel);
const REPRESENTATIVE = [
  { q: 'How do I connect to AAP?', top: 'docs/preflight-user-guide/platforms.md', section: 'aap-tab' },
  { q: 'What does the OpenShift tab need?', top: 'docs/preflight-user-guide/platforms.md', section: 'openshift-tab' },
  { q: 'What does Satellite do?', top: 'docs/components/satellite.md', section: 'purpose' },
  { q: 'What are the required fields for RHEL?', top: 'docs/components/rhel.md', section: 'required-fields' },
  { q: 'How do I configure STIG hardening?', top: 'docs/components/stig.md', section: 'purpose' },
  { q: 'How does STIG work in a disconnected environment?', top: 'docs/components/stig.md', section: 'connected-and-disconnected' },
  { q: 'What are the prerequisites for OpenShift Virtualization?', top: 'docs/components/ocp_virtualization.md', section: 'prerequisites' },
  { q: 'Is Satellite implemented?', top: 'docs/components/satellite.md', section: 'implementation-status' },
  { q: 'How do I install NFS CSI?', top: 'docs/components/storage_class.md', section: 'purpose' },
  { q: 'What is Step 3?', top: 'docs/preflight-user-guide/platforms.md', section: 'step-3-tabs' },
  { q: 'Where is Run History?', top: 'docs/preflight-user-guide/bootstrap-execution.md', section: 'run-history' }
];

test('representative questions land on the right guide and section', () => {
  REPRESENTATIVE.forEach(({ q, top, section }) => {
    const result = answerQuestion(q, bundle.documents, []);
    assert.equal(result.kind, 'documented', q);
    assert.equal(result.documents[0].path, path(top), `top source for: ${q}`);
    assert.equal(result.documents[0].section, section, `section for: ${q}`);
  });
});

test('component pages outrank the roadmap, and roadmap questions still reach the roadmap', () => {
  const live = rankDocuments('How do I configure STIG hardening?', bundle.documents)[0].doc.path;
  assert.equal(live, path('docs/components/stig.md'));
  const plan = answerQuestion('What is on the STIG roadmap?', bundle.documents, []);
  assert.match(plan.documents[0].path, /roadmap/);
});

test('asking about each catalog component returns that component page', () => {
  const misses = [];
  CATALOG_COMPONENT_IDS.forEach(id => {
    const ask = componentHelpLinks(id).find(link => link.kind === 'ask').ask;
    const result = answerQuestion(ask, bundle.documents, []);
    if (result.documents[0]?.path !== path(componentDocRelativePath(id))) {
      misses.push(`${id} -> ${result.documents[0]?.path || result.kind}`);
    }
  });
  // A component whose display name is also a very common word may be shared; none are expected to miss.
  assert.deepEqual(misses, []);
});

test('every help-registry ask gets a documented answer with valid citations', () => {
  const problems = [];
  UI_HELP_ENTRIES.forEach(entry => {
    const result = answerQuestion(entry.ask, bundle.documents, []);
    if (result.kind === 'none' || result.kind === 'unavailable') problems.push(`${entry.id}: ${result.kind}`);
  });
  assert.deepEqual(problems, []);
});

test('every citation points at a bundled document and an existing section', () => {
  const questions = [
    ...REPRESENTATIVE.map(item => item.q),
    ...UI_HELP_ENTRIES.map(entry => entry.ask),
    'git tls', 'inventory timeout', 'Install AAP on RHEL', 'what is a profile?'
  ];
  const problems = [];
  questions.forEach(q => {
    answerQuestion(q, bundle.documents, []).documents.forEach(doc => {
      const bundled = bundleByPath.get(doc.path);
      if (!bundled) {
        problems.push(`${q}: ${doc.path} not in bundle`);
        return;
      }
      if (doc.section) {
        if (!documentSectionIds(bundled.text).has(doc.section)) problems.push(`${q}: ${doc.path}#${doc.section} missing`);
        if (slugifyHeading(doc.sectionTitle) !== doc.section) problems.push(`${q}: section title/id mismatch`);
      }
    });
  });
  assert.deepEqual(problems, []);
});

test('unsupported questions are refused instead of invented', () => {
  const result = answerQuestion('who won the baseball championship', bundle.documents, []);
  assert.equal(result.documents.length, 0);
  assert.match(result.answer, /will not invent/i);
});

test('under-construction and unvalidated features are labelled in answers, not described as working', () => {
  const tls = answerQuestion('What does Global TLS apply to all connections do?', bundle.documents, []);
  assert.match(tls.answer, /every connection/i);
  assert.doesNotMatch(tls.answer, /Under Construction/i);
  const readiness = answerQuestion('What does Not validated mean?', bundle.documents, []);
  assert.match(readiness.answer, /no required-field check/i);
});

test('NFS and default-ingress answers come from component pages and mention no removed UI', () => {
  ['How do I install NFS CSI?', 'How do I configure the default ingress certificate?'].forEach(q => {
    const result = answerQuestion(q, bundle.documents, []);
    assert.ok(isComponentGuidePath(result.documents[0].path), q);
    assert.ok(result.documents.some(doc => /\/roles\/.+\/README\.md$/.test(doc.path)), `${q}: role README cited`);
    assert.doesNotMatch(result.answer, /OpenShift Options|Core Environment|NFS CSI tab/);
  });
});

test('component docs never state a default value for a secret-like field', () => {
  const leaks = [];
  COMPONENT_FILES.forEach(rel => {
    read(rel).split('\n').forEach(line => {
      // | Label | `path` | default | Required | Example |
      const cells = line.split('|').map(cell => cell.trim());
      if (cells.length < 6) return;
      const fieldPath = cells[2].replace(/`/g, '');
      if (!/^[a-z_]+(\.[a-z0-9_-]+)+$/i.test(fieldPath) || !isSecretFieldPath(fieldPath)) return;
      const def = cells[3];
      if (def && !def.startsWith('—')) leaks.push(`${rel}: ${fieldPath} default ${def}`);
    });
  });
  assert.deepEqual(leaks, []);
});

// ---------------------------------------------------------------------------
// Assistant and Documentation navigation (pure functions the components call)
// ---------------------------------------------------------------------------

test('assistantDocTarget opens the cited section with the right category', () => {
  assert.deepEqual(
    assistantDocTarget('ado-preflight-ui/docs/components/stig.md', 'required-fields'),
    { path: 'ado-preflight-ui/docs/components/stig.md', category: 'components', section: 'required-fields' }
  );
  assert.deepEqual(
    assistantDocTarget('docs/preflight-user-guide/platforms.md', '#aap-tab'),
    { path: 'ado-preflight-ui/docs/preflight-user-guide/platforms.md', category: 'getting-started', section: 'aap-tab' }
  );
  assert.equal(assistantDocTarget('ado-preflight-ui/docs/troubleshooting/git-tls.md').category, 'troubleshooting');
  assert.equal(assistantDocTarget('ado-preflight-ui/docs/preflight-user-guide/troubleshooting.md').category, 'troubleshooting');
  const role = assistantDocTarget('infra.automation_development_office/roles/ocp_acm/README.md', 'usage');
  assert.equal(role.category, 'components');
  assert.equal(role.section, 'usage');
  assert.deepEqual(assistantDocTarget(''), {});
});

test('component pages map back to the Step 4 form from the Documentation workspace', () => {
  assert.deepEqual(
    guideNavigationTarget(bundlePathFor('docs/components/stig.md')),
    { type: 'component', componentId: 'stig' }
  );
  assert.equal(guideNavigationTarget(bundlePathFor('docs/preflight-user-guide/platforms.md')).step, 'platforms');
});

test('the JSX calls the navigation helpers (wiring)', () => {
  const assistant = read('src/AdoAssistant.jsx');
  assert.match(assistant, /onOpenDoc\?\.\(doc\.path, doc\.section/, 'Assistant sources must pass the cited section');
  assert.match(assistant, /doc\.sectionTitle/, 'Assistant sources must show the section title');
  assert.match(assistant, /onOpenDoc\?\.\(hashAt >= 0/, 'in-answer links must pass their #section');
  const app = read('src/App.jsx');
  assert.match(app, /assistantDocTarget\(docPath, section\)/);
  assert.match(app, /renderComponentHelpLinks/);
  assert.match(app, /renderStepHelpLinks/);
  const workspace = read('src/DocumentationWorkspace.jsx');
  assert.match(workspace, /initialSection/);
  assert.match(workspace, /pendingSection/);
});

test('the Assistant and documentation modules need no network', () => {
  ['src/assistantKnowledge.mjs', 'src/assistantAnswerProvider.mjs', 'src/docsCatalog.mjs', 'src/docSlug.mjs',
    'src/componentHelp.mjs', 'src/uiHelpRegistry.mjs'].forEach(rel => {
    assert.doesNotMatch(read(rel), /\bfetch\s*\(|XMLHttpRequest|WebSocket|navigator\.sendBeacon/, rel);
  });
  // The drawer loads its bundle from the pod it is served by (same origin), nothing else.
  const urls = [...read('src/AdoAssistant.jsx').matchAll(/load\('([^']+)'\)/g)].map(match => match[1]);
  assert.deepEqual(urls, ['/api/assistant/knowledge', '/assistant-knowledge.json']);
  assert.ok(statSync(join(root, 'public/assistant-knowledge.json')).size > 1000);
});
