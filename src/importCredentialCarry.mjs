/**
 * Which live credentials may a JSON import carry over when the file leaves them redacted or empty?
 * Pure: no I/O. Never returns, logs or compares secret VALUES; only whether a target changed.
 *
 * The existing rule stays: a redacted or empty leaf in the file never wipes a live secret, so a
 * safe (redacted) export can be re-imported without retyping everything. This adds the one limit
 * that rule was missing: a credential belongs to the system it was typed for. When the file points
 * at a different cluster, AAP or Git repository, the live credential is NOT carried to it. It is
 * left empty and named, so the existing credential prompts ask for it.
 */

import { normalizeApiEndpoint } from './openshiftConnection.mjs';

const text = (value) => (value === undefined || value === null ? '' : String(value).trim());
const clone = (value) => JSON.parse(JSON.stringify(value ?? {}));

function hostOf(value) {
  const raw = text(value);
  if (!raw) return '';
  return normalizeApiEndpoint(raw);
}

function gitTargetOf(data = {}) {
  const raw = text(data?.aap?.git_url) || text(data?.git?.url);
  if (!raw) return '';
  return raw.replace(/\.git$/i, '').replace(/\/+$/, '').toLowerCase();
}

/**
 * @param {{ liveBefore?: object, imported?: object }} args  `imported` is the file's configuration
 *   (normalized, before the credential merge).
 * @returns {{ live: object, notCarried: string[] }} `live` is a copy without the credentials that
 *   belong to a target the file changed. `notCarried` names them in words.
 */
export function liveSecretsForImport({ liveBefore = {}, imported = {} } = {}) {
  const live = clone(liveBefore);
  const notCarried = [];

  const liveOcp = hostOf(liveBefore?.openshift?.api_host);
  const newOcp = hostOf(imported?.openshift?.api_host);
  if (liveOcp && newOcp && liveOcp !== newOcp && live.openshift) {
    if (text(live.openshift.token)) notCarried.push('OpenShift API token (the cluster changed)');
    delete live.openshift.token;
  }

  const liveAap = hostOf(liveBefore?.aap?.hostname);
  const newAap = hostOf(imported?.aap?.hostname);
  if (liveAap && newAap && liveAap !== newAap && live.aap) {
    if (text(live.aap.admin_password) || text(live.aap.oauth_token)) {
      notCarried.push('AAP credentials (the AAP address changed)');
    }
    delete live.aap.admin_password;
    delete live.aap.oauth_token;
  }

  const liveGit = gitTargetOf(liveBefore);
  const newGit = gitTargetOf(imported);
  if (liveGit && newGit && liveGit !== newGit && live.git) {
    if (text(live.git.token)) notCarried.push('Git token (the repository changed)');
    delete live.git.token;
  }

  return { live, notCarried };
}
