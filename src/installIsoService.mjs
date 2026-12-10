/**
 * O5.1b/O5.2/O5.3A — Agent ISO/PXE generation, installation monitoring and cluster verification.
 *
 * Uses openshift-install agent create image | agent create pxe-files and agent wait-for
 * in a dedicated workspace. Does NOT open the generic /api/openshift-agent/run gate.
 * Does NOT contact public registries when disconnected. Does NOT remediate the cluster.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import {
  ISO_STORAGE,
  ISO_JOB_STATES,
  describeIsoError,
  isoContract,
  INSTALL_ISO_CONTRACT_VERSION,
  normalizeInstallMedia,
  validateBootArtifactsBaseUrl
} from './installIsoCatalog.mjs';
import { sanitizeInstallLogChunk } from './installIsoRedact.mjs';
import {
  MONITOR_STATUSES,
  MONITOR_STORAGE,
  VERIFY_STATUSES,
  describeMonitorError,
  monitorContract,
  classifyMonitorOutput,
  isPersistentIsoRoot,
  buildWaitForArgs,
  formatMonitorCommandLine,
  formatMonitorHeartbeat
} from './installMonitorCatalog.mjs';
import {
  releaseKind,
  architectureLabel,
  runtimeArchitecture,
  evaluateVersion
} from './installToolsCatalog.mjs';
import {
  resolveToolsPaths,
  managedBinaryPath,
  readMeta,
  filesystemSpace,
  isInsideRoot
} from './installToolsStorage.mjs';
import { estimateStoreZipBytes, writeStoreZipFromPaths } from './storeZip.mjs';

const text = (value) => String(value ?? '').trim();

function publicError(code, extra = {}) {
  const message = describeIsoError(code);
  const monitorMessage = describeMonitorError(code);
  const fallback = 'Boot-media generation could not continue.';
  return {
    ok: false,
    code,
    message: message !== fallback ? message : monitorMessage,
    ...extra
  };
}

function mediaReady(meta) {
  if (!meta || meta.state !== 'complete') return false;
  if (meta.media === 'pxe') return Boolean(meta.pxe?.ready || meta.pxe?.files?.length);
  return Boolean(meta.iso?.fileName || meta.iso?.ready);
}

function classifyPxeFileName(name) {
  const lower = String(name || '').toLowerCase();
  if (lower.endsWith('.ipxe')) return 'ipxe';
  if (lower.includes('rootfs')) return 'rootfs';
  if (lower.includes('initrd')) return 'initrd';
  if (lower.includes('vmlinuz') || lower.endsWith('-kernel') || lower.endsWith('.kernel')) return 'kernel';
  return null;
}

function buildPxePublishMarkdown({ files = [], baseUrl = '', clusterName = '' } = {}) {
  const base = text(baseUrl).replace(/\/+$/, '');
  const byKind = Object.fromEntries(files.map((file) => [file.kind, file.fileName]));
  const lines = [
    `# PXE boot files${clusterName ? ` — ${clusterName}` : ''}`,
    '',
    'Upload every file below to your HTTP (or TFTP) boot server. Preflight does not configure DHCP, TFTP or BMC.',
    ''
  ];
  if (base) {
    lines.push(`Configured boot artifacts base URL: ${base}/`);
    lines.push('The optional iPXE script expects these files at exactly that URL.');
    lines.push('');
  } else {
    lines.push('No boot artifacts base URL was set, so openshift-install may not have written an iPXE script.');
    lines.push('Publish the kernel, initrd and rootfs, then point your boot loader at them.');
    lines.push('');
  }
  lines.push('## Files');
  files.forEach((file) => {
    lines.push(`- ${file.fileName} (${file.kind}, ${file.bytes} bytes, sha256:${file.sha256})`);
  });
  lines.push('');
  lines.push('## Example iPXE snippet');
  lines.push('```');
  if (base && byKind.kernel && byKind.initrd && byKind.rootfs) {
    lines.push('#!ipxe');
    lines.push(`kernel ${base}/${byKind.kernel} coreos.live.rootfs_url=${base}/${byKind.rootfs}`);
    lines.push(`initrd ${base}/${byKind.initrd}`);
    lines.push('boot');
  } else {
    lines.push('#!ipxe');
    lines.push('kernel http://<boot-server>/<kernel> coreos.live.rootfs_url=http://<boot-server>/<rootfs>');
    lines.push('initrd http://<boot-server>/<initrd>');
    lines.push('boot');
  }
  lines.push('```');
  lines.push('');
  lines.push('Confirm each node\'s root device hint before booting multi-disk hosts.');
  lines.push('After nodes boot from PXE, return to Preflight and select Start monitoring.');
  lines.push('');
  return `${lines.join('\n')}\n`;
}

function newInstallationId() {
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
  return `iso-${stamp}-${crypto.randomBytes(4).toString('hex')}`;
}

export function configurationFingerprint(input = {}) {
  const copy = JSON.parse(JSON.stringify(input || {}));
  // Stable ordering for comparison; secrets remain in the hash so a secret change invalidates.
  return crypto.createHash('sha256').update(JSON.stringify(copy)).digest('hex');
}

function safeClusterName(name) {
  return text(name).replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 48) || 'cluster';
}

function resolveIsoRoot(env, workRoot) {
  const configured = text(env.PREFLIGHT_ISO_DIR);
  if (configured) return path.resolve(configured);
  return path.resolve(workRoot || '/tmp', 'installations');
}

export function createInstallIsoService(options = {}) {
  const env = options.env || process.env;
  const workRoot = options.workRoot || '/workspace';
  const toolsRoots = options.toolsRoots || resolveToolsPaths(env, { workRoot });
  const runtimeArch = options.runtimeArchitecture || runtimeArchitecture();
  const isoRoot = resolveIsoRoot(env, workRoot);
  const validateFn = options.validateFn;
  const generateFn = options.generateFn;
  const spawnFn = options.spawnFn || spawn;
  const nowFn = options.nowFn || (() => Date.now());
  const timeoutMs = Number(options.timeoutMs) || ISO_STORAGE.timeoutMs;
  const storageLimits = {
    reserveBytes: Number(options.reserveBytes) || ISO_STORAGE.reserveBytes,
    peakWorkingBytes: Number(options.peakWorkingBytes) || ISO_STORAGE.peakWorkingBytes,
    maxIsoBytes: Number(options.maxIsoBytes) || ISO_STORAGE.maxIsoBytes
  };
  const monitorTimeoutMs = Number(options.monitorTimeoutMs) || MONITOR_STORAGE.waitTimeoutMs;
  const monitorHeartbeatMs = Number(options.monitorHeartbeatMs) || MONITOR_STORAGE.heartbeatMs;
  const autoVerifyAfterInstall = options.autoVerifyAfterInstall !== false;
  const ocExecFn = options.ocExecFn || null;
  const persistent = options.persistent != null
    ? Boolean(options.persistent)
    : isPersistentIsoRoot(isoRoot, env);
  const onHistoryEvent = typeof options.onHistoryEvent === 'function' ? options.onHistoryEvent : null;

  /** @type {Map<string, object>} */
  const jobs = new Map();
  let activeId = null;
  /** installationId -> monitor child runtime */
  const monitors = new Map();

  function emitHistory(type, payload = {}) {
    if (!onHistoryEvent) return;
    try {
      onHistoryEvent({ type, ...payload });
    } catch {
      /* history is best-effort */
    }
  }

  async function ready() {
    await fsp.mkdir(isoRoot, { recursive: true, mode: 0o750 });
  }

  function jobDir(id) {
    return path.join(isoRoot, id);
  }

  function assertInside(id, candidate) {
    const root = jobDir(id);
    if (!isInsideRoot(root, candidate)) throw new Error('path-escape');
  }

  async function writeMeta(id, meta) {
    const file = path.join(jobDir(id), 'meta.json');
    assertInside(id, file);
    const tmp = `${file}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(meta, null, 2), { mode: 0o640 });
    await fsp.rename(tmp, file);
  }

  async function readJobMeta(id) {
    try {
      const raw = await fsp.readFile(path.join(jobDir(id), 'meta.json'), 'utf8');
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  async function appendLog(id, chunk) {
    const file = path.join(jobDir(id), 'logs', 'console.log');
    assertInside(id, file);
    const safe = sanitizeInstallLogChunk(chunk);
    await fsp.mkdir(path.dirname(file), { recursive: true, mode: 0o750 });
    await fsp.appendFile(file, safe, { mode: 0o640 });
    const job = jobs.get(id);
    if (job) {
      job.logTail = `${job.logTail || ''}${safe}`.slice(-32_000);
    }
  }

  async function resolveInstaller(release) {
    if (options.installerPath) {
      return {
        ok: true,
        path: options.installerPath,
        version: options.installerVersion || release,
        source: 'test-fixture',
        architecture: runtimeArch
      };
    }
    if (releaseKind(release) !== 'exact') return { ok: false, code: 'release-not-exact' };
    const meta = await readMeta(toolsRoots, 'openshift-install', release, runtimeArch);
    if (!meta || !meta.executable) return { ok: false, code: 'installer-unavailable' };
    const versionEval = evaluateVersion('openshift-install', meta.version, release);
    if (versionEval.status !== 'match') return { ok: false, code: 'installer-incompatible' };
    if (meta.architecture && meta.architecture !== runtimeArch) {
      return { ok: false, code: 'installer-incompatible' };
    }
    const binary = managedBinaryPath(toolsRoots, 'openshift-install', release, runtimeArch);
    if (!binary || !fs.existsSync(binary)) return { ok: false, code: 'installer-unavailable' };
    try {
      await fsp.access(binary, fs.constants.X_OK);
    } catch {
      return { ok: false, code: 'installer-unavailable' };
    }
    return {
      ok: true,
      path: binary,
      version: meta.version,
      source: 'managed',
      architecture: meta.architecture || runtimeArch,
      trust: meta.trust
    };
  }

  async function resolveOc(release) {
    const meta = await readMeta(toolsRoots, 'oc', release, runtimeArch);
    if (meta?.executable) {
      const versionEval = evaluateVersion('oc', meta.version, release);
      if (versionEval.status === 'match') {
        return { ok: true, source: 'managed', version: meta.version };
      }
    }
    // Image oc is acceptable only when same-minor.
    const candidates = ['/usr/local/bin/oc', '/usr/bin/oc'];
    for (const candidate of candidates) {
      if (!fs.existsSync(candidate)) continue;
      // Without probing here (slow), treat image oc as needs assessment unless test injects.
      if (options.acceptImageOc === true) return { ok: true, source: 'image', version: options.imageOcVersion || null };
    }
    // Agent create image primarily needs openshift-install; oc is required for later phases.
    // For ISO generation we warn but do not block if installer is verified — still report status.
    return { ok: false, code: 'oc-unavailable' };
  }

  function requiredStorageBytes(mediaKind = 'iso') {
    const base = storageLimits.reserveBytes + storageLimits.peakWorkingBytes;
    if (normalizeInstallMedia(mediaKind) === 'pxe') {
      return base + (ISO_STORAGE.maxPxeArchiveBytes || storageLimits.maxIsoBytes);
    }
    return base;
  }

  async function storagePrecheck(mediaKind = 'iso') {
    const requiredBytes = requiredStorageBytes(mediaKind);
    if (options.storageOk === false) {
      return {
        ok: false,
        code: 'insufficient-storage',
        availableBytes: 0,
        requiredBytes
      };
    }
    const space = await filesystemSpace(isoRoot);
    if (!space.ok) return { ok: false, code: 'insufficient-storage', requiredBytes };
    if (space.availableBytes < requiredBytes) {
      return {
        ok: false,
        code: 'insufficient-storage',
        availableBytes: space.availableBytes,
        requiredBytes
      };
    }
    return { ok: true, availableBytes: space.availableBytes, requiredBytes };
  }

  function publicJob(meta, job = null) {
    if (!meta) return null;
    const monitor = meta.monitor || null;
    const verification = meta.verification || null;
    const runtime = monitors.get(meta.installationId);
    return {
      ok: true,
      contractVersion: INSTALL_ISO_CONTRACT_VERSION,
      installationId: meta.installationId,
      state: meta.state,
      stateLabel: ISO_JOB_STATES[meta.state] || meta.state,
      media: meta.media,
      release: meta.release,
      architecture: meta.architecture,
      architectureLabel: architectureLabel(meta.architecture),
      clusterName: meta.clusterName,
      disconnected: meta.disconnected,
      fingerprint: meta.fingerprint,
      phases: meta.phases,
      installer: meta.installer
        ? {
          version: meta.installer.version,
          source: meta.installer.source,
          trust: meta.installer.trust || null
        }
        : null,
      error: meta.error || null,
      iso: meta.iso
        ? {
          fileName: meta.iso.fileName,
          bytes: meta.iso.bytes,
          sha256: meta.iso.sha256,
          ready: meta.state === 'complete' || Boolean(meta.iso?.fileName)
        }
        : null,
      pxe: meta.pxe
        ? {
          ready: meta.state === 'complete' || Boolean(meta.pxe?.ready),
          files: (meta.pxe.files || []).map((file) => ({
            id: file.id,
            kind: file.kind,
            fileName: file.fileName,
            bytes: file.bytes,
            sha256: file.sha256
          })),
          archive: meta.pxe.archive
            ? {
              fileName: meta.pxe.archive.fileName,
              bytes: meta.pxe.archive.bytes,
              sha256: meta.pxe.archive.sha256,
              ready: true
            }
            : null,
          bootConfig: meta.pxe.bootConfig || null,
          publishMarkdown: meta.pxe.publishMarkdown || null,
          bootArtifactsBaseUrl: meta.pxe.bootArtifactsBaseUrl || ''
        }
        : null,
      monitor: monitor
        ? {
          status: monitor.status,
          statusLabel: MONITOR_STATUSES[monitor.status] || monitor.status,
          stage: monitor.stage || null,
          command: monitor.command || null,
          bootstrapComplete: Boolean(monitor.bootstrapComplete),
          active: Boolean(runtime?.child),
          startedAt: monitor.startedAt || null,
          stoppedAt: monitor.stoppedAt || null,
          finishedAt: monitor.finishedAt || null,
          elapsedMs: monitor.startedAt
            ? Math.max(0, (monitor.finishedAt || monitor.stoppedAt
              ? Date.parse(monitor.finishedAt || monitor.stoppedAt)
              : nowFn()) - Date.parse(monitor.startedAt))
            : 0,
          evidence: monitor.evidence || null,
          message: monitor.message || null,
          logTail: runtime?.logTail || monitor.logTail || ''
        }
        : { status: 'idle', statusLabel: MONITOR_STATUSES.idle, active: false, bootstrapComplete: false },
      verification: verification
        ? {
          status: verification.status,
          statusLabel: VERIFY_STATUSES[verification.status] || verification.status,
          findings: verification.findings || [],
          summary: verification.summary || null,
          finishedAt: verification.finishedAt || null
        }
        : { status: 'idle', statusLabel: VERIFY_STATUSES.idle, findings: [] },
      persistence: {
        persistent,
        warning: persistent ? null : describeMonitorError('persistence-ephemeral')
      },
      summary: meta.summary || null,
      createdAt: meta.createdAt,
      updatedAt: meta.updatedAt,
      finishedAt: meta.finishedAt || null,
      logTail: job?.logTail || runtime?.logTail || meta.logTail || meta.monitor?.logTail || '',
      fullInstallExecutionEnabled: false,
      monitoringEnabled: true,
      verificationEnabled: true
    };
  }

  async function assess({ input, disconnected = false, media = 'iso', fingerprint = '' } = {}) {
    await ready();
    const mediaKind = normalizeInstallMedia(media);
    if (mediaKind !== 'iso' && mediaKind !== 'pxe') return publicError('media-unsupported');
    const release = text(input?.openshift_version);
    if (releaseKind(release) !== 'exact') return publicError('release-not-exact');

    if (!validateFn || !generateFn) {
      return publicError('configuration-invalid', { message: 'The validator is not configured.' });
    }
    const validation = validateFn(input, { disconnected: Boolean(disconnected) });
    if (!validation?.valid) {
      return publicError('configuration-invalid', {
        errors: validation?.errors || [],
        warnings: validation?.warnings || []
      });
    }
    if (mediaKind === 'pxe') {
      const bootUrl = validateBootArtifactsBaseUrl(
        validation.config?.boot_artifacts_base_url ?? input?.boot_artifacts_base_url
      );
      if (!bootUrl.ok) return publicError(bootUrl.code || 'pxe-base-url-invalid');
    }
    const currentFp = configurationFingerprint(input);
    if (fingerprint && fingerprint !== currentFp) {
      return publicError('configuration-stale');
    }

    const installer = await resolveInstaller(release);
    if (!installer.ok) {
      if (disconnected && installer.code === 'installer-unavailable') {
        return publicError('disconnected-missing-tools');
      }
      return publicError(installer.code);
    }
    const oc = await resolveOc(release);
    const storage = await storagePrecheck(mediaKind);
    if (!storage.ok) return publicError(storage.code, storage);

    return {
      ok: true,
      release,
      fingerprint: currentFp,
      disconnected: Boolean(disconnected),
      media: mediaKind,
      installer: {
        version: installer.version,
        source: installer.source,
        architecture: installer.architecture,
        trust: installer.trust || null
      },
      oc: oc.ok
        ? { ready: true, source: oc.source, version: oc.version }
        : { ready: false, code: oc.code, message: describeIsoError(oc.code) },
      storage: { availableBytes: storage.availableBytes },
      runtimeArchitecture: runtimeArch,
      runtimeArchitectureLabel: architectureLabel(runtimeArch),
      concurrentBlocked: Boolean(activeId),
      activeInstallationId: activeId
    };
  }

  async function startGenerate({ input, disconnected = false, media = 'iso', fingerprint = '' } = {}) {
    await ready();
    if (activeId) {
      const existing = jobs.get(activeId) || await readJobMeta(activeId);
      return publicError('operation-in-progress', { installationId: activeId, job: publicJob(existing, jobs.get(activeId)) });
    }
    const mediaKind = normalizeInstallMedia(media);

    const assessment = await assess({ input, disconnected, media: mediaKind, fingerprint });
    if (!assessment.ok) return assessment;

    const validation = validateFn(input, { disconnected: Boolean(disconnected) });
    const generated = generateFn(input, { disconnected: Boolean(disconnected), maskSecrets: false });
    if (!generated?.valid) {
      return publicError('configuration-invalid', { errors: generated?.errors || validation?.errors || [] });
    }

    const installer = await resolveInstaller(assessment.release);
    if (!installer.ok) return publicError(installer.code);

    const storage = await storagePrecheck(mediaKind);
    if (!storage.ok) return publicError(storage.code, storage);

    const installationId = newInstallationId();
    const root = jobDir(installationId);
    const workDir = path.join(root, 'work');
    const configDir = path.join(root, 'config');
    const logsDir = path.join(root, 'logs');
    const artifactsDir = path.join(root, 'artifacts');

    await fsp.mkdir(workDir, { recursive: true, mode: 0o750 });
    await fsp.mkdir(configDir, { recursive: true, mode: 0o750 });
    await fsp.mkdir(logsDir, { recursive: true, mode: 0o750 });
    await fsp.mkdir(artifactsDir, { recursive: true, mode: 0o750 });

    // Credentials stay owner-readable only.
    await fsp.writeFile(path.join(workDir, 'install-config.yaml'), generated.installConfig, { mode: 0o600 });
    await fsp.writeFile(path.join(workDir, 'agent-config.yaml'), generated.agentConfig, { mode: 0o600 });
    // Mirror copies without secrets for inventory (masked) stay out of workDir — keep only what the installer needs.
    await fsp.writeFile(path.join(configDir, 'install-config.redacted.yaml'), '# withheld from this workspace copy\n', { mode: 0o640 });
    Object.entries(generated.additionalManifests || {}).forEach(([rel, content]) => {
      const dest = path.join(workDir, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o750 });
      fs.writeFileSync(dest, content, { mode: 0o640 });
    });

    const createdAt = new Date(nowFn()).toISOString();
    const meta = {
      installationId,
      state: 'queued',
      media: mediaKind,
      release: assessment.release,
      architecture: runtimeArch,
      clusterName: safeClusterName(validation.config?.cluster_name || input.cluster_name),
      disconnected: Boolean(disconnected),
      fingerprint: assessment.fingerprint,
      installer: {
        version: installer.version,
        source: installer.source,
        trust: installer.trust || null,
        path: installer.path // server-only; stripped in publicJob
      },
      phases: {
        prepare_tools: 'complete',
        generate_config: 'complete',
        generate_iso: 'pending',
        boot_machines: 'pending',
        monitor_bootstrap: 'blocked',
        monitor_install: 'blocked',
        verify: 'blocked'
      },
      iso: null,
      pxe: null,
      bootArtifactsBaseUrl: text(
        validation.config?.boot_artifacts_base_url || input?.boot_artifacts_base_url || ''
      ),
      error: null,
      createdAt,
      updatedAt: createdAt,
      finishedAt: null,
      logTail: ''
    };

    const job = {
      id: installationId,
      child: null,
      cancelRequested: false,
      logTail: '',
      meta
    };
    jobs.set(installationId, job);
    activeId = installationId;
    await writeMeta(installationId, stripPrivateMeta(meta));
    await appendLog(
      installationId,
      `Installation ${installationId} queued for ${mediaKind === 'pxe' ? 'PXE' : 'ISO'} generation.\n`
    );
    emitHistory('start', {
      installationId,
      clusterName: meta.clusterName,
      release: meta.release,
      fingerprint: meta.fingerprint,
      media: mediaKind,
      startedAt: nowFn()
    });

    // Async execution — do not await in the request path beyond queueing.
    setImmediate(() => {
      runInstaller(installationId).catch(async (err) => {
        const current = jobs.get(installationId);
        if (!current) return;
        current.meta.state = 'failed';
        current.meta.error = { code: 'spawn-failed', message: describeIsoError('spawn-failed') };
        current.meta.finishedAt = new Date(nowFn()).toISOString();
        current.meta.updatedAt = current.meta.finishedAt;
        if (activeId === installationId) activeId = null;
        await appendLog(installationId, `\n${sanitizeInstallLogChunk(err?.message || 'spawn failed')}\n`);
        await writeMeta(installationId, stripPrivateMeta(current.meta));
        emitHistory('finish', {
          installationId,
          status: 'failed',
          job: publicJob(current.meta, current),
          logs: current.logTail || ''
        });
      });
    });

    return publicJob(meta, job);
  }

  function stripPrivateMeta(meta) {
    const copy = JSON.parse(JSON.stringify(meta));
    if (copy.installer) delete copy.installer.path;
    return copy;
  }

  async function runInstaller(installationId) {
    const job = jobs.get(installationId);
    if (!job) return;
    const { meta } = job;
    const mediaKind = normalizeInstallMedia(meta.media);
    meta.state = 'generating';
    meta.phases.generate_iso = 'running';
    meta.updatedAt = new Date(nowFn()).toISOString();
    await writeMeta(installationId, stripPrivateMeta(meta));
    const createCmd = mediaKind === 'pxe' ? 'pxe-files' : 'image';
    await appendLog(installationId, `Starting openshift-install agent create ${createCmd}.\n`);

    const workDir = path.join(jobDir(installationId), 'work');
    const args = ['agent', 'create', createCmd, '--dir', workDir, '--log-level=info'];
    const bin = meta.installer.path;

    await new Promise((resolve) => {
      const child = spawnFn(bin, args, {
        cwd: workDir,
        env: {
          PATH: process.env.PATH,
          HOME: workDir,
          LANG: 'C.UTF-8'
        },
        stdio: ['ignore', 'pipe', 'pipe']
      });
      job.child = child;

      const timer = setTimeout(() => {
        job.cancelRequested = true;
        try { child.kill('SIGTERM'); } catch { /* ignore */ }
        meta.error = { code: 'timeout', message: describeIsoError('timeout') };
      }, timeoutMs);

      const onData = async (buf) => {
        try { await appendLog(installationId, buf.toString('utf8')); } catch { /* ignore */ }
      };
      child.stdout?.on('data', onData);
      child.stderr?.on('data', onData);

      child.on('error', async (err) => {
        clearTimeout(timer);
        meta.state = 'failed';
        meta.phases.generate_iso = 'failed';
        meta.error = { code: 'spawn-failed', message: describeIsoError('spawn-failed') };
        meta.finishedAt = new Date(nowFn()).toISOString();
        meta.updatedAt = meta.finishedAt;
        if (activeId === installationId) activeId = null;
        await appendLog(installationId, `\n${sanitizeInstallLogChunk(err.message)}\n`);
        await writeMeta(installationId, stripPrivateMeta(meta));
        resolve();
      });

      child.on('close', async (code, signal) => {
        clearTimeout(timer);
        job.child = null;
        if (job.cancelRequested || meta.error?.code === 'timeout') {
          meta.state = meta.error?.code === 'timeout' ? 'failed' : 'cancelled';
          meta.phases.generate_iso = meta.state;
          if (!meta.error) meta.error = { code: 'cancelled', message: describeIsoError('cancelled') };
          meta.finishedAt = new Date(nowFn()).toISOString();
          meta.updatedAt = meta.finishedAt;
          if (activeId === installationId) activeId = null;
          await appendLog(installationId, `\nProcess ended (${signal || code}).\n`);
          await writeMeta(installationId, stripPrivateMeta(meta));
          emitHistory('finish', {
            installationId,
            status: meta.state === 'cancelled' ? 'interrupted' : 'failed',
            job: publicJob(meta, job),
            logs: job.logTail || ''
          });
          resolve();
          return;
        }
        if (code !== 0) {
          meta.state = 'failed';
          meta.phases.generate_iso = 'failed';
          meta.error = { code: 'installer-failed', message: describeIsoError('installer-failed') };
          meta.finishedAt = new Date(nowFn()).toISOString();
          meta.updatedAt = meta.finishedAt;
          if (activeId === installationId) activeId = null;
          await appendLog(installationId, `\nInstaller exited with code ${code}.\n`);
          await writeMeta(installationId, stripPrivateMeta(meta));
          emitHistory('finish', {
            installationId,
            status: 'failed',
            job: publicJob(meta, job),
            logs: job.logTail || ''
          });
          resolve();
          return;
        }
        try {
          if (mediaKind === 'pxe') {
            const pxeInfo = await collectPxe(installationId, workDir, meta);
            meta.pxe = pxeInfo;
            meta.iso = null;
            meta.state = 'complete';
            meta.phases.generate_iso = 'complete';
            meta.phases.boot_machines = 'pending';
            meta.error = null;
            meta.finishedAt = new Date(nowFn()).toISOString();
            meta.updatedAt = meta.finishedAt;
            if (activeId === installationId) activeId = null;
            await appendLog(
              installationId,
              `\nPXE files ready: ${pxeInfo.files.map((f) => f.fileName).join(', ')}.\n`
            );
          } else {
            const isoInfo = await collectIso(installationId, workDir);
            meta.iso = isoInfo;
            meta.pxe = null;
            meta.state = 'complete';
            meta.phases.generate_iso = 'complete';
            meta.phases.boot_machines = 'pending';
            meta.error = null;
            meta.finishedAt = new Date(nowFn()).toISOString();
            meta.updatedAt = meta.finishedAt;
            if (activeId === installationId) activeId = null;
            await appendLog(installationId, `\nISO ready: ${isoInfo.fileName} (${isoInfo.bytes} bytes).\n`);
          }
          await writeMeta(installationId, stripPrivateMeta(meta));
          emitHistory('finish', {
            installationId,
            status: 'complete',
            job: publicJob(meta, job),
            logs: job.logTail || ''
          });
        } catch (err) {
          meta.state = 'failed';
          meta.phases.generate_iso = 'failed';
          meta.error = {
            code: mediaKind === 'pxe' ? 'pxe-missing' : 'iso-missing',
            message: describeIsoError(mediaKind === 'pxe' ? 'pxe-missing' : 'iso-missing')
          };
          meta.finishedAt = new Date(nowFn()).toISOString();
          meta.updatedAt = meta.finishedAt;
          if (activeId === installationId) activeId = null;
          await appendLog(installationId, `\n${sanitizeInstallLogChunk(err.message)}\n`);
          await writeMeta(installationId, stripPrivateMeta(meta));
          emitHistory('finish', {
            installationId,
            status: 'failed',
            job: publicJob(meta, job),
            logs: job.logTail || ''
          });
        }
        resolve();
      });
    });
  }

  async function hashFile(filePath) {
    const hash = crypto.createHash('sha256');
    await new Promise((resolve, reject) => {
      const stream = fs.createReadStream(filePath);
      stream.on('data', (chunk) => hash.update(chunk));
      stream.on('error', reject);
      stream.on('end', resolve);
    });
    return hash.digest('hex');
  }

  async function listCandidatePxeFiles(workDir) {
    const out = [];
    const walk = async (dir) => {
      let entries = [];
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === 'auth' || entry.name === '.openshift_install_state.json') continue;
          await walk(full);
          continue;
        }
        if (!entry.isFile()) continue;
        const kind = classifyPxeFileName(entry.name);
        if (!kind) continue;
        out.push({ full, fileName: entry.name, kind });
      }
    };
    await walk(workDir);
    return out;
  }

  async function collectPxe(installationId, workDir, meta) {
    const found = await listCandidatePxeFiles(workDir);
    const required = ['kernel', 'initrd', 'rootfs'];
    for (const kind of required) {
      if (!found.some((item) => item.kind === kind)) {
        throw new Error(`PXE ${kind} file was not produced.`);
      }
    }
    const destDir = path.join(jobDir(installationId), 'artifacts');
    await fsp.mkdir(destDir, { recursive: true, mode: 0o750 });
    const files = [];
    for (const item of found) {
      const dest = path.join(destDir, item.fileName);
      assertInside(installationId, dest);
      await fsp.rename(item.full, dest).catch(async () => {
        await fsp.copyFile(item.full, dest);
        await fsp.unlink(item.full);
      });
      await fsp.chmod(dest, 0o640);
      const st = await fsp.stat(dest);
      if (!st.isFile() || st.size <= 0) throw new Error(`PXE file ${item.fileName} is empty.`);
      if (st.size > storageLimits.maxIsoBytes) throw new Error(`PXE file ${item.fileName} exceeds the allowed size.`);
      files.push({
        id: `pxe-${item.kind}`,
        kind: item.kind,
        fileName: item.fileName,
        bytes: st.size,
        sha256: await hashFile(dest),
        relativePath: path.join('artifacts', item.fileName)
      });
    }

    const fromConfig = text(
      (await fsp.readFile(path.join(workDir, 'agent-config.yaml'), 'utf8').catch(() => ''))
        .match(/bootArtifactsBaseURL:\s*["']?(\S+?)["']?\s*$/m)?.[1]
    );
    const baseUrl = fromConfig || text(meta.bootArtifactsBaseUrl);
    const publishMarkdown = buildPxePublishMarkdown({
      files,
      baseUrl,
      clusterName: meta.clusterName
    });
    const publishPath = path.join(destDir, 'PUBLISH.md');
    await fsp.writeFile(publishPath, publishMarkdown, { mode: 0o640 });

    const ipxeFile = files.find((file) => file.kind === 'ipxe');
    let bootConfig = '';
    if (ipxeFile) {
      bootConfig = await fsp.readFile(path.join(jobDir(installationId), ipxeFile.relativePath), 'utf8');
    } else {
      bootConfig = publishMarkdown.match(/```\n([\s\S]*?)\n```/)?.[1] || '';
    }

    const archiveName = `${meta.clusterName || 'cluster'}-pxe-boot-files.zip`;
    const archivePath = path.join(destDir, archiveName);
    const archivePartial = `${archivePath}.partial`;
    const zipEntries = [
      { name: 'PUBLISH.md', content: publishMarkdown },
      ...files.map((file) => ({
        name: file.fileName,
        path: path.join(jobDir(installationId), file.relativePath),
        bytes: file.bytes
      }))
    ];
    const estimated = estimateStoreZipBytes([
      { name: 'PUBLISH.md', bytes: Buffer.byteLength(publishMarkdown) },
      ...files.map((file) => ({ name: file.fileName, bytes: file.bytes }))
    ]);
    const maxArchive = ISO_STORAGE.maxPxeArchiveBytes || storageLimits.maxIsoBytes;
    if (estimated > maxArchive) {
      throw new Error('PXE archive exceeds the allowed size.');
    }
    const space = await filesystemSpace(destDir);
    if (space.ok && space.availableBytes < estimated + storageLimits.reserveBytes) {
      throw new Error('There is not enough free space to write the PXE archive.');
    }

    await fsp.rm(archivePartial, { force: true }).catch(() => {});
    let archiveMeta;
    try {
      archiveMeta = await writeStoreZipFromPaths(archivePartial, zipEntries, { mode: 0o640 });
      if (archiveMeta.bytes > maxArchive) {
        throw new Error('PXE archive exceeds the allowed size.');
      }
      await fsp.rename(archivePartial, archivePath);
    } catch (err) {
      await fsp.rm(archivePartial, { force: true }).catch(() => {});
      await fsp.rm(archivePath, { force: true }).catch(() => {});
      throw err;
    }

    return {
      ready: true,
      files,
      bootConfig,
      publishMarkdown,
      bootArtifactsBaseUrl: baseUrl,
      archive: {
        fileName: archiveName,
        bytes: archiveMeta.bytes,
        sha256: archiveMeta.sha256,
        relativePath: path.join('artifacts', archiveName)
      }
    };
  }

  async function collectIso(installationId, workDir) {
    const names = await fsp.readdir(workDir);
    const isoName = names.find((name) => /\.iso$/i.test(name) && name.toLowerCase().startsWith('agent'));
    if (!isoName) throw new Error('No agent ISO was produced.');
    const src = path.join(workDir, isoName);
    const st = await fsp.stat(src);
    if (!st.isFile() || st.size <= 0) throw new Error('ISO file is empty.');
    if (st.size > storageLimits.maxIsoBytes) throw new Error('ISO exceeds the allowed size.');

    const destDir = path.join(jobDir(installationId), 'artifacts');
    const dest = path.join(destDir, isoName);
    assertInside(installationId, dest);
    // Move into artifacts with restrictive mode; leave workDir state for future monitoring.
    await fsp.rename(src, dest).catch(async () => {
      await fsp.copyFile(src, dest);
      await fsp.unlink(src);
    });
    await fsp.chmod(dest, 0o640);

    const hash = crypto.createHash('sha256');
    await new Promise((resolve, reject) => {
      const stream = fs.createReadStream(dest);
      stream.on('data', (chunk) => hash.update(chunk));
      stream.on('error', reject);
      stream.on('end', resolve);
    });

    return {
      fileName: isoName,
      bytes: st.size,
      sha256: hash.digest('hex'),
      relativePath: path.join('artifacts', isoName)
    };
  }

  async function getStatus(installationId) {
    const id = text(installationId);
    if (!id) return publicError('installation-not-found');
    const job = jobs.get(id);
    const meta = job?.meta || await readJobMeta(id);
    if (!meta) return publicError('installation-not-found');
    if (job?.logTail) meta.logTail = job.logTail;
    return publicJob(meta, job);
  }

  async function removePartialArchives(installationId) {
    const artifactsDir = path.join(jobDir(installationId), 'artifacts');
    try {
      const names = await fsp.readdir(artifactsDir);
      await Promise.all(names
        .filter((name) => name.endsWith('.partial') || name.endsWith('.zip.partial'))
        .map((name) => fsp.rm(path.join(artifactsDir, name), { force: true })));
    } catch {
      /* best-effort */
    }
  }

  async function cancel(installationId) {
    const id = text(installationId);
    const job = jobs.get(id);
    if (!job) {
      const meta = await readJobMeta(id);
      if (!meta) return publicError('installation-not-found');
      if (['complete', 'failed', 'cancelled'].includes(meta.state)) {
        return publicJob(meta);
      }
      return publicError('installation-not-found');
    }
    job.cancelRequested = true;
    if (job.child) {
      try { job.child.kill('SIGTERM'); } catch { /* ignore */ }
    }
    await removePartialArchives(id);
    job.meta.state = 'cancelled';
    job.meta.phases.generate_iso = 'cancelled';
    job.meta.error = { code: 'cancelled', message: describeIsoError('cancelled') };
    job.meta.finishedAt = new Date(nowFn()).toISOString();
    job.meta.updatedAt = job.meta.finishedAt;
    if (activeId === id) activeId = null;
    await appendLog(id, '\nCancellation requested.\n');
    await writeMeta(id, stripPrivateMeta(job.meta));
    return publicJob(job.meta, job);
  }

  async function openIsoStream(installationId) {
    const status = await getStatus(installationId);
    if (!status.ok) return status;
    const meta = jobs.get(installationId)?.meta || await readJobMeta(installationId);
    if (normalizeInstallMedia(meta?.media) === 'pxe') return publicError('iso-not-ready');
    if (status.state !== 'complete' || !status.iso?.ready) return publicError('iso-not-ready');
    const rel = meta?.iso?.relativePath;
    if (!rel) return publicError('iso-missing');
    const filePath = path.join(jobDir(installationId), rel);
    if (!isInsideRoot(jobDir(installationId), filePath) || !fs.existsSync(filePath)) {
      return publicError('iso-missing');
    }
    const st = await fsp.stat(filePath);
    return {
      ok: true,
      filePath,
      fileName: meta.iso.fileName,
      bytes: st.size,
      sha256: meta.iso.sha256
    };
  }

  async function openPxeFileStream(installationId, fileName) {
    const id = text(installationId);
    const meta = jobs.get(id)?.meta || await readJobMeta(id);
    if (!meta) return publicError('installation-not-found');
    if (normalizeInstallMedia(meta.media) !== 'pxe' || !mediaReady(meta)) {
      return publicError('pxe-not-ready');
    }
    const wanted = text(fileName);
    const file = (meta.pxe?.files || []).find((item) => item.fileName === wanted || item.kind === wanted || item.id === wanted);
    if (!file?.relativePath) return publicError('pxe-missing');
    const filePath = path.join(jobDir(id), file.relativePath);
    if (!isInsideRoot(jobDir(id), filePath) || !fs.existsSync(filePath)) return publicError('pxe-missing');
    const st = await fsp.stat(filePath);
    return {
      ok: true,
      filePath,
      fileName: file.fileName,
      bytes: st.size,
      sha256: file.sha256,
      kind: file.kind
    };
  }

  async function openPxeArchiveStream(installationId) {
    const id = text(installationId);
    const meta = jobs.get(id)?.meta || await readJobMeta(id);
    if (!meta) return publicError('installation-not-found');
    if (normalizeInstallMedia(meta.media) !== 'pxe' || !mediaReady(meta)) {
      return publicError('pxe-not-ready');
    }
    const rel = meta.pxe?.archive?.relativePath;
    if (!rel) return publicError('pxe-missing');
    const filePath = path.join(jobDir(id), rel);
    if (!isInsideRoot(jobDir(id), filePath) || !fs.existsSync(filePath)) return publicError('pxe-missing');
    const st = await fsp.stat(filePath);
    return {
      ok: true,
      filePath,
      fileName: meta.pxe.archive.fileName,
      bytes: st.size,
      sha256: meta.pxe.archive.sha256,
      contentType: 'application/zip'
    };
  }

  async function cleanup(installationId) {
    const id = text(installationId);
    if (!id) return publicError('installation-not-found');
    if (activeId === id) {
      return publicError('operation-in-progress');
    }
    if (monitors.get(id)?.child) {
      return publicError('monitor-in-progress');
    }
    const root = jobDir(id);
    if (!isInsideRoot(isoRoot, root)) return publicError('installation-not-found');
    if (!fs.existsSync(root)) return publicError('installation-not-found');
    jobs.delete(id);
    monitors.delete(id);
    await fsp.rm(root, { recursive: true, force: true });
    return { ok: true, installationId: id, removed: true };
  }

  async function appendMonitorLog(id, chunk) {
    const file = path.join(jobDir(id), 'logs', 'monitor.log');
    assertInside(id, file);
    const safe = sanitizeInstallLogChunk(chunk);
    await fsp.mkdir(path.dirname(file), { recursive: true, mode: 0o750 });
    await fsp.appendFile(file, safe, { mode: 0o640 });
    const runtime = monitors.get(id);
    if (runtime) runtime.logTail = `${runtime.logTail || ''}${safe}`.slice(-MONITOR_STORAGE.logTailBytes);
    const job = jobs.get(id);
    if (job?.meta?.monitor) {
      job.meta.monitor.logTail = `${job.meta.monitor.logTail || ''}${safe}`.slice(-MONITOR_STORAGE.logTailBytes);
    }
  }

  async function loadMeta(id) {
    const job = jobs.get(id);
    if (job?.meta) return job.meta;
    return readJobMeta(id);
  }

  function workDirFor(id) {
    return path.join(jobDir(id), 'work');
  }

  function installerBinFrom(meta) {
    if (options.installerPath) return options.installerPath;
    return meta?.installer?.path || null;
  }

  async function startMonitor(installationId, { resume = false } = {}) {
    const id = text(installationId);
    const meta = await loadMeta(id);
    if (!meta) return publicError('installation-not-found');
    if (!mediaReady(meta)) {
      return publicError(normalizeInstallMedia(meta.media) === 'pxe' ? 'pxe-not-ready' : 'iso-not-ready');
    }
    if (monitors.get(id)?.child) return publicError('monitor-in-progress');

    let bin = installerBinFrom(meta);
    if (!bin || !fs.existsSync(bin)) {
      const resolved = await resolveInstaller(meta.release);
      if (!resolved.ok) return publicError(resolved.code || 'installer-unavailable');
      bin = resolved.path;
      meta.installer = {
        ...(meta.installer || {}),
        path: resolved.path,
        version: resolved.version,
        source: resolved.source,
        trust: resolved.trust || meta.installer?.trust || null
      };
    }
    const dir = workDirFor(id);
    if (!fs.existsSync(dir)) return publicError('workspace-missing');

    const startStage = (resume && meta.monitor?.bootstrapComplete) ? 'install' : 'bootstrap';
    const startedAt = new Date(nowFn()).toISOString();
    meta.monitor = {
      status: startStage === 'install' ? 'installing' : 'waiting_for_hosts',
      stage: startStage,
      startedAt: meta.monitor?.startedAt || startedAt,
      resumedAt: resume ? startedAt : null,
      stoppedAt: null,
      finishedAt: null,
      bootstrapComplete: Boolean(meta.monitor?.bootstrapComplete),
      evidence: null,
      message: null,
      logTail: meta.monitor?.logTail || ''
    };
    if (startStage === 'install') {
      meta.phases.monitor_bootstrap = 'complete';
      meta.phases.monitor_install = 'running';
    } else {
      meta.phases.monitor_bootstrap = 'running';
      meta.phases.monitor_install = 'pending';
    }
    meta.phases.boot_machines = 'complete';
    meta.updatedAt = startedAt;
    if (!jobs.has(id)) jobs.set(id, { id, child: null, cancelRequested: false, logTail: meta.logTail || '', meta });
    else jobs.get(id).meta = meta;
    await writeMeta(id, stripPrivateMeta(meta));
    await appendMonitorLog(id, resume
      ? `\nResuming monitoring (${startStage}). Stopping monitoring does not stop the cluster installation.\n`
      : `\nStarting monitoring (${startStage}). Stopping monitoring does not stop the cluster installation.\n`);

    setImmediate(() => {
      runMonitor(id).catch(async (err) => {
        const current = await loadMeta(id);
        if (!current) return;
        // Timeout / spawn issues do not mark the cluster install failed unless the installer said so.
        if (current.monitor?.status !== 'failed' && current.monitor?.status !== 'complete') {
          current.monitor.status = 'unknown';
          current.monitor.message = sanitizeInstallLogChunk(err?.message || 'monitor error');
          current.updatedAt = new Date(nowFn()).toISOString();
          await writeMeta(id, stripPrivateMeta(current));
        }
      });
    });
    return publicJob(meta, jobs.get(id));
  }

  function setMonitorPhaseState(meta, stage, state) {
    if (!meta.phases) meta.phases = {};
    if (stage === 'bootstrap') meta.phases.monitor_bootstrap = state;
    else if (stage === 'install') meta.phases.monitor_install = state;
  }

  async function runMonitor(installationId) {
    const meta = await loadMeta(installationId);
    if (!meta) return;
    const bin = installerBinFrom(meta);
    const dir = workDirFor(installationId);
    let stage = meta.monitor?.bootstrapComplete ? 'install' : 'bootstrap';

    while (stage) {
      const args = buildWaitForArgs(stage, dir);
      const commandLine = formatMonitorCommandLine(args);
      meta.monitor.stage = stage;
      meta.monitor.status = stage === 'bootstrap' ? 'bootstrap' : 'installing';
      meta.monitor.command = sanitizeInstallLogChunk(commandLine);
      setMonitorPhaseState(meta, stage, 'running');
      if (stage === 'install') meta.phases.monitor_bootstrap = 'complete';
      meta.updatedAt = new Date(nowFn()).toISOString();
      await writeMeta(installationId, stripPrivateMeta(meta));
      // Full sanitized command including --log-level=debug (not truncated).
      await appendMonitorLog(installationId, `\n${commandLine}\n`);

      const code = await new Promise((resolve) => {
        const child = spawnFn(bin, args, {
          cwd: dir,
          env: { PATH: process.env.PATH, HOME: dir, LANG: 'C.UTF-8' },
          stdio: ['ignore', 'pipe', 'pipe']
        });
        const runtime = monitors.get(installationId) || { logTail: meta.monitor.logTail || '' };
        runtime.child = child;
        runtime.stopRequested = false;
        runtime.timedOut = false;
        runtime.stage = stage;
        runtime.lastInstallerOutputAt = nowFn();
        runtime.lastHeartbeatAt = 0;
        runtime.phaseStartedAt = nowFn();
        monitors.set(installationId, runtime);

        const timer = setTimeout(() => {
          runtime.timedOut = true;
          try { child.kill('SIGTERM'); } catch { /* ignore */ }
        }, monitorTimeoutMs);

        const heartbeat = setInterval(() => {
          if (!runtime.child || runtime.stopRequested || runtime.timedOut) return;
          const quietMs = nowFn() - (runtime.lastInstallerOutputAt || runtime.phaseStartedAt || nowFn());
          if (quietMs < monitorHeartbeatMs) return;
          // Rate-limit heartbeats to roughly one per quiet window (not every poll tick).
          if (runtime.lastHeartbeatAt
            && (nowFn() - runtime.lastHeartbeatAt) < monitorHeartbeatMs) {
            return;
          }
          const line = formatMonitorHeartbeat({
            phase: stage,
            elapsedMs: nowFn() - (runtime.phaseStartedAt || nowFn()),
            quietMs,
            processRunning: Boolean(runtime.child)
          });
          runtime.lastHeartbeatAt = nowFn();
          appendMonitorLog(installationId, `${line}\n`).catch(() => {});
        }, Math.min(5_000, Math.max(50, Math.floor(monitorHeartbeatMs / 3))));

        const onData = (buf) => {
          runtime.lastInstallerOutputAt = nowFn();
          const chunk = buf.toString('utf8');
          // Stream immediately — do not wait for process exit. Partial lines are preserved.
          appendMonitorLog(installationId, chunk).catch(() => {});
          const classified = classifyMonitorOutput(`${runtime.logTail || ''}${chunk}`, { stage });
          meta.monitor.status = classified.status === 'complete' && stage === 'bootstrap'
            ? 'bootstrap'
            : classified.status;
          meta.monitor.evidence = classified.evidence;
          if (classified.bootstrapCompleteHint) meta.monitor.bootstrapComplete = true;
        };
        child.stdout?.on('data', onData);
        child.stderr?.on('data', onData);
        child.on('error', async (err) => {
          clearTimeout(timer);
          clearInterval(heartbeat);
          runtime.child = null;
          meta.monitor.status = 'unknown';
          meta.monitor.message = describeMonitorError('spawn-failed');
          setMonitorPhaseState(meta, stage, 'failed');
          await appendMonitorLog(installationId, `\n${sanitizeInstallLogChunk(err.message)}\n`);
          await writeMeta(installationId, stripPrivateMeta(meta));
          resolve(1);
        });
        child.on('close', async (exitCode) => {
          clearTimeout(timer);
          clearInterval(heartbeat);
          runtime.child = null;
          if (runtime.stopRequested) {
            meta.monitor.status = 'stopped';
            meta.monitor.stoppedAt = new Date(nowFn()).toISOString();
            meta.monitor.message = describeMonitorError('monitor-stopped');
            setMonitorPhaseState(meta, stage, 'pending');
            await appendMonitorLog(installationId, '\nMonitoring stopped. The cluster installation was not stopped by Preflight.\n');
            await writeMeta(installationId, stripPrivateMeta(meta));
            resolve(-1);
            return;
          }
          if (runtime.timedOut) {
            meta.monitor.status = 'unknown';
            meta.monitor.message = describeMonitorError('monitor-timeout');
            setMonitorPhaseState(meta, stage, 'pending');
            await appendMonitorLog(installationId, '\nMonitoring timed out. The cluster installation was not marked failed.\n');
            await writeMeta(installationId, stripPrivateMeta(meta));
            resolve(-2);
            return;
          }
          resolve(exitCode);
        });
      });

      // Stop / timeout / spawn failure — do not advance to the next phase.
      if (code === -1 || code === -2) return;
      if (code !== 0) {
        meta.monitor.status = 'failed';
        meta.monitor.finishedAt = new Date(nowFn()).toISOString();
        meta.monitor.message = describeMonitorError('monitor-failed');
        setMonitorPhaseState(meta, stage, 'failed');
        meta.updatedAt = meta.monitor.finishedAt;
        await appendMonitorLog(installationId, `\nwait-for exited with code ${code}.\n`);
        await writeMeta(installationId, stripPrivateMeta(meta));
        return;
      }
      if (stage === 'bootstrap') {
        meta.monitor.bootstrapComplete = true;
        meta.phases.monitor_bootstrap = 'complete';
        await appendMonitorLog(installationId, '\nBootstrap complete. Starting install-complete monitoring with DEBUG logging.\n');
        await writeMeta(installationId, stripPrivateMeta(meta));
        stage = 'install';
        continue;
      }
      meta.monitor.status = 'complete';
      meta.monitor.finishedAt = new Date(nowFn()).toISOString();
      meta.phases.monitor_bootstrap = 'complete';
      meta.phases.monitor_install = 'complete';
      meta.phases.verify = 'pending';
      meta.updatedAt = meta.monitor.finishedAt;
      await appendMonitorLog(installationId, '\nInstaller reported install-complete.\n');
      await writeMeta(installationId, stripPrivateMeta(meta));
      emitHistory('monitor-complete', {
        installationId,
        status: 'complete',
        job: publicJob(meta, jobs.get(installationId)),
        logs: (monitors.get(installationId)?.logTail || meta.monitor?.logTail || '')
      });

      if (autoVerifyAfterInstall) {
        await appendMonitorLog(
          installationId,
          '\nStarting automatic read-only cluster verification.\n'
        );
        try {
          await verifyCluster(installationId);
        } catch (err) {
          await appendMonitorLog(
            installationId,
            `\nAutomatic verification could not start: ${sanitizeInstallLogChunk(err?.message || 'verify error')}\n`
          );
        }
      }
      return;
    }
  }

  async function stopMonitor(installationId) {
    const id = text(installationId);
    const runtime = monitors.get(id);
    const meta = await loadMeta(id);
    if (!meta) return publicError('installation-not-found');
    if (!runtime?.child) {
      if (meta.monitor?.status && meta.monitor.status !== 'idle') return publicJob(meta, jobs.get(id));
      return publicError('monitor-not-running');
    }
    runtime.stopRequested = true;
    try { runtime.child.kill('SIGTERM'); } catch { /* ignore */ }
    // State is finalized in close handler.
    return publicJob(meta, jobs.get(id));
  }

  async function verifyCluster(installationId) {
    const id = text(installationId);
    const meta = await loadMeta(id);
    if (!meta) return publicError('installation-not-found');
    if (meta.monitor?.status !== 'complete') return publicError('verify-not-ready');

    const kubeconfig = path.join(workDirFor(id), 'auth', 'kubeconfig');
    if (!fs.existsSync(kubeconfig)) return publicError('kubeconfig-missing');

    const oc = await resolveOc(meta.release);
    if (!oc.ok && !ocExecFn) return publicError('oc-unavailable');

    meta.verification = {
      status: 'running',
      findings: [],
      summary: null,
      finishedAt: null
    };
    meta.phases.verify = 'running';
    meta.updatedAt = new Date(nowFn()).toISOString();
    await writeMeta(id, stripPrivateMeta(meta));

    const expectedNodes = Number(meta.expectedNodeCount) || null;
    const findings = [];
    const runOc = async (args) => {
      if (ocExecFn) return ocExecFn(args, { kubeconfig, installationId: id });
      return { ok: false, code: 1, stdout: '', stderr: 'oc execution is not configured in this build path' };
    };

    try {
      const version = await runOc(['version', '-o', 'json']);
      const whoami = await runOc(['whoami']);
      const clusterVersion = await runOc(['get', 'clusterversion', 'version', '-o', 'json']);
      const operators = await runOc(['get', 'clusteroperators', '-o', 'json']);
      const nodes = await runOc(['get', 'nodes', '-o', 'json']);

      if (!version.ok && !whoami.ok) {
        findings.push({ id: 'api', severity: 'error', message: 'Kubernetes API connectivity failed.' });
      } else {
        findings.push({ id: 'api', severity: 'ok', message: 'Kubernetes API responded.' });
      }
      if (whoami.ok) findings.push({ id: 'auth', severity: 'ok', message: `Authenticated as ${String(whoami.stdout || '').trim() || 'kubeconfig user'}.` });
      else findings.push({ id: 'auth', severity: 'error', message: 'Authentication with the generated kubeconfig failed.' });

      let installedVersion = null;
      let apiUrl = null;
      let consoleUrl = null;
      try {
        const cv = JSON.parse(clusterVersion.stdout || '{}');
        installedVersion = cv?.status?.desired?.version || cv?.spec?.desiredUpdate?.version || null;
        const conditions = cv?.status?.conditions || [];
        const available = conditions.find((c) => c.type === 'Available');
        const progressing = conditions.find((c) => c.type === 'Progressing');
        const degraded = conditions.find((c) => c.type === 'Degraded');
        if (available?.status === 'True') findings.push({ id: 'clusterversion-available', severity: 'ok', message: 'ClusterVersion Available=True.' });
        else findings.push({ id: 'clusterversion-available', severity: 'warning', message: 'ClusterVersion Available is not True.' });
        if (progressing?.status === 'True') findings.push({ id: 'clusterversion-progressing', severity: 'warning', message: 'ClusterVersion Progressing=True.' });
        if (degraded?.status === 'True') findings.push({ id: 'clusterversion-degraded', severity: 'error', message: 'ClusterVersion Degraded=True.' });
      } catch {
        findings.push({ id: 'clusterversion', severity: 'warning', message: 'ClusterVersion could not be parsed.' });
      }

      try {
        const ops = JSON.parse(operators.stdout || '{}');
        const items = ops.items || [];
        let degradedCount = 0;
        let progressingCount = 0;
        for (const item of items) {
          const conditions = item?.status?.conditions || [];
          if (conditions.find((c) => c.type === 'Degraded' && c.status === 'True')) degradedCount += 1;
          if (conditions.find((c) => c.type === 'Progressing' && c.status === 'True')) progressingCount += 1;
        }
        findings.push({
          id: 'operators',
          severity: degradedCount ? 'error' : progressingCount ? 'warning' : 'ok',
          message: degradedCount
            ? `${degradedCount} ClusterOperator(s) degraded.`
            : progressingCount
              ? `${progressingCount} ClusterOperator(s) still progressing.`
              : `ClusterOperators look available (${items.length}).`
        });
      } catch {
        findings.push({ id: 'operators', severity: 'warning', message: 'ClusterOperators could not be parsed.' });
      }

      let readyNodes = 0;
      let nodeCount = 0;
      try {
        const nodeList = JSON.parse(nodes.stdout || '{}');
        const items = nodeList.items || [];
        nodeCount = items.length;
        readyNodes = items.filter((node) => (node?.status?.conditions || []).some((c) => c.type === 'Ready' && c.status === 'True')).length;
        findings.push({
          id: 'nodes',
          severity: readyNodes === nodeCount && nodeCount > 0 ? 'ok' : 'warning',
          message: expectedNodes
            ? `${readyNodes}/${nodeCount} nodes Ready (expected ${expectedNodes}).`
            : `${readyNodes}/${nodeCount} nodes Ready.`
        });
        if (expectedNodes && nodeCount !== expectedNodes) {
          findings.push({ id: 'node-count', severity: 'warning', message: `Node count ${nodeCount} does not match expected ${expectedNodes}.` });
        }
      } catch {
        findings.push({ id: 'nodes', severity: 'warning', message: 'Node list could not be parsed.' });
      }

      if (meta.clusterName) {
        findings.push({ id: 'identity', severity: 'ok', message: `Installation cluster name ${meta.clusterName}.` });
      }

      const hasError = findings.some((f) => f.severity === 'error');
      const hasWarning = findings.some((f) => f.severity === 'warning');
      const status = hasError ? 'failed' : hasWarning ? 'degraded' : 'healthy';
      const summary = {
        clusterName: meta.clusterName,
        release: installedVersion || meta.release,
        apiEndpoint: apiUrl,
        consoleUrl,
        nodeReady: `${readyNodes}/${nodeCount}`,
        health: status,
        warnings: findings.filter((f) => f.severity === 'warning').map((f) => f.message)
      };
      meta.verification = {
        status: findings.some((f) => f.id === 'api' && f.severity === 'error') ? 'incomplete' : status,
        findings,
        summary,
        finishedAt: new Date(nowFn()).toISOString()
      };
      meta.summary = summary;
      meta.phases.verify = meta.verification.status === 'healthy' || meta.verification.status === 'degraded' ? 'complete' : 'failed';
      meta.updatedAt = meta.verification.finishedAt;
      await writeMeta(id, stripPrivateMeta(meta));
      return publicJob(meta, jobs.get(id));
    } catch (err) {
      meta.verification = {
        status: 'incomplete',
        findings: [{ id: 'verify', severity: 'error', message: 'Verification could not finish.' }],
        summary: null,
        finishedAt: new Date(nowFn()).toISOString()
      };
      meta.phases.verify = 'failed';
      await appendMonitorLog(id, `\n${sanitizeInstallLogChunk(err?.message || 'verify failed')}\n`);
      await writeMeta(id, stripPrivateMeta(meta));
      return publicJob(meta, jobs.get(id));
    }
  }

  async function openSecureArtifact(installationId, kind) {
    const id = text(installationId);
    const meta = await loadMeta(id);
    if (!meta) return publicError('installation-not-found');
    const map = {
      kubeconfig: path.join(workDirFor(id), 'auth', 'kubeconfig'),
      'kubeadmin-password': path.join(workDirFor(id), 'auth', 'kubeadmin-password')
    };
    const filePath = map[kind];
    if (!filePath) return publicError('unauthorized');
    if (!isInsideRoot(jobDir(id), filePath) || !fs.existsSync(filePath)) return publicError('unauthorized');
    const st = await fsp.stat(filePath);
    return {
      ok: true,
      filePath,
      fileName: path.basename(filePath),
      bytes: st.size,
      sensitive: true
    };
  }

  async function listInstallations() {
    await ready();
    const ids = new Set([...jobs.keys()]);
    try {
      for (const name of await fsp.readdir(isoRoot)) {
        if (name.startsWith('iso-')) ids.add(name);
      }
    } catch { /* empty */ }
    const out = [];
    for (const id of ids) {
      const status = await getStatus(id);
      if (status?.ok) out.push(status);
    }
    return { ok: true, persistent, installations: out };
  }

  function listJobs() {
    return [...jobs.values()].map((job) => publicJob(job.meta, job));
  }

  return {
    roots: { isoRoot, toolsRoots },
    ready,
    contract: () => ({ ...isoContract(), monitor: monitorContract(), persistent }),
    configurationFingerprint,
    assess,
    startGenerate,
    getStatus,
    cancel,
    openIsoStream,
    openPxeFileStream,
    openPxeArchiveStream,
    cleanup,
    startMonitor,
    stopMonitor,
    verifyCluster,
    openSecureArtifact,
    listInstallations,
    listJobs,
    persistence: () => ({ persistent, warning: persistent ? null : describeMonitorError('persistence-ephemeral') }),
    /** test helpers */
    _jobs: jobs,
    _monitors: monitors,
    _setActive: (id) => { activeId = id; }
  };
}
