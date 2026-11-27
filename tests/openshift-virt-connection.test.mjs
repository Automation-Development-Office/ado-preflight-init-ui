import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  VIRT_CONNECTION_SOURCE,
  openshiftPlatformSelected,
  resolveOpenshiftVirtConnection,
  stripLocalVirtConnectionWhenShared
} from '../src/openshiftVirtConnection.mjs';
import {
  resolveOpenshiftVirtFormConfig,
  validateOpenshiftVirtLaunchConfig,
  buildControllerLaunchPayload,
  AUTH_EXTRA_VAR_BLOCKLIST
} from '../src/openshiftVirtProvisioning.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHARED = { api_host: 'https://api.shared.example:6443', token: 'shared-token', skip_tls_verify: false };
const LOCAL = {
  api_host: 'https://api.local.example:6443',
  api_token: 'local-token',
  skip_tls_verify: true,
  vm_name: 'vm1',
  namespace: 'ado-built-vm',
  ssh_public_key: 'ssh-rsa AAAA test@host'
};

function form({ components, openshift = SHARED, local = LOCAL } = {}) {
  return {
    environment: 'dev',
    components,
    component_apps: { provision: ['openshift_virt'] },
    openshift: { ...openshift },
    component_config: { openshift_virt: { ...local } }
  };
}

test('OpenShift + Provisioning: the VM reuses the shared OpenShift connection', () => {
  const data = form({ components: ['openshift', 'provision'] });
  const conn = resolveOpenshiftVirtConnection(data);
  assert.equal(conn.source, VIRT_CONNECTION_SOURCE.SHARED);
  assert.equal(conn.apiHost, SHARED.api_host);
  assert.equal(conn.token, 'shared-token');
  assert.equal(conn.skipTlsVerify, false);
});

test('Provisioning only: the VM uses its own connection fields', () => {
  const data = form({ components: ['provision'] });
  const conn = resolveOpenshiftVirtConnection(data);
  assert.equal(conn.source, VIRT_CONNECTION_SOURCE.LOCAL);
  assert.equal(conn.apiHost, LOCAL.api_host);
  assert.equal(conn.token, 'local-token');
  assert.equal(conn.reason, 'openshift_not_selected');
});

test('OpenShift selected but its connection is incomplete: the VM form asks for its own', () => {
  const data = form({ components: ['openshift', 'provision'], openshift: { api_host: SHARED.api_host, token: '' } });
  const conn = resolveOpenshiftVirtConnection(data);
  assert.equal(conn.source, VIRT_CONNECTION_SOURCE.LOCAL);
  assert.equal(conn.reason, 'shared_incomplete');
  assert.equal(conn.apiHost, LOCAL.api_host);
});

test('"all platforms" counts as OpenShift selected', () => {
  assert.equal(openshiftPlatformSelected({ components: ['all'] }), true);
  assert.equal(resolveOpenshiftVirtConnection(form({ components: ['all'] })).source, VIRT_CONNECTION_SOURCE.SHARED);
});

test('deselecting OpenShift keeps the VM and switches it to its own settings with values preserved', () => {
  const selected = form({ components: ['openshift', 'provision'] });
  const deselected = form({ components: ['provision'] });
  assert.equal(resolveOpenshiftVirtConnection(selected).source, 'shared');
  const conn = resolveOpenshiftVirtConnection(deselected);
  assert.equal(conn.source, 'local');
  // Nothing was erased while the shared connection was active.
  assert.equal(selected.component_config.openshift_virt.api_host, LOCAL.api_host);
  assert.equal(selected.component_config.openshift_virt.api_token, 'local-token');
  assert.equal(conn.apiHost, LOCAL.api_host);
});

test('validation, preview and launch all resolve the same effective connection', () => {
  const shared = form({ components: ['openshift', 'provision'] });
  const sharedCfg = resolveOpenshiftVirtFormConfig(shared);
  assert.equal(sharedCfg.api_host, SHARED.api_host);
  assert.equal(sharedCfg.api_token, 'shared-token');
  assert.equal(sharedCfg.skip_tls_verify, false);
  const validation = validateOpenshiftVirtLaunchConfig(shared);
  assert.equal(validation.effective.form.api_host, SHARED.api_host);
  assert.equal(buildControllerLaunchPayload(shared).validation.effective.form.api_host, SHARED.api_host);

  const local = form({ components: ['provision'] });
  const localCfg = resolveOpenshiftVirtFormConfig(local);
  assert.equal(localCfg.api_host, LOCAL.api_host);
  assert.equal(localCfg.api_token, 'local-token');
  assert.equal(localCfg.skip_tls_verify, true);
});

test('credentials never reach Contoller launch variables from either source', () => {
  for (const components of [['openshift', 'provision'], ['provision']]) {
    const payload = buildControllerLaunchPayload(form({ components }));
    const vars = payload.launch.extra_vars;
    AUTH_EXTRA_VAR_BLOCKLIST.forEach((key) => {
      assert.equal(Object.prototype.hasOwnProperty.call(vars, key), false, key);
    });
    const text = JSON.stringify(vars);
    assert.equal(text.includes('shared-token'), false);
    assert.equal(text.includes('local-token'), false);
  }
});

test('Bootstrap payload: shared connection active -> VM-local connection keys are omitted', () => {
  const payload = form({ components: ['openshift', 'provision'] });
  stripLocalVirtConnectionWhenShared(payload);
  const virt = payload.component_config.openshift_virt;
  assert.equal('api_host' in virt, false);
  assert.equal('api_token' in virt, false);
  assert.equal('skip_tls_verify' in virt, false);
  // VM settings and the shared platform connection are untouched.
  assert.equal(virt.vm_name, 'vm1');
  assert.equal(virt.ssh_public_key, LOCAL.ssh_public_key);
  assert.equal(payload.openshift.api_host, SHARED.api_host);
});

test('Bootstrap payload: Provisioning without OpenShift keeps the VM-local connection', () => {
  const payload = form({ components: ['provision'] });
  stripLocalVirtConnectionWhenShared(payload);
  const virt = payload.component_config.openshift_virt;
  assert.equal(virt.api_host, LOCAL.api_host);
  assert.equal(virt.api_token, 'local-token');
  assert.equal(virt.skip_tls_verify, true);
});

test('stripping is a no-op when the VM is not in the payload', () => {
  const payload = { components: ['openshift'], openshift: { ...SHARED }, component_config: {} };
  assert.doesNotThrow(() => stripLocalVirtConnectionWhenShared(payload));
  assert.deepEqual(payload.component_config, {});
});

test('App wires the form and payload to the same connection rule', () => {
  const app = fs.readFileSync(path.join(HERE, '..', 'src', 'App.jsx'), 'utf8');
  assert.match(app, /resolveOpenshiftVirtConnection\(data\)/);
  assert.match(app, /stripLocalVirtConnectionWhenShared\(payload\);/);
  // Local fields are only rendered when the shared connection is not active.
  assert.match(app, /\{!sharedConnection && \(\s*<>\s*\{renderTextField\('OpenShift API Host'/);
});
