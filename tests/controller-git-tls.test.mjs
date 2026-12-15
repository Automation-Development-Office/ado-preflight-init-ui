/**
 * P0-A: Preflight Git TLS vs Controller Git TLS independence.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GIT_FORM_DEFAULTS,
  applyImportedGitFlags,
  controllerGitTlsStage,
  resolveControllerGitSkipTls
} from '../git-tls.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const adoRoot = path.join(root, '../../ado');

test('Controller Git TLS defaults false and is never inherited from Preflight skip TLS', () => {
  assert.equal(GIT_FORM_DEFAULTS.controller_skip_tls_verify, false);
  assert.equal(GIT_FORM_DEFAULTS.skip_tls_verify, true);
  assert.equal(resolveControllerGitSkipTls(true), true);
  assert.equal(resolveControllerGitSkipTls(false), false);
  assert.equal(resolveControllerGitSkipTls(undefined), false);
  assert.equal(resolveControllerGitSkipTls(null), false);
  assert.equal(resolveControllerGitSkipTls('true'), false);
});

test('legacy import with Preflight skip TLS on leaves Controller bypass off', () => {
  const imported = applyImportedGitFlags(
    { auto_push: true, skip_tls_verify: true },
    { auto_push: true, skip_tls_verify: true }
  );
  assert.equal(imported.skip_tls_verify, true);
  assert.equal(imported.controller_skip_tls_verify, false);

  const omitted = applyImportedGitFlags({}, {});
  assert.equal(omitted.controller_skip_tls_verify, false);

  const explicit = applyImportedGitFlags(
    { controller_skip_tls_verify: true },
    { controller_skip_tls_verify: true }
  );
  assert.equal(explicit.controller_skip_tls_verify, true);
});

test('controllerGitTlsStage labels Contoller-wide scope', () => {
  assert.match(controllerGitTlsStage(true).label, /Controller-wide/);
  assert.match(controllerGitTlsStage(false).label, /verification enabled/);
});

test('collection emits controller git skip only from git.controller_skip_tls_verify', () => {
  const tpl = readFileSync(
    path.join(adoRoot, 'roles/bootstrap_generate_env_vars/templates/aap_config_vars.yml.j2'),
    'utf8'
  );
  assert.match(tpl, /preflight_git\.controller_skip_tls_verify/);
  assert.match(tpl, /bootstrap_controller_git_skip_tls_verify/);
  // Must not wire Controller bypass from Preflight git.skip_tls_verify.
  assert.equal(/bootstrap_controller_git_skip_tls_verify:.*skip_tls_verify/.test(tpl), false);
  assert.equal(/\|\s*default\(preflight_git\.skip_tls_verify/.test(tpl), false);

  const defaults = readFileSync(
    path.join(adoRoot, 'roles/bootstrap_controller/defaults/main.yml'),
    'utf8'
  );
  assert.match(defaults, /bootstrap_controller_git_skip_tls_verify:\s*false/);

  const tasks = readFileSync(
    path.join(adoRoot, 'roles/bootstrap_controller/tasks/controller_git_tls_env.yml'),
    'utf8'
  );
  assert.match(tasks, /AWX_TASK_ENV/);
  assert.match(tasks, /GIT_SSL_NO_VERIFY/);
  assert.match(tasks, /combine/);
  assert.match(tasks, /bundle_cacert_secret/);

  const sync = readFileSync(
    path.join(adoRoot, 'roles/bootstrap_controller/tasks/sync_controller_projects_before_templates.yml'),
    'utf8'
  );
  assert.match(sync, /controller_git_tls_env\.yml/);
  assert.match(sync, /bootstrap_controller_project_sync_ssl_failure/);
  assert.equal(sync.includes('project_sync_timeout in preflight JSON (default 600).'), true);
});

test('App and server keep Preflight and Controller Git TLS independent', () => {
  const appSrc = readFileSync(path.join(root, '../src/App.jsx'), 'utf8');
  assert.match(appSrc, /git-controller-skip-tls-verify/);
  assert.match(appSrc, /controller_skip_tls_verify/);
  assert.match(appSrc, /Controller-wide/);

  const serverSrc = readFileSync(path.join(root, '../server.js'), 'utf8');
  assert.match(serverSrc, /controller_skip_tls_verify === true/);
  assert.match(serverSrc, /bootstrap_controller_git_skip_tls_verify=/);
  assert.match(serverSrc, /git_controller_skip_tls_verify/);
});
