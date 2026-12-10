/**
 * O1: repair the OpenShift installation contract.
 *
 * Mocks and fixtures only. Nothing here starts an installer, calls Bootstrap, reads a registry
 * or touches a cluster. Server behavior is proven by running the real functions extracted from
 * server.js (tests/helpers/serverFunctions.mjs), not a hand-copied mirror.
 *
 * The golden YAML under tests/fixtures/openshift-install pins what Preflight generates today.
 * It does NOT claim the installer accepts it: see docs/design/openshift-install-contract.md,
 * "Unresolved compatibility questions". Set UPDATE_O1_FIXTURES=1 to rewrite the goldens, then
 * read the diff.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

import { loadServerFunctions } from './helpers/serverFunctions.mjs';
import {
  AGENT_INSTALL_EXECUTION,
  RELEASE_SOURCES,
  buildInstallReadiness,
  buildInstallerPrerequisites,
  checkDisconnectedInstall,
  checkPullSecretCoverage,
  checkTrustBundle
} from '../src/agentInstallChecks.mjs';
import { INSTALL_OPERATIONS, agentApiErrors, agentRequestBody, readinessStatusLabel } from '../src/installOpenShiftOps.mjs';
import { resolveBootstrapExecutionOwnership } from '../src/bootstrapExecutionOwnership.mjs';
import { resolveBootstrapOperationLabels } from '../src/bootstrapOperationLabel.mjs';
import { buildPlannedAutomationSummary } from '../src/plannedAutomation.mjs';
import { buildBootstrapConsoleSummary } from '../src/executionContext.mjs';
import { scanForSecrets } from '../src/secretGuard.mjs';

const require = createRequire(import.meta.url);
let yamlParser = null;
try { yamlParser = require('js-yaml'); } catch { /* optional: structure checks below still run */ }

const FIXTURES = new URL('./fixtures/openshift-install/', import.meta.url);
const read = (name) => fs.readFileSync(new URL(name, FIXTURES), 'utf8');
const readJson = (name) => JSON.parse(read(name));
const clone = (value) => JSON.parse(JSON.stringify(value));
const plain = (value) => JSON.parse(JSON.stringify(value));

const server = loadServerFunctions([
  'validateAgentInstaller',
  'generateAgentInstallerFiles',
  'generateSanitizedAgentInstallerFiles',
  'buildInstallConfig'
]);
const generate = (input, options) => plain(server.generateAgentInstallerFiles(clone(input), options));
const validate = (input, options) => plain(server.validateAgentInstaller(clone(input), options));
const sanitized = (input, options) => plain(server.generateSanitizedAgentInstallerFiles(clone(input), options));

const CONNECTED = readJson('connected-4.18.input.json');
const DISCONNECTED = readJson('disconnected-4.18.5.input.json');
const MIRROR_PEM = read('mirror-ca.synthetic.pem');
// A distinctive line from the middle of the synthetic certificate body.
const CERT_MARK = MIRROR_PEM.split('\n')[3];
const PULL_SECRET_AUTH = 'Zml4dHVyZTpmaXh0dXJl';
const SSH_BODY = 'AAAAC3NzaC1lZDI1NTE5AAAAIFAKEFIXTUREKEYFAKEFIXTUREKEYFAKEFIXTUREKEY';

function golden(name, actual) {
  if (process.env.UPDATE_O1_FIXTURES === '1') fs.writeFileSync(new URL(name, FIXTURES), actual);
  assert.equal(actual, read(name), `${name} changed. If intended, run UPDATE_O1_FIXTURES=1 and review the diff.`);
}

// ---- 1. Connected configuration: unchanged generation, pinned ----------------------------

test('connected 4.18: validation passes and runs no disconnected check', () => {
  const result = validate(CONNECTED, { disconnected: false });
  assert.equal(result.valid, true, result.errors.join('\n'));
  assert.deepEqual(result.checks, []);
  // Connected with an empty mirror is not an error: that is the existing behavior.
  const noMirror = validate({ ...CONNECTED, disconnected_registry: '', additional_trust_bundle: '' }, { disconnected: false });
  assert.equal(noMirror.valid, true);
});

test('connected 4.18: generated YAML matches the versioned golden files', () => {
  const generated = generate(CONNECTED, { disconnected: false });
  assert.equal(generated.valid, true);
  golden('connected-4.18.install-config.yaml', generated.installConfig);
  golden('connected-4.18.agent-config.yaml', generated.agentConfig);
});

test('connected 4.18: generation is the same with or without the new options argument', () => {
  const legacy = generate(CONNECTED);
  const withOption = generate(CONNECTED, { disconnected: false });
  assert.equal(legacy.installConfig, withOption.installConfig);
  assert.equal(legacy.agentConfig, withOption.agentConfig);
});

test('connected 4.18: install-config has the structure the installer documents for bare metal', () => {
  const { installConfig, agentConfig } = generate(CONNECTED, { disconnected: false });
  assert.match(installConfig, /^apiVersion: ["']?v1["']?$/m);
  for (const key of ['baseDomain:', 'metadata:', 'compute:', 'controlPlane:', 'networking:', 'platform:', 'pullSecret:', 'sshKey:']) {
    assert.ok(installConfig.includes(key), `install-config.yaml has ${key}`);
  }
  assert.doesNotMatch(installConfig, /imageContentSources|additionalTrustBundle/);
  assert.match(agentConfig, /^kind: ["']?AgentConfig["']?$/m);
  assert.match(agentConfig, /rendezvousIP: ['"]?192\.0\.2\.10/);
  if (yamlParser) {
    const doc = yamlParser.load(installConfig);
    assert.equal(doc.metadata.name, 'fixture-cluster');
    assert.equal(doc.controlPlane.replicas, 3);
    assert.equal(doc.compute[0].replicas, 1);
    assert.equal(doc.networking.machineNetwork[0].cidr, '192.0.2.0/24');
    assert.deepEqual(Object.keys(doc.platform), ['baremetal']);
    const agent = yamlParser.load(agentConfig);
    assert.equal(agent.hosts.length, 4);
  }
});

// ---- 2. Disconnected: missing configuration is named, never guessed ----------------------

test('disconnected with no mirror configuration: every missing piece is reported by the server validator', () => {
  const input = {
    ...CONNECTED, disconnected: true, openshift_version: '4.18',
    disconnected_registry: '', additional_trust_bundle: ''
  };
  const result = validate(input, { disconnected: true });
  assert.equal(result.valid, false);
  const text = result.errors.join('\n');
  assert.match(text, /mirror registry mappings/i);
  assert.match(text, /exact release/i);
  assert.match(text, /mirror registry CA|publicly trusted/i);
  const byId = Object.fromEntries(result.checks.map((row) => [row.id, row.status]));
  assert.equal(byId['mirror-mappings'], 'fail');
  assert.equal(byId['release-version'], 'fail');
  assert.equal(byId['registry-trust'], 'fail');
  assert.equal(byId['pull-secret-coverage'], 'fail');
});

test('disconnected is decided by the caller: the same input is valid connected and invalid disconnected', () => {
  const input = { ...CONNECTED, openshift_version: '4.18' };
  assert.equal(validate(input, { disconnected: false }).valid, true);
  assert.equal(validate(input, { disconnected: true }).valid, false);
  assert.equal(validate(input).valid, true, 'no option means no disconnected check (existing callers)');
  // A body that merely carries disconnected:true does not switch the validator on by itself.
  assert.equal(validate({ ...input, disconnected: true }).valid, true);
});

test('disconnected valid synthetic fixture: passes, with golden YAML that keeps the mirror port and path', () => {
  const result = validate(DISCONNECTED, { disconnected: true });
  assert.equal(result.valid, true, result.errors.join('\n'));
  assert.ok(result.checks.every((row) => row.status === 'pass' || row.status === 'warn' || row.status === 'not_checked'), JSON.stringify(result.checks));
  const generated = generate(DISCONNECTED, { disconnected: true });
  assert.equal(generated.valid, true);
  golden('disconnected-4.18.5.install-config.yaml', generated.installConfig);
  golden('disconnected-4.18.5.agent-config.yaml', generated.agentConfig);
  assert.match(generated.installConfig, /imageContentSources:/);
  assert.match(generated.installConfig, /mirror\.example\.test:8443\/ocp4\/openshift4/);
  assert.match(generated.installConfig, /additionalTrustBundle:/);
  if (yamlParser) {
    const doc = yamlParser.load(generated.installConfig);
    assert.equal(doc.imageContentSources.length, 2);
    assert.deepEqual(doc.imageContentSources.map((entry) => entry.source).sort(), [...RELEASE_SOURCES].sort());
  }
});

test('disconnected: a release repository missing from the mappings is named', () => {
  const input = { ...DISCONNECTED, disconnected_registry: 'quay.io/openshift-release-dev/ocp-release: mirror.example.test:8443/ocp4/openshift4' };
  const result = validate(input, { disconnected: true });
  assert.equal(result.valid, false);
  assert.match(result.errors.join('\n'), /ocp-v4\.0-art-dev/);
});

test('disconnected: a minor version alone is not enough, an exact release (with or without a suffix) is', () => {
  assert.equal(validate({ ...DISCONNECTED, openshift_version: '4.18' }, { disconnected: true }).valid, false);
  assert.equal(validate({ ...DISCONNECTED, openshift_version: '4.18.5' }, { disconnected: true }).valid, true);
  assert.equal(validate({ ...DISCONNECTED, openshift_version: '4.19.0-rc.2' }, { disconnected: true }).valid, true);
});

test('disconnected: the pull secret must carry a credential for the mirror registry', () => {
  const noEntry = { ...DISCONNECTED, pull_secret: CONNECTED.pull_secret };
  const missing = validate(noEntry, { disconnected: true });
  assert.equal(missing.valid, false);
  assert.match(missing.errors.join('\n'), /no entry for the mirror registry "mirror\.example\.test:8443"/);

  const emptyEntry = { ...DISCONNECTED, pull_secret: JSON.stringify({ auths: { 'mirror.example.test:8443': {} } }) };
  assert.match(validate(emptyEntry, { disconnected: true }).errors.join('\n'), /holds no credential/);

  const noAuths = { ...DISCONNECTED, pull_secret: '{}' };
  assert.match(validate(noAuths, { disconnected: true }).errors.join('\n'), /no "auths" section/);

  // A path-prefixed key (host/path) covers a mirror under that path; a host-only key covers the host.
  const scoped = { ...DISCONNECTED, pull_secret: JSON.stringify({ auths: { 'mirror.example.test:8443/ocp4': { auth: PULL_SECRET_AUTH } } }) };
  assert.equal(validate(scoped, { disconnected: true }).valid, true);
  const wrongPort = { ...DISCONNECTED, pull_secret: JSON.stringify({ auths: { 'mirror.example.test': { auth: PULL_SECRET_AUTH } } }) };
  assert.equal(validate(wrongPort, { disconnected: true }).valid, false, 'a different port is a different registry');
});

test('disconnected: registry trust is required, or an explicit statement that it is not needed', () => {
  const none = { ...DISCONNECTED, additional_trust_bundle: '' };
  assert.match(validate(none, { disconnected: true }).errors.join('\n'), /mirror registry CA/);

  const stated = validate({ ...none, registry_trust_not_required: true }, { disconnected: true });
  assert.equal(stated.valid, true);
  assert.match(stated.warnings.join('\n'), /cannot check that/);
  const row = stated.checks.find((item) => item.id === 'registry-trust');
  assert.equal(row.status, 'warn');
  assert.match(row.detail, /your statement, not a check/);

  assert.match(validate({ ...none, additional_trust_bundle: 'not a certificate' }, { disconnected: true }).errors.join('\n'), /no PEM certificate/);
});

test('trust bundle checks: expired, not yet valid and a private key, without echoing the bundle', () => {
  const now = new Date();
  assert.deepEqual(checkTrustBundle(MIRROR_PEM, now).errors, []);
  const expired = checkTrustBundle(MIRROR_PEM, new Date('2200-01-01T00:00:00Z'));
  assert.match(expired.errors.join(' '), /expired/);
  const early = checkTrustBundle(MIRROR_PEM, new Date('1990-01-01T00:00:00Z'));
  assert.match(early.warnings.join(' '), /not valid yet/);
  const soon = checkTrustBundle(MIRROR_PEM, new Date('2126-10-20T00:00:00Z'));
  assert.match(soon.warnings.join(' '), /expires within 30 days/);
  const withKey = checkTrustBundle(`${MIRROR_PEM}\n-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----`, now);
  assert.match(withKey.errors.join(' '), /private key/);
  const broken = checkTrustBundle('-----BEGIN CERTIFICATE-----\nnotbase64!!\n-----END CERTIFICATE-----', now);
  assert.match(broken.errors.join(' '), /cannot be read/);
  for (const outcome of [expired, early, soon, withKey, broken]) {
    const text = JSON.stringify(outcome);
    assert.equal(text.includes(CERT_MARK), false);
    assert.equal(text.includes('BEGIN CERTIFICATE'), false);
  }
});

test('pull-secret coverage reports key names only and never a credential', () => {
  const coverage = checkPullSecretCoverage(DISCONNECTED.pull_secret, ['mirror.example.test:8443/ocp4/openshift4']);
  assert.deepEqual(coverage.covered, ['mirror.example.test:8443']);
  assert.equal(JSON.stringify(coverage).includes(PULL_SECRET_AUTH), false);
  const unreadable = checkPullSecretCoverage('{not json', ['mirror.example.test:8443/x']);
  assert.equal(unreadable.unreadable, true);
  assert.deepEqual(unreadable.errors, [], 'the base validator already reports invalid JSON');
});

// ---- 3. Verified versus not checked ------------------------------------------------------

test('readiness: network and content checks are "not checked", and nothing claims verified or ready', () => {
  const checks = checkDisconnectedInstall(DISCONNECTED);
  const readiness = buildInstallReadiness({
    disconnected: true, errors: [], warnings: [], disconnectedChecks: checks.checks, localArtifacts: true,
    prerequisites: buildInstallerPrerequisites({ installerPath: '/usr/bin/openshift-install', ocPath: '', installDirWritable: true, releaseVersion: '4.18.5' })
  });
  assert.equal(readiness.mode, 'disconnected');
  assert.equal(readiness.registryContentVerified, false);
  assert.equal(readiness.installationReady, false);
  assert.equal(readiness.executionEnabled, false);
  const tier = (id) => readiness.tiers.find((item) => item.id === id);
  assert.equal(tier('registry').rows.length, 3);
  assert.ok(tier('registry').rows.every((row) => row.status === 'not_checked'));
  assert.ok(tier('infrastructure').rows.every((row) => row.status === 'not_checked'));
  // Legacy path probe cannot claim version match; managed inventory is the authoritative path (O5.2.4).
  assert.equal(tier('installer').rows.find((row) => row.id === 'installer-version').status, 'not_checked');
  assert.equal(tier('execution').rows.find((row) => row.id === 'start').status, 'unavailable');
  assert.equal(readiness.executionEnabled, false);
  const text = JSON.stringify(readiness);
  assert.equal(text.includes('"registryContentVerified":true'), false);
  assert.equal(text.includes('"installationReady":true'), false);
});

test('readiness: a connected install does not list mirror checks, and a failed form fails tier 1', () => {
  const connected = buildInstallReadiness({ disconnected: false, errors: ['x'], warnings: [], disconnectedChecks: [], localArtifacts: null });
  assert.equal(connected.mode, 'connected');
  assert.equal(connected.tiers.find((item) => item.id === 'registry').rows[0].status, 'info');
  assert.equal(connected.tiers.find((item) => item.id === 'configuration').status, 'fail');
  assert.equal(connected.installationReady, false);
});

test('installer prerequisites: a missing binary fails, and legacy probe does not claim managed download denial', () => {
  const missing = buildInstallerPrerequisites({ installerPath: '', ocPath: '', installDirWritable: false });
  assert.equal(missing.status, 'fail');
  assert.match(missing.checks[0].detail, /Installation Tools|PREFLIGHT_TOOLS_DIR/);
  assert.doesNotMatch(missing.checks[0].detail, /never downloads/);
  const present = buildInstallerPrerequisites({ installerPath: '/x/openshift-install', ocPath: '/x/oc', installDirWritable: true, releaseVersion: '4.22.24' });
  assert.equal(present.checks.find((row) => row.id === 'installer-version').status, 'not_checked');
  assert.ok(['not_checked', 'warn', 'pass'].includes(present.status));
});

test('the execution gate is a constant that is off', () => {
  assert.equal(AGENT_INSTALL_EXECUTION.enabled, false);
  assert.ok(Object.isFrozen(AGENT_INSTALL_EXECUTION));
  assert.match(AGENT_INSTALL_EXECUTION.reason, /\/api\/openshift-agent\/run|Installation Console/);
});

// ---- 4. No secrets in sanitized downloads, previews, failures or logs --------------------

function assertNoSecrets(text, label) {
  assert.equal(text.includes(PULL_SECRET_AUTH), false, `${label}: pull secret credential`);
  assert.equal(text.includes(SSH_BODY), false, `${label}: ssh key`);
  assert.equal(text.includes(CERT_MARK), false, `${label}: certificate body`);
  assert.equal(text.includes('mirror.example.test'), false, `${label}: mirror host`);
  assert.equal(text.includes('fixture-cluster'), false, `${label}: cluster name`);
  // The placeholders are shaped like a pull secret and a certificate on purpose, so only a key block is scanned for.
  assert.deepEqual(scanForSecrets(text).filter((kind) => /private key/.test(kind)), [], `${label}: secret scan`);
}

test('sanitized download of a valid disconnected input passes and carries no real value', () => {
  const result = sanitized(DISCONNECTED, { disconnected: true });
  assert.equal(result.valid, true, (result.errors || []).join('\n'));
  assert.equal(result.sanitized, true);
  const everything = [result.installConfig, result.agentConfig, result.readme, ...Object.values(result.additionalManifests || {})].join('\n');
  assertNoSecrets(everything, 'sanitized');
  assert.match(result.installConfig, /imageContentSources:/, 'the sanitized file still shows the mirror structure');
});

test('sanitized download still validates the REAL input first, so a bad disconnected input is refused', () => {
  const result = sanitized({ ...DISCONNECTED, additional_trust_bundle: '' }, { disconnected: true });
  assert.equal(result.valid, false);
  assert.match(result.errors.join('\n'), /mirror registry CA/);
});

test('masked preview: structure intact, credentials withheld', () => {
  const generated = generate(DISCONNECTED, { disconnected: true, maskSecrets: true });
  assert.equal(generated.valid, true);
  const text = generated.installConfig;
  assert.equal(text.includes(PULL_SECRET_AUTH), false);
  assert.equal(text.includes(SSH_BODY), false);
  assert.equal(text.includes(CERT_MARK), false);
  assert.match(text, /pullSecret: .*withheld/);
  assert.match(text, /sshKey: .*withheld/);
  assert.match(text, /additionalTrustBundle: .*withheld/);
  assert.match(text, /imageContentSources:/);
  assert.match(text, /mirror\.example\.test:8443\/ocp4\/openshift4/, 'non-secret structure stays visible');
  // The unmasked file is unchanged.
  assert.ok(generate(DISCONNECTED, { disconnected: true }).installConfig.includes(PULL_SECRET_AUTH));
});

test('masked preview withholds proxy credentials', () => {
  const input = { ...CONNECTED, proxy_http: 'http://user:s3cretpass@proxy.example.test:3128', proxy_https: 'http://user:s3cretpass@proxy.example.test:3128' };
  const text = generate(input, { maskSecrets: true }).installConfig;
  assert.equal(text.includes('s3cretpass'), false);
  assert.match(text, /proxy\.example\.test:3128/);
});

test('an invalid result never carries the normalized config (it holds the pull secret and SSH key)', () => {
  const broken = { ...DISCONNECTED, machine_network_cidr: 'nonsense' };
  for (const result of [generate(broken, { disconnected: true }), sanitized(broken, { disconnected: true })]) {
    assert.equal(result.valid, false);
    assert.equal('config' in result, false);
    const text = JSON.stringify(result);
    assert.equal(text.includes(PULL_SECRET_AUTH), false);
    assert.equal(text.includes(SSH_BODY), false);
    assert.equal(text.includes(CERT_MARK), false);
  }
});

test('validation messages never quote the pull secret, key or certificate', () => {
  const result = validate({ ...DISCONNECTED, additional_trust_bundle: `${MIRROR_PEM}\n-----BEGIN PRIVATE KEY-----\nQUJD\n-----END PRIVATE KEY-----` }, { disconnected: true });
  const text = JSON.stringify({ errors: result.errors, warnings: result.warnings, checks: result.checks });
  assert.equal(text.includes(PULL_SECRET_AUTH), false);
  assert.equal(text.includes(CERT_MARK), false);
  assert.equal(text.includes('QUJD'), false);
});

// ---- 5. Ownership and labels -------------------------------------------------------------

const INSTALL_OCP = { pre_installs: { openshift_agent_enabled: true, openshift_agent_flag: true } };

test('Install OpenShift is owned by the agent installer: not executable, not "Run", no Bootstrap plan', () => {
  const ownership = resolveBootstrapExecutionOwnership({ data: INSTALL_OCP, preferredOperation: 'install-openshift' });
  assert.equal(ownership.owner, 'install-openshift');
  assert.equal(ownership.executable, false);
  assert.equal(ownership.agentInstall, true);
  assert.equal(ownership.bootstrapButtonLabel, 'Start installation');
  assert.match(ownership.reason, /agent installer, not Bootstrap/);
  assert.match(ownership.reason, /Installation Console/);

  const labels = resolveBootstrapOperationLabels({ data: INSTALL_OCP, preferredOperation: 'install-openshift' });
  assert.equal(labels.executable, false);
  assert.doesNotMatch(labels.bootstrapButtonLabel, /^Run /);
  assert.equal(labels.bootstrapAgainLabel, 'Start installation');

  assert.equal(buildPlannedAutomationSummary({ data: INSTALL_OCP, preferredOperation: 'install-openshift' }), null,
    'no Bootstrap planned-automation summary for an operation Bootstrap does not perform');
});

test('Step 6 context for Install OpenShift states that Bootstrap does not install it', () => {
  const context = buildBootstrapConsoleSummary({ data: INSTALL_OCP, quickAction: null, activeQuickOperation: 'install-openshift' });
  assert.equal(context.executable, false);
  assert.match(context.selectionDetail, /Generate ISO|Installation Console/);
  assert.notEqual(context.selectionLabel, 'No Bootstrap selection');
});

test('legacy Bootstrap ownership is unchanged for every other operation', () => {
  assert.equal(resolveBootstrapExecutionOwnership({ data: {}, preferredOperation: 'install-aap' }).bootstrapButtonLabel, 'Run AAP Install');
  assert.equal(resolveBootstrapExecutionOwnership({ data: {}, preferredOperation: 'install-aap' }).executable, true);
  const components = {
    components: ['openshift'], component_apps: { openshift: ['grafana'] }, openshift: { api_host: 'https://api.example.test:6443' }
  };
  const owned = resolveBootstrapExecutionOwnership({ data: components, preferredOperation: null });
  assert.equal(owned.owner, 'components');
  assert.equal(owned.executable, true);
  assert.equal(owned.bootstrapButtonLabel, 'Run Bootstrap');
  assert.equal(owned.agentInstall, undefined);
});

test('Components work selected with Install OpenShift does not move the run to Bootstrap (O1.1)', () => {
  const mixed = {
    ...INSTALL_OCP,
    components: ['openshift'], component_apps: { openshift: ['grafana'] }, openshift: { api_host: 'https://api.example.test:6443' }
  };
  const ownership = resolveBootstrapExecutionOwnership({ data: mixed, preferredOperation: 'install-openshift' });
  assert.equal(ownership.owner, 'install-openshift');
  assert.equal(ownership.executable, false);
  assert.equal(ownership.agentInstall, true);
  assert.equal(ownership.savedComponentsExcluded, true);
});

// ---- 6. Operations vocabulary ------------------------------------------------------------

test('operations: the prepare operations are available, start and monitor are not', () => {
  const byId = Object.fromEntries(INSTALL_OPERATIONS.map((op) => [op.id, op]));
  assert.deepEqual(INSTALL_OPERATIONS.map((op) => op.label), [
    'Validate', 'Generate and preview', 'Download sanitized files', 'Prepare installation bundle', 'Generate Agent ISO', 'Monitor installation'
  ]);
  for (const id of ['validate', 'generate', 'download', 'prepare']) assert.equal(byId[id].available, true, id);
  for (const id of ['start', 'monitor']) assert.equal(byId[id].available, false, id);
  assert.match(byId.prepare.summary, /does not start an installation/);
});

test('operations helpers', () => {
  assert.deepEqual(agentRequestBody({ a: 1 }, true), { a: 1, disconnected: true });
  assert.deepEqual(agentRequestBody({ a: 1, disconnected: true }, false), { a: 1, disconnected: false });
  assert.deepEqual(agentRequestBody(null, undefined), { disconnected: false });
  assert.deepEqual(agentApiErrors(JSON.stringify({ errors: ['one', 'two'] }), 400), ['one', 'two']);
  assert.deepEqual(agentApiErrors(JSON.stringify({ error: 'nope' }), 409), ['nope']);
  assert.deepEqual(agentApiErrors('<html>', 502), ['The request failed with status 502.']);
  assert.equal(readinessStatusLabel('not_checked'), 'Not checked');
  assert.equal(readinessStatusLabel('pass'), 'Passed');
});

// ---- 7. UI wiring (static): nothing here can start Bootstrap or the installer ------------

const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const panel = fs.readFileSync(new URL('../src/InstallOpenShiftOperations.jsx', import.meta.url), 'utf8');
const codeOnly = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

test('the operations panel never calls Bootstrap or the run endpoint', () => {
  const body = codeOnly(panel);
  assert.doesNotMatch(body, /\/api\/bootstrap/);
  assert.doesNotMatch(body, /openshift-agent\/run/);
  assert.doesNotMatch(body, /runBootstrapInsideContainer/);
  for (const endpoint of ['validate', 'generate?mask=1', 'download-sanitized', 'export-bundle', 'prerequisites']) {
    assert.ok(body.includes(`/api/openshift-agent/${endpoint}`), endpoint);
  }
});

test('App.jsx: Bootstrap refuses an Install OpenShift owner before it changes any state or sends a request', () => {
  const handler = app.slice(app.indexOf('const runBootstrapInsideContainer = async'), app.indexOf('const runDeployToOpenShift = async'));
  const guard = handler.indexOf('installOpenShiftOwned');
  assert.ok(guard > 0);
  assert.ok(guard < handler.indexOf("setBootstrapStatus('running')"));
  assert.ok(guard < handler.indexOf('fetch('));
  assert.match(handler.slice(guard, guard + 600), /return;/);
});

test('App.jsx: the workspace and Step 6 render the panel; Install OpenShift owns the shared console', () => {
  // Previous contract (pre-O5.2): two separate Step 6 cards —
  //   installOpenShiftOwned && (...)  and  !installOpenShiftOwned && (...)
  //   plus a second <InstallOpenShiftOperations> in the install card.
  // New contract (O5.2 shared Bootstrap Console): one Step 6 card with
  //   data-testid={installOpenShiftOwned ? 'install-openshift-step6' : 'bootstrap-console-step6'}
  // Equivalent functionality: workspace nodes still mount InstallOpenShiftOperations;
  // Step 6 Advanced handoff lives inside InstallIsoConsole (single advanced block);
  // Bootstrap run chrome stays gated by !installOpenShiftOwned inside the shared card.
  assert.equal((app.match(/<InstallOpenShiftOperations/g) || []).length, 1);
  assert.match(
    app,
    /data-testid=\{installOpenShiftOwned \? 'install-openshift-step6' : 'bootstrap-console-step6'\}/
  );
  assert.match(app, /workspace && stage === 'nodes' && \(\s*<div[^>]*>\s*<InstallOpenShiftOperations/);
  assert.match(app, /\{!installOpenShiftOwned && \([\s\S]*renderAnsibleExtraArgsCollapsible/);
});

test('App.jsx: every installer API call carries the connected/disconnected choice', () => {
  assert.match(app, /const agentInstallerRequest = \(\) => agentRequestBody\(\s*agentInstallerConfig\(\),\s*disconnectedState\(data\)\.value/);
  const fn = (name) => app.slice(app.indexOf(`const ${name} = async`), app.indexOf('};', app.indexOf(`const ${name} = async`)));
  assert.match(fn('callAgentInstallerApi'), /agentInstallerRequest\(\)/);
  assert.match(fn('exportInstallationBundle'), /agentInstallerRequest\(\)/);
  // Previous contract: 4 getBody sites (workspace ops, Step 5 review, Step 6 ISO, Step 6 Advanced ops).
  // Then: workspace ops + Step 5 review + Step 6 InstallIsoConsole (Advanced inside ISO console).
  // O5.3: + NodeConnectivityPanel on Step 6.
  assert.equal((app.match(/getBody=\{agentInstallerRequest\}/g) || []).length, 4);
});

test('App.jsx: the old "Run OpenShift Install" wording is gone from the UI sources', () => {
  for (const file of ['src/App.jsx', 'src/bootstrapExecutionOwnership.mjs', 'src/bootstrapOperationLabel.mjs', 'src/step6ConsolePhase.mjs']) {
    assert.doesNotMatch(fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), /Run OpenShift Install/, file);
  }
  assert.doesNotMatch(app, /Bootstrap runs on Step 6/);
});

test('the version field accepts an exact release and the trust statement appears only when disconnected', () => {
  assert.match(app, /data-testid="agent-openshift-version"/);
  assert.match(app, /disconnectedState\(data\)\.value && \(\s*<GridItem span=\{12\}>\s*<Checkbox\s+id="agent-registry-trust-not-required"/);
  assert.match(app, /registry_trust_not_required: false/);
});
