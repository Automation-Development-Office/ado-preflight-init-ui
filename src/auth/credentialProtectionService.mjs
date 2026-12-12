/**
 * Credential-protection service (C2) — bind / verify / change / readiness / adoption.
 * No login sessions. Reuses S3a hashing, setup tokens, rate limits, Origin checks.
 */
import { createAuthStore } from './authStore.mjs';
import { createCredentialProtectionStore } from './credentialProtectionStore.mjs';
import { createSetupTokenManager } from './setupToken.mjs';
import { createRateLimiter } from './rateLimit.mjs';
import { hashPassword, validatePasswordPolicy, verifyPassword } from './passwordHash.mjs';
import { originAllowed } from './csrf.mjs';
import { credentialProtectionTransportAllowed } from './transport.mjs';

const PUBLIC_ERROR = Object.freeze({
  'already-bound': 'Credential protection is already active.',
  unbound: 'Credential protection is not active.',
  'credential-protection-corrupt':
    'Credential protection is unavailable because its store is corrupted. Repair via infrastructure access.',
  'credential-protection-storage-unavailable':
    'Credential protection storage is unavailable (permissions or mount). Check PREFLIGHT_AUTH_DIR persistence.',
  'setup-token-missing': 'A valid infrastructure setup token is required.',
  'setup-token-invalid': 'The setup token is invalid.',
  'setup-token-expired': 'The setup token has expired.',
  'setup-disabled': 'Setup tokens are unavailable.',
  'password-mismatch': 'Password and confirmation do not match.',
  'password-too-short': 'Password does not meet length requirements.',
  'password-too-long': 'Password does not meet length requirements.',
  'password-invalid': 'Password does not meet length requirements.',
  'invalid-password': 'The password is incorrect.',
  'rate-limited': 'Too many attempts. Try again later.',
  'insecure-transport': 'Secure transport is required for this credential-protection request.',
  'origin-rejected': 'Request origin was rejected.',
  'installation-id-invalid': 'The installation id is invalid.',
  'historical-not-adopted':
    'This installation predates credential protection and has not been adopted by infrastructure.',
  'credential-protection-required':
    'Configure credential protection under Installation Security in the Install OpenShift Quick Action before generating installation media.'
});

export function publicCredentialProtectionError(code, fallback = 'Credential protection request failed.') {
  return PUBLIC_ERROR[code] || fallback;
}

export function createCredentialProtectionService(options = {}) {
  const nowFn = options.nowFn || (() => Date.now());
  const env = options.env || process.env;
  const scryptOptions = options.scrypt || undefined;
  const workRoot = options.workRoot || '/workspace';
  const authStore = options.authStore || createAuthStore({
    env,
    workRoot,
    root: options.authRoot
  });
  const store = options.store || createCredentialProtectionStore({
    env,
    workRoot,
    root: options.authRoot || authStore.root
  });

  async function assertCpIssuable() {
    const state = await store.getState();
    if (state.state === 'corrupt') {
      return { ok: false, code: 'credential-protection-corrupt' };
    }
    if (state.state === 'bound') {
      return { ok: false, code: 'already-bound' };
    }
    return { ok: true };
  }

  const setupTokens = options.setupTokens || createSetupTokenManager(authStore, {
    ttlMs: options.setupTokenTtlMs,
    nowFn,
    assertIssuable: assertCpIssuable
  });
  const rateLimit = options.rateLimit || createRateLimiter({
    nowFn,
    loginMax: options.verifyMax,
    setupMax: options.setupMax,
    verifyMax: options.verifyMax,
    windowMs: options.rateLimitWindowMs
  });

  let sensitiveOp = Promise.resolve();

  function withSensitiveOp(fn) {
    const run = sensitiveOp.then(fn, fn);
    sensitiveOp = run.then(() => {}, () => {});
    return run;
  }

  function attachTransport(req) {
    if (!req.preflightAuth) req.preflightAuth = {};
    const transport = credentialProtectionTransportAllowed(req, env);
    req.preflightAuth.cpTransport = transport;
    req.preflightAuth.isLoopback = Boolean(
      req.preflightAuth.isLoopback || transport.isLoopback || transport.mode === 'published-localhost'
    );
    if (!req.preflightAuth.clientKey) {
      req.preflightAuth.clientKey = req.socket?.remoteAddress || 'unknown';
    }
    return transport;
  }

  function guardTransportAndOrigin(req) {
    const transport = attachTransport(req);
    if (!transport.ok) return { ok: false, code: 'insecure-transport' };
    // Loopback + published-localhost: Origin optional (same as S3a loopback).
    // Direct HTTPS / trusted TLS proxy: require originAllowed (trusted origin or loopback flag).
    if (transport.mode === 'direct-https' || transport.mode === 'trusted-tls-proxy') {
      if (!originAllowed(req, env)) {
        return { ok: false, code: 'origin-rejected' };
      }
    }
    return { ok: true, transport };
  }

  async function status() {
    const state = await store.getState();
    if (state.state === 'corrupt') {
      return {
        ok: false,
        code: 'credential-protection-corrupt',
        state: 'corrupt',
        bound: false,
        boundAt: null,
        setupAvailable: false,
        passwordChangeAvailable: false
      };
    }
    if (state.state === 'storage-unavailable') {
      return {
        ok: false,
        code: 'credential-protection-storage-unavailable',
        state: 'storage-unavailable',
        bound: false,
        boundAt: null,
        setupAvailable: false,
        passwordChangeAvailable: false
      };
    }
    if (state.state === 'unbound') {
      return {
        ok: true,
        state: 'unbound',
        bound: false,
        boundAt: null,
        setupAvailable: true,
        passwordChangeAvailable: false
      };
    }
    return {
      ok: true,
      state: 'bound',
      bound: true,
      boundAt: state.record.boundAt,
      passwordChangedAt: state.record.passwordChangedAt || null,
      setupAvailable: false,
      passwordChangeAvailable: true
      // Never return passwordHash, tokens, or whether a guess matches.
    };
  }

  async function issueSetupToken() {
    return setupTokens.issue();
  }

  async function bind(req, { setupToken, password, confirmPassword }) {
    return withSensitiveOp(async () => {
      const gate = guardTransportAndOrigin(req);
      if (!gate.ok) return gate;

      const limited = rateLimit.checkSetup(req);
      if (!limited.ok) return limited;
      rateLimit.recordSetupAttempt(req);

      if (password !== confirmPassword) {
        return { ok: false, code: 'password-mismatch' };
      }

      const policy = validatePasswordPolicy(password);
      if (!policy.ok) return { ok: false, code: policy.code };

      const tokenCheck = await setupTokens.peekValid(setupToken);
      if (!tokenCheck.ok) return { ok: false, code: tokenCheck.code };

      let passwordHash;
      try {
        passwordHash = await hashPassword(password, scryptOptions);
      } catch (err) {
        return { ok: false, code: err.code || 'password-invalid' };
      }

      const boundAt = new Date(nowFn()).toISOString();
      try {
        await store.createBound({
          passwordHash,
          boundAt,
          boundMethod: 'setup-token'
        });
      } catch (err) {
        return { ok: false, code: err.code || 'already-bound' };
      }

      await authStore.clearSetupTokenRecord();
      return { ok: true, state: 'bound', boundAt };
    });
  }

  /**
   * Verify password against stored hash. Used by C3/C4 and change-password.
   * Does not create sessions. Never a public unauthenticated "check" endpoint
   * that returns match hints beyond success/failure of a gated operation.
   */
  async function verify(req, password) {
    const gate = guardTransportAndOrigin(req);
    if (!gate.ok) return gate;

    const limited = rateLimit.checkVerify(req);
    if (!limited.ok) return limited;

    const state = await store.getState();
    if (state.state === 'corrupt') return { ok: false, code: 'credential-protection-corrupt' };
    if (state.state !== 'bound') return { ok: false, code: 'unbound' };

    const match = await verifyPassword(password, state.record.passwordHash);
    if (!match) {
      rateLimit.recordVerifyFailure(req);
      return { ok: false, code: 'invalid-password' };
    }
    rateLimit.clearVerifyFailures(req);
    return {
      ok: true,
      // Caller may use the verified password for encryption; service does not retain it.
      verifiedPassword: password,
      boundAt: state.record.boundAt
    };
  }

  async function changePassword(req, { currentPassword, newPassword, confirmNewPassword }) {
    return withSensitiveOp(async () => {
      const verified = await verify(req, currentPassword);
      if (!verified.ok) return verified;

      if (newPassword !== confirmNewPassword) {
        return { ok: false, code: 'password-mismatch' };
      }
      const policy = validatePasswordPolicy(newPassword);
      if (!policy.ok) return { ok: false, code: policy.code };

      let passwordHash;
      try {
        passwordHash = await hashPassword(newPassword, scryptOptions);
      } catch (err) {
        return { ok: false, code: err.code || 'password-invalid' };
      }

      const passwordChangedAt = new Date(nowFn()).toISOString();
      try {
        await store.replacePasswordHash({ passwordHash, passwordChangedAt });
      } catch (err) {
        return { ok: false, code: err.code || 'unbound' };
      }
      return { ok: true, passwordChangedAt };
    });
  }

  /**
   * Server-side readiness for operations that create installer auth artifacts.
   */
  async function requireBoundForCredentialProducingInstall() {
    const state = await store.getState();
    if (state.state === 'corrupt') {
      return {
        ok: false,
        code: 'credential-protection-corrupt',
        message: publicCredentialProtectionError('credential-protection-corrupt')
      };
    }
    if (state.state === 'storage-unavailable') {
      return {
        ok: false,
        code: 'credential-protection-storage-unavailable',
        message: publicCredentialProtectionError('credential-protection-storage-unavailable')
      };
    }
    if (state.state !== 'bound') {
      return {
        ok: false,
        code: 'credential-protection-required',
        message: publicCredentialProtectionError('credential-protection-required')
      };
    }
    return { ok: true, boundAt: state.record.boundAt };
  }

  /**
   * Whether an installation may use protected credential APIs (C3/C4).
   * Post-bind installs (createdAt >= boundAt) are authorized.
   * Pre-bind (historical) installs require infrastructure adoption.
   */
  async function installationCredentialAuthorization({ installationId, createdAt }) {
    const state = await store.getState();
    if (state.state === 'corrupt') {
      return { ok: false, code: 'credential-protection-corrupt', authorized: false };
    }
    if (state.state === 'storage-unavailable') {
      return { ok: false, code: 'credential-protection-storage-unavailable', authorized: false };
    }
    if (state.state !== 'bound') {
      return { ok: false, code: 'unbound', authorized: false };
    }
    const boundMs = Date.parse(state.record.boundAt);
    const createdMs = Date.parse(createdAt || '');
    if (Number.isFinite(boundMs) && Number.isFinite(createdMs) && createdMs >= boundMs) {
      return { ok: true, authorized: true, reason: 'created-under-protection' };
    }
    const adoptions = await store.readAdoptions();
    const id = String(installationId || '').trim();
    if (id && adoptions.adoptions[id]) {
      return {
        ok: true,
        authorized: true,
        reason: 'infrastructure-adopted',
        adoptedAt: adoptions.adoptions[id].adoptedAt
      };
    }
    return {
      ok: false,
      code: 'historical-not-adopted',
      authorized: false,
      message: publicCredentialProtectionError('historical-not-adopted')
    };
  }

  async function adoptInstallation(installationId) {
    try {
      const adopted = await store.adoptInstallation(installationId, {
        adoptedAt: new Date(nowFn()).toISOString()
      });
      return { ok: true, installationId: String(installationId).trim(), ...adopted };
    } catch (err) {
      return { ok: false, code: err.code || 'installation-id-invalid' };
    }
  }

  /**
   * Infrastructure-only recovery. Clears hash + adoptions + setup token.
   * Does not delete installation auth files. Does not auto-bind.
   */
  async function resetInfrastructure() {
    await store.resetInfrastructure();
    return {
      ok: true,
      state: 'unbound',
      message:
        'Credential protection reset. Issue a new setup token and re-bind before credential operations. '
        + 'Historical authentication files were preserved and are not authorized until infrastructure adoption after re-bind.'
    };
  }

  return {
    store,
    authStore,
    setupTokens,
    rateLimit,
    env,
    status,
    issueSetupToken,
    bind,
    verify,
    changePassword,
    requireBoundForCredentialProducingInstall,
    installationCredentialAuthorization,
    adoptInstallation,
    resetInfrastructure,
    publicError: publicCredentialProtectionError
  };
}
