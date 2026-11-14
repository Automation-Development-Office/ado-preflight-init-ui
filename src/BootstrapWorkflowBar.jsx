import React from 'react';
import { Button } from '@patternfly/react-core';

/**
 * Compact Bootstrap Execution status summary.
 * Live stage progress lives in the Workflow Progress panel in App.jsx.
 * Run Bootstrap / Simulation stay in the console toolbar.
 * Advanced Generate / Review / Apply / Publish UI was removed — normal path only.
 */

export default function BootstrapWorkflowBar({
  formData,
  bootstrapStatus = 'idle',
  simulationMode = false,
  operationLabel = '',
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
            <div style={{ opacity: 0.7, fontSize: 11 }}>Environment</div>
            <div style={{ fontWeight: 600 }}>{envLabel}</div>
          </div>
          <div>
            <div style={{ opacity: 0.7, fontSize: 11 }}>Configuration</div>
            <div style={{ fontWeight: 600 }}>{configReady ? 'Complete' : 'Incomplete'}</div>
          </div>
          <div>
            <div style={{ opacity: 0.7, fontSize: 11 }}>
              {operationLabel ? 'Operation' : 'Components'}
            </div>
            <div style={{ fontWeight: 600, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              {operationLabel || componentCount}
              {operationLabel && typeof onEditOperation === 'function' && (
                <Button type="button" variant="link" isInline onClick={onEditOperation} style={{ padding: 0 }}>
                  Edit
                </Button>
              )}
            </div>
          </div>
        </div>

        {resultNote ? (
          <div style={{ marginTop: 6, fontSize: 12, opacity: 0.9 }}>{resultNote}</div>
        ) : null}
      </div>
    </div>
  );
}
