import React from 'react';
import { Button, Label } from '@patternfly/react-core';

/**
 * Step 6 Execution Summary: the one card that says what is being run, where, and how far along it
 * is. Renders `buildExecutionSummary()` text only. It never receives the review token, the payload,
 * or a credential. See src/executionSummary.mjs for what each field means and why saved
 * configuration is never shown as executed scope.
 *
 * Phases are shown as the server reports them: accepted is not running, running is not succeeded,
 * and a lost connection is "outcome unknown", never success.
 */
const LABEL_COLOR = { info: 'blue', success: 'green', warning: 'orange', danger: 'red' };

function Field({ id, label, children, wide = false }) {
  if (children === undefined || children === null || children === '') return null;
  return (
    <div className={`ado-exec-summary-field${wide ? ' is-wide' : ''}`} data-testid={`execution-summary-${id}`}>
      <dt className="ado-exec-summary-label">{label}</dt>
      <dd className="ado-exec-summary-value">{children}</dd>
    </div>
  );
}

export default function ExecutionSummary({ model, onReview = null, onEditOperation = null, onViewRunHistory = null }) {
  if (!model) return null;
  const color = LABEL_COLOR[model.tone] || 'blue';
  return (
    <section
      className="ado-exec-summary"
      data-testid="execution-summary"
      data-mode={model.mode}
      data-phase={model.phase}
      data-state={model.stateLabel}
      aria-label="Execution Summary"
    >
      <div className="ado-exec-summary-header">
        <h3 className="ado-exec-summary-title">Execution Summary</h3>
        <Label color={color} isCompact data-testid="execution-summary-state">{model.stateLabel}</Label>
        {model.simulation ? <Label isCompact variant="outline" data-testid="execution-summary-simulation">Simulation</Label> : null}
      </div>

      {model.currentRequestLabel ? (
        <div className="ado-exec-summary-line" data-testid="current-run-state">{model.currentRequestLabel}</div>
      ) : null}

      <dl className="ado-exec-summary-grid">
        {model.requested ? (
          <Field id="requested" label="Requested scope" wide>
            <span data-testid="focused-run-scope">{model.requested}</span>
          </Field>
        ) : null}
        {model.operation ? <Field id="operation" label="Operation">
          <span>{model.operation}</span>
          {onEditOperation ? (
            <>
              {' '}
              <Button type="button" variant="link" isInline onClick={onEditOperation} style={{ padding: 0 }}>
                Edit
              </Button>
            </>
          ) : null}
          {model.operationDetail ? <div className="ado-exec-summary-sub">{model.operationDetail}</div> : null}
        </Field> : null}
        {model.phaseRow ? <Field id="phase" label={model.phaseRow.label}>{model.phaseRow.value}</Field> : null}
        <Field id="environment" label="Environment">{model.environment}</Field>
        {model.targets.map((target) => (
          <Field key={target.id} id={`target-${target.id}`} label={target.label}>
            <span className="ado-exec-summary-break">{target.value}</span>
          </Field>
        ))}
        {model.run ? <Field id="run-id" label="Run ID"><span className="ado-exec-summary-break">{model.run.runId}</span></Field> : null}
        {model.run && model.run.fingerprint ? (
          <Field id="fingerprint" label="Config fingerprint"><span className="ado-exec-summary-break">{model.run.fingerprint}</span></Field>
        ) : null}
        {model.run && model.run.time ? <Field id="elapsed" label={model.run.timeLabel}>{model.run.time}</Field> : null}
        {model.statusRows.map((row) => (
          <Field key={row.id} id={`status-${row.id}`} label={row.label}>{row.value}</Field>
        ))}
        {model.included.length > 0 ? (
          <Field id="included" label={`In this run (${model.included.length})`} wide>{model.includedText}</Field>
        ) : null}
        {model.excluded.length > 0 ? (
          <Field id="excluded" label="Saved, not in this run" wide>{model.excludedText}</Field>
        ) : null}
      </dl>

      {model.resultsPanel ? (
        <div
          className={`ado-exec-results-panel tone-${model.resultsPanel.tone || 'info'}`}
          data-testid="execution-results-panel"
        >
          <div className="ado-exec-results-headline">{model.resultsPanel.headline}</div>
          {model.resultsPanel.subtitle ? (
            <div className="ado-exec-results-subtitle">{model.resultsPanel.subtitle}</div>
          ) : null}
          <div className="ado-exec-results-stats" data-testid="execution-results-stats">
            {(model.resultsPanel.stats || []).map((stat) => (
              <div key={stat.id} className={`ado-exec-results-stat tone-${stat.tone || 'muted'}`}>
                <div className="ado-exec-results-stat-value">{stat.value}</div>
                <div className="ado-exec-results-stat-label">{stat.label}</div>
              </div>
            ))}
          </div>
          {Array.isArray(model.resultsPanel.notes) && model.resultsPanel.notes.length > 0 ? (
            <ul className="ado-exec-results-notes" data-testid="execution-results-notes">
              {model.resultsPanel.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {Array.isArray(model.playbookResults) && model.playbookResults.length > 0 ? (
        <div className="ado-exec-summary-playbooks" data-testid="execution-summary-playbook-results">
          <div className="ado-exec-summary-playbooks-title">Playbook results</div>
          <table className="ado-exec-summary-playbooks-table">
            <thead>
              <tr>
                <th scope="col">Playbook</th>
                <th scope="col">OK</th>
                <th scope="col">Changed</th>
                <th scope="col">Failed</th>
                <th scope="col">Result</th>
              </tr>
            </thead>
            <tbody>
              {model.playbookResults.map((row) => (
                <tr key={row.name}>
                  <td>{row.name}</td>
                  <td>{row.displayOk}</td>
                  <td>{row.displayChanged}</td>
                  <td>{row.displayFailed}</td>
                  <td data-status={row.status}>{row.statusLabel}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {model.run && model.run.lastEvent ? (
        <div className="ado-exec-summary-line" data-testid="execution-summary-last-event">Last event: {model.run.lastEvent}</div>
      ) : null}
      {model.run && onViewRunHistory ? (
        <div className="ado-exec-summary-line">
          <Button type="button" variant="link" isInline onClick={onViewRunHistory} data-testid="execution-summary-run-history">
            View in Run History
          </Button>
        </div>
      ) : null}
      {model.detail ? <div className="ado-exec-summary-line" data-testid="focused-run-detail">{model.detail}</div> : null}
      {model.message ? <div className="ado-exec-summary-line" data-testid="focused-run-message">{model.message}</div> : null}
      {model.review && onReview ? (
        <div className="ado-exec-summary-recovery" data-testid="focused-run-recovery">
          {model.review.guidance ? (
            <div className="ado-exec-summary-line" data-testid="focused-run-recovery-guidance">{model.review.guidance}</div>
          ) : null}
          <Button
            type="button"
            variant={model.review.prominence === 'primary' ? 'primary' : 'link'}
            isInline={model.review.prominence !== 'primary'}
            onClick={onReview}
            data-testid="focused-run-review"
          >
            {model.review.label}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
