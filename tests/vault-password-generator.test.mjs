import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  VAULT_PASSWORD_BYTES,
  VAULT_PASSWORD_HELP,
  VAULT_PASSWORD_REPLACE_CONFIRM,
  base64Encode,
  generateVaultPassword,
  replaceVaultPassword
} from '../src/vaultPasswordGenerator.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = rel => readFileSync(join(root, rel), 'utf8');

test('48 random bytes become a 64-character Base64 password, like openssl rand -base64 48', () => {
  assert.equal(VAULT_PASSWORD_BYTES, 48);
  const password = generateVaultPassword(webcrypto);
  assert.equal(password.length, 64);
  assert.match(password, /^[A-Za-z0-9+/]{64}$/); // 48 bytes need no '=' padding
  assert.equal(Buffer.from(password, 'base64').length, 48);
});

test('the Base64 encoder matches Node for every length, including padding', () => {
  for (let length = 0; length <= 64; length += 1) {
    const bytes = randomBytes(length);
    assert.equal(base64Encode(bytes), bytes.toString('base64'), `length ${length}`);
  }
  assert.equal(base64Encode(Uint8Array.of(0, 0, 0)), 'AAAA');
  assert.equal(base64Encode(Uint8Array.of(255, 255, 255)), '////');
});

test('randomness comes from crypto.getRandomValues for 48 bytes, never Math.random', () => {
  const calls = [];
  const fake = {
    getRandomValues(array) {
      calls.push(array.length);
      array.fill(0xab);
      return array;
    }
  };
  const realRandom = Math.random;
  Math.random = () => { throw new Error('Math.random must not be used'); };
  try {
    const password = generateVaultPassword(fake);
    assert.deepEqual(calls, [48]);
    assert.equal(password, Buffer.alloc(48, 0xab).toString('base64'));
  } finally {
    Math.random = realRandom;
  }
  assert.doesNotMatch(read('src/vaultPasswordGenerator.mjs').replace(/\/\/.*$/gm, ''), /Math\.random/);
});

test('passwords differ on every call', () => {
  const seen = new Set(Array.from({ length: 50 }, () => generateVaultPassword(webcrypto)));
  assert.equal(seen.size, 50);
});

test('a browser without Web Crypto gets a clear error instead of a weak password', () => {
  assert.throws(() => generateVaultPassword({}), /secure random/);
  assert.throws(() => generateVaultPassword(null), /secure random/);
  const outcome = replaceVaultPassword({ current: '', generate: () => generateVaultPassword({}), confirm: () => true });
  assert.equal(outcome.replaced, false);
  assert.match(outcome.error, /secure random/);
});

// A minimal stand-in for the form: `set` writes the same path Bootstrap and Ansible Vault read.
function form(initial) {
  const data = { aap: { vault_password: initial } };
  return { data, set: (path, value) => { assert.equal(path, 'aap.vault_password'); data.aap.vault_password = value; } };
}

test('an empty field is filled without asking; the value lands in the field state', () => {
  const state = form('');
  let asked = 0;
  const outcome = replaceVaultPassword({
    current: state.data.aap.vault_password,
    generate: () => generateVaultPassword(webcrypto),
    confirm: () => { asked += 1; return true; }
  });
  assert.equal(asked, 0);
  assert.equal(outcome.replaced, true);
  state.set('aap.vault_password', outcome.password);
  assert.equal(state.data.aap.vault_password.length, 64);
});

test('an existing password is kept unless the user confirms replacement', () => {
  const state = form('existing-password');
  const messages = [];
  const declined = replaceVaultPassword({
    current: state.data.aap.vault_password,
    generate: () => 'generated',
    confirm: message => { messages.push(message); return false; }
  });
  assert.deepEqual(declined, { replaced: false });
  assert.equal(state.data.aap.vault_password, 'existing-password');
  assert.equal(messages.length, 1);
  assert.match(messages[0], /Files already encrypted/);

  const accepted = replaceVaultPassword({ current: 'existing-password', generate: () => 'generated', confirm: () => true });
  assert.deepEqual(accepted, { replaced: true, password: 'generated' });
  // Whitespace-only counts as empty.
  let asked = false;
  replaceVaultPassword({ current: '   ', generate: () => 'x', confirm: () => { asked = true; return true; } });
  assert.equal(asked, false);
});

test('the confirmation warns that earlier encrypted files need the old password', () => {
  assert.match(VAULT_PASSWORD_REPLACE_CONFIRM, /current password to decrypt/);
});

test('Automation Security wiring: Generate beside Show/Hide, same state, masked, no leaks', () => {
  const app = read('src/App.jsx');
  const section = app.slice(app.indexOf('id="ado-setup-security"'), app.indexOf('TLS / Certificate Verification'));
  assert.match(section, /placeholder="Required password"/);
  assert.match(section, /Required\.\s*<\/div>/);
  assert.match(section, /toggleSecretRevealed\('vault', setShowVaultPassword, showVaultPassword\)/);
  assert.match(section, /showVaultPassword \? 'Hide' : 'Show'/);
  assert.match(section, /onClick=\{generateVaultPasswordClick\}[\s\S]*Generate/);
  assert.match(section, /\{VAULT_PASSWORD_HELP\}/);
  assert.ok(section.indexOf("'Hide' : 'Show'") < section.indexOf('Generate'), 'Generate sits after Show/Hide');
  assert.match(section, /type=\{showVaultPassword \? 'text' : 'password'\}/);

  const handler = app.slice(app.indexOf('const generateVaultPasswordClick'), app.indexOf('const [revealedSecretPaths'));
  assert.match(handler, /replaceVaultPassword\(\{\s*current: data\.aap\.vault_password/);
  assert.match(handler, /await askConfirm\(\{[\s\S]*VAULT_PASSWORD_REPLACE_CONFIRM/, 'replace asks in-page, not window.confirm');
  assert.doesNotMatch(handler, /window\.confirm/);
  assert.match(handler, /set\('aap\.vault_password', outcome\.password\)/);
  assert.match(handler, /setSecretRevealed\('vault', setShowVaultPassword, false\)/, 'generated value stays masked');
  assert.doesNotMatch(handler, /console\.|fetch\(|localStorage|sessionStorage|navigator\.clipboard/);
  assert.match(app, /VAULT_PASSWORD_HELP/);
  assert.equal(VAULT_PASSWORD_HELP, 'Generate a secure password or enter your own. The password is required for Ansible Vault encryption.');
});

test('the generator module never touches storage, network, logs or Git files', () => {
  const source = read('src/vaultPasswordGenerator.mjs').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(source, /console\.|fetch\(|localStorage|sessionStorage|XMLHttpRequest|\.vault[_-]pass|writeFile/);
});

test('the Vault credential name field is unchanged', () => {
  const app = read('src/App.jsx');
  assert.match(app, /<FormGroup label="Vault credential name" isRequired>\s*<TextInput\s*value=\{data\.aap\.vault_credential_name\}/);
});
