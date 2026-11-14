/**
 * Regression: Default Ingress Certificate must keep
 * component_config.cert_manager.update_default_ingress=true through prune/write.
 * Without that flag, Bootstrap exits 0 but generates zero playbooks.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  playbookRunnerEmptyDiagnostics,
  shouldOfferPlaybookRunner
} from '../src/playbookRunnerOffer.mjs';
import { resolveCertManagerPlaybookIntent } from '../src/playbookRunnerMapping.mjs';

const require = createRequire(import.meta.url);
const {
  pruneInactiveComponentApps,
  ensureDefaultIngressConfig,
  defaultIngressRequested,
  selectedComponentAppsFrom
} = require('../component-selection.js');

const catalogs = {
  openshift: [
    'aap', 'acs', 'acm', 'cert_manager', 'grafana', 'openshift', 'rhbk'
  ],
  rhel: ['rhel'],
  patching: ['patching'],
  aws: ['ec2_ami_copy'],
  provision: ['openshift_virt'],
  satellite: ['satellite']
};

test('ensureDefaultIngressConfig sets flag from OpenShift option alone', () => {
  const data = {
    components: ['openshift'],
    component_apps: { openshift: ['openshift'] },
    component_options: { openshift: ['update_default_ingress'] },
    component_config: { openshift: { hostname: '' } }
  };
  assert.equal(defaultIngressRequested(data), true);
  assert.equal(ensureDefaultIngressConfig(data), true);
  assert.equal(data.component_config.cert_manager.update_default_ingress, true);
  assert.ok(data.component_options.openshift.includes('update_default_ingress'));
});

test('prune drops bogus openshift→openshift app but keeps the group via options', () => {
  const data = {
    components: ['openshift'],
    component_apps: {
      openshift: ['openshift'],
      rhel: [],
      patching: [],
      aws: [],
      provision: [],
      satellite: []
    },
    component_options: { openshift: ['update_default_ingress'] },
    component_config: {}
  };
  pruneInactiveComponentApps(data, { catalogs });
  assert.deepEqual(data.component_apps.openshift, []);
  assert.ok(data.components.includes('openshift'));
  ensureDefaultIngressConfig(data);
  assert.equal(data.component_config.cert_manager.update_default_ingress, true);

  const selected = selectedComponentAppsFrom(data, { catalogs });
  assert.equal(selected.includes('openshift'), false);
  assert.equal(selected.includes('cert_manager'), false);
});

test('simulated server prune keeps cert_manager when ingress option is set', () => {
  const data = {
    components: ['openshift'],
    component_apps: { openshift: [] },
    component_options: { openshift: ['update_default_ingress'] },
    component_config: {
      openshift: { hostname: '' },
      cert_manager: { update_default_ingress: true, mode: 'cert' }
    }
  };
  const selectedApps = selectedComponentAppsFrom(data, { catalogs });
  const allowed = new Set([...selectedApps, ...data.components]);
  if (defaultIngressRequested(data)) allowed.add('cert_manager');

  const componentConfig = {};
  for (const [component, config] of Object.entries(data.component_config)) {
    if (allowed.has(component)) componentConfig[component] = { ...config };
  }
  data.component_config = componentConfig;
  ensureDefaultIngressConfig(data);

  assert.ok(data.component_config.cert_manager);
  assert.equal(data.component_config.cert_manager.update_default_ingress, true);
  assert.ok(data.component_options.openshift.includes('update_default_ingress'));
});

test('runner intent: ingress option alone wants ingress playbook, not deploy', () => {
  const intent = resolveCertManagerPlaybookIntent({
    components: ['openshift'],
    component_apps: { openshift: [] },
    component_options: { openshift: ['update_default_ingress'] },
    component_config: { cert_manager: { update_default_ingress: true } }
  });
  assert.equal(intent.wantIngress, true);
  assert.equal(intent.wantDeploy, false);
});

test('empty diagnostics explain missing ingress flag', () => {
  const diag = playbookRunnerEmptyDiagnostics({
    aapEnabled: false,
    bootstrapStatus: 'complete',
    componentPlan: { steps: [] },
    selection: {
      selected_component_apps: ['openshift'],
      component_options: { openshift: ['update_default_ingress'] },
      component_config: {}
    },
    bootstrapResult: { runId: 'run-test', selectedComponentApps: ['openshift'] }
  });
  assert.match(diag.summary, /no runnable playbooks/i);
  assert.ok(diag.details.some((line) => /update_default_ingress was missing/i.test(line)));
  assert.equal(
    shouldOfferPlaybookRunner({
      aapEnabled: false,
      bootstrapStatus: 'complete',
      componentPlan: { steps: [] }
    }),
    false
  );
});
