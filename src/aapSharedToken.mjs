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
 * - Container registry authentication is independent (admin reuse or custom
 *   registry password; never OAuth/Galaxy tokens).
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
 * Contoller / Hub operations that actually consume a Container Registry
 * credential (pull EE images). Presence of saved registry fields alone is not
 * enough — the effective plan must include one of these.
 * Keep in sync with ACTION_IDS.hubPushEe in runPlan.mjs.
 */
export const REGISTRY_CREDENTIAL_CONSUMING_OPERATION_IDS = Object.freeze([
  'aap.hub_push_ee'
]);

/** Registry authentication modes (Hub EE / Contoller registry credential). */
export const REGISTRY_AUTH_MODE = Object.freeze({
  ADMIN: 'admin',
  CUSTOM: 'custom'
});

/** Operator-facing gap when selected registry auth cannot satisfy Hub EE. */
export const REGISTRY_CREDENTIAL_GAP_LABEL = 'Container registry authentication';

/** @deprecated Use REGISTRY_CREDENTIAL_GAP_LABEL — kept for older field-focus keys. */
export const REGISTRY_CREDENTIAL_AMBIGUOUS_LABEL = REGISTRY_CREDENTIAL_GAP_LABEL;

function configuredSecret(value) {
  const text = String(value || '').trim();
  return Boolean(text) && text !== '[redacted]';
}

function passwordMatchesApiToken(password, aap = {}) {
  const pw = String(password || '').trim();
  if (!pw) return '';
  const oauth = String(aap?.oauth_token || '').trim();
  const galaxy = String(aap?.galaxy_hub_token || '').trim();
  if (oauth && pw === oauth) return 'matches-oauth';
  if (galaxy && pw === galaxy) return 'matches-galaxy';
  return '';
}

/**
 * Effective registry host for auth (explicit registry host, Hub EE registry,
 * Hub hostname, then Contoller hostname). Never invents a remote host.
 */
export function effectiveRegistryHost(aap = {}) {
  const registry = aap?.container_registry_credential && typeof aap.container_registry_credential === 'object'
    ? aap.container_registry_credential
    : {};
  return hostKey(
    registry.host
    || aap?.hub_ee_registry
    || aap?.hub_hostname
    || aap?.hostname
    || ''
  );
}

/**
 * True when General AAP administrator credentials may authenticate this registry.
 * Requires the registry host to be empty (will default to Hub/Controller) or
 * identical to the Contoller or Hub hostname for this AAP instance.
 * Never treats a different registry hostname as same-instance.
 */
export function isRegistryAdminAuthEligible(aap = {}) {
  const controller = hostKey(aap?.hostname || '');
  const hub = hostKey(aap?.hub_hostname || '') || controller;
  if (!controller && !hub) return false;
  const kind = classifyGalaxyTargetHost(aap?.hub_hostname || aap?.hostname || '');
  if (kind === 'community-galaxy' || kind === 'redhat-console') return false;
  const registryHost = effectiveRegistryHost(aap);
  if (!registryHost) return Boolean(controller || hub);
  return registryHost === controller || registryHost === hub;
}

/**
 * Resolve auth mode: explicit `auth_mode` wins; otherwise infer from imports.
 * Legacy OAuth/Galaxy leftovers default to administrator mode (ignored).
 * Distinct non-token registry passwords preserve custom mode.
 */
export function resolveRegistryAuthMode(aap = {}) {
  const registry = aap?.container_registry_credential && typeof aap.container_registry_credential === 'object'
    ? aap.container_registry_credential
    : {};
  const explicit = String(registry.auth_mode || '').trim().toLowerCase();
  if (explicit === REGISTRY_AUTH_MODE.CUSTOM || explicit === REGISTRY_AUTH_MODE.ADMIN) {
    return explicit;
  }

  const password = String(registry.password || '').trim();
  const username = String(registry.username || '').trim();
  if (!configuredSecret(password)) {
    return REGISTRY_AUTH_MODE.ADMIN;
  }
  if (passwordMatchesApiToken(password, aap)) {
    // Stale legacy copy of OAuth/Galaxy into registry password — ignore.
    return REGISTRY_AUTH_MODE.ADMIN;
  }

  const adminPassword = String(aap?.admin_password || '').trim();
  const adminUser = String(aap?.admin_username || 'admin').trim() || 'admin';
  if (configuredSecret(password) && password !== adminPassword) {
    return REGISTRY_AUTH_MODE.CUSTOM;
  }
  if (username && username !== adminUser) {
    return REGISTRY_AUTH_MODE.CUSTOM;
  }
  return REGISTRY_AUTH_MODE.ADMIN;
}

/**
 * Authoritative registry authentication resolver for UI readiness, Step 5,
 * server admission, Vault, Skopeo push, and Contoller registry credentials.
 *
 * Modes:
 * - admin (default): reuse General AAP administrator credentials for the same
 *   AAP/Hub instance; ignore stale legacy registry password leftovers.
 * - custom: use explicit registry username/password; never OAuth/Galaxy tokens.
 *
 * Never copies OAuth or Galaxy tokens into registry passwords.
 *
 * @returns {{
 *   mode: 'admin'|'custom',
 *   host: string,
 *   username: string,
 *   password: string,
 *   source: 'admin'|'custom'|'none',
 *   satisfied: boolean,
 *   adminEligible: boolean,
 *   message: string,
 *   code: string,
 *   leftoverIgnored: boolean
 * }}
 */
export function resolveRegistryAuthentication(aap = {}) {
  const mode = resolveRegistryAuthMode(aap);
  const registry = aap?.container_registry_credential && typeof aap.container_registry_credential === 'object'
    ? aap.container_registry_credential
    : {};
  const host = effectiveRegistryHost(aap);
  const adminEligible = isRegistryAdminAuthEligible(aap);
  const adminUser = String(aap?.admin_username || 'admin').trim() || 'admin';
  const adminPassword = String(aap?.admin_password || '').trim();
  const customUser = String(registry.username || '').trim();
  const customPassword = String(registry.password || '').trim();
  const leftoverReason = passwordMatchesApiToken(customPassword, aap);
  const leftoverIgnored = mode === REGISTRY_AUTH_MODE.ADMIN && Boolean(leftoverReason);

  if (mode === REGISTRY_AUTH_MODE.CUSTOM) {
    const tokenReason = passwordMatchesApiToken(customPassword, aap);
    const passwordOk = configuredSecret(customPassword) && !tokenReason;
    const usernameOk = Boolean(customUser);
    if (passwordOk && usernameOk) {
      return {
        mode: REGISTRY_AUTH_MODE.CUSTOM,
        host,
        username: customUser,
        password: customPassword,
        source: 'custom',
        satisfied: true,
        adminEligible,
        message: '',
        code: '',
        leftoverIgnored: false
      };
    }
    return {
      mode: REGISTRY_AUTH_MODE.CUSTOM,
      host,
      username: customUser,
      password: '',
      source: 'none',
      satisfied: false,
      adminEligible,
      message: tokenReason
        ? 'Custom registry password cannot be the Contoller OAuth or Galaxy token. Enter the Hub registry password.'
        : 'Enter custom registry username and password, or switch to AAP administrator credentials.',
      code: 'registry-credential-unsatisfied',
      leftoverIgnored: false
    };
  }

  // Administrator mode (default).
  if (!adminEligible) {
    return {
      mode: REGISTRY_AUTH_MODE.ADMIN,
      host,
      username: '',
      password: '',
      source: 'none',
      satisfied: false,
      adminEligible: false,
      message:
        'Registry host differs from this AAP/Hub instance. '
        + 'Use custom registry credentials for that host. '
        + 'Administrator credentials are never sent to a different registry hostname.',
      code: 'registry-credential-host-mismatch',
      leftoverIgnored
    };
  }

  if (configuredSecret(adminPassword)) {
    return {
      mode: REGISTRY_AUTH_MODE.ADMIN,
      host,
      username: adminUser,
      password: adminPassword,
      source: 'admin',
      satisfied: true,
      adminEligible: true,
      message: '',
      code: '',
      leftoverIgnored
    };
  }

  return {
    mode: REGISTRY_AUTH_MODE.ADMIN,
    host,
    username: adminUser,
    password: '',
    source: 'none',
    satisfied: false,
    adminEligible: true,
    message:
      'Set General → Admin password to reuse it for Hub registry login, '
      + 'or choose custom registry credentials.',
    code: 'registry-credential-unsatisfied',
    leftoverIgnored
  };
}

/**
 * Registry password for Hub EE pulls — never OAuth / Galaxy Hub token.
 * Uses the authoritative resolver (admin reuse or custom override).
 */
export function resolveRegistryPassword(aap = {}) {
  return resolveRegistryAuthentication(aap).password || '';
}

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
 * Non-secret fingerprint of the resolved registry auth context (diagnostics).
 * Acknowledgment is no longer part of the product workflow.
 * Never returns secret values.
 */
export function registryCredentialAckFingerprint(aap = {}) {
  const resolved = resolveRegistryAuthentication(aap);
  const secretPart = (label, value) => (
    value
      ? `${label}:${value.length}:${value.slice(0, 2)}:${value.slice(-2)}`
      : `${label}:0`
  );
  return [
    aap?.hub_push_ee === true ? 'ee:1' : 'ee:0',
    `mode:${resolved.mode}`,
    `src:${resolved.source}`,
    `host:${resolved.host || ''}`,
    `user:${resolved.username || ''}`,
    secretPart('pw', resolved.password)
  ].join('::');
}

/**
 * Detect legacy Preflight exports that copied OAuth/Galaxy tokens into the
 * registry password field. Informational only — administrator mode ignores
 * these leftovers. Never returns or logs the matching secret value.
 */
export function detectSuspiciousRegistryPassword(aap = {}) {
  const registry = aap?.container_registry_credential;
  if (!registry || typeof registry !== 'object') {
    return { suspicious: false, reason: '', message: '' };
  }
  const reason = passwordMatchesApiToken(registry.password, aap);
  if (!reason) {
    return { suspicious: false, reason: '', message: '' };
  }
  return {
    suspicious: true,
    reason,
    message:
      reason === 'matches-oauth'
        ? 'Saved registry password matches Contoller OAuth (legacy leftover). '
          + 'Administrator authentication mode ignores it and reuses General admin credentials.'
        : 'Saved registry password matches the Galaxy API token (legacy leftover). '
          + 'Administrator authentication mode ignores it and reuses General admin credentials.'
  };
}

/**
 * Gap descriptor for UI / wizardRequirements / run-plan issues.
 * @returns {null|{ label: string, kind: string, code: string, message: string, reason: string }}
 */
export function registryCredentialAdmissionGap(admission = {}, _aap = {}) {
  if (!admission || admission.block !== true) return null;
  return {
    label: REGISTRY_CREDENTIAL_GAP_LABEL,
    kind: admission.code === 'registry-credential-host-mismatch' ? 'host-mismatch' : 'unsatisfied',
    code: admission.code || 'registry-credential-unsatisfied',
    message: admission.message || '',
    reason: admission.reason || ''
  };
}

/**
 * Authoritative registry admission before execution-payload application.
 * Blocks only when Hub EE (or other consuming ops) requires registry auth and
 * the selected mode cannot satisfy it. Unused leftovers never block.
 * Acknowledgment options are accepted for API compatibility but ignored.
 */
export function evaluateRegistryCredentialAdmission(aap = {}, options = {}) {
  void options.acknowledged;
  void options.ackFingerprint;
  const resolved = resolveRegistryAuthentication(aap);
  const fingerprint = registryCredentialAckFingerprint(aap);
  const suspicious = detectSuspiciousRegistryPassword(aap);
  const required = registryAuthenticationRequiredForExecution(aap, {
    includedOperationIds: options.includedOperationIds
  });

  if (!required) {
    return {
      block: false,
      code: '',
      message: '',
      fingerprint,
      suspicious: suspicious.suspicious,
      required: false,
      mode: resolved.mode,
      source: resolved.source,
      leftoverIgnored: resolved.leftoverIgnored
    };
  }

  if (resolved.satisfied) {
    return {
      block: false,
      code: '',
      message: '',
      fingerprint,
      suspicious: suspicious.suspicious,
      required: true,
      mode: resolved.mode,
      source: resolved.source,
      leftoverIgnored: resolved.leftoverIgnored
    };
  }

  return {
    block: true,
    code: resolved.code || 'registry-credential-unsatisfied',
    message: resolved.message,
    fingerprint,
    suspicious: suspicious.suspicious,
    reason: suspicious.reason || '',
    required: true,
    mode: resolved.mode,
    source: resolved.source,
    leftoverIgnored: resolved.leftoverIgnored
  };
}

/**
 * Apply resolved registry username/password/host onto an execution payload.
 * Never copies OAuth or Galaxy tokens. Admin mode overwrites leftover registry
 * passwords with the General administrator password when eligible.
 */
export function applyRegistryCredentialFallbacksForExecution(data = {}) {
  if (!data || typeof data !== 'object' || !data.aap) return data;
  const aap = data.aap;
  const registry = aap.container_registry_credential;
  if (!registry || typeof registry !== 'object' || registry.enabled === false) return data;
  const needsRegistry = aap.hub_push_ee === true || aap.galaxy_setup_enabled === true;
  if (!needsRegistry) return data;

  const resolved = resolveRegistryAuthentication(aap);
  if (resolved.host && !String(registry.host || '').trim()) {
    registry.host = resolved.host;
  }
  if (!resolved.satisfied) {
    // Leave form leftovers for diagnostics; admission blocks separately.
    return data;
  }
  registry.username = resolved.username;
  registry.password = resolved.password;
  if (resolved.host) registry.host = resolved.host;
  return data;
}

/**
 * Clear registry secrets from an execution payload when this run does not
 * consume them. When Hub EE is included, apply the resolved authentication.
 * Does not mutate form state — callers must pass an execution copy.
 */
export function stripUnusedRegistryCredentialForExecution(data, options = {}) {
  if (!data || typeof data !== 'object' || !data.aap) return data;
  void options.allowSuspicious;
  const includedOperationIds = options.includedOperationIds;
  const aap = data.aap;
  const registry = aap.container_registry_credential;
  if (!registry || typeof registry !== 'object') return data;
  const required = registryAuthenticationRequiredForExecution(aap, { includedOperationIds });
  if (!required) {
    registry.password = '';
    registry.username = '';
    registry.enabled = false;
    return data;
  }
  const resolved = resolveRegistryAuthentication(aap);
  if (resolved.satisfied) {
    registry.username = resolved.username;
    registry.password = resolved.password;
    if (resolved.host) registry.host = resolved.host;
  } else {
    registry.password = '';
  }
  return data;
}

/**
 * Apply effective Galaxy auth onto a payload for execution / Vault generation.
 * Mutates `data.aap` in place (same pattern as normalizePreflightPayload).
 *
 * - Injects inherited General OAuth into `galaxy_hub_token` when eligible and empty.
 * - Applies authoritative registry authentication (admin reuse or custom).
 * - Does not clear an explicit Galaxy override.
 * - Never inherits into external Hub / Red Hat Automation Hub / community targets.
 * - Never copies OAuth/Galaxy into registry passwords.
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
    const registryAuth = resolveRegistryAuthentication(aap);
    if (registryAuth.satisfied) {
      registry.username = registryAuth.username;
      registry.password = registryAuth.password;
      if (registryAuth.host) registry.host = registryAuth.host;
    }
  }

  return data;
}
