/**
 * Live Step 4 selection is authoritative. selected_component_apps is derived
 * output for Bootstrap payloads — never a second source of truth for the UI.
 */

export const PLATFORM_GROUPS = ['openshift', 'rhel', 'patching', 'aws', 'provision', 'satellite'];

function list(value) {
  return Array.isArray(value) ? value.filter(Boolean) : [];
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Reconcile components[] / component_apps with the current Step 4 selection.
 * Preserves component_config (and options for still-selected keys) so reselect
 * restores prior settings. Clears stale selected_component_apps.
 *
 * `imply` (default true, the Step 4 UI behavior): a platform group that has saved apps or
 * options is added to components[]. `imply: false` is the server's execution rule: Step 4's
 * `components` is the only thing that selects a group, so saved items alone never do.
 */
export function reconcileLiveComponentSelection(data = {}, { imply = true } = {}) {
  const copy = isPlainObject(data) ? JSON.parse(JSON.stringify(data)) : {};
  if (!copy.component_apps || typeof copy.component_apps !== 'object') copy.component_apps = {};
  if (!copy.component_options || typeof copy.component_options !== 'object') copy.component_options = {};

  // Derived-only field — never keep an imported snapshot as live selection.
  copy.selected_component_apps = [];

  let components = list(copy.components);
  if (components.includes('all')) {
    // Explicit "all platforms" stays; apps still come only from component_apps.
    copy.components = ['all'];
    copy.component = 'all';
    return copy;
  }

  PLATFORM_GROUPS.forEach((group) => {
    if (!Array.isArray(copy.component_apps[group])) copy.component_apps[group] = [];
  });

  const appsInGroups = new Set(
    PLATFORM_GROUPS.flatMap((group) => list(copy.component_apps[group]))
  );

  // Drop stale standalone app ids left in components[] after deselection.
  components = components.filter((id) => {
    if (PLATFORM_GROUPS.includes(id)) return true;
    return appsInGroups.has(id);
  });

  // Platform groups in components[] are Step 1 target selections. Keep them
  // even when component_apps[group] is still empty — Step 4 is where apps are
  // chosen. Only *add* a missing group when apps/options imply work; never
  // strip an explicitly selected empty platform (that locked Step 4).
  //
  // Side effect for Step 1 UX: unchecking a platform while apps/options remain
  // would be undone here. The UI must block that uncheck with a dependency
  // dialog (see platformDependencies.mjs / toggleProfileTarget) instead of
  // wiping Step 4 selections.
  PLATFORM_GROUPS.forEach((group) => {
    const apps = list(copy.component_apps[group]);
    const opts = list(copy.component_options[group]);
    const hasWork = apps.length > 0 || opts.length > 0;
    if (imply && hasWork && !components.includes(group)) {
      components.push(group);
    }
  });

  copy.components = [...new Set(components)];
  copy.component = copy.components[0] || '';
  return copy;
}

/**
 * Flat selected app list from live component_apps / components — never from
 * a stale selected_component_apps snapshot.
 */
export function liveSelectedApps(data = {}) {
  const components = list(data.components);
  if (components.includes('all')) {
    return [...new Set(
      PLATFORM_GROUPS.flatMap((group) => list(data.component_apps?.[group]))
    )];
  }
  const out = [];
  components.forEach((component) => {
    if (PLATFORM_GROUPS.includes(component)) {
      const selected = list(data.component_apps?.[component]);
      if (selected.length) out.push(...selected);
    } else {
      out.push(component);
    }
  });
  // Also include apps on groups that options forced (e.g. cert_manager for ingress)
  // when the group is present.
  PLATFORM_GROUPS.forEach((group) => {
    if (!components.includes(group)) return;
    list(data.component_apps?.[group]).forEach((app) => {
      if (!out.includes(app)) out.push(app);
    });
  });
  return [...new Set(out.filter(Boolean))];
}

export function liveSelectedOptions(data = {}) {
  const components = list(data.components);
  const all = components.includes('all');
  const out = [];
  PLATFORM_GROUPS.forEach((group) => {
    if (!all && !components.includes(group)) return;
    list(data.component_options?.[group]).forEach((id) => {
      out.push({ group, id });
    });
  });
  return out;
}
