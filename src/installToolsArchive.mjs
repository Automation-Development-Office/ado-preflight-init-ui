/**
 * Inspect and extract a Red Hat OpenShift tool archive safely.
 *
 * Accepts only gzip-compressed ustar/posix tar with the exact entries the catalog
 * describes for each tool. Refuses path traversal, absolute paths, symlinks,
 * unexpected hard links, device files, oversized payloads and archive bombs.
 *
 * Streaming: gzip inflate and the tar walk never hold the whole uncompressed
 * archive in memory. The binary is written through a size-capped stream.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { Writable } from 'node:stream';
import { createHash } from 'node:crypto';
import { TOOLS, STORAGE_LIMITS } from './installToolsCatalog.mjs';

const BLOCK = 512;
const REGTYPE = '0';
const AREGTYPE = '\0';
const LNKTYPE = '1';
const SYMTYPE = '2';
const DIRTYPE = '5';
const GNUTYPE_LONGNAME = 'L';
const GNUTYPE_LONGLINK = 'K';

function parseOctal(buffer, start, length) {
  const raw = buffer.subarray(start, start + length).toString('latin1').replace(/\0.*$/, '').trim();
  if (!raw) return 0;
  if (!/^[0-7]+$/.test(raw)) return NaN;
  return Number.parseInt(raw, 8);
}

function headerChecksumOk(block) {
  let sum = 0;
  for (let i = 0; i < BLOCK; i += 1) {
    sum += (i >= 148 && i < 156) ? 32 : block[i];
  }
  const listed = parseOctal(block, 148, 8);
  return Number.isFinite(listed) && listed === sum;
}

function isAllZero(block) {
  for (let i = 0; i < BLOCK; i += 1) {
    if (block[i] !== 0) return false;
  }
  return true;
}

function classifyEntry(toolSpec, typeflag, name) {
  const binary = toolSpec.archive.binary;
  const skip = new Set(toolSpec.archive.skip);
  const links = toolSpec.archive.ignoredLinks || [];

  if (name.includes('\0')) return { action: 'refuse', code: 'archive-unsafe' };
  if (path.isAbsolute(name) || name.startsWith('/') || /^[A-Za-z]:[\\/]/.test(name)) {
    return { action: 'refuse', code: 'archive-unsafe' };
  }
  const parts = name.split(/[/\\]/).filter(Boolean);
  if (parts.some((part) => part === '..')) return { action: 'refuse', code: 'archive-unsafe' };
  if (parts.length !== 1) return { action: 'refuse', code: 'archive-unsafe' };
  const base = parts[0];

  if (typeflag === SYMTYPE) return { action: 'refuse', code: 'archive-unsafe' };
  if (typeflag === DIRTYPE) {
    return { action: 'skip', name: base };
  }
  if (typeflag === LNKTYPE) {
    const allowed = links.find((link) => link.name === base);
    if (!allowed) return { action: 'refuse', code: 'archive-unsafe' };
    return { action: 'skip', name: base };
  }
  if (typeflag !== REGTYPE && typeflag !== AREGTYPE) {
    return { action: 'refuse', code: 'archive-unsafe' };
  }
  if (base === binary) return { action: 'extract', name: base };
  if (skip.has(base)) return { action: 'skip', name: base };
  return { action: 'refuse', code: 'archive-unsafe' };
}

/**
 * @returns {Promise<{ok:true, bytes:number, sha256:string, entries:string[]}|{ok:false,code:string}>}
 */
export async function extractToolBinary({
  tool,
  archivePath,
  destinationPath,
  maxBinaryBytes,
  maxExtractedBytes,
  maxEntries = STORAGE_LIMITS.maxArchiveEntries
}) {
  const toolSpec = TOOLS[tool];
  if (!toolSpec) return { ok: false, code: 'unknown-tool' };

  let pending = Buffer.alloc(0);
  let longName = null;
  let entries = 0;
  let totalSeen = 0;
  let binaryFound = false;
  let binaryBytes = 0;
  const binaryHash = createHash('sha256');
  let out = null;
  let refuseCode = null;
  let zeroBlocks = 0;
  /** @type {null|{kind:'skip'|'extract'|'long', remaining:number, pad:number}} */
  let active = null;

  const ensureOut = async () => {
    if (out) return;
    await fsp.mkdir(path.dirname(destinationPath), { recursive: true, mode: 0o750 });
    out = fs.createWriteStream(destinationPath, { mode: 0o750, flags: 'w' });
  };

  const closeOut = async () => {
    if (!out) return;
    await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
    out = null;
  };

  const writeBinary = async (buf) => {
    await ensureOut();
    await new Promise((resolve, reject) => out.write(buf, (err) => (err ? reject(err) : resolve())));
    binaryHash.update(buf);
  };

  const take = (n) => {
    const slice = pending.subarray(0, n);
    pending = pending.subarray(n);
    return slice;
  };

  const pump = async () => {
    while (!refuseCode) {
      if (active) {
        if (active.kind === 'extract') {
          const n = Math.min(active.remaining, pending.length);
          if (n === 0) return;
          const chunk = take(n);
          active.remaining -= n;
          binaryBytes += chunk.length;
          await writeBinary(chunk);
          if (active.remaining > 0) return;
          if (pending.length < active.pad) return;
          take(active.pad);
          active = null;
          continue;
        }
        // skip or long-name payload
        const need = active.remaining + active.pad;
        if (pending.length < need) return;
        const payload = take(active.remaining);
        take(active.pad);
        if (active.kind === 'long') {
          longName = payload.toString('utf8').replace(/\0.*$/, '');
        }
        active = null;
        continue;
      }

      if (pending.length < BLOCK) return;
      const header = take(BLOCK);
      if (isAllZero(header)) {
        zeroBlocks += 1;
        if (zeroBlocks >= 2) return;
        continue;
      }
      zeroBlocks = 0;
      if (!headerChecksumOk(header)) {
        refuseCode = 'archive-invalid';
        return;
      }

      entries += 1;
      if (entries > maxEntries) {
        refuseCode = 'archive-unsafe';
        return;
      }

      let name = header.subarray(0, 100).toString('latin1').replace(/\0.*$/, '');
      const prefix = header.subarray(345, 500).toString('latin1').replace(/\0.*$/, '');
      if (prefix) name = `${prefix}/${name}`;
      if (longName) {
        name = longName;
        longName = null;
      }
      const typeflag = String.fromCharCode(header[156]);
      const size = parseOctal(header, 124, 12);
      if (!Number.isFinite(size) || size < 0) {
        refuseCode = 'archive-invalid';
        return;
      }
      totalSeen += size;
      if (totalSeen > maxExtractedBytes) {
        refuseCode = 'archive-too-large';
        return;
      }
      const pad = (BLOCK - (size % BLOCK)) % BLOCK;

      if (typeflag === GNUTYPE_LONGNAME || typeflag === GNUTYPE_LONGLINK) {
        if (size > STORAGE_LIMITS.maxPaxHeaderBytes) {
          refuseCode = 'archive-unsafe';
          return;
        }
        active = { kind: 'long', remaining: size, pad };
        continue;
      }

      const decision = classifyEntry(toolSpec, typeflag, name);
      if (decision.action === 'refuse') {
        refuseCode = decision.code;
        return;
      }
      if (decision.action === 'extract') {
        if (binaryFound) {
          refuseCode = 'archive-unsafe';
          return;
        }
        if (size > maxBinaryBytes) {
          refuseCode = 'archive-too-large';
          return;
        }
        binaryFound = true;
        active = { kind: 'extract', remaining: size, pad };
        continue;
      }
      active = { kind: 'skip', remaining: size, pad };
    }
  };

  const sink = new Writable({
    write(chunk, _enc, cb) {
      if (refuseCode) return cb(new Error(refuseCode));
      pending = pending.length ? Buffer.concat([pending, chunk]) : Buffer.from(chunk);
      pump().then(() => cb(refuseCode ? new Error(refuseCode) : undefined)).catch(cb);
    }
  });

  try {
    await pipeline(
      fs.createReadStream(archivePath),
      zlib.createGunzip({ maxOutputLength: maxExtractedBytes + BLOCK * 8 }),
      sink
    );
    await pump();
  } catch (err) {
    await closeOut().catch(() => {});
    try { await fsp.unlink(destinationPath); } catch { /* absent */ }
    const known = new Set(['archive-unsafe', 'archive-invalid', 'archive-too-large', 'unknown-tool']);
    const code = refuseCode
      || (known.has(err?.message) ? err.message : null)
      || 'archive-invalid';
    return { ok: false, code };
  }

  await closeOut().catch(() => {});
  if (refuseCode || active) {
    try { await fsp.unlink(destinationPath); } catch { /* absent */ }
    return { ok: false, code: refuseCode || 'archive-invalid' };
  }
  if (!binaryFound) {
    try { await fsp.unlink(destinationPath); } catch { /* absent */ }
    return { ok: false, code: 'archive-invalid' };
  }

  await fsp.chmod(destinationPath, 0o750);
  return {
    ok: true,
    bytes: binaryBytes,
    sha256: binaryHash.digest('hex'),
    entries: [toolSpec.archive.binary]
  };
}

/** Hash a file without loading it all at once. */
export async function sha256File(filePath, { maxBytes = Infinity } = {}) {
  const hash = createHash('sha256');
  let total = 0;
  const input = fs.createReadStream(filePath);
  for await (const chunk of input) {
    total += chunk.length;
    if (total > maxBytes) {
      input.destroy();
      return { ok: false, code: 'archive-too-large' };
    }
    hash.update(chunk);
  }
  return { ok: true, digest: hash.digest('hex'), bytes: total };
}

/** Build a tiny gzip+ustar archive in memory for tests. */
export function buildTestArchive({ files }) {
  const blocks = [];
  for (const file of files) {
    const name = String(file.name);
    const data = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data || '', 'utf8');
    const typeflag = file.type || REGTYPE;
    const linkname = file.linkname || '';
    const header = Buffer.alloc(BLOCK, 0);
    header.write(name.slice(0, 100), 0, 'latin1');
    header.write('0000644\0', 100, 'latin1');
    header.write('0000000\0', 108, 'latin1');
    header.write('0000000\0', 116, 'latin1');
    const sizeOct = (typeflag === LNKTYPE || typeflag === SYMTYPE) ? 0 : data.length;
    header.write(`${sizeOct.toString(8).padStart(11, '0')}\0`, 124, 'latin1');
    header.write(`${Math.floor(Date.now() / 1000).toString(8).padStart(11, '0')}\0`, 136, 'latin1');
    header.write('        ', 148, 'latin1');
    header[156] = typeflag.charCodeAt(0);
    if (linkname) header.write(linkname.slice(0, 100), 157, 'latin1');
    header.write('ustar\0', 257, 'latin1');
    header.write('00', 263, 'latin1');
    let sum = 0;
    for (let i = 0; i < BLOCK; i += 1) sum += header[i];
    header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'latin1');
    blocks.push(header);
    if (typeflag === REGTYPE || typeflag === AREGTYPE) {
      blocks.push(data);
      const pad = (BLOCK - (data.length % BLOCK)) % BLOCK;
      if (pad) blocks.push(Buffer.alloc(pad, 0));
    }
  }
  blocks.push(Buffer.alloc(BLOCK * 2, 0));
  return zlib.gzipSync(Buffer.concat(blocks));
}
