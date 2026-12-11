/**
 * Step 6 — Node connectivity check (ICMP diagnostic).
 * Opens from the ADO Bootstrap Console toolbar. Does not interrupt installation.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  FormGroup,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalVariant,
  Radio,
  Spinner,
  TextInput
} from '@patternfly/react-core';
import {
  expandCustomRange,
  ICMP_POLICY_UNAVAILABLE_MESSAGE
} from './nodeConnectivity.mjs';

const STATUS_TONE = {
  reachable: '#3e8635',
  unreachable: '#c9190b',
  unavailable: '#b98412',
  cancelled: '#6a6e73',
  unknown: '#6a6e73',
  pending: '#6a6e73'
};

function statusLabel(status, detail) {
  if (status === 'reachable') return 'Reachable';
  if (status === 'unreachable') return 'No ICMP response';
  if (status === 'unavailable') {
    if (/utility unavailable|not present|not installed/i.test(String(detail || ''))) {
      return 'Connectivity utility unavailable';
    }
    return 'ICMP prohibited by runtime security policy';
  }
  if (status === 'cancelled') return 'Check cancelled';
  if (status === 'pending') return 'Checking…';
  return 'Unknown';
}

function icmpBannerText(icmp) {
  if (!icmp || icmp.available !== false) return null;
  if (icmp.code === 'utility-unavailable') {
    return icmp.reason || 'Connectivity utility unavailable.';
  }
  return ICMP_POLICY_UNAVAILABLE_MESSAGE;
}

export default function NodeConnectivityPanel({
  isOpen,
  onClose,
  getBody,
  mutedTextColor = '#6a6e73',
  borderColor = '#d2d2d2'
}) {
  const [mode, setMode] = useState('inventory');
  const [preview, setPreview] = useState(null);
  const [startIp, setStartIp] = useState('');
  const [endIp, setEndIp] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [operation, setOperation] = useState(null);
  const [rateLimitUntil, setRateLimitUntil] = useState(0);
  const pollRef = useRef(null);
  const getBodyRef = useRef(getBody);
  getBodyRef.current = getBody;

  const stopPoll = () => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  useEffect(() => () => stopPoll(), []);

  // Lightweight ticker so the Run button re-enables when a rate-limit window ends.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!rateLimitUntil || rateLimitUntil <= Date.now()) return undefined;
    const id = setInterval(() => setNowMs(Date.now()), 250);
    return () => clearInterval(id);
  }, [rateLimitUntil]);

  const customRange = useMemo(() => {
    if (mode !== 'custom') return null;
    return expandCustomRange({
      start: startIp,
      end: endIp,
      machineNetworkCidr: preview?.machineNetworkCidr || ''
    });
  }, [mode, startIp, endIp, preview?.machineNetworkCidr]);

  const loadPreview = useCallback(async () => {
    try {
      const body = getBodyRef.current?.() || {};
      const res = await fetch('/api/openshift-agent/connectivity/targets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agent_installer: body })
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.message || 'Could not load node addresses.');
        setPreview(null);
        return;
      }
      setPreview(json);
      if (json.suggestedRange?.start) setStartIp(json.suggestedRange.start);
      if (json.suggestedRange?.end) setEndIp(json.suggestedRange.end);
    } catch {
      setError('Could not load node addresses.');
      setPreview(null);
    }
  }, []);

  // Reset only when the modal opens — never on App re-renders that recreate getBody.
  useEffect(() => {
    if (!isOpen) {
      stopPoll();
      return undefined;
    }
    setOperation(null);
    setError('');
    setMode('inventory');
    setRateLimitUntil(0);
    setBusy(false);
    loadPreview();
    return () => stopPoll();
  }, [isOpen, loadPreview]);

  const pollOperation = useCallback((id) => {
    stopPoll();
    pollRef.current = setInterval(async () => {
      try {
        const res = await fetch(`/api/openshift-agent/connectivity/operations/${encodeURIComponent(id)}`, {
          headers: { Accept: 'application/json' }
        });
        const json = await res.json();
        if (!res.ok || !json.operation) {
          stopPoll();
          setBusy(false);
          setError(json.message || 'Connectivity check status is unavailable.');
          return;
        }
        setOperation(json.operation);
        if (json.operation.status !== 'running') {
          stopPoll();
          setBusy(false);
        }
      } catch {
        stopPoll();
        setBusy(false);
        setError('Connectivity check status is unavailable.');
      }
    }, 400);
  }, []);

  const startCheck = async () => {
    setBusy(true);
    setError('');
    // Keep prior results visible until a new check is accepted (avoids blanking on 429).
    try {
      const body = getBodyRef.current?.() || {};
      const res = await fetch('/api/openshift-agent/connectivity/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agent_installer: body,
          mode,
          start: mode === 'custom' ? startIp : undefined,
          end: mode === 'custom' ? endIp : undefined
        })
      });
      const json = await res.json();
      if (!res.ok) {
        setBusy(false);
        if (res.status === 429 || json.code === 'rate-limited') {
          const retryAfterMs = Number(json.retryAfterMs) || 2000;
          setRateLimitUntil(Date.now() + retryAfterMs);
          setError(json.message || 'Please wait a moment before starting another connectivity check.');
          return;
        }
        setError(json.message || 'Invalid target configuration.');
        return;
      }
      setOperation(json.operation);
      // Mirror server anti-spam window so sequential checks wait for an enabled Run button.
      setRateLimitUntil(Date.now() + 750);
      if (json.operation?.status === 'running') {
        pollOperation(json.operation.id);
      } else {
        setBusy(false);
      }
    } catch {
      setBusy(false);
      setError('Connectivity check could not start.');
    }
  };

  const cancelCheck = async () => {
    if (!operation?.id) return;
    try {
      await fetch(`/api/openshift-agent/connectivity/cancel/${encodeURIComponent(operation.id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}'
      });
    } catch { /* poll will observe cancel */ }
  };

  const icmpUnavailable = preview?.icmp?.available === false
    || operation?.icmp?.available === false;
  const icmpBanner = icmpBannerText(preview?.icmp)
    || icmpBannerText(operation?.icmp);

  const customRangeValid = mode !== 'custom' || customRange?.ok === true;
  const rateLimited = rateLimitUntil > nowMs;
  const runDisabled = busy || icmpUnavailable || !customRangeValid || rateLimited;
  const rateLimitSeconds = rateLimited
    ? Math.max(1, Math.ceil((rateLimitUntil - nowMs) / 1000))
    : 0;

  const close = () => {
    stopPoll();
    onClose?.();
  };

  return (
    <Modal
      variant={ModalVariant.medium}
      isOpen={isOpen}
      onClose={close}
      aria-label="Node connectivity check"
    >
      <ModalHeader title="Node connectivity check" />
      <ModalBody>
        <div data-testid="node-connectivity-panel" style={{ fontSize: 14 }}>
          <div style={{ color: mutedTextColor, marginBottom: 12 }}>
            ICMP reachability from the Preflight pod. Diagnostic only — a missing ICMP response does not prove a node is
            offline or that OpenShift installation failed. This check does not interrupt ISO/PXE generation or monitoring.
          </div>

          {error && (
            <div role="alert" data-testid="node-connectivity-error" style={{ color: '#c9190b', marginBottom: 10 }}>
              {error}
            </div>
          )}

          {icmpUnavailable && (
            <div
              role="status"
              data-testid="node-connectivity-icmp-unavailable"
              style={{
                marginBottom: 12,
                padding: '8px 12px',
                background: '#fffbeb',
                border: '1px solid #f0c14b',
                borderRadius: 4,
                fontSize: 13
              }}
            >
              {icmpBanner || ICMP_POLICY_UNAVAILABLE_MESSAGE}
            </div>
          )}

          <FormGroup role="radiogroup" label="Targets" style={{ marginBottom: 12 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <Radio
                id="node-connectivity-mode-inventory"
                name="node-connectivity-mode"
                label="Configured node inventory (and rendezvous IP)"
                isChecked={mode === 'inventory'}
                onChange={() => { setMode('inventory'); setError(''); }}
                data-testid="node-connectivity-mode-inventory"
              />
              <Radio
                id="node-connectivity-mode-custom"
                name="node-connectivity-mode"
                label="Custom IP range"
                isChecked={mode === 'custom'}
                onChange={() => { setMode('custom'); setError(''); }}
                data-testid="node-connectivity-mode-custom"
              />
            </div>
          </FormGroup>

          {mode === 'custom' && (
            <div data-testid="node-connectivity-custom-fields" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
              <FormGroup label="Start IP">
                <TextInput
                  id="node-connectivity-start"
                  data-testid="node-connectivity-start"
                  value={startIp}
                  onChange={(_, value) => setStartIp(value)}
                  placeholder="192.168.2.10"
                  validated={startIp && customRange && !customRange.ok ? 'error' : 'default'}
                />
              </FormGroup>
              <FormGroup label="End IP">
                <TextInput
                  id="node-connectivity-end"
                  data-testid="node-connectivity-end"
                  value={endIp}
                  onChange={(_, value) => setEndIp(value)}
                  placeholder="192.168.2.19"
                  validated={endIp && customRange && !customRange.ok ? 'error' : 'default'}
                />
              </FormGroup>
              <div style={{ gridColumn: '1 / -1', fontSize: 12, color: mutedTextColor }}>
                Optional custom sweep (max {preview?.maxAddresses || 256} addresses). Must stay inside the machine network
                {preview?.machineNetworkCidr ? ` (${preview.machineNetworkCidr})` : ''}. Preflight does not auto-sweep an entire subnet.
              </div>
              {customRange?.ok && (
                <div
                  data-testid="node-connectivity-target-count"
                  style={{ gridColumn: '1 / -1', fontWeight: 600, fontSize: 13 }}
                >
                  {customRange.count} address{customRange.count === 1 ? '' : 'es'} will be checked
                </div>
              )}
              {customRange && !customRange.ok && (startIp || endIp) && (
                <div
                  role="alert"
                  data-testid="node-connectivity-range-error"
                  style={{ gridColumn: '1 / -1', color: '#c9190b', fontSize: 13 }}
                >
                  {customRange.message}
                </div>
              )}
            </div>
          )}

          {preview && !operation && mode === 'inventory' && (
            <div data-testid="node-connectivity-preview" style={{ marginBottom: 12 }}>
              <div style={{ fontWeight: 600, marginBottom: 6 }}>Inventory targets</div>
              <div style={{ border: `1px solid ${borderColor}`, borderRadius: 4, maxHeight: 180, overflow: 'auto' }}>
                {(preview.targets || []).map((row, index) => (
                  <div
                    key={`${row.hostname || 'row'}-${row.ip || index}`}
                    data-testid="node-connectivity-preview-row"
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1.2fr 0.8fr 1fr',
                      gap: 8,
                      padding: '6px 10px',
                      borderTop: index ? '1px solid #f0f0f0' : 'none',
                      fontSize: 13
                    }}
                  >
                    <span>{row.hostname || '—'}</span>
                    <span style={{ color: mutedTextColor }}>{row.role || '—'}</span>
                    <span>{row.known ? row.ip : (row.note || 'IP address is not yet known')}</span>
                  </div>
                ))}
                {!preview.targets?.length && (
                  <div style={{ padding: 10, color: mutedTextColor, fontSize: 13 }}>No nodes configured yet.</div>
                )}
              </div>
            </div>
          )}

          {operation && (
            <div data-testid="node-connectivity-results" style={{ marginTop: 8 }}>
              <div style={{ fontWeight: 600, marginBottom: 4 }}>
                {operation.status === 'running'
                  ? 'Running ping sweep…'
                  : (operation.message || 'Ping sweep complete')}
              </div>
              {operation.finishedAt && (
                <div data-testid="node-connectivity-finished-at" style={{ fontSize: 12, color: mutedTextColor, marginBottom: 8 }}>
                  Completed {operation.finishedAt}
                </div>
              )}
              <div style={{ border: `1px solid ${borderColor}`, borderRadius: 4, maxHeight: 260, overflow: 'auto' }}>
                {(operation.results || []).map((row, index) => (
                  <div
                    key={`${row.ip}-${index}`}
                    data-testid="node-connectivity-result-row"
                    data-status={row.status}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 1.2fr 0.8fr auto',
                      gap: 8,
                      padding: '6px 10px',
                      borderTop: index ? '1px solid #f0f0f0' : 'none',
                      fontSize: 13,
                      alignItems: 'center'
                    }}
                  >
                    <span style={{ fontFamily: 'var(--pf-v5-global--FontFamily--monospace, monospace)' }}>{row.ip || '—'}</span>
                    <span>{row.hostname || '—'}</span>
                    <span style={{ color: mutedTextColor }}>{row.role || '—'}</span>
                    <span style={{ fontWeight: 700, color: STATUS_TONE[row.status] || mutedTextColor }}>
                      {statusLabel(row.status, row.detail)}
                      {row.latencyMs != null ? ` · ${row.latencyMs} ms` : ''}
                    </span>
                  </div>
                ))}
              </div>
              {operation.skippedUnknown?.length > 0 && (
                <div data-testid="node-connectivity-skipped" style={{ marginTop: 8, fontSize: 12, color: mutedTextColor }}>
                  {operation.skippedUnknown.length} DHCP node(s) skipped — IP address is not yet known.
                </div>
              )}
              <div data-testid="node-connectivity-summary" style={{ display: 'flex', gap: 16, marginTop: 10, fontWeight: 600 }}>
                <span style={{ color: STATUS_TONE.reachable }}>{operation.summary?.reachable || 0} reachable</span>
                <span style={{ color: STATUS_TONE.unreachable }}>{operation.summary?.unreachable || 0} no ICMP response</span>
                <span style={{ color: mutedTextColor }}>{operation.summary?.total || 0} checked</span>
              </div>
              <div style={{ marginTop: 8, fontSize: 12, color: mutedTextColor }}>
                {operation.disclaimer}
              </div>
            </div>
          )}
        </div>
      </ModalBody>
      <ModalFooter>
        {operation?.status === 'running' ? (
          <Button key="cancel" variant="secondary" data-testid="node-connectivity-cancel" onClick={cancelCheck}>
            Cancel
          </Button>
        ) : (
          <Button
            key="run"
            variant="primary"
            data-testid="node-connectivity-run"
            onClick={startCheck}
            isDisabled={runDisabled}
          >
            {busy ? <Spinner size="md" /> : null}
            {rateLimited
              ? `Wait ${rateLimitSeconds}s`
              : (operation ? 'Run again' : 'Run check')}
          </Button>
        )}
        <Button key="close" variant="link" onClick={close}>
          Close
        </Button>
      </ModalFooter>
    </Modal>
  );
}
