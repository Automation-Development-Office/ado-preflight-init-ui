import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
// server.js requires its ./src modules relative to itself; resolve them the same way here.
const require = createRequire(path.resolve('server.js'));
const { createExecutionIdentityService, isValidGenerationIdentity } = require('./src/executionIdentity.mjs');
const { publicFingerprintDigestFromRecord } = require('./src/bootstrapConfigIdentity.mjs');
const executionIdentity = createExecutionIdentityService({ key: Buffer.alloc(32, 3) });
const runnerPreflight = { environment: 'example', aap: { enabled: false, vault_password: 'fixture-vault' } };
const runnerIdentity = executionIdentity.identityFor(runnerPreflight);

test('component API requires successful generation, validates preview, and runs asynchronously', async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-runner-api-'));
  try {
    fs.mkdirSync(path.join(repo, 'playbooks'));
    fs.writeFileSync(path.join(repo, 'playbooks/install.yml'), '- hosts: localhost\n  tasks: []\n');
    fs.copyFileSync('../ado/roles/bootstrap_generate_playbook_repo/files/local_components.py', path.join(repo, 'local_components.py'));
    fs.writeFileSync(path.join(repo, 'component-run-plan.json'), JSON.stringify({ environment: 'example', steps: [{ id: 'install', playbook: 'playbooks/install.yml', available: true, fields: [{ variable: 'password', label: 'Password', required: true, secret: true, default: '' }] }] }));
    const routes = new Map();
    const executions = [];
    const context = vm.createContext({ require, fs, path, execFileSync, JSON, Date,
      app: { get: (p, h) => routes.set(`GET ${p}`, h), post: (p, h) => routes.set(`POST ${p}`, h) },
      localComponentContext: null, bootstrapRunning: false, bootstrapStartedAt: null,
      bootstrapAdmissionHeld: false, authoritativeAapEnabled: false,
      localDispatchBlockedReason: require('./src/bootstrapAdmissionOwnership.mjs').localDispatchBlockedReason,
      executionIdentity, isValidGenerationIdentity, publicFingerprintDigestFromRecord,
      latestLog: '', latestEvents: '', latestDebug: {}, event: () => {}, append: () => {},
      formatBootstrapRuntime: String, withRunCorrelation: result => result,
      loadVaultRuntime: () => import('../src/vaultRuntime.mjs'),
      // The real run_scope guard (src/runScopeContract.mjs): no run_scope passes the body through unchanged.
      guardExecutionRunScope: require('./src/runScopeContract.mjs').guardExecutionRunScope,
      resolveLocalComponentsRunner: (repoDir) => path.join(repoDir, 'local_components.py'),
      htpasswdFormVarsFromBootstrapRepo: () => ({}),
      runStream: async (...args) => {
        executions.push(args);
        // Collection refresh (bash) must succeed; component runner returns non-zero for the assertion below.
        if (args[0] === 'bash') return 0;
        return 9;
      }
    });
    const source = fs.readFileSync('server.js', 'utf8');
    vm.runInContext(source.slice(source.indexOf('let runVaultHandle = null;'), source.indexOf('/** Lines every working tree ignores.')), context);
    vm.runInContext(source.slice(source.indexOf('function stepsIncludeHtpasswd('), source.indexOf("app.get('/api/logs'")), context);
    const response = () => ({ code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } });
    let res = response();
    await routes.get('POST /api/components/run')({ body: {} }, res);
    // No local Bootstrap context → authorizeGeneratedPlaybookRequest refuses (404).
    assert.equal(res.code, 404);
    assert.equal(executions.length, 0);
    context.localComponentContext = { id: 'generated-plan', repoDir: repo, env: {}, generationIdentity: runnerIdentity };
    const body = { planId: 'generated-plan', steps: ['install'], values: { install: { password: 'fixture-secret' } }, extra_args: '--check', preflight: runnerPreflight };
    res = response();
    routes.get('POST /api/components/preview')({ body }, res);
    assert.equal(res.code, 200, JSON.stringify(res.body));
    assert.ok(!JSON.stringify(res.body).includes('fixture-secret'));
    res = response();
    await routes.get('POST /api/components/run')({ body: { ...body, steps: ['../unknown'] } }, res);
    // Unknown playbook id is rejected by authorizeGeneratedPlaybookRequest (409).
    assert.equal(res.code, 409);
    assert.equal(executions.length, 0);
    res = response();
    await routes.get('POST /api/components/run')({ body }, res);
    assert.equal(res.code, 202);
    assert.equal(executions.length, 2);
    assert.equal(context.latestDebug.result.exitCode, 9);
    assert.equal(context.bootstrapRunning, false);
    const file = executions[1][1].at(-1);
    assert.ok(!fs.existsSync(file));
    context.bootstrapRunning = true;
    res = response();
    await routes.get('POST /api/components/run')({ body }, res);
    assert.equal(res.code, 409);
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});


// Run Selected Playbooks with the Vault password: temporary file for the run, nothing left after.
test('Run Selected Playbooks gets a temporary Vault password file and removes it afterwards', async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-runner-vault-'));
  const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-runner-vault-rt-'));
  const previousRuntime = process.env.ADO_VAULT_RUNTIME_DIR;
  process.env.ADO_VAULT_RUNTIME_DIR = path.join(runtimeRoot, 'ado-vault');
  const PASSWORD = 'synthetic-selected-run-pass-77c1';
  try {
    fs.mkdirSync(path.join(repo, 'playbooks'));
    fs.mkdirSync(path.join(repo, 'group_vars/all/example'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'group_vars/all/example/vault_app.yml'), '$ANSIBLE_VAULT;1.1;AES256\n6162\n');
    fs.writeFileSync(path.join(repo, 'playbooks/install.yml'), '- hosts: localhost\n  tasks: []\n');
    fs.copyFileSync('../ado/roles/bootstrap_generate_playbook_repo/files/local_components.py', path.join(repo, 'local_components.py'));
    fs.writeFileSync(path.join(repo, 'component-run-plan.json'), JSON.stringify({ environment: 'example', steps: [{ id: 'install', playbook: 'playbooks/install.yml', available: true, fields: [] }] }));
    const routes = new Map();
    const seen = [];
    const logged = [];
    const source = fs.readFileSync('server.js', 'utf8');
    const context = vm.createContext({ require, fs, path, execFileSync, JSON, Date,
      app: { get: (p, h) => routes.set(`GET ${p}`, h), post: (p, h) => routes.set(`POST ${p}`, h) },
      localComponentContext: { id: 'plan', repoDir: repo, env: { KEEP: 'yes' }, generationIdentity: runnerIdentity }, bootstrapRunning: false, bootstrapStartedAt: null,
      bootstrapAdmissionHeld: false, authoritativeAapEnabled: false,
      localDispatchBlockedReason: require('./src/bootstrapAdmissionOwnership.mjs').localDispatchBlockedReason,
      executionIdentity, isValidGenerationIdentity, publicFingerprintDigestFromRecord,
      latestLog: '', latestEvents: '', latestDebug: {}, event: m => logged.push(m), append: m => logged.push(m),
      formatBootstrapRuntime: String, withRunCorrelation: result => result,
      loadVaultRuntime: () => import('../src/vaultRuntime.mjs'),
      guardExecutionRunScope: require('./src/runScopeContract.mjs').guardExecutionRunScope,
      resolveLocalComponentsRunner: repoDir => path.join(repoDir, 'local_components.py'),
      htpasswdFormVarsFromBootstrapRepo: () => ({}),
      runStream: async (cmd, args, _cwd, label, env) => {
        const file = env?.ANSIBLE_VAULT_PASSWORD_FILE;
        seen.push({
          cmd, label, file,
          exists: file ? fs.existsSync(file) : null,
          fileMode: file ? fs.statSync(file).mode & 0o777 : null,
          dirMode: file ? fs.statSync(path.dirname(file)).mode & 0o777 : null,
          content: file ? fs.readFileSync(file, 'utf8') : null,
          argvHasPassword: JSON.stringify([cmd, ...args]).includes(PASSWORD),
          envHasPassword: JSON.stringify(env || {}).includes(PASSWORD)
        });
        return 0;
      }
    });
    vm.runInContext(source.slice(source.indexOf('let runVaultHandle = null;'), source.indexOf('/** Lines every working tree ignores.')), context);
    vm.runInContext(source.slice(source.indexOf('function stepsIncludeHtpasswd('), source.indexOf("app.get('/api/logs'")), context);
    const response = () => ({ code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } });
    const run = routes.get('POST /api/components/run');

    // The repo holds Vault ciphertext: no password, no run.
    let res = response();
    await run({ body: { planId: 'plan', steps: ['install'], preflight: runnerPreflight } }, res);
    assert.equal(res.code, 400);
    assert.match(res.body.error, /Vault password is required/);
    assert.equal(seen.length, 0);
    assert.equal(context.bootstrapRunning, false);

    res = response();
    await run({ body: { planId: 'plan', steps: ['install'], vault_password: PASSWORD, preflight: runnerPreflight } }, res);
    assert.equal(res.code, 202);
    assert.equal(seen.length, 2, 'collection refresh and the selected playbooks');
    const runner = seen.find(call => call.cmd === 'python3');
    assert.ok(runner.file && runner.exists, 'password file existed while the playbooks ran');
    assert.equal(runner.fileMode, 0o600);
    assert.equal(runner.dirMode, 0o700);
    assert.equal(runner.content, `${PASSWORD}\n`);
    assert.ok(!runner.file.startsWith(repo), 'outside the Git checkout');
    assert.ok(!runner.argvHasPassword && !runner.envHasPassword, 'path only: never the password');
    assert.equal(fs.existsSync(runner.file), false, 'removed when the run finished');
    assert.deepEqual(fs.readdirSync(process.env.ADO_VAULT_RUNTIME_DIR), []);
    assert.equal(vm.runInContext('runVaultHandle', context), null);
    assert.equal(context.localComponentContext.env.ANSIBLE_VAULT_PASSWORD_FILE, undefined, 'stored context keeps no vault path');
    assert.ok(!logged.join('\n').includes(PASSWORD), 'event log and run log never carry the password');
    assert.ok(!JSON.stringify(context.latestDebug).includes(PASSWORD), 'run result carries no password');
    assert.equal(fs.existsSync(path.join(repo, '.vault_pass')), false, 'nothing written into the checkout');

    // A failing run still removes the file.
    seen.length = 0;
    context.runStream = async (_cmd, _args, _cwd, _label, env) => { seen.push(env?.ANSIBLE_VAULT_PASSWORD_FILE); throw new Error('boom'); };
    res = response();
    await run({ body: { planId: 'plan', steps: ['install'], vault_password: PASSWORD, preflight: runnerPreflight } }, res);
    assert.equal(res.code, 202);
    assert.equal(context.latestDebug.result.status, 'failed');
    assert.ok(seen[0] && !fs.existsSync(seen[0]));
    assert.deepEqual(fs.readdirSync(process.env.ADO_VAULT_RUNTIME_DIR), []);
    assert.ok(!logged.join('\n').includes(PASSWORD));
  } finally {
    if (previousRuntime === undefined) delete process.env.ADO_VAULT_RUNTIME_DIR;
    else process.env.ADO_VAULT_RUNTIME_DIR = previousRuntime;
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(runtimeRoot, { recursive: true, force: true });
  }
});
