/**
 * Read a tool's version — only after trust and integrity are established.
 * Uses execFile with an explicit argv and a bounded timeout. No shell.
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { STORAGE_LIMITS } from './installToolsCatalog.mjs';

const execFileAsync = promisify(execFile);

const VERSION_ARGV = Object.freeze({
  'openshift-install': Object.freeze(['version']),
  oc: Object.freeze(['version', '--client', '--output=json']),
  'oc-mirror': Object.freeze(['version', '--output=json'])
});

/**
 * @returns {Promise<{ok:true, version:string, raw:string}|{ok:false,code:string,message?:string}>}
 */
export async function probeToolVersion(tool, binaryPath, { timeoutMs = STORAGE_LIMITS.versionTimeoutMs } = {}) {
  const argv = VERSION_ARGV[tool];
  if (!argv) return { ok: false, code: 'unknown-tool' };
  try {
    const { stdout, stderr } = await execFileAsync(binaryPath, [...argv], {
      timeout: timeoutMs,
      maxBuffer: STORAGE_LIMITS.versionMaxOutputBytes,
      env: { PATH: '/usr/bin:/bin', LANG: 'C' }
    });
    const raw = `${stdout || ''}${stderr || ''}`.slice(0, STORAGE_LIMITS.versionMaxOutputBytes);
    const version = parseVersionOutput(tool, raw);
    if (!version) {
      return { ok: false, code: 'binary-not-runnable', message: 'The tool ran but did not print a version Preflight understands.', raw };
    }
    return { ok: true, version, raw };
  } catch (err) {
    if (err?.killed || err?.code === 'ETIMEDOUT') {
      return { ok: false, code: 'binary-not-runnable', message: 'The version check timed out.' };
    }
    return { ok: false, code: 'binary-not-runnable', message: 'The tool was verified but would not run here.' };
  }
}

export function parseVersionOutput(tool, raw) {
  const text = String(raw || '');
  if (tool === 'oc') {
    try {
      const json = JSON.parse(text);
      const v = json?.clientVersion?.gitVersion || json?.releaseClientVersion || '';
      const match = /(\d+\.\d+\.\d+)/.exec(v);
      if (match) return match[1];
    } catch { /* plain text */ }
    const client = /Client Version:\s*(\d+\.\d+\.\d+)/i.exec(text);
    if (client) return client[1];
  }
  if (tool === 'openshift-install') {
    const line = /openshift-install\s+(\d+\.\d+\.\d+)/i.exec(text)
      || /Version:\s*[vV]?(\d+\.\d+\.\d+)/i.exec(text)
      || /(\d+\.\d+\.\d+)/.exec(text);
    if (line) return line[1];
  }
  if (tool === 'oc-mirror') {
    try {
      const json = JSON.parse(text);
      const v = json?.gitVersion || json?.clientVersion?.gitVersion || json?.version || '';
      const match = /(\d+\.\d+\.\d+)/.exec(String(v));
      if (match) return match[1];
    } catch { /* plain */ }
    const line = /oc-mirror version:?\s*[vV]?(\d+\.\d+\.\d+)/i.exec(text)
      || /(\d+\.\d+\.\d+)/.exec(text);
    if (line) return line[1];
  }
  return '';
}
