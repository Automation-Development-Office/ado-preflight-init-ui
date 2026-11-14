/**
 * Helpers for playbook run summaries / redaction.
 * Present-state Run Selected no longer uses a confirmation modal (Step 6 is enough).
 * state=absent uses a dedicated uninstall modal in App.jsx.
 */

/** Light client-side scrub for command preview surfaces. */
export function redactPlaybookCommandPreview(text) {
  return String(text || '')
    .replace(/(--vault-password-file\s+)\S+/gi, '$1[redacted-path]')
    .replace(/(-e\s+(?:'|")?[A-Za-z0-9_.-]*(?:password|token|secret|api_key|oauth)[A-Za-z0-9_.-]*=)([^'"\s]+)/gi, '$1[redacted]')
    .replace(/((?:password|token|secret|api_key|oauth)=)([^\s'"]+)/gi, '$1[redacted]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[redacted]');
}

/**
 * @param {{ again?: boolean }} opts
 */
export function playbookRunConfirmLabels({ again = false } = {}) {
  if (again) {
    return {
      title: 'Run Selected Playbooks Again',
      lead: 'Confirm re-running the selected playbooks in this Preflight pod.',
      confirmButton: 'Run Again',
      cancelButton: 'Cancel'
    };
  }
  return {
    title: 'Run Selected Playbooks',
    lead: 'Confirm running the selected playbooks in this Preflight pod.',
    confirmButton: 'Run Selected Playbooks',
    cancelButton: 'Cancel'
  };
}

/**
 * Build a stable confirmation summary for the modal.
 *
 * @param {{
 *   again?: boolean,
 *   plan?: object|null,
 *   stepIds?: string[],
 *   data?: object,
 *   previewText?: string,
 *   extraArgs?: string
 * }} opts
 */
export function buildPlaybookRunConfirmModel({
  again = false,
  plan = null,
  stepIds = [],
  data = {},
  previewText = '',
  extraArgs = ''
} = {}) {
  const ids = Array.isArray(stepIds) ? stepIds.filter(Boolean) : [];
  const planSteps = Array.isArray(plan?.steps) ? plan.steps : [];
  const byId = new Map(planSteps.map((step) => [step.id, step]));
  const playbooks = ids.map((id) => {
    const step = byId.get(id);
    return {
      id,
      title: String(step?.title || id),
      playbook: String(step?.playbook || '')
    };
  });

  const aapEnabled = data?.aap?.enabled !== false;
  const executionMode = aapEnabled ? 'Using AAP' : 'Local / No AAP';
  const environment = String(plan?.environment || data?.environment || '').trim() || '(unset)';
  const state = data?.ansible?.state === 'absent' ? 'absent' : 'present';
  const effectiveExtraVars = String(extraArgs || '').trim()
    || (aapEnabled ? '(none)' : `-e state=${state}`);

  const redactedPreview = redactPlaybookCommandPreview(previewText);
  const previewReady = Boolean(String(redactedPreview || '').trim())
    && !String(redactedPreview).startsWith('# Preview failed')
    && !String(redactedPreview).startsWith('# Extra options changed');

  const labels = playbookRunConfirmLabels({ again });

  return {
    again: Boolean(again),
    ...labels,
    environment,
    executionMode,
    aapEnabled,
    effectiveExtraVars,
    playbooks,
    playbookCount: playbooks.length,
    previewText: redactedPreview,
    previewReady,
    summaryLine: playbooks.length === 1
      ? playbooks[0].title
      : `${playbooks.length} selected playbooks`
  };
}

/**
 * True when the main console preview is stale / cleared and must be regenerated.
 */
export function playbookPreviewNeedsRefresh(previewText = '') {
  const text = String(previewText || '').trim();
  if (!text) return true;
  if (text.startsWith('# Extra options changed or preview cleared')) return true;
  if (text.startsWith('# Preview failed')) return true;
  return false;
}
