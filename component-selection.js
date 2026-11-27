/**
 * Shared Preflight component_apps / components normalization.
 * Keep server.js and App.jsx prune behavior aligned.
 */

const GROUP_ORDER = ['openshift', 'rhel', 'patching', 'aws', 'provision', 'satellite'];

/**
 * Configure Default Ingress Certificate intent.
 * Collection scaffolding keys off component_config.cert_manager.update_default_ingress,
 * not the OpenShift option alone. Keep both sides aligned before prune/write.
 */
function defaultIngressRequested(data) {
  if (!data || typeof data !== 'object') return false;
  const opts = Array.isArray(data.component_options?.openshift)
    ? data.component_options.openshift
    : [];
  const cfg = data.component_config?.cert_manager || {};
  return opts.includes('update_default_ingress') || cfg.update_default_ingress === true;
}

/**
 * Ensure ingress option + cert_manager.update_default_ingress survive hydrate/prune.
 * Does not add Certificate Manager to component_apps (deploy remains a separate selection).
 *
 * @param {object} data preflight payload (mutated)
 * @returns {boolean} true when ingress is requested
 */
function ensureDefaultIngressConfig(data) {
  if (!defaultIngressRequested(data)) return false;
  if (!data.component_config || typeof data.component_config !== 'object') {
    data.component_config = {};
  }
  if (!data.component_config.cert_manager || typeof data.component_config.cert_manager !== 'object') {
    data.component_config.cert_manager = {};
  }
  data.component_config.cert_manager.update_default_ingress = true;
  if (!data.component_options || typeof data.component_options !== 'object') {
    data.component_options = {};
  }
  if (!Array.isArray(data.component_options.openshift)) {
    data.component_options.openshift = [];
  }
  if (!data.component_options.openshift.includes('update_default_ingress')) {
    data.component_options.openshift.push('update_default_ingress');
  }
  return true;
}

/**
 * Groups where API/CLI payloads often list the **app id** in ``components``
 * instead of the platform group + ``component_apps.<group>``. Only promote
 * from these catalogs — do not promote dual-use ids like ``aap`` / ``grafana``
 * (they appear in OpenShift/RHEL catalogs and as platform markers).
 */
const PROMOTE_FROM_GROUPS = ['provision', 'aws'];

/**
 * When operators (or API clients) put a catalog app id directly in
 * ``components`` (e.g. ``openshift_virt``), promote it into
 * ``component_apps.<group>`` and ensure the group is listed before prune
 * clears inactive groups. Otherwise prune drops the app entirely.
 *
 * @param {object} data preflight payload (mutated)
 * @param {Record<string, string[]>} catalogs group → app ids
 * @returns {object} data
 */
function promoteDirectCatalogApps(data, catalogs) {
  if (!data || typeof data !== 'object') return data;
  if (!data.component_apps || typeof data.component_apps !== 'object') {
    data.component_apps = {};
  }
  const components = Array.isArray(data.components) ? [...data.components] : [];
  if (components.includes('all')) return data;

  const appToGroup = new Map();
  for (const group of PROMOTE_FROM_GROUPS) {
    for (const app of catalogs[group] || []) {
      if (!appToGroup.has(app)) appToGroup.set(app, group);
    }
  }

  let changed = false;
  for (const name of components) {
    if (GROUP_ORDER.includes(name)) continue;
    const group = appToGroup.get(name);
    if (!group) continue;
    if (!Array.isArray(data.component_apps[group])) {
      data.component_apps[group] = [];
    }
    if (!data.component_apps[group].includes(name)) {
      data.component_apps[group].push(name);
      changed = true;
    }
    if (!components.includes(group)) {
      components.push(group);
      changed = true;
    }
  }

  if (changed) {
    data.components = components;
  }
  return data;
}

/**
 * Prune inactive component_apps and rebuild ``components`` to group ids.
 *
 * @param {object} data preflight payload (mutated)
 * @param {object} options
 * @param {Record<string, string[]>} options.catalogs
 * @param {string[]} [options.orphanApps]
 * @param {boolean} [options.stepFourAuthoritative] when true, saved apps or options never
 *   re-select a group: only ``components`` selects. Default false keeps the historical re-add.
 * @returns {object} data
 */
function pruneInactiveComponentApps(data, options = {}) {
  const catalogs = options.catalogs || {};
  const orphanApps = new Set(options.orphanApps || []);
  if (!data || typeof data !== 'object') return data;

  promoteDirectCatalogApps(data, catalogs);

  const components = Array.isArray(data.components) ? data.components : [];
  const allSelected = components.includes('all');

  if (!data.component_apps) data.component_apps = {};

  for (const group of GROUP_ORDER) {
    if (!Array.isArray(data.component_apps[group])) {
      data.component_apps[group] = [];
    }

    if (!allSelected && !components.includes(group)) {
      data.component_apps[group] = [];
      // Step 4 authoritative: options of an unselected group are not carried into the run copy.
      if (options.stepFourAuthoritative === true && data.component_options
        && typeof data.component_options === 'object') {
        delete data.component_options[group];
      }
    } else {
      const catalog = new Set(catalogs[group] || []);
      // Never keep the platform group id as an "app" under itself (e.g. openshift→openshift).
      data.component_apps[group] = data.component_apps[group].filter(
        app => catalog.has(app) && app !== group
      );
    }
  }

  if (components.includes('satellite') && data.component_apps.satellite.length === 0) {
    data.component_apps.satellite = ['satellite'];
  }

  if (!allSelected) {
    const appsInGroups = new Set(
      GROUP_ORDER.flatMap(group => (
        Array.isArray(data.component_apps[group]) ? data.component_apps[group] : []
      ))
    );
    const catalogApps = new Set(
      GROUP_ORDER.flatMap(group => catalogs[group] || [])
    );
    const nextComponents = [];
    for (const component of components) {
      if (GROUP_ORDER.includes(component)) {
        nextComponents.push(component);
        continue;
      }
      if (appsInGroups.has(component) || catalogApps.has(component) || orphanApps.has(component)) {
        continue;
      }
      nextComponents.push(component);
    }
    for (const group of GROUP_ORDER) {
      const apps = data.component_apps[group] || [];
      const opts = data.component_options?.[group] || [];
      if (options.stepFourAuthoritative !== true
        && (apps.length > 0 || (Array.isArray(opts) && opts.length > 0)) && !nextComponents.includes(group)) {
        nextComponents.push(group);
      }
    }
    data.components = nextComponents;
    if (Array.isArray(data.selected_component_apps)) {
      data.selected_component_apps = data.selected_component_apps.filter(app => !orphanApps.has(app));
    }
  }

  return data;
}

/**
 * Derive flat selected app list after prune (group → apps).
 * Does not expand OpenShift/RHBK option aliases — callers that need those
 * keep their own post-processing (server.js).
 */
function selectedComponentAppsFrom(data, options = {}) {
  const catalogs = options.catalogs || {};
  const orphanApps = options.orphanApps || [];
  if (Array.isArray(data?.components) && data.components.includes('all')) {
    return [...new Set(GROUP_ORDER.flatMap(group => catalogs[group] || []))];
  }

  const out = [];
  const components = Array.isArray(data?.components) ? data.components : [];

  for (const component of components) {
    if (GROUP_ORDER.includes(component)) {
      const selected = (data.component_apps?.[component] || [])
        .filter(app => app && app !== component);
      if (selected.length > 0) {
        out.push(...selected);
      } else if (component === 'rhel' || component === 'satellite' || component === 'patching') {
        out.push(component);
      }
    } else if (!orphanApps.includes(component)) {
      out.push(component);
    }
  }

  const derived = [...new Set(out.filter(Boolean))];
  if (derived.length > 0) return derived;
  if (Array.isArray(data?.selected_component_apps) && data.selected_component_apps.length > 0) {
    return [...new Set(data.selected_component_apps)];
  }
  return [];
}

module.exports = {
  GROUP_ORDER,
  PROMOTE_FROM_GROUPS,
  promoteDirectCatalogApps,
  pruneInactiveComponentApps,
  selectedComponentAppsFrom,
  defaultIngressRequested,
  ensureDefaultIngressConfig
};
