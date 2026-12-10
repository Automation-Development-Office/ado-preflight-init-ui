/**
 * Ansible Vault encrypt/decrypt for Preflight JSON downloads/imports.
 * Uses the ansible-vault CLI with --vault-password-file (never argv passwords).
 * Callers must not log passwords or decrypted plaintext into Run History / events.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  ANSIBLE_VAULT_HEADER,
  isAnsibleVaultCiphertext,
  looksLikePreflightJson,
  suggestedVaultJsonFilename
} from './preflightVaultJsonShared.mjs';
import { createVaultPasswordFile } from './vaultRuntime.mjs';

export {
  ANSIBLE_VAULT_HEADER,
  isAnsibleVaultCiphertext,
  looksLikePreflightJson,
  suggestedVaultJsonFilename
};

function ensureNonEmptyPassword(password) {
  const value = String(password ?? '');
  if (!value) {
    const err = new Error('Vault password is required.');
    err.code = 'VAULT_PASSWORD_REQUIRED';
    throw err;
  }
  return value;
}

function makeWorkDir(prefix = 'ado-vault-json-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function wipeDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* best-effort */
  }
}

function runVault(args, cwd, { timeoutMs = 60000 } = {}) {
  return new Promise((resolve) => {
    // Keep Ansible's local temp under the caller's work directory so encrypt/decrypt
    // does not depend on a writable ~/.ansible/tmp (restricted CI/sandbox homes).
    const localTmp = path.join(cwd, '.ansible-local-tmp');
    try {
      fs.mkdirSync(localTmp, { recursive: true, mode: 0o700 });
    } catch {
      /* best-effort; ansible-vault will report if it cannot write */
    }
    const child = spawn('ansible-vault', args, {
      cwd,
      env: {
        ...process.env,
        ANSIBLE_NOCOLOR: '1',
        ANSIBLE_LOCAL_TEMP: localTmp,
        ANSIBLE_REMOTE_TEMP: localTmp
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
    }, timeoutMs);
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: 127, stdout, stderr: err.message || String(err) });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code == null ? 1 : code, stdout, stderr });
    });
  });
}

function sanitizeVaultCliError(stderr = '', code = 1) {
  const text = String(stderr || '');
  if (/ERROR! Attempting to decrypt|Decryption failed|Bad vault password|hmac/i.test(text)) {
    return 'Incorrect Vault password or corrupt encrypted file.';
  }
  if (/input is not vault encrypted|not a vault/i.test(text)) {
    return 'File is not a valid Ansible Vault encrypted document.';
  }
  if (code === 127 || /No such file or directory|not found/i.test(text)) {
    return 'ansible-vault is not available in this Preflight container.';
  }
  return 'ansible-vault failed. Check the Vault password and that the file is a valid encrypted document.';
}

/**
 * Encrypt a Preflight JSON object with ansible-vault.
 * @returns {{ ciphertext: string, bytes: number }}
 */
export async function encryptPreflightJson(payload, vaultPassword) {
  const password = ensureNonEmptyPassword(vaultPassword);
  if (payload == null || typeof payload !== 'object') {
    const err = new Error('Configuration payload must be a JSON object.');
    err.code = 'INVALID_PAYLOAD';
    throw err;
  }

  const workDir = makeWorkDir();
  const plainName = `preflight-${randomBytes(4).toString('hex')}.json`;
  const plainPath = path.join(workDir, plainName);
  let passHandle = null;

  try {
    fs.writeFileSync(plainPath, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });
    // Password file lives in the vault runtime directory (memory-backed when available), not in workDir.
    passHandle = createVaultPasswordFile(password);

    const result = await runVault(
      ['encrypt', plainName, '--vault-password-file', passHandle.path],
      workDir
    );
    if (result.code !== 0) {
      const err = new Error(sanitizeVaultCliError(result.stderr, result.code));
      err.code = 'VAULT_ENCRYPT_FAILED';
      err.exitCode = result.code;
      throw err;
    }

    const ciphertext = fs.readFileSync(plainPath, 'utf8');
    if (!isAnsibleVaultCiphertext(ciphertext)) {
      const err = new Error('ansible-vault encrypt did not produce a Vault document.');
      err.code = 'VAULT_ENCRYPT_FAILED';
      throw err;
    }
    return { ciphertext, bytes: Buffer.byteLength(ciphertext, 'utf8') };
  } finally {
    if (passHandle) passHandle.cleanup();
    wipeDir(workDir);
  }
}

/**
 * Decrypt Ansible Vault ciphertext into a Preflight JSON object.
 * @returns {{ payload: object }}
 */
export async function decryptPreflightJson(ciphertext, vaultPassword) {
  const password = ensureNonEmptyPassword(vaultPassword);
  const text = String(ciphertext || '');
  if (!text.trim()) {
    const err = new Error('Encrypted file is empty.');
    err.code = 'EMPTY_CIPHERTEXT';
    throw err;
  }
  if (!isAnsibleVaultCiphertext(text)) {
    const err = new Error('File is not a valid Ansible Vault encrypted document.');
    err.code = 'NOT_VAULT';
    throw err;
  }

  const workDir = makeWorkDir();
  const vaultName = `preflight-${randomBytes(4).toString('hex')}.vault`;
  const outName = `preflight-${randomBytes(4).toString('hex')}.json`;
  const vaultPath = path.join(workDir, vaultName);
  const outPath = path.join(workDir, outName);
  let passHandle = null;

  try {
    fs.writeFileSync(vaultPath, text.endsWith('\n') ? text : `${text}\n`, { mode: 0o600 });
    passHandle = createVaultPasswordFile(password);

    const result = await runVault(
      ['decrypt', vaultName, '--vault-password-file', passHandle.path, '--output', outName],
      workDir
    );
    if (result.code !== 0) {
      const err = new Error(sanitizeVaultCliError(result.stderr, result.code));
      err.code = 'VAULT_DECRYPT_FAILED';
      err.exitCode = result.code;
      throw err;
    }

    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    } catch {
      const err = new Error('Decrypted content is not valid JSON.');
      err.code = 'INVALID_JSON';
      throw err;
    }
    if (!looksLikePreflightJson(parsed)) {
      const err = new Error('Decrypted JSON is not a valid Preflight configuration.');
      err.code = 'INVALID_PREFLIGHT';
      throw err;
    }
    return { payload: parsed };
  } finally {
    if (passHandle) passHandle.cleanup();
    wipeDir(workDir);
  }
}
