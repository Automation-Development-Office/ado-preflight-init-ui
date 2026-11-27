// Build-time documentation gate: scripts/check-docs-fresh.mjs and src/docChecks.mjs.
// Proves a stale bundle, broken link, missing role README, or collection drift fails,
// and that the gate is wired into the existing build paths.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  collectionVersion,
  findBrokenLinks,
  findBundleStaleness,
  findCollectionReadmeDrift,
  findRoleReferenceProblems
} from '../src/docChecks.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = rel => readFileSync(join(root, rel), 'utf8');
const sha = text => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
const noFs = { read: () => null, exists: () => false };

// ---------------------------------------------------------------------------
// Pure checks
// ---------------------------------------------------------------------------

test('findBrokenLinks flags a missing file, a missing anchor, and a link out of the repository', () => {
  const sources = new Map([
    ['docs/a.md', '# A\n\n## Real section\n\n[ok](b.md#target) [bad anchor](b.md#nope) [gone](c.md) [self](#real-section) [bad self](#nothing) [out](../../../etc/passwd.md)\n'],
    ['docs/b.md', '# B\n\n## Target\n']
  ]);
  const problems = findBrokenLinks(sources, noFs);
  assert.equal(problems.length, 4, problems.join('\n'));
  assert.ok(problems.some(p => p.includes('b.md#nope')));
  assert.ok(problems.some(p => p.includes('c.md') && p.includes('missing file')));
  assert.ok(problems.some(p => p.includes('#nothing')));
  assert.ok(problems.some(p => p.includes('leaves the repository')));
});

test('findBrokenLinks ignores links in fenced code and external URLs', () => {
  const sources = new Map([['README.md', '# R\n\n```\n[x](missing.md)\n```\n\n[web](https://example.com/missing.md)\n']]);
  assert.deepEqual(findBrokenLinks(sources, noFs), []);
});

test('findRoleReferenceProblems flags an unknown role and a collection version mismatch', () => {
  const pages = new Map([
    ['docs/components/x.md', 'Roles used (collection 2.1.4): `known_role`, `ghost_role`. Each role.\n'],
    ['docs/components/y.md', 'Roles used (collection 2.0.0): `known_role`. Each role.\n']
  ]);
  const bundleRoles = new Set(['infra.automation_development_office/roles/known_role/README.md']);
  const problems = findRoleReferenceProblems(pages, bundleRoles, 'infra-automation_development_office-2.1.4.tar.gz');
  assert.equal(problems.length, 2, problems.join('\n'));
  assert.ok(problems.some(p => p.includes('ghost_role')));
  assert.ok(problems.some(p => p.includes('2.0.0')));
  assert.equal(collectionVersion('infra-automation_development_office-2.1.4.tar.gz'), '2.1.4');
});

test('findBundleStaleness flags a changed file, a deleted file, an unindexed new page, and a missing manifest', () => {
  const bundle = { manifest: { 'p/a.md': 'h1', 'p/b.md': 'h2', 'other/x.md': 'zz' }, documents: [] };
  const onDisk = new Map([['p/a.md', 'CHANGED'], ['p/new.md', 'h3']]);
  const problems = findBundleStaleness(bundle, onDisk, ['p/a.md', 'p/new.md'], 'p/');
  assert.ok(problems.some(p => p.startsWith('p/a.md') && p.includes('changed')));
  assert.ok(problems.some(p => p.startsWith('p/b.md') && p.includes('no longer')));
  assert.ok(problems.some(p => p.startsWith('p/new.md') && p.includes('not indexed')));
  assert.ok(!problems.some(p => p.startsWith('other/')), 'paths outside the prefix are not compared');
  assert.deepEqual(findBundleStaleness(bundle, new Map([['p/a.md', 'h1'], ['p/b.md', 'h2']]), ['p/a.md'], 'p/'), []);
  assert.match(findBundleStaleness({ documents: [] }, new Map(), [], 'p/')[0], /no hash manifest/);
});

test('findCollectionReadmeDrift reports differing, source-only, and archive-only role READMEs', () => {
  const archive = new Map([['a', '1'], ['b', '2'], ['only_archive', '3']]);
  const source = new Map([['a', '1'], ['b', 'CHANGED'], ['only_source', '4']]);
  const problems = findCollectionReadmeDrift(archive, source);
  assert.equal(problems.length, 3, problems.join('\n'));
  assert.deepEqual(findCollectionReadmeDrift(archive, new Map(archive)), []);
});

// ---------------------------------------------------------------------------
// The shipped bundle
// ---------------------------------------------------------------------------

test('the shipped bundle records a sha256 for every document and each matches the bundled text', () => {
  const bundle = JSON.parse(read('public/assistant-knowledge.json'));
  assert.ok(bundle.manifest, 'bundle has a manifest');
  assert.equal(Object.keys(bundle.manifest).length, bundle.documents.length);
  const wrong = bundle.documents.filter(doc => bundle.manifest[doc.path] !== sha(doc.text)).map(doc => doc.path);
  assert.deepEqual(wrong, []);
});

// ---------------------------------------------------------------------------
// The gate script, end to end
// ---------------------------------------------------------------------------

function runCheck(cwd, args = [], env = {}) {
  return spawnSync(process.execPath, [join(cwd, 'scripts/check-docs-fresh.mjs'), ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env }
  });
}

test('the gate passes on the current tree (ADO README drift reported as a warning)', () => {
  const run = runCheck(root, ['--drift=warn']);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /DOCS CHECK OK/);
});

test('image mode passes on the files the runtime image carries, then fails when a doc changes after the bundle', () => {
  const dir = mkdtempSync(join(tmpdir(), 'docs-gate-'));
  try {
    // The runtime image carries exactly this subset and rebuilds the bundle inside it.
    ['README.md', 'known-bugs.md', 'docs', 'src', 'scripts/build-assistant-knowledge.py', 'scripts/check-docs-fresh.mjs'].forEach(rel => {
      mkdirSync(join(dir, rel, '..'), { recursive: true });
      cpSync(join(root, rel), join(dir, rel), { recursive: true });
    });
    const env = { ADO_ASSISTANT_COLLECTIONS: join(root, 'collections') };
    const build = spawnSync('python3', [join(dir, 'scripts/build-assistant-knowledge.py')], {
      encoding: 'utf8', cwd: dir, env: { ...process.env, ...env }
    });
    assert.equal(build.status, 0, build.stdout + build.stderr);
    const clean = runCheck(dir, ['--image'], env);
    assert.equal(clean.status, 0, clean.stdout + clean.stderr);

    writeFileSync(join(dir, 'README.md'), `${readFileSync(join(dir, 'README.md'), 'utf8')}\nA new sentence the bundle has not seen.\n`);
    const stale = runCheck(dir, ['--image'], env);
    assert.equal(stale.status, 1, stale.stdout);
    assert.match(stale.stdout, /README\.md: changed since the bundle was built/);

    cpSync(join(root, 'README.md'), join(dir, 'README.md'));
    writeFileSync(join(dir, 'docs/components/console.md'), `${readFileSync(join(dir, 'docs/components/console.md'), 'utf8')}\n[broken](no-such-page.md)\n`);
    const broken = runCheck(dir, ['--image'], env);
    assert.equal(broken.status, 1, broken.stdout);
    assert.match(broken.stdout, /no-such-page\.md/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Wiring into the existing build paths
// ---------------------------------------------------------------------------

test('the gate runs in the existing build paths: restart_pod.sh, the buildable check, and the image build', () => {
  assert.match(read('restart_pod.sh'), /bash \.\/scripts\/docs-sync\.sh/);
  assert.match(read('scripts/check-source-buildable.sh'), /check-docs-fresh\.mjs --drift=warn/);
  const containerfile = read('Containerfile');
  assert.match(containerfile, /COPY scripts\/check-docs-fresh\.mjs/);
  assert.match(containerfile, /check-docs-fresh\.mjs --image/);
  // The gate must run after the bundle is rebuilt in the image, before it is copied to dist.
  assert.ok(containerfile.indexOf('build-assistant-knowledge.py;') < containerfile.indexOf('check-docs-fresh.mjs --image'));
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts['docs:sync'], 'bash scripts/docs-sync.sh');
  assert.equal(pkg.scripts['docs:check'], 'node scripts/check-docs-fresh.mjs');
  assert.ok(existsSync(join(root, 'scripts/docs-sync.sh')));
});

test('docs-sync regenerates before it verifies, and never writes to git or builds the tarball', () => {
  const script = read('scripts/docs-sync.sh');
  const order = ['generate-component-docs.mjs', 'build-assistant-knowledge.py', 'check-docs-fresh.mjs'].map(name => script.indexOf(name));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.ok(order.every(index => index > 0));
  assert.doesNotMatch(script, /\bgit (add|commit|push|checkout|reset)\b|ansible-galaxy collection build/);
});
