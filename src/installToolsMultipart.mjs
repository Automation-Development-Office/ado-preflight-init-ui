/**
 * Minimal multipart/form-data reader for the tools upload endpoint.
 * Understands only: fields tool, release, disconnected, fileName; files archive,
 * manifest, signature. Everything else is ignored. The archive is streamed to disk.
 */

import fs from 'node:fs';
import { Writable } from 'node:stream';
import { STORAGE_LIMITS } from './installToolsCatalog.mjs';

const FIELD_LIMIT = 16 * 1024;

function parseHeaders(block) {
  const text = block.toString('utf8');
  const lines = text.split(/\r?\n/);
  const headers = {};
  for (const line of lines) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    headers[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
  }
  const disposition = headers['content-disposition'] || '';
  const name = /name="([^"]+)"/i.exec(disposition)?.[1] || '';
  const filename = /filename="([^"]*)"/i.exec(disposition)?.[1] || '';
  return { name, filename, contentType: headers['content-type'] || '' };
}

/**
 * @param {import('http').IncomingMessage} req
 * @param {{archivePath:string, maxArchiveBytes:number}} opts
 */
export function readToolsMultipart(req, { archivePath, maxArchiveBytes }) {
  return new Promise((resolve) => {
    const contentType = String(req.headers['content-type'] || '');
    const boundaryMatch = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
    if (!boundaryMatch) {
      resolve({ ok: false, code: 'invalid-request' });
      return;
    }
    const boundary = boundaryMatch[1] || boundaryMatch[2];
    const delim = Buffer.from(`--${boundary}`);
    const closeDelim = Buffer.from(`--${boundary}--`);

    let buffer = Buffer.alloc(0);
    let state = 'preamble';
    let current = null;
    let archiveOut = null;
    let archiveBytes = 0;
    let refused = null;
    const fields = {};
    let manifestText = '';
    let signatureBytes = null;
    let archiveName = '';

    const fail = (code) => {
      refused = code;
      try { req.destroy(); } catch { /* */ }
      try { archiveOut?.destroy(); } catch { /* */ }
      try { fs.unlinkSync(archivePath); } catch { /* */ }
    };

    const openArchive = (filename) => {
      archiveName = String(filename || '').split(/[/\\]/).pop();
      archiveOut = fs.createWriteStream(archivePath, { mode: 0o640 });
      archiveBytes = 0;
    };

    const handlePartData = (chunk) => {
      if (!current || refused) return;
      if (current.kind === 'field') {
        current.chunks.push(chunk);
        current.size += chunk.length;
        if (current.size > FIELD_LIMIT) fail('invalid-request');
        return;
      }
      if (current.kind === 'manifest' || current.kind === 'signature') {
        current.chunks.push(chunk);
        current.size += chunk.length;
        if (current.size > STORAGE_LIMITS.maxVerificationFileBytes) fail('payload-too-large');
        return;
      }
      if (current.kind === 'archive') {
        if (!archiveOut) openArchive(current.filename);
        archiveBytes += chunk.length;
        if (archiveBytes > maxArchiveBytes) {
          fail('payload-too-large');
          return;
        }
        archiveOut.write(chunk);
      }
    };

    const finishPart = () => {
      if (!current || refused) return;
      if (current.kind === 'field') {
        fields[current.name] = Buffer.concat(current.chunks).toString('utf8');
      } else if (current.kind === 'manifest') {
        manifestText = Buffer.concat(current.chunks).toString('utf8');
      } else if (current.kind === 'signature') {
        signatureBytes = Buffer.concat(current.chunks);
      } else if (current.kind === 'archive') {
        // closed later
      }
      current = null;
    };

    const startPart = (headerBuf) => {
      const { name, filename } = parseHeaders(headerBuf);
      if (name === 'archive' || name === 'file') {
        current = { kind: 'archive', filename, name };
      } else if (name === 'manifest' || name === 'sha256sum') {
        current = { kind: 'manifest', chunks: [], size: 0 };
      } else if (name === 'signature' || name === 'sha256sum_gpg') {
        current = { kind: 'signature', chunks: [], size: 0 };
      } else {
        current = { kind: 'field', name, chunks: [], size: 0 };
      }
    };

    req.on('data', (chunk) => {
      if (refused) return;
      buffer = buffer.length ? Buffer.concat([buffer, chunk]) : Buffer.from(chunk);
      while (!refused) {
        if (state === 'preamble') {
          const idx = buffer.indexOf(delim);
          if (idx === -1) {
            if (buffer.length > delim.length + 8) buffer = buffer.subarray(buffer.length - delim.length);
            return;
          }
          buffer = buffer.subarray(idx + delim.length);
          if (buffer[0] === 45 && buffer[1] === 45) {
            state = 'done';
            return;
          }
          if (buffer[0] === 13 && buffer[1] === 10) buffer = buffer.subarray(2);
          state = 'headers';
          continue;
        }
        if (state === 'headers') {
          const sep = buffer.indexOf('\r\n\r\n');
          if (sep === -1) {
            if (buffer.length > 8 * 1024) fail('invalid-request');
            return;
          }
          const headerBuf = buffer.subarray(0, sep);
          buffer = buffer.subarray(sep + 4);
          startPart(headerBuf);
          state = 'body';
          continue;
        }
        if (state === 'body') {
          const idx = buffer.indexOf(delim);
          if (idx === -1) {
            // Keep a boundary-sized tail unconsumed.
            const keep = delim.length + 4;
            if (buffer.length > keep) {
              handlePartData(buffer.subarray(0, buffer.length - keep));
              buffer = buffer.subarray(buffer.length - keep);
            }
            return;
          }
          // Data before boundary ends with \r\n
          let dataEnd = idx;
          if (dataEnd >= 2 && buffer[dataEnd - 2] === 13 && buffer[dataEnd - 1] === 10) {
            dataEnd -= 2;
          }
          if (dataEnd > 0) handlePartData(buffer.subarray(0, dataEnd));
          finishPart();
          buffer = buffer.subarray(idx);
          state = 'preamble';
          continue;
        }
        return;
      }
    });

    req.on('end', () => {
      if (refused) {
        resolve({ ok: false, code: refused });
        return;
      }
      const done = () => {
        resolve({
          ok: true,
          fields,
          fileName: fields.fileName || archiveName || '',
          tool: fields.tool || '',
          release: fields.release || '',
          disconnected: fields.disconnected === 'true' || fields.disconnected === '1',
          manifestText,
          signatureBytes,
          archiveBytes
        });
      };
      if (archiveOut) {
        archiveOut.end(() => done());
      } else {
        resolve({ ok: false, code: 'invalid-request' });
      }
    });

    req.on('error', () => {
      fail('interrupted');
      resolve({ ok: false, code: 'interrupted' });
    });
  });
}

export { Writable };
