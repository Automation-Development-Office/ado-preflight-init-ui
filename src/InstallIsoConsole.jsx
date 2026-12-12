/**
 * O5.2 / O5.2.2 — Install OpenShift execution body for the shared Bootstrap Console.
 * Renders installation stages + completion guidance. Primary actions live in the
 * shared console toolbar; this body must not duplicate Generate / Download / Start monitoring.
 *
 * High-frequency monitor logs stay in installMonitorLogStore + InstallMonitorTerminal —
 * App.jsx receives lifecycle snapshots only (no continuous logText / setPreview).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Spinner } from '@patternfly/react-core';
import { agentRequestBody, agentApiErrors, startBrowserFileDownload } from './installOpenShiftOps.mjs';
import InstallOpenShiftOperations from './InstallOpenShiftOperations.jsx';
import { ClusterAccessPanel } from './ClusterAccessPanel.jsx';
import { useConfirmDialog } from './useConfirmDialog.jsx';
import {
  buildInstallStageRows,
  buildIsoCompletionGuide,
  currentInstallStage,
  resolveInstallOpenShiftPrimaryAction,
  INSTALL_PRIMARY
} from './installOpenShiftConsole.mjs';
import {
  shouldContinueInstallPoll,
  stripJobLogsForSnapshot,
  nextPollDelayMs
} from './installMonitorClient.mjs';
import { CLIENT_MONITOR_LOG } from './installMonitorCatalog.mjs';
import {
  applyInstallMonitorLogDelta,
  publishInstallMonitorLifecycle,
  resetInstallMonitorLog
} from './installMonitorLogStore.mjs';
import { CP_READINESS_UNBOUND } from './credentialProtectionCopy.mjs';

export default function InstallIsoConsole({
  getBody,
  disconnected = false,
  media = 'iso',
  fingerprint = '',
  clusterName = '',
  onSnapshot = null,
  mutedTextColor = '#6a6e73',
  borderColor = '#d2d2d2',
  toolsEpoch = 0
}) {
  const [assessment, setAssessment] = useState(null);
  const [cpBound, setCpBound] = useState(null); // null=loading, true/false
  const cpBoundRef = useRef(null);
  const [job, setJob] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [downloadInitiated, setDownloadInitiated] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const pollTimerRef = useRef(null);
  const pollAbortRef = useRef(null);
  const pollGenRef = useRef(0);
  const inFlightStatusRef = useRef(false);
  const logCursorRef = useRef('0:0:0');
  const activeInstallIdRef = useRef('');
  const failureStreakRef = useRef(0);
  const assessAbortRef = useRef(null);
  const jobRef = useRef(null);
  const assessmentRef = useRef(null);
  const busyRef = useRef('');
  const downloadInitiatedRef = useRef(false);
  const errorRef = useRef('');
  const onSnapshotRef = useRef(onSnapshot);
  onSnapshotRef.current = onSnapshot;
  jobRef.current = job;
  assessmentRef.current = assessment;
  busyRef.current = busy;
  downloadInitiatedRef.current = downloadInitiated;
  errorRef.current = error;
  cpBoundRef.current = cpBound;
  const { confirm: askConfirm, dialog: confirmDialog } = useConfirmDialog();
  const body = useCallback(() => agentRequestBody(getBody(), disconnected), [getBody, disconnected]);

  const stopPoll = useCallback(() => {
    pollGenRef.current += 1;
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (pollAbortRef.current) {
      try { pollAbortRef.current.abort(); } catch { /* ignore */ }
      pollAbortRef.current = null;
    }
    inFlightStatusRef.current = false;
  }, []);

  const actionsRef = useRef({});

  const publish = useCallback((nextJob, nextAssessment, nextBusy, nextError, nextDownloadInitiated) => {
    if (!onSnapshotRef.current) return;
    const safeJob = stripJobLogsForSnapshot(nextJob);
    const rows = buildInstallStageRows({
      job: safeJob,
      assessment: nextAssessment,
      monitor: safeJob?.monitor,
      verification: safeJob?.verification,
      media
    });
    const primary = resolveInstallOpenShiftPrimaryAction({
      job: safeJob,
      assessment: nextAssessment,
      monitor: safeJob?.monitor,
      verification: safeJob?.verification,
      busy: nextBusy,
      downloadInitiated: nextDownloadInitiated,
      media,
      credentialProtectionBound: cpBoundRef.current
    });
    // Lifecycle only — never push installer DEBUG text into App preview state.
    onSnapshotRef.current({
      job: safeJob,
      assessment: nextAssessment,
      rows,
      currentStage: currentInstallStage(rows),
      primary,
      logText: undefined,
      error: nextError || '',
      persistence: safeJob?.persistence || null,
      downloadInitiated: nextDownloadInitiated,
      actions: actionsRef.current,
      media
    });
  }, [media]);

  const syncMonitorStore = useCallback((nextJob) => {
    if (!nextJob?.installationId) return;
    publishInstallMonitorLifecycle({
      installationId: nextJob.installationId,
      startedAt: nextJob.monitor?.startedAt || nextJob.createdAt || null,
      monitorActive: Boolean(nextJob.monitor?.active) || nextJob.state === 'generating',
      monitorStatus: nextJob.monitor?.status || nextJob.state || 'idle',
      stage: nextJob.monitor?.stage || null,
      command: nextJob.monitor?.command || null
    });
  }, []);

  const fetchLogDelta = useCallback(async (installationId, signal) => {
    const cursor = logCursorRef.current || '0:0:0';
    const res = await fetch(
      `/api/openshift-agent/iso/${encodeURIComponent(installationId)}/logs?cursor=${encodeURIComponent(cursor)}`,
      { signal }
    );
    const json = await res.json();
    if (!json?.ok) return;
    if (activeInstallIdRef.current && activeInstallIdRef.current !== installationId) return;
    logCursorRef.current = json.cursor || cursor;
    applyInstallMonitorLogDelta(json);
  }, []);

  const schedulePoll = useCallback((installationId) => {
    const id = String(installationId || '');
    if (!id) return;
    stopPoll();
    activeInstallIdRef.current = id;
    const gen = pollGenRef.current;

    const run = async () => {
      if (gen !== pollGenRef.current) return;
      if (inFlightStatusRef.current) return;
      inFlightStatusRef.current = true;
      const ac = new AbortController();
      pollAbortRef.current = ac;
      let nextJob = jobRef.current;
      try {
        const res = await fetch(`/api/openshift-agent/iso/status/${encodeURIComponent(id)}`, { signal: ac.signal });
        const json = await res.json();
        if (gen !== pollGenRef.current) return;
        if (activeInstallIdRef.current !== id) return;
        if (json?.ok) {
          failureStreakRef.current = 0;
          nextJob = json;
          setJob(json);
          syncMonitorStore(json);
          try {
            await fetchLogDelta(id, ac.signal);
          } catch {
            /* log delta is best-effort; status already applied */
          }
          if (['complete', 'failed', 'cancelled'].includes(json.state) && !json.monitor?.active
            && json.verification?.status !== 'running') {
            setBusy((prev) => (prev === 'generate' ? '' : prev));
          }
        } else {
          failureStreakRef.current += 1;
        }
      } catch (err) {
        if (err?.name === 'AbortError') return;
        failureStreakRef.current += 1;
      } finally {
        inFlightStatusRef.current = false;
        pollAbortRef.current = null;
      }

      if (gen !== pollGenRef.current) return;
      if (!shouldContinueInstallPoll(nextJob)) {
        stopPoll();
        return;
      }
      const delay = nextPollDelayMs(failureStreakRef.current);
      pollTimerRef.current = setTimeout(run, delay);
    };

    pollTimerRef.current = setTimeout(run, 0);
  }, [fetchLogDelta, stopPoll, syncMonitorStore]);

  const refreshAssessment = useCallback(async () => {
    if (assessAbortRef.current) {
      try { assessAbortRef.current.abort(); } catch { /* ignore */ }
    }
    const ac = new AbortController();
    assessAbortRef.current = ac;
    try {
      const res = await fetch('/api/openshift-agent/iso/assess', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body(), media, fingerprint }),
        signal: ac.signal
      });
      const json = await res.json();
      if (ac.signal.aborted) return;
      setAssessment(json);
      const nextError = json.ok ? '' : (json.message || agentApiErrors(JSON.stringify(json), res.status)[0]);
      setError(nextError);
      publish(jobRef.current, json, busyRef.current, nextError, downloadInitiatedRef.current);
    } catch (err) {
      if (err?.name === 'AbortError') return;
      const nextError = media === 'pxe'
        ? 'PXE readiness could not be assessed.'
        : 'ISO readiness could not be assessed.';
      setError(nextError);
      publish(jobRef.current, assessmentRef.current, busyRef.current, nextError, downloadInitiatedRef.current);
    }
  }, [body, media, fingerprint, publish]);

  // Assess only when configuration / media / tools change — never on monitor job ticks.
  useEffect(() => {
    const timer = setTimeout(() => {
      refreshAssessment();
    }, CLIENT_MONITOR_LOG.assessDebounceMs);
    return () => {
      clearTimeout(timer);
      if (assessAbortRef.current) {
        try { assessAbortRef.current.abort(); } catch { /* ignore */ }
      }
    };
  }, [refreshAssessment, toolsEpoch, disconnected]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/credential-protection/status', {
          credentials: 'same-origin',
          headers: { Accept: 'application/json' }
        });
        const json = await res.json().catch(() => ({}));
        if (!cancelled) setCpBound(Boolean(json.bound));
      } catch {
        if (!cancelled) setCpBound(false);
      }
    })();
    return () => { cancelled = true; };
  }, [toolsEpoch]);

  useEffect(() => () => {
    stopPoll();
    if (assessAbortRef.current) {
      try { assessAbortRef.current.abort(); } catch { /* ignore */ }
    }
  }, [stopPoll]);

  // Switching media must not delete prior workspaces; clear only the in-console job view when media differs.
  useEffect(() => {
    setDownloadInitiated(false);
    setError('');
    setJob((current) => {
      if (!current) return current;
      if (!current.media || current.media === media) return current;
      return null;
    });
    logCursorRef.current = '0:0:0';
    resetInstallMonitorLog('');
  }, [media]);

  const pollStatus = (installationId) => {
    logCursorRef.current = '0:0:0';
    resetInstallMonitorLog(installationId);
    schedulePoll(installationId);
  };

  useEffect(() => {
    publish(job, assessment, busy, error, downloadInitiated);
  }, [job, assessment, busy, error, downloadInitiated, cpBound, publish]);

  const generate = async () => {
    setBusy('generate');
    setError('');
    setDownloadInitiated(false);
    try {
      const res = await fetch('/api/openshift-agent/iso/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body(), media, fingerprint })
      });
      const json = await res.json();
      if (!json?.ok && !json?.installationId) {
        const nextError = json?.message || agentApiErrors(JSON.stringify(json), res.status)[0];
        setError(nextError);
        setBusy('');
        return;
      }
      setJob(json);
      if (json.installationId) pollStatus(json.installationId);
      if (['complete', 'failed', 'cancelled'].includes(json.state)) setBusy('');
    } catch {
      setError(media === 'pxe' ? 'PXE generation could not be started.' : 'ISO generation could not be started.');
      setBusy('');
    }
  };

  const regenerate = async () => {
    const ok = await askConfirm({
      title: media === 'pxe' ? 'Regenerate PXE boot files?' : 'Regenerate bootable ISO?',
      message: media === 'pxe'
        ? 'This starts a new PXE generation in a new installation workspace. Existing ISO or PXE workspaces are not deleted. Download current files first if you still need them.'
        : 'This starts a new ISO generation in a new installation workspace. Existing ISO or PXE workspaces are not deleted. Download the existing ISO first if you still need it.',
      confirmLabel: media === 'pxe' ? 'Regenerate PXE' : 'Regenerate ISO',
      danger: true
    });
    if (ok) await generate();
  };

  const downloadIso = async () => {
    if (!job?.installationId) return;
    setBusy('download');
    setDownloadInitiated(true);
    setError('');
    try {
      // Stream through the browser download manager — never fetch()+blob() a multi‑GiB ISO
      // into JS heap (that freezes the tab until refresh).
      const started = startBrowserFileDownload(
        `/api/openshift-agent/iso/download/${encodeURIComponent(job.installationId)}`,
        job.iso?.fileName || 'agent.iso'
      );
      if (!started) {
        setError('The ISO could not be downloaded.');
        setDownloadInitiated(false);
      }
    } catch {
      setError('The ISO could not be downloaded.');
      setDownloadInitiated(false);
    }
    setBusy('');
  };

  const downloadPxeArchive = async () => {
    if (!job?.installationId) return;
    setBusy('download');
    setDownloadInitiated(true);
    setError('');
    try {
      const started = startBrowserFileDownload(
        `/api/openshift-agent/iso/${encodeURIComponent(job.installationId)}/pxe/archive`,
        job.pxe?.archive?.fileName || 'pxe-boot-files.zip'
      );
      if (!started) {
        setError('The PXE archive could not be downloaded.');
        setDownloadInitiated(false);
      }
    } catch {
      setError('The PXE archive could not be downloaded.');
      setDownloadInitiated(false);
    }
    setBusy('');
  };

  const downloadPxeFile = async (fileName) => {
    if (!job?.installationId || !fileName) return;
    setBusy('download');
    setDownloadInitiated(true);
    setError('');
    try {
      const started = startBrowserFileDownload(
        `/api/openshift-agent/iso/${encodeURIComponent(job.installationId)}/pxe/${encodeURIComponent(fileName)}`,
        fileName
      );
      if (!started) {
        setError(`The PXE file ${fileName} could not be downloaded.`);
        setDownloadInitiated(false);
      }
    } catch {
      setError(`The PXE file ${fileName} could not be downloaded.`);
      setDownloadInitiated(false);
    }
    setBusy('');
  };

  const copyBootConfig = async () => {
    const text = job?.pxe?.bootConfig || '';
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch { /* ignore */ }
  };

  const startMonitoring = async ({ resume = false } = {}) => {
    if (!job?.installationId) return;
    setBusy('monitor');
    setError('');
    try {
      const res = await fetch(`/api/openshift-agent/iso/${encodeURIComponent(job.installationId)}/monitor/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resume })
      });
      const json = await res.json();
      if (!json?.ok && !json?.installationId) {
        setError(json?.message || agentApiErrors(JSON.stringify(json), res.status)[0]);
        setBusy('');
        return;
      }
      setJob(json);
      pollStatus(json.installationId);
      setBusy('');
    } catch {
      setError('Monitoring could not be started.');
      setBusy('');
    }
  };

  const stopMonitoring = async () => {
    if (!job?.installationId) return;
    setBusy('cancel');
    try {
      const res = await fetch(`/api/openshift-agent/iso/${encodeURIComponent(job.installationId)}/monitor/stop`, { method: 'POST' });
      const json = await res.json();
      if (json?.ok || json?.installationId) {
        setJob(json);
        syncMonitorStore(json);
        if (shouldContinueInstallPoll(json)) schedulePoll(json.installationId);
        else stopPoll();
      }
    } catch { /* ignore */ }
    setBusy('');
  };

  const verify = async () => {
    if (!job?.installationId) return;
    setBusy('verify');
    setError('');
    try {
      const res = await fetch(`/api/openshift-agent/iso/${encodeURIComponent(job.installationId)}/verify`, { method: 'POST' });
      const json = await res.json();
      if (!json?.ok && !json?.installationId) {
        setError(json?.message || agentApiErrors(JSON.stringify(json), res.status)[0]);
        setBusy('');
        return;
      }
      setJob(json);
      syncMonitorStore(json);
      if (shouldContinueInstallPoll(json)) schedulePoll(json.installationId);
      setBusy('');
    } catch {
      setError('Cluster verification could not be started.');
      setBusy('');
    }
  };

  actionsRef.current = {
    generate,
    regenerate,
    downloadIso,
    downloadPxeArchive,
    downloadPxeFile,
    copyBootConfig,
    startMonitoring: () => startMonitoring({ resume: job?.monitor?.status === 'stopped' }),
    stopMonitoring,
    verify,
    runPrimary: async (phase) => {
      if (phase === INSTALL_PRIMARY.generate_iso) return generate();
      if (phase === INSTALL_PRIMARY.download_iso) {
        return media === 'pxe' ? downloadPxeArchive() : downloadIso();
      }
      if (phase === INSTALL_PRIMARY.start_monitoring) {
        return startMonitoring({ resume: job?.monitor?.status === 'stopped' });
      }
      if (phase === INSTALL_PRIMARY.stop_monitoring) return stopMonitoring();
      if (phase === INSTALL_PRIMARY.verify_cluster) return verify();
      return null;
    }
  };

  const rows = buildInstallStageRows({
    job, assessment, monitor: job?.monitor, verification: job?.verification, media
  });
  const current = currentInstallStage(rows);
  const summary = job?.verification?.summary || job?.summary;
  const mediaReady = job?.state === 'complete'
    && job?.media === media
    && (media === 'pxe' ? Boolean(job?.pxe?.ready) : Boolean(job?.iso?.ready));
  const cfg = (() => {
    try { return getBody?.() || {}; } catch { return {}; }
  })();
  const guide = mediaReady
    ? buildIsoCompletionGuide({
      nodes: cfg.nodes,
      iso: job.iso,
      pxe: job.pxe,
      media,
      architecture: job.architecture || job.iso?.architecture || assessment?.architecture
    })
    : null;
  const showPersistence = job?.persistence?.persistent === false;
  const badgeState = rows.some((r) => r.state === 'failed')
    ? 'failed'
    : rows.some((r) => r.state === 'active')
      ? 'running'
      : mediaReady
        ? 'complete'
        : 'ready';
  const generateLabel = media === 'pxe' ? 'Generate PXE' : 'Generate ISO';

  return (
    <div data-testid="install-iso-console">
      {confirmDialog}

      {mediaReady && guide && (
        <section
          data-testid="install-iso-complete"
          style={{
            marginBottom: 12,
            padding: '14px 16px',
            border: `1px solid ${borderColor}`,
            borderRadius: 8,
            background: '#fff'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15 }}>
            <span aria-hidden="true" style={{ color: '#3e8635', fontSize: 18 }}>✓</span>
            <span>{guide.title}</span>
          </div>
          <div style={{ display: 'flex', gap: 10, marginTop: 10, alignItems: 'flex-start' }}>
            <span aria-hidden="true" style={{ fontSize: 22, lineHeight: 1 }}>{media === 'pxe' ? '📦' : '💿'}</span>
            <div>
              <div data-testid="install-iso-filename" style={{ fontWeight: 700 }}>{guide.fileName}</div>
              {guide.metaLine ? (
                <div data-testid="install-iso-meta" style={{ fontSize: 13, color: mutedTextColor }}>{guide.metaLine}</div>
              ) : null}
            </div>
          </div>
          {media === 'pxe' && Array.isArray(guide.files) && guide.files.length > 0 && (
            <div data-testid="install-pxe-file-list" style={{ marginTop: 10, fontSize: 13 }}>
              <div style={{ fontWeight: 700, marginBottom: 4 }}>PXE files</div>
              <ul style={{ margin: '0 0 0 18px', padding: 0 }}>
                {guide.files.map((file) => (
                  <li key={file.fileName} style={{ marginBottom: 4 }}>
                    <Button
                      variant="link"
                      isInline
                      data-testid={`install-pxe-download-${file.kind}`}
                      onClick={() => downloadPxeFile(file.fileName)}
                      isDisabled={Boolean(busy)}
                    >
                      {file.fileName}
                    </Button>
                    <span style={{ color: mutedTextColor }}>{` · ${file.kind}`}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {media === 'pxe' && guide.bootConfig ? (
            <div data-testid="install-pxe-boot-config" style={{ marginTop: 10 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 4 }}>
                <strong style={{ fontSize: 13 }}>Boot configuration</strong>
                <Button variant="link" isInline data-testid="install-pxe-copy-boot-config" onClick={copyBootConfig}>
                  Copy
                </Button>
              </div>
              <pre style={{
                margin: 0,
                padding: 8,
                fontSize: 12,
                background: '#f5f5f5',
                borderRadius: 4,
                overflow: 'auto',
                maxHeight: 160
              }}
              >
                {guide.bootConfig}
              </pre>
            </div>
          ) : null}
          {media === 'pxe' && guide.publishMarkdown ? (
            <details data-testid="install-pxe-publish" style={{ marginTop: 10, fontSize: 13 }}>
              <summary style={{ cursor: 'pointer' }}>Publishing instructions</summary>
              <pre style={{
                marginTop: 6,
                padding: 8,
                fontSize: 12,
                background: '#f5f5f5',
                borderRadius: 4,
                whiteSpace: 'pre-wrap'
              }}
              >
                {guide.publishMarkdown}
              </pre>
            </details>
          ) : null}
          <div style={{ marginTop: 12 }}>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>Next steps</div>
            <ol data-testid="install-iso-next-steps" style={{ margin: '0 0 0 18px', padding: 0, fontSize: 13 }}>
              {guide.steps.map((step) => (
                <li key={step} style={{ marginBottom: 4 }}>{step}</li>
              ))}
            </ol>
          </div>
          <div role="status" data-testid="install-iso-disk-warning" style={{ marginTop: 8, fontSize: 13, color: '#8a6d3b' }}>
            ⚠ {guide.diskWarning}
          </div>
          <div style={{ marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {media === 'pxe' ? (
              <Button
                variant={downloadInitiated ? 'secondary' : 'primary'}
                data-testid="install-pxe-download-archive"
                onClick={downloadPxeArchive}
                isDisabled={Boolean(busy)}
              >
                {busy === 'download' ? <Spinner size="md" /> : null} Download PXE archive
              </Button>
            ) : (
              <Button
                variant={downloadInitiated ? 'secondary' : 'primary'}
                data-testid="install-iso-download"
                onClick={downloadIso}
                isDisabled={Boolean(busy)}
              >
                {busy === 'download' ? <Spinner size="md" /> : null} Download ISO
              </Button>
            )}
            <Button
              variant={downloadInitiated ? 'primary' : 'secondary'}
              data-testid="install-iso-monitor-start"
              onClick={() => startMonitoring({ resume: job?.monitor?.status === 'stopped' })}
              isDisabled={Boolean(busy) || Boolean(job?.monitor?.active)}
            >
              {job?.monitor?.status === 'stopped' ? 'Resume monitoring' : 'Start monitoring'}
            </Button>
          </div>
          {showPersistence ? (
            <div role="status" data-testid="install-persistence-warning" style={{ marginTop: 10, fontSize: 12, color: mutedTextColor }}>
              {guide.persistenceNote}
            </div>
          ) : (
            <div style={{ marginTop: 10, fontSize: 12, color: mutedTextColor }}>
              Keep Preflight running while you boot machines and monitor the installation.
            </div>
          )}
        </section>
      )}

      {!mediaReady && showPersistence && (
        <div role="status" data-testid="install-persistence-warning" style={{ marginBottom: 10, fontSize: 13, color: '#8a6d3b' }}>
          {job.persistence.warning}
        </div>
      )}

      <section
        className={`ado-workflow-panel ado-install-progress${expanded ? ' is-open' : ''}`}
        data-testid="install-progress-panel"
        data-install-progress="true"
      >
        <button
          type="button"
          className="ado-workflow-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
        >
          <span className="ado-workflow-chevron" aria-hidden="true">{expanded ? '▾' : '▸'}</span>
          <span className="ado-workflow-title">Installation progress</span>
          <span className={`ado-workflow-badge is-${badgeState}`}>
            {rows.find((r) => r.id === current)?.statusLabel || 'Ready'}
          </span>
        </button>
        {expanded && (
          <ol className="ado-workflow-list ado-install-progress-list" data-testid="install-iso-phases">
            {rows.map((row) => (
              <li
                key={row.id}
                className={`is-${row.state === 'done' ? 'done' : row.state === 'failed' ? 'failed' : row.state === 'active' ? 'running' : row.state === 'waiting' ? 'waiting' : ''}`}
                data-testid={`install-iso-phase-${row.id}`}
                data-state={row.state}
                style={row.state === 'done' && row.id !== current ? { opacity: 0.85 } : undefined}
              >
                <span className="ado-workflow-mark" aria-hidden="true">
                  {row.state === 'done' ? '✓' : row.state === 'failed' ? '!' : ''}
                </span>
                <span className="ado-workflow-name">{row.label}</span>
                <span className="ado-workflow-status-label" data-testid={`install-iso-phase-${row.id}-status`}>
                  {row.statusLabel}
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>

      {/*
        Pre-ISO: keep Generate here for discoverability (toolbar primary mirrors it).
        After ISO ready: Download / Start monitoring live on the completion card + shared toolbar only.
        Regenerate ISO is under Actions (with confirmation). No second Start monitoring row.
      */}
      <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {!mediaReady && (
          <Button
            variant="primary"
            data-testid="install-iso-generate"
            isDisabled={
              busy === 'generate'
              || !assessment?.ok
              || cpBound === false
              || Boolean(job?.state === 'generating')
            }
            onClick={generate}
            title={cpBound === false ? CP_READINESS_UNBOUND : undefined}
          >
            {busy === 'generate' ? <Spinner size="md" /> : null} {generateLabel}
          </Button>
        )}
        {!mediaReady && cpBound === false && (
          <div data-testid="install-iso-cp-required" style={{ width: '100%', fontSize: 12, color: '#c9190b' }}>
            {CP_READINESS_UNBOUND}
          </div>
        )}
        {job?.monitor?.active && (
          <Button variant="secondary" data-testid="install-iso-monitor-stop" onClick={stopMonitoring}>
            Stop monitoring
          </Button>
        )}
        {job?.monitor?.status === 'complete' && (
          <Button variant="secondary" data-testid="install-iso-verify" onClick={verify} isDisabled={Boolean(busy)}>
            Verify cluster
          </Button>
        )}
      </div>
      {(job?.monitor?.active || job?.monitor?.status === 'stopped' || job?.monitor?.status === 'complete') && (
        <div style={{ marginTop: 6, fontSize: 12, color: mutedTextColor }}>
          Stop monitoring detaches Preflight from wait-for only. It does not stop the cluster installation on the machines.
        </div>
      )}

      {summary && (
        <div data-testid="install-completion-summary" style={{ marginTop: 12, fontSize: 13 }}>
          <strong>Completion summary</strong>
          <div>
            Cluster: {summary.clusterName || '—'}
            {' · '}
            Release: {summary.release || '—'}
            {' · '}
            Nodes: {summary.nodeReady || '—'}
            {' · '}
            Health: {summary.health || '—'}
          </div>
          {summary.warnings?.length ? <div>Warnings: {summary.warnings.join('; ')}</div> : null}
        </div>
      )}

      {job?.installationId && (job?.clusterAccess || job?.monitor?.status === 'complete' || job?.state === 'complete') ? (
        <ClusterAccessPanel
          job={job}
          mutedTextColor={mutedTextColor}
          borderColor={borderColor}
          onStatusRefresh={async () => {
            const id = job.installationId;
            if (!id) return;
            try {
              const res = await fetch(`/api/openshift-agent/iso/status/${encodeURIComponent(id)}`);
              const json = await res.json();
              if (json?.ok) setJob(json);
            } catch {
              /* best-effort refresh after credential download/removal */
            }
          }}
        />
      ) : null}

      {(error || (assessment && assessment.ok === false && Array.isArray(assessment.errors) && assessment.errors.length > 0)) && (
        <div role="alert" data-testid="install-iso-error" style={{ marginTop: 8, color: '#c9190b', fontSize: 13 }}>
          <div>{error || 'The configuration is not valid.'}</div>
          {Array.isArray(assessment?.errors) && assessment.errors.length > 0 && (
            <ul data-testid="install-iso-error-findings" style={{ margin: '6px 0 0 18px', padding: 0 }}>
              {assessment.errors.slice(0, 8).map((item) => (
                <li key={String(item)}>{String(item)}</li>
              ))}
            </ul>
          )}
          {assessment?.code === 'configuration-invalid' && (
            <div style={{ marginTop: 6 }}>
              <Button
                variant="link"
                isInline
                data-testid="install-iso-error-review"
                onClick={() => {
                  try { window.dispatchEvent(new CustomEvent('ado-goto-install-review')); } catch (_) { /* ignore */ }
                }}
              >
                Open Review findings
              </Button>
            </div>
          )}
        </div>
      )}

      <details style={{ marginTop: 12 }} data-testid="install-openshift-step6-advanced">
        <summary style={{ cursor: 'pointer', fontSize: 13 }}>Advanced installation details</summary>
        <div style={{ marginTop: 8, fontSize: 13, color: mutedTextColor }}>
          Method A validate, preview and handoff. Full generic installer execution (`/api/openshift-agent/run`) stays disabled.
          Stop monitoring (above) detaches Preflight wait-for only; it does not stop the cluster installation.
        </div>
        <div style={{ marginTop: 10 }}>
          <InstallOpenShiftOperations
            idPrefix="install-ops"
            getBody={getBody}
            disconnected={disconnected}
            clusterName={clusterName}
            autoValidate={false}
            mutedTextColor={mutedTextColor}
            borderColor={borderColor}
            toolsEpoch={toolsEpoch}
          />
        </div>
      </details>
    </div>
  );
}
