import React from 'react';

/**
 * Step 5: "What this run covers".
 *
 * Replaces the modal that used to open when a Quick Action was saved. It is plain content next to
 * the plan, so it never interrupts navigation and the choice can be changed while looking at the
 * server's review. The focused operation is the default. Choosing another option only asks the
 * server to review a different plan: nothing is saved, deselected or deleted by this control, and
 * the Step 4 selection is not changed.
 *
 * Text and ids only. No credential value.
 */
export const SCOPE_OPTIONS = Object.freeze([
  { mode: 'quick-only', label: (operation) => `${operation} only`, hint: 'Default. Runs just this operation.' },
  {
    mode: 'quick-plus-selected',
    label: (operation) => `${operation} plus the selected components`,
    hint: 'Also runs the components that can run with it.'
  },
  {
    mode: 'wizard',
    label: () => 'Run everything saved (current behavior)',
    hint: 'The full saved Bootstrap, as before Quick Actions.'
  }
]);

export default function RunScopeSelector({
  operationLabel,
  unrelated = [],
  mode = null,
  stale = false,
  onChange,
  disabled = false,
  mutedTextColor
}) {
  if (!unrelated.length) return null;
  return (
    <div data-testid="run-scope-selector" style={{ marginTop: 12, fontSize: 13 }}>
      <div style={{ fontWeight: 700, marginBottom: 4 }}>What this run covers</div>
      <div style={{ fontSize: 12, color: mutedTextColor, marginBottom: 6 }}>
        Also selected in Step 4 (kept as saved, never removed by this choice):{' '}
        {unrelated.map((item) => item.label).join(', ')}.
      </div>
      {stale && (
        <div role="status" data-testid="run-scope-stale" style={{ fontSize: 12, marginBottom: 6 }}>
          The Step 4 selection changed, so the earlier choice no longer applies. Choose again.
        </div>
      )}
      {SCOPE_OPTIONS.map((option) => (
        <label key={option.mode} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginBottom: 4 }}>
          <input
            type="radio"
            name="run-scope-mode"
            data-testid={`run-scope-${option.mode}`}
            checked={!stale && mode === option.mode}
            disabled={disabled}
            onChange={() => onChange(option.mode)}
          />
          <span>
            {option.label(operationLabel)}
            <span style={{ display: 'block', fontSize: 12, color: mutedTextColor }}>{option.hint}</span>
          </span>
        </label>
      ))}
      <div style={{ fontSize: 12, color: mutedTextColor }}>
        Step 5 asks the server to review exactly what would run, and Bootstrap runs only what the server reviewed.
      </div>
    </div>
  );
}
