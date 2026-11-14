'use strict';

/**
 * Official Git provider identifiers for Preflight Init Step 2 (dropdown).
 * Stored as scm_tool in preflight JSON; reused by clone/push and Controller
 * SCM username resolution (git-username.js). Bitbucket uses bearer auth;
 * all others use the generic HTTPS credential store (no provider APIs).
 *
 * Order matches the product dropdown: GitHub, GitLab, Bitbucket, Gitea,
 * Azure DevOps (Azure Repos). "Other" is not offered in the UI but remains
 * a recognized legacy import value.
 */
const GIT_PROVIDERS = Object.freeze([
  { id: 'github', label: 'GitHub' },
  { id: 'gitlab', label: 'GitLab' },
  { id: 'bitbucket', label: 'Bitbucket' },
  { id: 'gitea', label: 'Gitea' },
  { id: 'azure_repos', label: 'Azure DevOps (Azure Repos)' }
]);

/** Legacy scm_tool values accepted on import but not shown for new picks. */
const LEGACY_GIT_PROVIDERS = Object.freeze([
  { id: 'other', label: 'Other (imported)' }
]);

const GIT_PROVIDER_IDS = Object.freeze(GIT_PROVIDERS.map((p) => p.id));
const LEGACY_GIT_PROVIDER_IDS = Object.freeze(LEGACY_GIT_PROVIDERS.map((p) => p.id));

function isKnownGitProvider(value) {
  const id = String(value || '').trim().toLowerCase();
  return GIT_PROVIDER_IDS.includes(id) || LEGACY_GIT_PROVIDER_IDS.includes(id);
}

function isOfficialGitProvider(value) {
  return GIT_PROVIDER_IDS.includes(String(value || '').trim().toLowerCase());
}

function gitProviderLabel(value) {
  const id = String(value || '').trim().toLowerCase();
  const found = GIT_PROVIDERS.find((p) => p.id === id)
    || LEGACY_GIT_PROVIDERS.find((p) => p.id === id);
  if (found) return found.label;
  if (!id) return '';
  return id.charAt(0).toUpperCase() + id.slice(1);
}

/**
 * Options for the Step 2 select. Official providers only, plus the current
 * imported value when it is a legacy/unknown id (so we never wipe scm_tool).
 */
function gitProviderSelectOptions(currentValue) {
  const current = String(currentValue || '').trim().toLowerCase();
  const options = GIT_PROVIDERS.map((p) => ({ ...p }));
  if (current && !isOfficialGitProvider(current)) {
    options.push({
      id: current,
      label: gitProviderLabel(current)
    });
  }
  return options;
}

/** HTTPS remotes that usually need a personal access token in Step 2 (not SSH). */
function gitUrlSuggestsToken(url) {
  const raw = String(url || '').trim();
  if (!raw || /^git@/i.test(raw) || /^ssh:\/\//i.test(raw)) return false;
  return /github\.com|gitlab|bitbucket|gitea|dev\.azure\.com|visualstudio\.com/i.test(raw);
}

/**
 * Normalize / document common Azure Repos URL forms without rewriting them.
 * Returns metadata only — the repository URL field stays operator-editable.
 */
function describeAzureReposUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) {
    return { kind: 'empty', https: false, ssh: false };
  }
  if (/^git@ssh\.dev\.azure\.com:v3\//i.test(raw)
    || /^ssh:\/\/git@ssh\.dev\.azure\.com\//i.test(raw)) {
    return { kind: 'azure_ssh', https: false, ssh: true };
  }
  if (/^https:\/\/([^@/]+@)?dev\.azure\.com\//i.test(raw)
    || /^https:\/\/[^/]+\.visualstudio\.com\//i.test(raw)) {
    return { kind: 'azure_https', https: true, ssh: false };
  }
  return { kind: 'other', https: /^https?:\/\//i.test(raw), ssh: /^git@|^ssh:\/\//i.test(raw) };
}

module.exports = {
  GIT_PROVIDERS,
  LEGACY_GIT_PROVIDERS,
  GIT_PROVIDER_IDS,
  LEGACY_GIT_PROVIDER_IDS,
  isKnownGitProvider,
  isOfficialGitProvider,
  gitProviderLabel,
  gitProviderSelectOptions,
  gitUrlSuggestsToken,
  describeAzureReposUrl
};
