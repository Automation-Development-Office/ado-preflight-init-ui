import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { virtStep4Mode } from '../src/openshiftVirtStep4.mjs';
import { selfServiceJobTemplateName, normalizeSelfService } from '../src/openshiftVirtSelfService.mjs';
import { resolveOpenshiftVirtConnection } from '../src/openshiftVirtConnection.mjs';
import { removePlatformFromSelection } from '../src/platformSelection.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (rel) => fs.readFileSync(path.join(HERE, '..', rel), 'utf8');
const app = read('src/App.jsx');
const server = read('server.js');

/** The OpenShift Virt VM form (Step 4) as one slice of App.jsx. */
const virtForm = (() => {
  const start = app.indexOf('const renderOpenshiftVirtConfig = () => {');
  const end = app.indexOf('const renderProvisionConfig = () =>', start);
  assert.ok(start > 0 && end > start, 'could not locate the OpenShift Virt VM form in App.jsx');
  return app.slice(start, end);
})();

const policy = {
  enabled: true,
  images: [{ id: 'rhel9', label: 'RHEL 9', preference: 'rhel.9' }],
  sizes: [{ label: 'Small', instance_type: 'u1.medium' }],
  namespaces: ['team-a']
};

const withPolicy = (aap) => ({
  aap,
  components: ['provision'],
  component_apps: { provision: ['openshift_virt'] },
  component_config: { openshift_virt: { namespace: 'team-a', self_service: policy } }
});

// --- Step 1 owns the execution mode -------------------------------------------------

test('Step 4 reads the execution mode from Step 1 (aap.enabled), default AAP', () => {
  assert.equal(virtStep4Mode({}).executionMode, 'aap');
  assert.equal(virtStep4Mode({ aap: {} }).executionMode, 'aap');
  assert.equal(virtStep4Mode({ aap: { enabled: true } }).executionMode, 'aap');
  assert.equal(virtStep4Mode({ aap: { enabled: false } }).executionMode, 'local');
});

test('the VM form has no Local/AAP selector of its own', () => {
  assert.doesNotMatch(virtForm, /Local Ansible|Local \/ No AAP|Using AAP|execution mode/i);
  assert.doesNotMatch(virtForm, /aap\.enabled|'aap',\s*'enabled'/);
  assert.match(virtForm, /virtStep4Mode\(data\)/);
  assert.doesNotMatch(read('src/openshiftVirtStep4.mjs'), /\bset\(|setData|fetch\(/);
});

test('Step 4 never changes the execution mode or the form data it is given', () => {
  const frozen = JSON.parse(JSON.stringify(withPolicy({ enabled: false })));
  const before = JSON.stringify(frozen);
  const deepFreeze = (o) => {
    Object.values(o).forEach((v) => { if (v && typeof v === 'object') deepFreeze(v); });
    return Object.freeze(o);
  };
  deepFreeze(frozen);
  virtStep4Mode(frozen);
  assert.equal(JSON.stringify(frozen), before);
});

// --- Self Service is AAP-only in the UI, and the policy survives mode switches -------

test('AAP mode shows the Self Service policy form and the Advanced template name', () => {
  const mode = virtStep4Mode(withPolicy({ enabled: true }));
  assert.equal(mode.showSelfServicePolicy, true);
  assert.equal(mode.showAdvancedTemplateName, true);
  assert.equal(mode.selfServiceNote, '');
});

test('Local mode hides AAP-only template configuration', () => {
  const mode = virtStep4Mode(withPolicy({ enabled: false }));
  assert.equal(mode.showSelfServicePolicy, false);
  assert.equal(mode.showAdvancedTemplateName, false);
});

test('Local mode only mentions Self Service when a saved policy exists', () => {
  assert.match(virtStep4Mode(withPolicy({ enabled: false })).selfServiceNote, /only when Step 1 uses AAP/);
  const none = { aap: { enabled: false }, component_config: { openshift_virt: { namespace: 'x' } } };
  assert.equal(virtStep4Mode(none).selfServiceNote, '');
  const off = { aap: { enabled: false }, component_config: { openshift_virt: { self_service: { enabled: false } } } };
  assert.equal(virtStep4Mode(off).selfServiceNote, '');
});

test('switching AAP -> Local -> AAP keeps the saved policy value for value', () => {
  const data = withPolicy({ enabled: true });
  const stored = () => JSON.stringify(normalizeSelfService(data.component_config.openshift_virt.self_service, {}));
  const before = stored();
  data.aap.enabled = false;
  virtStep4Mode(data);
  assert.equal(stored(), before);
  data.aap.enabled = true;
  assert.equal(virtStep4Mode(data).storedSelfServicePolicy, true);
  assert.equal(stored(), before);
});

test('App renders the Self Service form only through the Step 1 mode', () => {
  assert.match(virtForm, /step4Mode\.showSelfServicePolicy\s*\?\s*renderSelfServiceSection/);
  assert.equal((virtForm.match(/renderSelfServiceSection\(/g) || []).length, 1);
});

// --- Direct launch is gone from Step 4, but nothing underneath is deleted ------------

test('Step 4 no longer imports or renders the direct-launch panel', () => {
  assert.doesNotMatch(app, /import ProvisionVirtLaunchPanel/);
  assert.doesNotMatch(app, /<ProvisionVirtLaunchPanel/);
  assert.doesNotMatch(virtForm, /ProvisionVirtLaunchPanel|onApplyVirtConfig/);
});

test('none of the direct-launch labels are in the visible Step 4 source', () => {
  [
    'Provisioning execution',
    'Load Phase-A VM values',
    'Validate launch preview',
    'Launch provisioning job',
    'Effective configuration',
    'Show Ansible variables'
  ].forEach((label) => assert.equal(app.includes(label), false, `App.jsx still contains "${label}"`));
  assert.doesNotMatch(virtForm, /Advanced collection variables/);
});

test('the launch panel component and the provision-virt endpoints are preserved for later', () => {
  const panel = read('src/ProvisionVirtLaunchPanel.jsx');
  assert.match(panel, /export default function ProvisionVirtLaunchPanel/);
  assert.match(panel, /\/api\/controller\/jobs\/provision-virt\/preview/);
  assert.match(panel, /\/api\/controller\/jobs\/provision-virt\/launch/);
  assert.match(server, /app\.post\('\/api\/controller\/jobs\/provision-virt\/preview'/);
  assert.match(server, /app\.post\('\/api\/controller\/jobs\/provision-virt\/launch'/);
  assert.match(server, /\/api\/controller\/jobs\/:id\/status|\/api\/controller\/jobs\/:jobId\/status/);
  assert.match(read('src/openshiftVirtProvisioning.mjs'), /export function buildOpenshiftVirtEffectiveConfig/);
});

test('Step 4 offers no way to create a VM', () => {
  assert.doesNotMatch(virtForm, /provision-virt|\/launch|Launch|Create VM in OpenShift/);
  assert.doesNotMatch(virtForm, /fetch\(/);
});

// --- Templates keep their names; connection rules are unchanged ----------------------

test('the Advanced and Self Service template names are not renamed', () => {
  assert.equal(selfServiceJobTemplateName('ADO'), 'ADO | Create VM \u2014 Self Service');
  assert.match(virtForm, /Provision OpenShift Virt VM/);
  assert.match(read('src/openshiftVirtProvisioning.mjs'), /Provision OpenShift Virt VM/);
});

test('the existing read-only detect and prerequisite endpoints are intact', () => {
  assert.match(server, /app\.post\('\/api\/openshift\/virt-discovery'/);
  assert.match(server, /app\.post\('\/api\/openshift\/virtualization-check'/);
  // Phase 2 replaced the two separate controls with one discovery section.
  assert.match(virtForm, /<OpenshiftVirtDiscoverySection/);
});

test('Step 4 still uses one connection: shared with OpenShift, own without it, VM survives deselect', () => {
  const both = {
    components: ['openshift', 'provision'],
    component_apps: { provision: ['openshift_virt'] },
    openshift: { api_host: 'https://api.a:6443', token: 't' },
    component_config: { openshift_virt: { api_host: 'https://api.b:6443', api_token: 'u' } }
  };
  assert.equal(resolveOpenshiftVirtConnection(both).apiHost, 'https://api.a:6443');
  const after = removePlatformFromSelection(both, 'openshift');
  assert.deepEqual(after.component_apps.provision, ['openshift_virt']);
  assert.equal(resolveOpenshiftVirtConnection(after).apiHost, 'https://api.b:6443');
});
