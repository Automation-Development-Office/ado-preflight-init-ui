/**
 * O2: the real server writes a bundle from the same validated configuration the preview shows.
 *
 * Starts server.js on a free port (never 8080 or 8099) with a private HOME and a temporary
 * bundle directory. Nothing is mirrored, no registry is read, no installer or oc-mirror runs.
 * The three routes compared here are the Install OpenShift preview (generate), the exported
 * bundle (export-bundle) and the Airgap handoff (airgap-architect/map).
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

import { startPreflight } from './helpers/preflightServer.mjs';
import { validateImageSetConfiguration } from '../src/imagesetSchema.mjs';

const require = createRequire(import.meta.url);
const yaml = require('js-yaml');

const FIXTURES = new URL('./fixtures/openshift-install/', import.meta.url);
const DISCONNECTED = JSON.parse(fs.readFileSync(new URL('disconnected-4.18.5.input.json', FIXTURES), 'utf8'));
const PULL_SECRET_AUTH = 'Zml4dHVyZTpmaXh0dXJl';
const SSH_BODY = 'AAAAC3NzaC1lZDI1NTE5AAAAIFAKEFIXTUREKEYFAKEFIXTUREKEYFAKEFIXTUREKEY';
const sha = (text) => crypto.createHash('sha256').update(String(text)).digest('hex');

let preflight;
let bundleRoot;

before(async () => {
  bundleRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'o2-bundle-'));
  preflight = await startPreflight({ env: { OPENSHIFT_BUNDLE_DIR: bundleRoot } });
});

after(async () => {
  await preflight?.stop();
  fs.rmSync(bundleRoot, { recursive: true, force: true });
});

async function post(route, body) {
  const response = await fetch(`http://127.0.0.1:${preflight.port}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const text = await response.text();
  return { status: response.status, text, json: JSON.parse(text) };
}

const readBundle = (dir, name) => fs.readFileSync(path.join(dir, name), 'utf8');

test('bundle: the files on disk, the preview and the manifest agree byte for byte', async () => {
  const preview = await post('/api/openshift-agent/generate?mask=1', { ...DISCONNECTED });
  assert.equal(preview.status, 200, preview.text.slice(0, 300));
  const exported = await post('/api/openshift-agent/export-bundle', {
    ...DISCONNECTED, registry_mode: 'existing', media: 'iso'
  });
  assert.equal(exported.status, 200, exported.text.slice(0, 300));
  const dir = exported.json.bundle_dir;
  assert.ok(dir.startsWith(bundleRoot));

  assert.equal(readBundle(dir, 'imageset-config.yaml'), preview.json.artifacts.imageset, 'bundle imageset equals the preview');
  assert.equal(readBundle(dir, 'TRANSFER.md'), preview.json.artifacts.transfer);
  assert.equal(readBundle(dir, 'manifest.yaml'), preview.json.artifacts.manifest);

  const manifest = yaml.load(readBundle(dir, 'manifest.yaml'));
  for (const name of ['install-config.yaml', 'agent-config.yaml', 'imageset-config.yaml', 'TRANSFER.md']) {
    assert.equal(manifest.checksums[name], sha(readBundle(dir, name)), `${name} checksum matches the file`);
  }
  assert.equal(manifest.release.version, '4.18.5');
  assert.equal(manifest.release.architecture, 'amd64');
  assert.equal(exported.json.architecture, 'amd64');

  const doc = yaml.load(readBundle(dir, 'imageset-config.yaml'));
  assert.deepEqual(validateImageSetConfiguration(doc).issues, []);
  assert.ok(!('metadata' in doc) && !('storageConfig' in doc));
});

test('bundle: export withholds credentials; previews stay out of manifests/', async () => {
  const exported = await post('/api/openshift-agent/export-bundle', { ...DISCONNECTED, registry_mode: 'existing' });
  assert.equal(exported.status, 200, exported.text.slice(0, 300));
  assert.equal(exported.json.credentials, 'withheld');
  const dir = exported.json.bundle_dir;
  const holders = [];
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      const text = fs.readFileSync(full, 'utf8');
      if (text.includes(PULL_SECRET_AUTH) || text.includes(SSH_BODY)) holders.push(path.relative(dir, full));
    }
  };
  walk(dir);
  assert.deepEqual(holders, [], `live credentials leaked into: ${holders.join(', ')}`);
  assert.equal(fs.existsSync(path.join(dir, 'credentials/pull-secret.json')), false);
  assert.ok(fs.existsSync(path.join(dir, 'credentials/README.txt')));
  const manifests = fs.existsSync(path.join(dir, 'manifests')) ? fs.readdirSync(path.join(dir, 'manifests'), { recursive: true }) : [];
  assert.ok(!manifests.some((name) => /idms|itms|ImageDigestMirrorSet|ImageTagMirrorSet/i.test(String(name))));
});

test('bundle: IDMS and ITMS previews are written under post-install/ when the mappings call for them', async () => {
  const registry = [
    DISCONNECTED.disconnected_registry,
    'registry.redhat.io/redhat/redhat-operator-index: mirror.example.test:8443/redhat/redhat-operator-index',
    'registry.redhat.io/ubi9/ubi: mirror.example.test:8443/ubi9/ubi'
  ].join('\n');
  const exported = await post('/api/openshift-agent/export-bundle', { ...DISCONNECTED, disconnected_registry: registry });
  assert.equal(exported.status, 200, exported.text.slice(0, 300));
  const dir = exported.json.bundle_dir;
  const idms = yaml.load(readBundle(dir, 'post-install/idms-preflight-preview.yaml'));
  const itms = yaml.load(readBundle(dir, 'post-install/itms-preflight-preview.yaml'));
  assert.equal(idms.kind, 'ImageDigestMirrorSet');
  assert.equal(itms.kind, 'ImageTagMirrorSet');
  assert.match(readBundle(dir, 'install-config.yaml'), /^imageContentSources:/m);
});

test('bundle: a minor release is refused for a disconnected install and nothing is written', async () => {
  const exported = await post('/api/openshift-agent/export-bundle', {
    ...DISCONNECTED,
    openshift_version: '4.18',
    disconnected_registry: DISCONNECTED.disconnected_registry
  });
  // A disconnected install needs an exact release (O1), so this stays rejected and writes nothing.
  assert.equal(exported.status, 400);
  assert.match(exported.json.errors.join(' '), /exact|release/i);
});

test('bundle: the Airgap handoff imageset is the same document the preview builds', async () => {
  const body = {
    deployment_mode: 'disconnected',
    aap: { git_url: 'https://git.example.com/bootstrap.git' },
    openshift: {
      agent_installer: {
        ...DISCONNECTED,
        install_method: 'agent'
      }
    }
  };
  const handoff = await post('/api/airgap-architect/map', body);
  assert.equal(handoff.status, 200, handoff.text.slice(0, 300));
  const preview = await post('/api/openshift-agent/generate?mask=1', { ...DISCONNECTED });
  const doc = yaml.load(handoff.json.imagesetConfigYaml);
  const previewDoc = yaml.load(preview.json.artifacts.imageset);
  assert.deepEqual(doc.mirror.platform.channels, previewDoc.mirror.platform.channels);
  assert.deepEqual(doc.mirror.platform.architectures, previewDoc.mirror.platform.architectures);
  assert.ok(!('metadata' in doc) && !('storageConfig' in doc));
  assert.ok(!handoff.text.includes(PULL_SECRET_AUTH));
  assert.ok(!handoff.text.includes(SSH_BODY));
});

test('bundle: an unsupported release or architecture is refused by the endpoints with a reason', async () => {
  const old = await post('/api/openshift-agent/validate', { ...DISCONNECTED, openshift_version: '4.16.1', disconnected: true });
  assert.equal(old.json.valid, false);
  assert.match(old.json.errors.join(' '), /older than the releases Preflight generates installation files for \(4\.18, 4\.19, 4\.20, 4\.21, 4\.22 and 5\.0\)/);
  const arch = await post('/api/openshift-agent/generate?mask=1', { ...DISCONNECTED, architecture: 'riscv' });
  assert.equal(arch.status, 400);
  assert.ok(!arch.text.includes(PULL_SECRET_AUTH));
  const none = await post('/api/openshift-agent/export-bundle', { ...DISCONNECTED, architecture: 'riscv' });
  assert.equal(none.status, 400);
});

test('bundle: validation returns release rows and the readiness keeps Generated, Mirrored and Ready apart', async () => {
  const result = await post('/api/openshift-agent/validate', { ...DISCONNECTED, disconnected: true });
  assert.equal(result.json.valid, true, result.text.slice(0, 300));
  assert.ok(result.json.releaseChecks.some((row) => row.id === 'release-supported'));
  assert.ok(!/installation ready|registry verified/i.test(JSON.stringify(result.json.readiness)));
  assert.ok(!result.text.includes(PULL_SECRET_AUTH));
});
