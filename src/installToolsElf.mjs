/**
 * Read the architecture of a Linux ELF binary without executing it.
 *
 * Used before any version probe so an upload for the wrong architecture is refused
 * without ever being run. Pure file-header inspection.
 */

import fs from 'node:fs';

const MACHINE = Object.freeze({
  3: 'x86',
  62: 'amd64',
  183: 'arm64',
  20: 'ppc',
  21: 'ppc64',
  22: 's390',
  251: 's390x'
});

/**
 * @param {string|Buffer} fileOrBytes
 * @returns {{ok:true, architecture:string, bits:number, endianness:'LE'|'BE'}|{ok:false,code:string,message:string}}
 */
export function readElfArchitecture(fileOrBytes) {
  let bytes;
  try {
    bytes = Buffer.isBuffer(fileOrBytes) ? fileOrBytes : fs.readFileSync(fileOrBytes);
  } catch {
    return { ok: false, code: 'binary-not-runnable', message: 'The tool file could not be read.' };
  }
  if (bytes.length < 20) {
    return { ok: false, code: 'unsupported-archive', message: 'The extracted file is too small to be a Linux tool.' };
  }
  if (bytes[0] !== 0x7f || bytes[1] !== 0x45 || bytes[2] !== 0x4c || bytes[3] !== 0x46) {
    return { ok: false, code: 'unsupported-archive', message: 'The extracted file is not a Linux ELF binary.' };
  }
  const bits = bytes[4] === 2 ? 64 : (bytes[4] === 1 ? 32 : 0);
  if (!bits) return { ok: false, code: 'unsupported-archive', message: 'The extracted file is not a Linux ELF binary.' };
  const endianness = bytes[5] === 1 ? 'LE' : (bytes[5] === 2 ? 'BE' : null);
  if (!endianness) return { ok: false, code: 'unsupported-archive', message: 'The extracted file is not a Linux ELF binary.' };
  const machine = endianness === 'LE' ? bytes.readUInt16LE(18) : bytes.readUInt16BE(18);
  let architecture = MACHINE[machine] || 'unknown';
  if (architecture === 'ppc64' && endianness === 'LE') architecture = 'ppc64le';
  if (architecture === 'ppc' && endianness === 'LE') architecture = 'ppc64le';
  if (architecture === 'unknown' || architecture === 'x86' || architecture === 'ppc' || architecture === 's390') {
    return {
      ok: false,
      code: 'architecture-mismatch',
      message: 'This tool was built for a different architecture than the one Preflight runs on, so Preflight cannot run it.',
      architecture
    };
  }
  return { ok: true, architecture, bits, endianness };
}

/** Map Node/OpenShift names onto each other. */
export function architecturesMatch(have, want) {
  const a = String(have || '');
  const b = String(want || '');
  if (!a || !b) return false;
  if (a === b) return true;
  const aliases = {
    x86_64: 'amd64',
    aarch64: 'arm64',
    amd64: 'amd64',
    arm64: 'arm64',
    ppc64le: 'ppc64le',
    s390x: 's390x'
  };
  return (aliases[a] || a) === (aliases[b] || b);
}
