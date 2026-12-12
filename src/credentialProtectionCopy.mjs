/** Operator-facing copy for Install OpenShift credential protection (C2). */

export const CP_SECTION_TITLE = 'Installation Security';

export const CP_PROTECT_TITLE = 'Protect generated cluster credentials';

export const CP_PROTECT_HELP =
  'The kubeconfig and kubeadmin password generated during installation will only be '
  + 'available through an encrypted download.';

export const CP_REQUIRED_BEFORE =
  'Required before generating OpenShift installation media.';

export const CP_SETUP_TOKEN_HELP = [
  'Issue a one-time token on the Preflight host or in the container:',
  '  node scripts/preflight-admin.mjs setup-token',
  'Paste it here once. Tokens expire quickly; issuing another invalidates the previous one.'
].join('\n');

export const CP_BOUND_HELP =
  'Authentication downloads are protected by your established encryption password. '
  + 'Editing the Vault password in Step 1 does not change credential protection — '
  + 'use Change protection password to rotate it. Other installations on this Preflight '
  + 'instance reuse this Active status.';

export const CP_MISMATCH_WARNING =
  'The Vault password was edited after credential protection was activated. '
  + 'Protected downloads still require the established protection password, not necessarily '
  + 'the value currently set in Step 1.';

export const CP_CHANGE_HELP =
  'Changing the protection password updates only Preflight’s verification hash. '
  + 'It does not re-encrypt previously downloaded authentication archives or existing Ansible Vault files.';

export const CP_VAULT_MISSING =
  'Set the Vault password in Step 1 → Automation Security, then return here to configure protection.';

export const CP_READINESS_UNBOUND =
  'Configure credential protection under Installation Security on Install OpenShift (Step 3) '
  + 'before generating installation media.';
