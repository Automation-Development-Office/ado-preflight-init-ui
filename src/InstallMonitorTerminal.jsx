/**
 * Bounded installation log terminal. Owns its own subscription to the monitor log store
 * so App.jsx does not re-render on every DEBUG chunk.
 */
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  getInstallMonitorLogSnapshot,
  subscribeInstallMonitorLog
} from './installMonitorLogStore.mjs';
import { boundRenderedLines } from './installMonitorClient.mjs';
import { CLIENT_MONITOR_LOG } from './installMonitorCatalog.mjs';

function formatElapsed(ms) {
  const totalSec = Math.max(0, Math.floor(Number(ms) / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return m > 0 ? `${m}m${String(s).padStart(2, '0')}s` : `${s}s`;
}

function colorForInstallLine(plain) {
  if (/\[preflight-heartbeat\]/i.test(plain)) return { color: '#b8bbbe', fontWeight: 600 };
  if (/level=error|fatal|failed/i.test(plain)) return { color: '#ff6b6b', fontWeight: 700 };
  if (/level=warning|warn=/i.test(plain)) return { color: '#f0ab00', fontWeight: 600 };
  if (/bootstrap-complete|install-complete|cluster is installed/i.test(plain)) {
    return { color: '#8bc34a', fontWeight: 700 };
  }
  if (/^\$ openshift-install/i.test(plain)) return { color: '#73bcf7', fontWeight: 700 };
  return { color: '#f0f0f0', fontWeight: 400 };
}

export default function InstallMonitorTerminal({
  search = '',
  fontSize = 13,
  autoScroll = true
}) {
  const snap = useSyncExternalStore(subscribeInstallMonitorLog, getInstallMonitorLogSnapshot, getInstallMonitorLogSnapshot);
  const bottomRef = useRef(null);
  const [elapsedLabel, setElapsedLabel] = useState('');

  // Lightweight local timer — does not touch App state.
  useEffect(() => {
    if (!snap.startedAt || !snap.monitorActive) {
      if (snap.startedAt) {
        try {
          setElapsedLabel(formatElapsed(Date.now() - Date.parse(snap.startedAt)));
        } catch { setElapsedLabel(''); }
      } else {
        setElapsedLabel('');
      }
      return undefined;
    }
    const tick = () => {
      try {
        setElapsedLabel(formatElapsed(Date.now() - Date.parse(snap.startedAt)));
      } catch { setElapsedLabel(''); }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [snap.startedAt, snap.monitorActive]);

  const { lines, omittedLines, omittedBanner } = useMemo(() => {
    const bounded = boundRenderedLines(snap.text, { maxLines: CLIENT_MONITOR_LOG.maxRenderedLines });
    const needle = String(search || '').trim().toLowerCase();
    const filtered = needle
      ? bounded.lines.filter((line) => line.toLowerCase().includes(needle))
      : bounded.lines;
    const parts = [];
    if (bounded.omittedLines > 0 || snap.omittedBytes > 0 || snap.truncatedView) {
      parts.push(
        `Older installation output omitted from this view (${bounded.omittedLines || 0} lines). Download the full server log for the complete record.`
      );
    }
    return {
      lines: filtered,
      omittedLines: bounded.omittedLines,
      omittedBanner: parts[0] || ''
    };
  }, [snap.text, snap.omittedBytes, snap.truncatedView, search]);

  useEffect(() => {
    if (!autoScroll) return;
    try {
      bottomRef.current?.scrollIntoView?.({ block: 'end' });
    } catch { /* ignore */ }
  }, [lines.length, autoScroll, snap.updatedAt]);

  if (!snap.text && !snap.monitorActive && snap.monitorStatus === 'idle') {
    return (
      <div data-testid="install-monitor-terminal" className="ado-install-monitor-terminal">
        <div className="ado-console-line" style={{ color: '#b8bbbe' }}>
          [READY] Installation console waiting for activity…
        </div>
      </div>
    );
  }

  return (
    <div data-testid="install-monitor-terminal" className="ado-install-monitor-terminal">
      {(snap.monitorActive || elapsedLabel || snap.command) && (
        <div
          data-testid="install-monitor-terminal-meta"
          className="ado-console-line"
          style={{ color: '#b8bbbe', fontWeight: 600, marginBottom: 6 }}
        >
          {[
            snap.stage ? `stage=${snap.stage}` : null,
            snap.monitorStatus ? `status=${snap.monitorStatus}` : null,
            elapsedLabel ? `elapsed=${elapsedLabel}` : null
          ].filter(Boolean).join(' · ')}
          {snap.command ? `\n${snap.command}` : ''}
        </div>
      )}
      {omittedBanner ? (
        <div
          data-testid="install-monitor-omitted"
          className="ado-console-line"
          style={{ color: '#f0ab00', fontWeight: 600, marginBottom: 6 }}
        >
          {omittedBanner}
        </div>
      ) : null}
      {lines.map((line, idx) => {
        const style = colorForInstallLine(line);
        return (
          <div
            key={`${idx}-${line.slice(0, 24)}`}
            className="ado-console-line"
            style={{ color: style.color, fontWeight: style.fontWeight, fontSize }}
          >
            {line || ' '}
          </div>
        );
      })}
      <div ref={bottomRef} />
      <span data-testid="install-monitor-line-count" hidden>{lines.length}</span>
      <span data-testid="install-monitor-omitted-lines" hidden>{omittedLines}</span>
    </div>
  );
}
