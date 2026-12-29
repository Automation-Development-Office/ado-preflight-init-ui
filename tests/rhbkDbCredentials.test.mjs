import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ensureRhbkDbCredentialDefaults,
  rhbkDbCredentialStatus,
  rhbkDbPasswordReviewSummary,
  rhbkIsInstalling
} from '../src/rhbkDbCredentials.mjs';
import { componentReadiness } from '../src/componentReadiness.mjs';
import { buildReviewModel } from '../src/reviewModel.mjs';
import { scrubPreflightPayload, stripSecretsForBrowserPersistence } from '../src/preflightSecrets.mjs';

function installPayload(overrides = {}) {
  return {
    components: ['openshift'],
    component_apps: { openshift: ['rhbk'] },
    component_options: { rhbk: ['install'] },
    component_config: {
      rhbk: {
        admin_password: 'Chosen-admin-1',
        db_password: '',
        db_user: 'keycloak',
        ...overrides
      }
    }
  };
}

test('fresh install with only admin password is Ready (DB auto-managed)', () => {
  const data = installPayload();
  const r = componentReadiness('rhbk', data, { selected: true });
  assert.equal(r.status, 'ready');
  assert.ok(!r.missing.includes('Database password'));
  assert.equal(rhbkDbCredentialStatus(data).mode, 'auto');
  assert.equal(rhbkDbCredentialStatus(data).reviewLabel, 'Automatically managed');
});

test('custom database password is marked Custom in Review, never plaintext', () => {
  const data = installPayload({ db_password: 'Chosen-db-custom-1' });
  assert.equal(rhbkDbCredentialStatus(data).mode, 'custom');
  const review = buildReviewModel({ data });
  const item = review.items.find((row) => row.id === 'rhbk');
  assert.ok(item, 'rhbk review item');
  assert.match(item.configSummary, /db_password: Custom \(set\)/);
  assert.ok(!item.configSummary.includes('Chosen-db-custom-1'));
});

test('Install + Realm still requires admin password only', () => {
  const data = installPayload();
  data.component_options.rhbk = ['install', 'realm'];
  data.component_config.rhbk.realm = 'myrealm';
  assert.equal(rhbkIsInstalling(data), true);
  assert.equal(componentReadiness('rhbk', data, { selected: true }).status, 'ready');

  data.component_config.rhbk.admin_password = '';
  assert.equal(componentReadiness('rhbk', data, { selected: true }).status, 'needs');
});

test('realm-only does not require database password', () => {
  const data = {
    components: ['openshift'],
    component_apps: { openshift: ['rhbk'] },
    component_options: { rhbk: ['realm'] },
    component_config: {
      rhbk: { admin_password: 'Chosen-admin-1', realm: 'myrealm', db_password: '' }
    }
  };
  assert.equal(rhbkIsInstalling(data), false);
  assert.equal(rhbkDbCredentialStatus(data).mode, 'n/a');
  assert.equal(rhbkDbPasswordReviewSummary(data), null);
});

test('browser persistence and scrubbed export never keep plaintext db_password', () => {
  const live = installPayload({ db_password: 'Chosen-db-custom-1' });
  const stripped = stripSecretsForBrowserPersistence(live);
  assert.equal(stripped.component_config.rhbk.db_password, '');
  const scrubbed = scrubPreflightPayload(live);
  assert.equal(scrubbed.component_config.rhbk.db_password, '[redacted]');
});

test('ensureRhbkDbCredentialDefaults fills contract keys without inventing a password', () => {
  const out = ensureRhbkDbCredentialDefaults({});
  assert.equal(out.db_password, '');
  assert.equal(out.db_user, 'keycloak');
  assert.equal(out.postgres_storage_size, '');
});

test('new session / restart with blank DB password stays Automatically managed after admin change', () => {
  const restarted = installPayload({ admin_password: 'Brand-new-admin-password', db_password: '' });
  assert.equal(rhbkDbCredentialStatus(restarted).mode, 'auto');
  assert.equal(componentReadiness('rhbk', restarted, { selected: true }).status, 'ready');
  // Changing admin never invents a DB password requirement.
  assert.ok(!componentReadiness('rhbk', restarted, { selected: true }).missing.includes('Database password'));
});

test('Using AAP and Without AAP share the same RHBK DB credential contract', () => {
  const withoutAap = installPayload();
  withoutAap.aap = { enabled: false };
  const usingAap = installPayload();
  usingAap.aap = { enabled: true, oauth_token: 'x', vault_password: 'y' };
  assert.deepEqual(rhbkDbCredentialStatus(withoutAap), rhbkDbCredentialStatus(usingAap));
  assert.equal(
    componentReadiness('rhbk', withoutAap, { selected: true }).status,
    componentReadiness('rhbk', usingAap, { selected: true }).status
  );
});
