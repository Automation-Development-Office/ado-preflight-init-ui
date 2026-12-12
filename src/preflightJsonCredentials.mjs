/**
 * JSON export/import credential policy for Preflight Init.
 *
 * Two export modes for operator-entered configuration:
 * - With Secrets (full backup): plaintext credentials; UI must confirm first.
 * - Without Secrets (safe): [redacted] placeholders; never restores secrets alone.
 *
 * Encrypted Vault JSON remains a separate secure path.
 * Generated OpenShift installation auth artifacts (kubeconfig / kubeadmin) stay restricted.
 *
 * Import never logs secret values. Redacted/empty leaves never overwrite live secrets.
 */

import {
  cloneLivePayloadForVaultEncrypt,
  exportPreflightPayload,
  hasConfiguredSecret,
  holdLiveSecrets,
  listConfiguredSecretPaths,
  listRequiredSecretGaps,
  mergeProtectingSecrets,
  SECRET_PLACEHOLDERS,
  summarizeSecretImport
} from './preflightSecrets.mjs';

export { cloneLivePayloadForVaultEncrypt };

/** Explicit confirmation before writing plaintext operator credentials to a download. */
export const JSON_EXPORT_WITH_SECRETS_CONFIRM = [
  'Download JSON — With Secrets includes plaintext credentials',
  '(Git PAT, OpenShift tokens, passwords, and other secrets).',
  '',
  'Store the file securely. Do not commit it to Git or share it.',
  '',
  'Continue with the secrets backup?'
].join('\n');

/** Masthead / Actions menu order (With Secrets first). */
export const JSON_DOWNLOAD_MENU_ORDER = Object.freeze([
  {
    id: 'with-secrets',
    label: 'Download JSON — With Secrets',
    includeSecrets: true
  },
  {
    id: 'without-secrets',
    label: 'Download JSON — Without Secrets',
    includeSecrets: false
  }
]);

/**
 * Classify how a secret leaf appears in an exported/imported object.
 * @returns {'live'|'redacted'|'empty'|'omitted'}
 */
export function classifyCredentialLeaf(container, key) {
  if (!container || typeof container !== 'object' || Array.isArray(container)) {
    return 'omitted';
  }
  if (!Object.prototype.hasOwnProperty.call(container, key)) return 'omitted';
  const value = container[key];
  if (hasConfiguredSecret(value)) return 'live';
  if (typeof value === 'string' && SECRET_PLACEHOLDERS.has(value.trim())) return 'redacted';
  if (value == null || (typeof value === 'string' && !value.trim())) return 'empty';
  return 'empty';
}

/**
 * Build a downloadable JSON export of the current operator configuration.
 * Does not mutate the live form object. Does not fetch server-side secrets.
 */
export function buildJsonExportPayload(livePayload, { includeSecrets = false } = {}) {
  const snapshot = JSON.parse(JSON.stringify(livePayload || {}));
  return exportPreflightPayload(snapshot, { includeSecrets: includeSecrets === true });
}

/**
 * Apply credential merge rules used by JSON Upload/Import.
 *
 * @param {{
 *   defaults?: object,
 *   normalized?: object,
 *   liveBefore?: object,
 *   rawImported?: object
 * }} opts
 * @returns {{ data: object, summary: object, gitToken: 'live'|'redacted'|'empty'|'omitted'|'preserved' }}
 */
export function applyImportedCredentialPipeline({
  defaults = {},
  normalized = {},
  liveBefore = {},
  rawImported = null
} = {}) {
  const raw = rawImported != null ? rawImported : normalized;
  let data = mergeProtectingSecrets(defaults, normalized);
  data = holdLiveSecrets(data, liveBefore);

  const beforeClass = classifyCredentialLeaf(liveBefore?.git, 'token');
  const fileClass = classifyCredentialLeaf(
    (raw && raw.git) || normalized?.git,
    'token'
  );
  const afterClass = classifyCredentialLeaf(data?.git, 'token');

  let gitToken = afterClass;
  if (fileClass === 'live' && afterClass === 'live') gitToken = 'live';
  else if (
    (fileClass === 'redacted' || fileClass === 'empty' || fileClass === 'omitted')
    && beforeClass === 'live'
    && afterClass === 'live'
  ) {
    gitToken = 'preserved';
  }

  const summary = summarizeSecretImport({
    raw,
    normalized: data,
    liveBefore
  });

  const autoPush = data?.git?.auto_push === true;
  const patMissing = autoPush && !hasConfiguredSecret(data?.git?.token);
  if (summary.kind === 'redacted' && patMissing) {
    summary.message = `${summary.message} Git auto-push is on and no usable Git PAT is available — `
      + 'paste a PAT in Git Configuration, or import an Ansible Vault–encrypted JSON backup.';
    summary.gitPatNeedsReentry = true;
  } else if (summary.kind === 'full-secrets' && hasConfiguredSecret(data?.git?.token)) {
    summary.gitPatRestored = true;
  }

  return { data, summary, gitToken };
}

/**
 * Paths that must appear as live secrets in a With Secrets export when present live.
 */
export function assertWithSecretsExportRetains(livePayload, exported) {
  const livePaths = listConfiguredSecretPaths(livePayload || {});
  const exportedPaths = new Set(listConfiguredSecretPaths(exported || {}));
  const missing = livePaths.filter((path) => !exportedPaths.has(path));
  return { ok: missing.length === 0, missing, livePaths };
}

/**
 * Safe export must not contain any live configured secret leaves.
 */
export function assertWithoutSecretsExportIsRedacted(exported) {
  const live = listConfiguredSecretPaths(exported || {});
  const marked = exported?._scrubbed === true;
  return { ok: marked && live.length === 0, liveCount: live.length, marked };
}

/**
 * Review/Bootstrap gap helper for tests — same listRequiredSecretGaps contract.
 */
export function gitPatRequiredGaps(payload, preferredOperation = null) {
  return listRequiredSecretGaps(payload || {}, { preferredOperation })
    .filter((g) => String(g.path || '') === 'git.token');
}
