import test from 'node:test';
import assert from 'node:assert/strict';
import {
  encryptPreflightJson,
  decryptPreflightJson,
  isAnsibleVaultCiphertext,
  looksLikePreflightJson,
  suggestedVaultJsonFilename
} from '../src/preflightVaultJson.mjs';

const sample = {
  environment: 'dev',
  aap: {
    organization: 'DEV',
    oauth_token: 'token-plain-abc',
    vault_password: 'vault-from-form'
  },
  git: { url: 'https://example.invalid/repo.git', token: 'git-token-xyz' },
  components: ['openshift'],
  component_apps: { openshift: ['grafana'] }
};

test('looksLikePreflightJson and suggested filename', () => {
  assert.equal(looksLikePreflightJson(sample), true);
  assert.equal(looksLikePreflightJson({ foo: 1 }), false);
  assert.equal(suggestedVaultJsonFilename({ environment: 'dev' }), 'ado-preflight-dev.vault.json');
  assert.match(suggestedVaultJsonFilename({ basename: 'ado-preflight-dev-bootstrap-20260101' }), /\.vault\.json$/);
});

test('encrypt → decrypt round-trip preserves credentials', async () => {
  const password = 'unit-test-vault-pass-1';
  const { ciphertext, bytes } = await encryptPreflightJson(sample, password);
  assert.ok(bytes > 0);
  assert.equal(isAnsibleVaultCiphertext(ciphertext), true);
  assert.doesNotMatch(ciphertext, /token-plain-abc/);
  assert.doesNotMatch(ciphertext, /git-token-xyz/);

  const { payload } = await decryptPreflightJson(ciphertext, password);
  assert.equal(payload.environment, 'dev');
  assert.equal(payload.aap.oauth_token, 'token-plain-abc');
  assert.equal(payload.git.token, 'git-token-xyz');
  assert.deepEqual(payload.component_apps.openshift, ['grafana']);
});

test('wrong password fails without applying payload', async () => {
  const { ciphertext } = await encryptPreflightJson(sample, 'correct-pass');
  await assert.rejects(
    () => decryptPreflightJson(ciphertext, 'wrong-pass'),
    (err) => {
      assert.match(String(err.message), /Incorrect Vault password|corrupt|ansible-vault failed/i);
      assert.equal(err.code, 'VAULT_DECRYPT_FAILED');
      return true;
    }
  );
});

test('empty password rejected; invalid ciphertext rejected', async () => {
  await assert.rejects(
    () => encryptPreflightJson(sample, ''),
    (err) => err.code === 'VAULT_PASSWORD_REQUIRED'
  );
  await assert.rejects(
    () => decryptPreflightJson('not a vault file', 'x'),
    (err) => err.code === 'NOT_VAULT'
  );
  await assert.rejects(
    () => decryptPreflightJson('', 'x'),
    (err) => err.code === 'EMPTY_CIPHERTEXT'
  );
});

test('decrypted non-preflight JSON is rejected', async () => {
  const { ciphertext } = await encryptPreflightJson({ hello: 'world' }, 'pass');
  // encrypt allows any object; decrypt must reject non-preflight shape
  await assert.rejects(
    () => decryptPreflightJson(ciphertext, 'pass'),
    (err) => err.code === 'INVALID_PREFLIGHT'
  );
});
