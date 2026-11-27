import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  removePlatformFromSelection,
  platformRemovalPreview
} from '../src/platformSelection.mjs';
import {
  liveSelectedApps,
  reconcileLiveComponentSelection
} from '../src/effectiveSelection.mjs';
import { platformCatalogs } from '../src/catalogDefinitions.mjs';
import {
  isStep4GroupShell,
  STEP4_HIDDEN_GROUP_SHELLS
} from '../src/step4Catalog.mjs';
import { pruneInactiveComponentApps, selectedComponentAppsFrom } from '../component-selection.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

/** Bootstrap payload apps, derived the same way buildPreflightPayload does. */
function payloadApps(data) {
  const reconciled = reconcileLiveComponentSelection(clone(data));
  const pruned = pruneInactiveComponentApps(reconciled, { catalogs: platformCatalogs });
  return selectedComponentAppsFrom(pruned, { catalogs: platformCatalogs }).sort();
}

/** The reporter's session: Provisioning (OpenShift Virt VM) and Satellite both on. */
function provisioningAndSatellite() {
  return {
    components: ['provision', 'satellite'],
    component_apps: {
      provision: ['openshift_virt'],
      satellite: ['satellite'],
      openshift: [], rhel: [], patching: [], aws: []
    },
    component_options: { satellite: ['satellite_server_install'] },
    component_config: {
      openshift_virt: { vm_name: 'client-1', namespace: 'ado-built-vm' },
      satellite: { satellite_install_location: 'rhel' }
    }
  };
}

test('Provisioning is a platform: Step 4 has no Provisioning card, OpenShift Virt VM appears once', () => {
  assert.equal(isStep4GroupShell('provision'), false);
  assert.ok(STEP4_HIDDEN_GROUP_SHELLS.has('provision'));
  // Other platform shells are unchanged.
  ['rhel', 'patching', 'aws', 'satellite'].forEach((group) => {
    assert.equal(isStep4GroupShell(group), true, group);
  });
  // The selectable provisioning items are the components only.
  const provisioningItems = platformCatalogs.provision;
  assert.equal(provisioningItems.filter((id) => id === 'openshift_virt').length, 1);
  assert.equal(provisioningItems.includes('provision'), false);
});

test('Step 4 source uses the shell rule and routes openshift_virt to the one VM form', () => {
  const app = fs.readFileSync(path.join(HERE, '..', 'src', 'App.jsx'), 'utf8');
  assert.match(app, /if \(isStep4GroupShell\(group\)\)/);
  assert.match(app, /case 'openshift_virt':\s*return renderOpenshiftVirtConfig\(\);/);
  // The inner "Provisioning Options" checklist (a second place to pick OpenShift Virt VM) is gone.
  assert.doesNotMatch(app, /renderGroupComponentOptions\(\s*'provision'/);
});

test('removing Satellite removes Satellite-owned selections and leaves unrelated VM provisioning', () => {
  const next = removePlatformFromSelection(provisioningAndSatellite(), 'satellite');
  assert.equal(next.components.includes('satellite'), false);
  assert.deepEqual(next.component_apps.satellite, []);
  assert.deepEqual(next.component_options.satellite, []);
  assert.deepEqual(next.component_apps.provision, ['openshift_virt']);
  assert.equal(next.components.includes('provision'), true);
  assert.deepEqual(liveSelectedApps(next), ['openshift_virt']);
});

test('removing a platform updates the effective Bootstrap payload', () => {
  assert.deepEqual(payloadApps(provisioningAndSatellite()), ['openshift_virt', 'satellite']);
  const next = removePlatformFromSelection(provisioningAndSatellite(), 'satellite');
  assert.deepEqual(payloadApps(next), ['openshift_virt']);
  const noVirt = removePlatformFromSelection(provisioningAndSatellite(), 'provision');
  assert.deepEqual(payloadApps(noVirt), ['satellite']);
});

test('removing Provisioning removes OpenShift Virt VM but keeps its saved configuration', () => {
  const next = removePlatformFromSelection(provisioningAndSatellite(), 'provision');
  assert.deepEqual(next.component_apps.provision, []);
  assert.equal(next.components.includes('provision'), false);
  assert.equal(liveSelectedApps(next).includes('openshift_virt'), false);
  assert.equal(next.component_config.openshift_virt.vm_name, 'client-1');
  assert.equal(next.component_config.satellite.satellite_install_location, 'rhel');
});

test('removing OpenShift does not remove OpenShift Virt VM (no blanket parent rule)', () => {
  const data = {
    components: ['openshift', 'provision'],
    component_apps: { openshift: ['grafana'], provision: ['openshift_virt'], rhel: [], patching: [], aws: [], satellite: [] },
    component_options: { openshift: ['admin_htpasswd'] },
    component_config: { openshift_virt: { vm_name: 'vm1' } }
  };
  const next = removePlatformFromSelection(data, 'openshift');
  assert.equal(next.components.includes('openshift'), false);
  assert.deepEqual(next.component_apps.openshift, []);
  assert.deepEqual(next.component_apps.provision, ['openshift_virt']);
  assert.deepEqual(liveSelectedApps(next), ['openshift_virt']);
  assert.deepEqual(payloadApps(next), ['openshift_virt']);
});

test('leftover platform options do not bring a removed platform back', () => {
  const data = {
    components: ['openshift'],
    component_apps: { openshift: [], rhel: [], patching: [], aws: [], provision: [], satellite: [] },
    component_options: { openshift: ['console_banner', 'storage_class'] },
    component_config: {}
  };
  const next = removePlatformFromSelection(data, 'openshift');
  assert.equal(next.components.includes('openshift'), false);
  assert.deepEqual(next.component_options.openshift, []);
});

test('an app another selected platform also lists stays selected, and the dialog says so', () => {
  const data = {
    components: ['rhel', 'satellite'],
    component_apps: { rhel: ['satellite', 'idm'], satellite: ['satellite'], openshift: [], patching: [], aws: [], provision: [] },
    component_options: {},
    component_config: {}
  };
  const next = removePlatformFromSelection(data, 'satellite');
  assert.deepEqual(next.component_apps.satellite, []);
  assert.ok(liveSelectedApps(next).includes('satellite'), 'still selected through RHEL');
  assert.ok(liveSelectedApps(next).includes('idm'));
  const preview = platformRemovalPreview(data, 'satellite', (id) => id);
  assert.deepEqual(preview.keep.map((item) => item.id), ['satellite']);
  assert.equal(preview.remove.some((item) => item.id === 'satellite'), false);
});

test('removal preview lists what goes', () => {
  const preview = platformRemovalPreview(provisioningAndSatellite(), 'satellite', (id) => id);
  assert.equal(preview.platformLabel, 'Satellite');
  assert.ok(preview.remove.some((item) => item.id === 'satellite_server_install'));
  assert.deepEqual(preview.keep, []);
  const virtPreview = platformRemovalPreview(provisioningAndSatellite(), 'provision', (id) => id);
  assert.deepEqual(virtPreview.remove.map((item) => item.id), ['openshift_virt']);
});

test('removing one platform out of "all" expands the rest and does not leave stale selections', () => {
  const data = {
    components: ['all'],
    component_apps: { openshift: [], rhel: [], patching: [], aws: [], provision: [], satellite: [] },
    component_options: {},
    component_config: {}
  };
  const next = removePlatformFromSelection(data, 'provision');
  assert.equal(next.components.includes('all'), false);
  assert.equal(next.components.includes('provision'), false);
  assert.deepEqual(next.component_apps.provision, []);
  assert.ok(next.component_apps.satellite.includes('satellite'));
  assert.equal(liveSelectedApps(next).includes('openshift_virt'), false);
});

test('removal does not mutate its input and removing twice is stable', () => {
  const data = provisioningAndSatellite();
  const snapshot = clone(data);
  const once = removePlatformFromSelection(data, 'satellite');
  assert.deepEqual(data, snapshot);
  const twice = removePlatformFromSelection(once, 'satellite');
  assert.deepEqual(twice, once);
});

test('switching profiles never leaves apps of an unselected platform in the payload', () => {
  const stale = {
    components: ['openshift'],
    component_apps: { openshift: ['grafana'], provision: ['openshift_virt'], satellite: ['satellite'], rhel: [], patching: [], aws: [] },
    component_options: {},
    component_config: {}
  };
  // Server-side prune is the last line of defence for imported or stale state.
  const pruned = pruneInactiveComponentApps(clone(stale), { catalogs: platformCatalogs });
  assert.deepEqual(selectedComponentAppsFrom(pruned, { catalogs: platformCatalogs }), ['grafana']);
});

test('Step 1 uses the shared removal path and confirms before removing owned components', () => {
  const app = fs.readFileSync(path.join(HERE, '..', 'src', 'App.jsx'), 'utf8');
  assert.match(app, /const removePlatform = group =>/);
  assert.match(app, /removePlatformFromSelection\(prev, group\)/);
  assert.match(app, /platformRemovalPreview\(data, group, labelFor\)/);
  assert.match(app, /Remove platform and components/);
  // The old "nothing was removed" block must not come back.
  assert.doesNotMatch(app, /Deselect those components before removing/);
});
