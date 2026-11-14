/**
 * Browser-safe Ansible Vault / Preflight JSON helpers (no Node fs).
 */

export const ANSIBLE_VAULT_HEADER = '$ANSIBLE_VAULT;';

export function isAnsibleVaultCiphertext(text) {
  return String(text || '').trimStart().startsWith(ANSIBLE_VAULT_HEADER);
}

/**
 * Loose shape check — decrypted content must look like Preflight JSON.
 */
export function looksLikePreflightJson(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return (
    'environment' in value
    || 'aap' in value
    || 'git' in value
    || 'components' in value
    || 'component_apps' in value
    || 'component_config' in value
    || 'openshift' in value
  );
}

export function suggestedVaultJsonFilename({ environment = 'env', basename = '' } = {}) {
  if (basename) {
    const base = String(basename).replace(/\.(json|vault\.json|secrets\.json)$/i, '');
    return `${base}.vault.json`;
  }
  const env = String(environment || 'env').replace(/[^a-zA-Z0-9._-]+/g, '-') || 'env';
  return `ado-preflight-${env}.vault.json`;
}
