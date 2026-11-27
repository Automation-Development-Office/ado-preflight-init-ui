// Topology rule of the credential gate: internal hostnames, endpoints and IP addresses must be
// Vault ciphertext in generated group_vars. The Node and Python gates must give the same answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXIT_FINDINGS, scanEntries, scanText } from '../src/credentialGate.mjs';
import { isTopologyValue, scanYamlTopology } from '../src/topologyRules.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const CLI = path.join(root, 'src/credentialGateCli.mjs');
const PY_DIR = path.join(root, '..', 'ado/roles/bootstrap_generate_playbook_repo/files');
const PY_GATE = path.join(PY_DIR, 'ado_credential_gate.py');
const CIPHER = '$ANSIBLE_VAULT;1.1;AES256\n6162636465666768696a6b6c6d6e6f70\n';

// Invented topology. Nothing here is a real environment.
const HOST = 'grafana.apps.corp-lab.internal';
const API = 'https://api.ocp-one.corp-lab.internal:6443';
const IP = '10.20.30.40';
const PLAINTEXT_VARS = [
  'grafana:',
  `  hostname: ${HOST}`,
  `  route_url: "${API}"`,
  `  gateway: ${IP}`,
  '  replicas: 2',
  '  enable_sso: true',
  ''
].join('\n');

const topologyFindings = findings => findings.filter(f => f.rule === 'plaintext-topology');

test('plaintext topology in group_vars is a finding, a vault file is not', () => {
  const found = topologyFindings(scanText('group_vars/all/dev/vars_grafana.yml', PLAINTEXT_VARS));
  assert.deepEqual(found.map(f => f.detail.split(' line ')[0]).sort(), ['gateway', 'hostname', 'route_url']);
  assert.deepEqual(scanText('group_vars/all/dev/vault_openshift.yml', CIPHER), []);
});

test('findings name the key and line, never the value', () => {
  const text = JSON.stringify(scanText('group_vars/all/dev/vars_grafana.yml', PLAINTEXT_VARS));
  for (const value of [HOST, API, IP, 'corp-lab']) assert.ok(!text.includes(value), `leaked ${value}`);
});

test('frozen references, sizing and feature flags pass', () => {
  const frozen = [
    'grafana:',
    '  hostname: "{{ vault_topology_vars_grafana__grafana__hostname }}"',
    '  route_url: "{{ vault_topology_vars_grafana__grafana__route_url }}"',
    '  replicas: 2',
    '  enable_sso: true',
    '  storage_size: 10Gi',
    '  channel: stable-5.9',
    ''
  ].join('\n');
  assert.deepEqual(scanText('group_vars/all/dev/vars_grafana.yml', frozen), []);
});

test('placeholders, public registries, module names and file names pass', () => {
  const text = [
    'hostname: grafana.example.com',
    'api: https://api.example.org:6443',
    'home: localhost',
    'bind: 127.0.0.1',
    'registry: registry.redhat.io',
    'image_url: https://quay.io/org/app',
    'module: ansible.builtin.copy',
    'template_file: release.yml',
    'svc_host: grafana.monitoring.svc',
    ''
  ].join('\n');
  assert.deepEqual(scanText('group_vars/all/dev/vars_x.yml', text), []);
});

test('a bare host name is topology only under a host-like key', () => {
  assert.equal(isTopologyValue('app.corp-lab.internal', false), false);
  assert.equal(isTopologyValue('app.corp-lab.internal', true), true);
  assert.equal(isTopologyValue('https://app.corp-lab.internal/x', false), true);
  assert.equal(isTopologyValue('10.0.0.5', false), true);
  assert.equal(isTopologyValue('dc=corp-lab,dc=internal', false), true);
  assert.equal(isTopologyValue('{{ vault_topology_x }}', true), false);
  assert.equal(isTopologyValue('1.2.3.999', false), false);
});

test('lists and nested keys inherit the host-like hint', () => {
  const text = ['hosts:', `  - ${HOST}`, 'redirect_uris:', `- "${API}/cb"`, 'labels:', '  - team.corp-lab.internal', ''].join('\n');
  const keys = scanYamlTopology(text).map(f => f.key);
  assert.deepEqual(keys, ['hosts', 'redirect_uris']);
});

test('the rule applies to generated group_vars in the repo profile only', () => {
  assert.equal(topologyFindings(scanText('group_vars/all/dev/vars_x.yml', PLAINTEXT_VARS, { profile: 'source' })).length, 0);
  assert.equal(topologyFindings(scanText('roles/x/defaults/main.yml', PLAINTEXT_VARS)).length, 0);
  assert.equal(topologyFindings(scanText('tests/group_vars/vars_x.yml', PLAINTEXT_VARS)).length, 0);
  assert.equal(topologyFindings(scanText('group_vars/all/dev/vars_x.fixture.yml', PLAINTEXT_VARS, { fixture: true })).length, 0);
  assert.ok(topologyFindings(scanText('group_vars/all/dev/vars_x.yml', PLAINTEXT_VARS)).length > 0);
});

test('generated Controller configs are in scope, and an environment named test or molecule is not exempt', () => {
  const vars = 'gateway_host: grafana.apps.corp-lab.internal\n';
  for (const file of ['configs/controller/hosts.yml', 'group_vars/all/test/vars_x.yml', 'group_vars/all/molecule/vars_x.yml', 'group_vars/all/examples/vars_x.yml']) {
    assert.ok(topologyFindings(scanText(file, vars)).length > 0, file);
  }
  for (const file of ['tests/fixtures/group_vars/all/dev/vars_x.yml', 'molecule/default/group_vars/all/vars_x.yml']) {
    assert.equal(topologyFindings(scanText(file, vars)).length, 0, file);
  }
});

test('IP ranges and host lists are topology; version and prose values are not', () => {
  const found = scanYamlTopology([
    'pool_range: 10.77.0.100-10.77.0.200',
    'dns_servers: "10.77.0.53, 10.77.0.54"',
    'upstream_hosts: "ns1.corp-lab.internal, ns2.corp-lab.internal"',
    'description: "ns1.corp-lab.internal, ns2.corp-lab.internal"',
    'operator_version: 1.2.3',
    ''
  ].join('\n')).map(f => f.key);
  assert.deepEqual(found, ['pool_range', 'dns_servers', 'upstream_hosts']);
});

test('two environments are judged independently', () => {
  const entries = [
    { path: 'group_vars/all/dev/vars_grafana.yml', blob: 'a' },
    { path: 'group_vars/all/prod/vars_grafana.yml', blob: 'b' }
  ];
  const blobs = {
    a: Buffer.from(PLAINTEXT_VARS),
    b: Buffer.from('grafana:\n  hostname: "{{ vault_topology_vars_grafana__grafana__hostname }}"\n')
  };
  const findings = scanEntries(entries, blob => blobs[blob]);
  assert.ok(findings.length > 0);
  assert.ok(findings.every(f => f.path.includes('/dev/')));
});

function makeRepo(files) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'topo-gate-'));
  const git = (...args) => spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.email', 't@example.invalid');
  git('config', 'user.name', 'Test');
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
    fs.writeFileSync(path.join(repo, name), content);
  }
  git('add', '-A');
  return repo;
}

test('the CLI refuses a plaintext topology file, explains the fix, and prints no value', () => {
  const repo = makeRepo({ 'group_vars/all/dev/vars_grafana.yml': PLAINTEXT_VARS });
  const done = spawnSync('node', [CLI, '--repo', repo], { encoding: 'utf8' });
  assert.equal(done.status, EXIT_FINDINGS);
  const output = done.stdout + done.stderr;
  assert.match(output, /plaintext-topology/);
  assert.match(output, /Vault-encrypted/);
  for (const value of [HOST, API, IP]) assert.ok(!output.includes(value), `leaked ${value}`);
});

test('the CLI passes a repository whose topology is frozen into ciphertext', () => {
  const repo = makeRepo({
    'group_vars/all/dev/vars_grafana.yml': 'grafana:\n  hostname: "{{ vault_topology_vars_grafana__grafana__hostname }}"\n  replicas: 2\n',
    'group_vars/all/dev/vault_openshift.yml': CIPHER
  });
  const done = spawnSync('node', [CLI, '--repo', repo], { encoding: 'utf8' });
  assert.equal(done.status, 0, done.stdout + done.stderr);
});

const CORPUS = [
  ['hostname', HOST], ['hostname', 'example.com'], ['hostname', 'grafana.apps.svc.cluster.local'],
  ['api_url', API], ['api_url', 'https://registry.redhat.io/v2/'], ['api_url', 'http://[::1]:8080/x'],
  ['gateway', IP], ['gateway', '10.0.0.0/24'], ['gateway', '127.0.0.1:8443'], ['gateway', '300.1.1.1'],
  ['base_dn', 'dc=corp-lab,dc=internal'], ['base_dn', 'dc=example,dc=com'],
  ['smtp_relay', 'smtp.corp-lab.internal:587'], ['smtpHost', 'mail.corp-lab.internal'],
  ['module', 'ansible.builtin.copy'], ['file', 'ca.crt'], ['note', 'see docs.corp-lab.internal'],
  ['registryUrl', 'quay.io/org/image'], ['proxy', 'proxy.corp-lab.internal:3128'],
  ['image', 'quay.io/org/image:1.0'], ['name', 'Grafana Operator'], ['count', '3'],
  ['pool_range', '10.77.0.100-10.77.0.200'], ['pool_range', '10.77.0.100-200'], ['dns_servers', '10.77.0.53, 10.77.0.54'],
  ['dns_servers', 'ns1.corp-lab.internal, ns2.corp-lab.internal'], ['description', 'ns1.corp-lab.internal, ns2.corp-lab.internal'],
  ['versions', '1.2.3.4-5.6.7.8'], ['range', '0.0.0.0-0.0.0.1']
];

test('JavaScript and Python rules agree on a shared corpus', { skip: !fs.existsSync(PY_GATE) }, () => {
  const lines = CORPUS.map(([key, value]) => `${key}: "${value}"`).join('\n') + '\n';
  const script = [
    'import json, sys',
    `sys.path.insert(0, ${JSON.stringify(PY_DIR)})`,
    'import ado_topology_rules as r',
    'print(json.dumps(r.scan_yaml_topology(sys.stdin.read())))'
  ].join('\n');
  const py = spawnSync('python3', ['-c', script], { input: lines, encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  assert.equal(py.status, 0, py.stderr);
  const pyFound = JSON.parse(py.stdout).map(([line, key]) => `${line}|${key}`);
  const jsFound = scanYamlTopology(lines).map(f => `${f.line}|${f.key}`);
  assert.deepEqual(jsFound, pyFound);
  assert.ok(jsFound.length >= 8, 'corpus should exercise the rule');
});

test('the Python and Node gates agree on topology findings for one repository', { skip: !fs.existsSync(PY_GATE) }, () => {
  const repo = makeRepo({
    'group_vars/all/dev/vars_grafana.yml': PLAINTEXT_VARS,
    'group_vars/all/dev/vault_openshift.yml': CIPHER,
    'group_vars/all/prod/vars_grafana.yml': 'grafana:\n  hostname: "{{ vault_topology_x }}"\n'
  });
  const py = spawnSync('python3', [PY_GATE, '--repo', repo, '--profile', 'repo', '--json'], {
    encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' }
  });
  const pyKeys = JSON.parse(py.stdout).filter(f => f.rule === 'plaintext-topology').map(f => `${f.path}|${f.detail}`).sort();
  const node = spawnSync('node', ['-e', `
    import('${path.join(root, 'src/credentialGate.mjs').replace(/\\/g, '/')}').then(m => {
      const r = m.scanRepo(${JSON.stringify(repo)}, { profile: 'repo' });
      console.log(JSON.stringify(r.findings));
    });`], { encoding: 'utf8' });
  const nodeKeys = JSON.parse(node.stdout).filter(f => f.rule === 'plaintext-topology').map(f => `${f.path}|${f.detail}`).sort();
  assert.deepEqual(nodeKeys, pyKeys);
  assert.equal(nodeKeys.length, 3);
});

test('the virt launch snapshot ignores Vault references instead of passing them as values', () => {
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const start = server.indexOf('function loadVirtGroupVarsSnapshot');
  const body = server.slice(start, server.indexOf('async function buildProvisionVirtLaunchContext', start));
  assert.match(body, /value\.includes\('\{\{'\)\) continue/);
});
