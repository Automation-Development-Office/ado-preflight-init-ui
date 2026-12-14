/**
 * Install AAP Bootstrap admission (fresh discovery + mode gate).
 * Pure module tests + toast danger styling. No network / cluster / Ansible.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  isOpenShiftInstallAapPayload,
  installAapDiscoveryTargetKey,
  assessInstallAapBootstrapAdmission,
  installAapAdmissionBlockedBody,
  importStatusIsDanger
} from '../src/aapInstallAdmission.mjs';
import { classifyBootstrapResponse } from '../src/focusedRun.mjs';
import { BOOTSTRAP_STATUS } from '../src/bootstrapRunState.mjs';
import { AAP_INSTALL_MODES } from '../src/aapInstallDiscovery.mjs';

function installPayload(overrides = {}) {
  return {
    pre_installs: { install_aap: true, aap: { install_target: 'openshift' } },
    component_config: {
      aap: {
        namespace: 'aap',
        install_mode: AAP_INSTALL_MODES.fresh,
        install_during_bootstrap: true,
        install_target: 'openshift',
        storage: 'nfs-csi'
      }
    },
    openshift: {
      api_host: 'https://api.ocp.example:6443',
      token: 'sha256~CANARY',
      skip_tls_verify: true
    },
    aap: { vault_password: 'vault' },
    ...overrides
  };
}

function clearInventory() {
  return {
    apiHost: 'https://api.ocp.example:6443',
    namespace: 'aap',
    platforms: [],
    flags: {
      namespaceHasConflicts: false,
      encryptionRisk: 'none',
      hasPlatform: false,
      hasPostgresPvc: false,
      hasEncryptionSecrets: false
    },
    permissionDenied: false,
    discoveryIncomplete: false,
    errors: []
  };
}

function conflictInventory() {
  const inv = clearInventory();
  inv.platforms = [{ name: 'aap' }];
  inv.flags.namespaceHasConflicts = true;
  inv.flags.hasPlatform = true;
  inv.flags.hasPostgresPvc = true;
  return inv;
}

test('isOpenShiftInstallAapPayload detects OpenShift install and skips RHEL', () => {
  assert.equal(isOpenShiftInstallAapPayload(installPayload()), true);
  assert.equal(isOpenShiftInstallAapPayload(installPayload({
    pre_installs: { install_aap: true, aap: { install_target: 'rhel' } },
    component_config: { aap: { install_target: 'rhel', namespace: 'aap' } }
  })), false);
  assert.equal(isOpenShiftInstallAapPayload({ pre_installs: { install_aap: false } }), false);
});

test('discovery target key changes when API host, namespace, token, or TLS changes', () => {
  const base = installAapDiscoveryTargetKey(installPayload());
  assert.notEqual(
    base,
    installAapDiscoveryTargetKey(installPayload({
      openshift: { api_host: 'https://other:6443', token: 'sha256~CANARY', skip_tls_verify: true }
    }))
  );
  assert.notEqual(
    base,
    installAapDiscoveryTargetKey(installPayload({
      component_config: { aap: { ...installPayload().component_config.aap, namespace: 'other' } }
    }))
  );
  assert.notEqual(
    base,
    installAapDiscoveryTargetKey(installPayload({
      openshift: { api_host: 'https://api.ocp.example:6443', token: '', skip_tls_verify: true }
    }))
  );
  assert.notEqual(
    base,
    installAapDiscoveryTargetKey(installPayload({
      openshift: { api_host: 'https://api.ocp.example:6443', token: 'sha256~CANARY', skip_tls_verify: false }
    }))
  );
});

test('admission allows Fresh Install when fresh inventory has no conflicts', () => {
  const result = assessInstallAapBootstrapAdmission({
    data: installPayload(),
    inventory: clearInventory()
  });
  assert.equal(result.ok, true);
  assert.equal(result.code, '');
});

test('admission blocks Hub Redis when discovery shows no default StorageClass', () => {
  const data = installPayload({
    component_config: {
      aap: {
        namespace: 'aap',
        install_mode: AAP_INSTALL_MODES.fresh,
        install_during_bootstrap: true,
        install_target: 'openshift',
        storage: 'nfs-dev',
        postgres_storage: 'nfs-dev',
        hub_storage_type: 'file',
        hub_storage_override: true,
        hub_storage_class: 'nfs-dev',
        install_hub: true,
        install_controller: true
      }
    }
  });
  const result = assessInstallAapBootstrapAdmission({
    data,
    inventory: clearInventory(),
    storageClasses: [{ name: 'nfs-dev', default: false }],
    storageDiscoveryStatus: 'ok'
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'install-aap-storage-blocked');
  assert.ok(result.blockers.some((b) => /Hub Redis/i.test(b)));
});

test('admission does not treat StorageClass 403 as a missing default', () => {
  const result = assessInstallAapBootstrapAdmission({
    data: installPayload(),
    inventory: clearInventory(),
    storageClasses: [],
    storageDiscoveryStatus: 'denied',
    storageDiscoveryError: 'HTTP 403 Forbidden'
  });
  assert.equal(result.ok, true);
});

test('admission blocks Fresh Install when conflicts remain after manual cleanup not done', () => {
  const result = assessInstallAapBootstrapAdmission({
    data: installPayload(),
    inventory: conflictInventory()
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'install-aap-mode-blocked');
  assert.ok(result.blockers.some((b) => /Fresh Install is blocked/i.test(b)));
  const body = installAapAdmissionBlockedBody(result);
  assert.equal(body.status, 'blocked');
  assert.equal(body.exitCode, null);
  assert.match(body.error, /Install AAP blocked/);
});

test('admission blocks when discovery fails — actionable error, not playbook failure', () => {
  const result = assessInstallAapBootstrapAdmission({
    data: installPayload(),
    inventory: null,
    discoverError: 'HTTP 401 Unauthorized'
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'install-aap-discovery-failed');
  assert.ok(result.blockers.some((b) => /HTTP 401/i.test(b)));
});

test('admission requires target fields before discovery', () => {
  const result = assessInstallAapBootstrapAdmission({
    data: installPayload({ openshift: { api_host: '', token: '', skip_tls_verify: true } }),
    inventory: null
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'install-aap-target-incomplete');
});

test('non-Install-AAP payloads skip admission', () => {
  const result = assessInstallAapBootstrapAdmission({
    data: { pre_installs: { install_aap: false }, components: ['openshift'] },
    inventory: null,
    discoverError: 'should not matter'
  });
  assert.equal(result.ok, true);
});

test('classifyBootstrapResponse treats blocked admission as blocked (keep review)', () => {
  const verdict = classifyBootstrapResponse(409, installAapAdmissionBlockedBody({
    code: 'install-aap-mode-blocked',
    blockers: ['Fresh Install is blocked: existing AAP platform']
  }));
  assert.equal(verdict.kind, 'blocked');
  assert.equal(verdict.review, 'keep');
  assert.match(verdict.message, /Fresh Install is blocked/);
});

test('BOOTSTRAP_STATUS includes blocked distinct from failed', () => {
  assert.equal(BOOTSTRAP_STATUS.blocked, 'blocked');
  assert.notEqual(BOOTSTRAP_STATUS.blocked, BOOTSTRAP_STATUS.failed);
});

test('importStatusIsDanger: Blocked never gets green success styling', () => {
  assert.equal(importStatusIsDanger('Blocked before Install AAP execution'), true);
  assert.equal(importStatusIsDanger('Blocked — Bootstrap needs a Vault password'), true);
  assert.equal(importStatusIsDanger('Import failed: bad JSON'), true);
  assert.equal(importStatusIsDanger('Import complete'), false);
  assert.equal(importStatusIsDanger('Discovering existing AAP resources…'), false);
});
