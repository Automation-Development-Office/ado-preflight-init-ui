import React from 'react';
import { Button, Checkbox, Spinner } from '@patternfly/react-core';
import { readinessStatusLabel } from './installOpenShiftOps.mjs';

/**
 * Installation readiness and handoff (O3 / O5.1a.1).
 * Summary-first layout with progressive disclosure. Stable capability / artifact / stage
 * test ids from O3 remain so existing focused e2e keeps working.
 */

const STATE_COLOR = {
  ready: '#3e8635',
  needs_configuration: '#c9190b',
  needs_external_action: '#0066cc',
  not_verified: '#b98412',
  blocked: '#6a6e73'
};
const ROW_COLOR = {
  blocked: '#6a6e73',
  pass: '#3e8635',
  fail: '#c9190b',
  warn: '#b98412',
  not_checked: '#6a6e73',
  pending: '#0066cc',
  info: '#6a6e73',
  unavailable: '#6a6e73'
};
const ARTIFACT_COLOR = {
  generated: '#3e8635',
  referenced: '#0066cc',
  missing: '#c9190b',
  pending_external: '#b98412'
};
const STAGE_MARK = { done: '✓', pending: '○', not_checked: '?' };
const STAGE_LABEL = { done: 'Done', pending: 'Pending', not_checked: 'Not verified' };

function StatePill({ state, label, testId }) {
  return (
    <span
      data-testid={testId}
      data-state={state}
      style={{ color: STATE_COLOR[state] || '#6a6e73', fontWeight: 700, fontSize: 13 }}
    >
      {label}
    </span>
  );
}

function Row({ row, idPrefix, capabilityId, mutedTextColor }) {
  return (
    <div
      data-testid={`${idPrefix}-cap-${capabilityId}-row-${row.id}`}
      data-status={row.status}
      style={{ fontSize: 13, marginTop: 4 }}
    >
      <span style={{ color: ROW_COLOR[row.status], fontWeight: 600 }}>{`${readinessStatusLabel(row.status)}: `}</span>
      {row.label}
      {row.detail ? <span style={{ color: mutedTextColor }}>{` — ${row.detail}`}</span> : null}
      {row.where ? <span style={{ color: mutedTextColor }}>{` (${row.where})`}</span> : null}
    </div>
  );
}

function CapabilityBody({ capability, idPrefix, mutedTextColor }) {
  const attention = capability.rows.filter((row) => row.status === 'blocked' || row.status === 'fail' || row.status === 'warn');
  const outside = capability.rows.filter((row) => row.status === 'pending' || row.status === 'not_checked');
  const fine = capability.rows.filter((row) => row.status === 'pass' || row.status === 'info');
  const common = { idPrefix, capabilityId: capability.id, mutedTextColor };
  return (
    <div>
      {capability.blockedBy.length > 0 && capability.id !== 'execution' && (
        <div data-testid={`${idPrefix}-cap-${capability.id}-blocked-by`} style={{ fontSize: 13, color: mutedTextColor, marginTop: 4 }}>
          {`Blocked until these are fixed: ${capability.blockedBy.join(', ')}.`}
        </div>
      )}
      {attention.map((row) => <Row key={row.id} row={row} {...common} />)}
      {outside.length > 0 && (
        <details style={{ marginTop: 6 }} data-testid={`${idPrefix}-cap-${capability.id}-outside`}>
          <summary style={{ cursor: 'pointer', fontSize: 13 }}>
            {`Still needed, or not verified (${outside.length})`}
          </summary>
          {outside.map((row) => <Row key={row.id} row={row} {...common} />)}
        </details>
      )}
      {fine.length > 0 && (
        <details style={{ marginTop: 6 }}>
          <summary style={{ cursor: 'pointer', fontSize: 13 }}>{`Passed checks and notes (${fine.length})`}</summary>
          {fine.map((row) => <Row key={row.id} row={row} {...common} />)}
        </details>
      )}
    </div>
  );
}

function CompactTable({ rows, idPrefix, columns, testId }) {
  return (
    <table data-testid={testId} style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, marginTop: 6 }}>
      <thead>
        <tr>
          {columns.map((column) => (
            <th key={column.key} style={{ textAlign: 'left', fontWeight: 600, padding: '4px 8px 4px 0', borderBottom: '1px solid #d2d2d2' }}>
              {column.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id} data-testid={`${idPrefix}-artifact-row-${row.id}`} data-status={row.status}>
            {columns.map((column) => (
              <td key={column.key} style={{ padding: '4px 8px 4px 0', verticalAlign: 'top', color: column.key === 'status' ? ARTIFACT_COLOR[row.status] : undefined }}>
                {column.render ? column.render(row) : row[column.key]}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function InstallHandoffPanels({
  handoff,
  busy = false,
  includeSecrets = false,
  onIncludeSecrets,
  onDownloadBundle,
  idPrefix = 'install-ops',
  mutedTextColor = '#6a6e73',
  borderColor = '#d2d2d2'
}) {
  if (!handoff) return null;
  const byId = Object.fromEntries(handoff.capabilities.map((capability) => [capability.id, capability]));
  const summary = handoff.summary || {};
  const artifacts = handoff.artifacts || [];
  const configArtifacts = artifacts.filter((item) => item.kind === 'config' || item.kind === 'doc' || item.kind === 'preview' || item.kind === 'trust' || item.kind === 'mirror');
  const toolArtifacts = artifacts.filter((item) => item.kind === 'tool');
  const bootArtifacts = artifacts.filter((item) => item.kind === 'boot');
  const attention = summary.attention || [];

  return (
    <div data-testid={`${idPrefix}-handoff`} style={{ marginTop: 16 }}>
      <div style={{ fontWeight: 700, marginBottom: 4 }}>OpenShift Installation Readiness</div>
      <div data-testid={`${idPrefix}-handoff-headline`} style={{ fontSize: 13, marginBottom: 6 }}>
        {[summary.methodLabel || 'Agent-based Installer', summary.release ? `OpenShift ${summary.release}` : null, summary.connectivity || (handoff.mode === 'disconnected' ? 'Disconnected' : 'Connected')]
          .filter(Boolean)
          .join(' · ')}
        {summary.headline ? ` — ${summary.headline}` : ''}
      </div>

      <div
        data-testid={`${idPrefix}-stage-summary`}
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
          gap: '8px 16px',
          fontSize: 13,
          marginBottom: 8,
          padding: '8px 12px',
          border: `1px solid ${borderColor}`,
          borderRadius: 4
        }}
      >
        <div>
          <div style={{ color: mutedTextColor, fontSize: 12 }}>Configuration</div>
          <strong data-testid={`${idPrefix}-overview-configuration`}>{summary.configurationStatus || (summary.filesGenerated ? 'Generated' : 'Not generated')}</strong>
        </div>
        <div>
          <div style={{ color: mutedTextColor, fontSize: 12 }}>Infrastructure</div>
          <strong data-testid={`${idPrefix}-overview-infrastructure`}>{summary.infrastructureStatus || 'Not verified'}</strong>
        </div>
        <div>
          <div style={{ color: mutedTextColor, fontSize: 12 }}>Installation tools</div>
          <strong data-testid={`${idPrefix}-overview-tools`}>{summary.toolsStatus || 'Not checked'}</strong>
        </div>
        <div>
          <div style={{ color: mutedTextColor, fontSize: 12 }}>Boot media</div>
          <strong data-testid={`${idPrefix}-overview-boot`}>{summary.bootMediaStatus || 'Not created'}</strong>
        </div>
      </div>

      {/* Stable capability overview — same ids O3 e2e asserts */}
      <div data-testid={`${idPrefix}-handoff-overview`} style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px', fontSize: 13, marginBottom: 10 }}>
        {handoff.capabilities.map((capability) => (
          <span key={capability.id}>
            {`${capability.label}: `}
            <StatePill state={capability.state} label={capability.stateLabel} testId={`${idPrefix}-overview-${capability.id}`} />
          </span>
        ))}
      </div>

      <div style={{ fontSize: 12, color: mutedTextColor, marginBottom: 10 }}>
        Generated configuration files mean the YAML is ready. They do not mean the cluster is installed or that boot media exists.
      </div>

      {attention.length > 0 && (
        <div
          data-testid={`${idPrefix}-attention`}
          style={{ border: '1px solid #f0c14b', background: '#fffbeb', borderRadius: 4, padding: '8px 12px', marginBottom: 10 }}
        >
          <div style={{ fontWeight: 600, marginBottom: 4 }}>Items requiring attention</div>
          {attention.map((item) => (
            <div key={item.id} data-testid={`${idPrefix}-attention-${item.id}`} style={{ fontSize: 13, marginTop: 4 }}>
              <strong>{item.title}</strong>
              {item.detail ? <span style={{ color: mutedTextColor }}>{` — ${item.detail}`}</span> : null}
            </div>
          ))}
        </div>
      )}

      <div style={{ border: `1px solid ${borderColor}`, borderRadius: 4, padding: '8px 12px', marginBottom: 8 }} data-testid={`${idPrefix}-cap-artifacts`} data-state={byId.artifacts?.state}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontWeight: 600 }}>
          <span>Configuration artifacts</span>
          <StatePill state={byId.artifacts.state} label={byId.artifacts.stateLabel} testId={`${idPrefix}-cap-artifacts-state`} />
        </div>
        {byId.artifacts.blockedBy?.length > 0 && (
          <div data-testid={`${idPrefix}-cap-artifacts-blocked-by`} style={{ fontSize: 13, color: mutedTextColor, marginTop: 4 }}>
            {`Blocked until these are fixed: ${byId.artifacts.blockedBy.join(', ')}.`}
          </div>
        )}
        <CompactTable
          testId={`${idPrefix}-artifacts`}
          idPrefix={idPrefix}
          rows={configArtifacts}
          columns={[
            { key: 'name', label: 'Artifact', render: (row) => <code>{row.name}</code> },
            { key: 'status', label: 'Status', render: (row) => row.statusLabel || row.status }
          ]}
        />
      </div>

      {toolArtifacts.length > 0 && (
        <div style={{ border: `1px solid ${borderColor}`, borderRadius: 4, padding: '8px 12px', marginBottom: 8 }} data-testid={`${idPrefix}-tools-table`}>
          <div style={{ fontWeight: 600 }}>Required installation tools</div>
          <CompactTable
            testId={`${idPrefix}-tool-artifacts`}
            idPrefix={idPrefix}
            rows={toolArtifacts}
            columns={[
              { key: 'name', label: 'Tool', render: (row) => row.name },
              {
                key: 'status',
                label: 'Status',
                render: (row) => (
                  <span style={{ color: ARTIFACT_COLOR[row.status] }}>
                    {row.note || row.statusLabel || row.status}
                  </span>
                )
              }
            ]}
          />
        </div>
      )}

      <div data-testid={`${idPrefix}-media`} style={{ border: `1px solid ${borderColor}`, borderRadius: 4, padding: '8px 12px', marginBottom: 8 }}>
        <div style={{ fontWeight: 600 }}>Boot media</div>
        <div style={{ fontSize: 12, color: mutedTextColor, marginBottom: 6 }}>
          Agent ISO and PXE boot files can be generated on the Installation Console when openshift-install is prepared. The commands below also document Method A handoff.
        </div>

        {['iso', 'pxe'].map((kind) => {
          const media = handoff.media[kind];
          const capability = byId[kind];
          return (
            <div
              key={kind}
              data-testid={`${idPrefix}-media-${kind}`}
              data-state={capability.state}
              style={{ marginTop: 8, paddingTop: 8, borderTop: `1px solid ${borderColor}` }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 600 }}>
                <span>{media.title}</span>
                <StatePill state={capability.state} label={capability.stateLabel} testId={`${idPrefix}-media-${kind}-state`} />
              </div>
              <div style={{ fontSize: 12, color: mutedTextColor }}>
                {kind === 'iso' ? 'Installation Console or external creation' : 'Kernel, initrd, root filesystem and optional iPXE script · Installation Console or external creation'}
              </div>
              <div style={{ marginTop: 4 }}>
                {media.stages.map((stage) => (
                  <div
                    key={stage.id}
                    data-testid={`${idPrefix}-stage-${kind}-${stage.id}`}
                    data-status={stage.status}
                    style={{ fontSize: 12, marginTop: 2, color: mutedTextColor }}
                  >
                    <span aria-hidden="true" style={{ display: 'inline-block', width: 16 }}>{STAGE_MARK[stage.status]}</span>
                    <strong style={{ color: '#151515' }}>{`${stage.label}: ${STAGE_LABEL[stage.status]}`}</strong>
                    <span>{` — ${stage.detail}`}</span>
                  </div>
                ))}
              </div>
              <div style={{ fontSize: 12, color: mutedTextColor, marginTop: 4 }}>{media.commandNote}</div>
              <pre style={{ margin: '4px 0', padding: 8, fontSize: 12, overflow: 'auto', border: `1px solid ${borderColor}`, borderRadius: 4 }}>
                {media.commands.join('\n')}
              </pre>
              {kind === 'pxe' && (
                <details style={{ marginTop: 4 }} data-testid={`${idPrefix}-media-pxe-files`}>
                  <summary style={{ cursor: 'pointer', fontSize: 12 }}>PXE file list</summary>
                  <ul style={{ margin: '4px 0 0 18px', fontSize: 12, color: mutedTextColor }}>
                    {bootArtifacts.map((item) => (
                      <li key={item.id}>{item.name}</li>
                    ))}
                  </ul>
                </details>
              )}
              <details style={{ marginTop: 4 }}>
                <summary style={{ cursor: 'pointer', fontSize: 12 }}>{kind === 'iso' ? 'ISO validation rows' : 'PXE validation rows'}</summary>
                <CapabilityBody capability={capability} idPrefix={idPrefix} mutedTextColor={mutedTextColor} />
              </details>
            </div>
          );
        })}
        <details style={{ marginTop: 8 }} data-testid={`${idPrefix}-media-instructions`}>
          <summary style={{ cursor: 'pointer', fontSize: 13 }}>Manual installation instructions</summary>
          <div style={{ fontSize: 12, color: mutedTextColor, marginTop: 4 }}>
            Prefer Generate ISO or Generate PXE on the Installation Console. The commands above match the handoff bundle for Method A.
          </div>
        </details>
      </div>

      <div style={{ border: `1px solid ${borderColor}`, borderRadius: 4, padding: '8px 12px', marginBottom: 8 }} data-testid={`${idPrefix}-cap-bundle`} data-state={byId.bundle.state}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontWeight: 600 }}>
          <span>Download handoff bundle</span>
          <StatePill state={byId.bundle.state} label={byId.bundle.stateLabel} testId={`${idPrefix}-cap-bundle-state`} />
        </div>
        <div style={{ marginTop: 6 }}>
          <Checkbox
            id={`${idPrefix}-handoff-secrets`}
            data-testid={`${idPrefix}-handoff-secrets`}
            label="Include the pull secret, SSH key and registry certificate"
            description={includeSecrets
              ? 'The ZIP will contain install-config.yaml with your pull secret and SSH key, and credentials/pull-secret.json. Keep it private.'
              : 'Off: install-config.redacted.yaml holds placeholders. That bundle documents the plan but cannot create boot media. The box clears after every download.'}
            isChecked={includeSecrets}
            onChange={(_, checked) => onIncludeSecrets && onIncludeSecrets(checked)}
          />
        </div>
        {includeSecrets && (
          <div
            role="alert"
            data-testid={`${idPrefix}-handoff-secrets-warning`}
            style={{ marginTop: 8, padding: '8px 12px', border: '1px solid #c9190b', borderRadius: 4, fontSize: 13 }}
          >
            <strong>This file will hold credentials.</strong>
            {' It will contain your pull secret and SSH public key in plain text. Treat it like a password: do not mail, commit, attach or share it, store it only where you keep other secrets, and delete it once the boot media is built. Nothing is saved on the server, and the box clears after this download.'}
          </div>
        )}
        <div style={{ marginTop: 8 }}>
          <Button
            variant="secondary"
            data-testid={`${idPrefix}-handoff-download`}
            isDisabled={busy || !handoff.summary.canExportBundle}
            onClick={onDownloadBundle}
          >
            {busy ? <><Spinner size="sm" aria-label="Preparing bundle" /> Download handoff bundle</> : (includeSecrets ? 'Download handoff bundle with credentials' : 'Download handoff bundle')}
          </Button>
          {!handoff.summary.canExportBundle && (
            <span style={{ fontSize: 13, color: mutedTextColor, marginLeft: 8 }}>Available once the configuration passes.</span>
          )}
        </div>
      </div>

      <details
        style={{ marginTop: 8 }}
        data-testid={`${idPrefix}-validation-details`}
        open={Boolean(
          attention.length
          || ['needs_configuration', 'blocked'].includes(byId.cluster?.state)
          || ['needs_configuration', 'blocked'].includes(byId.nodes?.state)
          || ['needs_configuration', 'blocked'].includes(byId.disconnected?.state)
        )}
      >
        <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>Detailed validation results</summary>
        <div style={{ marginTop: 8 }}>
          {['cluster', 'nodes', 'disconnected'].filter((id) => byId[id]).map((id) => (
            <div
              key={id}
              data-testid={`${idPrefix}-cap-${id}`}
              data-state={byId[id].state}
              style={{ border: `1px solid ${borderColor}`, borderRadius: 4, padding: '8px 12px', marginBottom: 8 }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 600 }}>
                <span>{byId[id].label}</span>
                <StatePill state={byId[id].state} label={byId[id].stateLabel} testId={`${idPrefix}-cap-${id}-state`} />
              </div>
              <div style={{ fontSize: 12, color: mutedTextColor }}>{byId[id].summary}</div>
              <CapabilityBody capability={byId[id]} idPrefix={idPrefix} mutedTextColor={mutedTextColor} />
            </div>
          ))}
        </div>
      </details>

      <details style={{ marginTop: 8 }} data-testid={`${idPrefix}-technical-inventory`}>
        <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>Technical artifact inventory</summary>
        <div style={{ marginTop: 6 }}>
          {artifacts.map((item) => (
            <div
              key={item.id}
              data-testid={`${idPrefix}-artifact-${item.id}`}
              data-status={item.status}
              style={{ fontSize: 12, padding: '4px 0', borderTop: `1px solid ${borderColor}` }}
            >
              <strong style={{ color: ARTIFACT_COLOR[item.status] }}>{`[${item.statusLabel}] `}</strong>
              <code>{item.name}</code>
              <span style={{ color: mutedTextColor }}>{` — ${item.producedBy}; ${item.where}`}</span>
              <div style={{ color: mutedTextColor }}>{item.detail}</div>
              {item.sha256 ? <div style={{ color: mutedTextColor }}>sha256: {item.sha256}</div> : null}
            </div>
          ))}
        </div>
      </details>

      <div data-testid={`${idPrefix}-cap-execution`} data-state={byId.execution.state} style={{ fontSize: 13, color: mutedTextColor, marginTop: 10 }}>
        {`Start installation: `}
        <StatePill state={byId.execution.state} label={byId.execution.stateLabel} testId={`${idPrefix}-cap-execution-state`} />
        {` — ${byId.execution.rows[0]?.detail || ''}`}
      </div>

      <details style={{ marginTop: 10 }} data-testid={`${idPrefix}-steps`}>
        <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>Before the nodes boot</summary>
        <ol style={{ margin: '4px 0 0 18px', fontSize: 13 }}>
          {handoff.steps.map((step) => (
            <li key={step.n}><strong>{step.label}.</strong> {step.detail}</li>
          ))}
        </ol>
      </details>
    </div>
  );
}
