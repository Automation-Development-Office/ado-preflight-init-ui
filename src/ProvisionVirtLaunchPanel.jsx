import React, { useMemo, useState } from 'react';
import { useConfirmDialog } from './useConfirmDialog.jsx';
import {
  Alert,
  Button,
  ExpandableSection,
  Spinner
} from '@patternfly/react-core';
import {
  buildOpenshiftVirtEffectiveConfig,
  validateOpenshiftVirtLaunchConfig,
  applyPhaseATargetToVirtConfig,
  matchesPhaseATarget
} from './openshiftVirtProvisioning.mjs';

/**
 * Scoped Contoller launch for the OpenShift Virt JT Preflight configured.
 * Environment comes from Step 1 — this panel does not manage environments.
 */
export default function ProvisionVirtLaunchPanel({
  formData,
  onApplyVirtConfig,
  disabled = false,
  expectedJobTemplateId = null
}) {
  const { confirm: askConfirm, dialog: confirmDialog } = useConfirmDialog();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(null);
  const [launchResult, setLaunchResult] = useState(null);
  const [jobStatus, setJobStatus] = useState(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const localValidation = useMemo(
    () => validateOpenshiftVirtLaunchConfig(formData || {}),
    [formData]
  );
  const localEffective = useMemo(
    () => buildOpenshiftVirtEffectiveConfig(formData || {}),
    [formData]
  );
  const phaseA = useMemo(() => matchesPhaseATarget(formData || {}), [formData]);

  const fillPhaseA = () => {
    if (typeof onApplyVirtConfig !== 'function') return;
    const current = formData?.component_config?.openshift_virt || {};
    const next = applyPhaseATargetToVirtConfig(current);
    onApplyVirtConfig({
      ...next,
      ssh_public_key: current.ssh_public_key || '',
      api_host: current.api_host || '',
      api_token: current.api_token || '',
      skip_tls_verify: current.skip_tls_verify !== false
    });
  };

  const runPreview = async () => {
    setBusy('preview');
    setError('');
    setPreview(null);
    try {
      const res = await fetch('/api/controller/jobs/provision-virt/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData || {})
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw Object.assign(new Error(data.error || res.statusText), { fix: data.fix });
      }
      setPreview(data);
    } catch (err) {
      setError([err.message, err.fix].filter(Boolean).join(' — '));
    } finally {
      setBusy('');
    }
  };

  const runLaunch = async () => {
    const summary = preview?.effective || localEffective.summary;
    const jt = preview?.jobTemplate;
    const ok = await askConfirm({
      title: 'Launch OpenShift Virt provisioning?',
      confirmLabel: 'Launch',
      message: 'Launch OpenShift Virt provisioning in AAP Contoller?\n\n'
      + `Step 1 environment: ${summary?.env || formData?.environment || '(missing)'}\n`
      + `OpenShift API (from env files): ${summary?.apiHost || preview?.environment?.apiHost || '(unknown)'}\n`
      + `VM: ${summary?.vmName || '(missing)'}\n`
      + `Namespace: ${summary?.namespace || '(missing)'}\n`
      + `CPU/Memory: ${summary?.cpu || '?'} / ${summary?.memory || '?'}\n`
      + `Disk: ${summary?.disk || '?'}\n`
      + `Network: ${summary?.networkMode} · ${summary?.networkAttachment}\n`
      + `Address: ${summary?.addressing}\n`
      + `Job template: ${jt?.name || 'Provision OpenShift Virt VM'}`
      + (jt?.id ? ` (#${jt.id})` : '')
      + '\n\n'
      + 'Auth uses the Step 1 environment vault (K8S_AUTH_*), not launch extra_vars.\n'
      + 'This starts one Contoller job. It does not push Git, sync, or Apply.\n\n'
      + 'Continue?'
    });
    if (!ok) return;

    setBusy('launch');
    setError('');
    setLaunchResult(null);
    setJobStatus(null);
    try {
      if (!preview) {
        await runPreview();
      }
      const res = await fetch('/api/controller/jobs/provision-virt/launch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(formData || {}),
          approve: true,
          ...(expectedJobTemplateId ? { expectedJobTemplateId } : {}),
          ...(preview?.jobTemplate?.id ? { jobTemplateId: preview.jobTemplate.id } : {})
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw Object.assign(new Error(
          typeof data.error === 'string'
            ? data.error
            : (data.error && JSON.stringify(data.error))
            || res.statusText
        ), { fix: data.fix });
      }
      setLaunchResult(data);
      if (data?.job?.id) {
        await refreshJob(data.job.id);
      }
    } catch (err) {
      setError([err.message, err.fix].filter(Boolean).join(' — '));
    } finally {
      setBusy('');
    }
  };

  const refreshJob = async (jobId) => {
    const id = jobId || launchResult?.job?.id;
    if (!id) return;
    setBusy('status');
    try {
      const res = await fetch(`/api/controller/jobs/${id}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData || {})
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || res.statusText);
      setJobStatus(data);
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setBusy('');
    }
  };

  const summary = preview?.effective || localEffective.summary;
  const warnings = preview?.warnings || localValidation.warnings || [];
  const errors = preview?.errors || localValidation.errors || [];

  return (
    <div
      style={{
        marginTop: 16,
        padding: 14,
        border: '1px solid var(--pf-t--global--border--color--default, #d2d2d2)',
        borderRadius: 6,
        background: 'var(--pf-t--global--background--color--secondary--default, #fafafa)'
      }}
    >
      <div style={{ fontWeight: 700, marginBottom: 4 }}>
        Provisioning execution (AAP)
      </div>
      <div style={{ fontSize: 13, opacity: 0.9, marginBottom: 12 }}>
        Uses Step 1 Environment Type as Contoller <code>env</code>.
        Launch only the configured OpenShift Virt job template.
        Generate, Publish, Sync, and Apply never start this job automatically.
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
        <Button
          variant="secondary"
          onClick={fillPhaseA}
          isDisabled={disabled || Boolean(busy)}
        >
          Load Phase-A VM values
        </Button>
        <Button
          variant="secondary"
          onClick={runPreview}
          isDisabled={disabled || Boolean(busy)}
        >
          {busy === 'preview' ? <Spinner size="md" /> : null}
          {' '}
          Validate launch preview
        </Button>
        <Button
          variant="danger"
          onClick={runLaunch}
          isDisabled={disabled || Boolean(busy) || (preview ? !preview.canLaunch : !localValidation.canLaunch)}
        >
          {busy === 'launch' ? <Spinner size="md" /> : null}
          {' '}
          Launch provisioning job
        </Button>
        {launchResult?.job?.id ? (
          <Button
            variant="link"
            isInline
            onClick={() => refreshJob()}
            isDisabled={Boolean(busy)}
          >
            Refresh job status
          </Button>
        ) : null}
      </div>

      {!phaseA.ok && (
        <Alert variant="info" isInline title="Phase-A target not fully matched" style={{ marginBottom: 8 }}>
          Set Step 1 Environment Type to <strong>prod</strong>, load Phase-A VM values, and confirm SSH key.
        </Alert>
      )}

      {error && (
        <Alert variant="danger" isInline title="Provisioning launch" style={{ marginBottom: 8 }}>
          {error}
        </Alert>
      )}

      {errors.length > 0 && (
        <Alert variant="warning" isInline title="Required before launch" style={{ marginBottom: 8 }}>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {errors.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </Alert>
      )}

      <Alert variant="info" isInline title="Effective configuration" style={{ marginBottom: 8 }}>
        <div style={{ fontSize: 13, lineHeight: 1.45 }}>
          <div>
            <strong>Step 1 environment:</strong> {summary.env || formData?.environment || '—'}
            {' · '}
            <strong>OpenShift API:</strong>
            {' '}
            {summary.apiHost || preview?.environment?.apiHost || '—'}
          </div>
          <div><strong>VM:</strong> {summary.vmName || '—'} · <strong>Namespace:</strong> {summary.namespace || '—'}</div>
          <div><strong>DataSource:</strong> {summary.dataSource || '—'}</div>
          <div><strong>CPU / Memory:</strong> {summary.cpu || '—'} vCPU / {summary.memory || '—'}</div>
          <div><strong>Root disk:</strong> {summary.disk || '—'}</div>
          <div><strong>Network:</strong> {summary.networkMode || '—'} · {summary.networkAttachment || '—'}</div>
          <div><strong>Address:</strong> {summary.addressing || '—'}
            {summary.gateway ? ` · gw ${summary.gateway}` : ''}
            {summary.dns ? ` · dns ${summary.dns}` : ''}
          </div>
          <div><strong>SSH public key:</strong> {summary.sshPublicKeySet ? 'set' : 'missing'}</div>
          {preview?.jobTemplate && (
            <div style={{ marginTop: 6 }}>
              <strong>Execution target:</strong>
              {' '}
              AAP · {preview.jobTemplate.name}
              {preview.jobTemplate.id ? ` (#${preview.jobTemplate.id})` : ''}
              {preview.jobTemplate.url ? (
                <>
                  {' · '}
                  <a href={preview.jobTemplate.url} target="_blank" rel="noreferrer">Open template</a>
                </>
              ) : null}
            </div>
          )}
        </div>
      </Alert>

      {warnings.length > 0 && (
        <Alert variant="warning" isInline title="Warnings" style={{ marginBottom: 8 }}>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {warnings.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </Alert>
      )}

      {launchResult?.ok && (
        <Alert variant="success" isInline title="Job launched" style={{ marginBottom: 8 }}>
          {launchResult.message}
          {launchResult.job?.url ? (
            <div>
              <a href={launchResult.job.url} target="_blank" rel="noreferrer">
                Open Contoller job
                {launchResult.job.id ? ` #${launchResult.job.id}` : ''}
              </a>
            </div>
          ) : null}
        </Alert>
      )}

      {jobStatus?.job && (
        <Alert
          variant={jobStatus.job.failed ? 'danger' : 'info'}
          isInline
          title={`Job ${jobStatus.job.id}: ${jobStatus.job.status}`}
          style={{ marginBottom: 8 }}
        >
          {jobStatus.job.url ? (
            <div>
              <a href={jobStatus.job.url} target="_blank" rel="noreferrer">Open in AAP</a>
            </div>
          ) : null}
          {Array.isArray(jobStatus.recovery) && jobStatus.recovery.length > 0 && (
            <ul style={{ marginTop: 6, paddingLeft: 18 }}>
              {jobStatus.recovery.map((item) => <li key={item}>{item}</li>)}
            </ul>
          )}
          {jobStatus.stdoutTail ? (
            <pre style={{
              marginTop: 8,
              maxHeight: 220,
              overflow: 'auto',
              fontSize: 11,
              background: '#111',
              color: '#eee',
              padding: 8
            }}
            >
              {jobStatus.stdoutTail}
            </pre>
          ) : null}
        </Alert>
      )}

      <ExpandableSection
        toggleText={advancedOpen ? 'Hide Ansible variables' : 'Show Ansible variables (advanced)'}
        isExpanded={advancedOpen}
        onToggle={(_, v) => setAdvancedOpen(v)}
      >
        <pre style={{ fontSize: 11, maxHeight: 240, overflow: 'auto' }}>
          {JSON.stringify(preview?.ansibleVars || localEffective.ansibleVars, null, 2)}
        </pre>
      </ExpandableSection>
      {confirmDialog}
    </div>
  );
}
