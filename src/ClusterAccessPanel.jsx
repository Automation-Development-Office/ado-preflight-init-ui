/**
 * Step 6 — Cluster Access (C3/C4). Download gated by credential-protection password.
 * Confirmed credential removal is recommended after encrypted bundle delivery.
 */
import React, { useState } from 'react';
import { Button } from '@patternfly/react-core';
import { AuthBundleDownloadModal } from './AuthBundleDownloadModal.jsx';
import { AuthBundleRemoveModal } from './AuthBundleRemoveModal.jsx';

export function ClusterAccessPanel({
  job,
  mutedTextColor = '#6a6e73',
  borderColor = '#d2d2d2',
  fetchImpl,
  onStatusRefresh
}) {
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  // Per-installation: do not repeatedly interrupt after Keep for now.
  const [cleanupPromptDismissed, setCleanupPromptDismissed] = useState(() => new Set());
  const access = job?.clusterAccess || null;
  if (!job?.installationId) return null;

  const filesLabel = access?.authenticationFiles === 'removed'
    ? 'Removed from Preflight'
    : access?.authenticationFiles === 'available'
      ? 'Available'
      : 'Unavailable';

  const installComplete = access?.installationComplete
    || job?.state === 'complete'
    || job?.monitor?.status === 'complete';
  const verifyStatus = access?.verificationStatus || job?.verification?.status || 'idle';
  const verifyLabel = verifyStatus === 'healthy' || verifyStatus === 'degraded'
    ? 'Automatic verification complete'
    : verifyStatus === 'running'
      ? 'Automatic verification running'
      : verifyStatus === 'idle'
        ? 'Automatic verification not started'
        : `Verification: ${verifyStatus}`;

  const downloadEnabled = Boolean(access?.downloadAvailable);
  const credentialsRemoved = Boolean(access?.credentialsRemoved);
  const promptDismissed = cleanupPromptDismissed.has(job.installationId);
  const showRemoveAction = Boolean(
    !credentialsRemoved
    && access?.authBundleDelivered
    && promptDismissed
  );

  function handleDownloadClose(result) {
    setDownloadOpen(false);
    if (result?.downloaded) {
      onStatusRefresh?.();
      if (!cleanupPromptDismissed.has(job.installationId)) {
        setRemoveOpen(true);
      }
    }
  }

  function handleRemoveClose(result) {
    setRemoveOpen(false);
    if (result?.kept) {
      setCleanupPromptDismissed((prev) => new Set(prev).add(job.installationId));
    }
    if (result?.removed) {
      onStatusRefresh?.();
    }
  }

  return (
    <section
      data-testid="cluster-access-panel"
      aria-labelledby="ado-cluster-access-title"
      style={{
        marginTop: 16,
        padding: '12px 14px',
        border: `1px solid ${borderColor}`,
        borderRadius: 8
      }}
    >
      <h3 id="ado-cluster-access-title" style={{ margin: 0, fontSize: 15 }}>Cluster Access</h3>
      <div style={{ fontSize: 13, marginTop: 8 }}>
        <div>{installComplete ? 'Installation complete' : `Installation: ${job.stateLabel || job.state || '—'}`}</div>
        <div style={{ color: mutedTextColor }}>{verifyLabel}</div>
        <div style={{ marginTop: 8 }}>
          <div><strong>Cluster</strong> {access?.clusterName || job.clusterName || '—'}</div>
          <div>
            <strong>Console URL</strong>{' '}
            {access?.consoleUrl
              ? <a href={access.consoleUrl} target="_blank" rel="noreferrer">{access.consoleUrl}</a>
              : '—'}
          </div>
          <div><strong>Username</strong> kubeadmin</div>
          <div data-testid="cluster-access-auth-files">
            <strong>Authentication files</strong> {filesLabel}
          </div>
        </div>
      </div>
      {credentialsRemoved ? (
        <div style={{ fontSize: 13, color: mutedTextColor, marginTop: 10 }}>
          <p style={{ marginTop: 0 }} data-testid="cluster-access-removed-notice">
            Authentication files: Removed from Preflight.
          </p>
          <p>
            Encrypted authentication downloads are disabled. Future verification requires
            separately supplied cluster credentials. This is not an installation failure.
          </p>
        </div>
      ) : (
        <div style={{ marginTop: 10, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <Button
            variant="primary"
            data-testid="cluster-access-download"
            isDisabled={!downloadEnabled}
            onClick={() => setDownloadOpen(true)}
          >
            Download encrypted credentials
          </Button>
          {showRemoveAction ? (
            <Button
              variant="secondary"
              data-testid="cluster-access-remove"
              onClick={() => setRemoveOpen(true)}
            >
              Remove stored credentials
            </Button>
          ) : null}
          <div style={{ flexBasis: '100%', fontSize: 12, color: mutedTextColor }}>
            Protected using your established Vault password.
            {!downloadEnabled && access?.authenticationFiles === 'unavailable'
              ? ' Authentication files are not available yet.'
              : ''}
          </div>
        </div>
      )}
      <AuthBundleDownloadModal
        isOpen={downloadOpen}
        installationId={job.installationId}
        clusterName={access?.clusterName || job.clusterName}
        fetchImpl={fetchImpl}
        mutedTextColor={mutedTextColor}
        onClose={handleDownloadClose}
      />
      <AuthBundleRemoveModal
        isOpen={removeOpen}
        installationId={job.installationId}
        fetchImpl={fetchImpl}
        mutedTextColor={mutedTextColor}
        onClose={handleRemoveClose}
        onRemoved={() => onStatusRefresh?.()}
      />
    </section>
  );
}

export default ClusterAccessPanel;
