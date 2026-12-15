'use strict';

/**
 * Git TLS, Controller Git TLS, AAP API TLS, and Galaxy TLS are independent.
 * - git.skip_tls_verify → Preflight clone/push only (lab default: true)
 * - git.controller_skip_tls_verify → Controller AWX_TASK_ENV GIT_SSL_NO_VERIFY
 *   (default: false; never inherited from Preflight Git skip TLS)
 * - aap.skip_tls_verify → Contoller API TLS from Preflight/bootstrap
 * - aap.ignore_galaxy_cert → Galaxy collection TLS
 */

/**
 * New blank-form defaults for Git Configuration checkboxes.
 * Import/normalize must not overwrite an explicit false with these values.
 */
const GIT_FORM_DEFAULTS = Object.freeze({
  auto_push: true,
  skip_tls_verify: true,
  // Controller-wide Git TLS bypass is always opt-in and defaults off.
  controller_skip_tls_verify: false
});

/**
 * Effective Git "skip TLS" flag.
 * true and false are explicit and always win.
 * A missing value skips only when omittedSkips is set (legacy imports and
 * payloads that never contained the key). A new blank form uses
 * GIT_FORM_DEFAULTS.skip_tls_verify (true).
 */
function resolveGitSkipTls(value, { omittedSkips = false } = {}) {
  if (value === true) return true;
  if (value === false) return false;
  return omittedSkips === true;
}

/**
 * Effective Git auto-push flag.
 * true and false are explicit and always win.
 * A missing value pushes only when omittedPushes is set. Import uses
 * omittedPushes=true so a missing key follows GIT_FORM_DEFAULTS.auto_push
 * (documented default: enabled). A new blank form uses the same default.
 */
function resolveGitAutoPush(value, { omittedPushes = false } = {}) {
  if (value === true) return true;
  if (value === false) return false;
  return omittedPushes === true;
}

/**
 * Import merge may copy the new-form default into a file that omitted the key.
 * Resolve from the *incoming* object so explicit false is never lost, and so
 * an omitted key keeps the legacy skip (true) rather than whatever deepMerge
 * filled from defaults.
 */
function applyImportedGitSkipTls(git, incomingGit) {
  const next = git && typeof git === 'object' ? { ...git } : {};
  const incoming = incomingGit && typeof incomingGit === 'object'
    ? incomingGit.skip_tls_verify
    : undefined;
  next.skip_tls_verify = resolveGitSkipTls(incoming, { omittedSkips: true });
  return next;
}

/**
 * Same omit-vs-explicit rule for auto_push. Explicit false/true are kept.
 * Omitted key → documented default (GIT_FORM_DEFAULTS.auto_push = true).
 */
function applyImportedGitAutoPush(git, incomingGit) {
  const next = git && typeof git === 'object' ? { ...git } : {};
  const incoming = incomingGit && typeof incomingGit === 'object'
    ? incomingGit.auto_push
    : undefined;
  next.auto_push = resolveGitAutoPush(incoming, {
    omittedPushes: GIT_FORM_DEFAULTS.auto_push === true
  });
  return next;
}

/**
 * Controller Git TLS bypass is never inherited from Preflight Git skip TLS.
 * Missing / legacy keys → false. Only explicit true authorizes Controller-wide
 * AWX_TASK_ENV.GIT_SSL_NO_VERIFY.
 */
function resolveControllerGitSkipTls(value) {
  return value === true;
}

function applyImportedControllerGitSkipTls(git, incomingGit) {
  const next = git && typeof git === 'object' ? { ...git } : {};
  const incoming = incomingGit && typeof incomingGit === 'object'
    ? incomingGit.controller_skip_tls_verify
    : undefined;
  next.controller_skip_tls_verify = resolveControllerGitSkipTls(incoming);
  return next;
}

/**
 * Apply Git checkbox import rules after deepMerge(defaults, imported).
 * Controller Git TLS always defaults false for legacy imports.
 */
function applyImportedGitFlags(git, incomingGit) {
  return applyImportedControllerGitSkipTls(
    applyImportedGitAutoPush(
      applyImportedGitSkipTls(git, incomingGit),
      incomingGit
    ),
    incomingGit
  );
}

function controllerGitTlsStage(controllerSkipTlsVerify) {
  const skip = resolveControllerGitSkipTls(controllerSkipTlsVerify);
  return {
    skipTlsVerify: skip,
    checkboxChecked: skip,
    label: skip
      ? 'Controller Git TLS: bypass requested (Controller-wide AWX_TASK_ENV.GIT_SSL_NO_VERIFY)'
      : 'Controller Git TLS: verification enabled (preferred: trust the Git CA)'
  };
}

function gitTlsStage(skipTlsVerify) {
  const skip = resolveGitSkipTls(skipTlsVerify, { omittedSkips: false });
  return {
    skipTlsVerify: skip,
    checkboxChecked: skip,
    sslVerify: skip ? 'false' : 'true',
    label: skip
      ? 'Effective Git TLS: verification disabled (Skip TLS is on)'
      : 'Effective Git TLS: verification enabled'
  };
}

function gitHttpSslVerifyValue(gitSkipTls) {
  return gitTlsStage(gitSkipTls).sslVerify;
}

function gitCloneConfigArgs(gitSkipTls) {
  return ['-c', `http.sslVerify=${gitHttpSslVerifyValue(gitSkipTls)}`];
}

function buildProcessTlsEnv(baseEnv = {}, { controllerSkipTls = false, gitSkipTls = false } = {}) {
  const env = { ...baseEnv };
  if (controllerSkipTls === true) {
    env.CONTROLLER_VERIFY_SSL = 'false';
    env.TOWER_VERIFY_SSL = 'false';
    env.ANSIBLE_TLS_VERIFY = 'false';
    env.REQUESTS_CA_BUNDLE = '';
    env.CURL_CA_BUNDLE = '';
    env.PYTHONHTTPSVERIFY = '0';
  } else {
    env.CONTROLLER_VERIFY_SSL = 'true';
    env.TOWER_VERIFY_SSL = 'true';
    delete env.ANSIBLE_TLS_VERIFY;
    delete env.PYTHONHTTPSVERIFY;
  }
  if (gitSkipTls === true) {
    env.GIT_SSL_NO_VERIFY = 'true';
  } else {
    delete env.GIT_SSL_NO_VERIFY;
  }
  return env;
}

function ansibleTlsShellLines({ controllerSkipTls = false, gitSkipTls = false } = {}) {
  const lines = [];
  if (controllerSkipTls === true) {
    lines.push('export ANSIBLE_TLS_VERIFY=false');
    lines.push('export CONTROLLER_VERIFY_SSL=false');
    lines.push('export TOWER_VERIFY_SSL=false');
    lines.push('export REQUESTS_CA_BUNDLE=');
    lines.push('export CURL_CA_BUNDLE=');
    lines.push('export PYTHONHTTPSVERIFY=0');
  } else {
    lines.push('export CONTROLLER_VERIFY_SSL=true');
    lines.push('export TOWER_VERIFY_SSL=true');
    lines.push('unset PYTHONHTTPSVERIFY || true');
  }
  if (gitSkipTls === true) {
    lines.push('export GIT_SSL_NO_VERIFY=true');
  } else {
    lines.push('unset GIT_SSL_NO_VERIFY || true');
  }
  return lines.join('\n');
}

module.exports = {
  GIT_FORM_DEFAULTS,
  resolveGitSkipTls,
  resolveGitAutoPush,
  resolveControllerGitSkipTls,
  applyImportedGitSkipTls,
  applyImportedGitAutoPush,
  applyImportedControllerGitSkipTls,
  applyImportedGitFlags,
  gitTlsStage,
  controllerGitTlsStage,
  gitHttpSslVerifyValue,
  gitCloneConfigArgs,
  buildProcessTlsEnv,
  ansibleTlsShellLines
};
