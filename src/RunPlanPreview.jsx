import React, { useEffect, useState } from 'react';
import { Button, ExpandableSection } from '@patternfly/react-core';

/**
 * Step 5 "Run plan" panel. Renders the view model from buildRunPlanView (runPlanView.mjs).
 *
 * Text only. No credential value and no fingerprint is ever passed to it. Edit buttons call
 * `onNavigate(target)` with a target already mapped to a real place (never a dead link).
 */

const SEVERITY_COLOR = { error: '#c9190b', warning: '#8a6d3b', info: '#6a6e73' };

function Section({ title, testId, children, count }) {
  return (
    <div style={{ marginTop: 12 }} data-testid={testId}>
      <div style={{ fontWeight: 700, marginBottom: 4 }}>
        {title}{typeof count === 'number' ? ` (${count})` : ''}
      </div>
      {children}
    </div>
  );
}

function Bullet({ children, color }) {
  return <li style={{ fontSize: 13, marginBottom: 4, color: color || undefined }}>{children}</li>;
}

const STATUS_COLOR = { info: '#6a6e73', success: '#3e8635', warning: '#8a6d3b', danger: '#c9190b' };

/**
 * Status of the server review (C4): loading, error, expired, ready. `status` is text only
 * ({tone, title, message, canReviewAgain}); the review token never reaches this component.
 */
function ReviewStatus({ status, onReviewAgain, isDark }) {
  const color = STATUS_COLOR[status.tone] || STATUS_COLOR.info;
  return (
    <div
      role={status.tone === 'danger' || status.tone === 'warning' ? 'alert' : 'status'}
      data-testid="run-plan-review-status"
      data-tone={status.tone}
      style={{
        padding: '8px 10px',
        marginBottom: 8,
        border: `1px solid ${color}`,
        borderRadius: 6,
        background: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.02)',
        fontSize: 13
      }}
    >
      <strong style={{ color }}>{status.title}</strong>
      {status.message ? <span>{` ${status.message}`}</span> : null}
      {status.canReviewAgain && onReviewAgain ? (
        <Button type="button" variant="link" isInline onClick={onReviewAgain} style={{ marginLeft: 8 }} data-testid="run-plan-review-again">
          Review again
        </Button>
      ) : null}
    </div>
  );
}

export default function RunPlanPreview({ view, status = null, extra = null, onReviewAgain = null, onNavigate, isDark, borderColor, mutedTextColor }) {
  const initiallyOpen = Boolean(view) && (view.execution.blocked === true || view.mode !== 'wizard' || Boolean(status));
  const [open, setOpen] = useState(initiallyOpen);
  // The plan arrives after the server answers: open it then. The user can still collapse it.
  useEffect(() => { if (initiallyOpen) setOpen(true); }, [initiallyOpen]);
  if (!view && !status) return null;
  if (!view) {
    return (
      <div
        data-testid="run-plan-preview"
        style={{ marginTop: 16, padding: '12px 14px', border: `1px solid ${borderColor}`, borderRadius: 8 }}
      >
        <ReviewStatus status={status} onReviewAgain={onReviewAgain} isDark={isDark} />
        {extra}
      </div>
    );
  }
  const { execution } = view;
  const blocked = execution.blocked === true;

  return (
    <div
      data-testid="run-plan-preview"
      style={{
        marginTop: 16,
        padding: '12px 14px',
        border: `1px solid ${blocked ? '#f0ad4e' : borderColor}`,
        borderRadius: 8,
        background: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.02)'
      }}
    >
      {/* Always visible, even when the plan below is collapsed: review state and the run choices. */}
      {status ? <ReviewStatus status={status} onReviewAgain={onReviewAgain} isDark={isDark} /> : null}
      {extra}
      <ExpandableSection
        toggleText={`${view.heading}: ${view.requested}`}
        isExpanded={open}
        onToggle={(_, expanded) => setOpen(expanded)}
      >
        {blocked && !status ? (
          <div
            role="alert"
            data-testid="run-plan-preview-blocked"
            style={{
              padding: '8px 10px',
              border: '1px solid #f0ad4e',
              borderRadius: 6,
              background: isDark ? 'rgba(240,173,78,0.12)' : 'rgba(240,173,78,0.08)',
              color: '#8a6d3b',
              fontSize: 13
            }}
          >
            <strong>{execution.title}.</strong> {execution.message}
          </div>
        ) : (!status ? (
          <p style={{ margin: 0, fontSize: 13, color: mutedTextColor }}>{execution.message}</p>
        ) : null)}

        <Section title="Scope" testId="run-plan-scope">
          <div style={{ fontSize: 13 }}><strong>Requested:</strong> {view.requested}</div>
          <div style={{ fontSize: 13 }}><strong>Bootstrap can run:</strong> {view.executable.label}</div>
          <div style={{ fontSize: 12, color: mutedTextColor }}>{view.executable.reason}</div>
          {view.executable.differsFromRequest ? (
            <div style={{ fontSize: 12, color: '#8a6d3b', marginTop: 4 }}>
              What can run differs from what was asked. See Limitations below.
            </div>
          ) : null}
        </Section>

        <Section title="Included in this run" testId="run-plan-included" count={view.included.length}>
          {view.included.length === 0 ? (
            <div style={{ fontSize: 13, color: mutedTextColor }}>Nothing.</div>
          ) : (
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {view.included.map((op) => (
                <Bullet key={op.id}>
                  <strong>{op.label}</strong>
                  {op.sources.length ? <span style={{ color: mutedTextColor }}>{` (${op.sources.join(', ')})`}</span> : null}
                  {op.detail ? <div style={{ fontSize: 12, color: mutedTextColor }}>{op.detail}</div> : null}
                </Bullet>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Saved, not run this time" testId="run-plan-excluded" count={view.excluded.length}>
          {view.excluded.length === 0 ? (
            <div style={{ fontSize: 13, color: mutedTextColor }}>Nothing is skipped.</div>
          ) : (
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {view.excluded.map((op) => (
                <Bullet key={op.id}>
                  <strong>{op.label}</strong>
                  <div style={{ fontSize: 12, color: mutedTextColor }}>
                    {[op.reason, op.how, op.savedNote].filter(Boolean).join(' ')}
                  </div>
                </Bullet>
              ))}
            </ul>
          )}
        </Section>

        {view.dependencies.length > 0 ? (
          <Section title="Dependencies" testId="run-plan-dependencies" count={view.dependencies.length}>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {view.dependencies.map((dep) => (
                <Bullet key={dep.id} color={dep.satisfied ? undefined : SEVERITY_COLOR.error}>
                  <strong>{dep.label}</strong>
                  {dep.autoIncluded ? ' (added automatically)' : ''}
                  {dep.satisfied ? ' ✓' : ` — missing: ${dep.missing.join(', ')}`}
                  {dep.requiredBy.length ? (
                    <div style={{ fontSize: 12, color: mutedTextColor }}>Needed by {dep.requiredBy.join(', ')}.</div>
                  ) : null}
                </Bullet>
              ))}
            </ul>
          </Section>
        ) : null}

        {view.conflicts.length > 0 ? (
          <Section title="Conflicts" testId="run-plan-conflicts" count={view.conflicts.length}>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {view.conflicts.map((c) => (
                <Bullet key={c.id} color={SEVERITY_COLOR[c.severity]}>
                  {c.message}
                  {c.edit ? (
                    <Button type="button" variant="link" isInline onClick={() => onNavigate(c.edit)} style={{ marginLeft: 6 }}>
                      {c.edit.label}
                    </Button>
                  ) : null}
                </Bullet>
              ))}
            </ul>
          </Section>
        ) : null}

        {view.limitations.length > 0 ? (
          <Section title="Limitations of the engine" testId="run-plan-limitations" count={view.limitations.length}>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {view.limitations.map((l) => (
                <Bullet key={`${l.code}-${l.asked}`}>
                  <div><strong>Asked:</strong> {l.asked}. <strong>Will run:</strong> {l.willRun}.</div>
                  <div style={{ fontSize: 12, color: mutedTextColor }}>{l.why}</div>
                </Bullet>
              ))}
            </ul>
          </Section>
        ) : null}

        {view.sideEffects.length > 0 ? (
          <Section title="Unavoidable side effects" testId="run-plan-side-effects" count={view.sideEffects.length}>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {view.sideEffects.map((s) => (
                <Bullet key={`${s.operation}-${s.effect}`}>
                  <strong>{s.operation}:</strong> {s.effect}
                  {s.note ? <div style={{ fontSize: 12, color: mutedTextColor }}>{s.note}</div> : null}
                </Bullet>
              ))}
            </ul>
          </Section>
        ) : null}

        <Section title="Problems to fix" testId="run-plan-issues" count={view.issues.length}>
          {view.issues.length === 0 ? (
            <div style={{ fontSize: 13, color: mutedTextColor }}>None found for this plan.</div>
          ) : (
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {view.issues.map((issue) => (
                <Bullet key={issue.id} color={SEVERITY_COLOR[issue.severity]}>
                  {issue.message}
                  <Button
                    type="button"
                    variant="link"
                    isInline
                    onClick={() => onNavigate(issue.target)}
                    style={{ marginLeft: 6 }}
                    data-testid="run-plan-issue-edit"
                  >
                    {issue.target.label}
                  </Button>
                </Bullet>
              ))}
            </ul>
          )}
        </Section>
      </ExpandableSection>
    </div>
  );
}
