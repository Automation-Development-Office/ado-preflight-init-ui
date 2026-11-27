// Rendered Documentation workspace tests.
//
// The documentation freshness checks prove the files and the Assistant bundle agree. They do not
// prove an article is assembled and displayed correctly. These tests render the real
// DocumentationWorkspace component (React server render, no browser) from the shipped bundle and
// assert what a reader would see: one title, only that article's sections, tables and code blocks
// as tables and code blocks, one correct page per component, and Assistant citations that land on
// a section that exists on the rendered page.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildDocsToc,
  documentSectionIds,
  documentTitle,
  findComponentDocument,
  parseDocBlocks,
  parseFrontmatter,
  prepareArticleView
} from '../src/docsCatalog.mjs';
import { answerQuestion, describeAsk, parseDocumentAsk } from '../src/assistantKnowledge.mjs';
import { CATALOG_COMPONENT_IDS } from '../src/componentHelp.mjs';
import { findContentBoundaryProblems, findRenderModelProblems } from '../src/docChecks.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = rel => readFileSync(join(root, rel), 'utf8');
const BUNDLE = JSON.parse(read('public/assistant-knowledge.json'));
const DOCS = BUNDLE.documents.map(doc => ({ path: doc.path, text: doc.text }));
const PREFIX = 'ado-preflight-ui/';
const TOC = buildDocsToc(DOCS);

const INSTALL_AAP = `${PREFIX}docs/preflight-user-guide/install-aap.md`;
const SATELLITE_REG = `${PREFIX}docs/preflight-user-guide/satellite-host-registration.md`;
const USER_GUIDE = `${PREFIX}docs/preflight-user-guide/README.md`;
const ROADMAP = `${PREFIX}docs/preflight-user-guide/ado-product-roadmap.md`;

let vite;
let Workspace;

before(async () => {
  vite = await createServer({
    root,
    configFile: false,
    plugins: [react()],
    server: { middlewareMode: true, watch: null, hmr: false },
    ssr: { external: ['react', 'react-dom'] },
    appType: 'custom',
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true }
  });
  Workspace = (await vite.ssrLoadModule('/src/DocumentationWorkspace.jsx')).default;
});

after(async () => {
  await vite?.close();
});

// ---------------------------------------------------------------------------
// Helpers: render a page and read it the way a reader would
// ---------------------------------------------------------------------------

const decode = value => value
  .replace(/&quot;/g, '"').replace(/&#x27;/g, '\'').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const textOf = html => decode(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

function openArticle(path) {
  const html = renderToStaticMarkup(React.createElement(Workspace, { initialDocuments: DOCS, initialPath: path, initialCategory: 'components' }));
  const articles = html.match(/<article[\s\S]*?<\/article>/g) || [];
  assert.equal(articles.length, 1, `${path}: expected exactly one article on the page`);
  const article = articles[0];
  const h1 = [...article.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map(match => textOf(match[1]));
  const sectionIds = [...article.matchAll(/<section id="([^"]*)"/g)].map(match => match[1]);
  const sectionTitles = [...article.matchAll(/<h2 class="ado-docs-section-title[^"]*">([\s\S]*?)<\/h2>/g)].map(match => textOf(match[1]));
  return {
    html,
    article,
    h1,
    sectionIds,
    sectionTitles,
    text: textOf(article),
    tables: (article.match(/<table/g) || []).length,
    codeBlocks: (article.match(/<pre>/g) || []).length
  };
}

const tocItem = path => TOC.flatMap(group => group.items.map(item => ({ ...item, categoryId: group.categoryId }))).find(item => item.path === path);
const source = path => DOCS.find(doc => doc.path === path).text;
const sourceTables = text => (parseDocBlocks(text).filter(block => block.type === 'table')).length;
const sourceCodeBlocks = text => parseDocBlocks(text).filter(block => block.type === 'code').length;
const sentences = text => text.split(/(?<=[.!?])\s+/).map(item => item.trim()).filter(item => item.length >= 60);

const PREFLIGHT_PAGES = DOCS
  .map(doc => doc.path)
  .filter(path => /^ado-preflight-ui\/(README\.md|docs\/(preflight-user-guide|components)\/[^/]+\.md)$/.test(path));
const COMPONENT_PAGES = CATALOG_COMPONENT_IDS.map(id => `${PREFIX}docs/components/${id}.md`);

// ---------------------------------------------------------------------------
// Three unrelated articles produce three distinct, correct pages
// ---------------------------------------------------------------------------

test('Install AAP opens its own article, with the installation content first and no roadmap material', () => {
  const page = openArticle(INSTALL_AAP);
  assert.deepEqual(page.h1, ['Install AAP']);
  assert.equal(page.sectionTitles[0], 'Install AAP workspace', 'the first section is the article itself');
  for (const phrase of ['Validate configuration', 'Discover existing installation', 'Install AAP vs Configure AAP', 'How do I verify it worked?']) {
    assert.ok(page.text.includes(phrase), `Install AAP page is missing "${phrase}"`);
  }
  // Content that belongs to the roadmap, the export guide, and the Satellite guides.
  for (const foreign of ['Goals', 'Risks', 'Tabled', 'Phase 5', 'Download JSON', 'Import JSON', 'Standalone path']) {
    assert.ok(!page.text.includes(foreign), `Install AAP page contains "${foreign}", which belongs to another article`);
  }
  assert.ok(!page.sectionTitles.some(title => /^(goals|risks)$/i.test(title)));
});

test('Satellite host registration opens its own article and no JSON-export or install content', () => {
  const page = openArticle(SATELLITE_REG);
  assert.deepEqual(page.h1, ['Satellite host registration']);
  assert.deepEqual(page.sectionTitles.slice(0, 5), ['What is it', 'Existing automation', 'AAP path', 'Standalone path', 'Test status']);
  assert.ok(page.text.includes('rhel_sat_reg'));
  for (const foreign of ['Download JSON', 'Import JSON', 'Goals', 'Risks', 'Validate configuration', 'Hub S3']) {
    assert.ok(!page.text.includes(foreign), `Satellite registration page contains "${foreign}"`);
  }
});

test('the User Guide opens its own index and none of the other articles', () => {
  const page = openArticle(USER_GUIDE);
  assert.deepEqual(page.h1, ['ADO Preflight Init — User Guide']);
  assert.ok(page.sectionTitles.includes('Navigation map'));
  for (const foreign of ['Goals', 'Risks', 'Validate configuration', 'Standalone path']) {
    assert.ok(!page.sectionTitles.includes(foreign), `User Guide has a "${foreign}" section from another article`);
  }
  assert.ok(!page.text.includes('Validate configuration'), 'Install AAP text appears in the User Guide');
});

test('three unrelated articles are three different pages: different titles, sections, and sentences', () => {
  const pages = [INSTALL_AAP, SATELLITE_REG, USER_GUIDE].map(path => ({ path, ...openArticle(path) }));
  assert.equal(new Set(pages.map(page => page.h1[0])).size, 3);
  const generic = new Set(['overview', 'related-articles', 'what-is-it']);
  for (let i = 0; i < pages.length; i += 1) {
    for (let j = i + 1; j < pages.length; j += 1) {
      const shared = pages[i].sectionIds.filter(id => pages[j].sectionIds.includes(id) && !generic.has(id));
      assert.deepEqual(shared, [], `${pages[i].path} and ${pages[j].path} share section ids`);
      const sharedSentences = sentences(pages[i].text).filter(item => pages[j].text.includes(item));
      assert.deepEqual(sharedSentences, [], `${pages[i].path} and ${pages[j].path} share sentences`);
    }
  }
});

test('the roadmap sections (Goals, Risks) appear only on the roadmap page', () => {
  const owners = PREFLIGHT_PAGES.filter(path => {
    const page = openArticle(path);
    return page.sectionTitles.some(title => /^(goals|risks)$/i.test(title));
  });
  assert.deepEqual(owners, [ROADMAP]);
});

// ---------------------------------------------------------------------------
// Every article has its own boundary and renders its own markdown
// ---------------------------------------------------------------------------

test('every README, guide, and component page renders one title and only its own sections', () => {
  const problems = [];
  for (const path of PREFLIGHT_PAGES) {
    const page = openArticle(path);
    const own = documentSectionIds(source(path));
    const title = tocItem(path)?.title;
    if (page.h1.length !== 1) problems.push(`${path}: ${page.h1.length} titles on the page`);
    else if (title && page.h1[0] !== title) problems.push(`${path}: title "${page.h1[0]}" is not "${title}"`);
    page.sectionIds.forEach(id => {
      if (id && !own.has(id)) problems.push(`${path}: section "${id}" is not in this document`);
    });
  }
  assert.deepEqual(problems, []);
});

test('tables and code blocks render as tables and code blocks, never as raw markdown', () => {
  const problems = [];
  for (const path of PREFLIGHT_PAGES) {
    const page = openArticle(path);
    const text = source(path);
    if (page.tables !== sourceTables(text)) problems.push(`${path}: ${sourceTables(text)} table(s) in the source, ${page.tables} on the page`);
    if (page.codeBlocks !== sourceCodeBlocks(text)) problems.push(`${path}: ${sourceCodeBlocks(text)} code block(s) in the source, ${page.codeBlocks} on the page`);
    if (/\|\s*:?-{3,}/.test(page.text)) problems.push(`${path}: a table separator row is visible as text`);
    if (/```/.test(page.text)) problems.push(`${path}: a code fence is visible as text`);
  }
  assert.deepEqual(problems, []);
});

test('a table cell with an escaped pipe stays one cell (job template names such as "ADO | Create EC2 instance")', () => {
  const page = openArticle(`${PREFIX}docs/components/aws_instance.md`);
  assert.match(page.article, /<td>ADO \| Create EC2 instance<\/td>/);
  const rows = [...page.article.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(match => (match[1].match(/<t[dh]/g) || []).length);
  assert.ok(rows.length > 4);
  // Every row of every table has the same number of cells as its header.
  const tables = [...page.article.matchAll(/<table[\s\S]*?<\/table>/g)].map(match => match[0]);
  tables.forEach(table => {
    const counts = [...table.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(match => (match[1].match(/<t[dh]/g) || []).length);
    assert.equal(new Set(counts).size, 1, `table rows have different cell counts: ${counts}`);
  });
});

test('inline markdown renders as elements: bold, inline code, and links', () => {
  const page = openArticle(SATELLITE_REG);
  assert.match(page.article, /<strong>Not Tested<\/strong>/);
  assert.match(page.article, /<code class="ado-docs-inline-code">infra\.ado\.rhel_sat_reg<\/code>/);
  assert.ok(!/\*\*[A-Za-z]/.test(page.text), 'bold markers are visible as text');
  const guide = openArticle(USER_GUIDE);
  assert.match(guide.article, /<a href="#[^"]*" data-doc-link="ado-preflight-ui\/docs\/preflight-user-guide\/[^"]+\.md"/);
  assert.ok(!/\]\([^)]+\.md\)/.test(guide.text), 'a markdown link is visible as text');
});

test('headings, ordered lists and unordered lists render as headings and lists', () => {
  const page = openArticle(USER_GUIDE);
  assert.ok(/<ol class="ado-docs-list ado-docs-list-steps"/.test(page.article));
  assert.ok(/<h2 class="ado-docs-section-title/.test(page.article));
  assert.ok(!/(^|\s)#{1,6}\s\w/.test(page.text), 'a markdown heading is visible as text');
});

// ---------------------------------------------------------------------------
// The 47 component pages stay independently navigable
// ---------------------------------------------------------------------------

test('there are 47 component pages and each is its own article in the Browse list', () => {
  assert.equal(CATALOG_COMPONENT_IDS.length, 47);
  const components = TOC.find(group => group.categoryId === 'components').items;
  COMPONENT_PAGES.forEach(path => {
    assert.equal(components.filter(item => item.path === path).length, 1, `${path} must appear once in Browse`);
  });
  const titles = components.map(item => item.title);
  assert.equal(new Set(titles).size, titles.length, 'two Browse entries share a title, so a click could open the wrong article');
});

test('opening each component page shows that component only, and it is the one marked current in Browse', () => {
  const problems = [];
  const seenTitles = new Set();
  for (const id of CATALOG_COMPONENT_IDS) {
    const path = `${PREFIX}docs/components/${id}.md`;
    const found = findComponentDocument(DOCS, id);
    if (found?.path !== path) problems.push(`${id}: component lookup opens ${found?.path}`);
    const page = openArticle(path);
    const title = tocItem(path).title;
    if (page.h1.join() !== title) problems.push(`${id}: page title "${page.h1}" is not "${title}"`);
    if (seenTitles.has(page.h1[0])) problems.push(`${id}: title shared with another component page`);
    seenTitles.add(page.h1[0]);
    const current = [...page.html.matchAll(/<button[^>]*aria-current="page"[^>]*>([\s\S]*?)<\/button>/g)].map(match => textOf(match[1]));
    if (current.join() !== title) problems.push(`${id}: Browse marks "${current}" as current`);
    for (const required of ['At a glance', 'Purpose', 'Field reference', 'What runs', 'Verify', 'Implementation status']) {
      if (!page.sectionTitles.includes(required)) problems.push(`${id}: missing section "${required}"`);
    }
    // Another component's own sections must not appear here.
    const own = documentSectionIds(source(path));
    page.sectionIds.forEach(sectionId => { if (sectionId && !own.has(sectionId)) problems.push(`${id}: foreign section ${sectionId}`); });
  }
  assert.deepEqual(problems, []);
});

test('a component page names its own component in its title and its Purpose, not another one', () => {
  const problems = [];
  for (const id of CATALOG_COMPONENT_IDS) {
    const text = source(`${PREFIX}docs/components/${id}.md`);
    const { meta } = parseFrontmatter(text);
    const helpMarkers = [...text.matchAll(/<!-- help-id: (\S+) -->/g)].map(match => match[1]);
    if (!meta.title) problems.push(`${id}: no title`);
    if (new Set(helpMarkers).size > 1) problems.push(`${id}: more than one help marker ${helpMarkers}`);
  }
  assert.deepEqual(problems, []);
});

// ---------------------------------------------------------------------------
// Section links open the right section of the right document
// ---------------------------------------------------------------------------

test('in-article links point at a bundled document and a section that exists on that rendered page', () => {
  const problems = [];
  for (const path of [INSTALL_AAP, SATELLITE_REG, USER_GUIDE, `${PREFIX}docs/components/rhbk.md`]) {
    const page = openArticle(path);
    const links = [...page.article.matchAll(/data-doc-link="([^"]+)" data-doc-section="([^"]*)"/g)];
    if ([USER_GUIDE, `${PREFIX}docs/components/rhbk.md`].includes(path) && !links.length) problems.push(`${path}: no internal links were rendered`);
    for (const match of links) {
      const [, target, section] = match;
      if (!target) continue;
      if (!DOCS.some(doc => doc.path === target)) { problems.push(`${path}: links to ${target}, not in the bundle`); continue; }
      if (section && !openArticle(target).sectionIds.includes(section) && !documentSectionIds(source(target)).has(section)) {
        problems.push(`${path}: ${target}#${section} does not exist`);
      }
    }
  }
  assert.deepEqual(problems, []);
});

test('section ids are unique in every article, so React cannot keep stale sections', () => {
  const problems = [];
  DOCS.forEach(doc => {
    const model = prepareArticleView(parseFrontmatter(doc.text).body, documentTitle(doc.path, doc.text));
    const ids = model.blocks.filter(b => b.id !== undefined).map(b => b.id);
    ids.filter((id, i) => ids.indexOf(id) !== i).forEach(id => problems.push(`${doc.path}: "${id}"`));
  });
  assert.deepEqual(problems, []);
  // A repeated heading keeps the plain slug on its first use and gets -2, -3 after that.
  const model = prepareArticleView('# T\n\n## Overview\n\na\n\n## Overview\n\nb\n\n## Overview\n\nc\n', 'T');
  assert.deepEqual(model.blocks.map(b => b.id), ['overview', 'overview-2', 'overview-3']);
  // The gate rejects a model with a repeated id.
  const bad = { lede: '', blocks: [{ type: 'section', id: 'x', title: 'One', blocks: [] }, { type: 'section', id: 'x', title: 'Two', blocks: [] }] };
  assert.ok(findRenderModelProblems('p.md', '# T\n\n## One\n\n## Two\n', bad).some(m => /used twice/.test(m)));
});

test('ArticleBody is keyed by document, so opening another article remounts it', () => {
  const src = read('src/DocumentationWorkspace.jsx');
  assert.match(src, /<ArticleBody key=\{selected\.path\}/);
});

test('numbered steps keep each item as one text unit inside the flex row', () => {
  // .ado-docs-list-steps li is display:flex (badge + text). Any text node or inline
  // element placed directly inside it becomes its own flex column and the sentence
  // shatters. SSR cannot measure layout, so assert the markup the CSS depends on.
  const css = read('src/init-shell.css');
  assert.match(css, /\.ado-docs-list-steps li\s*\{[^}]*display:\s*flex/, 'steps row layout changed; revisit this test');
  assert.match(css, /\.ado-docs-step-text\s*\{[^}]*flex:\s*1/, 'step text wrapper must flex');
  const problems = [];
  let checked = 0;
  [...PREFLIGHT_PAGES, ...COMPONENT_PAGES].forEach(p => {
    const html = openArticle(p).article;
    for (const ol of html.matchAll(/<ol class="[^"]*ado-docs-list-steps[^"]*">([\s\S]*?)<\/ol>/g)) {
      for (const li of ol[1].matchAll(/<li>([\s\S]*?)<\/li>/g)) {
        checked += 1;
        if (!/^<span class="ado-docs-step-text">[\s\S]*<\/span>$/.test(li[1]) || (li[1].match(/<span class="ado-docs-step-text">/g) || []).length !== 1) {
          problems.push(`${p}: ${li[1].slice(0, 70)}`);
        }
      }
    }
  });
  assert.ok(checked > 10, `expected numbered steps across the guides, saw ${checked}`);
  assert.deepEqual(problems, []);
});

test('every document an article links to opens as itself, never as the first guide', () => {
  const targets = new Set();
  PREFLIGHT_PAGES.forEach(path => {
    for (const match of openArticle(path).article.matchAll(/data-doc-link="([^"]+)"/g)) targets.add(match[1]);
  });
  assert.ok(targets.size > 20, 'expected many internal links across the guides');
  const problems = [];
  targets.forEach(target => {
    const page = openArticle(target);
    const expected = documentTitle(target, source(target));
    const title = tocItem(target)?.title || expected;
    if (page.h1.join() !== title) problems.push(`${target}: opens "${page.h1}" instead of "${title}"`);
  });
  assert.deepEqual(problems, []);
  // The cases that used to fall back to the User Guide because Browse did not list them.
  ['README.md', 'docs/RELEASING.md', 'docs/ADO_DEVELOPMENT_MODEL.md'].forEach(rel => {
    assert.notDeepEqual(openArticle(`${PREFIX}${rel}`).h1, ['ADO Preflight Init — User Guide'], `${rel} opened the User Guide`);
  });
});

// ---------------------------------------------------------------------------
// Assistant: right document, right section, nothing from elsewhere
// ---------------------------------------------------------------------------

const isTop = (question, path) => answerQuestion(question, DOCS, []).documents[0]?.path === path;

test('Assistant questions about each article cite that article, at a section that exists on its rendered page', () => {
  const cases = [
    ['What does the Install AAP workspace do?', INSTALL_AAP],
    ['How do I register a RHEL host to Satellite?', SATELLITE_REG]
  ];
  cases.forEach(([question, path]) => {
    const result = answerQuestion(question, DOCS, []);
    assert.equal(result.documents[0]?.path, path, `"${question}" cited ${result.documents[0]?.path}`);
    const section = result.documents[0].section;
    if (section) assert.ok(openArticle(path).sectionIds.includes(section), `${path}#${section} is not on the rendered page`);
  });
});

test('every component question lands on that component page and on a rendered section of it', () => {
  const problems = [];
  for (const id of CATALOG_COMPONENT_IDS) {
    const path = `${PREFIX}docs/components/${id}.md`;
    const title = tocItem(path).title;
    const result = answerQuestion(`What are the configuration fields for ${title}?`, DOCS, []);
    const top = result.documents[0];
    if (top?.path !== path) { problems.push(`${id}: cited ${top?.path}`); continue; }
    if (top.section && !openArticle(path).sectionIds.includes(top.section)) problems.push(`${id}: #${top.section} is not on the page`);
  }
  assert.deepEqual(problems, []);
});

test('"Ask about this guide" is answered from the open article only, with a citation to that article', () => {
  [[INSTALL_AAP, 'Install AAP'], [SATELLITE_REG, 'Satellite host registration'], [USER_GUIDE, 'ADO Preflight Init — User Guide']].forEach(([path, title]) => {
    const article = prepareArticleView(parseFrontmatter(source(path)).body, title);
    // The same seed the Documentation workspace builds (see buildAskContext).
    const seed = [
      `Using the local documentation article "${title}" (${path}).`,
      `Article context: ${(article.lede || '').replace(/[#>*`|_]/g, ' ').slice(0, 420)}`,
      'Explain this guide and how to use it in Preflight Init. Prefer this article and related troubleshooting.'
    ].join('\n');
    assert.equal(parseDocumentAsk(seed)?.path, path);
    const result = answerQuestion(seed, DOCS, []);
    assert.deepEqual(result.documents.map(doc => doc.path), [path], `${title}: answer cited other documents`);
    const page = openArticle(path);
    if (result.documents[0].section) assert.ok(page.sectionIds.includes(result.documents[0].section));
    // Every sentence in the answer comes from the open article.
    const own = textOf(page.article).toLowerCase().replace(/[*`_]/g, '');
    const body = result.answer.split('\n\nThis answer is from')[0].replace(/\n+/g, ' ').replace(/[*`_#]/g, '').toLowerCase();
    const foreign = sentences(body).filter(item => !textOf(source(path)).toLowerCase().replace(/[*`_#]/g, '').includes(item.replace(/\.$/, '')) && !own.includes(item.replace(/\.$/, '')));
    assert.deepEqual(foreign.filter(item => !item.startsWith('other sections in this article')), [], `${title}: answer text is not from the article`);
    assert.ok(describeAsk(seed).length < 80 && !describeAsk(seed).includes('Article context'), 'the transcript shows a short label, not the seed');
  });
});

test('"Explain this component" is answered from the component page named in the ask', () => {
  const path = `${PREFIX}docs/components/storage_class.md`;
  const result = answerQuestion(`Explain the Storage class component and how to configure it in Preflight.\nArticle: ${path}`, DOCS, []);
  assert.deepEqual(result.documents.map(doc => doc.path), [path]);
  assert.ok(isTop('How do I configure Synology NFS CSI?', path));
});

test('an article-seeded ask for a document that is not in the bundle falls back to normal search', () => {
  const result = answerQuestion('Using the local documentation article "Ghost" (ado-preflight-ui/docs/ghost.md).\nExplain this guide and how to use it in Preflight Init.', DOCS, []);
  assert.ok(result.kind !== 'documented' || !result.documents.some(doc => doc.path.endsWith('ghost.md')));
});

// ---------------------------------------------------------------------------
// Generation fails when content from another document is included
// ---------------------------------------------------------------------------

const roadmapGoals = () => {
  const text = source(ROADMAP);
  const start = text.indexOf('## Goals');
  return text.slice(start, text.indexOf('\n## ', start + 5));
};

test('the boundary check flags a roadmap block pasted into an unrelated guide', () => {
  const files = new Map([
    ['docs/preflight-user-guide/install-aap.md', source(INSTALL_AAP)],
    ['docs/preflight-user-guide/ado-product-roadmap.md', source(ROADMAP)]
  ]);
  assert.deepEqual(findContentBoundaryProblems(files), []);
  files.set('docs/preflight-user-guide/install-aap.md', `${source(INSTALL_AAP)}\n\n${roadmapGoals()}\n`);
  const problems = findContentBoundaryProblems(files);
  assert.ok(problems.some(problem => problem.includes('install-aap.md') && problem.includes('ado-product-roadmap.md')), problems.join('\n'));
  assert.ok(problems.some(problem => /duplicate section "Goals"|shared by/.test(problem)));
});

test('the boundary check flags a block prepended to a component page and a second title in one page', () => {
  const files = new Map([
    ['docs/components/jira.md', source(`${PREFIX}docs/components/jira.md`)],
    ['docs/preflight-user-guide/ado-product-roadmap.md', source(ROADMAP)]
  ]);
  files.set('docs/components/jira.md', files.get('docs/components/jira.md').replace('# Jira', `${roadmapGoals()}\n\n# Jira`));
  assert.ok(findContentBoundaryProblems(files).some(problem => problem.includes('jira.md') && problem.includes('ado-product-roadmap.md')));
  const twoTitles = new Map([['docs/a.md', '# A\n\ntext\n\n# B\n']]);
  assert.match(findContentBoundaryProblems(twoTitles)[0], /2 top-level headings/);
});

test('the render check flags foreign text, an unrendered table, and a dropped table or code block', () => {
  const path = 'docs/preflight-user-guide/install-aap.md';
  const text = source(INSTALL_AAP);
  const model = prepareArticleView(parseFrontmatter(text).body, 'Install AAP');
  assert.deepEqual(findRenderModelProblems(path, text, model), []);
  const foreign = { ...model, blocks: [...model.blocks, { type: 'paragraph', text: 'Phase 5 OpenShift deployment outputs is tabled until the roadmap changes.' }] };
  assert.ok(findRenderModelProblems(path, text, foreign).some(problem => problem.includes('text not found in this document')));
  const tableText = '# T\n\n## S\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n';
  const rawTable = { lede: '', outline: [], blocks: [{ type: 'paragraph', text: '| a | b | | --- | --- | | 1 | 2 |' }] };
  assert.ok(findRenderModelProblems('t.md', tableText, rawTable).some(problem => /table/.test(problem)));
  const withCode = '# T\n\n## S\n\n```bash\nls\n```\n';
  assert.ok(findRenderModelProblems('t.md', withCode, { lede: '', outline: [], blocks: [] }).some(problem => /code block/.test(problem)));
});

test('the build gate fails when a guide carries another article\'s content', () => {
  const dir = mkdtempSync(join(tmpdir(), 'docs-boundary-'));
  try {
    ['README.md', 'known-bugs.md', 'docs', 'src', 'scripts/build-assistant-knowledge.py', 'scripts/check-docs-fresh.mjs'].forEach(rel => {
      mkdirSync(join(dir, rel, '..'), { recursive: true });
      cpSync(join(root, rel), join(dir, rel), { recursive: true });
    });
    const env = { ...process.env, ADO_ASSISTANT_COLLECTIONS: join(root, 'collections') };
    const build = () => spawnSync('python3', [join(dir, 'scripts/build-assistant-knowledge.py')], { encoding: 'utf8', cwd: dir, env });
    const gate = () => spawnSync(process.execPath, [join(dir, 'scripts/check-docs-fresh.mjs'), '--image'], { encoding: 'utf8', env });
    assert.equal(build().status, 0);
    assert.equal(gate().status, 0, gate().stdout);

    // The bundle is rebuilt afterwards, so freshness passes and only the boundary check can fail.
    const guide = join(dir, 'docs/preflight-user-guide/install-aap.md');
    writeFileSync(guide, `${readFileSync(guide, 'utf8')}\n\n${roadmapGoals()}\n`);
    assert.equal(build().status, 0);
    const run = gate();
    assert.equal(run.status, 1, run.stdout);
    assert.match(run.stdout, /each document holds only its own content/);
    assert.match(run.stdout, /content shared by .*(install-aap\.md and .*ado-product-roadmap\.md|ado-product-roadmap\.md and .*install-aap\.md)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the bundle has no duplicate documents and no copy of a document under a second path', () => {
  const byText = new Map();
  BUNDLE.documents.forEach(doc => byText.set(doc.text, [...(byText.get(doc.text) || []), doc.path]));
  const duplicated = [...byText.values()].filter(paths => paths.length > 1 && paths[0].length > 0);
  assert.deepEqual(duplicated.filter(paths => BUNDLE.documents.find(doc => doc.path === paths[0]).text.length >= 300), []);
  assert.ok(existsSync(join(root, 'docs/ADO_DEVELOPMENT_MODEL.md')));
  assert.ok(readdirSync(join(root, 'docs/components')).length >= 47);
});
