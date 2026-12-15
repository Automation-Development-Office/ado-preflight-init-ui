/**
 * Shared AAP OAuth ↔ Galaxy token resolution contract.
 *
 * One authoritative resolver for form validation, required-field indicators,
 * Quick Action selection, run planning, dependency gaps, execution admission,
 * generated Vault values, and collection execution.
 *
 * Rules:
 * - General OAuth is authoritative for same-instance private Automation Hub.
 * - Explicit `aap.galaxy_hub_token` is an override and is never overwritten.
 * - Clearing the override restores inheritance.
 * - Community Galaxy may be anonymous; Red Hat Automation Hub / external Hub
 *   never inherit General credentials.
 * - Container registry authentication stays independent (admin/registry password;
 *   never OAuth).
 * - The server must not trust a client-supplied compatibility flag alone; it
 *   re-evaluates same-instance eligibility from hostname + token fields.
 */

/** Strip scheme/trailing slash and lowercase for host comparisons. */
export function hostKey(hostname = '') {
  return String(hostname || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '')
    .toLowerCase();
}

/**
 * Hub / Galaxy target classification from hostname alone.
 * Kept here (not imported from aapTokenAcquisition) to avoid circular deps.
 */
export function classifyGalaxyTargetHost(hostname = '') {
  const host = hostKey(hostname);
  if (!host) return 'unknown';
  if (host.includes('console.redhat.com') || host.includes('cloud.redhat.com')) {
    return 'redhat-console';
  }
  if (host === 'galaxy.ansible.com' || host.endsWith('.galaxy.ansible.com')) {
    return 'community-galaxy';
  }
  return 'private-hub';
}

/** Effective Hub hostname for Galaxy credentials (hub override, else Controller host). */
export function effectiveGalaxyHubHostname(aap = {}) {
  const hub = hostKey(aap?.hub_hostname || '');
  if (hub) return hub;
  return hostKey(aap?.hostname || '');
}

/**
 * Same-instance private Hub: Hub host empty or identical to Controller host.
 * Different hub_hostname (manual external Hub) is never same-instance.
 */
export function isSameInstancePrivateHub(aap = {}) {
  const controller = hostKey(aap?.hostname || '');
  if (!controller) return false;
  const kind = classifyGalaxyTargetHost(aap?.hub_hostname || aap?.hostname || '');
  if (kind === 'community-galaxy' || kind === 'redhat-console') return false;
  const hub = hostKey(aap?.hub_hostname || '');
  if (!hub) return true;
  return hub === controller;
}

/** Whether General OAuth may be considered for Galaxy (eligibility only — no token required). */
export function isGalaxyInheritEligible(aap = {}) {
  return isSameInstancePrivateHub(aap);
}

/**
 * Resolve the effective Galaxy / Hub API token for validation and execution.
 *
 * @returns {{
 *   token: string,
 *   source: 'override'|'inherited'|'anonymous'|'none',
 *   inheritEligible: boolean,
 *   overrideActive: boolean,
 *   message: string
 * }}
 */
export function resolveEffectiveGalaxyToken(aap = {}) {
  const override = String(aap?.galaxy_hub_token || '').trim();
  const oauth = String(aap?.oauth_token || '').trim();
  const kind = classifyGalaxyTargetHost(aap?.hub_hostname || aap?.hostname || '');
  const inheritEligible = isGalaxyInheritEligible(aap);

  if (kind === 'community-galaxy' && !override) {
    return {
      token: '',
      source: 'anonymous',
      inheritEligible: false,
      overrideActive: false,
      message: 'Community Galaxy supports anonymous collection pulls. No Hub API token is required.'
    };
  }

  if (override) {
    return {
      token: override,
      source: 'override',
      inheritEligible,
      overrideActive: true,
      message: inheritEligible
        ? 'Using an explicit Galaxy API token override. Clear the field to inherit from General.'
        : ''
    };
  }

  if (inheritEligible && oauth) {
    return {
      token: oauth,
      source: 'inherited',
      inheritEligible: true,
      overrideActive: false,
      message: 'Inherited from General AAP settings.'
    };
  }

  if (inheritEligible) {
    return {
      token: '',
      source: 'none',
      inheritEligible: true,
      overrideActive: false,
      message: 'Set the General Contoller OAuth token to inherit it here, or enter a Galaxy API token override.'
    };
  }

  return {
    token: '',
    source: 'none',
    inheritEligible: false,
    overrideActive: false,
    message: 'Enter a Galaxy API token for this Hub (external Hub and Red Hat Automation Hub do not inherit General credentials).'
  };
}

function defaultHasConfiguredSecret(value) {
  const text = String(value || '').trim();
  return Boolean(text) && text !== '[redacted]';
}

/**
 * Whether Galaxy setup has a usable token (override, inherited OAuth, per-cred, or anonymous).
 */
export function galaxyTokenSatisfied(aap = {}, helpers = {}) {
  if (!aap || aap.galaxy_setup_enabled !== true) return true;
  const hasConfiguredSecret = typeof helpers.hasConfiguredSecret === 'function'
    ? helpers.hasConfiguredSecret
    : defaultHasConfiguredSecret;

  const resolved = resolveEffectiveGalaxyToken(aap);
  if (resolved.source === 'anonymous') return true;
  if (resolved.token && hasConfiguredSecret(resolved.token)) return true;

  const enabled = (Array.isArray(aap.galaxy_credentials) ? aap.galaxy_credentials : [])
    .filter((credential) => credential && credential.enabled !== false);
  if (enabled.length === 0) return false;
  return enabled.every((credential) => hasConfiguredSecret(credential.token));
}

/**
 * Non-secret fingerprint for invalidating UI Galaxy compatibility checks when
 * hostname, token, repository target, or TLS settings change.
 */
export function galaxyCompatibilityFingerprint(aap = {}) {
  const oauth = String(aap?.oauth_token || '').trim();
  const override = String(aap?.galaxy_hub_token || '').trim();
  const tokenPart = oauth
    ? `oauth:${oauth.length}:${oauth.slice(0, 2)}:${oauth.slice(-2)}`
    : 'oauth:0';
  const overridePart = override
    ? `ov:${override.length}:${override.slice(0, 2)}:${override.slice(-2)}`
    : 'ov:0';
  const repos = (Array.isArray(aap?.galaxy_credentials) ? aap.galaxy_credentials : [])
    .filter((credential) => credential && credential.enabled !== false)
    .map((credential) => `${credential.id || ''}|${hostKey(credential.url || '')}`)
    .sort()
    .join(',');
  return [
    hostKey(aap?.hostname),
    hostKey(aap?.hub_hostname || aap?.hostname),
    aap?.skip_tls_verify === true ? 'tls:skip' : 'tls:verify',
    aap?.ignore_galaxy_cert === true ? 'galaxy-tls:skip' : 'galaxy-tls:verify',
    tokenPart,
    overridePart,
    `repos:${repos}`
  ].join('::');
}

/**
 * Registry password for Hub EE pulls — never OAuth / Galaxy Hub token.
 */
export function resolveRegistryPassword(aap = {}) {
  const registry = aap?.container_registry_credential && typeof aap.container_registry_credential === 'object'
    ? aap.container_registry_credential
    : {};
  const explicit = String(registry.password || '').trim();
  if (explicit) return explicit;
  return String(aap?.admin_password || '').trim();
}

/**
 * Contoller / Hub operations that actually consume a Container Registry
 * credential (pull EE images). Presence of saved registry fields alone is not
 * enough — the effective plan must include one of these.
 * Keep in sync with ACTION_IDS.hubPushEe in runPlan.mjs.
 */
export const REGISTRY_CREDENTIAL_CONSUMING_OPERATION_IDS = Object.freeze([
  'aap.hub_push_ee'
]);

/**
 * Whether saved registry material is populated (host + name + secret).
 * Used for strip/diagnostics only — never alone for admission "required".
 */
export function registryCredentialInUse(aap = {}) {
  if (aap?.hub_push_ee === true) return true;
  const registry = aap?.container_registry_credential;
  if (!registry || typeof registry !== 'object') return false;
  if (registry.enabled === false) return false;
  const host = String(registry.host || '').trim();
  const name = String(registry.name || '').trim();
  const username = String(registry.username || '').trim();
  const password = String(registry.password || '').trim();
  return Boolean(host && name && (username || password));
}

/**
 * True when this run's effective executable operations consume registry auth.
 *
 * Prefer `includedOperationIds` from resolveRunPlan. Do not treat populated
 * registry host/name/password or inactive Hub flags as consumption.
 * Without a plan list, only an effective hub_push_ee flag counts (still not
 * field presence) — callers with a plan must pass includedOperationIds.
 */
export function registryAuthenticationRequiredForExecution(aap = {}, options = {}) {
  const included = options.includedOperationIds;
  if (Array.isArray(included)) {
    return included.some((id) => (
      REGISTRY_CREDENTIAL_CONSUMING_OPERATION_IDS.includes(String(id || ''))
    ));
  }
  return aap?.hub_push_ee === true;
}

/**
 * Non-secret fingerprint binding an operator acknowledgment to the current
 * registry + token context. Changing host, name, username, password, OAuth,
 * Galaxy token, or hub_push_ee invalidates a prior acknowledgment.
 * Never returns secret values.
 */
export function registryCredentialAckFingerprint(aap = {}) {
  const registry = aap?.container_registry_credential && typeof aap.container_registry_credential === 'object'
    ? aap.container_registry_credential
    : {};
  const password = String(registry.password || '').trim();
  const oauth = String(aap?.oauth_token || '').trim();
  const galaxy = String(aap?.galaxy_hub_token || '').trim();
  const secretPart = (label, value) => (
    value
      ? `${label}:${value.length}:${value.slice(0, 2)}:${value.slice(-2)}`
      : `${label}:0`
  );
  return [
    aap?.hub_push_ee === true ? 'ee:1' : 'ee:0',
    `host:${hostKey(registry.host || '')}`,
    `name:${String(registry.name || '').trim()}`,
    `user:${String(registry.username || '').trim()}`,
    secretPart('pw', password),
    secretPart('oauth', oauth),
    secretPart('galaxy', galaxy)
  ].join('::');
}

/**
 * Detect legacy Preflight exports that copied OAuth/Galaxy tokens into the
 * registry password. Never returns or logs the matching secret value.
 *
 * @returns {{
 *   suspicious: boolean,
 *   reason: 'matches-oauth'|'matches-galaxy'|'',
 *   message: string
 * }}
 */
export function detectSuspiciousRegistryPassword(aap = {}) {
  const registry = aap?.container_registry_credential;
  if (!registry || typeof registry !== 'object') {
    return { suspicious: false, reason: '', message: '' };
  }
  const password = String(registry.password || '').trim();
  if (!password || password === '[redacted]') {
    return { suspicious: false, reason: '', message: '' };
  }
  const oauth = String(aap?.oauth_token || '').trim();
  const galaxy = String(aap?.galaxy_hub_token || '').trim();
  if (oauth && password === oauth) {
    return {
      suspicious: true,
      reason: 'matches-oauth',
      message:
        'Contoller API authentication (General OAuth) is valid and separate from container registry login. '
        + 'The saved registry password matches your General OAuth token — a leftover from older Preflight versions that incorrectly copied tokens into registry credentials. '
        + 'Replace the registry password with the Hub registry password (often the AAP admin password), or confirm only if this match is intentional. '
        + 'Do not use Contoller OAuth as a registry password. Unused registry credentials do not block other workflows.'
    };
  }
  if (galaxy && password === galaxy) {
    return {
      suspicious: true,
      reason: 'matches-galaxy',
      message:
        'Contoller / Galaxy API tokens are not container registry passwords. '
        + 'The saved registry password matches the Galaxy API token — a leftover from older Preflight versions. '
        + 'Replace it with the Hub registry password (often the AAP admin password), or confirm only if intentional. '
        + 'Unused registry credentials do not block other workflows.'
    };
  }
  return { suspicious: false, reason: '', message: '' };
}

/** Operator-facing gap label when registry admission blocks (ambiguous ≠ missing). */
export const REGISTRY_CREDENTIAL_AMBIGUOUS_LABEL = 'Container registry password (confirm or replace)';

/**
 * Gap descriptor for UI / wizardRequirements / run-plan issues.
 * @returns {null|{ label: string, kind: 'ambiguous', code: string, message: string, reason: string }}
 */
export function registryCredentialAdmissionGap(admission = {}, aap = {}) {
  if (!admission || admission.block !== true) return null;
  const suspicious = detectSuspiciousRegistryPassword(aap);
  return {
    label: REGISTRY_CREDENTIAL_AMBIGUOUS_LABEL,
    kind: 'ambiguous',
    code: admission.code || 'registry-credential-ambiguous',
    message: admission.message || suspicious.message || '',
    reason: suspicious.reason || ''
  };
}

/**
 * Authoritative registry admission before execution-payload stripping.
 * Blocks only when registry auth is required and the password is ambiguous
 * (matches OAuth/Galaxy) without a fingerprint-bound acknowledgment.
 *
 * @returns {{
 *   block: boolean,
 *   code: string,
 *   message: string,
 *   fingerprint: string,
 *   suspicious: boolean,
 *   required: boolean
 * }}
 */
export function evaluateRegistryCredentialAdmission(aap = {}, options = {}) {
  const acknowledged = options.acknowledged === true;
  const ackFingerprint = String(options.ackFingerprint || '').trim();
  const fingerprint = registryCredentialAckFingerprint(aap);
  const suspicious = detectSuspiciousRegistryPassword(aap);
  const required = registryAuthenticationRequiredForExecution(aap, {
    includedOperationIds: options.includedOperationIds
  });
  const ackOk = acknowledged && ackFingerprint === fingerprint;
  // Unused leftover credentials: never block, never require acknowledgment.
  if (!required) {
    return {
      block: false,
      code: '',
      message: '',
      fingerprint,
      suspicious: suspicious.suspicious,
      required: false
    };
  }
  if (!suspicious.suspicious) {
    return {
      block: false,
      code: '',
      message: '',
      fingerprint,
      suspicious: false,
      required: true
    };
  }
  if (ackOk) {
    return {
      block: false,
      code: '',
      message: '',
      fingerprint,
      suspicious: true,
      required: true
    };
  }
  return {
    block: true,
    code: 'registry-credential-ambiguous',
    message: suspicious.message,
    fingerprint,
    suspicious: true,
    reason: suspicious.reason,
    required: true
  };
}

/**
 * Execution-only registry fallbacks for Hub EE / Galaxy setup.
 * Never copies OAuth or Galaxy tokens into the registry password.
 * Empty registry password may inherit the AAP admin password when present.
 */
export function applyRegistryCredentialFallbacksForExecution(data = {}) {
  if (!data || typeof data !== 'object' || !data.aap) return data;
  const aap = data.aap;
  const registry = aap.container_registry_credential;
  if (!registry || typeof registry !== 'object' || registry.enabled === false) return data;
  const needsRegistry = aap.hub_push_ee === true || aap.galaxy_setup_enabled === true;
  if (!needsRegistry) return data;

  const adminUser = String(aap.admin_username || 'admin').trim() || 'admin';
  const adminPassword = String(aap.admin_password || '').trim();
  const oauth = String(aap.oauth_token || '').trim();
  const galaxy = String(aap.galaxy_hub_token || '').trim();
  const password = String(registry.password || '').trim();

  if (!String(registry.username || '').trim()) {
    registry.username = adminUser;
  }
  if (!password && adminPassword) {
    registry.password = adminPassword;
  } else if (password && ((oauth && password === oauth) || (galaxy && password === galaxy))) {
    // Leave ambiguous password for admission / stripUnused — never "fix" by copying another token.
  }
  if (!String(registry.host || '').trim()) {
    registry.host = effectiveGalaxyHubHostname(aap) || hostKey(aap.hostname || '');
  }
  return data;
}

/**
 * Clear registry secrets from an execution payload when this run does not
 * consume them (or when ambiguous and unacknowledged). Does not mutate form
 * state — callers must pass an execution copy.
 *
 * When registry auth is not required by included operations, also disable the
 * credential on the execution copy so Contoller generation cannot create or
 * update an unused Container Registry credential from leftover form fields.
 */
export function stripUnusedRegistryCredentialForExecution(data, options = {}) {
  if (!data || typeof data !== 'object' || !data.aap) return data;
  const allowSuspicious = options.allowSuspicious === true;
  const includedOperationIds = options.includedOperationIds;
  const aap = data.aap;
  const registry = aap.container_registry_credential;
  if (!registry || typeof registry !== 'object') return data;
  const required = registryAuthenticationRequiredForExecution(aap, { includedOperationIds });
  const suspicious = detectSuspiciousRegistryPassword(aap);
  if (!required) {
    registry.password = '';
    registry.username = '';
    registry.enabled = false;
    return data;
  }
  if (suspicious.suspicious && !allowSuspicious) {
    registry.password = '';
  }
  return data;
}

/**
 * Apply effective Galaxy auth onto a payload for execution / Vault generation.
 * Mutates `data.aap` in place (same pattern as normalizePreflightPayload).
 *
 * - Injects inherited General OAuth into `galaxy_hub_token` when eligible and empty.
 * - Fills empty registry username/password from admin credentials only (never OAuth).
 * - Does not clear an explicit Galaxy override.
 * - Never inherits into external Hub / Red Hat Automation Hub / community targets.
 */
export function applyEffectiveGalaxyAuthForExecution(data) {
  if (!data || typeof data !== 'object') return data;
  if (!data.aap || typeof data.aap !== 'object') return data;
  const aap = data.aap;
  const resolved = resolveEffectiveGalaxyToken(aap);

  if (resolved.source === 'inherited' && resolved.token) {
    // Execution/Vault only — form state keeps the field empty to preserve override semantics.
    aap.galaxy_hub_token = resolved.token;
  }

  const registry = aap.container_registry_credential;
  if (registry && typeof registry === 'object' && registry.enabled !== false) {
    const generalUser = String(aap.admin_username || 'admin').trim() || 'admin';
    if (!String(registry.username || '').trim()) {
      registry.username = generalUser;
    }
    if (!String(registry.password || '').trim()) {
      const adminPassword = String(aap.admin_password || '').trim();
      if (adminPassword) registry.password = adminPassword;
    }
  }

  return data;
}
