/**
 * Persistent authentication state (administrator hash + setup-token hash).
 *
 * Layout (never under installation workspaces):
 *   <PREFLIGHT_AUTH_DIR>/
 *     admin.json         # initialized admin only
 *     setup-token.json   # pending setup token hash (optional)
 *
 * Uninitialized: neither admin.json nor a corrupt admin.json.
 * Corrupted: admin.json present but unreadable / malformed → fail closed.
 */
import path from 'node:path';
import {
  ADMIN_USERNAME,
  AUTH_STORE_VERSION
} from './constants.mjs';
import {
  ensureSecureDirectory,
  readSecureJson,
  removeSecureFile,
  writeSecureJson,
  writeSecureJsonExclusive
} from './safeFs.mjs';

export function resolveAuthRoot(env = process.env, workRoot = '/workspace') {
  const configured = String(env.PREFLIGHT_AUTH_DIR || env.ADO_PREFLIGHT_AUTH_DIR || '').trim();
  if (configured) return path.resolve(configured);
  return path.resolve(workRoot, 'preflight-auth');
}

export function createAuthStore(options = {}) {
  const env = options.env || process.env;
  const workRoot = options.workRoot || '/workspace';
  const root = options.root || resolveAuthRoot(env, workRoot);
  const adminPath = path.join(root, 'admin.json');
  const setupTokenPath = path.join(root, 'setup-token.json');
  let initLock = Promise.resolve();

  async function ensureRoot() {
    await ensureSecureDirectory(root);
    return root;
  }

  /**
   * @returns {'uninitialized'|'initialized'|'corrupt'}
   */
  async function getState() {
    await ensureRoot();
    try {
      const admin = await readSecureJson(adminPath);
      if (admin == null) return { state: 'uninitialized', admin: null };
      if (
        admin.version !== AUTH_STORE_VERSION
        || admin.username !== ADMIN_USERNAME
        || typeof admin.passwordHash !== 'string'
        || !admin.passwordHash.startsWith('scrypt$')
      ) {
        return { state: 'corrupt', admin: null, code: 'auth-store-corrupt' };
      }
      return {
        state: 'initialized',
        admin: {
          username: admin.username,
          passwordHash: admin.passwordHash,
          createdAt: admin.createdAt || null
        }
      };
    } catch (err) {
      if (err && err.code === 'auth-store-corrupt') {
        return { state: 'corrupt', admin: null, code: 'auth-store-corrupt' };
      }
      if (err && err.code === 'auth-store-symlink') {
        return { state: 'corrupt', admin: null, code: 'auth-store-symlink' };
      }
      throw err;
    }
  }

  async function readSetupTokenRecord() {
    await ensureRoot();
    try {
      return await readSecureJson(setupTokenPath);
    } catch (err) {
      if (err && (err.code === 'auth-store-corrupt' || err.code === 'auth-store-symlink')) {
        throw err;
      }
      throw err;
    }
  }

  async function writeSetupTokenRecord(record) {
    await ensureRoot();
    await writeSecureJson(setupTokenPath, record);
  }

  async function clearSetupTokenRecord() {
    await ensureRoot();
    await removeSecureFile(setupTokenPath);
  }

  /**
   * Atomically create the administrator account. Fails if already initialized.
   * Clears the setup-token file after success.
   */
  async function createAdministrator({ passwordHash, nowIso }) {
    const run = async () => {
      const current = await getState();
      if (current.state === 'corrupt') {
        const err = new Error('Authentication store is corrupted. Repair via infrastructure access.');
        err.code = 'auth-store-corrupt';
        throw err;
      }
      if (current.state === 'initialized') {
        const err = new Error('Administrator account already exists.');
        err.code = 'already-initialized';
        throw err;
      }
      const record = {
        version: AUTH_STORE_VERSION,
        username: ADMIN_USERNAME,
        passwordHash,
        createdAt: nowIso || new Date().toISOString()
      };
      await writeSecureJsonExclusive(adminPath, record);
      await clearSetupTokenRecord();
      return { username: ADMIN_USERNAME, createdAt: record.createdAt };
    };
    const next = initLock.then(run, run);
    initLock = next.then(() => {}, () => {});
    return next;
  }

  return {
    root,
    adminPath,
    setupTokenPath,
    ensureRoot,
    getState,
    readSetupTokenRecord,
    writeSetupTokenRecord,
    clearSetupTokenRecord,
    createAdministrator
  };
}
