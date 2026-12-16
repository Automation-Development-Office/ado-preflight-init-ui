/**
 * Operator-facing Hub inventory check summary.
 * Collection checkboxes remain publication intent; this summarizes what Hub
 * already has vs ADO required dependencies after a read-only inventory check.
 */

import {
  HUB_ADO_REQUIRED_COLLECTION_DEPS,
  HUB_ADO_REQUIRED_CONSTRAINTS
} from './hubPreflightCollections.mjs';
import {
  evaluateHubPreflightDependencySatisfaction,
  HUB_DEP_STATUS,
  normalizeHubCollectionInventory
} from './hubCollectionDependencySatisfaction.mjs';

/**
 * @param {{
 *   inventory?: object|null,
 *   requiredNames?: string[],
 *   requirements?: Record<string, string>,
 *   selectedNames?: string[],
 *   busy?: boolean
 * }} input
 */
export function summarizeHubCollectionInventory(input = {}) {
  const busy = input.busy === true;
  if (busy) {
    return {
      kind: 'loading',
      headline: 'Checking installed collections…',
      detail: '',
      installedRequired: 0,
      requiredTotal: (input.requiredNames || HUB_ADO_REQUIRED_COLLECTION_DEPS).length,
      missing: [],
      incompatible: [],
      installedRows: [],
      error: ''
    };
  }

  const inventory = normalizeHubCollectionInventory(input.inventory);
  const requiredNames = Array.isArray(input.requiredNames) && input.requiredNames.length
    ? input.requiredNames
    : [...HUB_ADO_REQUIRED_COLLECTION_DEPS];
  const requirements = input.requirements && typeof input.requirements === 'object'
    ? input.requirements
    : Object.fromEntries(
      requiredNames.map((name) => [name, HUB_ADO_REQUIRED_CONSTRAINTS[name] || '>=0.0.0'])
    );

  if (inventory.status === 'unchecked') {
    return {
      kind: 'idle',
      headline: '',
      detail: '',
      installedRequired: 0,
      requiredTotal: requiredNames.length,
      missing: [],
      incompatible: [],
      installedRows: [],
      error: ''
    };
  }

  if (inventory.status === 'unavailable') {
    const error = String(input.inventory?.error || '').trim()
      || 'Hub collection inventory could not be read.';
    return {
      kind: 'error',
      headline: 'Could not check installed collections',
      detail:
        'Dependency status is unknown — not reported as missing. '
        + 'Fix authentication or connectivity, then check again.',
      installedRequired: 0,
      requiredTotal: requiredNames.length,
      missing: [],
      incompatible: [],
      installedRows: [],
      error
    };
  }

  // Non-empty selection is required by the evaluator; use a probe name that is
  // not a required dep so results reflect Hub inventory alone (no auto-select).
  const hubOnly = evaluateHubPreflightDependencySatisfaction({
    selectedNames: ['__inventory_probe__'],
    inventory: input.inventory,
    requirements
  });

  const installedRows = requiredNames.map((name) => {
    const versions = inventory.byName[name] || [];
    return {
      name,
      versions: [...versions],
      installed: versions.length > 0
    };
  }).filter((row) => row.installed);

  const missing = (hubOnly.missing || []).map((m) => m.name);
  const incompatible = (hubOnly.incompatible || []).map((m) => ({
    name: m.name,
    constraint: m.constraint,
    installed: m.installed || []
  }));
  const installedRequired = requiredNames.length - missing.length - incompatible.length;

  let headline = `${installedRequired} of ${requiredNames.length} required collections already installed.`;
  if (missing.length === 0 && incompatible.length === 0) {
    headline = `All ${requiredNames.length} required collections are already installed on Hub.`;
  } else if (installedRequired === 0) {
    headline = `None of the ${requiredNames.length} required collections were found on Hub.`;
  }

  const detailParts = [];
  if (missing.length) {
    detailParts.push(`Missing: ${missing.join(', ')}`);
  }
  if (incompatible.length) {
    detailParts.push(
      `Incompatible: ${incompatible.map((m) => {
        const have = m.installed.length ? m.installed.join(', ') : 'none';
        return `${m.name} (need ${m.constraint}, have ${have})`;
      }).join('; ')}`
    );
  }
  detailParts.push(
    'Select missing collections to publish, or leave them unselected when Hub already has a compatible version.'
  );

  return {
    kind: 'ok',
    headline,
    detail: detailParts.join(' '),
    installedRequired,
    requiredTotal: requiredNames.length,
    missing,
    incompatible,
    installedRows,
    error: '',
    depStatus: hubOnly.status === HUB_DEP_STATUS.WARNING
      ? HUB_DEP_STATUS.WARNING
      : HUB_DEP_STATUS.SATISFIED
  };
}
