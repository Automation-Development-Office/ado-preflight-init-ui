import React from 'react';
import { Alert } from '@patternfly/react-core';

/**
 * Step 6: the previous run, shown as history next to a new focused request (C4 regression fix).
 * Renders `describePriorRun()` text only. No token, payload, credential or log text reaches it.
 */
const VARIANT = { info: 'info', success: 'success', warning: 'warning', danger: 'danger' };

export default function PreviousRunHistory({ info }) {
  if (!info) return null;
  return (
    <Alert
      variant={VARIANT[info.tone] || 'info'}
      isInline
      isPlain
      title={`${info.title}: ${info.outcomeLabel}${info.runId ? ` (${info.runId})` : ''}`}
      data-testid="previous-run-history"
      data-outcome={info.outcome}
      style={{ marginBottom: 8 }}
    >
      <div style={{ fontSize: 13 }}>{info.detail}</div>
      <div style={{ fontSize: 12, marginTop: 4, opacity: 0.85 }}>{info.note}</div>
    </Alert>
  );
}
