import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Spinner, Tab, Tabs } from '@patternfly/react-core';
import InstallHandoffPanels from './InstallHandoffPanels.jsx';
import {
  INSTALL_CONSOLE_GUIDANCE,
  INSTALL_OPERATIONS,
  agentApiErrors,
  agentRequestBody,
  readinessStatusLabel,
  validationHeadline
} from './installOpenShiftOps.mjs';

const DESTINATION_STATUS = {
  configured: { label: 'Configured', color: '#3e8635' },
  missing: { label: 'Missing', color: '#c9190b' },
  not_checked: { label: 'Not checked', color: '#6a6e73' },
  pending: { label: 'Pending', color: '#6a6e73' },
  needs_decision: { label: 'Decision needed', color: '#b98412' }
};

const STATUS_COLOR = {
  pass: '#3e8635',
  fail: '#c9190b',
  warn: '#b98412',
  not_checked: '#6a6e73',
  unavailable: '#6a6e73',
  info: '#6a6e73'
};

/**
 * Install OpenShift Advanced operations (Method A validate / preview / handoff).
 *
 * Validate, generate and preview, download sanitized files and prepare an installation
 * bundle run on the server. Agent ISO generation, monitoring and verification live on the
 * shared Installation Console (Step 6), not on the legacy /api/openshift-agent/run endpoint.
 * This component never calls POST /api/bootstrap and never calls POST /api/openshift-agent/run.
 *
 * Props
 *   getBody()      the installer form as it is now (the caller adds `disconnected`)
 *   disconnected   connected or disconnected installation
 *   clusterName    used for the download file name
 *   autoValidate   run Validate once when the panel opens (Step 6)
 *   toolsEpoch     bump after Installation Tools prepare/remove so prerequisites refresh
 *   idPrefix       data-testid prefix
 */
export default function InstallOpenShiftOperations({
  getBody,
  disconnected = false,
  clusterName = '',
  autoValidate = false,
  idPrefix = 'install-ops',
  mutedTextColor = '#6a6e73',
  borderColor = '#d2d2d2',
  toolsEpoch = 0
}) {
  const [busy, setBusy] = useState('');
  const [validation, setValidation] = useState(null);
  const [preview, setPreview] = useState(null);
  const [previewTab, setPreviewTab] = useState('install');
  const [bundle, setBundle] = useState(null);
  const [notice, setNotice] = useState('');
  const [prerequisites, setPrerequisites] = useState(null);
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const bodyKey = JSON.stringify(agentRequestBody(getBody(), disconnected));
  const ranAuto = useRef(false);

  const body = () => agentRequestBody(getBody(), disconnected);

  // Credentials are an explicit choice for each download. A changed form does not keep a ticked box.
  useEffect(() => { setIncludeSecrets(false); }, [bodyKey]);

  // Prerequisites depend on release / architecture / connectivity / tools — not on node edits.
  const prereqKey = (() => {
    try {
      const payload = body();
      return JSON.stringify({
        release: payload.openshift_version || '',
        architecture: payload.architecture || 'amd64',
        disconnected: Boolean(disconnected),
        toolsEpoch
      });
    } catch {
      return `disconnected=${disconnected}|toolsEpoch=${toolsEpoch}`;
    }
  })();

  const loadPrerequisites = useCallback(async () => {
    const payload = body();
    try {
      const res = await fetch('/api/openshift-agent/prerequisites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          release: payload.openshift_version || '',
          openshift_version: payload.openshift_version || '',
          architecture: payload.architecture || 'amd64',
          disconnected: Boolean(disconnected)
        })
      });
      if (!res.ok) return;
      const json = await res.json();
      if (json) setPrerequisites(json);
    } catch { /* keep prior */ }
  }, [prereqKey]);

  useEffect(() => {
    loadPrerequisites();
  }, [loadPrerequisites]);

  useEffect(() => {
    // Tools changed: drop stale readiness until Validate runs again; prerequisites reload above.
    if (toolsEpoch > 0) {
      setValidation((prev) => (prev?.readiness ? { ...prev, readiness: null, handoff: null } : prev));
    }
  }, [toolsEpoch]);

  const post = async (endpoint, payload, { blob = false } = {}) => {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!response.ok) {
      const text = await response.text();
      const error = new Error(agentApiErrors(text, response.status)[0]);
      error.errors = agentApiErrors(text, response.status);
      throw error;
    }
    return blob ? response.blob() : response.json();
  };

  const validate = async () => {
    setBusy('validate');
    setNotice('');
    const key = bodyKey;
    try {
      const result = await post('/api/openshift-agent/validate', body());
      setValidation({ ...result, key });
      return result;
    } catch (err) {
      setValidation({ valid: false, errors: err.errors || [err.message], warnings: [], key });
      return null;
    } finally {
      setBusy('');
    }
  };

  const generate = async () => {
    setBusy('generate');
    setNotice('');
    const key = bodyKey;
    try {
      const result = await post('/api/openshift-agent/generate?mask=1', body());
      setPreview({ ...result, key });
      setValidation({
        valid: true, errors: [], warnings: result.warnings || [], readiness: result.readiness, handoff: result.handoff, key
      });
      setPreviewTab('install');
    } catch (err) {
      setPreview(null);
      setValidation({ valid: false, errors: err.errors || [err.message], warnings: [], key });
    } finally {
      setBusy('');
    }
  };

  const download = async () => {
    setBusy('download');
    setNotice('');
    try {
      const blob = await post('/api/openshift-agent/download-sanitized', body(), { blob: true });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${clusterName || 'openshift-agent'}-agent-configs-sanitized.zip`;
      link.click();
      URL.revokeObjectURL(url);
      setNotice('Downloaded the sanitized files. Placeholders replace your hostnames, addresses, secrets and certificates.');
    } catch (err) {
      setValidation({ valid: false, errors: err.errors || [err.message], warnings: [], key: bodyKey });
    } finally {
      setBusy('');
    }
  };

  // O3: one ZIP built in memory from the same generate result. Credentials only when the box is ticked.
  const downloadHandoff = async () => {
    setBusy('handoff');
    setNotice('');
    const withCredentials = includeSecrets === true;
    try {
      const blob = await post('/api/openshift-agent/handoff-bundle', { ...body(), include_secrets: withCredentials }, { blob: true });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      const safeName = String(clusterName || 'openshift').replace(/[^A-Za-z0-9._-]/g, '-') || 'openshift';
      link.download = `${safeName}-installation-handoff${withCredentials ? '-with-credentials' : '-no-credentials'}.zip`;
      link.click();
      URL.revokeObjectURL(url);
      setNotice(withCredentials
        ? 'Downloaded the handoff bundle WITH credentials. It holds your pull secret and SSH public key: store it like a password and delete it when the boot media is built. The box is cleared, so the next download is without credentials unless you tick it again. Nothing was started.'
        : 'Downloaded the handoff bundle without credentials. Nothing was started.');
    } catch (err) {
      setValidation({ valid: false, errors: err.errors || [err.message], warnings: [], key: bodyKey });
    } finally {
      setIncludeSecrets(false);
      setBusy('');
    }
  };

  const prepare = async () => {
    setBusy('prepare');
    setNotice('');
    try {
      const result = await post('/api/openshift-agent/export-bundle', { ...body(), registry_mode: 'existing' });
      setBundle({ dir: result.bundle_dir || '', command: result.command || '' });
      setNotice('Installation bundle prepared. Nothing was started.');
    } catch (err) {
      setBundle(null);
      setValidation({ valid: false, errors: err.errors || [err.message], warnings: [], key: bodyKey });
    } finally {
      setBusy('');
    }
  };

  useEffect(() => {
    if (autoValidate && !ranAuto.current) {
      ranAuto.current = true;
      validate();
    }
    // Once, when the panel opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handlers = { validate, generate, download, prepare };
  const stale = Boolean(validation && validation.key !== bodyKey);
  const readiness = !stale ? (validation?.readiness || preview?.readiness) : null;
  const handoff = !stale ? (validation?.handoff || preview?.handoff || null) : null;
  const previewStale = Boolean(preview && preview.key !== bodyKey);
  const artifacts = preview?.artifacts || null;
  const postInstallText = artifacts
    ? [artifacts.postInstall?.idms, artifacts.postInstall?.itms].filter(Boolean).join('\n---\n')
    : '';
  const previewTexts = {
    install: preview?.installConfig,
    agent: preview?.agentConfig,
    kargs: preview?.kernelArgumentsPreview || Object.values(preview?.additionalManifests || {}).join('\n'),
    imageset: artifacts?.imageset || artifacts?.planning || (artifacts ? 'No executable imageset. Enter a full release, or a highest release to mirror, to produce one.' : undefined),
    postinstall: postInstallText || 'No post-install previews. Release repositories are an install-time setting. Add catalog or content mappings to see an ImageTagMirrorSet or ImageDigestMirrorSet preview.',
    manifest: artifacts?.manifest,
    transfer: artifacts?.transfer
  };
  const previewText = previewTexts[previewTab] ?? previewTexts.install;

  return (
    <div data-testid={`${idPrefix}-panel`}>
      <div style={{ fontWeight: 700, marginBottom: '6px' }}>
        {`Prepare your ${disconnected ? 'disconnected ' : ''}OpenShift installation`}
      </div>
      <Alert
        variant="info"
        isInline
        title="Preflight prepares and checks the installation files. It does not start the installer or boot machines."
        data-testid={`${idPrefix}-notice`}
      >
        Install OpenShift prepares tools, generates the bootable ISO in Preflight, monitors installation after you boot the machines, and can verify the cluster. ADO Bootstrap remains the path for AAP and component configuration.
      </Alert>

      <div
        data-testid={`${idPrefix}-actions`}
        style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '14px' }}
      >
        {INSTALL_OPERATIONS.map((op) => {
          const isBusy = busy === op.id;
          const handler = handlers[op.id];
          return (
            <div
              key={op.id}
              style={{ display: 'flex', gap: '12px', alignItems: 'flex-start', flexWrap: 'wrap' }}
            >
              <Button
                type="button"
                variant={op.id === 'validate' ? 'primary' : 'secondary'}
                data-testid={`${idPrefix}-op-${op.id}`}
                isDisabled={op.available && Boolean(busy)}
                isAriaDisabled={!op.available}
                onClick={op.available ? handler : undefined}
                style={{ minWidth: '230px' }}
              >
                {isBusy ? <><Spinner size="sm" aria-label={`${op.label} running`} /> {op.label}</> : op.label}
              </Button>
              <div
                data-testid={`${idPrefix}-op-${op.id}-note`}
                style={{ flex: '1 1 320px', fontSize: '13px', color: mutedTextColor }}
              >
                {op.available ? op.summary : `${op.summary} ${INSTALL_CONSOLE_GUIDANCE}`}
              </div>
            </div>
          );
        })}
      </div>

      {notice && (
        <div data-testid={`${idPrefix}-notice-result`} style={{ marginTop: '12px', fontSize: '13px' }}>{notice}</div>
      )}

      {bundle && (
        <div data-testid={`${idPrefix}-bundle`} style={{ marginTop: '10px', fontSize: '13px' }}>
          <div>{`Bundle directory in this pod: ${bundle.dir}`}</div>
          {bundle.command && <div style={{ fontFamily: 'monospace', wordBreak: 'break-all' }}>{bundle.command}</div>}
        </div>
      )}

      {validation && (
        <div data-testid={`${idPrefix}-validation`} style={{ marginTop: '16px' }}>
          {stale && (
            <div style={{ color: '#b98412', fontSize: '13px', marginBottom: '6px' }}>
              The form changed after this check. Run Validate again.
            </div>
          )}
          <div style={{ fontWeight: 700, color: validation.valid ? '#3e8635' : '#c9190b' }}>
            {validationHeadline(validation, disconnected)}
          </div>
          {(validation.errors || []).map((error) => (
            <div key={error} style={{ color: '#c9190b', fontSize: '13px' }}>{error}</div>
          ))}
          {(validation.warnings || []).map((warning) => (
            <div key={warning} style={{ color: '#b98412', fontSize: '13px' }}>{warning}</div>
          ))}
        </div>
      )}

      {handoff && (
        <InstallHandoffPanels
          handoff={handoff}
          busy={busy === 'handoff'}
          includeSecrets={includeSecrets}
          onIncludeSecrets={setIncludeSecrets}
          onDownloadBundle={downloadHandoff}
          idPrefix={idPrefix}
          mutedTextColor={mutedTextColor}
          borderColor={borderColor}
        />
      )}

      {readiness && (
        <details
          open={!handoff}
          data-testid={`${idPrefix}-all-checks`}
          style={{ marginTop: '16px' }}
        >
          <summary style={{ cursor: 'pointer', fontWeight: 700 }}>
            {handoff ? `All checks Preflight ran (${readiness.mode})` : `Readiness (${readiness.mode})`}
          </summary>
        <div data-testid={`${idPrefix}-readiness`} style={{ marginTop: '8px' }}>
          <div style={{ fontSize: '13px', color: mutedTextColor, marginBottom: '8px' }}>
            {`Readiness (${readiness.mode}). `}
            Only what Preflight could check from here is marked Passed. Registry content and node boot are not verified here. Generate ISO, monitoring and verify live on the Installation Console when tools are prepared.
          </div>
          {readiness.tiers.map((tier) => (
            <div
              key={tier.id}
              data-testid={`${idPrefix}-tier-${tier.id}`}
              style={{ border: `1px solid ${borderColor}`, borderRadius: '4px', padding: '8px 12px', marginBottom: '8px' }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', fontWeight: 600 }}>
                <span>{tier.label}</span>
                <span style={{ color: STATUS_COLOR[tier.status] }}>{readinessStatusLabel(tier.status)}</span>
              </div>
              {tier.rows.map((row) => (
                <div
                  key={row.id}
                  data-testid={`${idPrefix}-check-${row.id}`}
                  data-status={row.status}
                  style={{ fontSize: '13px', marginTop: '4px' }}
                >
                  <span style={{ color: STATUS_COLOR[row.status], fontWeight: 600 }}>
                    {`${readinessStatusLabel(row.status)}: `}
                  </span>
                  {row.label}
                  {row.detail ? <span style={{ color: mutedTextColor }}>{` — ${row.detail}`}</span> : null}
                </div>
              ))}
            </div>
          ))}
        </div>
        </details>
      )}

      {!readiness && prerequisites && (
        <div data-testid={`${idPrefix}-prereqs`} style={{ marginTop: '16px' }}>
          <div style={{ fontWeight: 700, marginBottom: '6px' }}>Installer prerequisites in this pod</div>
          {(prerequisites.checks || []).map((row) => (
            <div key={row.id} data-testid={`${idPrefix}-prereq-${row.id}`} data-status={row.status} style={{ fontSize: '13px' }}>
              <span style={{ color: STATUS_COLOR[row.status], fontWeight: 600 }}>{`${readinessStatusLabel(row.status)}: `}</span>
              {row.label}
              {row.detail ? <span style={{ color: mutedTextColor }}>{` — ${row.detail}`}</span> : null}
            </div>
          ))}
        </div>
      )}

      {artifacts && (
        <div data-testid={`${idPrefix}-staging-destination`} style={{ marginTop: '16px' }}>
          <div style={{ fontWeight: 700, marginBottom: '6px' }}>Staging and destination</div>
          <div style={{ fontSize: '13px', color: mutedTextColor, marginBottom: '8px' }}>
            {`Release ${artifacts.release?.version || ''} (${artifacts.release?.channel || ''}), ${artifacts.release?.architecture || 'amd64'}. Configuration generated and checked locally. Nothing was mirrored, no registry was read, and no installer or oc-mirror was run.`}
          </div>
          <div style={{ border: `1px solid ${borderColor}`, borderRadius: '4px', padding: '8px 12px', marginBottom: '8px' }}>
            <div style={{ fontWeight: 600 }}>Stage 1: connected staging host</div>
            <div style={{ fontSize: '13px', color: mutedTextColor }}>
              Uses imageset-config.yaml and TRANSFER.md to build the mirror. You run it, not Preflight.
            </div>
          </div>
          <div style={{ border: `1px solid ${borderColor}`, borderRadius: '4px', padding: '8px 12px' }}>
            <div style={{ fontWeight: 600 }}>Stage 2: disconnected destination</div>
            {(artifacts.requirements || []).map((row) => {
              const status = DESTINATION_STATUS[row.status] || DESTINATION_STATUS.not_checked;
              return (
                <div
                  key={row.id}
                  data-testid={`${idPrefix}-destination-${row.id}`}
                  data-status={row.status}
                  style={{ fontSize: '13px', marginTop: '4px' }}
                >
                  <span style={{ color: status.color, fontWeight: 600 }}>{`${status.label}: `}</span>
                  {row.label}
                  {row.detail ? <span style={{ color: mutedTextColor }}>{` — ${row.detail}`}</span> : null}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {preview && (
        <div data-testid={`${idPrefix}-preview`} style={{ marginTop: '16px' }}>
          {previewStale && (
            <div style={{ color: '#b98412', fontSize: '13px', marginBottom: '6px' }}>
              The form changed after this preview. Generate again.
            </div>
          )}
          <Tabs activeKey={previewTab} onSelect={(_, key) => setPreviewTab(String(key))}>
            <Tab eventKey="install" title="install-config.yaml" />
            <Tab eventKey="agent" title="agent-config.yaml" />
            <Tab eventKey="kargs" title="kernel arguments" />
            {artifacts && <Tab eventKey="imageset" title="imageset-config.yaml" />}
            {artifacts && <Tab eventKey="postinstall" title="post-install previews" />}
            {artifacts && <Tab eventKey="manifest" title="manifest.yaml" />}
            {artifacts && <Tab eventKey="transfer" title="TRANSFER.md" />}
          </Tabs>
          <textarea
            readOnly
            spellCheck="false"
            value={previewText || ''}
            data-testid={`${idPrefix}-preview-text`}
            aria-label="Generated YAML preview"
            style={{
              width: '100%',
              minHeight: '260px',
              marginTop: '10px',
              background: '#151515',
              color: '#f0f0f0',
              fontFamily: 'monospace',
              fontSize: '13px',
              border: '1px solid #3c3c3c',
              borderRadius: '4px',
              padding: '14px'
            }}
          />
        </div>
      )}
    </div>
  );
}
