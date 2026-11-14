import React from 'react';
import { Button } from '@patternfly/react-core';

/**
 * Compact Bootstrap Execution status summary.
 * Live stage progress lives in the Workflow Progress panel in App.jsx.
 * Run Bootstrap / Simulation stay in the console toolbar.
 *
 * Install AAP uses operation + Controller/Hub labels — never Full Wizard
 * "Components: 0" for that path. Wizard environment name is separate from
 * the OpenShift target API host.
 */

export default function BootstrapWorkflowBar({
  formData,
  bootstrapStatus = 'idle',
  simulationMode = false,
  operationLabel = '',
  selectionDetail = '',
  targetApiHost = '',
  hideComponentCount = false,
  onEditOperation = null
}) {
  const envLabel = String(formData?.environment || formData?.env || '').trim() || '—';
  const selectedApps = Array.isArray(formData?.selected_component_apps)
    ? formData.selected_component_apps.filter(Boolean)
    : [];
  const componentCount = selectedApps.length
    || (Array.isArray(formData?.components) ? formData.components.length : 0);
  const configReady = Boolean(envLabel && envLabel !== '—');
  const statusLabel = bootstrapStatus === 'running' ? 'Running'
    : bootstrapStatus === 'complete' ? 'Complete'
      : bootstrapStatus === 'failed' ? 'Failed'
        : bootstrapStatus === 'interrupted' ? 'Interrupted'
          : 'Ready';
  const apiHost = String(targetApiHost || formData?.openshift?.api_host || '').trim();

  const resultNote = bootstrapStatus === 'complete'
    ? 'Execution complete — review Workflow Progress below'
    : bootstrapStatus === 'failed'
      ? 'Execution failed — see Workflow Progress and Logs'
      : bootstrapStatus === 'interrupted'
        ? 'Interrupted — server run state lost (not a Bootstrap failure). Inspect Git/AAP before re-running.'
        : bootstrapStatus === 'running'
          ? (simulationMode ? 'Simulation running…' : 'Bootstrap running…')
          : '';

  return (
    <div className="ado-bootstrap-workflow-bar" style={{ marginTop: 8, marginBottom: 8 }}>
      <div
        style={{
          padding: '8px 12px',
          borderRadius: 6,
          border: '1px solid var(--pf-t--global--border--color--default, #d2d2d2)',
          background: 'var(--pf-t--global--background--color--secondary--default, #f5f5f5)'
        }}
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))',
            gap: 8,
            fontSize: 13,
            alignItems: 'start'
          }}
        >
          <div>
            <div style={{ opacity: 0.7, fontSize: 11 }}>Status</div>
            <div style={{ fontWeight: 600 }}>{statusLabel}</div>
          </div>
          <div>
            <div style={{ opacity: 0.7, fontSize: 11 }}>Wizard environment</div>
            <div style={{ fontWeight: 600 }}>{envLabel}</div>
            <div style={{ opacity: 0.75, fontSize: 11, marginTop: 2 }}>
              Name only — not the OpenShift API target.
            </div>
          </div>
          <div>
            <div style={{ opacity: 0.7, fontSize: 11 }}>Target OpenShift API</div>
            <div style={{ fontWeight: 600, wordBreak: 'break-all' }}>
              {apiHost || '—'}
            </div>
          </div>
          <div>
            <div style={{ opacity: 0.7, fontSize: 11 }}>Configuration</div>
            <div style={{ fontWeight: 600 }}>{configReady ? 'Complete' : 'Incomplete'}</div>
          </div>
          <div>
            <div style={{ opacity: 0.7, fontSize: 11 }}>
              {operationLabel ? 'Operation' : (hideComponentCount ? 'Selection' : 'Components')}
            </div>
            <div style={{ fontWeight: 600, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              {operationLabel || (hideComponentCount ? (selectionDetail || '—') : componentCount)}
              {operationLabel && typeof onEditOperation === 'function' && (
                <Button type="button" variant="link" isInline onClick={onEditOperation} style={{ padding: 0 }}>
                  Edit
                </Button>
              )}
            </div>
            {operationLabel && selectionDetail ? (
              <div style={{ opacity: 0.85, fontSize: 12, marginTop: 2 }}>{selectionDetail}</div>
            ) : null}
          </div>
        </div>

        {resultNote ? (
          <div style={{ marginTop: 6, fontSize: 12, opacity: 0.9 }}>{resultNote}</div>
        ) : null}
      </div>
    </div>
  );
}
