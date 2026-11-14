/**
 * Step 4 visible-only bulk Select / Unselect.
 * Operates solely on the caller-provided visible catalog rows (active tab + search).
 * Preserves component_config so reselect restores prior settings.
 */

import { reconcileLiveComponentSelection } from './effectiveSelection.mjs';

function clone(data) {
  return JSON.parse(JSON.stringify(data || {}));
}

function list(value) {
  return Array.isArray(value) ? value.filter(Boolean) : [];
}

/** Same selection rules as Step 4 row checkboxes. */
export function isStep4CatalogItemSelected(data = {}, item = {}) {
  if (!item || !item.id) return false;
  if (item.kind === 'option') {
    return list(data.component_options?.[item.group]).includes(item.id);
  }
  if (item.kind === 'group') {
    return list(data.components).includes(item.id) || list(data.components).includes('all');
  }
  if (list(data.components).includes('all')) {
    return list(data.component_apps?.[item.platform]).includes(item.id)
      || Object.values(data.component_apps || {}).some((apps) => list(apps).includes(item.id));
  }
  return list(data.component_apps?.[item.platform]).includes(item.id)
    || Object.values(data.component_apps || {}).some((apps) => list(apps).includes(item.id))
    || list(data.components).includes(item.id);
}

function releaseOptions(copy, key, optionMemory) {
  if (!copy.component_options) copy.component_options = {};
  const current = copy.component_options[key];
  if (Array.isArray(current) && optionMemory && typeof optionMemory === 'object') {
    optionMemory[key] = [...current];
  }
  copy.component_options[key] = [];
}

function reclaimOptions(copy, key, optionMemory) {
  if (!copy.component_options) copy.component_options = {};
  const saved = optionMemory?.[key];
  if (Array.isArray(saved)) copy.component_options[key] = [...saved];
}

/**
 * Set one catalog item selected/deselected. Never clears component_config.
 * @returns {{ data, optionMemory, changed }}
 */
export function setStep4CatalogItemSelected(data, item, wantSelected, { optionMemory = {} } = {}) {
  const memory = { ...optionMemory };
  const selected = isStep4CatalogItemSelected(data, item);
  if (Boolean(wantSelected) === selected) {
    return { data, optionMemory: memory, changed: false };
  }

  const copy = clone(data);
  if (!copy.component_apps || typeof copy.component_apps !== 'object') copy.component_apps = {};
  if (!copy.component_options || typeof copy.component_options !== 'object') copy.component_options = {};

  if (item.kind === 'option') {
    const group = item.group || 'openshift';
    const current = list(copy.component_options[group]);
    copy.component_options[group] = wantSelected
      ? [...new Set([...current, item.id])]
      : current.filter((id) => id !== item.id);
    return {
      data: reconcileLiveComponentSelection(copy),
      optionMemory: memory,
      changed: true
    };
  }

  if (item.kind === 'group') {
    let components = list(copy.components).filter((id) => id !== 'all');
    if (wantSelected) {
      if (!components.includes(item.id)) components.push(item.id);
      copy.components = components;
      copy.component = item.id;
    } else {
      copy.component_apps[item.id] = [];
      if (Array.isArray(copy.component_options[item.id])) {
        releaseOptions(copy, item.id, memory);
      }
      components = components.filter((id) => id !== item.id);
      copy.components = components;
      copy.component = components[0] || '';
    }
    return {
      data: reconcileLiveComponentSelection(copy),
      optionMemory: memory,
      changed: true
    };
  }

  const platform = item.platform || 'openshift';
  if (wantSelected) {
    const current = list(copy.component_apps[platform]);
    if (!current.includes(item.id)) {
      copy.component_apps[platform] = [...current, item.id];
    }
    let components = list(copy.components).filter((id) => id !== 'all');
    if (!components.includes(platform)) components.push(platform);
    if (!components.includes(item.id) && item.kind === 'app') {
      // Keep standalone id in sync for simpleComponents-style selection when present.
      // Platform group is enough for reconcile; avoid forcing every app into components[].
    }
    copy.components = components;
    copy.component = components[0] || platform;
    reclaimOptions(copy, item.id, memory);
    if (platform === 'aws') {
      copy.component_options.aws = [...list(copy.component_apps.aws)];
    }
  } else {
    Object.keys(copy.component_apps).forEach((group) => {
      copy.component_apps[group] = list(copy.component_apps[group]).filter((app) => app !== item.id);
    });
    copy.components = list(copy.components).filter((id) => id !== item.id);
    if (copy.component === item.id) copy.component = copy.components[0] || '';
    releaseOptions(copy, item.id, memory);
    if (platform === 'aws') {
      copy.component_options.aws = [...list(copy.component_apps.aws)];
    }
  }

  return {
    data: reconcileLiveComponentSelection(copy),
    optionMemory: memory,
    changed: true
  };
}

/**
 * Bulk select/unselect ONLY the provided visible items.
 * Hidden / filtered-out catalog rows are never modified.
 */
export function applyVisibleBulkSelection(data, visibleItems = [], action = 'select', { optionMemory = {} } = {}) {
  const wantSelected = action === 'select';
  let next = data;
  let memory = { ...optionMemory };
  let changedCount = 0;
  const touched = [];

  (visibleItems || []).forEach((item) => {
    if (!item?.id) return;
    const before = isStep4CatalogItemSelected(next, item);
    if (before === wantSelected) return;
    const result = setStep4CatalogItemSelected(next, item, wantSelected, { optionMemory: memory });
    next = result.data;
    memory = result.optionMemory;
    if (result.changed) {
      changedCount += 1;
      touched.push(item.id);
    }
  });

  return {
    data: next,
    optionMemory: memory,
    changedCount,
    touchedIds: touched
  };
}

/** Counts for enabling/disabling bulk buttons against the visible list. */
export function visibleBulkActionCounts(data, visibleItems = []) {
  const listItems = Array.isArray(visibleItems) ? visibleItems : [];
  let selectable = 0;
  let unselectable = 0;
  listItems.forEach((item) => {
    if (!item?.id) return;
    if (isStep4CatalogItemSelected(data, item)) unselectable += 1;
    else selectable += 1;
  });
  return {
    visibleCount: listItems.length,
    selectCount: selectable,
    unselectCount: unselectable,
    canSelect: selectable > 0,
    canUnselect: unselectable > 0
  };
}

/**
 * Button labels: Select Visible / Unselect Visible when a search filter is active.
 */
export function bulkSelectionButtonLabels({
  searchActive = false,
  selectCount = 0,
  unselectCount = 0
} = {}) {
  if (searchActive) {
    return {
      select: `Select Visible (${selectCount})`,
      unselect: `Unselect Visible (${unselectCount})`
    };
  }
  return {
    select: `Select All (${selectCount})`,
    unselect: `Unselect All (${unselectCount})`
  };
}

/** Whether inline confirm is required (multi-item unselect only). */
export function bulkUnselectNeedsConfirm(unselectCount) {
  return Number(unselectCount) > 1;
}
