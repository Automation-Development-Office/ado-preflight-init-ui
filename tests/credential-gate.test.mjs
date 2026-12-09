import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ALLOW_FILE,
  EXIT_FINDINGS,
  blobReader,
  indexEntries,
  parseAllowList,
  scanEntries,
  scanRepo
} from '../src/credentialGate.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const CLI = path.join(root, 'src/credentialGateCli.mjs');
const HOOK = path.join(root, '.githooks/pre-push');
const PY_GATE = path.join(root, '..', 'ado/roles/bootstrap_generate_playbook_repo/files/ado_credential_gate.py');

// Invented. Looks real to the gate (long, mixed case, digits, no "fake" words).
const REAL_LOOKING = 'Zq8Lm4Xv2Rt9Kd5Wn7Bc3Hy6';
const REAL_PAT = `ghp_${'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'}`;
const CIPHER = '$ANSIBLE_VAULT;1.1;AES256\n6162636465666768696a6b6c6d6e6f70\n';

const git = (repo, ...args) => {
  const done = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
  assert.equal(done.status, 0, done.stderr);
  return done.stdout;
};

function makeRepo(files, { stage = true } = {}) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'cred-gate-'));
  git(repo, 'init', '-q');
  git(repo, 'config', 'user.email', 't@example.invalid');
  git(repo, 'config', 'user.name', 'Test');
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
    fs.writeFileSync(path.join(repo, name), content);
  }
  if (stage) git(repo, 'add', '-A', '-f');
  return repo;
}

const rules = findings => new Set(findings.map(f => `${f.path}|${f.rule}`));
const scan = (repo, profile = 'repo', rev = null) => scanRepo(repo, { profile, rev }).findings;

test('Vault password files and plaintext preflight exports are always refused', () => {
  const repo = makeRepo({
    '.vault_pass': 'x\n',
    'sub/.vault-pass': 'x\n',
    'ado-preflight-dev.json': '{}\n',
    'tmp-ado-preflight-dev-filled.json': '{}\n',
    'ado-extra-vars.json': '{}\n'
  });
  assert.deepEqual(
    [...rules(scan(repo))].sort(),
    [
      '.vault_pass|forbidden-file',
      'ado-extra-vars.json|forbidden-file',
      'ado-preflight-dev.json|forbidden-file',
      'sub/.vault-pass|forbidden-file',
      'tmp-ado-preflight-dev-filled.json|forbidden-file'
    ]
  );
});

test('Ansible Vault ciphertext and *.json.vault.yml are allowed in Git', () => {
  const repo = makeRepo({
    'group_vars/all/dev/vault_grafana.yml': CIPHER,
    'ado-preflight-dev.json.vault.yml': CIPHER
  });
  assert.deepEqual(scan(repo), []);
});

test('literal secrets are refused and the report never contains the value', () => {
  const repo = makeRepo({
    'group_vars/all/dev/vault_app.yml': `app_admin_password: ${REAL_LOOKING}\n`,
    'data/export.json': `{"aap": {"vault_password": "${REAL_LOOKING}"}}\n`,
    'notes.txt': `token ${REAL_PAT}\n`
  });
  const cli = spawnSync(process.execPath, [CLI, '--repo', repo], { encoding: 'utf8' });
  assert.equal(cli.status, EXIT_FINDINGS);
  const output = cli.stdout + cli.stderr;
  assert.match(output, /group_vars\/all\/dev\/vault_app\.yml/);
  assert.match(output, /data\/export\.json/);
  assert.match(output, /notes\.txt/);
  assert.ok(!output.includes(REAL_LOOKING));
  assert.ok(!output.includes(REAL_PAT));
});

test('well-known weak passwords and camelCase keys are refused, not treated as markers', () => {
  for (const line of [
    'app_admin_password: changeme',
    'app_admin_password: password123',
    'userPassword: Passw0rd',
    'DATABASE_SECRET_KEY: changeme-secret-key',
    'bindCredential: hunter2hunter2'
  ]) {
    const repo = makeRepo({ 'group_vars/all/dev/vault_app.yml': `${line}\n` });
    const cli = spawnSync(process.execPath, [CLI, '--repo', repo], { encoding: 'utf8' });
    assert.equal(cli.status, EXIT_FINDINGS, line);
  }
});

test('references, vault tags and keywords pass', () => {
  const repo = makeRepo({
    'group_vars/all/dev/vars_app.yml': [
      'app_admin_password: "{{ vault_app_admin_password }}"',
      'app_token: !vault |',
      '  $ANSIBLE_VAULT;1.1;AES256',
      '  6162',
      'update_password: always',
      'bind_password: "{{ lookup(\'env\', \'BIND_PW\') }}"',
      ''
    ].join('\n')
  });
  assert.deepEqual(scan(repo), []);
});

test('synthetic fixtures stay usable: *.fixture.json, docs, test zones, fake-looking tokens', () => {
  const repo = makeRepo({
    'e2e/ado-preflight-all.fixture.json': `{"aap": {"vault_password": "${REAL_LOOKING}", "oauth_token": "${REAL_LOOKING}"}}\n`,
    'docs/example.md': 'vault_password: hunter2hunter2\n',
    'tests/data/creds.yml': 'admin_password: example-password\n',
    'notes.txt': 'token ghp_FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE0\n',
    'tests/key.txt': '-----BEGIN PRIVATE KEY-----\nDEF\n-----END PRIVATE KEY-----\n'
  });
  assert.deepEqual(scan(repo), []);
});

test('plain JSON carrying the same values is not a fixture', () => {
  const repo = makeRepo({ 'data/export.json': `{"aap": {"vault_password": "${REAL_LOOKING}"}}\n` });
  assert.ok(rules(scan(repo)).has('data/export.json|literal-secret'));
});

test('real private key blocks, test-sized key does not', () => {
  const repo = makeRepo({
    'id.pem': `-----BEGIN PRIVATE KEY-----\n${'A'.repeat(70)}\n-----END PRIVATE KEY-----\n`,
    'tests/sample.txt': '-----BEGIN PRIVATE KEY-----\nDEF\n-----END PRIVATE KEY-----\n'
  });
  assert.deepEqual([...rules(scan(repo))], ['id.pem|private-key']);
});

test('the allow list exempts reviewed content, never credential file names', () => {
  const repo = makeRepo({
    [ALLOW_FILE]: '# reviewed\ndata/export.json\n.vault_pass\n',
    'data/export.json': `{"aap": {"vault_password": "${REAL_LOOKING}"}}\n`,
    '.vault_pass': 'x\n'
  });
  assert.deepEqual([...rules(scan(repo))], ['.vault_pass|forbidden-file']);
  assert.deepEqual(parseAllowList('# c\n\na/b.json\n  c/*.yml  \n'), ['a/b.json', 'c/*.yml']);
});

test('files already tracked are refused, not only newly staged ones; lock files are skipped', () => {
  const repo = makeRepo({
    '.vault-pass': 'x\n',
    'README.md': 'hi\n',
    'package-lock.json': '{"packages": {"node_modules/react-tokens": {"token": "Zq8Lm4Xv2Rt9Kd5Wn7Bc3Hy6"}}}\n'
  });
  git(repo, 'commit', '-q', '-m', 'history');
  fs.writeFileSync(path.join(repo, 'README.md'), 'changed\n');
  git(repo, 'add', 'README.md');
  assert.deepEqual([...rules(scan(repo))], ['.vault-pass|forbidden-file']);
});

test('--rev scans the commit tree that a push would publish', () => {
  const repo = makeRepo({ '.vault_pass': 'x\n' });
  git(repo, 'commit', '-q', '-m', 'oops');
  git(repo, 'rm', '-q', '--cached', '.vault_pass');
  assert.deepEqual(scan(repo), []);
  assert.deepEqual([...rules(scan(repo, 'repo', 'HEAD'))], ['.vault_pass|forbidden-file']);
});

test('source profile checks JSON data and keys, not task code', () => {
  const repo = makeRepo({
    'roles/x/tasks/main.yml': `    bind_password: ${REAL_LOOKING}\n`,
    'roles/x/files/data.json': `{"api_token": "${REAL_LOOKING}"}\n`
  });
  assert.deepEqual([...rules(scan(repo, 'source'))], ['roles/x/files/data.json|literal-secret']);
  assert.ok(rules(scan(repo, 'repo')).has('roles/x/tasks/main.yml|literal-secret'));
});

test('Node and Python gates agree on the same repositories', { skip: !fs.existsSync(PY_GATE) }, () => {
  const repo = makeRepo({
    '.vault_pass': 'x\n',
    'ado-preflight-dev.json': '{}\n',
    'group_vars/vault_a.yml': CIPHER,
    'group_vars/vars_b.yml': `b_password: ${REAL_LOOKING}\nc_password: "{{ vault_c }}"\n`,
    'data/export.json': `{"aap": {"vault_password": "${REAL_LOOKING}"}}\n`,
    'notes.txt': `token ${REAL_PAT}\n`,
    'id.pem': `-----BEGIN PRIVATE KEY-----\n${'A'.repeat(70)}\n-----END PRIVATE KEY-----\n`,
    'e2e/x.fixture.json': `{"vault_password": "${REAL_LOOKING}"}\n`,
    'docs/a.md': 'vault_password: abcdefgh\n'
  });
  for (const profile of ['repo', 'source']) {
    const py = spawnSync('python3', [PY_GATE, '--repo', repo, '--profile', profile, '--json'], {
      encoding: 'utf8',
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' }
    });
    const pyKeys = new Set(JSON.parse(py.stdout).map(f => `${f.path}|${f.rule}`));
    assert.deepEqual(rules(scan(repo, profile)), pyKeys, `profile ${profile}`);
  }
});

// ---- the pre-push hook ----
function hookedClone(files) {
  const remote = fs.mkdtempSync(path.join(os.tmpdir(), 'cred-remote-'));
  spawnSync('git', ['init', '-q', '--bare', remote]);
  const repo = makeRepo(files, { stage: false });
  fs.mkdirSync(path.join(repo, '.githooks'));
  fs.mkdirSync(path.join(repo, 'src'));
  fs.copyFileSync(HOOK, path.join(repo, '.githooks/pre-push'));
  fs.chmodSync(path.join(repo, '.githooks/pre-push'), 0o755);
  for (const name of ['credentialGate.mjs', 'credentialGateCli.mjs', 'topologyRules.mjs']) {
    fs.copyFileSync(path.join(root, 'src', name), path.join(repo, 'src', name));
  }
  fs.writeFileSync(path.join(repo, 'package.json'), '{"type":"module"}\n');
  git(repo, 'config', 'core.hooksPath', '.githooks');
  git(repo, 'remote', 'add', 'origin', remote);
  git(repo, 'checkout', '-q', '-b', 'main');
  return { repo, remote };
}
const push = repo => spawnSync('git', ['-C', repo, 'push', 'origin', 'main'], { encoding: 'utf8' });

test('pre-push hook rejects a Vault password file, then accepts the clean tree', () => {
  const { repo, remote } = hookedClone({ 'README.md': 'hello\n', '.vault_pass': 'x\n' });
  git(repo, 'add', '-A', '-f');
  git(repo, 'commit', '-q', '-m', 'bad');
  const rejected = push(repo);
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /\.vault_pass/);
  assert.equal(git(remote, 'branch', '--list').trim(), '', 'nothing reached the remote');

  git(repo, 'rm', '-q', '--cached', '.vault_pass');
  fs.rmSync(path.join(repo, '.vault_pass'));
  git(repo, 'commit', '-q', '-m', 'clean');
  assert.equal(push(repo).status, 0);
});

test('pre-push hook fails closed when the gate cannot run', () => {
  const { repo } = hookedClone({ 'README.md': 'hello\n' });
  fs.rmSync(path.join(repo, 'src/credentialGateCli.mjs'));
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'ok');
  assert.notEqual(push(repo).status, 0);
});

// ---- server wiring ----
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');

test('commit and push go through the gate after staging and before commit', () => {
  const start = server.indexOf('async function gitCommitAndPush');
  const body = server.slice(start, server.indexOf('function redactGitArgsForLog'));
  const add = body.indexOf('git add -f --');
  const gate = body.indexOf('credentialGateCli.mjs');
  const commit = body.indexOf('git -c user.email');
  assert.ok(add > 0 && add < gate && gate < commit, 'add < gate < commit');
  assert.match(body, /exit 3/);
  assert.ok(body.indexOf('git rm -f --cached') < add, 'previously tracked secrets are dropped first');
});

test('every working tree the server prepares ignores every Vault password spelling', () => {
  const start = server.indexOf('const PREFLIGHT_SECRET_IGNORE_LINES');
  const block = server.slice(start, server.indexOf(']', start));
  for (const line of ['ado-preflight-*.json', '!ado-preflight-*.json.vault.yml', 'tmp-ado-preflight-*.json',
    'ado-extra-vars.json', '.vault_pass', '.vault_pass.*', '.vault-pass', '.vault-pass.*']) {
    assert.ok(block.includes(`'${line}'`), line);
  }
  const untrack = [...server.matchAll(/git ls-files -z -- ([^\n]+)/g)].map(m => m[1]);
  assert.equal(untrack.length, 2);
  for (const patterns of untrack) assert.match(patterns, /'\.vault-pass'.*'\.vault-pass\.\*'/);
});

test('plaintext preflight JSON is never added by a publish path', () => {
  const publish = server.slice(server.indexOf("pathsToAdd: ['.gitignore', vaultFile]") - 200,
    server.indexOf("pathsToAdd: ['.gitignore', vaultFile]") + 100);
  assert.match(publish, /pathsToAdd: \['\.gitignore', vaultFile\]/);
  assert.match(server, /vaultFile = .*\.json\.vault\.yml|\.json\.vault\.yml/);
});

// ---- this repository ----
test('Preflight Init source passes its own gate (reviewed fixtures listed in .credential-gate-allow)', () => {
  const read = blobReader(root);
  const entries = indexEntries(root).filter(e => fs.existsSync(path.join(root, e.path)));
  const allow = parseAllowList(fs.readFileSync(path.join(root, ALLOW_FILE), 'utf8'));
  const findings = scanEntries(entries, read, { allow, profile: 'source' });
  assert.deepEqual(findings, []);
  // Same file names the gate itself refuses (FORBIDDEN_NAMES): a Vault password file, not any file
  // whose name starts with "vaultPass" (src/vaultPasswordGenerator.mjs is source code).
  assert.ok(!entries.some(e => /(^|\/)\.?vault[_-]?pass(word)?(\.[^/]*)?$/i.test(e.path)), 'no Vault password file is tracked');
  assert.ok(fs.readFileSync(path.join(root, '.gitignore'), 'utf8').split('\n').includes('.vault-pass'));
});
