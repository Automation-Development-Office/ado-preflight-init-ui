/**
 * Workflow-scoped Contoller API authentication contract.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AAP_AUTH_WORKFLOW,
  aapAdminAuthAlternativeAllowed,
  aapAdminCredentialsPresent,
  aapControllerAuthConfigured,
  aapControllerAuthMissingLabel,
  aapPingRequiresOauthToken,
  hasConfiguredAapSecret,
  preserveAapAdminCredentialsOnHide,
  resolveAapAuthWorkflow,
  shouldShowAapAdminCredentials
} from '../src/aapControllerAuth.mjs';
import { listRequiredSecretGaps } from '../src/preflightSecrets.mjs';
import { wizardPlatformConfigGaps } from '../src/wizardArchitecture.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const appSrc = readFileSync(path.join(root, '../src/App.jsx'), 'utf8');

test('OAuth token alone satisfies Contoller auth for every AAP workflow', () => {
  assert.equal(aapControllerAuthConfigured({ oauth_token: 'tok', admin_password: '' }), true);
  assert.equal(
    aapControllerAuthConfigured(
      { oauth_token: 'tok', admin_password: '' },
      { workflow: AAP_AUTH_WORKFLOW.NORMAL_AAP }
    ),
    true
  );
  assert.equal(hasConfiguredAapSecret('tok'), true);
  assert.equal(hasConfiguredAapSecret('[redacted]'), false);
});

test('admin password alone satisfies Configure AAP but not normal wizard', () => {
  const adminOnly = { oauth_token: '', admin_password: 'admin-pass' };
  assert.equal(
    aapControllerAuthConfigured(adminOnly, { workflow: AAP_AUTH_WORKFLOW.CONFIGURE_AAP }),
    true
  );
  assert.equal(
    aapControllerAuthConfigured(adminOnly, { workflow: AAP_AUTH_WORKFLOW.NORMAL_AAP }),
    false,
    'hidden/saved admin credentials must not satisfy normal wizard Using AAP'
  );
  assert.equal(
    aapControllerAuthConfigured(adminOnly, { workflow: AAP_AUTH_WORKFLOW.INSTALL_AAP }),
    true
  );
});

test('resolveAapAuthWorkflow prefers run_scope entry over payload flags', () => {
  assert.equal(
    resolveAapAuthWorkflow({
      data: { aap: { enabled: true } },
      runScope: { mode: 'quick-only', entry: 'configure-aap' }
    }),
    AAP_AUTH_WORKFLOW.CONFIGURE_AAP
  );
  assert.equal(
    resolveAapAuthWorkflow({
      data: { aap: { enabled: true }, pre_installs: { install_aap: true } }
    }),
    AAP_AUTH_WORKFLOW.INSTALL_AAP
  );
  assert.equal(
    resolveAapAuthWorkflow({ data: { aap: { enabled: false } } }),
    AAP_AUTH_WORKFLOW.WITHOUT_AAP
  );
  assert.equal(
    resolveAapAuthWorkflow({ data: { aap: { enabled: true } } }),
    AAP_AUTH_WORKFLOW.NORMAL_AAP
  );
});

test('normal wizard secret gaps require OAuth; admin-only is rejected', () => {
  const adminOnly = {
    aap: {
      enabled: true,
      hostname: 'https://aap.example',
      organization: 'DEV',
      vault_password: 'vault',
      admin_password: 'admin-pass',
      oauth_token: ''
    },
    git: { auto_push: false }
  };
  const gaps = listRequiredSecretGaps(adminOnly, { preferredOperation: null });
  assert.ok(gaps.some((g) => g.path === 'aap.oauth_token'));
  assert.equal(
    aapControllerAuthMissingLabel(AAP_AUTH_WORKFLOW.NORMAL_AAP),
    'AAP OAuth token'
  );
});

test('configure-aap secret gaps accept admin OR OAuth', () => {
  const adminOnly = {
    aap: {
      enabled: true,
      hostname: 'https://aap.example',
      organization: 'DEV',
      vault_password: 'vault',
      admin_password: 'admin-pass',
      oauth_token: ''
    },
    git: { auto_push: false }
  };
  const gaps = listRequiredSecretGaps(adminOnly, { preferredOperation: 'configure-aap' });
  assert.equal(gaps.some((g) => g.path === 'aap.oauth_token'), false);
});

test('without AAP requires neither Contoller auth method', () => {
  const without = {
    aap: { enabled: false, vault_password: 'vault' },
    git: { auto_push: false }
  };
  const gaps = listRequiredSecretGaps(without, { preferredOperation: null });
  assert.equal(gaps.some((g) => g.path === 'aap.oauth_token'), false);
  assert.equal(gaps.some((g) => g.path === 'aap.admin_password'), false);
  assert.equal(
    wizardPlatformConfigGaps({ aap: { enabled: false, vault_password: 'vault' } }).includes('AAP OAuth token'),
    false
  );
});

test('platform config gaps require OAuth for normal wizard', () => {
  const gaps = wizardPlatformConfigGaps({
    aap: {
      enabled: true,
      hostname: 'https://aap.example',
      organization: 'DEV',
      vault_password: 'vault',
      admin_password: 'admin-pass',
      oauth_token: ''
    }
  }, { aapAuthWorkflow: 'normal-aap' });
  assert.ok(gaps.includes('AAP OAuth token'));
  assert.equal(gaps.includes('Admin password or OAuth token'), false);
});

test('token and admin credentials coexist without overwriting', () => {
  const both = {
    oauth_token: 'tok',
    admin_username: 'admin',
    admin_password: 'admin-pass'
  };
  assert.equal(aapControllerAuthConfigured(both, { workflow: AAP_AUTH_WORKFLOW.NORMAL_AAP }), true);
  assert.equal(aapAdminCredentialsPresent(both), true);
  const hidden = preserveAapAdminCredentialsOnHide(both);
  assert.equal(hidden.oauth_token, 'tok');
  assert.equal(hidden.admin_username, 'admin');
  assert.equal(hidden.admin_password, 'admin-pass');
});

test('admin checkbox helpers and App wiring preserve Configure AAP alternative', () => {
  assert.equal(
    shouldShowAapAdminCredentials({ admin_username: 'admin', admin_password: 'x' }),
    true
  );
  assert.equal(aapAdminAuthAlternativeAllowed(AAP_AUTH_WORKFLOW.CONFIGURE_AAP), true);
  assert.equal(aapAdminAuthAlternativeAllowed(AAP_AUTH_WORKFLOW.NORMAL_AAP), false);
  assert.equal(aapPingRequiresOauthToken(AAP_AUTH_WORKFLOW.NORMAL_AAP), true);
  assert.equal(aapPingRequiresOauthToken(AAP_AUTH_WORKFLOW.CONFIGURE_AAP), false);
  assert.match(appSrc, /authMode: 'platform'/);
  assert.match(appSrc, /authMode: 'configure-aap'/);
  assert.match(appSrc, /aap-admin-preserved-note/);
  assert.match(appSrc, /require_oauth: oauthOnly === true/);
  assert.equal(appSrc.includes('name="aap-auth-method"'), false);
});
