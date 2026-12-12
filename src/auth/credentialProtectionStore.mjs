/**
 * Persistent credential-protection state (Option A / C2).
 *
 * Layout under PREFLIGHT_AUTH_DIR (never under installation workspaces):
 *   credential-protection.json           # scrypt hash + boundAt
 *   credential-protection-adoptions.json  # infra-authorized historical installs
 *   setup-token.json                     # shared with S3a token machinery
 *
 * No administrator login account. No plaintext passwords.
 */
import path from 'node:path';
import { CREDENTIAL_PROTECTION_VERSION } from './constants.mjs';
import { resolveAuthRoot } from './authStore.mjs';
import {
  ensureSecureDirectory,
  readSecureJson,
  removeSecureFile,
  writeSecureJson,
  writeSecureJsonExclusive
} from './safeFs.mjs';

export function createCredentialProtectionStore(options = {}) {
  const env = options.env || process.env;
  const workRoot = options.workRoot || '/workspace';
  const root = options.root || resolveAuthRoot(env, workRoot);
  const protectionPath = path.join(root, 'credential-protection.json');
  const adoptionsPath = path.join(root, 'credential-protection-adoptions.json');
  let mutationLock = Promise.resolve();

  async function ensureRoot() {
    await ensureSecureDirectory(root);
    return root;
  }

  /**
   * @returns {{ state: 'unbound'|'bound'|'corrupt'|'storage-unavailable', record?: object, code?: string }}
   */
  async function getState() {
    try {
      await ensureRoot();
      const record = await readSecureJson(protectionPath);
      // Empty / missing protection file after a writable root → not activated (not corrupt).
      if (record == null) return { state: 'unbound', record: null };
      if (
        record.version !== CREDENTIAL_PROTECTION_VERSION
        || record.purpose !== 'credential-protection'
        || typeof record.passwordHash !== 'string'
        || !record.passwordHash.startsWith('scrypt$')
        || typeof record.boundAt !== 'string'
      ) {
        return { state: 'corrupt', record: null, code: 'credential-protection-corrupt' };
      }
      return {
        state: 'bound',
        record: {
          version: record.version,
          purpose: record.purpose,
          passwordHash: record.passwordHash,
          boundAt: record.boundAt,
          boundMethod: record.boundMethod || 'setup-token',
          passwordChangedAt: record.passwordChangedAt || null
        }
      };
    } catch (err) {
      if (err && err.code === 'auth-store-corrupt') {
        return { state: 'corrupt', record: null, code: 'credential-protection-corrupt' };
      }
      if (err && err.code === 'auth-store-symlink') {
        return { state: 'corrupt', record: null, code: 'credential-protection-corrupt' };
      }
      // Permission / ownership / unwritable volume — fail closed with an accurate code.
      if (
        err
        && (
          err.code === 'auth-store-permission'
          || err.code === 'auth-store-insecure'
          || err.code === 'auth-store-invalid'
          || err.code === 'EACCES'
          || err.code === 'EPERM'
          || err.code === 'EROFS'
          || err.code === 'ENOENT'
        )
      ) {
        return {
          state: 'storage-unavailable',
          record: null,
          code: 'credential-protection-storage-unavailable'
        };
      }
      throw err;
    }
  }

  async function createBound({ passwordHash, boundAt, boundMethod = 'setup-token' }) {
    const run = async () => {
      const current = await getState();
      if (current.state === 'corrupt') {
        const err = new Error('Credential protection store is corrupted.');
        err.code = 'credential-protection-corrupt';
        throw err;
      }
      if (current.state === 'storage-unavailable') {
        const err = new Error('Credential protection storage is unavailable.');
        err.code = 'credential-protection-storage-unavailable';
        throw err;
      }
      if (current.state === 'bound') {
        const err = new Error('Credential protection is already active.');
        err.code = 'already-bound';
        throw err;
      }
      const record = {
        version: CREDENTIAL_PROTECTION_VERSION,
        purpose: 'credential-protection',
        passwordHash,
        boundAt: boundAt || new Date().toISOString(),
        boundMethod,
        passwordChangedAt: null
      };
      try {
        await writeSecureJsonExclusive(protectionPath, record);
      } catch (err) {
        if (err && err.code === 'already-initialized') {
          const conflict = new Error('Credential protection is already active.');
          conflict.code = 'already-bound';
          throw conflict;
        }
        throw err;
      }
      return { boundAt: record.boundAt };
    };
    const next = mutationLock.then(run, run);
    mutationLock = next.then(() => {}, () => {});
    return next;
  }

  async function replacePasswordHash({ passwordHash, passwordChangedAt }) {
    const run = async () => {
      const current = await getState();
      if (current.state === 'corrupt') {
        const err = new Error('Credential protection store is corrupted.');
        err.code = 'credential-protection-corrupt';
        throw err;
      }
      if (current.state !== 'bound') {
        const err = new Error('Credential protection is not active.');
        err.code = 'unbound';
        throw err;
      }
      const record = {
        ...current.record,
        passwordHash,
        passwordChangedAt: passwordChangedAt || new Date().toISOString()
      };
      await writeSecureJson(protectionPath, record);
      return { passwordChangedAt: record.passwordChangedAt };
    };
    const next = mutationLock.then(run, run);
    mutationLock = next.then(() => {}, () => {});
    return next;
  }

  async function readAdoptions() {
    await ensureRoot();
    try {
      const data = await readSecureJson(adoptionsPath);
      if (data == null) return { version: 1, adoptions: {} };
      if (data.version !== 1 || typeof data.adoptions !== 'object' || data.adoptions == null) {
        const err = new Error('Credential protection adoptions file is corrupted.');
        err.code = 'credential-protection-corrupt';
        throw err;
      }
      return data;
    } catch (err) {
      if (err && err.code === 'auth-store-corrupt') {
        const e = new Error('Credential protection adoptions file is corrupted.');
        e.code = 'credential-protection-corrupt';
        throw e;
      }
      throw err;
    }
  }

  async function writeAdoptions(data) {
    await ensureRoot();
    await writeSecureJson(adoptionsPath, data);
  }

  async function adoptInstallation(installationId, { adoptedAt, method = 'infrastructure-cli' } = {}) {
    const id = String(installationId || '').trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id)) {
      const err = new Error('Invalid installation id.');
      err.code = 'installation-id-invalid';
      throw err;
    }
    const run = async () => {
      const state = await getState();
      if (state.state === 'corrupt') {
        const err = new Error('Credential protection store is corrupted.');
        err.code = 'credential-protection-corrupt';
        throw err;
      }
      if (state.state !== 'bound') {
        const err = new Error('Credential protection must be active before adopting historical installations.');
        err.code = 'unbound';
        throw err;
      }
      const data = await readAdoptions();
      data.adoptions[id] = {
        adoptedAt: adoptedAt || new Date().toISOString(),
        method
      };
      await writeAdoptions(data);
      return data.adoptions[id];
    };
    const next = mutationLock.then(run, run);
    mutationLock = next.then(() => {}, () => {});
    return next;
  }

  /**
   * Infrastructure recovery — clears protection hash, adoptions, and setup token.
   * Does not touch installation workspaces or auth/ credential files.
   */
  async function resetInfrastructure() {
    const run = async () => {
      await ensureRoot();
      await removeSecureFile(protectionPath);
      await removeSecureFile(adoptionsPath);
      await removeSecureFile(path.join(root, 'setup-token.json'));
      return { ok: true };
    };
    const next = mutationLock.then(run, run);
    mutationLock = next.then(() => {}, () => {});
    return next;
  }

  return {
    root,
    protectionPath,
    adoptionsPath,
    ensureRoot,
    getState,
    createBound,
    replacePasswordHash,
    readAdoptions,
    adoptInstallation,
    resetInfrastructure
  };
}
