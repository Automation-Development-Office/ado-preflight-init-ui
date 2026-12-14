/**
 * Regression: blank-form Git Configuration defaults and false-value persistence.
 *
 * How false persists
 * ------------------
 * 1. Blank form uses GIT_FORM_DEFAULTS (auto_push=true, skip_tls_verify=true).
 * 2. deepMerge(defaults, imported) can copy those defaults into omitted keys.
 * 3. applyImportedGitFlags re-reads the *incoming* JSON:
 *    - explicit true / false always win (false is never coerced to true)
 *    - omitted auto_push → documented default true (GIT_FORM_DEFAULTS)
 *    - omitted skip_tls_verify → true (legacy lab skip)
 * 4. Bootstrap normalizePreflightPayload only fills undefined; explicit false stays.
 * 5. Payload / run logic uses === true for enabling push, so false stays off.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const {
  GIT_FORM_DEFAULTS,
  resolveGitSkipTls,
  resolveGitAutoPush,
  applyImportedGitFlags,
  gitTlsStage
} = require('../git-tls.js');

const root = path.dirname(fileURLToPath(import.meta.url));
const appSrc = readFileSync(path.join(root, '../src/App.jsx'), 'utf8');
const serverSrc = readFileSync(path.join(root, '../server.js'), 'utf8');

/** Simulate App deepMerge for the git object only. */
function deepMergeGit(defaultsGit, incomingGit) {
  if (incomingGit === undefined) {
    return { ...defaultsGit };
  }
  return { ...defaultsGit, ...incomingGit };
}

function normalizeImportedGit(incomingGit) {
  const merged = deepMergeGit(GIT_FORM_DEFAULTS, incomingGit);
  return applyImportedGitFlags(merged, incomingGit);
}

/** Mirror server normalizePreflightPayload git checkbox fill. */
function normalizeBootstrapGit(git) {
  const next = { ...(git || {}) };
  if (next.auto_push === undefined) {
    next.auto_push = GIT_FORM_DEFAULTS.auto_push;
  }
  next.skip_tls_verify = resolveGitSkipTls(next.skip_tls_verify, { omittedSkips: true });
  return next;
}

test('blank-form Git defaults are both true', () => {
  assert.equal(GIT_FORM_DEFAULTS.auto_push, true);
  assert.equal(GIT_FORM_DEFAULTS.skip_tls_verify, true);
  assert.equal(gitTlsStage(GIT_FORM_DEFAULTS.skip_tls_verify).checkboxChecked, true);
  assert.match(appSrc, /auto_push:\s*GIT_FORM_DEFAULTS\.auto_push/);
  assert.match(appSrc, /skip_tls_verify:\s*GIT_FORM_DEFAULTS\.skip_tls_verify/);
  assert.match(appSrc, /applyImportedGitFlags\(merged\.git, normalizedInput\.git\)/);
  assert.match(serverSrc, /data\.git\.auto_push = GIT_FORM_DEFAULTS\.auto_push/);
  assert.match(serverSrc, /resolveGitSkipTls\(data\.git\.skip_tls_verify, \{ omittedSkips: true \}\)/);
});

test('explicit false on import survives both checkboxes', () => {
  const imported = normalizeImportedGit({
    token: 'glpat-KEEP',
    auto_push: false,
    skip_tls_verify: false
  });
  assert.equal(imported.auto_push, false);
  assert.equal(imported.skip_tls_verify, false);
  assert.equal(gitTlsStage(imported.skip_tls_verify).checkboxChecked, false);

  const boot = normalizeBootstrapGit(imported);
  assert.equal(boot.auto_push, false);
  assert.equal(boot.skip_tls_verify, false);
});

test('explicit true on import survives both checkboxes', () => {
  const imported = normalizeImportedGit({
    auto_push: true,
    skip_tls_verify: true
  });
  assert.equal(imported.auto_push, true);
  assert.equal(imported.skip_tls_verify, true);
});

test('omitted auto_push uses documented default; explicit false stays false', () => {
  const omitted = normalizeImportedGit({ token: 'glpat-LEGACY' });
  assert.equal(omitted.auto_push, true, 'omitted auto_push follows GIT_FORM_DEFAULTS');
  assert.equal(omitted.skip_tls_verify, true, 'omitted skip_tls_verify stays legacy skip');

  const emptyGit = normalizeImportedGit({});
  assert.equal(emptyGit.auto_push, true);
  assert.equal(emptyGit.skip_tls_verify, true);

  const missingSection = normalizeImportedGit(undefined);
  assert.equal(missingSection.auto_push, true);
  assert.equal(missingSection.skip_tls_verify, true);

  const explicitOff = normalizeImportedGit({ auto_push: false });
  assert.equal(explicitOff.auto_push, false);
});

test('bootstrap normalize fills omitted to blank-form defaults without coercing false', () => {
  const filled = normalizeBootstrapGit({});
  assert.equal(filled.auto_push, true);
  assert.equal(filled.skip_tls_verify, true);

  const kept = normalizeBootstrapGit({ auto_push: false, skip_tls_verify: false });
  assert.equal(kept.auto_push, false);
  assert.equal(kept.skip_tls_verify, false);
});

test('resolve helpers never coerce boolean false', () => {
  assert.equal(resolveGitAutoPush(false, { omittedPushes: true }), false);
  assert.equal(resolveGitSkipTls(false, { omittedSkips: true }), false);
  assert.equal(resolveGitAutoPush(undefined, { omittedPushes: false }), false);
  assert.equal(resolveGitAutoPush(undefined, { omittedPushes: true }), true);
  assert.equal(resolveGitSkipTls(undefined, { omittedSkips: false }), false);
  assert.equal(resolveGitSkipTls(undefined, { omittedSkips: true }), true);
});

test('run gate uses === true so false keeps push off', () => {
  const enable = (autoPush) => autoPush === true;
  assert.equal(enable(true), true);
  assert.equal(enable(false), false);
  assert.equal(enable(undefined), false);
  assert.match(serverSrc, /data\?\.git\?\.auto_push === true/);
  assert.equal(appSrc.includes('data.git.skip_tls_verify !== false'), false);
  assert.equal(appSrc.includes('data?.git?.skip_tls_verify !== false'), false);
});
