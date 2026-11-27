/**
 * Install AAP duplicate-install protection (cluster + namespace scope).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AapInstallOperationStore,
  assessDuplicateInstallStart,
  buildInstallOperationKey,
  isInstallAapOpenShiftPayload,
  resolveInstallAapScope
} from '../src/aapInstallDuplicateGuard.mjs';

test('scope key is apiHost::namespace', () => {
  assert.equal(
    buildInstallOperationKey({
      apiHost: 'https://api.ocp-dev.dev.rhlab:6443/',
      namespace: 'aap-chad'
    }),
    'https://api.ocp-dev.dev.rhlab:6443::aap-chad'
  );
});

test('detects OpenShift Install AAP payload', () => {
  assert.equal(isInstallAapOpenShiftPayload({
    pre_installs: { install_aap: true, aap: { install_target: 'openshift' } },
    component_config: { aap: { namespace: 'aap-chad' } },
    openshift: { api_host: 'https://api.ocp-dev.dev.rhlab:6443' }
  }), true);
  assert.equal(isInstallAapOpenShiftPayload({
    pre_installs: { install_aap: true, aap: { install_target: 'rhel' } }
  }), false);
  assert.equal(isInstallAapOpenShiftPayload({ pre_installs: {} }), false);
});

test('store blocks second begin for same scope while running', () => {
  const store = new AapInstallOperationStore();
  const key = buildInstallOperationKey({
    apiHost: 'https://api.ocp-dev.dev.rhlab:6443',
    namespace: 'aap-chad'
  });
  const first = store.begin({
    key,
    apiHost: 'https://api.ocp-dev.dev.rhlab:6443',
    namespace: 'aap-chad'
  });
  assert.equal(first.started, true);
  assert.equal(first.blocked, false);
  const second = store.begin({
    key,
    apiHost: 'https://api.ocp-dev.dev.rhlab:6443',
    namespace: 'aap-chad'
  });
  assert.equal(second.started, false);
  assert.equal(second.blocked, true);
  assert.match(second.reason, /already running/i);
  store.complete(key, { status: 'failed' });
  const third = store.begin({
    key,
    apiHost: 'https://api.ocp-dev.dev.rhlab:6443',
    namespace: 'aap-chad'
  });
  assert.equal(third.started, true);
});

test('resolveInstallAapScope reads api + namespace', () => {
  const scope = resolveInstallAapScope({
    pre_installs: { install_aap: true },
    openshift: { api_host: 'https://api.ocp-dev.dev.rhlab:6443' },
    component_config: { aap: { namespace: 'aap-chad' } }
  });
  assert.equal(scope.isInstallAap, true);
  assert.equal(scope.namespace, 'aap-chad');
  assert.match(scope.key, /aap-chad$/);
});

test('client assess blocks overlapping start', () => {
  assert.equal(assessDuplicateInstallStart({
    bootstrapStatus: 'idle'
  }).blocked, false);
  assert.equal(assessDuplicateInstallStart({
    bootstrapStatus: 'idle',
    lastBootstrapResult: { status: 'running' },
    activeScopeKey: 'api::aap-chad',
    requestedScopeKey: 'api::aap-chad'
  }).blocked, true);
});
