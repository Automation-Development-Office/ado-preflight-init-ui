/**
 * Milestone 2.5: run logs must not print the SSH public key, while the preflight JSON on
 * disk and the generated installer configuration keep using it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { redactSecrets, redactSecretsForLog, formatPreflightJsonForLog, isSensitiveKey } = require('../log-redact.js');

const BODY = 'AAAAC3NzaC1lZDI1NTE5AAAAIExampleExampleExampleExampleExample';
const KEY = `ssh-ed25519 ${BODY} user@example`;
const RSA = `ssh-rsa ${'AAAAB3NzaC1yc2EAAAADAQABAAABgQ'.repeat(3)}== ops@host`;
const PRIVATE = ['-----BEGIN ' + 'OPENSSH PRIVATE KEY-----', 'b3BlbnNzaC1rZXktdjEAAAAABG5vbmU', '-----END OPENSSH PRIVATE KEY-----'].join('\n');

const SAMPLE = {
  environment: 'dev',
  openshift: { agent_installer: { cluster_name: 'edge-1', ssh_public_key: KEY } },
  component_config: { openshift_virt: { ssh_public_key: RSA, namespace: 'vms' } },
  extra: { sshPublicKey: KEY }
};

test('structured redaction hides every spelling of the SSH public key and keeps the rest', () => {
  const out = redactSecrets(SAMPLE);
  assert.equal(out.openshift.agent_installer.ssh_public_key, '[redacted]');
  assert.equal(out.component_config.openshift_virt.ssh_public_key, '[redacted]');
  assert.equal(out.extra.sshPublicKey, '[redacted]');
  assert.equal(out.openshift.agent_installer.cluster_name, 'edge-1');
  assert.equal(out.component_config.openshift_virt.namespace, 'vms');
  assert.equal(isSensitiveKey('ssh_public_key'), true);
});

test('an empty key stays empty so the log still shows "unset"', () => {
  assert.equal(redactSecrets({ ssh_public_key: '' }).ssh_public_key, '');
});

test('the logged preflight JSON never contains the key body', () => {
  const text = formatPreflightJsonForLog(SAMPLE);
  assert.equal(text.includes(BODY), false);
  assert.equal(text.includes('AAAAB3NzaC1yc2E'), false);
  assert.match(text, /"ssh_public_key": "\[redacted\]"/);
});

test('redaction does not mutate the object that feeds the installer configuration', () => {
  redactSecrets(SAMPLE);
  assert.equal(SAMPLE.openshift.agent_installer.ssh_public_key, KEY);
});

test('text redaction covers JSON, YAML, bare lines and list items', () => {
  const raw = [
    `"ssh_public_key": "${KEY}"`,
    `ssh_public_key: ${KEY}`,
    `sshKey: '${KEY}'`,
    `  - ${KEY}`,
    `authorized key is ${RSA} for ops`,
    `ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBExample user@h`
  ].join('\n');
  const out = redactSecretsForLog(raw);
  assert.equal(out.includes(BODY), false);
  assert.equal(out.includes('AAAAB3NzaC1yc2E'), false);
  assert.equal(out.includes('AAAAE2VjZHNh'), false);
  assert.equal(out.includes('user@example'), false);
});

test('ordinary log text is left alone', () => {
  const line = 'TASK [Generate playbook repo | Commit generated files] ok: [localhost] cluster edge-1 ssh port 22';
  assert.equal(redactSecretsForLog(line), line);
});

test('a pasted private key block is replaced whole, even outside a named field', () => {
  const out = redactSecretsForLog(`before\n${PRIVATE}\nafter`);
  assert.equal(out.includes('b3BlbnNzaC1rZXktdjEAAAAABG5vbmU'), false);
  assert.equal(out.includes('PRIVATE KEY'), false);
  assert.match(out, /before\n\[redacted-private-key\]\nafter/);
  const truncated = redactSecretsForLog(`x\n-----BEGIN ${'RSA PRIVATE KEY'}-----\nMIIEowIBAAKCAQEAexample`);
  assert.equal(truncated.includes('MIIEowIBAAKCAQEAexample'), false);
});

test('the run log still writes the real key to the preflight file and the installer config', () => {
  const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  // Disk copy for Ansible keeps real values; only the logged copy is redacted.
  // serializePersistedPayload is JSON.stringify(data, null, 2) minus run_scope and review_token only.
  assert.match(server, /fs\.writeFileSync\(preflightPath, serializePersistedPayload\(data\)\)/);
  assert.match(server, /append\(formatPreflightJsonForLog\(data\)\)/);
  // The installer configuration reads the form value, not a redacted copy.
  // O2 moved the install-config writer to src/installConfigDocument.mjs.
  const document = fs.readFileSync(new URL('../src/installConfigDocument.mjs', import.meta.url), 'utf8');
  assert.match(document, /sshKey: config\.ssh_public_key/);
  assert.doesNotMatch(document, /redactSecrets|redactLogText/);
  assert.match(server, /sshPublicKey: config\.ssh_public_key \|\| ''/);
  const start = server.indexOf('function generateAgentInstallerFiles(');
  const end = server.indexOf('\nfunction ', start + 10);
  assert.doesNotMatch(server.slice(start, end), /redactSecrets|redactLogText/);
});

test('the generated AutoShift values still carry the public key but the log view does not', async () => {
  const { generateAutoshiftValues } = await import('../src/autoshiftValues.mjs');
  const node = (i) => ({
    hostname: `ocp-m${i}`, role: 'master', macAddress: `aa:bb:cc:dd:ee:0${i}`, interfaceName: 'eno1',
    networkMode: 'static', ipAddress: `10.0.0.1${i}`, prefixLength: 24, gateway: '10.0.0.1',
    dnsServers: '10.0.0.53', bmcIP: `192.168.1.1${i}`, diskDevice: '/dev/sda'
  });
  const source = {
    deployment_mode: 'connected',
    aap: { git_url: 'https://git.example.com/b.git' },
    openshift: {
      api_host: 'https://api.hub.example.com:6443',
      agent_installer: {
        install_method: 'autoshift', cluster_name: 'edge-1', base_domain: 'example.com', openshift_version: '4.20',
        machine_network_cidr: '10.0.0.0/24', api_vip: '10.0.0.2', ingress_vip: '10.0.0.3', ssh_public_key: KEY,
        nodes: [node(1), node(2), node(3)],
        autoshift: { git_repo_url: 'https://git.example.com/a.git', values_repo_url: 'https://git.example.com/v.git', openshift_patch_version: '4.20.8' }
      }
    }
  };
  const result = generateAutoshiftValues(source);
  assert.equal(result.ok, true, result.errors.join('; '));
  const cluster = result.files.find((file) => file.path === 'clusters/edge-1.yaml').content;
  assert.ok(cluster.includes(BODY), 'installer values keep the public key');
  assert.equal(redactSecretsForLog(cluster).includes(BODY), false, 'log view hides it');
});

// ---- Milestone 2.5: a secret pasted into a field with an innocent name ------------------

test('the run-log view hides credentials inside URLs and registry references, in any field', () => {
  const password = 'Sup3rS3cretValue';
  const view = formatPreflightJsonForLog({
    aap: { git_url: `https://bob:${password}@git.example.com/bootstrap.git` },
    openshift: {
      agent_installer: {
        disconnected_registry: `quay.io/a/b: bob:${password}@registry.example.com:5000/x`,
        autoshift: { git_repo_url: `https://bob:${password}@git.example.com/autoshiftv2.git`, values_repo_url: 'https://git.example.com/site.git' }
      }
    }
  });
  assert.ok(!view.includes(password), view);
  assert.match(view, /https:\/\/git\.example\.com\/site\.git/);
  assert.doesNotThrow(() => JSON.parse(view), 'the log view stays valid JSON');
});

test('the run-log view hides a private key or a trust bundle pasted into any field', () => {
  const certificate = ['-----BEGIN ' + 'CERTIFICATE-----', 'MIIBkTCB+wIJAKHBfpegPjMCMA0GCSqGSIb3DQEBCwUA', '-----END ' + 'CERTIFICATE-----'].join('\n');
  const view = formatPreflightJsonForLog({
    openshift: { agent_installer: { additional_trust_bundle: certificate, notes: PRIVATE, cluster_name: 'edge-1' } }
  });
  assert.ok(!view.includes('MIIBkTCB'), view);
  assert.ok(!view.includes('b3BlbnNzaC1rZXktdjEAAAAABG5vbmU'), view);
  assert.match(view, /edge-1/);
  assert.doesNotThrow(() => JSON.parse(view));
});

test('the text redactor leaves ordinary registry and Git references alone', () => {
  const plain = 'quay.io/openshift-release-dev/ocp-release: registry.example.com:5000/openshift/release-images and git@github.com:org/repo.git and ssh://git@host.example.com/a.git';
  assert.equal(redactSecretsForLog(plain), plain);
});
