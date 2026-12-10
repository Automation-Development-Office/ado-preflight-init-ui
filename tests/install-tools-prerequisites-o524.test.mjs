/**
 * O5.2.4 — prepared managed tools must satisfy installer prerequisites the same way
 * Installation Tools reports them (no contradictory OPENSHIFT_INSTALL_BIN / "never downloads").
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInstallToolsService } from '../src/installToolsService.mjs';
import {
  buildInstallerPrerequisitesFromInventory,
  buildExecutionReadinessRows
} from '../src/installToolsPrerequisites.mjs';
import { buildInstallReadiness, buildInstallerPrerequisites } from '../src/agentInstallChecks.mjs';

function managedMeta({ tool, release, version, trust = 'publisher-signed', executable = true, architecture = 'amd64' }) {
  return {
    tool,
    release,
    architecture,
    version,
    trust,
    executable,
    bytes: 1024,
    archiveSha256: 'a'.repeat(64),
    binarySha256: 'b'.repeat(64),
    source: 'download',
    preparedAt: '2026-12-09T21:46:57.346Z',
    fingerprint: '567E347AD0044ADE55BA8A5F199E2F91FD431D51'
  };
}

async function seedManaged(root, tool, release, version, { executable = true, trust = 'publisher-signed' } = {}) {
  const dir = path.join(root, 'managed', tool, release, 'amd64');
  const binDir = path.join(dir, 'bin');
  await fsp.mkdir(binDir, { recursive: true, mode: 0o750 });
  const binary = path.join(binDir, tool === 'oc' ? 'oc' : tool === 'oc-mirror' ? 'oc-mirror' : 'openshift-install');
  await fsp.writeFile(binary, '#!/bin/sh\necho version stub\n', { mode: executable ? 0o750 : 0o640 });
  await fsp.writeFile(
    path.join(dir, 'meta.json'),
    JSON.stringify(managedMeta({ tool, release, version, executable, trust }), null, 2),
    { mode: 0o640 }
  );
  return binary;
}

test('O5.2.4: prepared trusted installer is pass across inventory + prerequisites + readiness', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'o524-tools-'));
  try {
    await seedManaged(root, 'openshift-install', '4.22.24', '4.22.24');
    await seedManaged(root, 'oc', '4.22.24', '4.22.0');
    const service = createInstallToolsService({
      env: { PREFLIGHT_TOOLS_DIR: root, PREFLIGHT_TOOLS_DOWNLOADS: 'false' },
      runtimeArchitecture: 'amd64',
      probeVersion: async () => ({ ok: true, version: '4.22.24' })
    });
    const inventory = await service.inventory({
      release: '4.22.24',
      disconnected: false,
      targetArchitecture: 'amd64'
    });
    assert.equal(inventory.ok, true);
    const installer = inventory.tools.find((t) => t.id === 'openshift-install');
    const oc = inventory.tools.find((t) => t.id === 'oc');
    assert.equal(installer.state, 'available_verified');
    assert.equal(installer.managed, true);
    assert.equal(oc.state, 'available_verified');
    assert.equal(oc.managed, true);

    const prerequisites = buildInstallerPrerequisitesFromInventory(inventory, {
      installDirWritable: true,
      releaseVersion: '4.22.24'
    });
    assert.equal(prerequisites.source, 'managed-tools-inventory');
    assert.equal(prerequisites.status, 'pass');
    assert.equal(prerequisites.checks.find((c) => c.id === 'openshift-install').status, 'pass');
    assert.equal(prerequisites.checks.find((c) => c.id === 'installer-version').status, 'pass');
    assert.equal(prerequisites.checks.find((c) => c.id === 'oc').status, 'pass');
    assert.match(prerequisites.checks.find((c) => c.id === 'oc').detail, /Prepared in Preflight|Preferred over the system/);
    assert.doesNotMatch(JSON.stringify(prerequisites), /never downloads|OPENSHIFT_INSTALL_BIN|later phase/);

    const readiness = buildInstallReadiness({
      disconnected: false,
      errors: [],
      warnings: [],
      prerequisites
    });
    const installerTier = readiness.tiers.find((t) => t.id === 'installer');
    const executionTier = readiness.tiers.find((t) => t.id === 'execution');
    assert.equal(installerTier.status, 'pass');
    assert.equal(installerTier.rows.find((r) => r.id === 'openshift-install').status, 'pass');
    assert.equal(executionTier.rows.find((r) => r.id === 'generate-iso').status, 'pass');
    assert.equal(executionTier.rows.find((r) => r.id === 'monitor-install').status, 'pass');
    assert.equal(executionTier.rows.find((r) => r.id === 'start').status, 'unavailable');
    assert.equal(readiness.executionEnabled, false);
    assert.doesNotMatch(JSON.stringify(readiness), /never downloads|not available yet\. It needs/);
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('O5.2.4: missing / incompatible / untrusted / non-executable managed installer fail consistently', async () => {
  const missing = buildInstallerPrerequisitesFromInventory({
    ok: true,
    release: '4.22.24',
    tools: [
      { id: 'openshift-install', state: 'not_available', detected: null },
      { id: 'oc', state: 'not_available', detected: null }
    ]
  }, { installDirWritable: true, releaseVersion: '4.22.24' });
  assert.equal(missing.status, 'fail');
  assert.match(missing.checks[0].detail, /Download & Prepare|Installation Tools/);
  assert.doesNotMatch(missing.checks[0].detail, /never downloads|OPENSHIFT_INSTALL_BIN/);

  const mismatch = buildInstallerPrerequisitesFromInventory({
    ok: true,
    release: '4.22.24',
    tools: [{
      id: 'openshift-install',
      state: 'version_mismatch',
      detected: {
        version: '4.21.0',
        versionStatus: 'mismatch',
        versionReason: 'Prepared 4.21.0 does not match 4.22.24.',
        locationLabel: 'Prepared in Preflight',
        executable: true,
        source: 'managed'
      }
    }, { id: 'oc', state: 'not_available', detected: null }]
  }, { releaseVersion: '4.22.24', installDirWritable: true });
  assert.equal(mismatch.checks.find((c) => c.id === 'openshift-install').status, 'fail');
  assert.equal(mismatch.checks.find((c) => c.id === 'installer-version').status, 'fail');

  const untrusted = buildInstallerPrerequisitesFromInventory({
    ok: true,
    release: '4.22.24',
    tools: [{
      id: 'openshift-install',
      state: 'needs_verification_files',
      detected: {
        version: '4.22.24',
        versionStatus: 'match',
        locationLabel: 'Prepared in Preflight',
        executable: true,
        source: 'managed',
        trust: 'checksum-only'
      }
    }, { id: 'oc', state: 'not_available', detected: null }]
  }, { releaseVersion: '4.22.24', installDirWritable: true });
  assert.equal(untrusted.checks.find((c) => c.id === 'openshift-install').status, 'fail');
  assert.match(untrusted.checks.find((c) => c.id === 'openshift-install').detail, /trust|sha256sum/i);

  const imageOcOnly = buildInstallerPrerequisitesFromInventory({
    ok: true,
    release: '4.22.24',
    tools: [
      {
        id: 'openshift-install',
        state: 'available_verified',
        detected: {
          version: '4.22.24',
          versionStatus: 'match',
          locationLabel: 'Prepared in Preflight',
          trustLabel: 'signed by Red Hat',
          executable: true,
          source: 'managed'
        }
      },
      {
        id: 'oc',
        state: 'version_mismatch',
        imageProvided: true,
        detected: {
          version: '5.0.0',
          versionStatus: 'mismatch',
          versionReason: 'Image oc 5.0.0 is not same-minor with 4.22.24.',
          locationLabel: 'Container image (/usr/local/bin/oc)',
          source: 'image',
          executable: true
        }
      }
    ]
  }, { releaseVersion: '4.22.24', installDirWritable: true });
  assert.equal(imageOcOnly.checks.find((c) => c.id === 'oc').status, 'fail');
  assert.match(imageOcOnly.checks.find((c) => c.id === 'oc').detail, /Installation Tools|not compatible/);
  assert.doesNotMatch(imageOcOnly.checks.find((c) => c.id === 'oc').detail, /^Found at \/usr\/local\/bin\/oc\.$/);
});

test('O5.2.4: legacy path probe messaging no longer claims never-download / later-phase', () => {
  const missing = buildInstallerPrerequisites({ installerPath: '', ocPath: '', installDirWritable: false });
  assert.doesNotMatch(JSON.stringify(missing), /never downloads|later phase/);
  assert.match(missing.checks[0].detail, /Installation Tools|PREFLIGHT_TOOLS_DIR/);
});

test('O5.2.4: execution rows advertise ISO/monitor while /run stays unavailable', () => {
  const rows = buildExecutionReadinessRows({
    prerequisites: {
      checks: [
        { id: 'openshift-install', status: 'pass' },
        { id: 'installer-version', status: 'pass' }
      ]
    }
  });
  assert.equal(rows.find((r) => r.id === 'generate-iso').status, 'pass');
  assert.equal(rows.find((r) => r.id === 'monitor-install').status, 'pass');
  assert.equal(rows.find((r) => r.id === 'start').status, 'unavailable');
  assert.match(rows.find((r) => r.id === 'start').detail, /\/api\/openshift-agent\/run/);
});

test('O5.2.4: InstallOpenShiftOperations posts release-scoped prerequisites', () => {
  const src = fs.readFileSync(new URL('../src/InstallOpenShiftOperations.jsx', import.meta.url), 'utf8');
  assert.match(src, /method:\s*'POST'/);
  assert.match(src, /\/api\/openshift-agent\/prerequisites/);
  assert.match(src, /toolsEpoch/);
  assert.match(src, /openshift_version/);
});

test('O5.2.4: server prerequisites use managed inventory helper', () => {
  const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(server, /buildInstallerPrerequisitesFromInventory/);
  assert.match(server, /async function agentInstallerPrerequisites/);
  assert.match(server, /app\.post\('\/api\/openshift-agent\/prerequisites'/);
});
