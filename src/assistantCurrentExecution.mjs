/**
 * What is the Assistant allowed to call "the current execution"?
 * Pure: no I/O, no React. Text and ids only: never a token, payload or log text.
 *
 * Why this exists. The Assistant answered from two places that disagree:
 *   - its transcript (an earlier "Explain" of a cert-manager command, kept for the whole page
 *     session), and
 *   - its session context (a plan derived again from the saved selection).
 * Beside Step 6 showing only Configure Console Banner, the Assistant said "Deploy cert-manager" with
 * that playbook, as if it were about to run.
 *
 * Rules kept here:
 *   - The current execution is exactly what Step 6 presents: the server-reviewed plan for a focused
 *     run, or the Step 6 plan for a saved-selection (legacy) run. Nothing is derived again.
 *   - With no plan to point at, the answer is "Current execution unavailable". It never guesses.
 *   - Explaining a component is documentation. It is labelled "Component information" unless the
 *     thing explained is part of the current execution.
 *   - The Assistant only reads. It does not choose scope, hold a review token or change a plan.
 */

import { expectedPlaybookForPlannedId } from './plannedAutomationPreview.mjs';

export const CURRENT_EXECUTION_UNAVAILABLE = 'Current execution unavailable';

const list = (value) => (Array.isArray(value) ? value.filter(Boolean) : []);
const text = (value) => (value === undefined || value === null ? '' : String(value).trim());

/** `playbooks/openshift/ado-x.yml` and `./playbooks/openshift/ado-x.yml` compare equal. */
export function playbookKey(path) {
  const clean = text(path).replace(/\\/g, '/').replace(/^\.\//, '');
  const marker = clean.indexOf('playbooks/');
  return marker >= 0 ? clean.slice(marker) : clean;
}

function headlineFor(label, items) {
  const names = items.map((item) => item.label).filter(Boolean);
  const shown = names.length > 3 ? `${names.slice(0, 3).join(', ')} +${names.length - 3} more` : names.join(', ');
  if (label && shown && !label.includes(shown)) return `Current execution — ${label}: ${shown}`;
  return `Current execution — ${label || shown}`;
}

/**
 * @param {object} args
 * @param {object|null} args.summary        Step 6 `buildExecutionSummary(...)` model.
 * @param {object|null} args.plannedSummary Step 6 planned-automation summary (`{operation, items}`) or null.
 * @param {Array}       args.steps          Step 6 generated plan steps (`{id, playbook, title}`), already
 *                                          empty when the plan is hidden or stale.
 * @param {boolean}     args.hidden         The earlier run is not this configuration's (Step 6 hides it).
 * @param {boolean}     args.onExecutionStep Step 5 or Step 6 is showing. Elsewhere nothing is reviewed or planned yet.
 * @returns {{
 *   available: boolean, source: 'server-review'|'step6-plan'|'none', label: string,
 *   items: Array<{id: string, label: string}>, excluded: string[], playbooks: string[],
 *   key: string, headline: string
 * }}
 */
export function buildCurrentExecution({ summary = null, plannedSummary = null, steps = [], hidden = false, onExecutionStep = true } = {}) {
  const none = {
    available: false,
    source: 'none',
    label: '',
    items: [],
    excluded: [],
    playbooks: [],
    key: 'unavailable',
    headline: CURRENT_EXECUTION_UNAVAILABLE
  };
  if (!summary || typeof summary !== 'object' || onExecutionStep !== true) return none;

  let source = 'none';
  let label = '';
  let items = [];
  let excluded = [];

  if (summary.mode === 'install-openshift') {
    // Install OpenShift uses stages, not Ansible playbooks. The Step 6 summary is the source.
    source = 'install-openshift';
    label = text(summary.operation) || 'Install OpenShift';
    items = list(summary.included).map((op) => ({ id: text(op.id), label: text(op.label) }));
    if (!items.length && plannedSummary) {
      items = list(plannedSummary.items).map((item) => ({ id: text(item.id), label: text(item.label) }));
    }
    excluded = [];
  } else if (summary.mode === 'focused') {
    // The server's review. A review that expired, went stale or failed describes nothing.
    if (!summary.planVisible) return none;
    source = 'server-review';
    label = text(summary.operation);
    items = list(summary.included).map((op) => ({ id: text(op.id), label: text(op.label) }));
    excluded = list(summary.excluded).map(text).filter(Boolean);
  } else {
    if (hidden || !plannedSummary || !list(plannedSummary.items).length) return none;
    source = 'step6-plan';
    label = text(plannedSummary.operation?.label) || text(summary.operation);
    items = list(plannedSummary.items).map((item) => ({ id: text(item.id), label: text(item.label) }));
  }
  if (!label && !items.length) return none;

  // The playbooks this run uses: the generated plan's steps, and the seed playbook of each planned
  // item (what "Preview" prints before a plan is generated).
  const seeded = items.map((item) => expectedPlaybookForPlannedId(item.id)
    || expectedPlaybookForPlannedId(item.id.split('.').pop()));
  const playbooks = [...new Set([
    ...list(steps).map((step) => playbookKey(step.playbook || step.id)),
    ...seeded.map(playbookKey)
  ].filter(Boolean))];
  const key = [source, label, items.map((item) => item.id).sort().join(','), playbooks.join(',')].join('|');
  return {
    available: true,
    source,
    label,
    items,
    excluded,
    playbooks,
    key,
    headline: headlineFor(label, items)
  };
}

/** The lines the contextual answer prints for the current execution. Text only. */
export function currentExecutionLines(execution) {
  if (!execution || execution.available !== true) {
    return [`${CURRENT_EXECUTION_UNAVAILABLE}: no reviewed plan is showing in Step 6. Run Review Configuration, or open Step 6.`];
  }
  const where = execution.source === 'server-review'
    ? 'server-reviewed plan'
    : (execution.source === 'install-openshift' ? 'Install OpenShift stages' : 'Step 6 plan');
  const lines = [`Current execution (${where}): ${execution.label || 'selected operation'}`];
  if (execution.items.length) {
    lines.push(execution.source === 'install-openshift'
      ? `Stages: ${execution.items.map((item) => item.label).join(', ')}`
      : `Included: ${execution.items.map((item) => item.label).join(', ')}`);
  }
  if (execution.excluded.length) lines.push(`Saved, not in this run: ${execution.excluded.join(', ')}`);
  if (execution.playbooks.length) lines.push(`Playbooks in this run: ${execution.playbooks.join(', ')}`);
  return lines;
}

/** Is this component (or option) id part of the current execution? `null` = cannot tell. */
export function isPartOfCurrentExecution(execution, componentId) {
  if (!execution || execution.available !== true) return null;
  const id = text(componentId);
  if (!id) return null;
  return execution.items.some((item) => item.id === id);
}

/**
 * How one transcript entry relates to the current execution, for its label and note.
 * @param {{ playbook?: string, title?: string, executionKey?: string }} message  An explain entry.
 * @returns {{ kind: 'current-execution'|'component-information', label: string, note: string }}
 */
export function describeExplainSubject({ message = {}, execution = null } = {}) {
  const name = text(message.title) || playbookKey(message.playbook).split('/').pop() || 'playbook';
  const key = playbookKey(message.playbook);
  const inCurrent = Boolean(key) && execution?.available === true && execution.playbooks.includes(key);
  if (inCurrent) {
    return { kind: 'current-execution', label: `Current execution — ${name}`, note: '' };
  }
  const current = execution?.available === true ? execution.headline : CURRENT_EXECUTION_UNAVAILABLE;
  return {
    kind: 'component-information',
    label: `Component information — ${name}`,
    note: `Documentation for this playbook. It is not part of the current execution. ${current}.`
  };
}
