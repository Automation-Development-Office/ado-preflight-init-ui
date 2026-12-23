/**
 * No-AAP Generated Playbooks list — selection + Options + Preview only.
 * Run Selected, Common extra vars, Additional options, and the black command
 * preview live elsewhere in Step 6 (do not duplicate them here).
 */
import React, { useEffect, useRef } from 'react';
import {
  Button,
  Checkbox,
  Radio
} from '@patternfly/react-core';
import {
  availablePlaybookSteps,
  playbookRunnerEmptyDiagnostics
} from './playbookRunnerOffer.mjs';

function groupForPlaybook(playbook) {
  const path = String(playbook || '');
  if (path.includes('/rhbk/')) return 'Keycloak / RHBK';
  if (path.includes('/openshift/')) return 'OpenShift auth';
  if (path.includes('/cert-manager/')) return 'Certificates';
  if (path.includes('/grafana/')) return 'Grafana';
  return 'Other';
}

function PlaybookOptionsDrawer({
  editStep,
  running,
  isDark,
  textColor,
  mutedTextColor,
  borderColor,
  opts,
  fields,
  globalState,
  effectiveState,
  labelWithHelp,
  updateOpts,
  setComponentStepOptions,
  onClearPreview,
  onClose
}) {
  const panelRef = useRef(null);
  const titleId = `ado-playbook-options-title-${editStep.id}`;

  useEffect(() => {
    const previous = document.activeElement;
    const focusable = panelRef.current?.querySelector(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
    );
    focusable?.focus?.();
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (previous && typeof previous.focus === 'function') previous.focus();
    };
  }, [editStep.id, onClose]);

  return (
    <div className="ado-playbook-options-drawer" role="presentation">
      <button
        type="button"
        className="ado-playbook-options-drawer-backdrop"
        aria-label="Close playbook options"
        onClick={onClose}
      />
      <aside
        ref={panelRef}
        className="ado-playbook-options-drawer-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <header className="ado-playbook-options-drawer-head">
          <div>
            <h3 id={titleId}>Options — {editStep.title}</h3>
            <p className="ado-playbook-options-drawer-path">{editStep.playbook || editStep.id}</p>
          </div>
          <Button variant="plain" onClick={onClose} aria-label="Close options">
            ×
          </Button>
        </header>

        <div className="ado-playbook-options-drawer-body">
          <p style={{ margin: 0, color: mutedTextColor, fontSize: 13, lineHeight: 1.5 }}>
            Overrides apply only to this playbook.
            Leave state on <strong>Use common default</strong> to inherit Common extra vars
            (<code>state={globalState}</code>).
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontWeight: 600, fontSize: 14, color: textColor }}>
              State for this playbook
            </div>
            <Radio
              id={`step-state-inherit-${editStep.id}`}
              name={`step-state-${editStep.id}`}
              label={`Use common default (${globalState})`}
              isChecked={!opts.state}
              isDisabled={running}
              onChange={() => {
                const next = { ...opts };
                delete next.state;
                updateOpts(next);
              }}
            />
            <Radio
              id={`step-state-present-${editStep.id}`}
              name={`step-state-${editStep.id}`}
              label="state=present"
              isChecked={opts.state === 'present'}
              isDisabled={running}
              onChange={() => updateOpts({ ...opts, state: 'present' })}
            />
            <Radio
              id={`step-state-absent-${editStep.id}`}
              name={`step-state-${editStep.id}`}
              label="state=absent"
              isChecked={opts.state === 'absent'}
              isDisabled={running}
              onChange={() => updateOpts({ ...opts, state: 'absent' })}
            />
          </div>

          {fields.map((field) => (
            <div key={field.key} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ fontWeight: 600, fontSize: 14, color: textColor }}>
                {labelWithHelp ? labelWithHelp(field.label, field.help) : field.label}
              </div>
              <input
                className="ado-playbook-mono-input"
                style={{ borderColor, background: isDark ? '#151515' : '#fff', color: textColor }}
                value={String(opts[field.key] || '')}
                placeholder={field.placeholder || ''}
                disabled={running}
                onChange={(e) => updateOpts({ ...opts, [field.key]: e.target.value })}
              />
            </div>
          ))}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontWeight: 600, fontSize: 14, color: textColor }}>Ansible flags</div>
            <Checkbox
              id={`step-check-${editStep.id}`}
              label="Check mode (--check)"
              isChecked={Boolean(opts.check)}
              isDisabled={running}
              onChange={(_, checked) => updateOpts({ ...opts, check: checked })}
            />
            <Checkbox
              id={`step-diff-${editStep.id}`}
              label="Diff (--diff)"
              isChecked={Boolean(opts.diff)}
              isDisabled={running}
              onChange={(_, checked) => updateOpts({ ...opts, diff: checked })}
            />
            <label style={{ fontSize: 13, color: textColor }}>
              Verbosity (-v … -vvvv)
              <select
                className="ado-playbook-mono-input"
                style={{
                  marginTop: 6,
                  borderColor,
                  background: isDark ? '#151515' : '#fff',
                  color: textColor
                }}
                value={opts.verbosity === 0 || opts.verbosity ? String(opts.verbosity) : ''}
                disabled={running}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw === '') {
                    const next = { ...opts };
                    delete next.verbosity;
                    updateOpts(next);
                    return;
                  }
                  updateOpts({ ...opts, verbosity: Number(raw) });
                }}
              >
                <option value="">Use console default</option>
                <option value="0">0 (quiet)</option>
                <option value="1">-v</option>
                <option value="2">-vv</option>
                <option value="3">-vvv</option>
                <option value="4">-vvvv</option>
              </select>
            </label>
            <label style={{ fontSize: 13, color: textColor }}>
              Tags (--tags)
              <input
                className="ado-playbook-mono-input"
                style={{
                  marginTop: 6,
                  borderColor,
                  background: isDark ? '#151515' : '#fff',
                  color: textColor
                }}
                value={String(opts.tags || '')}
                placeholder="bootstrap,configure"
                disabled={running}
                onChange={(e) => updateOpts({ ...opts, tags: e.target.value })}
              />
            </label>
            <label style={{ fontSize: 13, color: textColor }}>
              Skip tags (--skip-tags)
              <input
                className="ado-playbook-mono-input"
                style={{
                  marginTop: 6,
                  borderColor,
                  background: isDark ? '#151515' : '#fff',
                  color: textColor
                }}
                value={String(opts.skip_tags || '')}
                placeholder="optional"
                disabled={running}
                onChange={(e) => updateOpts({ ...opts, skip_tags: e.target.value })}
              />
            </label>
            <label style={{ fontSize: 13, color: textColor }}>
              Limit (--limit)
              <input
                className="ado-playbook-mono-input"
                style={{
                  marginTop: 6,
                  borderColor,
                  background: isDark ? '#151515' : '#fff',
                  color: textColor
                }}
                value={String(opts.limit || '')}
                placeholder="hostname or group"
                disabled={running}
                onChange={(e) => updateOpts({ ...opts, limit: e.target.value })}
              />
            </label>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontWeight: 600, fontSize: 14, color: textColor }}>
              {labelWithHelp
                ? labelWithHelp(
                  'Additional -e for this playbook',
                  'Freeform ansible-playbook arguments for this step only (for example -e some_var=value).'
                )
                : 'Additional -e for this playbook'}
            </div>
            <input
              className="ado-playbook-mono-input"
              style={{ borderColor, background: isDark ? '#151515' : '#fff', color: textColor }}
              value={String(opts.extra_args || '')}
              placeholder="-e some_var=value"
              disabled={running}
              onChange={(e) => updateOpts({ ...opts, extra_args: e.target.value })}
            />
          </div>

          <p style={{ margin: 0, color: mutedTextColor, fontSize: 12, lineHeight: 1.45 }}>
            The Vault password from Credentials → Vault is passed to each run through a temporary
            file outside the bootstrap repo and removed when the run ends. Controller credentials are not used in No-AAP mode.
            Effective state for this step: <code>state={effectiveState}</code>.
          </p>
        </div>

        <footer className="ado-playbook-options-drawer-foot">
          <Button
            variant="secondary"
            isDisabled={running}
            onClick={() => {
              setComponentStepOptions((previous) => {
                const next = { ...previous };
                delete next[editStep.id];
                return next;
              });
              onClearPreview?.();
            }}
          >
            Clear overrides
          </Button>
          <span style={{ flex: 1 }} />
          <Button variant="link" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={onClose}>Done</Button>
        </footer>
      </aside>
    </div>
  );
}

export default function PlaybookRunnerPanel({
  expanded = false,
  onToggleExpanded,
  isDark = false,
  textColor = '#151515',
  mutedTextColor = '#6a6e73',
  borderColor = '#d2d2d2',
  bootstrapStatus = 'idle',
  selectionLocked = false,
  playbooksExecutedOnce = false,
  retryFailedStepIds = [],
  onSelectRetryFailed,
  componentPlan = null,
  componentSteps = [],
  setComponentSteps,
  componentStepOptions = {},
  setComponentStepOptions,
  componentStepOptionsEditId = null,
  setComponentStepOptionsEditId,
  componentRunError = '',
  localPreviewMode = 'bootstrap',
  ansibleState = 'present',
  playbookStepOptionFields,
  componentKeyFromPlanStep,
  stepOptionsSummary,
  labelWithHelp,
  previewComponentRun,
  onClearPreview,
  selection = null,
  bootstrapResult = null
}) {
  const steps = availablePlaybookSteps(componentPlan);
  const planOrder = (componentPlan?.steps || []).map((s) => s.id);
  const selectedIndex = Object.fromEntries(componentSteps.map((id, i) => [id, i + 1]));
  const running = bootstrapStatus === 'running' || selectionLocked;
  const selectedCount = componentSteps.length;
  const emptyDiag = playbookRunnerEmptyDiagnostics({
    aapEnabled: false,
    bootstrapStatus,
    componentPlan,
    selection,
    bootstrapResult
  });

  const refreshPreviewForSteps = (nextSteps) => {
    if (localPreviewMode === 'playbooks' && Array.isArray(nextSteps) && nextSteps.length) {
      previewComponentRun?.(nextSteps);
      return;
    }
    onClearPreview?.();
  };

  const moveSelected = (stepId, dir) => {
    if (running) return;
    setComponentSteps((previous) => {
      const idx = previous.indexOf(stepId);
      if (idx < 0) return previous;
      const swap = idx + dir;
      if (swap < 0 || swap >= previous.length) return previous;
      const next = [...previous];
      [next[idx], next[swap]] = [next[swap], next[idx]];
      queueMicrotask(() => refreshPreviewForSteps(next));
      return next;
    });
  };

  const toggleStep = (stepId, checked) => {
    if (running) return;
    setComponentSteps((previous) => {
      let next;
      if (!checked) next = previous.filter((id) => id !== stepId);
      else if (previous.includes(stepId)) next = previous;
      else {
        next = [...previous, stepId];
        next.sort((a, b) => planOrder.indexOf(a) - planOrder.indexOf(b));
      }
      queueMicrotask(() => refreshPreviewForSteps(next));
      return next;
    });
  };

  let lastGroup = null;
  const editStep = componentPlan?.steps?.find((s) => s.id === componentStepOptionsEditId);
  const opts = editStep ? (componentStepOptions[editStep.id] || {}) : {};
  const fields = editStep
    ? playbookStepOptionFields(componentKeyFromPlanStep(editStep))
    : [];
  const globalState = ansibleState === 'absent' ? 'absent' : 'present';
  const effectiveState = opts.state || globalState;
  const updateOpts = (next) => {
    setComponentStepOptions((previous) => ({
      ...previous,
      [editStep.id]: next
    }));
    onClearPreview?.();
  };

  const titleCount = steps.length;
  const headerLabel = titleCount > 0
    ? `Generated Playbooks — ${selectedCount} of ${titleCount} selected`
    : 'Generated Playbooks';

  const noneSelectedHint = steps.length > 0 && selectedCount === 0
    ? 'Select at least one playbook to preview or run. Unchecked playbooks are excluded.'
    : '';

  return (
    <>
      <section
        id="ado-preview-run-playbooks"
        className={`ado-playbook-panel${expanded ? ' is-expanded' : ''}${running ? ' is-locked' : ''}`}
        aria-label="Generated playbooks"
        data-testid="generated-playbooks-runner"
      >
        <button
          type="button"
          id="playbook-runner"
          className="ado-playbook-panel-toggle"
          aria-expanded={expanded}
          onClick={() => onToggleExpanded?.(!expanded)}
        >
          <span className="ado-playbook-panel-chevron" aria-hidden="true">
            {expanded ? '▾' : '▸'}
          </span>
          <span className="ado-playbook-panel-title">{headerLabel}</span>
          <span className="ado-playbook-panel-meta">
            {running ? 'Locked while running' : (expanded ? 'Collapse' : 'Expand')}
          </span>
        </button>

        {expanded && (
          <div className="ado-playbook-panel-body">
            <p className="ado-playbook-panel-lead">
              {playbooksExecutedOnce ? (
                <>
                  The previous selection is still checked. Change which generated
                  playbooks to run, then
                  {' '}
                  <strong>Run Selected Playbooks Again</strong>
                  . A configuration change still requires Generate again. Previous
                  results stay in Workflow Progress and Run History.
                </>
              ) : (
                <>
                  Bootstrap generated these playbooks — it did
                  {' '}
                  <strong>not</strong>
                  {' '}
                  deploy them. Select the playbooks to run, set Options per playbook,
                  Preview the command, then
                  {' '}
                  <strong>Run Selected Playbooks</strong>
                  .
                </>
              )}
            </p>

            {!componentPlan ? (
              <p style={{ margin: 0 }}>
                Complete Bootstrap successfully with <strong>Not using AAP</strong> first.
              </p>
            ) : steps.length === 0 ? (
              <div role="status" className="ado-playbook-empty">
                <p style={{ margin: 0 }}>
                  {emptyDiag.summary
                    || 'Bootstrap completed, but no runnable playbooks were generated for the current selection.'}
                </p>
                {emptyDiag.details.length > 0 && (
                  <ul style={{ margin: '8px 0 0', paddingLeft: 18, color: mutedTextColor, fontSize: 13 }}>
                    {emptyDiag.details.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                )}
              </div>
            ) : (
              <>
                <p style={{ color: mutedTextColor, margin: '0 0 10px', fontSize: 13 }}>
                  Environment: <strong>{componentPlan.environment || '(unset)'}</strong>
                  {' · '}
                  Workflow order · Stops on first failure
                  {running ? ' · Selection locked during the active run' : ''}
                  {!running && playbooksExecutedOnce
                    ? ' · Selection can change without regenerating'
                    : ''}
                </p>
                {!running && retryFailedStepIds.length > 0 ? (
                  <p style={{ margin: '0 0 10px' }}>
                    <button
                      type="button"
                      className="ado-playbook-text-link"
                      onClick={() => onSelectRetryFailed?.()}
                    >
                      Select failed playbooks
                    </button>
                    <span style={{ color: mutedTextColor, fontSize: 13 }}>
                      {' '}
                      — retry only the operations that failed or did not run.
                    </span>
                  </p>
                ) : null}

                <div className="ado-playbook-step-list" style={{ borderColor }}>
                  {steps.map((step) => {
                    const playbook = step.playbook || step.id || '';
                    const group = groupForPlaybook(playbook);
                    const showGroup = group !== lastGroup;
                    lastGroup = group;
                    const checked = componentSteps.includes(step.id);
                    const runNum = selectedIndex[step.id];
                    const selPos = componentSteps.indexOf(step.id);
                    return (
                      <div key={step.id}>
                        {showGroup && (
                          <div
                            className="ado-playbook-step-group"
                            style={{
                              color: mutedTextColor,
                              background: isDark ? '#212427' : '#f5f5f5',
                              borderColor
                            }}
                          >
                            {group}
                          </div>
                        )}
                        <div
                          className={`ado-playbook-step-row${checked ? ' is-selected' : ''}`}
                          style={{
                            borderColor,
                            opacity: step.available ? 1 : 0.5
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={!step.available || running}
                            onChange={(event) => toggleStep(step.id, event.target.checked)}
                            aria-label={`Select ${step.title}`}
                          />
                          <span
                            className="ado-playbook-step-num"
                            style={{ color: checked ? textColor : mutedTextColor }}
                          >
                            {checked ? runNum : '—'}
                          </span>
                          <div className="ado-playbook-step-copy">
                            <strong>{step.title}</strong>
                            <small style={{ color: mutedTextColor }}>{playbook}</small>
                            {step.reason ? (
                              <small style={{ color: '#f0ab00' }}>{step.reason}</small>
                            ) : null}
                            {stepOptionsSummary?.(step.id) ? (
                              <small style={{ color: '#0066cc' }}>
                                Options: {stepOptionsSummary(step.id)}
                              </small>
                            ) : null}
                          </div>
                          <span className="ado-playbook-step-move">
                            <Button
                              variant="plain"
                              isDisabled={!checked || selPos <= 0 || running}
                              onClick={() => moveSelected(step.id, -1)}
                              aria-label="Move earlier"
                            >
                              ↑
                            </Button>
                            <Button
                              variant="plain"
                              isDisabled={
                                !checked
                                || selPos < 0
                                || selPos >= componentSteps.length - 1
                                || running
                              }
                              onClick={() => moveSelected(step.id, 1)}
                              aria-label="Move later"
                            >
                              ↓
                            </Button>
                          </span>
                          <div className="ado-playbook-step-actions">
                            <button
                              type="button"
                              className="ado-playbook-text-link"
                              disabled={!step.available || running}
                              onClick={() => setComponentStepOptionsEditId(step.id)}
                            >
                              Options
                            </button>
                            <span className="ado-playbook-text-sep" aria-hidden="true">|</span>
                            <button
                              type="button"
                              className="ado-playbook-text-link"
                              disabled={!step.available || running}
                              onClick={() => previewComponentRun?.([step.id])}
                            >
                              Preview
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {componentRunError && (
                  <p role="alert" style={{ color: '#c9190b', marginTop: 10 }}>{componentRunError}</p>
                )}

                {noneSelectedHint && (
                  <p role="status" style={{ color: mutedTextColor, marginTop: 10, fontSize: 13 }}>
                    {noneSelectedHint}
                  </p>
                )}
              </>
            )}
          </div>
        )}
      </section>

      {editStep && (
        <PlaybookOptionsDrawer
          editStep={editStep}
          running={running}
          isDark={isDark}
          textColor={textColor}
          mutedTextColor={mutedTextColor}
          borderColor={borderColor}
          opts={opts}
          fields={fields}
          globalState={globalState}
          effectiveState={effectiveState}
          labelWithHelp={labelWithHelp}
          updateOpts={updateOpts}
          setComponentStepOptions={setComponentStepOptions}
          onClearPreview={onClearPreview}
          onClose={() => setComponentStepOptionsEditId(null)}
        />
      )}
    </>
  );
}
