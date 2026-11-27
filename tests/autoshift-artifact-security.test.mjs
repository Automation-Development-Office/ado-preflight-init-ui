/**
 * Milestone 2.5 security validation for every AutoShift and airgap artifact.
 *
 * Method: put recognisable canary secrets into every field a person could paste one into,
 * run every generator, serialise EVERYTHING it returns (files, previews, errors, warnings,
 * notes, recap lines, the imageset) and assert no canary appears. Canaries are built at
 * run time so this file contains no real secret and trips no scanner.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { generateAutoshiftValues } from '../src/autoshiftValues.mjs';
import { buildAutoshiftAirgapMap, renderAutoshiftImageSet } from '../src/airgapAutoshift.mjs';
import { buildInstallPreviews } from '../src/autoshiftPreview.mjs';
import { installMethodRecapLines, validateInstallMethod } from '../src/openshiftInstallMethods.mjs';
import { parseImageContentSources } from '../src/imageContentSources.mjs';
import { scanForSecrets, scrubMessage, WITHHELD } from '../src/secretGuard.mjs';
import { buildOperationRecap } from '../src/quickOperationRecap.mjs';
import { FIXTURE_CASES, fixtureSource } from '../scripts/lib/autoshiftFixtures.mjs';

const SERVER = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');

// ---- canaries -------------------------------------------------------------------------

const PRIVATE_BODY = 'b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZWQyNTUx';
const PRIVATE_KEY = ['-----BEGIN ' + 'OPENSSH PRIVATE KEY-----', PRIVATE_BODY, '-----END ' + 'OPENSSH PRIVATE KEY-----'].join('\n');
const CERT_BODY = 'MIIDdzCCAl+gAwIBAgIEAgAAuTANBgkqhkiG9w0BAQUFADBaMQswCQYDVQQGEwJJRTESMBAGA1UEChMJQmFsdGltb3Jl';
const CERTIFICATE = ['-----BEGIN ' + 'CERTIFICATE-----', CERT_BODY, '-----END ' + 'CERTIFICATE-----'].join('\n');
const PASSWORD = 'Sup3rS3cretPassw0rd';
const GIT_TOKEN = 'ghp_' + 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';
const GITLAB_TOKEN = 'glpat-' + 'abcdefghijklmnopqrstuvwx';
const OCP_TOKEN = 'sha256~' + 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEF';
const JWT = 'eyJ' + 'hbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9' + '.' + 'eyJzdWIiOiIxMjM0NTY3ODkwIn0' + '.sig';
const PULL_SECRET_AUTH = 'Y2FuYXJ5LXB1bGwtc2VjcmV0LXZhbHVl';
const PULL_SECRET = `{"auths":{"registry.example.com":{"auth":"${PULL_SECRET_AUTH}"}}}`;
const BMC_PASSWORD = 'bmc-canary-passw0rd';
const LONG_BLOB = 'Qk9HVVMtQ0FOQVJZLUJMT0ItVEhBVC1JUy1OT1QtQS1XT1JELUFORC1JUy1MT05H';

const CANARY_FRAGMENTS = [
  PRIVATE_BODY, CERT_BODY, PASSWORD, GIT_TOKEN, GITLAB_TOKEN, OCP_TOKEN, JWT.split('.')[1],
  PULL_SECRET_AUTH, BMC_PASSWORD, LONG_BLOB
];

function everything(source) {
  const generation = generateAutoshiftValues(source);
  const airgap = buildAutoshiftAirgapMap(source);
  const previews = buildInstallPreviews(source);
  const recap = buildOperationRecap('install-openshift', source);
  const check = validateInstallMethod(source);
  const imageset = airgap.autoshift && !airgap.errors.length ? renderAutoshiftImageSet(airgap) : '';
  return JSON.stringify({
    generation, airgap, previews, check, imageset, recap,
    recapLines: installMethodRecapLines(source),
    files: (generation.files || []).map((file) => file.content)
  });
}

function leaked(dump) {
  return CANARY_FRAGMENTS.filter((fragment) => dump.includes(fragment));
}

// ---- 1. secrets in fields the generators do not read ----------------------------------

for (const item of FIXTURE_CASES) {
  test(`${item.id}: secrets elsewhere in the form never reach an AutoShift or airgap artifact`, () => {
    const source = fixtureSource(item.method, item.disconnected);
    source.openshift.token = OCP_TOKEN;
    source.openshift.agent_installer.pull_secret = PULL_SECRET;
    source.openshift.agent_installer.additional_trust_bundle = CERTIFICATE;
    source.openshift.agent_installer.nodes[0].bmcPassword = BMC_PASSWORD;
    source.openshift.agent_installer.nodes[0].bmcUsername = 'admin';
    source.aap = { ...source.aap, oauth_token: GITLAB_TOKEN, vault_password: PASSWORD };
    source.git = { token: GIT_TOKEN, password: PASSWORD };
    const dump = everything(source);
    assert.deepEqual(leaked(dump), []);
    const generation = generateAutoshiftValues(source);
    assert.equal(generation.ok, true, generation.errors.join(' '));
    for (const file of generation.files) assert.deepEqual(scanForSecrets(file.content), [], file.path);
  });
}

test('the trust bundle is withheld by name, and the file points at a ConfigMap instead', () => {
  const source = fixtureSource('agent_autoshift', true);
  source.openshift.agent_installer.additional_trust_bundle = CERTIFICATE;
  source.openshift.agent_installer.autoshift.mirror_ca_ref_name = '';
  const generation = generateAutoshiftValues(source);
  assert.ok(generation.withheld.some((item) => /trust bundle/i.test(item.label)));
  assert.ok(!JSON.stringify(generation).includes(CERT_BODY));
  assert.ok(generation.warnings.some((message) => /Mirror CA ConfigMap/.test(message)));
});

// ---- 2. secrets pasted into fields the generators DO read -----------------------------

const READ_FIELDS = [
  ['labels value', (a) => { a.labels = `acm: true\nacm-subscription-name: advanced-cluster-management\nacm-channel: ${GIT_TOKEN}`; }],
  ['label name', (a) => { a.labels = `${OCP_TOKEN}: true`; }],
  ['label line', (a) => { a.labels = `${LONG_BLOB}`; }],
  ['label token key', (a) => { a.labels = `github-token: ${GIT_TOKEN}`; }],
  ['git URL with password', (a) => { a.git_repo_url = `https://bob:${PASSWORD}@git.example.com/autoshiftv2.git`; }],
  ['values URL with password', (a) => { a.values_repo_url = `https://bob:${PASSWORD}@git.example.com/site.git`; }],
  ['OCI repository with password', (a) => { a.source_mode = 'oci'; a.oci_repo = `oci://bob:${PASSWORD}@registry.example.com/autoshift/policies`; a.oci_version = '1.2.3'; }],
  ['excluded policies', (a) => { a.exclude_policies = `${LONG_BLOB} ${OCP_TOKEN}`; }],
  ['cluster set', (a) => { a.cluster_set = OCP_TOKEN; }],
  ['version tag', (a) => { a.version_tag = `${GITLAB_TOKEN}!`; }],
  ['mirror CA name', (a) => { a.mirror_ca_ref_name = OCP_TOKEN; }],
  ['pull secret reference', (a) => { a.pull_secret_ref = PULL_SECRET; }],
  ['BMC credential reference', (a) => { a.bmc_credential_ref = `admin:${BMC_PASSWORD}`; }],
  ['secret namespace', (a) => { a.secret_source_namespace = JWT; }],
  ['hub API host', (a) => { a.hub_api_host = `https://bob:${PASSWORD}@api.hub.example.com:6443`; }]
];

for (const [name, mutate] of READ_FIELDS) {
  test(`a secret pasted into "${name}" is refused or withheld and never echoed`, () => {
    const source = fixtureSource('autoshift', true);
    mutate(source.openshift.agent_installer.autoshift);
    const dump = everything(source);
    assert.deepEqual(leaked(dump), [], `${name} leaked`);
  });
}

const FORM_FIELDS = [
  ['cluster name', (a) => { a.cluster_name = OCP_TOKEN; }],
  ['base domain', (a) => { a.base_domain = JWT; }],
  ['mirror mapping with credentials', (a) => { a.disconnected_registry = `quay.io/a/b: bob:${PASSWORD}@registry.example.com/x`; }],
  ['mirror mapping with a token after an invalid character', (a) => { a.disconnected_registry = `quay.io/a/b: registry.example.com/${LONG_BLOB}!`; }],
  ['mirror mapping with a URL', (a) => { a.disconnected_registry = `https://bob:${PASSWORD}@registry.example.com/a: registry.example.com/x`; }],
  ['source repository with a token', (a) => { a.disconnected_registry = `${GIT_TOKEN}/x: registry.example.com/x`; }],
  ['host name', (a) => { a.nodes[0].hostname = OCP_TOKEN; }],
  ['interface name', (a) => { a.nodes[0].interfaceName = LONG_BLOB; }],
  ['gateway', (a) => { a.nodes[0].gateway = GITLAB_TOKEN; }],
  ['OpenShift version', (a) => { a.openshift_version = GIT_TOKEN; }],
  ['SSH key field holding a private key', (a) => { a.ssh_public_key = PRIVATE_KEY; }],
  ['SSH key field holding a token', (a) => { a.ssh_public_key = OCP_TOKEN; }]
];

for (const [name, mutate] of FORM_FIELDS) {
  test(`a secret pasted into the form field "${name}" is not echoed by any message or artifact`, () => {
    const source = fixtureSource('autoshift', true);
    mutate(source.openshift.agent_installer);
    const dump = everything(source);
    assert.deepEqual(leaked(dump), [], `${name} leaked`);
  });
}

test('a generation that finds a secret in its own output returns nothing at all', () => {
  const source = fixtureSource('autoshift', true, { labels: `github-token: ${GIT_TOKEN}` });
  const generation = generateAutoshiftValues(source);
  assert.equal(generation.ok, false);
  assert.deepEqual(generation.files, []);
  assert.match(generation.errors.join(' '), /Generation refused|secret/i);
  assert.ok(!JSON.stringify(generation).includes(GIT_TOKEN));
});

test('a private key in the SSH key field is rejected by name, and the message does not quote it', () => {
  const source = fixtureSource('agent_autoshift', false);
  source.openshift.agent_installer.ssh_public_key = PRIVATE_KEY;
  const generation = generateAutoshiftValues(source);
  assert.equal(generation.ok, false);
  assert.match(generation.errors.join(' '), /private key/i);
  assert.ok(!JSON.stringify(generation).includes(PRIVATE_BODY));
});

// ---- 3. the imageset -------------------------------------------------------------------

test('the imageset contains image references only, never credentials, keys or certificates', () => {
  for (const item of FIXTURE_CASES) {
    const source = fixtureSource(item.method, item.disconnected, {
      labels: 'acm: true\nacm-subscription-name: advanced-cluster-management\nacm-channel: release-2.17\nvault: true',
      source_mode: 'oci', oci_repo: 'oci://registry.example.com/autoshift/policies', oci_version: '1.2.3', git_repo_url: ''
    });
    source.openshift.agent_installer.pull_secret = PULL_SECRET;
    source.openshift.agent_installer.additional_trust_bundle = CERTIFICATE;
    const airgap = buildAutoshiftAirgapMap(source);
    const text = renderAutoshiftImageSet(airgap);
    assert.deepEqual(scanForSecrets(text), []);
    assert.deepEqual(leaked(text), []);
    assert.doesNotMatch(text, /pullSecret|auths|BEGIN|password|token/i);
  }
});

test('a mirror reference with credentials is rejected and never reaches the mapping', () => {
  const source = fixtureSource('agent_autoshift', true);
  source.openshift.agent_installer.disconnected_registry = `quay.io/a/b: bob:${PASSWORD}@registry.example.com/x`;
  const airgap = buildAutoshiftAirgapMap(source);
  assert.ok(airgap.errors.length > 0);
  assert.deepEqual(airgap.registry.mappings, []);
  assert.ok(!JSON.stringify(airgap).includes(PASSWORD));
});

// ---- 4. the shared guard ---------------------------------------------------------------

test('scanForSecrets names each kind of secret and never returns the value', () => {
  const cases = {
    'a private key block': PRIVATE_KEY,
    'a certificate or trust bundle': CERTIFICATE,
    'a pull secret': PULL_SECRET,
    'a password or token value': 'password: hunter2',
    'a Git host token': GIT_TOKEN,
    'a GitLab token': GITLAB_TOKEN,
    'an OpenShift token': OCP_TOKEN,
    'a JWT': JWT,
    'a URL with a username and password': `https://bob:${PASSWORD}@git.example.com/a.git`,
    'a registry reference with a username and password': `bob:${PASSWORD}@registry.example.com/x`
  };
  for (const [label, sample] of Object.entries(cases)) {
    const found = scanForSecrets(sample);
    assert.ok(found.includes(label), `${label}: got ${JSON.stringify(found)}`);
    assert.ok(!JSON.stringify(found).includes(PASSWORD));
  }
  // Scanning twice gives the same answer (the patterns are global and stateful).
  assert.deepEqual(scanForSecrets(PRIVATE_KEY), scanForSecrets(PRIVATE_KEY));
});

test('scanForSecrets leaves ordinary generated text alone', () => {
  const ordinary = [
    'quay.io/openshift-release-dev/ocp-release: registry.example.com:5000/openshift/release-images',
    'pullSecretRef: default-pull-secret',
    'releaseSignatures:\n  - digest: sha256:' + '0'.repeat(64),
    'sshPublicKey: ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleExampleExampleExampleExample user@example',
    'git@github.com:org/repo.git',
    'Pull secret: never written. The file names the hub Secret instead.'
  ].join('\n');
  assert.deepEqual(scanForSecrets(ordinary), []);
});

test('scrubMessage withholds secrets and keeps the useful part of a message', () => {
  const message = scrubMessage(`Line 3: mirror "bob:${PASSWORD}@registry.example.com/x" is not a repository name; also ${GIT_TOKEN} and ${LONG_BLOB}.`);
  assert.ok(message.includes(WITHHELD));
  for (const value of [PASSWORD, GIT_TOKEN, LONG_BLOB]) assert.ok(!message.includes(value));
  assert.match(message, /Line 3/);
  assert.match(message, /is not a repository name/);
  const plain = 'Host name "ocp-m1" must be a short name. Digest sha256:' + 'a'.repeat(64) + ' is fine.';
  assert.equal(scrubMessage(plain), plain);
});

test('the shared mirror parser never echoes a credential it rejects', () => {
  const parsed = parseImageContentSources(`quay.io/a/b: bob:${PASSWORD}@registry.example.com/x\nhttps://bob:${PASSWORD}@r.example.com/a: m.example.com/x`);
  assert.ok(parsed.errors.length >= 2);
  assert.ok(!JSON.stringify({ errors: parsed.errors, warnings: parsed.warnings }).includes(PASSWORD));
});

// ---- 5. paths that must never carry AutoShift settings ---------------------------------

function functionBody(name) {
  const start = SERVER.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} exists`);
  const end = SERVER.indexOf('\n}\n', start);
  return SERVER.slice(start, end);
}

test('the sanitized profile, the export bundle and installer generation never read AutoShift settings', () => {
  for (const name of ['sanitizeAgentInstallerConfig', 'exportInstallationBundle', 'generateAgentInstallerFiles', 'generateSanitizedAgentInstallerFiles']) {
    assert.doesNotMatch(functionBody(name), /autoshift/i, `${name} must not carry AutoShift settings`);
  }
});

test('the AutoShift generators never write to disk, call a network or run a command', () => {
  for (const file of ['autoshiftValues', 'airgapAutoshift', 'imagesetSchema', 'secretGuard', 'autoshiftPreview']) {
    const body = fs.readFileSync(new URL(`../src/${file}.mjs`, import.meta.url), 'utf8');
    assert.doesNotMatch(body, /from ['"]node:(fs|child_process|net|http|https)['"]|require\(|fetch\(|writeFile|execFile|spawn\(/, file);
  }
});

// ---- 6. name-shaped fields are refused when they are not names -------------------------

test('a reference-name field that is not a name is refused without quoting it', () => {
  for (const [field, label] of [
    ['bmc_credential_ref', 'BMC credential reference'],
    ['pull_secret_ref', 'Pull secret reference'],
    ['secret_source_namespace', 'Secret source namespace'],
    ['mirror_ca_ref_name', 'Mirror CA ConfigMap'],
    ['gitops_namespace', 'GitOps namespace']
  ]) {
    const source = fixtureSource('autoshift', true, { [field]: `admin:${BMC_PASSWORD}` });
    const generation = generateAutoshiftValues(source);
    assert.equal(generation.ok, false, field);
    assert.ok(generation.errors.some((message) => message.startsWith(`${label} must be`)), `${field}: ${generation.errors.join(' | ')}`);
    assert.ok(!JSON.stringify(generation).includes(BMC_PASSWORD), field);
    assert.deepEqual(generation.files, []);
  }
});

test('valid reference names are accepted', () => {
  const generation = generateAutoshiftValues(fixtureSource('autoshift', true, {
    bmc_credential_ref: 'edge-bmc.cred', pull_secret_ref: 'edge-pull-secret', secret_source_namespace: 'cluster-install-secrets', mirror_ca_ref_name: 'site-mirror-ca'
  }));
  assert.equal(generation.ok, true, generation.errors.join(' '));
});

test('operator names from Labels that are not names refuse the mapping and are not shown', () => {
  const source = fixtureSource('agent_autoshift', false, {
    labels: `thing: true\nthing-subscription-name: admin:${PASSWORD}\nok: true\nok-subscription-name: fine-operator\nok-channel: stable`
  });
  const airgap = buildAutoshiftAirgapMap(source);
  assert.ok(airgap.errors.some((message) => /package, channel or catalog source name/.test(message)));
  assert.ok(!JSON.stringify(airgap).includes(PASSWORD));
  assert.ok(airgap.operators.flatMap((entry) => entry.packages).every((pkg) => pkg.name === 'fine-operator' || pkg.name === 'multicluster-engine'));
});

test('a Git URL with credentials stops the mapping and never becomes an artifact name', () => {
  const source = fixtureSource('agent_autoshift', true, { git_repo_url: `https://bob:${PASSWORD}@git.example.com/autoshiftv2.git` });
  const airgap = buildAutoshiftAirgapMap(source);
  assert.ok(airgap.errors.some((message) => /username and password/.test(message)));
  assert.ok(!JSON.stringify(airgap).includes(PASSWORD));
  assert.equal(airgap.artifacts.find((artifact) => artifact.kind === 'git')?.name, '(AutoShift Git repository)');
});

test('the mapping refuses to return content that contains a secret', () => {
  const source = fixtureSource('agent_autoshift', false, {
    labels: `acm: true\nacm-subscription-name: advanced-cluster-management\nacm-channel: ${GIT_TOKEN}`
  });
  const airgap = buildAutoshiftAirgapMap(source);
  assert.ok(airgap.errors.length > 0);
  assert.deepEqual(airgap.operators, []);
  assert.deepEqual(airgap.additionalImages, []);
  assert.equal(airgap.imagesetValidation, null);
});

test('scrubbing leaves status labels that merely mention a token or password alone', () => {
  for (const line of ['OpenShift API Token: Available', 'Vault password: needed', 'Git token: set']) {
    assert.equal(scrubMessage(line), line);
  }
});
