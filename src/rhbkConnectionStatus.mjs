/**
 * Fingerprints and compact status labels for RHBK Test Connection.
 * Status is UI-only. It is never written to preflight JSON or used as a generate gate.
 */

function text(value) {
  return String(value ?? '').trim();
}

export function rhbkKeycloakConnectionFingerprint(cfg = {}) {
  return [
    text(cfg.hostname).toLowerCase(),
    text(cfg.realm),
    text(cfg.admin_user),
    String(cfg.admin_password ?? ''),
    cfg.skip_tls_verify === true ? 'skip' : 'verify'
  ].join('\0');
}

export function rhbkLdapConnectionFingerprint(cfg = {}) {
  return [
    text(cfg.federation_ldap_url).toLowerCase(),
    text(cfg.federation_bind_dn),
    String(cfg.federation_bind_password ?? ''),
    text(cfg.federation_users_dn),
    cfg.federation_skip_tls_verify === true ? 'skip' : 'verify',
    cfg.federation_start_tls === true ? 'starttls' : 'no-starttls'
  ].join('\0');
}

export function rhbkConnectionStatusLabel({ busy = false, status = '' } = {}) {
  if (busy) return 'Testing';
  if (status === 'success') return 'Connected';
  if (status === 'error') return 'Failed';
  return 'Not tested';
}
