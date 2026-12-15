/**
 * Workflow-scoped Contoller API authentication helpers.
 *
 * Auth contract:
 * - Install AAP: administrator username/password required (OAuth optional).
 * - Configure AAP: OAuth or administrator credentials for compatible operations.
 * - Normal wizard Using AAP (Platform Configuration / Components / Bootstrap):
 *   OAuth token required. Administrator credentials must not satisfy auth and
 *   must not be presented as an alternative Contoller authentication method.
 * - Without AAP: no Contoller authentication required.
 *
 * Saved administrator credentials are preserved when switching workflows.
 * Hub / Galaxy / registry / Git credentials stay independent.
 */

export const AAP_AUTH_WORKFLOW = Object.freeze({
  INSTALL_AAP: 'install-aap',
  CONFIGURE_AAP: 'configure-aap',
  NORMAL_AAP: 'normal-aap',
  WITHOUT_AAP: 'without-aap',
  OPENSHIFT_ONLY: 'openshift-only'
});

/** Local install/OpenShift inference — avoid importing preflightSecrets (cycle risk). */
function inferInstallOrOpenShiftOp(payload = {}) {
  const pre = payload?.pre_installs || {};
  if (pre.install_aap === true) return 'install-aap';
  if (pre.openshift_agent_enabled === true || pre.openshift_agent_flag === true) {
    return 'install-openshift';
  }
  return null;
}

export function hasConfiguredAapSecret(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return Boolean(trimmed) && trimmed !== '[redacted]';
}

/** True when admin username or password is present (including redacted placeholders). */
export function aapAdminCredentialsPresent(aap = {}) {
  const user = String(aap?.admin_username || '').trim();
  const pass = String(aap?.admin_password || '').trim();
  return Boolean(user || pass);
}

/**
 * Default for the "Also configure administrator login credentials" checkbox.
 * Import with admin fields → show. Token-only / empty → hide (without clearing).
 */
export function shouldShowAapAdminCredentials(aap = {}, explicit) {
  if (typeof explicit === 'boolean') return explicit;
  return aapAdminCredentialsPresent(aap);
}

/**
 * Resolve the Contoller auth workflow from authoritative payload + run scope.
 * Prefer run_scope.entry / preferredOperation over UI-only labels.
 *
 * @param {{
 *   data?: object,
 *   preferredOperation?: string|null,
 *   runScope?: { mode?: string, entry?: string|null }|null
 * }} [options]
 */
export function resolveAapAuthWorkflow({
  data = {},
  preferredOperation = null,
  runScope = null
} = {}) {
  const aap = data?.aap || {};
  const scopeEntry = String(runScope?.entry || '').trim();
  const op = preferredOperation
    || (scopeEntry || null)
    || inferInstallOrOpenShiftOp(data);

  if (op === 'install-aap' || scopeEntry === 'install-aap') {
    return AAP_AUTH_WORKFLOW.INSTALL_AAP;
  }
  if (op === 'install-openshift' || op === 'configure-openshift'
    || scopeEntry === 'install-openshift' || scopeEntry === 'configure-openshift') {
    return AAP_AUTH_WORKFLOW.OPENSHIFT_ONLY;
  }
  if (aap.enabled === false) {
    return AAP_AUTH_WORKFLOW.WITHOUT_AAP;
  }
  if (op === 'configure-aap' || scopeEntry === 'configure-aap') {
    return AAP_AUTH_WORKFLOW.CONFIGURE_AAP;
  }
  return AAP_AUTH_WORKFLOW.NORMAL_AAP;
}

/**
 * Contoller API authentication readiness for the given workflow.
 * Hidden saved admin credentials never satisfy normal-aap.
 */
export function aapControllerAuthConfigured(aap = {}, options = {}) {
  const workflow = options.workflow
    || resolveAapAuthWorkflow({
      data: { aap },
      preferredOperation: options.preferredOperation,
      runScope: options.runScope
    });

  if (workflow === AAP_AUTH_WORKFLOW.WITHOUT_AAP
    || workflow === AAP_AUTH_WORKFLOW.OPENSHIFT_ONLY) {
    return true;
  }
  if (workflow === AAP_AUTH_WORKFLOW.INSTALL_AAP) {
    return hasConfiguredAapSecret(aap?.admin_password);
  }
  if (workflow === AAP_AUTH_WORKFLOW.NORMAL_AAP) {
    return hasConfiguredAapSecret(aap?.oauth_token);
  }
  // Configure AAP: OAuth or admin password for compatible Contoller operations.
  return hasConfiguredAapSecret(aap?.oauth_token)
    || hasConfiguredAapSecret(aap?.admin_password);
}

/**
 * Operator-facing missing-auth label for the given workflow.
 */
export function aapControllerAuthMissingLabel(workflow = AAP_AUTH_WORKFLOW.CONFIGURE_AAP) {
  if (workflow === AAP_AUTH_WORKFLOW.NORMAL_AAP) return 'AAP OAuth token';
  if (workflow === AAP_AUTH_WORKFLOW.INSTALL_AAP) return 'AAP admin password';
  return 'Admin password or OAuth token';
}

/**
 * Whether Platform Configuration / normal wizard UI may show administrator
 * credentials as a Contoller auth alternative. Configure AAP may; normal may not.
 */
export function aapAdminAuthAlternativeAllowed(workflow) {
  return workflow === AAP_AUTH_WORKFLOW.CONFIGURE_AAP
    || workflow === AAP_AUTH_WORKFLOW.INSTALL_AAP;
}

/**
 * Whether Test Connection / Contoller API calls for this workflow must use OAuth only
 * (admin password must not authenticate the check).
 */
export function aapPingRequiresOauthToken(workflow) {
  return workflow === AAP_AUTH_WORKFLOW.NORMAL_AAP;
}

/**
 * Unchecking the admin checkbox only hides fields. Credentials stay in form
 * state until the operator clears them or imports a file without them.
 */
export function preserveAapAdminCredentialsOnHide(aap = {}) {
  return {
    ...(aap || {}),
    admin_username: aap?.admin_username ?? '',
    admin_password: aap?.admin_password ?? ''
  };
}
