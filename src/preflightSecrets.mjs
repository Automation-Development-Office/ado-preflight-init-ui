/**
 * Centralized Preflight secret handling — import, export, diagnostics, Bootstrap.
 * Placeholder strings must never be treated as live credentials.
 */

import { scrubAapInstallModeForExport } from './aapInstallDiscovery.mjs';

export const SECRET_PLACEHOLDERS = new Set(['[redacted]', '***', '(set)']);

/** Keys that look secret-ish but are names/flags/containers, not credential values. */
export const SECRET_KEY_ALLOWLIST = new Set([
  'vault_credential_name',
  'htpasswd_idp_name',
  'htpasswd_idp',
  'htpasswd_action',
  'htpasswd_mapping_method',
  'htpasswd_remove_all',
  // OpenShift IdP secret *name* (not the password material)
  'htpasswd_secret',
  // Nested OIDC config object — walk children; do not replace the whole tree
  'oauth_rhbk',
  // Install AAP Hub S3 — Secret *name* + non-credential object-storage plan fields
  // (access keys live only inside the cluster Secret, never in these form fields).
  'hub_s3_secret',
  'hub_s3_bucket',
  'hub_s3_region',
  'hub_s3_endpoint',
  'hub_azure_secret',
  'object_storage_s3_secret',
  'object_storage_azure_secret'
]);

/** Object-valued fields that scrub/import must restore to {} when a placeholder string appears. */
export const SECRET_OBJECT_KEYS = new Set(['oauth_rhbk']);

const SECRET_KEY_RE = /password|token|secret|credential|private_key|ssh_key|pull_secret|kubeconfig|oauth|activation_key|vault|api_key|access_key|manifest_content|^content$|_base64$/i;

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function isSecretKey(key) {
  const k = String(key || '');
  if (!k) return false;
  if (SECRET_KEY_ALLOWLIST.has(k)) return false;
  // Resource / display names are not credentials.
  if (/_name$/i.test(k)) return false;
  return SECRET_KEY_RE.test(k);
}

export function isPlaceholderSecret(value) {
  if (value == null) return true;
  if (typeof value === 'string') {
    const t = value.trim();
    return !t || SECRET_PLACEHOLDERS.has(t);
  }
  return false;
}

/** True when a string secret is present and is not a scrubbed placeholder. */
export function hasConfiguredSecret(value) {
  return typeof value === 'string' && Boolean(value.trim()) && !SECRET_PLACEHOLDERS.has(value.trim());
}

export function secretPresenceLabel(value) {
  if (value == null || (typeof value === 'string' && !value.trim())) return 'no';
  if (typeof value === 'string' && SECRET_PLACEHOLDERS.has(value.trim())) {
    return 'placeholder (re-paste a real value — redacted export is not usable)';
  }
  if (typeof value === 'string') return 'yes';
  return 'no';
}

/**
 * Default shareable export: replace secret leaf values with [redacted].
 * Never replace entire objects (e.g. oauth_rhbk) with a placeholder string.
 */
export function scrubPreflightPayload(payload) {
  const walk = (value) => {
    if (Array.isArray(value)) return value.map(walk);
    if (isPlainObject(value)) {
      const out = {};
      for (const [key, child] of Object.entries(value)) {
        if (isSecretKey(key)) {
          if (child && typeof child === 'object') {
            out[key] = walk(child);
          } else {
            out[key] = child ? '[redacted]' : child;
          }
        } else {
          out[key] = walk(child);
        }
      }
      return out;
    }
    return value;
  };
  const scrubbed = walk(JSON.parse(JSON.stringify(payload || {})));
  scrubbed._scrubbed = true;
  scrubbed._scrubbed_note = 'Secrets/tokens/base64 blobs replaced with [redacted]. Safe to attach in chat or tickets.';
  return scrubbed;
}

/**
 * Browser draft persistence: clear credential leaf values (empty string).
 * Does not use [redacted] placeholders — refresh must show empty secret fields.
 * Explicit JSON import/export is unchanged.
 */
export function stripSecretsForBrowserPersistence(payload) {
  const walk = (value) => {
    if (Array.isArray(value)) return value.map(walk);
    if (isPlainObject(value)) {
      const out = {};
      for (const [key, child] of Object.entries(value)) {
        if (isSecretKey(key)) {
          if (child && typeof child === 'object' && !Array.isArray(child)) {
            out[key] = walk(child);
          } else if (Array.isArray(child)) {
            out[key] = child.map((item) => (
              isPlainObject(item) ? walk(item) : (typeof item === 'string' ? '' : item)
            ));
          } else {
            out[key] = '';
          }
        } else {
          out[key] = walk(child);
        }
      }
      return out;
    }
    return value;
  };
  try {
    return walk(JSON.parse(JSON.stringify(payload || {})));
  } catch {
    return {};
  }
}

export function scrubbedPayloadHasLiveSecrets(scrubbed) {
  const blob = JSON.stringify(scrubbed || {});
  return /glpat-|github_pat_|ghp_|gho_|Bearer eyJ|-----BEGIN /i.test(blob);
}

/**
 * After import / before Bootstrap: clear placeholder strings; restore known
 * object fields. Does not invent credentials.
 */
export function stripSecretPlaceholders(payload) {
  const clear = (value, key = '') => {
    if (Array.isArray(value)) return value.map((item) => clear(item, key));
    if (isPlainObject(value)) {
      const out = {};
      Object.entries(value).forEach(([k, child]) => {
        out[k] = clear(child, k);
      });
      return out;
    }
    if (typeof value === 'string' && SECRET_PLACEHOLDERS.has(value.trim())) {
      if (SECRET_OBJECT_KEYS.has(key)) return {};
      // Clear secrets and any field still carrying a scrub leftover.
      return '';
    }
    return value;
  };
  return clear(JSON.parse(JSON.stringify(payload || {})));
}

/**
 * Import replace: keep live secrets when the file has placeholders/empty;
 * never leave [redacted] in the form as if configured.
 */
export function holdLiveSecrets(imported, live) {
  if (Array.isArray(imported)) {
    return imported.map((item, index) => (
      isPlainObject(item) || Array.isArray(item)
        ? holdLiveSecrets(item, Array.isArray(live) ? live[index] : undefined)
        : item
    ));
  }
  if (!isPlainObject(imported)) return imported;
  const liveObj = isPlainObject(live) ? live : {};
  const out = { ...imported };
  Object.keys(out).forEach((key) => {
    const value = out[key];
    const placeholder = typeof value === 'string' && SECRET_PLACEHOLDERS.has(value.trim());
    const secretish = isSecretKey(key) || SECRET_OBJECT_KEYS.has(key)
      || (placeholder && /vault_credential_name|htpasswd_/i.test(key));

    if (secretish && (isPlaceholderSecret(value) || placeholder)) {
      const liveVal = liveObj[key];
      if (SECRET_OBJECT_KEYS.has(key)) {
        if (isPlainObject(liveVal) && Object.keys(liveVal).length) {
          out[key] = liveVal;
        } else if (placeholder || typeof value === 'string') {
          out[key] = {};
        } else {
          out[key] = holdLiveSecrets(value, liveVal);
        }
        return;
      }
      if (hasConfiguredSecret(liveVal)) {
        out[key] = liveVal;
      } else if (typeof value === 'string' && value.trim()) {
        out[key] = '';
      }
      return;
    }
    if (isPlainObject(value) || Array.isArray(value)) {
      out[key] = holdLiveSecrets(value, liveObj[key]);
    }
  });
  return out;
}

export function mergeProtectingSecrets(existing, incoming) {
  if (Array.isArray(incoming)) return [...incoming];
  if (!isPlainObject(incoming)) return incoming;
  const base = isPlainObject(existing) ? existing : {};
  const out = { ...base };
  Object.entries(incoming).forEach(([key, value]) => {
    if (
      (isSecretKey(key) || SECRET_OBJECT_KEYS.has(key))
      && isPlaceholderSecret(value)
      && hasConfiguredSecret(base[key])
    ) {
      out[key] = base[key];
      return;
    }
    if (
      SECRET_OBJECT_KEYS.has(key)
      && typeof value === 'string'
      && SECRET_PLACEHOLDERS.has(value.trim())
      && isPlainObject(base[key])
    ) {
      out[key] = base[key];
      return;
    }
    if (isPlainObject(value) || Array.isArray(value)) {
      out[key] = mergeProtectingSecrets(base[key], value);
      return;
    }
    if (
      (isSecretKey(key) || /vault_credential_name|htpasswd_/i.test(key))
      && typeof value === 'string'
      && SECRET_PLACEHOLDERS.has(value.trim())
      && !hasConfiguredSecret(base[key])
    ) {
      out[key] = '';
      return;
    }
    out[key] = value;
  });
  return out;
}

/**
 * List secret paths that are placeholders or empty when a value is expected in the tree.
 * Used for Step 5 / diagnostics — does not invent which secrets are "required" by product.
 */
export function listPlaceholderSecretPaths(payload, { includeEmpty = false } = {}) {
  const found = [];
  const walk = (value, path) => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => walk(item, `${path}[${index}]`));
      return;
    }
    if (!isPlainObject(value)) return;
    Object.entries(value).forEach(([key, child]) => {
      const next = path ? `${path}.${key}` : key;
      if (isSecretKey(key) || SECRET_OBJECT_KEYS.has(key)) {
        if (typeof child === 'string' && SECRET_PLACEHOLDERS.has(child.trim())) {
          found.push({ path: next, key, kind: 'placeholder' });
          return;
        }
        if (SECRET_OBJECT_KEYS.has(key) && typeof child === 'string' && SECRET_PLACEHOLDERS.has(child.trim())) {
          found.push({ path: next, key, kind: 'placeholder-object' });
          return;
        }
        if (includeEmpty && isSecretKey(key) && (child == null || child === '')) {
          found.push({ path: next, key, kind: 'empty' });
          return;
        }
      }
      if (child && typeof child === 'object') walk(child, next);
    });
  };
  walk(payload || {}, '');
  return found;
}

/**
 * Infer focused Quick Action from payload flags when UI state is unavailable.
 */
export function inferPreferredOperation(payload = {}) {
  const pre = payload?.pre_installs || {};
  if (pre.install_aap === true) return 'install-aap';
  if (pre.openshift_agent_enabled === true || pre.openshift_agent_flag === true) {
    return 'install-openshift';
  }
  return null;
}

/**
 * Whether Git PAT is required for this payload / operation.
 *
 * Rule: authenticated HTTPS Git publishing needs a usable PAT only when
 * ``git.auto_push === true``. An HTTPS forge URL alone does not require a PAT.
 * A ``[redacted]`` placeholder is never a valid credential, but it does not
 * block operations that do not need the PAT (auto_push off).
 *
 * @returns {{ required: boolean, reason: string }}
 */
export function gitPersonalAccessTokenRequirement(payload = {}, preferredOperation = null) {
  const aap = payload?.aap || {};
  const git = payload?.git || {};
  const url = String(aap.git_url || git.url || '').trim();
  const autoPush = git.auto_push === true;

  // Publishing disabled — PAT not required for any Quick Action / full wizard.
  if (!autoPush) {
    return { required: false, reason: url ? 'auto-push-off' : 'no-url' };
  }

  // auto_push on: SSH remotes authenticate without a PAT.
  if (/^git@/i.test(url) || /^ssh:\/\//i.test(url)) {
    return { required: false, reason: 'ssh-remote' };
  }

  // Explicit auto-push with HTTPS (or empty URL still intending publish) needs PAT.
  void preferredOperation;
  return { required: true, reason: 'auto-push' };
}

/** Review label for Git publishing (auto_push), never secret values. */
export function gitPublishingReviewStatus(payload = {}) {
  const on = payload?.git?.auto_push === true;
  return {
    id: 'git.auto_push',
    label: 'Git publishing',
    status: on ? 'enabled' : 'disabled',
    required: false,
    reason: on ? 'auto-push' : 'auto-push-off'
  };
}

/**
 * Credential presence for Review (statuses only — never secret values).
 * status: available | missing | not_required
 */
export function credentialReviewStatuses(payload = {}, { preferredOperation = null } = {}) {
  const op = preferredOperation || inferPreferredOperation(payload);
  const aap = payload?.aap || {};
  const git = payload?.git || {};
  const ocp = payload?.openshift || {};
  const gitReq = gitPersonalAccessTokenRequirement(payload, op);

  const statusFor = (value, required) => {
    if (!required) return 'not_required';
    return hasConfiguredSecret(value) ? 'available' : 'missing';
  };

  const installAap = op === 'install-aap';
  const installOcp = op === 'install-openshift';
  const configureOcp = op === 'configure-openshift';
  const day2Aap = op === 'configure-aap'
    || (aap.enabled !== false && !installAap && !installOcp && !configureOcp);

  const ocpTokenRequired = installAap || configureOcp
    || (
      !installOcp
      && Array.isArray(payload?.components)
      && (payload.components.includes('openshift') || payload.components.includes('all'))
    );

  // Install AAP requires admin password. Configure AAP may use admin when OAuth
  // is absent. Normal wizard Using AAP requires OAuth only — saved admin
  // credentials never satisfy that path.
  const configureAap = op === 'configure-aap';
  const normalAap = day2Aap && !configureAap;
  const adminRequired = installAap
    || (configureAap && !hasConfiguredSecret(aap.oauth_token));
  const oauthRequired = normalAap || (configureAap && !hasConfiguredSecret(aap.admin_password));

  const publishing = gitPublishingReviewStatus(payload);

  return [
    {
      id: 'git.token',
      label: 'Git PAT',
      status: statusFor(git.token, gitReq.required),
      required: gitReq.required,
      reason: gitReq.reason
    },
    publishing,
    {
      id: 'openshift.token',
      label: 'OpenShift API Token',
      status: statusFor(ocp.token, ocpTokenRequired),
      required: ocpTokenRequired
    },
    {
      id: 'aap.oauth_token',
      label: 'AAP OAuth Token',
      status: statusFor(aap.oauth_token, oauthRequired),
      required: oauthRequired
    },
    {
      id: 'aap.admin_password',
      label: 'Admin Password',
      status: statusFor(aap.admin_password, adminRequired),
      required: adminRequired
    },
    {
      id: 'aap.vault_password',
      label: 'Vault Password',
      status: statusFor(aap.vault_password, true),
      required: true
    }
  ];
}

/**
 * Required secrets for Bootstrap / Contoller path (Review + execution preflight).
 * Placeholders count as missing only for secrets this operation actually needs.
 * Unused ``[redacted]`` Git PAT must not block Install AAP when auto_push is off.
 * Pass preferredOperation so Install AAP does not require Git PAT unless auto_push.
 *
 * @param {object} payload
 * @param {{ preferredOperation?: string|null }} [options]
 */
export function listRequiredSecretGaps(payload, options = {}) {
  const gaps = [];
  const aap = payload?.aap || {};
  const git = payload?.git || {};
  const ocp = payload?.openshift || {};
  const preferredOperation = options.preferredOperation !== undefined
    ? options.preferredOperation
    : inferPreferredOperation(payload);

  const need = (cond, path, label) => {
    if (!cond) return;
    gaps.push({ path, label });
  };

  const missingLabel = (path, value, baseLabel) => {
    if (typeof value === 'string' && SECRET_PLACEHOLDERS.has(value.trim())) {
      return `${baseLabel} (redacted placeholder — paste a real value)`;
    }
    return baseLabel;
  };

  need(
    !hasConfiguredSecret(aap.vault_password),
    'aap.vault_password',
    missingLabel('aap.vault_password', aap.vault_password, 'Vault password')
  );
  // Install / Configure OpenShift shortcuts are not Contoller auth paths.
  // Normal wizard Using AAP: OAuth required (admin credentials never satisfy).
  // Configure AAP: OAuth or admin password for compatible Contoller operations.
  if (
    aap.enabled !== false
    && preferredOperation !== 'install-aap'
    && preferredOperation !== 'install-openshift'
    && preferredOperation !== 'configure-openshift'
  ) {
    if (preferredOperation === 'configure-aap') {
      need(
        !hasConfiguredSecret(aap.admin_password) && !hasConfiguredSecret(aap.oauth_token),
        'aap.oauth_token',
        'AAP admin password or OAuth token'
      );
    } else {
      need(
        !hasConfiguredSecret(aap.oauth_token),
        'aap.oauth_token',
        missingLabel('aap.oauth_token', aap.oauth_token, 'AAP OAuth token')
      );
    }
  }
  if (preferredOperation === 'install-aap') {
    need(
      !hasConfiguredSecret(aap.admin_password),
      'aap.admin_password',
      missingLabel('aap.admin_password', aap.admin_password, 'AAP admin password')
    );
  }

  const gitReq = gitPersonalAccessTokenRequirement(payload, preferredOperation);
  if (gitReq.required && !hasConfiguredSecret(git.token)) {
    gaps.push({
      path: 'git.token',
      label: missingLabel('git.token', git.token, 'Git personal access token')
    });
  }

  // Agent-based Install OpenShift does not need an existing cluster API token.
  // Configure AAP (including license-only) targets an existing Controller — leftover
  // OpenShift components in saved config must not require an OpenShift API token.
  const ocpNeeded = preferredOperation === 'install-aap'
    || preferredOperation === 'configure-openshift'
    || (
      preferredOperation !== 'install-openshift'
      && preferredOperation !== 'configure-aap'
      && Array.isArray(payload?.components)
      && (payload.components.includes('openshift') || payload.components.includes('all'))
    );
  if (ocpNeeded) {
    need(
      !hasConfiguredSecret(ocp.token),
      'openshift.token',
      missingLabel('openshift.token', ocp.token, 'OpenShift API token')
    );
  }

  return gaps;
}

export function preparePayloadForExecution(payload) {
  return stripSecretPlaceholders(payload);
}

/**
 * Paths whose leaf values are real configured secrets (not placeholders/empty).
 * Used for import summaries and tests — never returns the secret values.
 */
export function listConfiguredSecretPaths(payload) {
  const found = [];
  const walk = (value, path) => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => walk(item, `${path}[${index}]`));
      return;
    }
    if (!isPlainObject(value)) return;
    Object.entries(value).forEach(([key, child]) => {
      const next = path ? `${path}.${key}` : key;
      if (isSecretKey(key) && hasConfiguredSecret(child)) {
        found.push(next);
        return;
      }
      if (child && typeof child === 'object') walk(child, next);
    });
  };
  walk(payload || {}, '');
  return found;
}

/**
 * Deep-clone live form state for Vault encrypt (server-bound ciphertext path only).
 * Never write this object to a downloadable plaintext file or browser download.
 */
export function cloneLivePayloadForVaultEncrypt(payload) {
  const out = JSON.parse(JSON.stringify(payload || {}));
  if (out?.component_config?.aap) {
    out.component_config.aap = scrubAapInstallModeForExport(out.component_config.aap, {
      includeSecrets: true
    });
  }
  delete out._scrubbed;
  delete out._scrubbed_note;
  return out;
}

/**
 * Browser / file JSON export of the operator's Preflight configuration.
 *
 * - ``includeSecrets: false`` (default): redacts credentials for safe sharing.
 * - ``includeSecrets: true``: keeps secrets the operator entered/imported in the form.
 *   Callers must confirm before writing that output to disk.
 *
 * This is not an OpenShift installation auth-artifact download (kubeconfig / kubeadmin).
 * Use {@link cloneLivePayloadForVaultEncrypt} for the Vault encrypt wire path.
 */
export function exportPreflightPayload(payload, { includeSecrets = false } = {}) {
  const scrubInstallAuth = (obj) => {
    // Clean Reinstall confirmation must never authorize deletion via JSON import.
    if (obj?.component_config?.aap) {
      obj.component_config.aap = scrubAapInstallModeForExport(obj.component_config.aap, {
        includeSecrets: includeSecrets === true
      });
    }
    return obj;
  };
  if (includeSecrets) {
    const out = scrubInstallAuth(JSON.parse(JSON.stringify(payload || {})));
    delete out._scrubbed;
    delete out._scrubbed_note;
    return out;
  }
  return scrubInstallAuth(scrubPreflightPayload(payload));
}

/**
 * Human-readable import outcome for secrets (no secret values).
 * Distinguishes full-secret files from scrubbed/redacted imports.
 */
export function summarizeSecretImport({ raw, normalized, liveBefore } = {}) {
  const markedScrubbed = raw?._scrubbed === true;
  const inFileLive = listConfiguredSecretPaths(raw || {});
  const afterLive = listConfiguredSecretPaths(normalized || {});
  const beforeLive = listConfiguredSecretPaths(liveBefore || {});

  // Full-secret file: live credential leaves present and not marked scrubbed.
  if (!markedScrubbed && inFileLive.length > 0) {
    return {
      kind: 'full-secrets',
      restoredCount: afterLive.length,
      inFileCount: inFileLive.length,
      message: `Restored ${afterLive.length} credential(s) from the file.`
    };
  }

  const preserved = afterLive.filter((path) => beforeLive.includes(path)).length;
  const missing = Math.max(0, listRequiredSecretGaps(normalized || {}).length);
  return {
    kind: 'redacted',
    preservedCount: preserved,
    missingCount: missing,
    afterCount: afterLive.length,
    message: preserved > 0
      ? `Redacted import — kept ${preserved} existing credential(s); re-enter any that are still missing.`
      : 'Redacted import — credentials were not in the file; re-enter passwords and tokens.'
  };
}
