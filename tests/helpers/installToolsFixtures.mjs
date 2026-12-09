/**
 * Tiny archives and ELF stubs for installation-tools tests. No real Red Hat binaries.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { buildTestArchive } from '../../src/installToolsArchive.mjs';
import { createInstallToolsService } from '../../src/installToolsService.mjs';

/** Minimal 64-bit LE ELF with the requested e_machine. */
export function fakeElf(architecture = 'amd64') {
  const machine = { amd64: 62, arm64: 183, ppc64le: 21, s390x: 251 }[architecture] || 62;
  const buf = Buffer.alloc(64, 0);
  buf[0] = 0x7f; buf[1] = 0x45; buf[2] = 0x4c; buf[3] = 0x46;
  buf[4] = 2; // 64-bit
  buf[5] = 1; // LE
  buf[6] = 1;
  buf.writeUInt16LE(machine, 18);
  return buf;
}

export function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

export function manifestFor(fileName, digest) {
  return `${digest}  ${fileName}\n`;
}

export function toolArchive(tool, { architecture = 'amd64', extra = [] } = {}) {
  const binary = tool === 'oc' ? 'oc' : tool === 'oc-mirror' ? 'oc-mirror' : 'openshift-install';
  const files = [
    { name: 'README.md', data: 'readme\n' },
    { name: binary, data: fakeElf(architecture) },
    ...extra
  ];
  if (tool === 'oc') {
    files.push({ name: 'kubectl', type: '1', linkname: 'oc', data: Buffer.alloc(0) });
  }
  return buildTestArchive({ files });
}

export async function tempRoots() {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'ado-tools-'));
  return {
    root,
    env: {
      PREFLIGHT_TOOLS_DIR: root,
      PREFLIGHT_TOOLS_DOWNLOADS: 'true',
      PREFLIGHT_TOOLS_RESERVE_BYTES: String(1024 * 1024),
      // High enough that the catalog's installer size estimate still fits in tests.
      PREFLIGHT_TOOLS_MAX_MANAGED_BYTES: String(8 * 1024 * 1024 * 1024)
    }
  };
}

export async function serviceWith(opts = {}) {
  const { root, env } = await tempRoots();
  const service = createInstallToolsService({
    env: { ...env, ...(opts.env || {}) },
    workRoot: root,
    runtimeArchitecture: opts.runtimeArchitecture || 'amd64',
    download: opts.download,
    probeVersion: opts.probeVersion || (async (tool) => ({
      ok: true,
      version: opts.version || '4.22.24',
      raw: `${tool} 4.22.24`
    })),
    now: opts.now
  });
  await service.ready();
  return { service, root, env };
}

export async function writeUpload(service, { tool, release, archive, manifestText = '', signatureBytes = null, fileName }) {
  const tmp = path.join(service.roots.managedRoot, 'tmp', `fixture-${Date.now()}`);
  await fsp.mkdir(tmp, { recursive: true });
  const archivePath = path.join(tmp, fileName || 'archive.tar.gz');
  await fsp.writeFile(archivePath, archive);
  const result = await service.uploadArchive({
    tool,
    release,
    disconnected: true,
    archiveStream: fs.createReadStream(archivePath),
    archiveBytes: archive.length,
    fileName: fileName || officialName(tool, release),
    manifestText,
    signatureBytes
  });
  await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
  return result;
}

export function officialName(tool, release) {
  if (tool === 'openshift-install') return `openshift-install-linux-${release}.tar.gz`;
  if (tool === 'oc') return `openshift-client-linux-${release}.tar.gz`;
  return 'oc-mirror.tar.gz';
}
