import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  consolePluginConfig,
  nextPluginLists,
  pluginAction,
  pluginSelectionProblems
} from '../src/consolePlugins.mjs';
import { runConsolePluginDiscovery } from '../src/consolePluginDiscovery.mjs';
import { playbookAllowedForSelection } from '../src/playbookRunnerMapping.mjs';
import { filterOpenShiftWorkflow, workflowPreviewKeys } from '../src/controllerWorkflowCatalog.mjs';

const PLUGINS = 'playbooks/openshift/ado-configure-console-plugins-bootstrap.yml';
const BANNER = 'playbooks/openshift/ado-configure-console-banner-bootstrap.yml';

function selection({ plugins = false, banner = false } = {}) {
  return {
    components: ['openshift'],
    component_apps: { openshift: plugins ? ['console'] : [] },
    component_options: { openshift: banner ? ['console_banner'] : [] },
    component_config: {
      console: { enable_plugins: ['kubevirt-plugin'], disable_plugins: [] }
    }
  };
}

function workflowIds(data) {
  return filterOpenShiftWorkflow(workflowPreviewKeys(data)).nodes.map((node) => node.id);
}

test('older console hostname storage replicas imports keep enable and disable lists', () => {
  const cfg = consolePluginConfig({
    component_config: {
      console: { hostname: 'console', storage: 'nfs', replicas: 1, enable_plugins: ['acm'] }
    }
  });
  assert.deepEqual(cfg.enable_plugins, ['acm']);
  assert.deepEqual(cfg.disable_plugins, []);
});

test('enable and disable cannot name the same plugin', () => {
  const problems = pluginSelectionProblems({
    enable_plugins: ['acm'],
    disable_plugins: ['acm']
  });
  assert.equal(problems.length, 1);
  const next = nextPluginLists({ enable_plugins: [], disable_plugins: [] }, 'acm', 'enable');
  assert.equal(pluginAction(next, 'acm'), 'enable');
});

test('discovery lists registered plugins and current enabled state', async () => {
  const get = async (path) => {
    if (path.includes('consoleplugins')) {
      return {
        ok: true,
        status: 200,
        body: {
          items: [
            { metadata: { name: 'kubevirt-plugin' }, spec: { displayName: 'OpenShift Virtualization' } },
            { metadata: { name: 'acm' }, spec: { displayName: 'ACM' } }
          ]
        }
      };
    }
    return { ok: true, status: 200, body: { spec: { plugins: ['acm'] } } };
  };
  const result = await runConsolePluginDiscovery({ get });
  assert.equal(result.status, 'ok');
  assert.equal(result.plugins.length, 2);
  assert.equal(result.plugins.find((row) => row.name === 'acm').enabled, true);
  assert.equal(result.plugins.find((row) => row.name === 'kubevirt-plugin').enabled, false);
});

test('discovery reports access denied without inventing plugin names', async () => {
  const get = async () => ({ ok: false, kind: 'forbidden', status: 403, message: 'Access denied: the identity is not allowed to read this resource.' });
  const result = await runConsolePluginDiscovery({ get });
  assert.equal(result.status, 'access_denied');
  assert.deepEqual(result.plugins, []);
});

test('Without AAP offers the plugins playbook only when Console plugins is selected', () => {
  assert.equal(playbookAllowedForSelection(PLUGINS, selection({ plugins: true })), true);
  assert.equal(playbookAllowedForSelection(BANNER, selection({ plugins: true })), false);
  assert.equal(playbookAllowedForSelection(PLUGINS, selection({ banner: true })), false);
  assert.equal(playbookAllowedForSelection(BANNER, selection({ banner: true })), true);
  assert.equal(playbookAllowedForSelection(PLUGINS, selection({ plugins: true, banner: true })), true);
  assert.equal(playbookAllowedForSelection(BANNER, selection({ plugins: true, banner: true })), true);
  assert.equal(playbookAllowedForSelection(PLUGINS, selection()), false);
  assert.equal(playbookAllowedForSelection(BANNER, selection()), false);
});

test('Using AAP workflow preview keeps Console plugins and Console Banner independent', () => {
  assert.deepEqual(
    workflowIds(selection({ plugins: true })).filter((id) => id.includes('Console')),
    ['Configure Console Plugins']
  );
  assert.deepEqual(
    workflowIds(selection({ banner: true })).filter((id) => id.includes('Console')),
    ['Configure Console Banner']
  );
  assert.deepEqual(
    workflowIds(selection({ plugins: true, banner: true })).filter((id) => id.includes('Console')).sort(),
    ['Configure Console Banner', 'Configure Console Plugins']
  );
  assert.deepEqual(
    workflowIds(selection()).filter((id) => id.includes('Console')),
    []
  );
});

test('the Console plugins form no longer uses the generic Hostname Storage Replicas fields', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /case 'console':\s*return renderConsolePluginsConfig\(\)/);
  assert.match(app, /Discover plugins/);
  assert.doesNotMatch(app, /console: \{ hostname: '', storage: '', replicas: 1 \}/);
});
