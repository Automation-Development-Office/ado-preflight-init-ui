/**
 * Parse a Red Hat `sha256sum.txt` and look up one archive in it.
 *
 * Red Hat's files are lines of `<64 hex>  <filename>` (two spaces). A signature-wrapped
 * message (the plaintext inside sha256sum.txt.gpg) is the same text.
 *
 * Pure. No network, no file.
 */

const LINE = /^([0-9a-f]{64}) [ *](.+)$/i;
const MAX_LINES = 4096;
const MAX_BYTES = 256 * 1024;

/**
 * @param {string|Buffer} text
 * @returns {{ok:true, entries:Map<string,string>, bytes:number}|{ok:false,code:string,message:string}}
 */
export function parseSha256Manifest(text) {
  const raw = Buffer.isBuffer(text) ? text.toString('utf8') : String(text ?? '');
  if (Buffer.byteLength(raw, 'utf8') > MAX_BYTES) {
    return { ok: false, code: 'manifest-invalid', message: 'The checksum file is larger than a Red Hat manifest should be.' };
  }
  const entries = new Map();
  const lines = raw.split(/\r?\n/);
  if (lines.length > MAX_LINES) {
    return { ok: false, code: 'manifest-invalid', message: 'The checksum file has too many lines.' };
  }
  let matched = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const hit = LINE.exec(trimmed);
    if (!hit) {
      // A Red Hat file is only checksum lines. Anything else means a different file.
      if (/[^\s]/.test(trimmed)) {
        return { ok: false, code: 'manifest-invalid', message: 'The checksum file is not in the format Red Hat publishes.' };
      }
      continue;
    }
    const digest = hit[1].toLowerCase();
    const name = hit[2].trim();
    if (!name || name.includes('/') || name.includes('\\') || name === '.' || name === '..') {
      return { ok: false, code: 'manifest-invalid', message: 'The checksum file names a path Preflight refuses.' };
    }
    if (entries.has(name) && entries.get(name) !== digest) {
      return { ok: false, code: 'manifest-invalid', message: 'The checksum file lists the same file twice with different digests.' };
    }
    entries.set(name, digest);
    matched += 1;
  }
  if (matched === 0) {
    return { ok: false, code: 'manifest-invalid', message: 'The checksum file lists no files.' };
  }
  return { ok: true, entries, bytes: Buffer.byteLength(raw, 'utf8') };
}

/**
 * Look up one archive name. The name must be the basename Red Hat publishes.
 * @returns {{ok:true, digest:string}|{ok:false,code:string,message:string}}
 */
export function digestForFile(manifest, fileName) {
  const name = String(fileName ?? '').trim();
  if (!name || name.includes('/') || name.includes('\\')) {
    return { ok: false, code: 'checksum-not-listed', message: 'The archive name is not a plain file name.' };
  }
  const parsed = typeof manifest?.ok === 'boolean' ? manifest : parseSha256Manifest(manifest);
  if (!parsed.ok) return parsed;
  const digest = parsed.entries.get(name);
  if (!digest) {
    return { ok: false, code: 'checksum-not-listed', message: 'The archive is not listed in the checksum file you gave. The files do not belong together.' };
  }
  return { ok: true, digest };
}

/**
 * Does the text name more than one distinct release in its file names?
 * Used as a soft check that an uploaded manifest belongs to one directory.
 */
export function releasesNamedInManifest(manifest) {
  const parsed = typeof manifest?.ok === 'boolean' ? manifest : parseSha256Manifest(manifest);
  if (!parsed.ok) return [];
  const found = new Set();
  for (const name of parsed.entries.keys()) {
    const match = /(\d+\.\d+\.\d+)/.exec(name);
    if (match) found.add(match[1]);
  }
  return [...found].sort();
}
