/**
 * OpenShift Installation Tools (O5.1a / O5.1a.1).
 *
 * Compact card under the release and architecture selectors. Reuses those values and the
 * Connected / Disconnected setting. Primary action prepares tools inside Preflight.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Spinner } from '@patternfly/react-core';

const TONE = {
  neutral: '#6a6e73',
  progress: '#0066cc',
  success: '#3e8635',
  warning: '#b98412',
  danger: '#c9190b'
};

function formatBytes(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KiB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MiB`;
  return `${(n / 1024 ** 3).toFixed(2)} GiB`;
}

function statusTone(state) {
  if (state === 'available_verified' || state === 'available_image') return 'success';
  if (state === 'downloading' || state === 'uploading' || state === 'verifying') return 'progress';
  if (state === 'version_mismatch' || state === 'architecture_mismatch' || state === 'verification_failed' || state === 'insufficient_storage') return 'danger';
  if (state === 'needs_verification_files') return 'warning';
  return 'neutral';
}

function shortStatus(tool) {
  if (tool.operation && !['done', 'failed'].includes(tool.operation.phase)) {
    const phase = tool.operation.phase || 'working';
    return phase.charAt(0).toUpperCase() + phase.slice(1);
  }
  if (tool.state === 'available_verified') {
    return tool.detected?.version ? `Prepared: ${tool.detected.version}` : 'Prepared and verified';
  }
  if (tool.state === 'available_image') {
    return tool.detected?.version ? `Installed: ${tool.detected.version}` : 'Available from the image';
  }
  if (tool.state === 'version_mismatch') {
    return tool.detected?.version
      ? `Installed: ${tool.detected.version} · Compatibility needs assessment`
      : 'Version mismatch';
  }
  if (tool.state === 'architecture_mismatch') return 'Architecture mismatch';
  if (tool.state === 'verification_failed') return 'Verification failed';
  if (tool.state === 'needs_verification_files') return 'Needs verification files';
  if (tool.state === 'insufficient_storage') return 'Insufficient storage';
  if (tool.state === 'not_available') return 'Not available';
  return tool.stateLabel || tool.state;
}

function primaryLabel(tool, disconnected) {
  if (disconnected) return 'Upload & Prepare';
  if (tool.id === 'oc' && tool.imageProvided && tool.state === 'version_mismatch') return 'Prepare matching CLI';
  if (tool.managed && tool.state === 'version_mismatch') return 'Replace';
  return 'Download & Prepare';
}

function showPrimary(tool, disconnected, releaseExact) {
  if (!releaseExact) return false;
  if (tool.operation && !['done', 'failed'].includes(tool.operation.phase)) return false;
  if (tool.state === 'available_verified' && tool.detected?.versionStatus === 'match') return false;
  if (!disconnected && tool.id === 'oc-mirror' && tool.requirement === 'optional') {
    // Keep available but secondary — still show if missing so the person can prepare it.
  }
  return true;
}

export default function InstallToolsPanel({
  release,
  architecture,
  disconnected,
  mutedTextColor = '#6a6e73',
  inputStyle = {},
  onInventoryChange = null
}) {
  const [inventory, setInventory] = useState(null);
  const [busy, setBusy] = useState('');
  const [rowError, setRowError] = useState({});
  const [workstationOpen, setWorkstationOpen] = useState(false);
  const [storageOpen, setStorageOpen] = useState(false);
  const [platform, setPlatform] = useState('linux-amd64');
  const [downloads, setDownloads] = useState(null);
  const fileRefs = useRef({});

  const loadInventory = useCallback(async () => {
    try {
      const res = await fetch('/api/openshift-agent/tools/inventory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          release: release || '',
          disconnected: Boolean(disconnected),
          targetArchitecture: architecture || 'amd64'
        })
      });
      const json = await res.json();
      if (json?.ok) {
        setInventory(json);
        if (typeof onInventoryChange === 'function') onInventoryChange(json);
      } else setRowError({ _panel: json?.message || 'The tool status could not be loaded.' });
    } catch {
      setRowError({ _panel: 'The tool status could not be loaded.' });
    }
  }, [release, architecture, disconnected, onInventoryChange]);

  useEffect(() => { loadInventory(); }, [loadInventory]);

  useEffect(() => {
    if (disconnected || !workstationOpen) {
      setDownloads(null);
      return undefined;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/openshift-agent/tools/downloads', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ release: release || '', platform, disconnected: false })
        });
        const json = await res.json();
        if (!cancelled && json?.ok) setDownloads(json);
      } catch {
        if (!cancelled) setDownloads(null);
      }
    })();
    return () => { cancelled = true; };
  }, [release, platform, disconnected, workstationOpen]);

  const setToolError = (toolId, message) => {
    setRowError((prev) => ({ ...prev, [toolId]: message || null, _panel: null }));
  };

  const runPrepare = async (toolId) => {
    setBusy(toolId);
    setToolError(toolId, null);
    try {
      const res = await fetch('/api/openshift-agent/tools/prepare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tool: toolId, release, disconnected: false })
      });
      const json = await res.json();
      if (!json?.ok) setToolError(toolId, json?.message || 'Download & Prepare failed.');
    } catch {
      setToolError(toolId, 'Download & Prepare failed.');
    }
    setBusy('');
    await loadInventory();
  };

  const runRemove = async (toolId) => {
    setBusy(`remove-${toolId}`);
    setToolError(toolId, null);
    try {
      const res = await fetch('/api/openshift-agent/tools/remove', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tool: toolId, release })
      });
      const json = await res.json();
      if (!json?.ok) setToolError(toolId, json?.message || 'Remove failed.');
    } catch {
      setToolError(toolId, 'Remove failed.');
    }
    setBusy('');
    await loadInventory();
  };

  const runClearTemporary = async () => {
    setBusy('clear');
    try {
      await fetch('/api/openshift-agent/tools/clear-temporary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}'
      });
    } catch { /* ignore */ }
    setBusy('');
    setStorageOpen(false);
    await loadInventory();
  };

  const runUpload = async (toolId) => {
    const input = fileRefs.current[toolId];
    const archive = input?.files?.[0];
    if (!archive) {
      setToolError(toolId, 'Choose the Red Hat archive (.tar.gz) first.');
      return;
    }
    const form = new FormData();
    form.append('tool', toolId);
    form.append('release', release || '');
    form.append('disconnected', 'true');
    form.append('fileName', archive.name);
    form.append('archive', archive, archive.name);
    const manifestInput = fileRefs.current[`${toolId}-manifest`];
    const signatureInput = fileRefs.current[`${toolId}-signature`];
    if (manifestInput?.files?.[0]) form.append('manifest', manifestInput.files[0], manifestInput.files[0].name);
    if (signatureInput?.files?.[0]) form.append('signature', signatureInput.files[0], signatureInput.files[0].name);

    setBusy(toolId);
    setToolError(toolId, null);
    try {
      const res = await fetch(`/api/openshift-agent/tools/upload?tool=${encodeURIComponent(toolId)}`, {
        method: 'POST',
        body: form
      });
      const json = await res.json();
      if (!json?.ok) setToolError(toolId, json?.message || 'Upload & Prepare failed.');
    } catch {
      setToolError(toolId, 'Upload & Prepare failed.');
    }
    setBusy('');
    await loadInventory();
  };

  const storage = inventory?.storage;
  const tools = inventory?.tools || [];
  const archLabel = inventory?.runtimeArchitectureLabel || architecture || '—';
  const releaseExact = Boolean(inventory?.releaseExact);

  return (
    <div
      data-testid="install-tools-panel"
      style={{
        marginTop: '16px',
        marginBottom: '8px',
        border: '1px solid #d2d2d2',
        borderRadius: '8px',
        padding: '14px 16px',
        background: '#fff'
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', alignItems: 'baseline' }}>
        <div style={{ fontWeight: 700, fontSize: '15px' }}>Installation Tools</div>
        <div
          data-testid="install-tools-connectivity"
          style={{ fontSize: '12px', color: mutedTextColor }}
          title="Follows Step 1 Preflight connectivity. Air-Gapped Installation does not change this."
        >
          Preflight: {disconnected ? 'Disconnected' : 'Connected'}
        </div>
      </div>

      <div style={{ fontSize: '13px', color: mutedTextColor, marginTop: '4px' }} data-testid="install-tools-summary">
        OpenShift {release || '—'} · {archLabel}
      </div>
      <div style={{ fontSize: '13px', marginTop: '2px' }}>
        {disconnected
          ? 'Upload the official Red Hat archives and verification files. Preflight makes no external requests.'
          : 'Prepare the required tools to generate installation media inside Preflight.'}
      </div>
      {!releaseExact && (
        <div data-testid="install-tools-release-hint" style={{ fontSize: '12px', color: TONE.warning, marginTop: '4px' }}>
          Choose a full release such as 4.22.24 before preparing tools. Preflight does not choose a patch for you.
        </div>
      )}

      <div data-testid="install-tools-list" style={{ marginTop: '10px' }}>
        {tools.map((tool) => {
          const tone = TONE[statusTone(tool.state)];
          const error = rowError[tool.id];
          const isBusy = busy === tool.id;
          const primary = showPrimary(tool, disconnected, releaseExact);
          return (
            <div
              key={tool.id}
              data-testid={`install-tools-row-${tool.id}`}
              data-state={tool.state}
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr auto',
                gap: '8px 16px',
                padding: '10px 0',
                borderTop: '1px solid #f0f0f0',
                alignItems: 'start'
              }}
            >
              <div>
                <div style={{ fontWeight: 600 }}>
                  {tool.label}
                  <span style={{ marginLeft: '8px', fontWeight: 500, fontSize: '12px', color: mutedTextColor }}>
                    {tool.requirement === 'required' ? 'Required' : tool.requirement === 'optional' ? 'Optional' : 'Conditional'}
                  </span>
                </div>
                <div data-testid={`install-tools-status-${tool.id}`} style={{ fontSize: '13px', color: tone, marginTop: '2px' }}>
                  {shortStatus(tool)}
                </div>
                {tool.detected?.trustLabel && tool.state === 'available_verified' && (
                  <div style={{ fontSize: '12px', color: mutedTextColor }}>{tool.detected.trustLabel}</div>
                )}
                {tool.detected?.versionReason && tool.state === 'version_mismatch' && (
                  <div style={{ fontSize: '12px', color: mutedTextColor }}>{tool.detected.versionReason}</div>
                )}
                {disconnected && primary && (
                  <div style={{ marginTop: '6px', display: 'flex', flexWrap: 'wrap', gap: '6px', fontSize: '12px' }}>
                    <label>
                      Archive
                      <input ref={(el) => { fileRefs.current[tool.id] = el; }} type="file" accept=".tar.gz,.tgz,application/gzip" data-testid={`install-tools-file-${tool.id}`} style={{ display: 'block' }} />
                    </label>
                    <label>
                      sha256sum.txt.gpg
                      <input ref={(el) => { fileRefs.current[`${tool.id}-signature`] = el; }} type="file" accept=".gpg,.asc,text/plain" data-testid={`install-tools-signature-${tool.id}`} style={{ display: 'block' }} />
                    </label>
                    <label>
                      sha256sum.txt (optional)
                      <input ref={(el) => { fileRefs.current[`${tool.id}-manifest`] = el; }} type="file" accept=".txt,text/plain" data-testid={`install-tools-manifest-${tool.id}`} style={{ display: 'block' }} />
                    </label>
                  </div>
                )}
                {error && (
                  <div data-testid={`install-tools-error-${tool.id}`} role="alert" style={{ fontSize: '12px', color: TONE.danger, marginTop: '4px' }}>
                    {error}
                    {' '}
                    <Button
                      variant="link"
                      isInline
                      onClick={() => (disconnected ? runUpload(tool.id) : runPrepare(tool.id))}
                      data-testid={`install-tools-retry-${tool.id}`}
                    >
                      Retry
                    </Button>
                  </div>
                )}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'stretch', minWidth: '150px' }}>
                {primary && (
                  <Button
                    variant={tool.requirement === 'optional' && !disconnected ? 'secondary' : 'primary'}
                    size="sm"
                    isDisabled={isBusy || Boolean(busy)}
                    onClick={() => (disconnected ? runUpload(tool.id) : runPrepare(tool.id))}
                    data-testid={disconnected ? `install-tools-upload-${tool.id}` : `install-tools-prepare-${tool.id}`}
                  >
                    {isBusy ? <Spinner size="md" /> : primaryLabel(tool, disconnected)}
                  </Button>
                )}
                {tool.managed && (
                  <Button
                    variant="link"
                    isInline
                    size="sm"
                    isDisabled={Boolean(busy)}
                    onClick={() => runRemove(tool.id)}
                    data-testid={`install-tools-remove-${tool.id}`}
                  >
                    Remove
                  </Button>
                )}
              </div>
            </div>
          );
        })}
        {!tools.length && (
          <div style={{ color: mutedTextColor, fontSize: '13px', paddingTop: '8px' }}>Loading tool status…</div>
        )}
      </div>

      {!disconnected && (
        <div style={{ marginTop: '8px', borderTop: '1px solid #f0f0f0', paddingTop: '8px' }}>
          <Button
            variant="link"
            isInline
            onClick={() => setWorkstationOpen((open) => !open)}
            data-testid="install-tools-workstation-toggle"
          >
            {workstationOpen ? 'Hide workstation downloads' : 'Download tools to workstation instead'}
          </Button>
          {workstationOpen && (
            <div data-testid="install-tools-workstation" style={{ marginTop: '8px', fontSize: '13px' }}>
              <div style={{ color: mutedTextColor, marginBottom: '6px' }}>
                Opens the official Red Hat archive in a new tab. Preflight does not download it for you.
              </div>
              <label style={{ marginRight: '8px', color: mutedTextColor }}>Platform</label>
              <select
                data-testid="install-tools-platform"
                value={platform}
                onChange={(e) => setPlatform(e.target.value)}
                style={{ ...inputStyle, width: 'auto', minWidth: '180px' }}
              >
                {(downloads?.platforms || [
                  { id: 'linux-amd64', label: 'Linux x86_64' },
                  { id: 'linux-arm64', label: 'Linux aarch64' },
                  { id: 'mac-amd64', label: 'macOS (Intel)' },
                  { id: 'mac-arm64', label: 'macOS (Apple silicon)' }
                ]).map((item) => (
                  <option key={item.id} value={item.id}>{item.label}</option>
                ))}
              </select>
              <div style={{ marginTop: '6px', display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                {(downloads?.tools || []).filter((entry) => entry.available).map((entry) => (
                  <Button
                    key={entry.tool}
                    component="a"
                    href={entry.url}
                    target="_blank"
                    rel="noreferrer"
                    variant="secondary"
                    size="sm"
                    data-testid={`install-tools-download-${entry.tool}`}
                  >
                    {entry.tool === 'openshift-install' ? 'Installer archive' : entry.tool === 'oc' ? 'oc archive' : 'oc-mirror archive'}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <div style={{ marginTop: '10px', fontSize: '12px', color: mutedTextColor }} data-testid="install-tools-storage">
        {storage ? (
          <>
            {formatBytes(storage.availableBytes)} available · {formatBytes(storage.managedBytes)} managed tools
            {' · '}
            <Button variant="link" isInline onClick={() => setStorageOpen((open) => !open)} data-testid="install-tools-manage-storage">
              Manage storage
            </Button>
          </>
        ) : 'Storage information unavailable.'}
        {storageOpen && (
          <div style={{ marginTop: '4px' }}>
            Reserve kept free: {formatBytes(storage?.reserveBytes)}. Temporary downloads and failed transfers can be cleared.
            {' '}
            <Button variant="link" isInline onClick={runClearTemporary} isDisabled={busy === 'clear'} data-testid="install-tools-clear-temporary">
              Clear temporary files
            </Button>
          </div>
        )}
      </div>

      {rowError._panel && (
        <div role="status" data-testid="install-tools-message" style={{ marginTop: '8px', fontSize: '13px', color: TONE.danger }}>
          {rowError._panel}
        </div>
      )}
    </div>
  );
}
