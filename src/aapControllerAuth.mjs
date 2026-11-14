/**
 * Controller API authentication UX helpers for Configure AAP → General.
 *
 * OAuth token is the preferred Contoller API method. Administrator username /
 * password may be configured optionally alongside the token. Either path can
 * satisfy Contoller auth for existing AAP installs. Hub / Galaxy credentials
 * are separate and are never implied by admin login.
 */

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

/** Contoller API is configured when token or admin password is present. */
export function aapControllerAuthConfigured(aap = {}) {
  return hasConfiguredAapSecret(aap?.oauth_token)
    || hasConfiguredAapSecret(aap?.admin_password);
}

export function aapControllerAuthMissingLabel() {
  return 'Admin password or OAuth token';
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
