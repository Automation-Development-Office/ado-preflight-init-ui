/**
 * Hub publication dependency satisfaction.
 *
 * Collection checkboxes are publication intent, not Hub inventory.
 * A required dependency is satisfied when:
 *   - it is selected for publication (planned upload version meets the constraint), or
 *   - Hub inventory shows a compatible installed version.
 * Unverified / unavailable inventory must not be reported as "missing".
 */

import {
  HUB_ADO_REQUIRED_COLLECTION_DEPS
} from './hubPreflightCollections.mjs';
import {
  bestSatisfyingVersion,
  versionSatisfiesConstraint
} from './collectionVersionConstraint.mjs';
import { hostKey } from './aapSharedToken.mjs';

export const HUB_DEP_STATUS = Object.freeze({
  SATISFIED: 'satisfied',
  WARNING: 'warning',
  UNKNOWN: 'unknown',
  IDLE: 'idle'
});

/**
 * Fingerprint Hub connection inputs that invalidate a prior inventory read.
 * Never includes full secrets — length + edge chars only.
 */
export function hubCollectionInventoryFingerprint(aap = {}) {
  const secretPart = (label, value) => {
    const text = String(value || '').trim();
    return text
      ? `${label}:${text.length}:${text.slice(0, 2)}:${text.slice(-2)}`
      : `${label}:0`;
  };
  return [
    `hub:${hostKey(aap?.hub_hostname || aap?.hostname || '')}`,
    `ctrl:${hostKey(aap?.hostname || '')}`,
    secretPart('oauth', aap?.oauth_token),
    secretPart('galaxy', aap?.galaxy_hub_token),
    secretPart('admin', aap?.admin_password),
    `user:${String(aap?.admin_username || '').trim()}`,
    `tls:${aap?.skip_tls_verify === true || aap?.ignore_galaxy_cert === true ? 'skip' : 'verify'}`
  ].join('|');
}

/**
 * Build name → constraint map for ADO required deps (+ optional selected transitive).
 * @param {object} resolved  resolved-dependencies.json shape
 * @param {string[]} [selectedNames]
 */
export function buildHubDependencyRequirements(resolved = {}, selectedNames = []) {
  const collections = Array.isArray(resolved.collections) ? resolved.collections : [];
  const byName = new Map(collections.map((row) => [row.name, row]));
  const ado = byName.get(resolved.ado_collection || 'infra.automation_development_office');
  const requirements = {};

  const setReq = (name, constraint) => {
    if (!name) return;
    const next = String(constraint || '').trim() || '>=0.0.0';
    if (!requirements[name] || requirements[name] === '>=0.0.0') {
      requirements[name] = next;
    }
  };

  for (const name of HUB_ADO_REQUIRED_COLLECTION_DEPS) {
    const fromAdo = ado?.dependencies?.[name];
    setReq(name, fromAdo || '>=0.0.0');
  }

  // Transitive deps of collections selected for publication.
  const queue = Array.isArray(selectedNames) ? [...selectedNames] : [];
  const seen = new Set();
  while (queue.length) {
    const name = queue.shift();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const row = byName.get(name);
    if (!row?.dependencies || typeof row.dependencies !== 'object') continue;
    for (const [dep, constraint] of Object.entries(row.dependencies)) {
      setReq(dep, constraint);
      if (!seen.has(dep)) queue.push(dep);
    }
  }

  return requirements;
}

/** Planned upload version for a collection name from the resolved manifest. */
export function plannedPublishVersions(resolved = {}) {
  const out = {};
  for (const row of Array.isArray(resolved.collections) ? resolved.collections : []) {
    if (row?.name && row?.version) out[row.name] = String(row.version);
  }
  return out;
}

/**
 * Normalize inventory into name → version string[].
 * @param {null|object} inventory
 * @returns {{ status: 'ok'|'unavailable'|'unchecked', byName: Record<string, string[]> }}
 */
export function normalizeHubCollectionInventory(inventory) {
  if (!inventory || inventory.status === 'unchecked' || inventory.status == null) {
    return { status: 'unchecked', byName: {} };
  }
  if (inventory.status === 'unavailable' || inventory.ok === false) {
    return { status: 'unavailable', byName: {} };
  }
  const byName = {};
  const source = inventory.collections || inventory.byName || {};
  if (Array.isArray(source)) {
    for (const row of source) {
      const name = row?.name || (row?.namespace && row?.collection
        ? `${row.namespace}.${row.collection}`
        : '');
      const version = row?.version || row?.highest_version?.version || '';
      if (!name || !version) continue;
      if (!byName[name]) byName[name] = [];
      if (!byName[name].includes(version)) byName[name].push(version);
    }
  } else if (source && typeof source === 'object') {
    for (const [name, versions] of Object.entries(source)) {
      const list = Array.isArray(versions)
        ? versions
        : (versions?.versions || (versions?.version ? [versions.version] : []));
      byName[name] = [...new Set(list.map((v) => String(v)).filter(Boolean))];
    }
  }
  return { status: 'ok', byName };
}

/**
 * Evaluate whether ADO / selected publication dependencies are satisfied.
 *
 * @param {{
 *   selectedNames?: string[],
 *   inventory?: object|null,
 *   requirements?: Record<string, string>,
 *   plannedVersions?: Record<string, string>,
 *   requiredNames?: string[]
 * }} input
 */
export function evaluateHubPreflightDependencySatisfaction(input = {}) {
  const selected = new Set(
    (Array.isArray(input.selectedNames) ? input.selectedNames : []).filter(Boolean)
  );
  if (selected.size === 0) {
    return {
      status: HUB_DEP_STATUS.IDLE,
      missing: [],
      incompatible: [],
      satisfied: [],
      message: ''
    };
  }

  const requirements = input.requirements && typeof input.requirements === 'object'
    ? input.requirements
    : Object.fromEntries(
      (input.requiredNames || HUB_ADO_REQUIRED_COLLECTION_DEPS).map((n) => [n, '>=0.0.0'])
    );
  const planned = input.plannedVersions && typeof input.plannedVersions === 'object'
    ? input.plannedVersions
    : {};
  const inventory = normalizeHubCollectionInventory(input.inventory);

  if (inventory.status === 'unchecked' || inventory.status === 'unavailable') {
    return {
      status: HUB_DEP_STATUS.UNKNOWN,
      missing: [],
      incompatible: [],
      satisfied: [],
      inventoryStatus: inventory.status,
      message: inventory.status === 'unavailable'
        ? 'Hub collection inventory could not be read. Dependency status is unknown — not reported as missing.'
        : 'Hub collection inventory has not been checked. Dependency status is unknown — not reported as missing.'
    };
  }

  const missing = [];
  const incompatible = [];
  const satisfied = [];

  for (const [name, constraint] of Object.entries(requirements)) {
    if (selected.has(name)) {
      const plannedVersion = planned[name] || '';
      if (plannedVersion && !versionSatisfiesConstraint(plannedVersion, constraint)) {
        incompatible.push({
          name,
          constraint,
          installed: [],
          planned: plannedVersion,
          reason: 'planned-incompatible'
        });
        continue;
      }
      satisfied.push({
        name,
        constraint,
        via: 'selected',
        version: plannedVersion || '(selected for publication)'
      });
      continue;
    }

    const installed = inventory.byName[name] || [];
    const best = bestSatisfyingVersion(installed, constraint);
    if (best) {
      satisfied.push({ name, constraint, via: 'hub', version: best });
      continue;
    }
    if (installed.length) {
      incompatible.push({
        name,
        constraint,
        installed: [...installed],
        planned: '',
        reason: 'installed-incompatible'
      });
      continue;
    }
    missing.push({
      name,
      constraint,
      installed: [],
      reason: 'missing'
    });
  }

  if (!missing.length && !incompatible.length) {
    return {
      status: HUB_DEP_STATUS.SATISFIED,
      missing: [],
      incompatible: [],
      satisfied,
      inventoryStatus: 'ok',
      message: ''
    };
  }

  const parts = [];
  if (missing.length) {
    parts.push(
      `Missing from Hub (not selected for publication): ${missing.map((m) => m.name).join(', ')}`
    );
  }
  if (incompatible.length) {
    parts.push(
      `Incompatible on Hub: ${incompatible.map((m) => {
        const have = m.installed?.length ? m.installed.join(', ') : m.planned;
        return `${m.name} (need ${m.constraint}, have ${have || 'none'})`;
      }).join('; ')}`
    );
  }

  return {
    status: HUB_DEP_STATUS.WARNING,
    missing,
    incompatible,
    satisfied,
    inventoryStatus: 'ok',
    message: parts.join('. ') + '.'
  };
}

/**
 * Back-compat wrapper used by UI / packaging tests.
 * Without inventory, returns '' (unknown — never false "incomplete selection").
 */
export function hubPreflightSelectionDependencyWarning(selectedNames = [], options = {}) {
  const result = evaluateHubPreflightDependencySatisfaction({
    selectedNames,
    inventory: options.inventory,
    requirements: options.requirements,
    plannedVersions: options.plannedVersions,
    requiredNames: options.requiredNames
  });
  if (result.status !== HUB_DEP_STATUS.WARNING) return '';
  return result.message;
}
