/**
 * O5.2 — Install OpenShift execution body for the shared Bootstrap Console.
 * Renders installation stages + stage actions only. Does not recreate console chrome.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Spinner } from '@patternfly/react-core';
import { agentRequestBody, agentApiErrors } from './installOpenShiftOps.mjs';
import InstallOpenShiftOperations from './InstallOpenShiftOperations.jsx';
import {
  buildInstallStageRows,
  currentInstallStage,
  resolveInstallOpenShiftPrimaryAction,
  INSTALL_PRIMARY
} from './installOpenShiftConsole.mjs';

export default function InstallIsoConsole({
  getBody,
  disconnected = false,
  media = 'iso',
  fingerprint = '',
  clusterName = '',
  onSnapshot = null,
  mutedTextColor = '#6a6e73',
  borderColor = '#d2d2d2'
}) {
  const [assessment, setAssessment] = useState(null);
  const [job, setJob] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [expanded, setExpanded] = useState(true);
  const pollRef = useRef(null);
  const onSnapshotRef = useRef(onSnapshot);
  onSnapshotRef.current = onSnapshot;
  const body = useCallback(() => agentRequestBody(getBody(), disconnected), [getBody, disconnected]);

  const stopPoll = () => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  const actionsRef = useRef({});

  const publish = useCallback((nextJob, nextAssessment, nextBusy, nextError) => {
    if (!onSnapshotRef.current) return;
    const rows = buildInstallStageRows({
      job: nextJob,
      assessment: nextAssessment,
      monitor: nextJob?.monitor,
      verification: nextJob?.verification
    });
    onSnapshotRef.current({
      job: nextJob,
      assessment: nextAssessment,
      rows,
      currentStage: currentInstallStage(rows),
      primary: resolveInstallOpenShiftPrimaryAction({
        job: nextJob,
        assessment: nextAssessment,
        monitor: nextJob?.monitor,
        verification: nextJob?.verification,
        busy: nextBusy
      }),
      logText: nextJob?.monitor?.logTail || nextJob?.logTail || '',
      error: nextError || '',
      persistence: nextJob?.persistence || null,
      actions: actionsRef.current
    });
  }, []);

  const refreshAssessment = useCallback(async () => {
    try {
      const res = await fetch('/api/openshift-agent/iso/assess', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body(), media, fingerprint })
      });
      const json = await res.json();
      setAssessment(json);
      const nextError = json.ok ? '' : (json.message || agentApiErrors(JSON.stringify(json), res.status)[0]);
      setError(nextError);
      publish(job, json, busy, nextError);
    } catch {
      const nextError = 'ISO readiness could not be assessed.';
      setError(nextError);
      publish(job, assessment, busy, nextError);
    }
  }, [body, media, fingerprint, job, busy, assessment, publish]);

  useEffect(() => { refreshAssessment(); }, [refreshAssessment]);
  useEffect(() => () => stopPoll(), []);

  const pollStatus = (installationId) => {
    stopPoll();
    pollRef.current = setInterval(async () => {
      try {
        const res = await fetch(`/api/openshift-agent/iso/status/${encodeURIComponent(installationId)}`);
        const json = await res.json();
        if (json?.ok) {
          setJob(json);
          if (['complete', 'failed', 'cancelled'].includes(json.state) && !json.monitor?.active
            && json.verification?.status !== 'running') {
            setBusy((prev) => (prev === 'generate' ? '' : prev));
          }
          publish(json, assessment, busy, error);
        }
      } catch { /* keep polling */ }
    }, 1500);
  };

  useEffect(() => {
    publish(job, assessment, busy, error);
  }, [job, assessment, busy, error, publish]);

  const generate = async () => {
    setBusy('generate');
    setError('');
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
      setError('ISO generation could not be started.');
      setBusy('');
    }
  };

  const downloadIso = async () => {
    if (!job?.installationId) return;
    setBusy('download');
    try {
      const res = await fetch(`/api/openshift-agent/iso/download/${encodeURIComponent(job.installationId)}`);
      if (!res.ok) {
        setError(agentApiErrors(await res.text(), res.status)[0]);
        setBusy('');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = job.iso?.fileName || 'agent.iso';
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      setError('The ISO could not be downloaded.');
    }
    setBusy('');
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
      if (json?.ok || json?.installationId) setJob(json);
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
      setBusy('');
    } catch {
      setError('Cluster verification could not be started.');
      setBusy('');
    }
  };

  const downloadSecret = async (kind) => {
    if (!job?.installationId) return;
    const res = await fetch(`/api/openshift-agent/iso/${encodeURIComponent(job.installationId)}/artifact/${encodeURIComponent(kind)}`);
    if (!res.ok) {
      setError(agentApiErrors(await res.text(), res.status)[0]);
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = kind === 'kubeconfig' ? 'kubeconfig' : 'kubeadmin-password';
    link.click();
    URL.revokeObjectURL(url);
  };

  actionsRef.current = {
    generate,
    downloadIso,
    startMonitoring: () => startMonitoring({ resume: job?.monitor?.status === 'stopped' }),
    stopMonitoring,
    verify,
    downloadKubeconfig: () => downloadSecret('kubeconfig'),
    downloadKubeadminPassword: () => downloadSecret('kubeadmin-password'),
    runPrimary: async (phase) => {
      if (phase === INSTALL_PRIMARY.generate_iso) return generate();
      if (phase === INSTALL_PRIMARY.download_iso) return downloadIso();
      if (phase === INSTALL_PRIMARY.start_monitoring) {
        return startMonitoring({ resume: job?.monitor?.status === 'stopped' });
      }
      if (phase === INSTALL_PRIMARY.stop_monitoring) return stopMonitoring();
      if (phase === INSTALL_PRIMARY.verify_cluster) return verify();
      return null;
    }
  };

  const rows = buildInstallStageRows({
    job, assessment, monitor: job?.monitor, verification: job?.verification
  });
  const current = currentInstallStage(rows);
  const summary = job?.verification?.summary || job?.summary;

  return (
    <div data-testid="install-iso-console">
      {job?.persistence?.persistent === false && (
        <div role="status" data-testid="install-persistence-warning" style={{ marginBottom: 10, fontSize: 13, color: '#8a6d3b' }}>
          {job.persistence.warning}
        </div>
      )}

      <section className={`ado-workflow-panel${expanded ? ' is-open' : ''}`} data-testid="install-progress-panel">
        <button
          type="button"
          className="ado-workflow-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
        >
          <span className="ado-workflow-chevron" aria-hidden="true">{expanded ? '▾' : '▸'}</span>
          <span className="ado-workflow-title">Installation progress</span>
          <span className={`ado-workflow-badge is-${rows.some((r) => r.state === 'failed') ? 'failed' : rows.some((r) => r.state === 'active') ? 'running' : 'ready'}`}>
            {rows.find((r) => r.id === current)?.statusLabel || 'Ready'}
          </span>
        </button>
        {expanded && (
          <ol className="ado-workflow-list" data-testid="install-iso-phases">
            {rows.map((row) => (
              <li
                key={row.id}
                className={`is-${row.state === 'done' ? 'done' : row.state === 'failed' ? 'failed' : row.state === 'active' ? 'running' : ''}`}
                data-testid={`install-iso-phase-${row.id}`}
                data-state={row.state}
                style={row.state === 'done' && row.id !== current ? { opacity: 0.85 } : undefined}
              >
                <span className="ado-workflow-mark" aria-hidden="true">
                  {row.state === 'done' ? '✓' : row.state === 'failed' ? '!' : ''}
                </span>
                <span className="ado-workflow-name">{row.label}</span>
                <span className="ado-workflow-status-label" style={{ fontSize: 12, opacity: 0.85, minWidth: 72 }}>
                  {row.statusLabel}
                </span>
                <span className="ado-workflow-track" role="progressbar" aria-valuenow={row.percent} aria-valuemin={0} aria-valuemax={100}>
                  <span className="ado-workflow-fill" style={{ width: `${row.percent}%` }} />
                </span>
                <span className="ado-workflow-pct">{row.percent}%</span>
              </li>
            ))}
          </ol>
        )}
      </section>

      <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <Button
          variant="primary"
          data-testid="install-iso-generate"
          isDisabled={busy === 'generate' || !assessment?.ok || Boolean(job?.state === 'generating')}
          onClick={generate}
        >
          {busy === 'generate' ? <Spinner size="md" /> : null} Generate ISO
        </Button>
        {job?.iso?.ready && (
          <Button variant="secondary" data-testid="install-iso-download" onClick={downloadIso} isDisabled={Boolean(busy)}>
            Download ISO
          </Button>
        )}
        {job?.iso?.ready && !job?.monitor?.active && (
          <Button
            variant="secondary"
            data-testid="install-iso-monitor-start"
            onClick={() => startMonitoring({ resume: job?.monitor?.status === 'stopped' })}
            isDisabled={Boolean(busy)}
          >
            {job?.monitor?.status === 'stopped' ? 'Resume monitoring' : 'Start monitoring'}
          </Button>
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
        {job?.monitor?.status === 'complete' && (
          <>
            <Button variant="link" isInline data-testid="install-iso-kubeconfig" onClick={() => downloadSecret('kubeconfig')}>
              Download kubeconfig
            </Button>
            <Button variant="link" isInline data-testid="install-iso-kubeadmin" onClick={() => downloadSecret('kubeadmin-password')}>
              Download kubeadmin password
            </Button>
          </>
        )}
      </div>
      <div style={{ marginTop: 6, fontSize: 12, color: mutedTextColor }}>
        Stop monitoring detaches Preflight from wait-for only. It does not stop the cluster installation on the machines.
      </div>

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
          />
        </div>
      </details>
    </div>
  );
}
