/** Operator-facing copy for credential protection (C2). */

export const CP_SETUP_TOKEN_HELP = [
  'Issue a one-time token on the Preflight host or in the container:',
  '  node scripts/preflight-admin.mjs setup-token',
  'Paste it here once. Tokens expire quickly; issuing another invalidates the previous one.'
].join('\n');

export const CP_BOUND_HELP =
  'Authentication downloads are protected by your established encryption password. '
  + 'Editing the Vault password field above does not change credential protection — '
  + 'use Change protection password to rotate it.';

export const CP_MISMATCH_WARNING =
  'The Vault password field was edited after credential protection was activated. '
  + 'Protected downloads still require the established protection password, not necessarily '
  + 'the value currently shown above.';

export const CP_CHANGE_HELP =
  'Changing the protection password updates only Preflight’s verification hash. '
  + 'It does not re-encrypt previously downloaded authentication archives or existing Ansible Vault files.';
