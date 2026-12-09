import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { extractToolBinary, buildTestArchive, sha256File } from '../src/installToolsArchive.mjs';
import { fakeElf, toolArchive } from './helpers/installToolsFixtures.mjs';

async function withTemp(fn) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ado-arc-'));
  try {
    return await fn(dir);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

test('extracts the installer binary and skips README', async () => {
  await withTemp(async (dir) => {
    const archive = toolArchive('openshift-install');
    const archivePath = path.join(dir, 'a.tar.gz');
    const dest = path.join(dir, 'openshift-install');
    await fsp.writeFile(archivePath, archive);
    const result = await extractToolBinary({
      tool: 'openshift-install',
      archivePath,
      destinationPath: dest,
      maxBinaryBytes: 1024 * 1024,
      maxExtractedBytes: 2 * 1024 * 1024
    });
    assert.equal(result.ok, true);
    assert.ok(fs.existsSync(dest));
    assert.deepEqual(fakeElf('amd64').compare(await fsp.readFile(dest)), 0);
  });
});

test('refuses path traversal and unexpected members', async () => {
  await withTemp(async (dir) => {
    const archivePath = path.join(dir, 'bad.tar.gz');
    const dest = path.join(dir, 'out');
    await fsp.writeFile(archivePath, buildTestArchive({
      files: [
        { name: '../evil', data: fakeElf() },
        { name: 'openshift-install', data: fakeElf() }
      ]
    }));
    const result = await extractToolBinary({
      tool: 'openshift-install',
      archivePath,
      destinationPath: dest,
      maxBinaryBytes: 1024 * 1024,
      maxExtractedBytes: 2 * 1024 * 1024
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'archive-unsafe');
    assert.equal(fs.existsSync(dest), false);
  });
});

test('refuses symlinks', async () => {
  await withTemp(async (dir) => {
    const archivePath = path.join(dir, 'sym.tar.gz');
    const dest = path.join(dir, 'out');
    await fsp.writeFile(archivePath, buildTestArchive({
      files: [
        { name: 'openshift-install', type: '2', linkname: '/etc/passwd', data: Buffer.alloc(0) }
      ]
    }));
    const result = await extractToolBinary({
      tool: 'openshift-install',
      archivePath,
      destinationPath: dest,
      maxBinaryBytes: 1024 * 1024,
      maxExtractedBytes: 2 * 1024 * 1024
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'archive-unsafe');
  });
});

test('accepts oc archive with kubectl hard link to oc', async () => {
  await withTemp(async (dir) => {
    const archivePath = path.join(dir, 'oc.tar.gz');
    const dest = path.join(dir, 'oc');
    await fsp.writeFile(archivePath, toolArchive('oc'));
    const result = await extractToolBinary({
      tool: 'oc',
      archivePath,
      destinationPath: dest,
      maxBinaryBytes: 1024 * 1024,
      maxExtractedBytes: 2 * 1024 * 1024
    });
    assert.equal(result.ok, true);
    const hash = await sha256File(dest);
    assert.equal(hash.ok, true);
  });
});
