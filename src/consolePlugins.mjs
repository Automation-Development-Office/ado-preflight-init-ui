/**
 * Console plugins form helpers. Discovery results stay in UI state.
 * Saved preflight JSON stores only the enable and disable lists.
 */

export const CONSOLE_PLUGINS_DEFAULTS = Object.freeze({
  enable_plugins: [],
  disable_plugins: []
});

export function normalizePluginNames(value) {
  const raw = Array.isArray(value)
    ? value
    : String(value || '').split(/[,;]/);
  const seen = new Set();
  const names = [];
  for (const item of raw) {
    const name = String(item || '').trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  return names;
}

export function consolePluginConfig(data = {}) {
  const cfg = data.component_config?.console || {};
  return {
    enable_plugins: normalizePluginNames(cfg.enable_plugins),
    disable_plugins: normalizePluginNames(cfg.disable_plugins)
  };
}

export function pluginSelectionProblems(config = {}) {
  const enable = normalizePluginNames(config.enable_plugins);
  const disable = normalizePluginNames(config.disable_plugins);
  const overlap = enable.filter((name) => disable.includes(name));
  const problems = [];
  if (overlap.length) {
    problems.push(`Console plug-in ${overlap.map((name) => `"${name}"`).join(', ')} cannot be both enabled and disabled.`);
  }
  return problems;
}

export function nextPluginLists(config, pluginName, action) {
  const name = String(pluginName || '').trim();
  const enable = new Set(normalizePluginNames(config.enable_plugins));
  const disable = new Set(normalizePluginNames(config.disable_plugins));
  if (!name) {
    return {
      enable_plugins: [...enable],
      disable_plugins: [...disable]
    };
  }
  if (action === 'enable') {
    enable.add(name);
    disable.delete(name);
  } else if (action === 'disable') {
    disable.add(name);
    enable.delete(name);
  } else {
    enable.delete(name);
    disable.delete(name);
  }
  return {
    enable_plugins: [...enable],
    disable_plugins: [...disable]
  };
}

export function pluginAction(config, pluginName) {
  const name = String(pluginName || '').trim();
  if (normalizePluginNames(config.enable_plugins).includes(name)) return 'enable';
  if (normalizePluginNames(config.disable_plugins).includes(name)) return 'disable';
  return 'keep';
}
