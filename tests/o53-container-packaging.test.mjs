/**
 * O5.2.4 / O5.3 — Containerfile packaging evidence.
 *
 * server-modules.test.mjs asserts each require() basename appears as a literal
 * COPY line. That check fails for hubS3SecretDetect.mjs because the image uses
 * `COPY src ./src` (whole tree). This file documents the actual packaging
 * contract for O5 modules and proves they are on disk and reachable from
 * server.js without weakening that older assertion.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const containerfile = fs.readFileSync(path.join(root, 'Containerfile'), 'utf8');
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');

const O53_MODULES = [
  'src/installToolsPrerequisites.mjs',
  'src/installIsoService.mjs',
  'src/installIsoCatalog.mjs',
  'src/installIsoRedact.mjs',
  'src/storeZip.mjs',
  'src/preflightVaultJson.mjs',
  'src/openshiftInstallMethods.mjs',
  'src/airgapAutoshift.mjs',
  'src/InstallIsoConsole.jsx',
  'src/InstallOpenShiftReview.jsx',
  'src/nodeConnectivity.mjs',
  'src/nodeConnectivityService.mjs',
  'src/NodeConnectivityPanel.jsx'
];

test('Containerfile copies the full src tree in build and runtime stages', () => {
  const stages = containerfile.split(/^FROM /m).filter(Boolean);
  assert.ok(stages.length >= 2, 'expected build and runtime stages');
  for (const stage of stages) {
    assert.match(stage, /COPY(?: --chown=\S+)? src \.\/src/, 'stage must COPY src ./src');
  }
});

test('O5.2.4 / O5.3 server modules exist under src/ (image COPY context)', () => {
  for (const rel of O53_MODULES) {
    const full = path.join(root, rel);
    assert.ok(fs.existsSync(full), `${rel} missing from build context`);
    assert.ok(fs.statSync(full).size > 0, `${rel} is empty`);
  }
});

test('server.js loads O5.2.4 / O5.3A backend modules that the image ships via COPY src', () => {
  assert.match(server, /installToolsPrerequisites\.mjs/);
  assert.match(server, /installIsoService\.mjs/);
  assert.match(server, /nodeConnectivityService\.mjs/);
  assert.match(server, /preflightVaultJson\.mjs/);
  // storeZip is transitive via installIsoService — confirm the import resolves.
  const service = fs.readFileSync(path.join(root, 'src/installIsoService.mjs'), 'utf8');
  assert.match(service, /from '\.\/storeZip\.mjs'/);
  assert.ok(fs.existsSync(path.join(root, 'src/storeZip.mjs')));
});

test('runtime check-server-modules still runs in the Containerfile', () => {
  assert.match(containerfile, /node scripts\/check-server-modules\.js/);
  assert.ok(fs.existsSync(path.join(root, 'scripts/check-server-modules.js')));
});

test('hubS3SecretDetect is under src/ and required by server.js (COPY src covers it)', () => {
  assert.match(server, /hubS3SecretDetect\.mjs/);
  assert.ok(fs.existsSync(path.join(root, 'src/hubS3SecretDetect.mjs')));
  // Evidence for the known-failures entry: basename is not a separate COPY line.
  assert.doesNotMatch(
    containerfile,
    /COPY[^\n]*hubS3SecretDetect\.mjs/,
    'expected hubS3SecretDetect to ride on COPY src, not a dedicated COPY line'
  );
});

test('storeZip pure module loads without native deps', async () => {
  const mod = await import(pathToFileURL(path.join(root, 'src/storeZip.mjs')).href);
  const zip = mod.createStoreZip({ 'a.txt': 'hello' });
  assert.ok(Buffer.isBuffer(zip));
  assert.ok(zip.length > 30);
  assert.equal(typeof mod.writeStoreZipFromPaths, 'function');
  assert.equal(typeof mod.estimateStoreZipBytes, 'function');
});

test('installIsoService imports streaming ZIP helpers', () => {
  const service = fs.readFileSync(path.join(root, 'src/installIsoService.mjs'), 'utf8');
  assert.match(service, /writeStoreZipFromPaths/);
  assert.match(service, /estimateStoreZipBytes/);
});
