import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AAP_INSTALL_MODES,
  buildAapInstallDiscoveryInventory,
  buildAapCleanReinstallPlan,
  recommendAapInstallMode,
  assessAapInstallModeGate,
  revalidateAapCleanReinstallPlan,
  scrubAapInstallModeForExport
} from '../src/aapInstallDiscovery.mjs';
import {
  expectedAapOcpInstallComponents,
  aapInstallModeMissing,
  resolveAapInstallFlags
} from '../src/aapInstallComponents.mjs';
import { assessAapInstallReadiness } from '../src/aapInstallReadiness.mjs';

function emptyNs(namespace = 'aap-chad') {
  return buildAapInstallDiscoveryInventory({
    apiHost: 'https://api.ocp-dev.dev.rhlab:6443',
    namespace,
    platformList: { items: [] },
    controllerList: { items: [] },
    hubList: { items: [] },
    edaList: { items: [] },
    pvcList: { items: [] },
    secretList: { items: [] },
    podList: { items: [] },
    routeList: { items: [] },
    csvList: { items: [] },
    errors: []
  });
}

function conflictedNs() {
  return buildAapInstallDiscoveryInventory({
    apiHost: 'https://api.ocp-dev.dev.rhlab:6443',
    namespace: 'aap-chad',
    platformList: {
      items: [{
        apiVersion: 'aap.ansible.com/v1alpha1',
        kind: 'AnsibleAutomationPlatform',
        metadata: { name: 'aap-chad', namespace: 'aap-chad', uid: 'uid-plat-1' },
        spec: {
          controller: { disabled: false },
          hub: { disabled: false, storage_type: 'file', file_storage_storage_class: 'nfs-csi' },
          eda: { disabled: true },
          lightspeed: { disabled: true }
        },
        status: {
          conditions: [
            { type: 'Failure', status: 'True', reason: 'Failed', message: 'unknown playbook failure' },
            { type: 'Running', status: 'True', reason: 'Running', message: 'Running reconciliation' }
          ]
        }
      }]
    },
    controllerList: { items: [] },
    hubList: { items: [] },
    edaList: { items: [] },
    pvcList: {
      items: [{
        metadata: {
          name: 'postgres-15-aap-chad-postgres-15-0',
          namespace: 'aap-chad',
          uid: 'uid-pvc-1',
          ownerReferences: [{
            kind: 'AnsibleAutomationPlatform', name: 'aap-chad', uid: 'uid-plat-1'
          }]
        },
        spec: { storageClassName: 'nfs-csi', volumeName: 'pvc-vol-1', accessModes: ['ReadWriteOnce'] },
        status: { phase: 'Bound' }
      }]
    },
    secretList: {
      items: [{
        metadata: {
          name: 'aap-chad-db-fields-encryption-secret',
          namespace: 'aap-chad',
          uid: 'uid-sec-1'
        },
        type: 'Opaque',
        data: { secret_key: 'YWJj' }
      }]
    },
    podList: {
      items: [
        {
          metadata: { name: 'aap-chad-gateway-abc', namespace: 'aap-chad', uid: 'uid-gw' },
          status: {
            phase: 'Pending',
            initContainerStatuses: [{
              name: 'run-migrations',
              ready: false,
              restartCount: 16,
              state: { waiting: { reason: 'CrashLoopBackOff', message: 'SECRET_KEY' } }
            }]
          }
        },
        {
          metadata: {
            name: 'eda-server-operator-controller-manager-xyz',
            namespace: 'aap-chad',
            uid: 'uid-eda-op'
          },
          status: { phase: 'Running', containerStatuses: [{ name: 'manager', ready: true }] }
        }
      ]
    },
    routeList: { items: [] },
    csvList: {
      items: [{
        metadata: { name: 'aap-operator.v2.7.0', namespace: 'aap-chad', uid: 'uid-csv' },
        spec: { displayName: 'Ansible Automation Platform' },
        status: { phase: 'Succeeded' }
      }]
    },
    errors: []
  });
}

test('empty namespace recommends Fresh Install', () => {
  const inv = emptyNs();
  assert.equal(inv.flags.namespaceHasConflicts, false);
  const rec = recommendAapInstallMode(inv);
  assert.equal(rec.mode, AAP_INSTALL_MODES.fresh);
  assert.equal(rec.blocked, false);
  const gate = assessAapInstallModeGate({
    cfg: { install_mode: 'fresh' },
    inventory: inv
  });
  assert.equal(gate.ok, true);
});

test('existing PVC + encryption + gateway crash recommends Clean Reinstall and blocks Fresh/Resume', () => {
  const inv = conflictedNs();
  assert.equal(inv.flags.hasPlatform, true);
  assert.equal(inv.flags.hasPostgresPvc, true);
  assert.equal(inv.flags.gatewayCrashLoop, true);
  assert.equal(inv.flags.encryptionRisk, 'incompatible_likely');
  assert.equal(inv.flags.edaOperatorPresentButInstanceDisabled, true);
  assert.equal(inv.edaApplicationPresent, false);
  assert.equal(inv.platforms[0].spec.edaDisabled, true);

  const rec = recommendAapInstallMode(inv);
  assert.equal(rec.mode, AAP_INSTALL_MODES.clean_reinstall);

  assert.equal(assessAapInstallModeGate({
    cfg: { install_mode: 'fresh' },
    inventory: inv
  }).ok, false);

  assert.equal(assessAapInstallModeGate({
    cfg: { install_mode: 'resume' },
    inventory: inv
  }).ok, false);

  const plan = buildAapCleanReinstallPlan(inv);
  assert.ok(plan.itemCount > 0);
  assert.ok(plan.items.some((i) => i.kind === 'PersistentVolumeClaim'));
  assert.ok(plan.items.some((i) => i.kind === 'Secret'));
  assert.ok(!plan.items.some((i) => i.kind === 'ClusterServiceVersion'));
  assert.match(plan.retainedPvWarning, /pvc-vol-1/);

  const unconfirmed = assessAapInstallModeGate({
    cfg: { install_mode: 'clean_reinstall', clean_reinstall_confirmed: false },
    inventory: inv
  });
  assert.equal(unconfirmed.ok, false);

  // Confirmation unlocks Execute cleanup only — never Run Install while still
  // in Clean Reinstall mode (existing PVC/secrets would still be present).
  const confirmed = assessAapInstallModeGate({
    cfg: {
      install_mode: 'clean_reinstall',
      clean_reinstall_confirmed: true,
      clean_reinstall_plan_digest: plan.planDigest,
      clean_reinstall_confirm_api_host: inv.apiHost,
      clean_reinstall_confirm_namespace: inv.namespace
    },
    inventory: inv
  });
  assert.equal(confirmed.ok, false, confirmed.blockers.join('; '));
  assert.ok(
    confirmed.blockers.some((b) => /Execute cleanup|switches Install mode to Fresh/i.test(b)),
    confirmed.blockers.join('; ')
  );

  // After cleanup verification the UI must switch to Fresh with empty discovery.
  const afterCleanup = assessAapInstallModeGate({
    cfg: { install_mode: 'fresh' },
    inventory: emptyNs()
  });
  assert.equal(afterCleanup.ok, true, afterCleanup.blockers.join('; '));
});

test('permission denied discovery blocks destructive modes', () => {
  const inv = buildAapInstallDiscoveryInventory({
    namespace: 'aap-chad',
    apiHost: 'https://api.ocp-dev.dev.rhlab:6443',
    errors: [{ path: '/secrets', error: 'OpenShift token was rejected. Check the token and RBAC.', status: 403 }],
    platformList: { items: [] },
    pvcList: { items: [] },
    secretList: { items: [] },
    podList: { items: [] }
  });
  assert.equal(inv.permissionDenied, true);
  const rec = recommendAapInstallMode(inv);
  assert.equal(rec.blocked, true);
  assert.equal(assessAapInstallModeGate({
    cfg: { install_mode: 'fresh' },
    inventory: inv
  }).ok, false);
});

test('UID change invalidates clean reinstall confirmation', () => {
  const inv = conflictedNs();
  const plan = buildAapCleanReinstallPlan(inv);
  const mutated = JSON.parse(JSON.stringify(inv));
  mutated.platforms[0].uid = 'uid-plat-CHANGED';
  const reval = revalidateAapCleanReinstallPlan(plan, mutated);
  assert.equal(reval.ok, false);
  assert.ok(reval.uidChanged.length || reval.freshPlan.planDigest !== plan.planDigest);
});

test('scrub export never keeps clean-reinstall authorization', () => {
  const scrubbed = scrubAapInstallModeForExport({
    install_mode: 'clean_reinstall',
    clean_reinstall_confirmed: true,
    clean_reinstall_plan_digest: 'aap-clean-abc',
    clean_reinstall_confirm_api_host: 'https://api.example:6443',
    clean_reinstall_confirm_namespace: 'aap-chad',
    clean_reinstall_confirm_phrase: 'DELETE aap-chad'
  });
  assert.equal(scrubbed.install_mode, 'clean_reinstall');
  assert.equal(scrubbed.clean_reinstall_confirmed, undefined);
  assert.equal(scrubbed.clean_reinstall_plan_digest, undefined);
});

test('Controller+Hub with EDA off requests no EDA install in expected components', () => {
  const cfg = {
    install_controller: true,
    install_hub: true,
    install_eda: false,
    hub_storage_type: 'file',
    storage: 'nfs-csi'
  };
  const flags = resolveAapInstallFlags(cfg);
  assert.equal(flags.install_eda, false);
  const expected = expectedAapOcpInstallComponents(cfg);
  assert.equal(expected.aap_ocp_install_eda.install, false);
  assert.equal(expected.platformDisabledWhenInstallFalse, true);
});

test('readiness fails on Gateway CrashLoop even if platform CR exists', () => {
  const inv = conflictedNs();
  const assessment = assessAapInstallReadiness(inv, {
    install_controller: true,
    install_hub: true,
    install_eda: false
  });
  assert.equal(assessment.ready, false);
  assert.equal(assessment.status, 'failed');
  assert.ok(assessment.blockers.some((b) => /Gateway|CrashLoop/i.test(b)));
  assert.ok(assessment.blockers.some((b) => /AutomationController/i.test(b)));
  assert.ok(assessment.notes.some((n) => /operator manager|EDA application/i.test(n)));
});

test('Gateway running without Controller/Hub is partial readiness failure', () => {
  const inv = buildAapInstallDiscoveryInventory({
    apiHost: 'https://api.ocp-dev.dev.rhlab:6443',
    namespace: 'aap-chad',
    platformList: {
      items: [{
        apiVersion: 'aap.ansible.com/v1alpha1',
        kind: 'AnsibleAutomationPlatform',
        metadata: { name: 'aap-chad', namespace: 'aap-chad', uid: 'uid-1' },
        spec: {
          controller: { disabled: false },
          hub: { disabled: false },
          eda: { disabled: true }
          // no spec.database — flags.specDatabaseMissing
        },
        status: {
          conditions: [
            { type: 'Failure', status: 'True', reason: 'Failed', message: 'unknown playbook failure' },
            { type: 'Successful', status: 'False' }
          ]
        }
      }]
    },
    controllerList: { items: [] },
    hubList: { items: [] },
    edaList: { items: [] },
    pvcList: { items: [] },
    secretList: { items: [] },
    podList: {
      items: [{
        metadata: { name: 'aap-chad-gateway-abc', namespace: 'aap-chad', uid: 'g1' },
        status: {
          phase: 'Running',
          containerStatuses: [{ name: 'api', ready: true, state: { running: {} } }]
        }
      }]
    },
    errors: []
  });
  assert.equal(inv.flags.gatewayReadyChildrenMissing, true);
  assert.equal(inv.flags.specDatabaseMissing, true);
  assert.equal(inv.flags.platformFailed, true);
  const assessment = assessAapInstallReadiness(inv, {
    install_controller: true,
    install_hub: true,
    install_eda: false
  });
  assert.equal(assessment.ready, false);
  assert.equal(assessment.phase, 'gateway_ready_children_missing');
  assert.ok(assessment.blockers.some((b) => /AutomationController/i.test(b)));
  assert.ok(assessment.blockers.some((b) => /AutomationHub/i.test(b)));
  assert.ok(assessment.operatorFailure?.failed);
});

test('missing discovery inventory blocks mode gate', () => {
  const missing = aapInstallModeMissing({ install_mode: 'fresh' }, { inventory: null });
  assert.ok(missing.length > 0);
  assert.match(missing[0], /Discover/i);
});

test('cleanup plan does not delete by broad name prefix alone', () => {
  const inv = buildAapInstallDiscoveryInventory({
    apiHost: 'https://api.ocp-dev.dev.rhlab:6443',
    namespace: 'aap-chad',
    platformList: { items: [] },
    pvcList: {
      items: [{
        metadata: { name: 'unrelated-app-data', namespace: 'aap-chad', uid: 'u1' },
        spec: { storageClassName: 'nfs-csi' },
        status: { phase: 'Bound' }
      }]
    },
    secretList: {
      items: [{
        metadata: { name: 'unrelated-token', namespace: 'aap-chad', uid: 'u2' },
        data: { token: 'eA==' }
      }]
    },
    podList: { items: [] },
    errors: []
  });
  const plan = buildAapCleanReinstallPlan(inv);
  assert.equal(plan.itemCount, 0);
});
