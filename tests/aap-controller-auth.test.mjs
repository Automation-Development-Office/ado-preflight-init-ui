/**
 * Configure AAP → General Contoller API authentication UX helpers.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  aapAdminCredentialsPresent,
  aapControllerAuthConfigured,
  aapControllerAuthMissingLabel,
  hasConfiguredAapSecret,
  preserveAapAdminCredentialsOnHide,
  shouldShowAapAdminCredentials
} from '../src/aapControllerAuth.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const appSrc = readFileSync(path.join(root, '../src/App.jsx'), 'utf8');

test('OAuth token alone satisfies Contoller auth', () => {
  assert.equal(aapControllerAuthConfigured({ oauth_token: 'tok', admin_password: '' }), true);
  assert.equal(hasConfiguredAapSecret('tok'), true);
  assert.equal(hasConfiguredAapSecret('[redacted]'), false);
  assert.equal(hasConfiguredAapSecret(''), false);
});

test('admin password alone still satisfies Contoller auth (backward compatible)', () => {
  assert.equal(
    aapControllerAuthConfigured({ oauth_token: '', admin_password: 'admin-pass' }),
    true
  );
  assert.equal(
    aapControllerAuthConfigured({ oauth_token: '', admin_password: '' }),
    false
  );
});

test('token and admin credentials coexist without overwriting', () => {
  const both = {
    oauth_token: 'tok',
    admin_username: 'admin',
    admin_password: 'admin-pass'
  };
  assert.equal(aapControllerAuthConfigured(both), true);
  assert.equal(aapAdminCredentialsPresent(both), true);
  const hidden = preserveAapAdminCredentialsOnHide(both);
  assert.equal(hidden.oauth_token, 'tok');
  assert.equal(hidden.admin_username, 'admin');
  assert.equal(hidden.admin_password, 'admin-pass');
});

test('admin checkbox defaults from imported admin fields; hide does not clear', () => {
  assert.equal(
    shouldShowAapAdminCredentials({ admin_username: 'admin', admin_password: 'x' }),
    true
  );
  assert.equal(
    shouldShowAapAdminCredentials({ oauth_token: 'tok', admin_username: '', admin_password: '' }),
    false
  );
  assert.equal(
    shouldShowAapAdminCredentials({ admin_password: 'x' }, false),
    false,
    'explicit hide wins without deleting stored values'
  );
  assert.equal(
    shouldShowAapAdminCredentials({ admin_password: '' }, true),
    true
  );
});

test('App removes mutually exclusive auth radios and prefers token + optional admin', () => {
  assert.match(appSrc, /Also configure administrator login credentials/);
  assert.match(appSrc, /aapHelp\.oauthToken/);
  assert.match(appSrc, /labelWithHelp\('OAuth token'/);
  assert.match(appSrc, /id="aap-also-admin-credentials"/);
  assert.equal(appSrc.includes('name="aap-auth-method"'), false);
  assert.equal(appSrc.includes('Authentication method'), false);
  assert.match(appSrc, /setShowAapAdminCredentials\(aapAdminCredentialsPresent/);
  assert.match(
    appSrc,
    /do not automatically authenticate Automation Hub, Galaxy/
  );
  assert.equal(aapControllerAuthMissingLabel(), 'Admin password or OAuth token');
});
