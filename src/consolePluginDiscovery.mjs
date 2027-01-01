/**
 * Read-only Console plugin discovery.
 * Lists ConsolePlugin resources and the enabled list on Console cluster.
 */

export const CONSOLE_PLUGINS_PATH = '/apis/console.openshift.io/v1/consoleplugins';
export const CONSOLE_OPERATOR_PATH = '/apis/operator.openshift.io/v1/consoles/cluster';

function sectionState(result) {
  if (!result || result.ok) return 'found';
  if (result.kind === 'unauthorized') return 'unauthorized';
  if (result.kind === 'forbidden') return 'access_denied';
  if (result.kind === 'not_found') return 'not_found';
  return 'unavailable';
}

function pluginRows(pluginBody, enabledNames) {
  const items = Array.isArray(pluginBody?.items) ? pluginBody.items : [];
  const enabled = new Set(enabledNames);
  return items
    .map((item) => {
      const name = String(item?.metadata?.name || '').trim();
      if (!name) return null;
      const displayName = String(item?.spec?.displayName || name).trim() || name;
      return {
        name,
        displayName,
        installed: true,
        enabled: enabled.has(name)
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.displayName.localeCompare(b.displayName) || a.name.localeCompare(b.name));
}

/**
 * @param {{ get: (path: string) => Promise<object> }} transport
 */
export async function runConsolePluginDiscovery({ get }) {
  const discoveredAt = new Date().toISOString();
  const [pluginsResult, consoleResult] = await Promise.all([
    get(CONSOLE_PLUGINS_PATH),
    get(CONSOLE_OPERATOR_PATH)
  ]);

  const pluginsState = sectionState(pluginsResult);
  const consoleState = sectionState(consoleResult);
  const enabledNames = consoleResult?.ok
    ? (Array.isArray(consoleResult.body?.spec?.plugins) ? consoleResult.body.spec.plugins.map(String) : [])
    : [];
  const plugins = pluginsResult?.ok ? pluginRows(pluginsResult.body, enabledNames) : [];

  let status = 'ok';
  let message = `${plugins.length} registered ConsolePlugin resource${plugins.length === 1 ? '' : 's'}.`;
  if (pluginsState === 'unauthorized' || consoleState === 'unauthorized') {
    status = 'unauthorized';
    message = pluginsResult?.message || consoleResult?.message || 'Authentication failed: the OpenShift token was rejected.';
  } else if (pluginsState === 'access_denied' || consoleState === 'access_denied') {
    status = 'access_denied';
    message = 'Access denied: the identity cannot list ConsolePlugin resources or read consoles.operator.openshift.io/cluster.';
  } else if (consoleState === 'not_found') {
    status = 'unavailable';
    message = 'consoles.operator.openshift.io/cluster was not found. This form configures the existing OpenShift console.';
  } else if (pluginsState !== 'found' || consoleState !== 'found') {
    status = 'unavailable';
    message = pluginsResult?.message || consoleResult?.message || 'Console plugin discovery could not read the cluster.';
  } else if (plugins.length === 0) {
    status = 'none';
    message = 'No ConsolePlugin resources are registered on this cluster. Install the operator that provides a plug-in first. This form does not install operators.';
  }

  return {
    status,
    message,
    discoveredAt,
    plugins,
    enabled: enabledNames,
    resources: {
      consolePlugins: { state: pluginsState, message: pluginsResult?.ok ? '' : (pluginsResult?.message || '') },
      console: { state: consoleState, message: consoleResult?.ok ? '' : (consoleResult?.message || '') }
    }
  };
}
