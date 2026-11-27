import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Policy: no real hardcoded credentials in Preflight Init source. Synthetic placeholders are
// allowed in documentation, example JSON and isolated test fixtures. Operational code takes a
// credential from the form, the Vault, or generates one; it never falls back to a shipped value.

const root = fileURLToPath(new URL('..', import.meta.url));

// Fallbacks earlier ADO versions shipped. They must not come back as defaults.
const BANNED_LITERALS = [
  'redhat123', 'quaypass', 'changeme-secret-key', 'changeme-backend-secret',
  'changeme-db', 'change-me-db', 'testpassword', 'knuckle', 'StrongAdminPassword123'
];
const TOKEN_PATTERNS = {
  'github-token': /\bgh[pousr]_[A-Za-z0-9]{30,}\b/,
  'gitlab-token': /\bglpat-[A-Za-z0-9_-]{16,}\b/,
  'slack-token': /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/,
  'aws-access-key': /\bAKIA[0-9A-Z]{16}\b/,
  'openshift-token': /\bsha256~[A-Za-z0-9_-]{30,}\b/,
  'private-key': /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/,
  jwt: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/
};
const FORBIDDEN_FILE = [/(^|\/)(\.vault[_-]?pass|vault[_-]pass)[^/]*$/i, /(^|\/)ado-preflight-[^/]*\.json$/, /(^|\/)(id_rsa|id_ed25519)$/];
// A token-shaped string that says it is simulated or a regression fixture is not a credential.
const SYNTHETIC_MATCH = /simulation|regression|do-not|fake|example|dummy|synthetic|placeholder|not-secret/i;
const SKIP_PREFIXES = ['tests/', 'node_modules/', 'dist/', 'CHANGELOG.md', 'public/assistant-knowledge.json'];
const TEXT = /\.(mjs|js|jsx|ts|tsx|json|ya?ml|md|sh|py|j2|html|css|txt)$/i;

function sourceFiles() {
  const listed = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8' });
  const names = listed.status === 0
    ? listed.stdout.split('\0').filter(Boolean)
    : [];
  assert.ok(names.length > 0, 'git file list is empty; run the test inside the repository');
  return names.filter(name => fs.existsSync(path.join(root, name)) && !SKIP_PREFIXES.some(p => name.startsWith(p)));
}

test('no retired fallback password appears in Preflight source', () => {
  const hits = [];
  for (const name of sourceFiles().filter(n => TEXT.test(n))) {
    const text = fs.readFileSync(path.join(root, name), 'utf8');
    for (const literal of BANNED_LITERALS) if (text.includes(literal)) hits.push(`${name}: ${literal}`);
  }
  assert.deepEqual(hits, []);
});

test('no token or private key pattern appears in Preflight source', () => {
  const hits = [];
  for (const name of sourceFiles().filter(n => TEXT.test(n))) {
    const text = fs.readFileSync(path.join(root, name), 'utf8');
    for (const [label, pattern] of Object.entries(TOKEN_PATTERNS)) {
      const found = text.match(new RegExp(pattern.source, 'g')) || [];
      if (found.some(value => !SYNTHETIC_MATCH.test(value))) hits.push(`${name}: ${label}`);
    }
  }
  assert.deepEqual(hits, []);
});

test('no vault password file or plaintext preflight export is part of the source tree', () => {
  const hits = sourceFiles().filter(name => FORBIDDEN_FILE.some(re => re.test(name)) && !name.startsWith('examples/'));
  assert.deepEqual(hits, []);
});

test('example preflight JSON carries placeholders, not credentials', () => {
  const secretKey = /(password|passwd|token|secret|api[_-]?key|credential)s?$/i;
  const bad = [];
  const walk = (node, trail, file) => {
    if (Array.isArray(node)) return node.forEach((v, i) => walk(v, `${trail}[${i}]`, file));
    if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) {
        if (typeof v === 'string' && secretKey.test(k) && v.trim()
          && !/CHANGE_ME|REPLACE|SYNTHETIC|synthetic|example|placeholder|<[^>]+>|\{\{|\$\{|\[redacted\]/i.test(v)) {
          bad.push(`${file}: ${trail}.${k}`);
        }
        walk(v, `${trail}.${k}`, file);
      }
    }
  };
  for (const name of sourceFiles().filter(n => /^examples\/.*\.json$/.test(n))) {
    walk(JSON.parse(fs.readFileSync(path.join(root, name), 'utf8')), '', name);
  }
  assert.deepEqual(bad, []);
});
