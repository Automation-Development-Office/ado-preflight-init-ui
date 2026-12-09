/**
 * OpenShift installation tools service (O5.1a).
 *
 * Prepares, verifies and removes openshift-install / oc / oc-mirror for Method A.
 * Does not generate an ISO, does not install OpenShift, does not run oc-mirror mirror
 * operations and does not weaken the /api/openshift-agent/run gate.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  TOOL_IDS,
  TOOLS,
  TOOL_STATES,
  TRUST_LEVELS,
  STORAGE_LIMITS,
  ERRORS,
  describeError,
  toolsContract,
  isToolId,
  releaseKind,
  versionPolicyText,
  evaluateVersion,
  officialFile,
  workstationDownloads,
  runtimeArchitecture,
  architectureLabel,
  EXACT_GA_RELEASE
} from './installToolsCatalog.mjs';
import {
  resolveToolsPaths,
  ensureToolsLayout,
  assertSpace,
  filesystemSpace,
  directorySize,
  listManagedTools,
  readMeta,
  writeMeta,
  removeManagedTool,
  clearTemporaryTools,
  findSystemBinary,
  managedBinaryPath,
  managedToolDir,
  isInsideRoot,
  storageSummaryPayload
} from './installToolsStorage.mjs';
import { extractToolBinary, sha256File } from './installToolsArchive.mjs';
import { downloadOfficialFile, isOfficialDownloadUrl } from './installToolsDownload.mjs';
import { loadTrustedKeys, assessArchiveTrust, trustLabel } from './installToolsTrust.mjs';
import { readElfArchitecture, architecturesMatch } from './installToolsElf.mjs';
import { probeToolVersion } from './installToolsVersion.mjs';

function newId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
}

function publicError(code) {
  const info = describeError(code);
  return { ok: false, code, status: info.status, state: info.state, message: info.message };
}

export function createInstallToolsService(options = {}) {
  const env = options.env || process.env;
  const workRoot = options.workRoot || '';
  const nowFn = options.now || (() => Date.now());
  const downloadFn = options.download || downloadOfficialFile;
  const probeFn = options.probeVersion || probeToolVersion;
  const roots = resolveToolsPaths(env, { workRoot });
  const runtimeArch = options.runtimeArchitecture || runtimeArchitecture();

  /** @type {Map<string, object>} */
  const operations = new Map();
  /** tool -> operationId currently holding the lock */
  const locks = new Map();

  const keysPromise = loadTrustedKeys(roots.trustedKeysDir);

  async function ready() {
    await ensureToolsLayout(roots);
    return keysPromise;
  }

  function getOperation(id) {
    return operations.get(id) || null;
  }

  function setOperation(op) {
    operations.set(op.id, op);
    // Drop finished ops past TTL.
    const now = nowFn();
    for (const [key, value] of operations) {
      if (value.finishedAt && now - value.finishedAt > STORAGE_LIMITS.finishedOperationTtlMs) {
        operations.delete(key);
      }
    }
  }

  function beginOperation(tool, phase) {
    if (locks.has(tool)) return { ok: false, ...publicError('operation-in-progress') };
    const active = [...operations.values()].filter((op) => !op.finishedAt).length;
    if (active >= STORAGE_LIMITS.maxConcurrentOperations) {
      return { ok: false, ...publicError('too-many-operations') };
    }
    const op = {
      id: newId('op'),
      tool,
      phase,
      progress: { bytesReceived: 0, bytesTotal: null, percent: null },
      startedAt: new Date(nowFn()).toISOString(),
      finishedAt: null,
      result: null,
      error: null
    };
    locks.set(tool, op.id);
    setOperation(op);
    return { ok: true, operation: op };
  }

  function finishOperation(op, { result = null, error = null, phase = 'done' } = {}) {
    op.phase = error ? 'failed' : phase;
    op.result = result;
    op.error = error;
    op.finishedAt = nowFn();
    op.finishedAtIso = new Date(op.finishedAt).toISOString();
    if (locks.get(op.tool) === op.id) locks.delete(op.tool);
    setOperation(op);
    return op;
  }

  async function storageInfo() {
    await ready();
    const space = await assertSpace(roots, { needBytes: 0, extractedNeed: 0 });
    if (!space.ok && space.code === 'storage-unavailable') return publicError(space.code);
    // assertSpace can fail for limits even with needBytes 0 if already over — still return numbers.
    const fallback = space.space ? space : await (async () => {
      const fsSpace = await filesystemSpace(roots.managedRoot);
      return {
        ok: fsSpace.ok,
        space: fsSpace,
        managedUsed: await directorySize(path.join(roots.managedRoot, 'managed')),
        quarantineUsed: await directorySize(path.join(roots.managedRoot, 'quarantine')),
        tmpUsed: await directorySize(path.join(roots.managedRoot, 'tmp'))
      };
    })();
    return {
      ok: true,
      storage: storageSummaryPayload(fallback, roots, runtimeArch)
    };
  }

  async function describeSystemTool(tool, release) {
    const binary = findSystemBinary(tool);
    if (!binary) return null;
    // System binaries are trusted as image-provided. Version probe is allowed.
    const elf = readElfArchitecture(binary);
    const probe = await probeFn(tool, binary);
    const version = probe.ok ? probe.version : '';
    const versionEval = evaluateVersion(tool, version, release);
    let state = 'available_image';
    if (elf.ok && !architecturesMatch(elf.architecture, runtimeArch)) state = 'architecture_mismatch';
    else if (versionEval.status === 'mismatch') state = 'version_mismatch';
    return {
      source: 'image',
      path: binary,
      // Never expose path to the browser — only a label.
      locationLabel: tool === 'oc' && binary === '/usr/local/bin/oc'
        ? 'Container image (/usr/local/bin/oc)'
        : 'Container image',
      version: version || null,
      architecture: elf.ok ? elf.architecture : null,
      architectureLabel: elf.ok ? architectureLabel(elf.architecture) : null,
      trust: 'image-provided',
      trustLabel: TRUST_LEVELS['image-provided'].label,
      executable: true,
      versionStatus: versionEval.status,
      versionReason: versionEval.reason,
      state,
      bytes: (() => { try { return fs.statSync(binary).size; } catch { return null; } })()
    };
  }

  async function describeManagedTool(tool, release) {
    if (releaseKind(release) !== 'exact') return null;
    const meta = await readMeta(roots, tool, release, runtimeArch);
    if (!meta) return null;
    const binary = managedBinaryPath(roots, tool, release, runtimeArch);
    const exists = binary && fs.existsSync(binary);
    if (!exists) return null;
    const versionEval = evaluateVersion(tool, meta.version, release);
    let state = meta.executable ? 'available_verified' : 'needs_verification_files';
    if (meta.architecture && !architecturesMatch(meta.architecture, runtimeArch)) state = 'architecture_mismatch';
    else if (versionEval.status === 'mismatch') state = 'version_mismatch';
    return {
      source: 'managed',
      locationLabel: 'Prepared in Preflight',
      version: meta.version || null,
      architecture: meta.architecture || runtimeArch,
      architectureLabel: architectureLabel(meta.architecture || runtimeArch),
      trust: meta.trust,
      trustLabel: trustLabel(meta.trust),
      executable: Boolean(meta.executable),
      versionStatus: versionEval.status,
      versionReason: versionEval.reason,
      state,
      bytes: meta.bytes || null,
      preparedAt: meta.preparedAt || null,
      release: meta.release
    };
  }

  async function inventory({ release = '', disconnected = false, targetArchitecture = 'amd64' } = {}) {
    await ready();
    const storage = await storageInfo();
    const tools = [];
    for (const id of TOOL_IDS) {
      const requirement = TOOLS[id].requirement[disconnected ? 'disconnected' : 'connected'];
      const managed = await describeManagedTool(id, release);
      const system = await describeSystemTool(id, release);
      // Prefer managed for the selected release; otherwise show image binary for oc.
      const active = managed || system;
      let state = active?.state || 'not_available';
      if (!active) state = 'not_available';
      const opId = locks.get(id);
      const op = opId ? operations.get(opId) : null;
      if (op && !op.finishedAt) {
        state = op.phase === 'uploading' ? 'uploading'
          : op.phase === 'downloading' ? 'downloading'
            : 'verifying';
      }
      tools.push({
        id,
        label: TOOLS[id].label,
        requirement,
        requirementText: TOOLS[id].requirementText[disconnected ? 'disconnected' : 'connected'],
        versionPolicy: versionPolicyText(id, release),
        state,
        stateLabel: TOOL_STATES[state]?.label || state,
        detected: active ? {
          version: active.version,
          architecture: active.architecture,
          architectureLabel: active.architectureLabel,
          source: active.source,
          locationLabel: active.locationLabel,
          trust: active.trust,
          trustLabel: active.trustLabel,
          executable: active.executable,
          versionStatus: active.versionStatus,
          versionReason: active.versionReason,
          bytes: active.bytes,
          preparedAt: active.preparedAt || null
        } : null,
        managed: Boolean(managed),
        imageProvided: Boolean(system),
        operation: op ? {
          id: op.id,
          phase: op.phase,
          progress: op.progress,
          error: op.error
        } : null,
        actions: availableActions({
          tool: id,
          disconnected,
          release,
          hasManaged: Boolean(managed),
          state
        })
      });
    }
    return {
      ok: true,
      contractVersion: toolsContract().version,
      release: String(release || ''),
      releaseExact: releaseKind(release) === 'exact',
      disconnected: Boolean(disconnected),
      targetArchitecture,
      targetArchitectureLabel: architectureLabel(targetArchitecture),
      runtimeArchitecture: runtimeArch,
      runtimeArchitectureLabel: architectureLabel(runtimeArch),
      tools,
      storage: storage.storage,
      downloads: disconnected
        ? null
        : workstationDownloads({ release, platform: `linux-${runtimeArch === 'arm64' ? 'arm64' : 'amd64'}` })
    };
  }

  function availableActions({ tool, disconnected, release, hasManaged, state }) {
    const actions = [];
    const exact = releaseKind(release) === 'exact';
    if (!disconnected) {
      actions.push({ id: 'download-workstation', label: 'Download', enabled: exact, primary: false });
      if (tool === 'openshift-install' || !hasManaged) {
        actions.push({
          id: 'prepare',
          label: 'Download & Prepare',
          enabled: exact && state !== 'downloading' && state !== 'verifying' && state !== 'uploading',
          primary: true
        });
      }
    } else {
      actions.push({
        id: 'upload',
        label: 'Upload & Prepare',
        enabled: exact && state !== 'uploading' && state !== 'verifying',
        primary: true
      });
    }
    if (hasManaged) {
      actions.push({ id: 'remove', label: 'Remove', enabled: state !== 'downloading' && state !== 'uploading' && state !== 'verifying', primary: false });
    }
    return actions;
  }

  function downloadsFor({ release, platform = 'linux-amd64' }) {
    if (releaseKind(release) !== 'exact') {
      return { ok: false, ...publicError('release-not-exact') };
    }
    return { ok: true, ...workstationDownloads({ release, platform }) };
  }

  async function finalizeFromArchive({
    tool,
    release,
    archivePath,
    fileName,
    source,
    manifestText = '',
    signatureBytes = null,
    manifestFromOfficialHttps = false,
    operation
  }) {
    const toolSpec = TOOLS[tool];
    if (operation) {
      operation.phase = 'verifying';
      setOperation(operation);
    }

    const hash = await sha256File(archivePath, { maxBytes: toolSpec.archive.maxArchiveBytes });
    if (!hash.ok) return publicError(hash.code);

    const keys = await keysPromise;
    if (!keys.ok) return publicError(keys.code);

    const trust = assessArchiveTrust({
      source,
      fileName,
      archiveDigest: hash.digest,
      manifestText,
      signatureBytes,
      keys: keys.keys,
      manifestFromOfficialHttps
    });

    if (!trust.ok && trust.code !== 'verification-files-unsigned') {
      return publicError(trust.code);
    }

    // integrity-only: keep nothing executable; report needs verification files.
    if (trust.trust === 'integrity-only' || trust.code === 'verification-files-unsigned') {
      return {
        ok: false,
        ...publicError('verification-files-unsigned'),
        trust: 'integrity-only',
        digest: hash.digest
      };
    }
    if (!trust.executable) {
      return publicError(trust.code || 'verification-files-missing');
    }

    if (operation) {
      operation.phase = 'extracting';
      setOperation(operation);
    }

    const destDir = managedToolDir(roots, tool, release, runtimeArch);
    const destBinary = managedBinaryPath(roots, tool, release, runtimeArch);
    if (!destDir || !destBinary || !isInsideRoot(roots.managedRoot, destBinary)) {
      return publicError('storage-unavailable');
    }

    // Replace any previous managed copy for this release/arch.
    await fsp.rm(destDir, { recursive: true, force: true }).catch(() => {});
    await fsp.mkdir(path.join(destDir, 'bin'), { recursive: true, mode: 0o750 });

    const extracted = await extractToolBinary({
      tool,
      archivePath,
      destinationPath: destBinary,
      maxBinaryBytes: toolSpec.archive.maxBinaryBytes,
      maxExtractedBytes: toolSpec.archive.maxExtractedBytes
    });
    if (!extracted.ok) {
      await fsp.rm(destDir, { recursive: true, force: true }).catch(() => {});
      return publicError(extracted.code);
    }

    const elf = readElfArchitecture(destBinary);
    if (!elf.ok) {
      await fsp.rm(destDir, { recursive: true, force: true }).catch(() => {});
      return publicError(elf.code);
    }
    if (!architecturesMatch(elf.architecture, runtimeArch)) {
      await fsp.rm(destDir, { recursive: true, force: true }).catch(() => {});
      return publicError('architecture-mismatch');
    }

    if (operation) {
      operation.phase = 'checking';
      setOperation(operation);
    }

    const probe = await probeFn(tool, destBinary);
    if (!probe.ok) {
      await fsp.rm(destDir, { recursive: true, force: true }).catch(() => {});
      return publicError(probe.code);
    }
    const versionEval = evaluateVersion(tool, probe.version, release);
    if (versionEval.status === 'mismatch') {
      await fsp.rm(destDir, { recursive: true, force: true }).catch(() => {});
      return publicError(tool === 'openshift-install' ? 'release-mismatch' : 'version-mismatch');
    }

    const meta = {
      tool,
      release,
      architecture: elf.architecture,
      version: probe.version,
      trust: trust.trust,
      executable: true,
      bytes: extracted.bytes,
      archiveSha256: hash.digest,
      binarySha256: extracted.sha256,
      source,
      preparedAt: new Date(nowFn()).toISOString(),
      fingerprint: trust.fingerprint || null
    };
    await writeMeta(roots, tool, release, runtimeArch, meta);

    return {
      ok: true,
      tool,
      release,
      version: probe.version,
      architecture: elf.architecture,
      trust: trust.trust,
      trustLabel: trustLabel(trust.trust),
      state: 'available_verified',
      bytes: extracted.bytes
    };
  }

  async function prepareConnected({ tool, release, disconnected = false }) {
    if (!isToolId(tool)) return publicError('unknown-tool');
    if (disconnected) return publicError('disconnected-mode');
    if (!roots.downloadsEnabled) return publicError('downloads-disabled');
    if (releaseKind(release) !== 'exact') return publicError('release-not-exact');
    if (runtimeArch === 'unsupported') return publicError('unsupported-architecture');

    const file = officialFile({ tool, release, os: 'linux', architecture: runtimeArch });
    if (!file) return publicError('not-published');

    const toolSpec = TOOLS[tool];
    const space = await assertSpace(roots, {
      needBytes: toolSpec.archive.maxArchiveBytes,
      extractedNeed: Math.ceil(toolSpec.archive.maxArchiveBytes * toolSpec.archive.extractionFactor)
    });
    if (!space.ok) return publicError(space.code);

    const started = beginOperation(tool, 'downloading');
    if (!started.ok) return started;
    const op = started.operation;

    const tmpDir = path.join(roots.managedRoot, 'tmp', op.id);
    await fsp.mkdir(tmpDir, { recursive: true, mode: 0o750 });
    const archivePath = path.join(tmpDir, file.file);
    const manifestPath = path.join(tmpDir, 'sha256sum.txt');
    const signaturePath = path.join(tmpDir, 'sha256sum.txt.gpg');

    try {
      const archiveDl = await downloadFn({
        url: file.url,
        destinationPath: archivePath,
        maxBytes: toolSpec.archive.maxArchiveBytes
      });
      if (!archiveDl.ok) {
        finishOperation(op, { error: publicError(archiveDl.code) });
        return { ...publicError(archiveDl.code), operationId: op.id };
      }
      op.progress = { bytesReceived: archiveDl.bytes, bytesTotal: archiveDl.bytes, percent: 100 };
      setOperation(op);

      let manifestText = '';
      let signatureBytes = null;
      let manifestFromOfficialHttps = false;

      const sigDl = await downloadFn({
        url: file.signatureUrl,
        destinationPath: signaturePath,
        maxBytes: STORAGE_LIMITS.maxDownloadedManifestBytes
      });
      if (sigDl.ok) {
        signatureBytes = await fsp.readFile(signaturePath);
      } else {
        const manDl = await downloadFn({
          url: file.manifestUrl,
          destinationPath: manifestPath,
          maxBytes: STORAGE_LIMITS.maxDownloadedManifestBytes
        });
        if (manDl.ok) {
          manifestText = await fsp.readFile(manifestPath, 'utf8');
          manifestFromOfficialHttps = true;
        } else {
          finishOperation(op, { error: publicError('verification-files-missing') });
          return { ...publicError('verification-files-missing'), operationId: op.id };
        }
      }

      const result = await finalizeFromArchive({
        tool,
        release,
        archivePath,
        fileName: file.file,
        source: 'download',
        manifestText,
        signatureBytes,
        manifestFromOfficialHttps,
        operation: op
      });
      if (!result.ok) {
        finishOperation(op, { error: result });
        return { ...result, operationId: op.id };
      }
      finishOperation(op, { result, phase: 'done' });
      return { ok: true, operationId: op.id, tool: result };
    } catch {
      const err = publicError('internal-error');
      finishOperation(op, { error: err });
      return { ...err, operationId: op.id };
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async function uploadArchive({
    tool,
    release,
    disconnected = true,
    archiveStream,
    archiveBytes = null,
    fileName = '',
    manifestText = '',
    signatureBytes = null
  }) {
    if (!isToolId(tool)) return publicError('unknown-tool');
    if (releaseKind(release) !== 'exact') return publicError('release-not-exact');
    if (runtimeArch === 'unsupported') return publicError('unsupported-architecture');
    // Disconnected path: no outbound anything. Connected upload is also allowed (operator preference).
    void disconnected;

    const toolSpec = TOOLS[tool];
    const expected = officialFile({ tool, release, os: 'linux', architecture: runtimeArch });
    const safeName = String(fileName || expected?.file || '').split(/[/\\]/).pop();
    if (!safeName || safeName.includes('..')) return publicError('invalid-request');
    if (expected && safeName !== expected.file && tool !== 'oc-mirror') {
      // oc-mirror archive name is fixed; installer/client names embed the release.
      return publicError('release-mismatch');
    }

    if (archiveBytes != null) {
      if (!Number.isFinite(archiveBytes) || archiveBytes <= 0) return publicError('length-required');
      if (archiveBytes > toolSpec.archive.maxArchiveBytes) return publicError('payload-too-large');
    }

    const space = await assertSpace(roots, {
      needBytes: archiveBytes || toolSpec.archive.maxArchiveBytes,
      extractedNeed: Math.ceil((archiveBytes || toolSpec.archive.maxArchiveBytes) * toolSpec.archive.extractionFactor)
    });
    if (!space.ok) return publicError(space.code);

    const started = beginOperation(tool, 'uploading');
    if (!started.ok) return started;
    const op = started.operation;
    const tmpDir = path.join(roots.managedRoot, 'tmp', op.id);
    await fsp.mkdir(tmpDir, { recursive: true, mode: 0o750 });
    const archivePath = path.join(tmpDir, safeName);

    try {
      const out = fs.createWriteStream(archivePath, { mode: 0o640 });
      let received = 0;
      await new Promise((resolve, reject) => {
        archiveStream.on('data', (chunk) => {
          received += chunk.length;
          if (received > toolSpec.archive.maxArchiveBytes) {
            archiveStream.destroy();
            out.destroy();
            reject(Object.assign(new Error('payload-too-large'), { code: 'payload-too-large' }));
            return;
          }
          op.progress = {
            bytesReceived: received,
            bytesTotal: archiveBytes,
            percent: archiveBytes ? Math.min(99, Math.floor((received / archiveBytes) * 100)) : null
          };
          setOperation(op);
        });
        archiveStream.pipe(out);
        out.on('finish', resolve);
        out.on('error', reject);
        archiveStream.on('error', reject);
      });

      const result = await finalizeFromArchive({
        tool,
        release,
        archivePath,
        fileName: safeName,
        source: 'upload',
        manifestText,
        signatureBytes: signatureBytes ? Buffer.from(signatureBytes) : null,
        manifestFromOfficialHttps: false,
        operation: op
      });
      if (!result.ok) {
        finishOperation(op, { error: result });
        return { ...result, operationId: op.id };
      }
      finishOperation(op, { result, phase: 'done' });
      return { ok: true, operationId: op.id, tool: result };
    } catch (err) {
      const code = err?.code === 'payload-too-large' ? 'payload-too-large' : 'interrupted';
      const error = publicError(code);
      finishOperation(op, { error });
      return { ...error, operationId: op.id };
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async function remove({ tool, release }) {
    if (!isToolId(tool)) return publicError('unknown-tool');
    if (releaseKind(release) !== 'exact') return publicError('release-not-exact');
    if (locks.has(tool)) return publicError('operation-in-progress');
    const result = await removeManagedTool(roots, tool, release, runtimeArch);
    if (!result.ok) return publicError(result.code);
    return { ok: true, tool, release, state: 'removed' };
  }

  async function clearTemporary() {
    await ready();
    if ([...locks.values()].length) return publicError('operation-in-progress');
    const result = await clearTemporaryTools(roots);
    return { ok: true, ...result };
  }

  function contract() {
    return toolsContract();
  }

  return {
    roots,
    runtimeArchitecture: runtimeArch,
    ready,
    inventory,
    downloadsFor,
    prepareConnected,
    uploadArchive,
    remove,
    clearTemporary,
    storageInfo,
    getOperation,
    contract,
    isOfficialDownloadUrl,
    listManaged: () => listManagedTools(roots),
    /** Test helpers */
    _locks: locks,
    _operations: operations,
    _finalizeFromArchive: finalizeFromArchive
  };
}

export { publicError, ERRORS, EXACT_GA_RELEASE };
