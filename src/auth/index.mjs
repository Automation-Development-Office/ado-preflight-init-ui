/**
 * Preflight authentication foundation (S3a) + credential protection (C2).
 */
export {
  ADMIN_USERNAME,
  SESSION_IDLE_MS,
  SESSION_ABSOLUTE_MS,
  SETUP_TOKEN_TTL_MS,
  SCRYPT,
  SCRYPT_MAX_CONCURRENT,
  CREDENTIAL_PROTECTION_VERSION,
  PASSWORD_MIN_LENGTH,
  PASSWORD_MAX_LENGTH,
  isIdleTouchExemptPath
} from './constants.mjs';

export {
  hashPassword,
  verifyPassword,
  validatePasswordPolicy,
  scryptConcurrencyStats
} from './passwordHash.mjs';
export { createAuthStore, resolveAuthRoot } from './authStore.mjs';
export { createSetupTokenManager, hashSetupToken, generateSetupTokenPlaintext } from './setupToken.mjs';
export { createSessionStore } from './sessionStore.mjs';
export { createRateLimiter } from './rateLimit.mjs';
export { createAuthService, publicAuthError } from './service.mjs';
export { createAuthRouter } from './routes.mjs';
export {
  createAttachAuth,
  createRequireAuth,
  createRequireCsrf,
  createDefaultDenyMiddleware,
  S3B_PUBLIC_ALLOWLIST
} from './middleware.mjs';
export {
  authTransportAllowed,
  credentialProtectionTransportAllowed,
  isLoopbackAddress,
  ipInCidr,
  peerInTrustedProxyCidrs
} from './transport.mjs';
export { resolveTrustedOrigin, originAllowed } from './csrf.mjs';
export { createCredentialProtectionStore } from './credentialProtectionStore.mjs';
export {
  createCredentialProtectionService,
  publicCredentialProtectionError
} from './credentialProtectionService.mjs';
export { createCredentialProtectionRouter } from './credentialProtectionRoutes.mjs';
