import React, { useState } from 'react';
import { ExpandableSection } from '@patternfly/react-core';

/**
 * Step 6: a short, plain message when the console is not showing the current draft's run.
 *
 *   new-run   the default after the form changed or a file was imported: the draft is shown, and
 *             the earlier run is one click away.
 *   history   the user opened the earlier run on purpose. Back to the draft is one click.
 *   running   a run is executing for an earlier configuration. It is never hidden.
 *
 * Collapsed by default so Installation progress stays the focus. Title and short description stay
 * visible; the previous/current comparison and actions expand on demand. Expansion state is local
 * and is never driven by polling or monitoring updates.
 *
 * No JSON, no component maps, no fingerprints. The field-by-field differences are behind "View
 * changes". Props are plain text and callbacks, so nothing here can read a credential.
 */
export default function PriorRunNotice({
  mode,
  comparison,
  changes = [],
  runId = '',
  onViewPrevious,
  onBackToDraft,
  onReview,
  textColor,
  mutedTextColor,
  borderColor,
  isDark
}) {
  const [expanded, setExpanded] = useState(false);

  if (!mode || !comparison) return null;
  const copy = {
    'new-run': {
      title: 'Previous run is saved separately',
      body: 'The last run used an older configuration. Your current configuration has not been run.',
      testId: 'prior-run-notice'
    },
    history: {
      title: 'You\u2019re viewing a previous run',
      body: 'This run used an older configuration. Your current changes are saved separately and haven\u2019t been executed.',
      testId: 'prior-run-history-banner'
    },
    running: {
      title: 'A run is in progress',
      body: 'This run started with an earlier configuration. Your current configuration has not been run, and a new run can start when this one finishes.',
      testId: 'active-run-notice'
    }
  }[mode];
  if (!copy) return null;

  const cell = (label, part, tone) => (
    <div style={{ minWidth: 180 }}>
      <div style={{ fontSize: 12, color: mutedTextColor }}>{label}</div>
      <div style={{ fontWeight: 700 }}>{part.environment}</div>
      <div style={{ fontSize: 13 }}>{part.operation}</div>
      <span
        style={{
          display: 'inline-block',
          marginTop: 4,
          padding: '1px 8px',
          borderRadius: 10,
          fontSize: 12,
          background: tone === 'good' ? (isDark ? '#1e4f18' : '#e7f1e1') : (isDark ? '#3a3a3a' : '#ececec'),
          color: textColor
        }}
      >
        {part.status}
      </span>
    </div>
  );

  return (
    <div
      role="status"
      data-testid={copy.testId}
      data-mode={mode}
      data-expanded={expanded ? 'true' : 'false'}
      style={{
        margin: '8px 0 10px',
        padding: '10px 12px',
        borderRadius: 6,
        border: `1px solid ${borderColor}`,
        background: isDark ? '#1f1f1f' : '#f5f9ff',
        color: textColor
      }}
    >
      <ExpandableSection
        isExpanded={expanded}
        onToggle={(_, next) => setExpanded(Boolean(next))}
        toggleContent={(
          <span data-testid="prior-run-notice-toggle" style={{ display: 'block', textAlign: 'left' }}>
            <span style={{ fontWeight: 700, display: 'block', marginBottom: 2 }}>{copy.title}</span>
            <span style={{ fontSize: 13, fontWeight: 400, display: 'block' }}>{copy.body}</span>
          </span>
        )}
      >
        <div style={{ display: 'flex', gap: 28, flexWrap: 'wrap', marginTop: 4 }} data-testid="prior-run-comparison">
          {cell('Previous run', comparison.previous, comparison.previous.status === 'Completed' ? 'good' : 'neutral')}
          {cell('Current configuration', comparison.current, 'neutral')}
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
          {mode === 'new-run' && onViewPrevious && (
            <button type="button" className="pf-v6-c-button pf-m-link pf-m-inline" data-testid="prior-run-view" onClick={onViewPrevious}>
              View previous run
            </button>
          )}
          {mode === 'history' && onBackToDraft && (
            <button type="button" className="pf-v6-c-button pf-m-secondary" data-testid="prior-run-back" onClick={onBackToDraft}>
              Back to current configuration
            </button>
          )}
          {mode !== 'running' && onReview && (
            <button type="button" className="pf-v6-c-button pf-m-link pf-m-inline" data-testid="prior-run-review" onClick={onReview}>
              Review &amp; Validate
            </button>
          )}
        </div>
        {mode === 'history' && (
          <p style={{ margin: '6px 0 0', fontSize: 12, color: mutedTextColor }}>
            To execute your new configuration, return to Review &amp; Validate and start a new run.
          </p>
        )}
        {changes.length > 0 && (
          <details style={{ marginTop: 6 }} data-testid="prior-run-changes">
            <summary style={{ cursor: 'pointer', fontSize: 12, color: mutedTextColor }}>View changes</summary>
            <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12, color: mutedTextColor }}>
              {changes.map((change) => (
                <li key={change.key}><strong>{change.label}</strong>: {change.text}</li>
              ))}
            </ul>
            {runId ? <p style={{ margin: '6px 0 0', fontSize: 12, color: mutedTextColor }}>Run {runId}</p> : null}
          </details>
        )}
      </ExpandableSection>
    </div>
  );
}
