import assert from 'node:assert/strict';
import test from 'node:test';
import {
  reconcileLiveComponentSelection,
  liveSelectedApps
} from '../src/effectiveSelection.mjs';
import { buildBootstrapExecutionPlan } from '../src/bootstrapExecutionPlan.mjs';
import { buildReviewModel } from '../src/reviewModel.mjs';
import { pruneInactiveComponentApps } from '../component-selection.js';

const CATALOGS = {
  openshift: ['grafana', 'gitlab', 'rhbk', 'cert_manager', 'acm', 'acs', 'quay', 'netbox', 'bookstack'],
  rhel: ['idm'],
  patching: ['patching'],
  aws: ['ec2_ami_copy'],
  provision: ['openshift_virt'],
  satellite: ['satellite']
};

function importedMany() {
  return {
    environment: 'prod',
    domain: 'example.com',
    components: ['openshift', 'rhel', 'satellite', 'grafana', 'gitlab', 'rhbk', 'acm'],
    component_apps: {
      openshift: ['grafana', 'gitlab', 'rhbk', 'acm', 'acs', 'quay', 'netbox', 'bookstack', 'cert_manager'],
      rhel: ['idm'],
      satellite: ['satellite'],
      patching: [],
      aws: [],
      provision: []
    },
    component_options: { openshift: [] },
    component_config: {
      grafana: { hostname: 'grafana.example', admin_password: 'keep-me' },
      cert_manager: { update_default_ingress: false }
    },
    selected_component_apps: [
      'grafana', 'gitlab', 'rhbk', 'acm', 'acs', 'quay', 'netbox', 'bookstack', 'cert_manager', 'idm', 'satellite'
    ],
    aap: { enabled: true, git_url: 'https://github.com/org/repo.git', organization: 'DEV' },
    git: { auto_push: false, token: '' }
  };
}

function deselectAllButIngress(data) {
  const copy = JSON.parse(JSON.stringify(data));
  copy.component_apps = {
    openshift: [],
    rhel: [],
    satellite: [],
    patching: [],
    aws: [],
    provision: []
  };
  copy.component_options = { openshift: ['update_default_ingress'] };
  copy.components = ['openshift'];
  copy.component_config.cert_manager = {
    ...(copy.component_config.cert_manager || {}),
    update_default_ingress: true
  };
  // Stale imported snapshot must not win.
  copy.selected_component_apps = data.selected_component_apps;
  return reconcileLiveComponentSelection(copy);
}

test('deselect 19 of 20 → Step 5 review and plan show only Default Ingress Certificate', () => {
  const live = deselectAllButIngress(importedMany());
  assert.deepEqual(live.selected_component_apps, []);
  assert.deepEqual(live.components, ['openshift']);
  assert.deepEqual(live.component_apps.openshift, []);
  assert.ok(live.component_config.grafana.admin_password === 'keep-me', 'config preserved');

  const review = buildReviewModel({ data: live, bootstrapStatus: 'idle' });
  const ids = review.items.map((i) => i.id).sort();
  assert.deepEqual(ids, ['update_default_ingress']);
  assert.equal(review.overview.selectedCount, 1);
  assert.equal(review.overview.gitPush, false);

  const plan = buildBootstrapExecutionPlan(live);
  const selectedLine = plan.lines.find((l) => l.startsWith('Selected components:'));
  assert.ok(selectedLine, selectedLine);
  assert.ok(selectedLine.includes('update_default_ingress'));
  assert.ok(!selectedLine.includes('cert_manager'));
  assert.ok(!selectedLine.includes('grafana'));
  assert.ok(!selectedLine.includes('gitlab'));
  assert.ok(plan.lines.some((l) => l.includes('Git publishing: off')));
});

test('stale selected_component_apps never overrides live component_apps in execution plan', () => {
  const data = {
    components: ['openshift'],
    component_apps: { openshift: [] },
    component_options: { openshift: ['update_default_ingress'] },
    selected_component_apps: ['grafana', 'gitlab', 'rhbk', 'acm', 'acs', 'quay', 'netbox'],
    aap: { enabled: true, organization: 'DEV' },
    git: { auto_push: true }
  };
  const plan = buildBootstrapExecutionPlan(data);
  const selectedLine = plan.lines.find((l) => l.startsWith('Selected components:'));
  assert.ok(!/grafana|gitlab|rhbk|acm|acs|quay|netbox/.test(selectedLine));
  assert.ok(/update_default_ingress/.test(selectedLine));
  assert.ok(!/cert_manager/.test(selectedLine));
});

test('reconcile keeps empty target platforms and clears stale selected_component_apps', () => {
  // Step 1 may select RHEL/Satellite before Step 4 picks apps — do not strip them.
  const out = reconcileLiveComponentSelection({
    components: ['openshift', 'rhel', 'satellite', 'grafana'],
    component_apps: { openshift: [], rhel: [], satellite: [] },
    component_options: { openshift: ['update_default_ingress'] },
    selected_component_apps: ['grafana', 'idm', 'satellite']
  });
  assert.deepEqual(out.components.sort(), ['openshift', 'rhel', 'satellite']);
  assert.deepEqual(out.selected_component_apps, []);
  // Ingress alone does not imply Certificate Manager in live apps.
  assert.deepEqual(liveSelectedApps(out), []);
});

test('reselect restores prior component_config after reconcile', () => {
  const after = deselectAllButIngress(importedMany());
  after.component_apps.openshift.push('grafana');
  after.components = ['openshift'];
  const again = reconcileLiveComponentSelection(after);
  assert.ok(again.component_apps.openshift.includes('grafana'));
  assert.equal(again.component_config.grafana.admin_password, 'keep-me');
});

test('prune + reconcile effective payload matches Step 5 selection for Bootstrap', () => {
  const live = deselectAllButIngress(importedMany());
  const pruned = pruneInactiveComponentApps(JSON.parse(JSON.stringify(live)), {
    catalogs: CATALOGS,
    orphanApps: []
  });
  const effective = reconcileLiveComponentSelection(pruned);
  effective.selected_component_apps = liveSelectedApps(effective);
  assert.deepEqual(effective.selected_component_apps.sort(), []);
  assert.deepEqual(effective.components, ['openshift']);
  const review = buildReviewModel({ data: effective });
  assert.equal(review.items.filter((i) => i.kind === 'app').length, 0);
  assert.equal(review.items.filter((i) => i.kind === 'option').length, 1);
});

test('backward/forward selection unchanged after reconcile idempotence', () => {
  const live = deselectAllButIngress(importedMany());
  const again = reconcileLiveComponentSelection(live);
  assert.deepEqual(again.components, live.components);
  assert.deepEqual(again.component_apps.openshift, live.component_apps.openshift);
  assert.deepEqual(again.component_options.openshift, live.component_options.openshift);
});
