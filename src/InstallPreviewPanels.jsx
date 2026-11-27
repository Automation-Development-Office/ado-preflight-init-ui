import React, { useState } from 'react';
import { Button, ExpandableSection, Label } from '@patternfly/react-core';

/**
 * Draws the generated AutoShift values and the airgap mapping.
 *
 * Shared by Install OpenShift (Step 4) and Review & Validate (Step 5). It only shows
 * text and offers a local file download. It never saves, publishes, applies or mirrors
 * anything, and every panel states that in its own words.
 */

const STATE_COLORS = { generated: 'green', blocked: 'red' };

function StatusRow({ label, done, text }) {
  return (
    <div style={{ display: 'flex', gap: 8, fontSize: 13, marginBottom: 2 }}>
      <span aria-hidden="true" style={{ color: done ? '#3e8635' : '#6a6e73', minWidth: 16 }}>{done ? '✓' : '○'}</span>
      <span><strong>{label}</strong> — {text}</span>
    </div>
  );
}

function FileBlock({ file, onDownload, borderColor }) {
  const [open, setOpen] = useState(false);
  return (
    <ExpandableSection
      toggleText={file.path}
      isExpanded={open}
      onToggle={(_, expanded) => setOpen(expanded)}
      data-testid={`preview-file-${file.name}`}
    >
      <div style={{ fontSize: 12, marginBottom: 6 }}>{file.description}</div>
      <pre
        style={{
          margin: 0,
          padding: 8,
          maxHeight: 360,
          overflow: 'auto',
          fontSize: 12,
          border: `1px solid ${borderColor}`,
          borderRadius: 4,
          whiteSpace: 'pre'
        }}
      >
        {file.content}
      </pre>
      <div style={{ marginTop: 6 }}>
        <Button variant="secondary" size="sm" onClick={() => onDownload(file.name, file.content)}>
          Download {file.name}
        </Button>
      </div>
    </ExpandableSection>
  );
}

function List({ title, items, color }) {
  if (!items || !items.length) return null;
  return (
    <div style={{ marginTop: 8, fontSize: 13 }}>
      <span style={{ fontWeight: 600, color }}>{title}</span>
      <ul style={{ margin: '4px 0 0 18px' }}>
        {items.map((item) => {
          const key = typeof item === 'string' ? item : (item.id || item.label);
          const body = typeof item === 'string' ? item : `${item.label}: ${item.detail}`;
          return (
            <li key={key}>
              {body}
              {item.command && <div><code>{item.command}</code></div>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export default function InstallPreviewPanels({
  previews,
  onDownload,
  mutedTextColor = '#6a6e73',
  borderColor = '#d2d2d2'
}) {
  if (!previews || !previews.length) return null;
  return (
    <div data-testid="install-previews" style={{ marginTop: 12 }}>
      {previews.map((preview) => (
        <div
          key={preview.id}
          data-testid={`preview-${preview.id}`}
          style={{ border: `1px solid ${borderColor}`, borderRadius: 6, padding: 12, marginBottom: 12 }}
        >
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <strong>{preview.title}</strong>
            <Label color={STATE_COLORS[preview.state] || 'grey'} isCompact>{preview.stateLabel}</Label>
          </div>
          <div style={{ fontSize: 12, color: mutedTextColor, margin: '6px 0' }}>
            {preview.statement}
            {preview.claims ? ` ${preview.claims}` : ''}
          </div>

          {preview.statuses && (
            <div style={{ margin: '8px 0' }}>
              <StatusRow label="Generated" done text="the imageset and instructions exist as text." />
              <StatusRow label="Mirrored" done={false} text="not done. Preflight does not run oc-mirror." />
              <StatusRow label="Ready" done={false} text="not verified. The registry, artifacts and credentials are not checked." />
            </div>
          )}

          {preview.repo && (
            <div style={{ fontSize: 13, marginBottom: 6 }}>
              Values repository: {preview.repo.url || '(not set)'} ({preview.repo.shared ? `Step 2 Git, folder ${preview.repo.path}` : 'separate'}, branch {preview.repo.branch})
            </div>
          )}
          {preview.schema && !preview.schema.ok && (
            <List title="Schema problems" items={preview.schema.issues.map((issue) => issue.message)} color="#c9190b" />
          )}
          {preview.schema && preview.schema.ok && preview.files.length > 0 && (
            <div style={{ fontSize: 12, color: mutedTextColor }}>
              Structure checked against AutoShift {preview.schema.revision.commit.slice(0, 8)}. This is not a Helm render.
            </div>
          )}

          <List title="Cannot be generated yet" items={preview.errors} color="#c9190b" />
          <List title="Warnings" items={preview.warnings} color="#8a6d3b" />

          {preview.imagesetValidation && (
            <div style={{ fontSize: 12, color: preview.imagesetValidation.ok ? mutedTextColor : '#c9190b', marginTop: 4 }}>
              {preview.imagesetValidation.ok
                ? `Structure checked against oc-mirror v2alpha1 (${preview.imagesetValidation.revision.commit.slice(0, 8)}). oc-mirror was not run and no image was checked.`
                : `The imageset does not match oc-mirror v2alpha1: ${preview.imagesetValidation.issues.map((issue) => issue.message).join(' ')}`}
            </div>
          )}

          {preview.assessment && (
            <div data-testid="airgap-assessment" style={{ marginTop: 8, fontSize: 13 }}>
              <span style={{ fontWeight: 600 }}>How complete this mapping is: </span>
              {(preview.contentStatuses || []).map((status) => (
                <span key={status.id} title={status.meaning} style={{ marginRight: 10 }}>
                  {preview.assessment[status.id] || 0} {status.label.toLowerCase()}
                </span>
              ))}
            </div>
          )}

          {preview.artifacts && preview.artifacts.length > 0 && (
            <div style={{ marginTop: 8, fontSize: 13 }}>
              <span style={{ fontWeight: 600 }}>Required content found</span>
              <ul style={{ margin: '4px 0 0 18px' }}>
                {preview.artifacts.map((artifact) => (
                  <li key={`${artifact.kind}-${artifact.name}`}>
                    {artifact.status && (
                      <strong data-testid={`artifact-status-${artifact.status}`} style={{ marginRight: 6 }}>
                        [{String(artifact.status).replace(/^./, (c) => c.toUpperCase())}]
                      </strong>
                    )}
                    {artifact.name} <span style={{ color: mutedTextColor }}>({artifact.origin}; {artifact.representedBy})</span>
                    {artifact.statusReason && (
                      <div style={{ color: mutedTextColor, fontSize: 12 }}>{artifact.statusReason}</div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <List title="Not carried over" items={preview.unsupported} color="#8a6d3b" />
          {preview.withheld && preview.withheld.length > 0 && (
            <List
              title="Kept out of the files"
              items={preview.withheld.map((item) => `${item.label}: ${item.reason}`)}
              color={mutedTextColor}
            />
          )}
          {preview.companionGaps && (
            <ExpandableSection toggleText="What the Airgap Architect companion cannot represent">
              <ul style={{ margin: '4px 0 0 18px', fontSize: 13 }}>
                {preview.companionGaps.map((gap) => <li key={gap.id}>{gap.label}: {gap.detail}</li>)}
              </ul>
            </ExpandableSection>
          )}
          <List title="Notes" items={preview.notes} color={mutedTextColor} />

          {preview.files.map((file) => (
            <FileBlock key={file.path} file={file} onDownload={onDownload} borderColor={borderColor} />
          ))}
        </div>
      ))}
    </div>
  );
}
