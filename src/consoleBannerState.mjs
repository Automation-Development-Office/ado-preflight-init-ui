/**
 * Console banner action mapping for Local / No AAP playbook runs.
 *
 * Preflight's Common extra vars inject `-e state=present|absent` for every
 * playbook. That wins over group_vars where overlay wrote banner_state=update,
 * so Replace/Update incorrectly took the role's state=present (add) path.
 *
 * Fix: append a per-step `-e state=<banner_state>` after the common flag so the
 * collection role sees add|update|delete. Do not change global ansible.state.
 */

export const BANNER_ACTIONS = Object.freeze(['add', 'update', 'delete']);

export const CONSOLE_BANNER_PLAYBOOK_RE = /console-banner|configure-console-banner/i;

/**
 * Normalize UI / import aliases to collection role actions.
 * @param {unknown} raw
 * @returns {'add'|'update'|'delete'}
 */
export function normalizeBannerState(raw) {
  const value = String(raw || '').trim().toLowerCase();
  if (value === 'present') return 'add';
  if (value === 'new') return 'update';
  if (value === 'absent') return 'delete';
  if (BANNER_ACTIONS.includes(value)) return value;
  return 'add';
}

/**
 * @param {string} playbookOrId
 */
export function isConsoleBannerPlaybook(playbookOrId) {
  return CONSOLE_BANNER_PLAYBOOK_RE.test(String(playbookOrId || ''));
}

/**
 * Ensure banner playbook steps override the global Common `-e state=present`.
 * Appends `-e state=<add|update|delete>` via step_options.extra_args (last wins).
 *
 * @param {object} stepOptions
 * @param {{ bannerState?: string, planSteps?: Array<{ id?: string, playbook?: string }>, selectedStepIds?: string[] }} opts
 */
export function applyBannerStateStepOptions(stepOptions = {}, opts = {}) {
  const bannerState = normalizeBannerState(opts.bannerState);
  const planSteps = Array.isArray(opts.planSteps) ? opts.planSteps : [];
  const selected = Array.isArray(opts.selectedStepIds) ? opts.selectedStepIds.map(String) : null;
  const byId = new Map(planSteps.map((step) => [String(step.id || ''), step]));
  const out = { ...(stepOptions && typeof stepOptions === 'object' ? stepOptions : {}) };

  const candidates = selected && selected.length
    ? selected
    : [
      ...Object.keys(out),
      ...planSteps.map((step) => String(step.id || '')).filter(Boolean)
    ];

  const seen = new Set();
  for (const id of candidates) {
    const stepId = String(id || '').trim();
    if (!stepId || seen.has(stepId)) continue;
    seen.add(stepId);
    const step = byId.get(stepId) || { id: stepId, playbook: stepId };
    const path = String(step.playbook || step.id || stepId);
    if (!isConsoleBannerPlaybook(path) && !isConsoleBannerPlaybook(stepId)) continue;

    const prev = (out[stepId] && typeof out[stepId] === 'object') ? { ...out[stepId] } : {};
    const withoutState = String(prev.extra_args || '')
      .replace(/(?:^|\s)(?:-e|--extra-vars)(?:=|\s+)state=\S+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const stateFlag = `-e state=${bannerState}`;
    prev.extra_args = withoutState ? `${withoutState} ${stateFlag}` : stateFlag;
    out[stepId] = prev;
  }
  return out;
}

/**
 * Describe expected role behavior for UI help (matches ocp_console_banner).
 */
export function bannerActionHelp(state) {
  const normalized = normalizeBannerState(state);
  if (normalized === 'update') {
    return 'Replace/Update removes ADO-managed ConsoleNotifications (label/prefix), then creates one replacement. Unrelated banners are left alone.';
  }
  if (normalized === 'delete') {
    return 'Remove deletes ADO-managed ConsoleNotifications only. Unrelated banners are left alone.';
  }
  return 'Add creates another ADO banner for this text when it is not already present. Existing ADO banners with different text stay.';
}
