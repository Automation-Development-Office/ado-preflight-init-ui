import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('every local module required by server.js loads', () => {
  const result = spawnSync(process.execPath, ['scripts/check-server-modules.js'], {
    cwd: root,
    encoding: 'utf8'
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /ok \.\/git-username/);
  assert.match(result.stdout, /ok \.\/git-tls/);
  assert.match(result.stdout, /ok \.\/collection-archive/);
  assert.match(result.stdout, /ok \.\/doc-paths/);
  assert.match(result.stdout, /ok \.\/verify-ssl/);
});

test('Containerfile copies every local module server.js requires', () => {
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const containerfile = fs.readFileSync(path.join(root, 'Containerfile'), 'utf8');
  const srcTreeCopied = /COPY(?:\s+--chown=\S+)?\s+src\s+(\.\/)?src\b/.test(containerfile);
  const specs = [...server.matchAll(/require\(\s*(['"])(\.\/[^'"]+)\1\s*\)/g)].map((match) => match[2]);
  for (const spec of new Set(specs)) {
    if (spec === './package.json') continue;
    const base = spec.slice(2);
    // Entire src/ tree is copied as a directory — individual ./src/* basenames need not appear.
    if (base.startsWith('src/') && srcTreeCopied) continue;
    assert.match(containerfile, new RegExp(`\\b${base.replace(/\./g, '\\.')}\\b`), `${base} is not copied into the image`);
  }
  assert.match(containerfile, /node scripts\/check-server-modules\.js/);
  assert.match(containerfile, /simulation-workspace\.js/);
  assert.equal(srcTreeCopied, true, 'Containerfile must COPY src for bootstrapSafety / wizardArchitecture / etc.');
  const buildStage = containerfile.split(/^FROM /m)[1];
  assert.match(buildStage, /COPY(?:\s+--chown=\S+)?\s+git-tls\.js\s+\.\/git-tls\.js/);
});
