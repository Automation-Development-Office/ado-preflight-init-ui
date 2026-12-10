/**
 * Store-only ZIP builders (no compression).
 *
 * createStoreZip — small in-memory archives (handoff ZIPs, unit fixtures).
 * writeStoreZipFromPaths — bounded-memory streaming writer for large PXE artifacts.
 * Supports ZIP64 when sizes or offsets exceed 32-bit limits.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import crypto from 'node:crypto';
import { finished } from 'node:stream/promises';

export const ZIP64_THRESHOLD = 0xffffffff;
const ZIP64_COUNT_THRESHOLD = 0xffff;

/** True when a store ZIP member needs ZIP64 size/offset fields. */
export function needsZip64(size, offset = 0) {
  return Number(size) >= ZIP64_THRESHOLD || Number(offset) >= ZIP64_THRESHOLD;
}

function crc32Update(crc, buf) {
  let value = crc >>> 0;
  for (let i = 0; i < buf.length; i += 1) {
    value ^= buf[i];
    for (let j = 0; j < 8; j += 1) {
      const mask = -(value & 1);
      value = (value >>> 1) ^ (0xedb88320 & mask);
    }
  }
  return value >>> 0;
}

function crc32(buf) {
  return (crc32Update(0xffffffff, buf) ^ 0xffffffff) >>> 0;
}

async function crc32File(filePath) {
  let crc = 0xffffffff;
  const stream = fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 });
  for await (const chunk of stream) {
    crc = crc32Update(crc, chunk);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function u16(n) {
  const buf = Buffer.alloc(2);
  buf.writeUInt16LE(n >>> 0, 0);
  return buf;
}

function u32(n) {
  const buf = Buffer.alloc(4);
  buf.writeUInt32LE(n >>> 0, 0);
  return buf;
}

function u64(n) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64LE(BigInt(n), 0);
  return buf;
}

/**
 * @param {Record<string, Buffer|string>} files map of archive path → content
 * @returns {Buffer}
 */
export function createStoreZip(files = {}) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const names = Object.keys(files);

  for (const name of names) {
    const nameBuffer = Buffer.from(name);
    const dataBuffer = Buffer.isBuffer(files[name]) ? files[name] : Buffer.from(String(files[name] ?? ''), 'utf8');
    const digest = crc32(dataBuffer);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(digest, 14);
    local.writeUInt32LE(dataBuffer.length, 18);
    local.writeUInt32LE(dataBuffer.length, 22);
    local.writeUInt16LE(nameBuffer.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuffer, dataBuffer);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(digest, 16);
    central.writeUInt32LE(dataBuffer.length, 20);
    central.writeUInt32LE(dataBuffer.length, 24);
    central.writeUInt16LE(nameBuffer.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuffer);
    offset += local.length + nameBuffer.length + dataBuffer.length;
  }

  const centralOffset = offset;
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(names.length, 8);
  end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(centralOffset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, end]);
}

/**
 * Estimate on-disk ZIP size for store-method entries (headers + payloads).
 * Conservative: includes ZIP64 extras when any entry would need them.
 *
 * @param {Array<{ name: string, bytes: number }>} entries
 * @returns {number}
 */
export function estimateStoreZipBytes(entries = []) {
  let total = 0;
  let offset = 0;
  for (const entry of entries) {
    const nameLen = Buffer.byteLength(String(entry.name || ''), 'utf8');
    const size = Number(entry.bytes) || 0;
    const needsZip64 = size >= ZIP64_THRESHOLD || offset >= ZIP64_THRESHOLD;
    const localExtra = needsZip64 ? 20 : 0;
    const centralExtra = needsZip64 ? 28 : 0;
    total += 30 + nameLen + localExtra + size;
    total += 46 + nameLen + centralExtra;
    offset += 30 + nameLen + localExtra + size;
  }
  const needsZip64End = entries.length >= ZIP64_COUNT_THRESHOLD
    || offset >= ZIP64_THRESHOLD
    || total >= ZIP64_THRESHOLD;
  total += needsZip64End ? (56 + 20 + 22) : 22;
  return total;
}

/**
 * Stream a store-only ZIP to destPath from on-disk sources (and optional in-memory small entries).
 * Never concatenates file payloads into one Buffer.
 *
 * @param {string} destPath
 * @param {Array<{ name: string, path?: string, content?: Buffer|string }>} entries
 * @param {{ mode?: number, onProgress?: (info: object) => void }} [options]
 * @returns {Promise<{ bytes: number, sha256: string }>}
 */
export async function writeStoreZipFromPaths(destPath, entries = [], options = {}) {
  const mode = options.mode ?? 0o640;
  const prepared = [];
  for (const entry of entries) {
    const name = String(entry.name || '');
    if (!name) throw new Error('ZIP entry name is required.');
    if (entry.path) {
      const st = await fsp.stat(entry.path);
      if (!st.isFile() || st.size <= 0) throw new Error(`ZIP source ${name} is empty or missing.`);
      prepared.push({
        name,
        nameBuffer: Buffer.from(name),
        kind: 'file',
        path: entry.path,
        size: st.size,
        crc: await crc32File(entry.path)
      });
    } else {
      const data = Buffer.isBuffer(entry.content)
        ? entry.content
        : Buffer.from(String(entry.content ?? ''), 'utf8');
      prepared.push({
        name,
        nameBuffer: Buffer.from(name),
        kind: 'buffer',
        data,
        size: data.length,
        crc: crc32(data)
      });
    }
  }

  const hash = crypto.createHash('sha256');
  const out = fs.createWriteStream(destPath, { mode, flags: 'w' });
  let offset = 0;
  let bytesWritten = 0;
  const centrals = [];

  const write = async (buf) => {
    hash.update(buf);
    bytesWritten += buf.length;
    if (!out.write(buf)) await new Promise((resolve) => out.once('drain', resolve));
  };

  try {
    for (const entry of prepared) {
      const useZip64 = needsZip64(entry.size, offset);
      const localExtra = useZip64
        ? Buffer.concat([
          u16(0x0001),
          u16(16),
          u64(entry.size),
          u64(entry.size)
        ])
        : Buffer.alloc(0);

      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(useZip64 ? 45 : 20, 4);
      local.writeUInt16LE(0, 6);
      local.writeUInt16LE(0, 8);
      local.writeUInt16LE(0, 10);
      local.writeUInt16LE(0, 12);
      local.writeUInt32LE(entry.crc, 14);
      local.writeUInt32LE(useZip64 ? ZIP64_THRESHOLD : entry.size, 18);
      local.writeUInt32LE(useZip64 ? ZIP64_THRESHOLD : entry.size, 22);
      local.writeUInt16LE(entry.nameBuffer.length, 26);
      local.writeUInt16LE(localExtra.length, 28);
      await write(local);
      await write(entry.nameBuffer);
      if (localExtra.length) await write(localExtra);

      if (entry.kind === 'buffer') {
        await write(entry.data);
      } else {
        const input = fs.createReadStream(entry.path, { highWaterMark: 1024 * 1024 });
        for await (const chunk of input) {
          await write(chunk);
        }
      }

      const centralExtra = useZip64
        ? Buffer.concat([
          u16(0x0001),
          u16(24),
          u64(entry.size),
          u64(entry.size),
          u64(offset)
        ])
        : Buffer.alloc(0);

      const central = Buffer.alloc(46);
      central.writeUInt32LE(0x02014b50, 0);
      central.writeUInt16LE(useZip64 ? 45 : 20, 4);
      central.writeUInt16LE(useZip64 ? 45 : 20, 6);
      central.writeUInt16LE(0, 8);
      central.writeUInt16LE(0, 10);
      central.writeUInt16LE(0, 12);
      central.writeUInt16LE(0, 14);
      central.writeUInt32LE(entry.crc, 16);
      central.writeUInt32LE(useZip64 ? ZIP64_THRESHOLD : entry.size, 20);
      central.writeUInt32LE(useZip64 ? ZIP64_THRESHOLD : entry.size, 24);
      central.writeUInt16LE(entry.nameBuffer.length, 28);
      central.writeUInt16LE(centralExtra.length, 30);
      central.writeUInt16LE(0, 32);
      central.writeUInt16LE(0, 34);
      central.writeUInt16LE(0, 36);
      central.writeUInt32LE(0, 38);
      central.writeUInt32LE(useZip64 ? ZIP64_THRESHOLD : offset, 42);
      centrals.push(central, entry.nameBuffer);
      if (centralExtra.length) centrals.push(centralExtra);

      offset += 30 + entry.nameBuffer.length + localExtra.length + entry.size;
      if (typeof options.onProgress === 'function') {
        options.onProgress({ entry: entry.name, offset, bytesWritten });
      }
    }

    const centralOffset = offset;
    let centralSize = 0;
    for (const part of centrals) {
      await write(part);
      centralSize += part.length;
    }
    offset += centralSize;

    const needsZip64End = prepared.length >= ZIP64_COUNT_THRESHOLD
      || centralOffset >= ZIP64_THRESHOLD
      || centralSize >= ZIP64_THRESHOLD
      || offset >= ZIP64_THRESHOLD;

    if (needsZip64End) {
      const zip64End = Buffer.concat([
        u32(0x06064b50),
        u64(44),
        u16(45),
        u16(45),
        u32(0),
        u32(0),
        u64(prepared.length),
        u64(prepared.length),
        u64(centralSize),
        u64(centralOffset)
      ]);
      await write(zip64End);
      const zip64Loc = Buffer.concat([
        u32(0x07064b50),
        u32(0),
        u64(centralOffset + centralSize),
        u32(1)
      ]);
      await write(zip64Loc);
    }

    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(Math.min(prepared.length, ZIP64_COUNT_THRESHOLD), 8);
    end.writeUInt16LE(Math.min(prepared.length, ZIP64_COUNT_THRESHOLD), 10);
    end.writeUInt32LE(needsZip64End ? ZIP64_THRESHOLD : centralSize, 12);
    end.writeUInt32LE(needsZip64End ? ZIP64_THRESHOLD : centralOffset, 16);
    end.writeUInt16LE(0, 20);
    await write(end);

    out.end();
    await finished(out);
    return { bytes: bytesWritten, sha256: hash.digest('hex') };
  } catch (err) {
    out.destroy();
    throw err;
  }
}
