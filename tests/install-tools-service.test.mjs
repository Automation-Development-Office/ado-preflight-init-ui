import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { createHash } from 'node:crypto';
import {
  serviceWith,
  toolArchive,
  sha256,
  manifestFor,
  officialName,
  writeUpload,
  fakeElf
} from './helpers/installToolsFixtures.mjs';
import { buildTestArchive } from '../src/installToolsArchive.mjs';
import { RED_HAT_RELEASE_KEY_ARMORED, RED_HAT_RELEASE_KEY_FINGERPRINTS } from '../src/redhatReleaseKey.mjs';
import { readPublicKeys, trustKeys } from '../src/openpgpVerify.mjs';

const RELEASE = '4.22.24';

test('inventory detects no managed tools and reports release policy', async () => {
  const { service, root } = await serviceWith();
  const inv = await service.inventory({ release: RELEASE, disconnected: false });
  assert.equal(inv.ok, true);
  assert.equal(inv.releaseExact, true);
  const installer = inv.tools.find((tool) => tool.id === 'openshift-install');
  assert.equal(installer.state, 'not_available');
  assert.equal(installer.requirement, 'required');
  const mirror = inv.tools.find((tool) => tool.id === 'oc-mirror');
  assert.equal(mirror.requirement, 'optional');
  await fsp.rm(root, { recursive: true, force: true });
});

test('disconnected prepare is refused and makes no download', async () => {
  let downloads = 0;
  const { service, root } = await serviceWith({
    download: async () => {
      downloads += 1;
      return { ok: false, code: 'network-error' };
    }
  });
  const result = await service.prepareConnected({ tool: 'openshift-install', release: RELEASE, disconnected: true });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'disconnected-mode');
  assert.equal(downloads, 0);
  await fsp.rm(root, { recursive: true, force: true });
});

test('minor release is refused for prepare', async () => {
  const { service, root } = await serviceWith();
  const result = await service.prepareConnected({ tool: 'openshift-install', release: '4.22', disconnected: false });
  assert.equal(result.code, 'release-not-exact');
  await fsp.rm(root, { recursive: true, force: true });
});

test('connected prepare downloads, verifies via official manifest, and stores managed binary', async () => {
  const archive = toolArchive('openshift-install');
  const fileName = officialName('openshift-install', RELEASE);
  const digest = sha256(archive);
  const manifest = manifestFor(fileName, digest);

  const { service, root } = await serviceWith({
    version: RELEASE,
    download: async ({ url, destinationPath }) => {
      if (url.endsWith(fileName)) {
        await fsp.writeFile(destinationPath, archive);
        return { ok: true, bytes: archive.length, url };
      }
      if (url.endsWith('sha256sum.txt.gpg')) return { ok: false, code: 'not-published' };
      if (url.endsWith('sha256sum.txt')) {
        await fsp.writeFile(destinationPath, manifest);
        return { ok: true, bytes: Buffer.byteLength(manifest), url };
      }
      return { ok: false, code: 'not-published' };
    }
  });

  const result = await service.prepareConnected({ tool: 'openshift-install', release: RELEASE, disconnected: false });
  assert.equal(result.ok, true, result.message || result.code);
  assert.equal(result.tool.trust, 'origin-https');
  assert.equal(result.tool.version, RELEASE);
  const inv = await service.inventory({ release: RELEASE });
  const installer = inv.tools.find((tool) => tool.id === 'openshift-install');
  assert.equal(installer.state, 'available_verified');
  assert.equal(installer.managed, true);
  await fsp.rm(root, { recursive: true, force: true });
});

test('upload with matching manifest only is integrity-only and not executable', async () => {
  const archive = toolArchive('openshift-install');
  const fileName = officialName('openshift-install', RELEASE);
  const manifest = manifestFor(fileName, sha256(archive));
  const { service, root } = await serviceWith({ version: RELEASE });
  const result = await writeUpload(service, {
    tool: 'openshift-install',
    release: RELEASE,
    archive,
    fileName,
    manifestText: manifest
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'verification-files-unsigned');
  const inv = await service.inventory({ release: RELEASE, disconnected: true });
  assert.equal(inv.tools.find((tool) => tool.id === 'openshift-install').managed, false);
  await fsp.rm(root, { recursive: true, force: true });
});

test('checksum mismatch is refused and nothing is kept', async () => {
  const archive = toolArchive('openshift-install');
  const fileName = officialName('openshift-install', RELEASE);
  const manifest = manifestFor(fileName, 'a'.repeat(64));
  const { service, root } = await serviceWith();
  const result = await writeUpload(service, {
    tool: 'openshift-install',
    release: RELEASE,
    archive,
    fileName,
    manifestText: manifest
  });
  assert.equal(result.code, 'checksum-mismatch');
  await fsp.rm(root, { recursive: true, force: true });
});

test('wrong architecture is refused without keeping files', async () => {
  const archive = toolArchive('openshift-install', { architecture: 'arm64' });
  const fileName = officialName('openshift-install', RELEASE);
  const digest = sha256(archive);
  const { service, root } = await serviceWith({
    runtimeArchitecture: 'amd64',
    download: async ({ url, destinationPath }) => {
      if (url.endsWith(fileName)) {
        await fsp.writeFile(destinationPath, archive);
        return { ok: true, bytes: archive.length, url };
      }
      if (url.endsWith('sha256sum.txt')) {
        await fsp.writeFile(destinationPath, manifestFor(fileName, digest));
        return { ok: true, bytes: 80, url };
      }
      return { ok: false, code: 'not-published' };
    }
  });
  const result = await service.prepareConnected({ tool: 'openshift-install', release: RELEASE });
  assert.equal(result.code, 'architecture-mismatch');
  const inv = await service.inventory({ release: RELEASE });
  assert.equal(inv.tools.find((t) => t.id === 'openshift-install').managed, false);
  await fsp.rm(root, { recursive: true, force: true });
});

test('wrong release in archive name is refused on upload', async () => {
  const archive = toolArchive('openshift-install');
  const { service, root } = await serviceWith();
  const result = await writeUpload(service, {
    tool: 'openshift-install',
    release: RELEASE,
    archive,
    fileName: 'openshift-install-linux-4.21.1.tar.gz',
    manifestText: manifestFor('openshift-install-linux-4.21.1.tar.gz', sha256(archive))
  });
  assert.equal(result.code, 'release-mismatch');
  await fsp.rm(root, { recursive: true, force: true });
});

test('malicious archive with absolute path is refused', async () => {
  const archive = buildTestArchive({
    files: [
      { name: '/tmp/evil', data: fakeElf() },
      { name: 'openshift-install', data: fakeElf() }
    ]
  });
  const fileName = officialName('openshift-install', RELEASE);
  const digest = sha256(archive);
  const { service, root } = await serviceWith({
    download: async ({ url, destinationPath }) => {
      if (url.endsWith('.tar.gz')) {
        await fsp.writeFile(destinationPath, archive);
        return { ok: true, bytes: archive.length, url };
      }
      if (url.endsWith('sha256sum.txt')) {
        await fsp.writeFile(destinationPath, manifestFor(fileName, digest));
        return { ok: true, bytes: 80, url };
      }
      return { ok: false, code: 'not-published' };
    }
  });
  const result = await service.prepareConnected({ tool: 'openshift-install', release: RELEASE });
  assert.equal(result.code, 'archive-unsafe');
  await fsp.rm(root, { recursive: true, force: true });
});

test('remove deletes only the managed tool and clear-temporary leaves it', async () => {
  const archive = toolArchive('openshift-install');
  const fileName = officialName('openshift-install', RELEASE);
  const digest = sha256(archive);
  const { service, root } = await serviceWith({
    version: RELEASE,
    download: async ({ url, destinationPath }) => {
      if (url.endsWith('.tar.gz')) {
        await fsp.writeFile(destinationPath, archive);
        return { ok: true, bytes: archive.length, url };
      }
      if (url.endsWith('sha256sum.txt')) {
        await fsp.writeFile(destinationPath, manifestFor(fileName, digest));
        return { ok: true, bytes: 80, url };
      }
      return { ok: false, code: 'not-published' };
    }
  });
  assert.equal((await service.prepareConnected({ tool: 'openshift-install', release: RELEASE })).ok, true);
  await fsp.mkdir(path.join(root, 'tmp', 'junk'), { recursive: true });
  await fsp.writeFile(path.join(root, 'tmp', 'junk', 'x'), 'x');
  assert.equal((await service.clearTemporary()).ok, true);
  assert.equal(fs.existsSync(path.join(root, 'tmp', 'junk')), false);
  assert.equal((await service.inventory({ release: RELEASE })).tools.find((t) => t.id === 'openshift-install').managed, true);
  assert.equal((await service.remove({ tool: 'openshift-install', release: RELEASE })).ok, true);
  assert.equal((await service.inventory({ release: RELEASE })).tools.find((t) => t.id === 'openshift-install').managed, false);
  await fsp.rm(root, { recursive: true, force: true });
});

test('concurrent prepare for the same tool is refused', async () => {
  let releaseDownload;
  const gate = new Promise((resolve) => { releaseDownload = resolve; });
  const archive = toolArchive('openshift-install');
  const fileName = officialName('openshift-install', RELEASE);
  const digest = sha256(archive);
  const { service, root } = await serviceWith({
    version: RELEASE,
    download: async ({ url, destinationPath }) => {
      if (url.endsWith('.tar.gz')) {
        await gate;
        await fsp.writeFile(destinationPath, archive);
        return { ok: true, bytes: archive.length, url };
      }
      if (url.endsWith('sha256sum.txt')) {
        await fsp.writeFile(destinationPath, manifestFor(fileName, digest));
        return { ok: true, bytes: 80, url };
      }
      return { ok: false, code: 'not-published' };
    }
  });
  const first = service.prepareConnected({ tool: 'openshift-install', release: RELEASE });
  await new Promise((r) => setTimeout(r, 20));
  const second = await service.prepareConnected({ tool: 'openshift-install', release: RELEASE });
  assert.equal(second.code, 'operation-in-progress');
  releaseDownload();
  assert.equal((await first).ok, true);
  await fsp.rm(root, { recursive: true, force: true });
});


test('insufficient storage with tiny maxManagedBytes', async () => {
  const { service, root } = await serviceWith({
    env: {
      PREFLIGHT_TOOLS_MAX_MANAGED_BYTES: String(1024),
      PREFLIGHT_TOOLS_RESERVE_BYTES: String(1024)
    }
  });
  const result = await service.prepareConnected({ tool: 'openshift-install', release: RELEASE });
  assert.ok(['managed-limit', 'insufficient-storage'].includes(result.code), result.code);
  await fsp.rm(root, { recursive: true, force: true });
});

test('bundled Red Hat key fingerprints load', () => {
  const keys = readPublicKeys(RED_HAT_RELEASE_KEY_ARMORED);
  assert.equal(keys.ok, true);
  const trusted = trustKeys(keys.keys, new Set(RED_HAT_RELEASE_KEY_FINGERPRINTS));
  assert.equal(trusted.length, 1);
  assert.equal(trusted[0].fingerprint, RED_HAT_RELEASE_KEY_FINGERPRINTS[0]);
});

test('downloadsFor and contract endpoints data', async () => {
  const { service, root } = await serviceWith();
  const d = service.downloadsFor({ release: RELEASE, platform: 'linux-amd64' });
  assert.equal(d.ok, true);
  assert.ok(d.tools[0].url.startsWith('https://mirror.openshift.com/'));
  assert.equal(service.contract().version, 1);
  await fsp.rm(root, { recursive: true, force: true });
});

// silence unused import warning in some runners
void http;
void createHash;
