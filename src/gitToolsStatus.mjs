// Client-side Git tool status. Connected/Failed only after a real check.
import { secretPresenceLabel } from './preflightSecrets.mjs';

export const GIT_CONNECTION_STATUS = {
  not_tested: 'not_tested',
  running: 'running',
  connected: 'connected',
  failed: 'failed'
};

export function gitConnectionLabel(status) {
  switch (status) {
    case GIT_CONNECTION_STATUS.running:
      return 'Checking…';
    case GIT_CONNECTION_STATUS.connected:
      return 'Connected';
    case GIT_CONNECTION_STATUS.failed:
      return 'Failed';
    default:
      return 'Not tested';
  }
}

export function gitConnectionHint(status) {
  switch (status) {
    case GIT_CONNECTION_STATUS.running:
      return 'Running a read-only repository check…';
    case GIT_CONNECTION_STATUS.connected:
      return 'Last check succeeded. Re-run after changing URL, branch, or credentials.';
    case GIT_CONNECTION_STATUS.failed:
      return 'Last check failed. See Git Diagnostics for redacted details.';
    default:
      return 'Run Test Connection to check repository access. A valid-looking URL is not enough.';
  }
}

/** Redacted diagnostics from form state — never include token/password values. */
export function buildGitDiagnostics(source = {}) {
  const aap = source.aap || {};
  const git = source.git || {};
  const url = String(aap.git_url || '').trim();
  let host = '(empty)';
  try {
    if (url) host = new URL(url).host || '(unparsed)';
  } catch {
    host = '(invalid URL)';
  }
  const skipTls = git.skip_tls_verify === true;
  return {
    lines: [
      `SCM tool: ${source.scm_tool || '(empty)'}`,
      `Repository host: ${host}`,
      `Branch: ${String(aap.git_branch || '').trim() || '(empty)'}`,
      `Username set: ${String(git.username || '').trim() ? 'yes' : 'no'}`,
      `Token set: ${secretPresenceLabel(git.token)}`,
      `Auto-push: ${git.auto_push === true ? 'on' : 'off'}`,
      `Skip TLS verify: ${skipTls ? 'yes (verification disabled)' : 'no (verification enabled)'}`,
      `Vault password set: ${secretPresenceLabel(aap.vault_password)}`,
      'Test Git Connection / Verify Branch: /api/git/test and /api/git/verify-branch (ls-remote only; no commit/push/create).',
      'Publish after Bootstrap via your Git workflow or enable auto-push for experienced/pipeline operators. Contoller project sync remains separate.'
    ],
    hasSecretsInOutput: false
  };
}
