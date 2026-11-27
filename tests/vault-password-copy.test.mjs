import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = rel => readFileSync(join(root, rel), 'utf8');

test('vault password field says only "Required password" and never names a default', () => {
  const app = read('src/App.jsx');
  assert.match(app, /placeholder="Required password"/);
  assert.doesNotMatch(app, /redhat123/);
  assert.doesNotMatch(read('server.js'), /redhat123/);
});

test('the Preflight repo ignores every Vault password spelling and plaintext preflight JSON', () => {
  const ignore = read('.gitignore').split('\n');
  for (const line of ['.vault_pass', '.vault_pass.*', '.vault-pass', '.vault-pass.*']) {
    assert.ok(ignore.includes(line), line);
  }
  const server = read('server.js');
  // The server adds these to every generated repo and drops them from the index before a push.
  assert.match(server, /'\.vault_pass',\s*\n\s*'\.vault_pass\.\*',\s*\n\s*'\.vault-pass',\s*\n\s*'\.vault-pass\.\*'/);
  assert.match(server, /git ls-files -z -- 'ado-preflight-\*\.json' 'tmp-ado-preflight-\*\.json' 'ado-extra-vars\.json' '\.vault_pass'/);
});
