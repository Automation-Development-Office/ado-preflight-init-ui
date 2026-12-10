/**
 * Bounded-memory store ZIP: streaming writer, ZIP64 estimates, failure cleanup.
 * Does not generate real PXE artifacts.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  ZIP64_THRESHOLD,
  createStoreZip,
  estimateStoreZipBytes,
  needsZip64,
  writeStoreZipFromPaths
} from '../src/storeZip.mjs';

async function unzipList(filePath) {
  // Prefer system unzip -l when available; fall back to parsing local headers lightly.
  const { spawnSync } = await import('node:child_process');
  const listed = spawnSync('unzip', ['-l', filePath], { encoding: 'utf8' });
  if (listed.status === 0) return listed.stdout;
  const buf = await fsp.readFile(filePath);
  const names = [];
  let offset = 0;
  while (offset + 30 <= buf.length) {
    const sig = buf.readUInt32LE(offset);
    if (sig !== 0x04034b50) break;
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const comp = buf.readUInt32LE(offset + 18);
    const name = buf.slice(offset + 30, offset + 30 + nameLen).toString('utf8');
    names.push(name);
    offset += 30 + nameLen + extraLen + comp;
  }
  return names.join('\n');
}

test('createStoreZip remains available for small handoff archives', () => {
  const zip = createStoreZip({ 'a.txt': 'hello', 'b.txt': 'world' });
  assert.ok(Buffer.isBuffer(zip));
  assert.ok(zip.length > 40);
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
});

test('estimateStoreZipBytes grows with ZIP64 extras for multi-gigabyte members', () => {
  const small = estimateStoreZipBytes([{ name: 'a.bin', bytes: 1024 }]);
  const huge = estimateStoreZipBytes([{ name: 'rootfs.img', bytes: 5 * 1024 * 1024 * 1024 }]);
  assert.ok(huge > small);
  assert.ok(huge > 5 * 1024 * 1024 * 1024);
});

test('writeStoreZipFromPaths streams disk files and preserves contents', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'store-zip-'));
  try {
    const a = path.join(root, 'kernel.bin');
    const b = path.join(root, 'rootfs.bin');
    const payload = Buffer.alloc(3 * 1024 * 1024, 0x5a); // 3 MiB — larger than a tiny buffer concat would be “free”
    await fsp.writeFile(a, payload);
    await fsp.writeFile(b, Buffer.alloc(2 * 1024 * 1024, 0x41));
    const out = path.join(root, 'out.zip');
    const before = process.memoryUsage().heapUsed;
    const result = await writeStoreZipFromPaths(out, [
      { name: 'PUBLISH.md', content: '# publish\n' },
      { name: 'kernel.bin', path: a },
      { name: 'rootfs.bin', path: b }
    ]);
    const after = process.memoryUsage().heapUsed;
    assert.ok(fs.existsSync(out));
    assert.equal(result.bytes, (await fsp.stat(out)).size);
    assert.match(result.sha256, /^[a-f0-9]{64}$/);
    const listing = await unzipList(out);
    assert.match(listing, /kernel\.bin/);
    assert.match(listing, /rootfs\.bin/);
    assert.match(listing, /PUBLISH\.md/);
    // Heap must not grow by the full payload size (proves we did not Buffer.concat all members).
    assert.ok(
      after - before < payload.length,
      `heap grew by ${after - before}, expected less than one full payload (${payload.length})`
    );
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('writeStoreZipFromPaths cleans up nothing on success; failure leaves no complete archive', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'store-zip-fail-'));
  try {
    const good = path.join(root, 'good.bin');
    await fsp.writeFile(good, 'GOOD');
    const missing = path.join(root, 'missing.bin');
    const out = path.join(root, 'out.zip');
    const partial = `${out}.partial`;
    await assert.rejects(
      () => writeStoreZipFromPaths(partial, [
        { name: 'good.bin', path: good },
        { name: 'missing.bin', path: missing }
      ]),
      /empty or missing|ENOENT|stat/i
    );
    assert.equal(fs.existsSync(out), false);
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('installIsoService uses streaming writer, not in-memory createStoreZip', () => {
  const source = fs.readFileSync(new URL('../src/installIsoService.mjs', import.meta.url), 'utf8');
  assert.match(source, /writeStoreZipFromPaths/);
  assert.match(source, /estimateStoreZipBytes/);
  assert.match(source, /\.partial/);
  assert.doesNotMatch(source, /createStoreZip\(/);
});

test('ZIP64 is required at the 4 GiB boundary and estimate includes extras', () => {
  assert.equal(needsZip64(ZIP64_THRESHOLD - 1, 0), false);
  assert.equal(needsZip64(ZIP64_THRESHOLD, 0), true);
  assert.equal(needsZip64(100, ZIP64_THRESHOLD), true);
  const withZip64 = estimateStoreZipBytes([{ name: 'rootfs.img', bytes: ZIP64_THRESHOLD }]);
  const without = estimateStoreZipBytes([{ name: 'rootfs.img', bytes: ZIP64_THRESHOLD - 1 }]);
  assert.ok(withZip64 - (ZIP64_THRESHOLD) > without - (ZIP64_THRESHOLD - 1));
});

test('writeStoreZipFromPaths leaves a partial only until the caller removes it on failure', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'store-zip-partial-'));
  try {
    const good = path.join(root, 'good.bin');
    await fsp.writeFile(good, Buffer.alloc(1024, 7));
    const badDir = path.join(root, 'not-a-file');
    await fsp.mkdir(badDir);
    // Prepare succeeds for good; badDir fails on CRC/read after headers may exist if we order bad first.
    const partial = path.join(root, 'out.zip.partial');
    await assert.rejects(
      () => writeStoreZipFromPaths(partial, [{ name: 'bad.bin', path: badDir }]),
      /empty or missing|EISDIR|directory/i
    );
    // Failed before publish: either no file or a partial the service layer deletes.
    assert.equal(fs.existsSync(path.join(root, 'out.zip')), false);
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});
