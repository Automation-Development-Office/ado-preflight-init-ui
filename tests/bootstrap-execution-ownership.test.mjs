import assert from 'node:assert/strict';
import test from 'node:test';
import {
  hasExplicitComponentProfileSelection,
  listExplicitComponentProfileApps,
  orderPlannedItemsForExecution,
  resolveBootstrapExecutionOwnership
} from '../src/bootstrapExecutionOwnership.mjs';
import { resolveBootstrapOperationLabels } from '../src/bootstrapOperationLabel.mjs';
import { buildPlannedAutomationSummary } from '../src/plannedAutomation.mjs';
import { resolveStep6PrimaryAction } from '../src/step6ConsolePhase.mjs';

function base({
  apps = [],
  options = [],
  aap = { enabled: false },
  extra = {}
} = {}) {
  return {
    environment: 'dev',
    components: ['openshift'],
    component_apps: {
      openshift: apps,
      rhel: [],
      patching: [],
      satellite: [],
      aws: [],
      provision: []
    },
    component_options: {
      openshift: options,
      rhel: [],
      patching: [],
      satellite: [],
      aws: [],
      provision: []
    },
    openshift: {
      api_host: 'https://api.ocp-dev.dev.rhlab:6443',
      oauth_rhbk: { client_id: 'OpenshiftDev' }
    },
    aap,
    ...extra
  };
}

test('Configure OpenShift only → Run OpenShift Bootstrap', () => {
  const data = base({ options: ['oauth_rhbk'] });
  const ownership = resolveBootstrapExecutionOwnership({
    data,
    preferredOperation: 'configure-openshift'
  });
  assert.equal(ownership.owner, 'configure-openshift');
  assert.equal(ownership.executable, true);
  assert.equal(
    resolveBootstrapOperationLabels({ data, preferredOperation: 'configure-openshift' }).bootstrapButtonLabel,
    'Run OpenShift Bootstrap'
  );
});

test('Components only → Run Bootstrap', () => {
  const data = base({ apps: ['rhbk'] });
  const ownership = resolveBootstrapExecutionOwnership({
    data,
    preferredOperation: 'configure-openshift'
  });
  assert.equal(ownership.owner, 'components');
  assert.equal(ownership.bootstrapButtonLabel, 'Run Bootstrap');
  assert.equal(hasExplicitComponentProfileSelection(data), true);
});

test('Mixed RHBK + OAuth → Components owns, both items preserved, RHBK before OAuth', () => {
  // Valid normalized schema: platform in components[], RHBK under component_apps,
  // OpenShift OAuth under component_options — not a second top-level "rhbk" component.
  const data = base({ apps: ['rhbk'], options: ['oauth_rhbk'] });
  data.component_options.rhbk = ['install', 'client_scopes', 'realm', 'client'];
  const ownership = resolveBootstrapExecutionOwnership({
    data,
    preferredOperation: 'configure-openshift'
  });
  assert.equal(ownership.owner, 'components');
  assert.equal(ownership.hasConfigureOpenShift, true);
  assert.equal(
    resolveBootstrapOperationLabels({ data, preferredOperation: 'configure-openshift' }).bootstrapButtonLabel,
    'Run Bootstrap'
  );

  const summary = buildPlannedAutomationSummary({
    data,
    preferredOperation: 'configure-openshift'
  });
  assert.equal(summary.operation.id, 'bootstrap');
  assert.equal(summary.mode, 'No AAP');
  assert.ok(summary.items.some((i) => i.id === 'rhbk'));
  assert.ok(summary.items.some((i) => i.id === 'oauth_rhbk'));
  const rhbkIdx = summary.items.findIndex((i) => i.id === 'rhbk');
  const oauthIdx = summary.items.findIndex((i) => i.id === 'oauth_rhbk');
  assert.ok(rhbkIdx < oauthIdx);
  assert.match(summary.footnote, /Components & Profiles owns execution/);
});

test('oauth_rhbk alone does not count as an explicit RHBK component', () => {
  const data = base({ options: ['oauth_rhbk'], apps: [] });
  assert.deepEqual(listExplicitComponentProfileApps(data), []);
  assert.equal(hasExplicitComponentProfileSelection(data), false);
  const ownership = resolveBootstrapExecutionOwnership({ data });
  assert.equal(ownership.owner, 'configure-openshift');
});

test('Neither selected → not executable / Step 6 disabled', () => {
  const data = base({ apps: [], options: [] });
  const ownership = resolveBootstrapExecutionOwnership({
    data,
    preferredOperation: 'configure-openshift'
  });
  assert.equal(ownership.owner, 'none');
  assert.equal(ownership.executable, false);
  const primary = resolveStep6PrimaryAction({
    bootstrapStatus: 'idle',
    aapEnabled: false,
    preferredOperation: 'configure-openshift',
    data
  });
  assert.equal(primary.disabled, true);
  assert.equal(primary.label, 'Run Bootstrap');
});

test('Configure-only NFS still Run OpenShift Bootstrap', () => {
  const data = base({
    options: ['storage_class'],
    extra: {
      openshift: {
        api_host: 'https://api.ocp-dev.dev.rhlab:6443',
        storage_class_nfs: true,
        storage_class_iscsi: false,
        install_nfs_during_bootstrap: true
      }
    }
  });
  const labels = resolveBootstrapOperationLabels({
    data,
    preferredOperation: 'configure-openshift'
  });
  assert.equal(labels.bootstrapButtonLabel, 'Run OpenShift Bootstrap');
  assert.equal(labels.executable, true);
});

test('orderPlannedItemsForExecution puts rhbk before oauth_rhbk', () => {
  const ordered = orderPlannedItemsForExecution([
    { id: 'oauth_rhbk', label: 'OAuth' },
    { id: 'rhbk', label: 'RHBK' },
    { id: 'grafana', label: 'Grafana' }
  ]);
  assert.deepEqual(ordered.map((i) => i.id), ['rhbk', 'grafana', 'oauth_rhbk']);
});

test('duplicate mappings are not duplicated in mixed plan', () => {
  const data = base({ apps: ['rhbk'], options: ['oauth_rhbk'] });
  const summary = buildPlannedAutomationSummary({ data, preferredOperation: 'configure-openshift' });
  const ids = summary.items.map((i) => i.id);
  assert.equal(ids.filter((id) => id === 'rhbk').length, 1);
  assert.equal(ids.filter((id) => id === 'oauth_rhbk').length, 1);
});
