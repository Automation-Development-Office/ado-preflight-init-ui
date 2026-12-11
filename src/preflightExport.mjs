/**
 * Preflight JSON export helpers — re-exports the centralized secret scrub API.
 * Prefer importing from ./preflightSecrets.mjs for new code.
 */
export {
  scrubPreflightPayload,
  scrubbedPayloadHasLiveSecrets,
  SECRET_PLACEHOLDERS,
  isPlaceholderSecret,
  hasConfiguredSecret,
  secretPresenceLabel,
  holdLiveSecrets,
  mergeProtectingSecrets,
  stripSecretPlaceholders,
  stripSecretsForBrowserPersistence,
  listPlaceholderSecretPaths,
  listConfiguredSecretPaths,
  listRequiredSecretGaps,
  inferPreferredOperation,
  gitPersonalAccessTokenRequirement,
  credentialReviewStatuses,
  preparePayloadForExecution,
  exportPreflightPayload,
  cloneLivePayloadForVaultEncrypt,
  summarizeSecretImport
} from './preflightSecrets.mjs';
