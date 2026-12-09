#!/usr/bin/env node
// Build gate: documentation and the offline Assistant bundle must match their sources.
//
//   node scripts/check-docs-fresh.mjs                 full check (host source tree)
//   node scripts/check-docs-fresh.mjs --image         image-build subset (no ADO checkout, no UI source scan)
//   node scripts/check-docs-fresh.mjs --drift=warn    report ADO README drift without failing
//
// What it checks (sha256 hashes; the bundle records one per indexed document):
//   1. Component pages' generated blocks match the UI source and bundled collection (full mode).
//   2. public/assistant-knowledge.json matches the files it was built from, indexes every
//      README, guide and component page, and was built from the collection archive on disk.
//   3. Every role in the collection archive has its README in the bundle.
//   4. Every relative link and anchor resolves; every role a component page names exists
//      in the bundle at the same collection version.
//   5. Role READMEs in the bundled collection equal those in the sibling ADO checkout (full mode).
//      A difference means the tarball Preflight runs is behind the ADO source, so docs lag too.
//
// It never writes files. To refresh: scripts/docs-sync.sh (npm run docs:sync).
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  findBrokenLinks,
  findBundleStaleness,
  findCollectionReadmeDrift,
  findContentBoundaryProblems,
  findDuplicateDocuments,
  findRenderModelProblems,
  findRoleReferenceProblems
} from '../src/docChecks.mjs';
import { parseFrontmatter, prepareArticleView } from '../src/docsCatalog.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PREFIX = 'ado-preflight-ui/';
const COLLECTION_PREFIX = 'infra.automation_development_office/';
const ARCHIVE_RE = /^infra-automation_development_office-.*\.tar\.gz$/;

const args = process.argv.slice(2);
const IMAGE = args.includes('--image');
const DRIFT = (args.find(arg => arg.startsWith('--drift=')) || '--drift=fail').split('=')[1];
const ALLOW_DRIFT = DRIFT === 'warn' || process.env.ADO_DOCS_ALLOW_COLLECTION_DRIFT === '1';

const sha256 = data => createHash('sha256').update(data).digest('hex');
// Same normalisation Python's text-mode read applies when the bundle is built.
const readText = path => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const textHash = text => sha256(Buffer.from(text, 'utf8'));

function markdownIn(dir) {
  const full = join(ROOT, dir);
  if (!existsSync(full)) return [];
  return readdirSync(full).filter(name => name.endsWith('.md')).sort().map(name => `${dir}/${name}`);
}

const versionKey = name => (name.match(/\d+/g) || []).map(Number);
function chooseArchive() {
  const dir = process.env.ADO_COLLECTION_ARCHIVE || process.env.ADO_ASSISTANT_COLLECTIONS || join(ROOT, 'collections');
  if (!existsSync(dir)) return null;
  const names = readdirSync(dir).filter(name => ARCHIVE_RE.test(name));
  names.sort((a, b) => {
    const ka = versionKey(a);
    const kb = versionKey(b);
    for (let i = 0; i < Math.max(ka.length, kb.length); i += 1) {
      if ((ka[i] || 0) !== (kb[i] || 0)) return (ka[i] || 0) - (kb[i] || 0);
    }
    return a.localeCompare(b);
  });
  return names.length ? join(dir, names[names.length - 1]) : null;
}

/** Extract `roles/<role>/README.md` files from the archive; returns role -> sha256 and the temp dir. */
function archiveRoleReadmes(archive) {
  const dir = mkdtempSync(join(tmpdir(), 'ado-docs-check-'));
  const result = spawnSync('tar', ['-xzf', archive, '-C', dir, '--wildcards', 'roles/*/README.md'], { encoding: 'utf8' });
  if (result.status !== 0) {
    rmSync(dir, { recursive: true, force: true });
    throw new Error(`could not read ${archive}: ${result.stderr.trim()}`);
  }
  const found = new Map();
  const rolesDir = join(dir, 'roles');
  (existsSync(rolesDir) ? readdirSync(rolesDir) : []).forEach(role => {
    const readme = join(rolesDir, role, 'README.md');
    if (existsSync(readme)) found.set(role, textHash(readText(readme)));
  });
  rmSync(dir, { recursive: true, force: true });
  return found;
}

function sourceRoleReadmes(adoRoot) {
  const found = new Map();
  const rolesDir = join(adoRoot, 'roles');
  readdirSync(rolesDir).forEach(role => {
    const readme = join(rolesDir, role, 'README.md');
    if (existsSync(readme)) found.set(role, textHash(readText(readme)));
  });
  return found;
}

const failures = [];
const warnings = [];
const section = (title, problems, { warn = false } = {}) => {
  if (!problems.length) { console.log(`ok    ${title}`); return; }
  console.log(`${warn ? 'warn' : 'FAIL'}  ${title}`);
  problems.forEach(problem => console.log(`        ${problem}`));
  (warn ? warnings : failures).push(...problems.map(problem => `${title}: ${problem}`));
};

// 1. generated component docs
if (!IMAGE) {
  const run = spawnSync(process.execPath, [join(ROOT, 'scripts/generate-component-docs.mjs'), '--check'], { encoding: 'utf8' });
  section('component docs generated blocks are current',
    run.status === 0 ? [] : [(run.stdout + run.stderr).trim().split('\n').slice(-6).join(' | '),
      'refresh with: node scripts/generate-component-docs.mjs']);
}

// 2. bundle versus files
const bundlePath = join(ROOT, 'public', 'assistant-knowledge.json');
if (!existsSync(bundlePath)) {
  section('Assistant bundle exists', ['public/assistant-knowledge.json is missing: python3 scripts/build-assistant-knowledge.py']);
  process.exit(1);
}
const bundle = JSON.parse(readFileSync(bundlePath, 'utf8'));
const archive = chooseArchive();

const sourceRel = ['README.md', ...markdownIn('docs/preflight-user-guide'), ...markdownIn('docs/components')];
const requiredRel = [...sourceRel];
const fileHashes = new Map();
Object.keys(bundle.manifest || {}).forEach(path => {
  if (!path.startsWith(PREFIX)) return;
  const file = join(ROOT, path.slice(PREFIX.length));
  if (existsSync(file) && statSync(file).isFile()) fileHashes.set(path, textHash(readText(file)));
});
const staleness = findBundleStaleness(bundle, fileHashes, requiredRel.map(rel => PREFIX + rel), PREFIX);
if (archive) {
  if (bundle.collection !== archive.split('/').pop()) {
    staleness.push(`bundle was built from ${bundle.collection}, archive on disk is ${archive.split('/').pop()}`);
  } else if (bundle.sha256 !== sha256(readFileSync(archive))) {
    staleness.push(`${bundle.collection} was replaced after the bundle was built`);
  }
} else {
  staleness.push('no infra-automation_development_office-*.tar.gz found to compare with the bundle');
}
if (staleness.length) staleness.push('refresh with: python3 scripts/build-assistant-knowledge.py');
section('Assistant bundle matches the docs and collection it was built from', staleness);

// 3. role READMEs indexed
const bundleRoleReadmes = new Set(bundle.documents.map(doc => doc.path)
  .filter(path => path.startsWith(`${COLLECTION_PREFIX}roles/`) && path.endsWith('/README.md')));
let archiveReadmes = new Map();
if (archive) {
  try { archiveReadmes = archiveRoleReadmes(archive); } catch (error) { section('collection archive is readable', [error.message]); }
}
section('every role README in the collection is in the bundle',
  [...archiveReadmes.keys()]
    .filter(role => !bundleRoleReadmes.has(`${COLLECTION_PREFIX}roles/${role}/README.md`))
    .map(role => `roles/${role}/README.md is not indexed`));

// 4. links and role references
const sources = new Map(sourceRel.map(rel => [rel, readText(join(ROOT, rel))]));
const fsApi = {
  read: rel => {
    const file = join(ROOT, rel);
    return existsSync(file) && statSync(file).isFile() ? readText(file) : null;
  },
  // The runtime image carries docs, not the whole repo: links to scripts, examples, or
  // config files are verified on the host, where those files exist.
  exists: rel => IMAGE || existsSync(join(ROOT, rel))
};
section('relative links and anchors resolve', findBrokenLinks(sources, fsApi));
const componentPages = new Map([...sources].filter(([rel]) => rel.startsWith('docs/components/')));
section('roles named on component pages exist in the bundled collection',
  findRoleReferenceProblems(componentPages, bundleRoleReadmes, bundle.collection));

// 4b. boundaries: each article holds only its own content and renders it
section('each document holds only its own content (no shared or foreign blocks)', findContentBoundaryProblems(sources));
const renderProblems = [];
for (const [rel, text] of sources) {
  const title = parseFrontmatter(text).meta?.title || (text.match(/^# (.+)$/m) || [])[1] || rel;
  renderProblems.push(...findRenderModelProblems(rel, text, prepareArticleView(parseFrontmatter(text).body, title)));
}
section('each article renders only its own text, with its tables and code blocks', renderProblems);
section('no document is indexed twice in the Assistant bundle', findDuplicateDocuments(bundle.documents));

// 5. ADO source drift
if (!IMAGE) {
  const adoRoot = process.env.ADO_SOURCE_CHECKOUT || join(ROOT, '..', 'ado');
  if (existsSync(join(adoRoot, 'roles')) && archiveReadmes.size) {
    const drift = findCollectionReadmeDrift(archiveReadmes, sourceRoleReadmes(adoRoot));
    if (drift.length) {
      drift.push('the collection Preflight runs is behind the ADO source: rebuild and copy the tarball (see AGENTS.md deploy loop), then run npm run docs:sync');
      if (ALLOW_DRIFT) drift.push('(not failing: --drift=warn or ADO_DOCS_ALLOW_COLLECTION_DRIFT=1)');
    }
    section('role READMEs match the ADO source checkout', drift, { warn: ALLOW_DRIFT });
  } else {
    console.log('skip  role README drift (no sibling ado checkout; set ADO_SOURCE_CHECKOUT to enable)');
  }
}

if (failures.length) {
  console.log(`\nDOCS CHECK FAILED (${failures.length} problem${failures.length === 1 ? '' : 's'})`);
  process.exit(1);
}
console.log(`\nDOCS CHECK OK${warnings.length ? ` (${warnings.length} warning${warnings.length === 1 ? '' : 's'})` : ''}`);
