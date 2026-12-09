/**
 * AAP Controller-style Run History — jobs table + detail workspace.
 * Data comes from GET /api/history/* (server filesystem), not browser memory.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Label, Title } from '@patternfly/react-core';

const STATUS_COLOR = {
  idle: 'grey',
  running: 'blue',
  complete: 'green',
  failed: 'red',
  interrupted: 'orange'
};

function formatWhen(ts) {
  if (ts == null) return '';
  const d = new Date(Number(ts));
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

function statusLabel(status) {
  const s = String(status || 'idle');
  if (s === 'interrupted') return 'Interrupted';
  if (s === 'complete') return 'Complete';
  if (s === 'failed') return 'Failed';
  if (s === 'running') return 'Running';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export default function RunHistoryWorkspace({
  isDark = false,
  mutedTextColor = '#6a6e73',
  borderColor = '#d2d2d2',
  initialRunId = null,
  onOpenStep6,
  onExplainFailure,
  onOpenDoc,
  consoleFontSize = 13
}) {
  const [runs, setRuns] = useState([]);
  const [retained, setRetained] = useState(0);
  const [retentionLimit, setRetentionLimit] = useState(10);
  const [retentionChoices, setRetentionChoices] = useState([5, 10, 25, 50]);
  const [storage, setStorage] = useState(null);
  const [historyNotice, setHistoryNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [envFilter, setEnvFilter] = useState('all');
  const [sort, setSort] = useState('latest');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState(initialRunId || null);
  const [detail, setDetail] = useState(null);
  const [detailTab, setDetailTab] = useState('details');
  const [detailLogs, setDetailLogs] = useState('');
  const [detailEvents, setDetailEvents] = useState('');
  const [logSearch, setLogSearch] = useState('');
  const [busySettings, setBusySettings] = useState(false);

  const muted = { color: mutedTextColor, fontSize: 13 };
  const card = {
    border: `1px solid ${borderColor}`,
    borderRadius: 8,
    padding: 14,
    marginBottom: 12,
    background: isDark ? '#212427' : '#fff'
  };
  const pre = {
    margin: 0,
    padding: 12,
    maxHeight: 420,
    overflow: 'auto',
    whiteSpace: 'pre-wrap',
    fontSize: consoleFontSize,
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    background: isDark ? '#151515' : '#f5f5f5',
    color: isDark ? '#f0f0f0' : '#151515',
    borderRadius: 6,
    border: `1px solid ${isDark ? '#3c3c3c' : '#d2d2d2'}`
  };

  const loadList = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (statusFilter && statusFilter !== 'all') params.set('status', statusFilter);
      if (envFilter && envFilter !== 'all') params.set('environment', envFilter);
      if (query.trim()) params.set('q', query.trim());
      params.set('sort', sort === 'oldest' ? 'oldest' : 'latest');
      const [listResp, settingsResp] = await Promise.all([
        fetch(`/api/history/runs?${params}`),
        fetch('/api/history/settings')
      ]);
      const listBody = await listResp.json().catch(() => ({}));
      const settingsBody = await settingsResp.json().catch(() => ({}));
      if (!listResp.ok) throw new Error(listBody.error || listResp.statusText);
      setRuns(Array.isArray(listBody.runs) ? listBody.runs : []);
      setRetained(Number(listBody.retained) || 0);
      if (settingsBody.retentionLimit) setRetentionLimit(settingsBody.retentionLimit);
      if (Array.isArray(settingsBody.retentionChoices)) setRetentionChoices(settingsBody.retentionChoices);
      setStorage(settingsBody.storage && typeof settingsBody.storage === 'object' ? settingsBody.storage : null);
      setHistoryNotice(typeof listBody.notice === 'string' ? listBody.notice : '');
    } catch (err) {
      setError(err.message || String(err));
      setRuns([]);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, envFilter, query, sort]);

  const loadDetail = useCallback(async (runId) => {
    if (!runId) {
      setDetail(null);
      setDetailLogs('');
      setDetailEvents('');
      return;
    }
    try {
      const [metaResp, logsResp, eventsResp] = await Promise.all([
        fetch(`/api/history/runs/${encodeURIComponent(runId)}`),
        fetch(`/api/history/runs/${encodeURIComponent(runId)}/logs`),
        fetch(`/api/history/runs/${encodeURIComponent(runId)}/events`)
      ]);
      const meta = await metaResp.json().catch(() => null);
      if (!metaResp.ok) throw new Error(meta?.error || 'Run not found');
      setDetail(meta);
      setDetailLogs(await logsResp.text().catch(() => ''));
      setDetailEvents(await eventsResp.text().catch(() => ''));
    } catch (err) {
      setDetail({ error: err.message });
      setDetailLogs('');
      setDetailEvents('');
    }
  }, []);

  useEffect(() => { loadList(); }, [loadList]);

  useEffect(() => {
    if (initialRunId) setSelectedId(initialRunId);
  }, [initialRunId]);

  useEffect(() => {
    loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  const environments = useMemo(() => {
    const set = new Set();
    runs.forEach((r) => {
      if (r.environment) set.add(String(r.environment));
    });
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [runs]);

  const filteredLog = useMemo(() => {
    const text = detailTab === 'events' ? detailEvents : detailLogs;
    const needle = logSearch.trim().toLowerCase();
    if (!needle) return text || '';
    return String(text || '')
      .split('\n')
      .filter((line) => line.toLowerCase().includes(needle))
      .join('\n');
  }, [detailTab, detailLogs, detailEvents, logSearch]);

  const saveRetention = async (next) => {
    setBusySettings(true);
    try {
      const resp = await fetch('/api/history/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ retentionLimit: Number(next) })
      });
      const body = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(body.error || resp.statusText);
      setRetentionLimit(body.retentionLimit || Number(next));
      await loadList();
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setBusySettings(false);
    }
  };

  const downloadDetailLogs = () => {
    const blob = new Blob([detailLogs || ''], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${selectedId || 'run'}-bootstrap.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div data-testid="run-history-workspace" className="ado-run-history">
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 12, marginBottom: 8 }}>
        <div style={{ flex: '1 1 240px' }}>
          <Title headingLevel="h2" size="xl" style={{ margin: 0 }}>Run History</Title>
          <p style={{ ...muted, margin: '4px 0 0' }}>
            Bootstrap and playbook execution history
          </p>
          {storage && (
            <p
              data-testid="run-history-storage"
              data-persistence={storage.persistence}
              style={{ ...muted, margin: '4px 0 0' }}
            >
              {storage.persistence === 'durable'
                ? 'History is saved outside the container and survives a rebuild.'
                : (storage.warning || 'History is stored inside the container.')}
            </p>
          )}
          {historyNotice && (
            <p data-testid="run-history-notice" role="status" style={{ ...muted, margin: '4px 0 0' }}>
              {historyNotice}
            </p>
          )}
          {typeof onOpenDoc === 'function' && (
            <p style={{ ...muted, margin: '4px 0 0' }}>
              <Button
                variant="link"
                isInline
                data-help-link="run-history"
                onClick={() => onOpenDoc({ path: 'ado-preflight-ui/docs/preflight-user-guide/bootstrap-execution.md', section: 'run-history' })}
              >
                What does Run History show?
              </Button>
            </p>
          )}
          {typeof onOpenDoc === 'function' && (
            <p style={{ ...muted, margin: '4px 0 0' }}>
              <Button
                variant="link"
                isInline
                data-help-link="run-history"
                onClick={() => onOpenDoc({ path: 'ado-preflight-ui/docs/preflight-user-guide/bootstrap-execution.md', section: 'run-history' })}
              >
                What does Run History show?
              </Button>
            </p>
          )}
        </div>
        <Label color="green" isCompact data-testid="run-history-retained">
          {retained} retained
        </Label>
        <label style={{ ...muted, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          Keep
          <select
            aria-label="Retention limit"
            value={retentionLimit}
            disabled={busySettings}
            onChange={(e) => saveRetention(e.target.value)}
            style={{ minHeight: 28 }}
          >
            {retentionChoices.map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
          runs
        </label>
        <Button variant="secondary" onClick={loadList} isDisabled={loading}>Refresh</Button>
      </div>

      <div
        data-testid="run-history-filters"
        style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12, alignItems: 'center' }}
      >
        <input
          type="search"
          aria-label="Search runs"
          placeholder="Search jobs…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          style={{
            minWidth: 160,
            flex: '1 1 160px',
            padding: '6px 10px',
            borderRadius: 16,
            border: `1px solid ${borderColor}`,
            background: isDark ? '#151515' : '#fff',
            color: 'inherit'
          }}
        />
        <select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          style={{ borderRadius: 16, padding: '6px 10px' }}
        >
          <option value="all">All statuses</option>
          <option value="complete">Complete</option>
          <option value="failed">Failed</option>
          <option value="interrupted">Interrupted</option>
          <option value="running">Running</option>
        </select>
        <select
          aria-label="Filter by environment"
          value={envFilter}
          onChange={(e) => setEnvFilter(e.target.value)}
          style={{ borderRadius: 16, padding: '6px 10px' }}
        >
          <option value="all">All environments</option>
          {environments.map((env) => (
            <option key={env} value={env}>{String(env).toUpperCase()}</option>
          ))}
        </select>
        <select
          aria-label="Sort runs"
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          style={{ borderRadius: 16, padding: '6px 10px' }}
        >
          <option value="latest">Latest first</option>
          <option value="oldest">Oldest first</option>
        </select>
      </div>

      {error && (
        <p role="alert" style={{ color: '#c9190b', marginBottom: 10 }}>{error}</p>
      )}

      <div style={card} data-testid="run-history-table-wrap">
        {loading && <p style={muted}>Loading history…</p>}
        {!loading && runs.length === 0 && (
          <div data-testid="run-history-empty">
            <p style={{ marginBottom: 8 }}>No runs yet.</p>
            <Button variant="primary" onClick={onOpenStep6}>Open Bootstrap Execution</Button>
          </div>
        )}
        {!loading && runs.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <table
              data-testid="run-history-table"
              style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}
            >
              <thead>
                <tr style={{ textAlign: 'left', borderBottom: `1px solid ${borderColor}` }}>
                  <th style={{ padding: '8px 10px' }}>Job / Run</th>
                  <th style={{ padding: '8px 10px' }}>Environment</th>
                  <th style={{ padding: '8px 10px' }}>Status</th>
                  <th style={{ padding: '8px 10px' }}>Duration</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => {
                  const selected = run.runId === selectedId;
                  return (
                    <tr
                      key={run.runId}
                      data-testid="run-history-run-item"
                      data-run-id={run.runId}
                      onClick={() => setSelectedId(run.runId)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedId(run.runId);
                        }
                      }}
                      tabIndex={0}
                      aria-selected={selected}
                      style={{
                        cursor: 'pointer',
                        background: selected
                          ? (isDark ? '#1f3a5f' : '#f0f7ff')
                          : 'transparent',
                        borderBottom: `1px solid ${borderColor}`
                      }}
                    >
                      <td style={{ padding: '10px' }}>
                        <div style={{ fontWeight: 700 }}>
                          {run.jobLabel || `#${run.jobNumber}`}
                          {' '}
                          {run.title || run.runId}
                        </div>
                        <div style={{ ...muted, fontSize: 12 }}>
                          {formatWhen(run.startedAt)}
                          {run.kind ? ` · ${run.kind === 'playbook' ? 'Playbook' : 'Bootstrap'}` : ''}
                        </div>
                      </td>
                      <td style={{ padding: '10px', fontWeight: 600 }}>
                        {String(run.environment || '—').toUpperCase()}
                      </td>
                      <td style={{ padding: '10px' }}>
                        <Label isCompact color={STATUS_COLOR[run.status] || 'grey'}>
                          {statusLabel(run.status)}
                        </Label>
                      </td>
                      <td style={{ padding: '10px' }}>{run.duration || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selectedId && detail && !detail.error && (
        <section
          data-testid="run-history-detail"
          style={card}
          aria-label={`Run ${selectedId} details`}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
            <Title headingLevel="h3" size="lg" style={{ margin: 0 }}>
              {detail.metadata?.jobLabel || ''}
              {' '}
              {detail.metadata?.title || selectedId}
            </Title>
            <Button
              variant="plain"
              aria-label="Close run details"
              onClick={() => setSelectedId(null)}
              style={{ marginLeft: 'auto' }}
            >
              ✕
            </Button>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, margin: '12px 0' }}>
            <div>
              <div style={muted}>Status</div>
              <Label color={STATUS_COLOR[detail.metadata?.status] || 'grey'}>
                {statusLabel(detail.metadata?.status)}
              </Label>
            </div>
            <div>
              <div style={muted}>Environment</div>
              <strong>{String(detail.metadata?.environment || '—').toUpperCase()}</strong>
            </div>
            <div>
              <div style={muted}>Duration</div>
              <strong>{detail.metadata?.duration || '—'}</strong>
            </div>
            <div>
              <div style={muted}>Run ID</div>
              <code style={{ fontSize: 12 }}>{detail.metadata?.runId}</code>
            </div>
          </div>

          <div role="tablist" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
            {[
              ['details', 'Details'],
              ['logs', 'Logs'],
              ['events', 'Events'],
              ['config', 'Configuration'],
              ['artifacts', 'Artifacts'],
              ['executions', 'Playbook Executions']
            ].map(([id, label]) => (
              <Button
                key={id}
                role="tab"
                aria-selected={detailTab === id}
                variant={detailTab === id ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => setDetailTab(id)}
                style={{ borderRadius: 16 }}
              >
                {label}
              </Button>
            ))}
          </div>

          {detailTab === 'details' && (
            <dl style={{ margin: 0, display: 'grid', gap: 10 }}>
              <div>
                <dt style={muted}>Kind</dt>
                <dd style={{ margin: 0 }}>
                  {detail.metadata?.kind === 'playbook' ? 'Playbook' : 'Bootstrap'}
                </dd>
              </div>
              <div>
                <dt style={muted}>Started</dt>
                <dd style={{ margin: 0 }}>{formatWhen(detail.metadata?.startedAt) || '—'}</dd>
              </div>
              <div>
                <dt style={muted}>Finished</dt>
                <dd style={{ margin: 0 }}>{formatWhen(detail.metadata?.finishedAt) || '—'}</dd>
              </div>
              <div>
                <dt style={muted}>Config fingerprint</dt>
                <dd style={{ margin: 0 }}>
                  <code style={{ fontSize: 12 }}>{detail.metadata?.fingerprintDigest || '—'}</code>
                </dd>
              </div>
              <div>
                <dt style={muted}>Selected components</dt>
                <dd style={{ margin: 0 }}>
                  {(detail.metadata?.selectedComponentApps || detail.metadata?.selectedComponents || []).join(', ') || '—'}
                </dd>
              </div>
              <div>
                <dt style={muted}>Exit code</dt>
                <dd style={{ margin: 0 }}>
                  {detail.metadata?.exitCode != null ? String(detail.metadata.exitCode) : (detail.result?.exitCode ?? '—')}
                </dd>
              </div>
              {detail.result?.error && (
                <div>
                  <dt style={muted}>Error</dt>
                  <dd style={{ margin: 0, color: '#c9190b' }}>{detail.result.error}</dd>
                </div>
              )}
              <div style={{ marginTop: 4 }}>
                <Button variant="secondary" onClick={onOpenStep6}>Open Step 6</Button>
              </div>
            </dl>
          )}

          {(detailTab === 'logs' || detailTab === 'events') && (
            <>
              <div style={{ display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
                <input
                  type="search"
                  aria-label="Search log output"
                  placeholder="Filter log lines…"
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  style={{
                    flex: '1 1 200px',
                    padding: '6px 10px',
                    borderRadius: 4,
                    border: `1px solid ${borderColor}`,
                    background: isDark ? '#151515' : '#fff',
                    color: 'inherit'
                  }}
                />
                <Button variant="secondary" onClick={downloadDetailLogs}>Download logs</Button>
                <Button variant="secondary" onClick={onOpenStep6}>Open Step 6</Button>
              </div>
              <pre style={pre} data-testid="run-history-detail-log">
                {filteredLog || (detailTab === 'logs' ? 'No logs stored for this run.' : 'No events stored for this run.')}
              </pre>
            </>
          )}

          {detailTab === 'config' && (
            <pre style={pre}>
              {detail.config
                ? JSON.stringify(detail.config, null, 2)
                : 'No redacted configuration snapshot for this run.'}
            </pre>
          )}

          {detailTab === 'artifacts' && (
            <dl style={{ margin: 0 }}>
              <div style={{ marginBottom: 8 }}>
                <dt style={muted}>Generated playbooks</dt>
                <dd style={{ margin: 0 }}>
                  <pre style={{ ...pre, maxHeight: 240 }}>
                    {detail.generatedPlaybooks
                      ? JSON.stringify(detail.generatedPlaybooks, null, 2)
                      : 'No playbook manifest stored.'}
                  </pre>
                </dd>
              </div>
              <div>
                <dt style={muted}>Result</dt>
                <dd style={{ margin: 0 }}>
                  <pre style={{ ...pre, maxHeight: 240 }}>
                    {detail.result
                      ? JSON.stringify(detail.result, null, 2)
                      : 'No result object.'}
                  </pre>
                </dd>
              </div>
            </dl>
          )}

          {detailTab === 'executions' && (
            <div>
              {(detail.executions || []).length === 0
                ? <p style={muted}>No nested playbook executions for this Bootstrap run.</p>
                : (
                  <ul style={{ margin: 0, paddingLeft: 18 }}>
                    {detail.executions.map((ex) => (
                      <li key={ex.executionId} style={{ marginBottom: 8 }}>
                        <strong>{ex.title || ex.executionId}</strong>
                        {' · '}
                        <Label isCompact color={STATUS_COLOR[ex.status] || 'grey'}>
                          {statusLabel(ex.status)}
                        </Label>
                        {ex.durationMs != null && (
                          <span style={muted}>
                            {' · '}
                            {Math.round(ex.durationMs / 1000)}s
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
            </div>
          )}

          {detail.metadata?.status === 'failed' && (
            <div style={{ marginTop: 12 }}>
              <Button
                variant="danger"
                onClick={() => onExplainFailure?.(
                  detail.result?.error
                  || 'Explain this failed Bootstrap run using local troubleshooting docs.'
                )}
              >
                Explain Failure
              </Button>
              {typeof onOpenDoc === 'function' && (
                <Button
                  variant="link"
                  isInline
                  style={{ marginLeft: 12 }}
                  data-help-link="troubleshooting"
                  onClick={() => onOpenDoc({ path: 'ado-preflight-ui/docs/preflight-user-guide/troubleshooting.md', section: 'common-failures' })}
                >
                  Troubleshooting
                </Button>
              )}
              {typeof onOpenDoc === 'function' && (
                <Button
                  variant="link"
                  isInline
                  style={{ marginLeft: 12 }}
                  data-help-link="troubleshooting"
                  onClick={() => onOpenDoc({ path: 'ado-preflight-ui/docs/preflight-user-guide/troubleshooting.md', section: 'common-failures' })}
                >
                  Troubleshooting
                </Button>
              )}
            </div>
          )}
        </section>
      )}

      {selectedId && detail?.error && (
        <p role="alert" style={{ color: '#c9190b' }}>{detail.error}</p>
      )}
    </div>
  );
}
