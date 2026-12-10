/**
 * O5.1b Step 5 — compact OpenShift installation review.
 * Server-authoritative statuses from validate/handoff. Technical detail stays collapsed.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Button, Radio, Spinner } from '@patternfly/react-core';
import { agentRequestBody, agentApiErrors } from './installOpenShiftOps.mjs';

const TONE = {
  ready: '#3e8635',
  not_verified: '#b98412',
  needs_configuration: '#c9190b',
  needs_external_action: '#0066cc',
  blocked: '#6a6e73',
  pending: '#6a6e73'
};

function statusLabel(state) {
  if (state === 'ready') return 'Ready';
  if (state === 'not_verified') return 'Not verified';
  if (state === 'needs_configuration') return 'Needs configuration';
  if (state === 'needs_external_action') return 'Needs external action';
  if (state === 'blocked') return 'Blocked';
  return state || '—';
}

function mapToolStatus(handoff, toolId) {
  const row = (handoff?.tools?.rows || []).find((item) => item.id === toolId)
    || (handoff?.artifacts || []).find((item) => item.id === `tool-${toolId}`);
  if (!row) return { state: 'not_verified', label: 'Not checked' };
  if (row.status === 'referenced') return { state: 'ready', label: 'Ready' };
  if (row.toolState === 'version_mismatch' || row.statusNote === 'Incompatible') {
    return { state: 'needs_configuration', label: row.statusNote || 'Incompatible' };
  }
  return { state: 'needs_configuration', label: row.statusNote || 'Not available' };
}

export default function InstallOpenShiftReview({
  getBody,
  disconnected = false,
  media = 'iso',
  onMediaChange,
  onBootArtifactsBaseUrlChange,
  onContinue,
  mutedTextColor = '#6a6e73',
  borderColor = '#d2d2d2'
}) {
  const [busy, setBusy] = useState(false);
  const [handoff, setHandoff] = useState(null);
  const [errors, setErrors] = useState([]);
  const [fingerprint, setFingerprint] = useState('');

  const load = useCallback(async () => {
    setBusy(true);
    setErrors([]);
    try {
      const body = agentRequestBody(getBody(), disconnected);
      const res = await fetch('/api/openshift-agent/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const json = await res.json();
      if (!res.ok) {
        setErrors(agentApiErrors(JSON.stringify(json), res.status));
        setHandoff(null);
        return;
      }
      setHandoff(json.handoff || null);
      setErrors(json.valid ? [] : (json.errors || []));
      // Fingerprint for Step 6 stale detection (server recomputes; client carries the reviewed hash).
      const fpRes = await fetch('/api/openshift-agent/iso/fingerprint', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      if (fpRes.ok) {
        const fpJson = await fpRes.json();
        setFingerprint(fpJson.fingerprint || '');
      }
    } catch {
      setErrors(['The installation review could not be loaded.']);
      setHandoff(null);
    } finally {
      setBusy(false);
    }
  }, [getBody, disconnected]);

  useEffect(() => { load(); }, [load]);

  const byId = Object.fromEntries((handoff?.capabilities || []).map((capability) => [capability.id, capability]));
  const summary = handoff?.summary || {};
  const installer = mapToolStatus(handoff, 'openshift-install');
  const oc = mapToolStatus(handoff, 'oc');
  const attention = summary.attention || [];
  const configReady = byId.cluster?.state === 'ready'
    && (byId.nodes?.state === 'ready' || byId.nodes?.state === 'not_verified')
    && (!byId.disconnected || byId.disconnected.state === 'ready' || byId.disconnected.state === 'needs_external_action');
  const toolsReady = installer.state === 'ready';
  // Continue when the configuration review is satisfied. Verified tools are required to generate media on Step 6.
  const canContinue = Boolean(handoff)
    && configReady
    && byId.cluster?.state !== 'blocked'
    && byId.nodes?.state !== 'needs_configuration'
    && byId.cluster?.state !== 'needs_configuration'
    && (media === 'iso' || media === 'pxe');
  const bootArtifactsBaseUrl = (() => {
    try { return String(getBody?.()?.boot_artifacts_base_url || ''); } catch { return ''; }
  })();
  const diskAttention = attention.find((item) => item.id === 'installation-disks');

  const rows = [
    { id: 'cluster', label: 'Cluster configuration', state: byId.cluster?.state },
    { id: 'nodes', label: 'Node configuration', state: byId.nodes?.state === 'not_verified' ? 'ready' : byId.nodes?.state },
    { id: 'artifacts', label: 'Installation artifacts', state: byId.artifacts?.state },
    { id: 'installer', label: 'OpenShift Installer', state: installer.state, labelOverride: installer.label },
    { id: 'oc', label: 'OpenShift CLI', state: oc.state, labelOverride: oc.label },
    { id: 'infra', label: 'Infrastructure verification', state: 'not_verified', labelOverride: 'Not verified' }
  ];

  // Node configuration: form validity is Ready; DNS/DHCP stay Not verified under infrastructure.
  if (byId.nodes?.state === 'not_verified') {
    rows[1] = { id: 'nodes', label: 'Node configuration', state: 'ready' };
  }

  return (
    <div data-testid="install-openshift-review" style={{ border: `1px solid ${borderColor}`, borderRadius: 8, padding: '16px 18px', background: '#fff' }}>
      <div style={{ fontWeight: 700, fontSize: 18 }}>Review OpenShift Installation</div>
      <div data-testid="install-openshift-review-subtitle" style={{ color: mutedTextColor, fontSize: 13, marginTop: 4 }}>
        {[summary.methodLabel || 'Agent-based Installer', summary.release ? `OpenShift ${summary.release}` : null, summary.connectivity || (disconnected ? 'Disconnected' : 'Connected')]
          .filter(Boolean)
          .join(' · ')}
        {summary.clusterName || getBody?.()?.cluster_name
          ? ` · ${summary.clusterName || getBody().cluster_name}`
          : ''}
      </div>

      {busy && !handoff && (
        <div style={{ marginTop: 12, fontSize: 13 }}><Spinner size="md" /> Checking installation readiness…</div>
      )}

      {errors.length > 0 && (
        <div data-testid="install-openshift-review-errors" style={{ marginTop: 12 }}>
          {errors.map((error) => (
            <div key={error} style={{ color: TONE.needs_configuration, fontSize: 13 }}>{error}</div>
          ))}
        </div>
      )}

      <div data-testid="install-openshift-review-checklist" style={{ marginTop: 14 }}>
        {rows.map((row) => (
          <div
            key={row.id}
            data-testid={`install-openshift-review-row-${row.id}`}
            data-state={row.state}
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              gap: 12,
              padding: '8px 0',
              borderTop: '1px solid #f0f0f0',
              fontSize: 14
            }}
          >
            <span>{row.label}</span>
            <span style={{ color: TONE[row.state] || mutedTextColor, fontWeight: 600 }}>
              {row.labelOverride || statusLabel(row.state)}
            </span>
          </div>
        ))}
      </div>

      {attention.length > 0 && (
        <div data-testid="install-openshift-review-attention" style={{ marginTop: 12, padding: '8px 12px', background: '#fffbeb', border: '1px solid #f0c14b', borderRadius: 4 }}>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>Items requiring attention</div>
          {attention.map((item) => (
            <div key={item.id} style={{ fontSize: 13, marginTop: 4 }}>
              <strong>{item.title}</strong>
              {item.detail ? <span style={{ color: mutedTextColor }}>{` — ${item.detail}`}</span> : null}
            </div>
          ))}
        </div>
      )}

      <div style={{ marginTop: 16 }}>
        <div style={{ fontWeight: 600, marginBottom: 6 }}>Installation media</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <Radio
            id="install-media-iso"
            name="install-media"
            label="Bootable ISO (recommended)"
            isChecked={media === 'iso'}
            onChange={() => onMediaChange && onMediaChange('iso')}
            data-testid="install-media-iso"
          />
          <Radio
            id="install-media-pxe"
            name="install-media"
            label="PXE boot files"
            isChecked={media === 'pxe'}
            onChange={() => onMediaChange && onMediaChange('pxe')}
            data-testid="install-media-pxe"
          />
        </div>
        {media === 'pxe' && (
          <div data-testid="install-media-pxe-fields" style={{ marginTop: 10 }}>
            <label htmlFor="install-boot-artifacts-base-url" style={{ display: 'block', fontSize: 13, fontWeight: 600 }}>
              Boot artifacts base URL
            </label>
            <input
              id="install-boot-artifacts-base-url"
              data-testid="install-boot-artifacts-base-url"
              type="text"
              value={bootArtifactsBaseUrl}
              onChange={(event) => onBootArtifactsBaseUrlChange && onBootArtifactsBaseUrlChange(event.target.value)}
              placeholder="https://boot.example.com/ocp/"
              style={{ width: '100%', maxWidth: 480, marginTop: 4, padding: '6px 8px' }}
            />
            <div style={{ marginTop: 4, fontSize: 12, color: mutedTextColor }}>
              Optional HTTP(S) URL where you will publish the PXE files. When set, openshift-install can write an iPXE script that points at exactly this location.
            </div>
            {diskAttention ? (
              <div role="status" data-testid="install-media-pxe-disk-hint" style={{ marginTop: 8, fontSize: 13, color: '#8a6d3b' }}>
                {diskAttention.title}
                {diskAttention.detail ? ` — ${diskAttention.detail}` : ''}
                {' '}Confirm root device hints before PXE-booting multi-disk hosts.
              </div>
            ) : null}
          </div>
        )}
      </div>

      <details style={{ marginTop: 14 }} data-testid="install-openshift-review-advanced">
        <summary style={{ cursor: 'pointer', fontSize: 13 }}>Advanced details and validation results</summary>
        <div style={{ marginTop: 8, fontSize: 12, color: mutedTextColor }}>
          Technical artifact inventory, per-check validation rows and manual external-install commands stay available from the installation console after you continue. They are not required for the primary Generate ISO / Generate PXE workflow.
        </div>
        {handoff?.summary?.headline && (
          <div style={{ marginTop: 8, fontSize: 13 }}>{handoff.summary.headline}</div>
        )}
      </details>

      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginTop: 18, flexWrap: 'wrap', alignItems: 'center' }}>
        <Button
          variant="link"
          isInline
          data-testid="install-openshift-review-handoff"
          onClick={async () => {
            try {
              const res = await fetch('/api/openshift-agent/handoff-bundle', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...agentRequestBody(getBody(), disconnected), include_secrets: false })
              });
              if (!res.ok) return;
              const blob = await res.blob();
              const url = URL.createObjectURL(blob);
              const link = document.createElement('a');
              link.href = url;
              link.download = 'installation-handoff-no-credentials.zip';
              link.click();
              URL.revokeObjectURL(url);
            } catch { /* ignore */ }
          }}
        >
          Download handoff bundle
        </Button>
        <Button
          variant="primary"
          data-testid="install-openshift-review-continue"
          isDisabled={!canContinue || busy}
          onClick={() => onContinue && onContinue({ fingerprint, media, handoff })}
        >
          Continue to Installation
        </Button>
      </div>
      {!toolsReady && handoff && canContinue && (
        <div data-testid="install-openshift-review-tools-hint" style={{ marginTop: 8, fontSize: 12, color: mutedTextColor }}>
          The installer is not verified yet. Continue to Installation, then prepare tools before generating boot media.
        </div>
      )}
      {!canContinue && handoff && (
        <div data-testid="install-openshift-review-blocked" style={{ marginTop: 8, fontSize: 12, color: mutedTextColor }}>
          Fix configuration issues before continuing.
        </div>
      )}
    </div>
  );
}
