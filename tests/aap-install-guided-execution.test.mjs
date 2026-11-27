/**
 * Install AAP guided execution stages (post-cleanup ready path).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AAP_INSTALL_GUIDED_STAGES,
  buildAapInstallGuidedChecklist,
  buildAapInstallReadyReview,
  resolveAapInstallGuidedStage,
  resolveAapInstallNextActionLabel,
  shouldShowConsoleCleanupActions
} from '../src/aapInstallGuidedExecution.mjs';

test('cleanup verified resolves to Ready stage', () => {
  assert.equal(
    resolveAapInstallGuidedStage({
      cleanupResult: { cleanupVerified: true }
    }),
    AAP_INSTALL_GUIDED_STAGES.ready
  );
});

test('empty namespace Fresh Install discovery resolves to Ready stage', () => {
  assert.equal(
    resolveAapInstallGuidedStage({
      inventory: { flags: { namespaceHasConflicts: false } },
      installMode: 'fresh'
    }),
    AAP_INSTALL_GUIDED_STAGES.ready
  );
});

test('cleanup busy resolves to Clean up stage', () => {
  assert.equal(
    resolveAapInstallGuidedStage({ cleanupBusy: true }),
    AAP_INSTALL_GUIDED_STAGES.cleanup
  );
});

test('incomplete cleanup resolves to Verify stage', () => {
  assert.equal(
    resolveAapInstallGuidedStage({
      cleanupResult: { cleanupVerified: false }
    }),
    AAP_INSTALL_GUIDED_STAGES.verify
  );
});

test('running bootstrap resolves to Monitor stage', () => {
  assert.equal(
    resolveAapInstallGuidedStage({
      bootstrapStatus: 'running',
      cleanupResult: { cleanupVerified: true },
      continueAcknowledged: true
    }),
    AAP_INSTALL_GUIDED_STAGES.monitor
  );
});

test('failed/complete bootstrap resolves to Readiness stage', () => {
  assert.equal(
    resolveAapInstallGuidedStage({ bootstrapStatus: 'failed' }),
    AAP_INSTALL_GUIDED_STAGES.readiness
  );
  assert.equal(
    resolveAapInstallGuidedStage({ bootstrapStatus: 'complete' }),
    AAP_INSTALL_GUIDED_STAGES.readiness
  );
});

test('checklist marks prior stages done when Ready is active', () => {
  const rows = buildAapInstallGuidedChecklist(AAP_INSTALL_GUIDED_STAGES.ready);
  const readyIdx = rows.findIndex((r) => r.id === AAP_INSTALL_GUIDED_STAGES.ready);
  assert.ok(readyIdx > 0);
  assert.equal(rows[readyIdx].state, 'active');
  assert.equal(rows[readyIdx].label, 'Ready to install AAP');
  assert.ok(rows.slice(0, readyIdx).every((r) => r.state === 'done'));
});

test('ready review explains operator reuse and does not auto-install', () => {
  const review = buildAapInstallReadyReview({
    apiHost: 'https://api.ocp-dev.dev.rhlab:6443',
    namespace: 'aap-chad',
    installMode: 'fresh',
    flags: { install_controller: true, install_hub: true, install_eda: false },
    postgresStorage: 'synology-iscsi-storage',
    hubStorage: 'nfs-csi',
    operatorPodsPresent: true,
    cleanupVerified: true
  });
  assert.equal(review.ready, true);
  assert.match(review.subtitle, /Operator is already installed and will be reused/i);
  assert.equal(review.continueLabel, 'Continue to Install AAP');
  assert.equal(review.runLabel, 'Run AAP Install');
  assert.equal(review.components.eda, false);
  assert.equal(review.postgresStorage, 'synology-iscsi-storage');
  assert.equal(review.hubStorage, 'nfs-csi');
});

test('ready review blocks when namespace missing', () => {
  const review = buildAapInstallReadyReview({
    apiHost: 'https://api.ocp-dev.dev.rhlab:6443',
    namespace: '',
    flags: { install_controller: true, install_hub: true, install_eda: false }
  });
  assert.equal(review.ready, false);
  assert.ok(review.blockers.some((b) => /namespace/i.test(b)));
});

test('ready review blocks route hostname outside apps domain', () => {
  const review = buildAapInstallReadyReview({
    apiHost: 'https://api.ocp-dev.dev.rhlab:6443',
    namespace: 'aap-chad',
    flags: { install_controller: true, install_hub: true, install_eda: false },
    routeValidation: {
      ok: false,
      blockers: ['AAP route hostname "wrong.apps.other" does not belong to apps domain "apps.ocp-dev.dev.rhlab".']
    }
  });
  assert.equal(review.ready, false);
  assert.ok(review.blockers.some((b) => /apps domain/i.test(b)));
});

test('console cleanup actions show for clean_reinstall', () => {
  assert.equal(shouldShowConsoleCleanupActions({
    installMode: 'clean_reinstall',
    inventory: { flags: { namespaceHasConflicts: true } }
  }), true);
  assert.equal(shouldShowConsoleCleanupActions({
    installMode: 'fresh',
    inventory: { flags: { namespaceHasConflicts: false } }
  }), false);
});

test('next action copy after cleanup points to Continue then Run', () => {
  assert.match(
    resolveAapInstallNextActionLabel({ stage: AAP_INSTALL_GUIDED_STAGES.ready }),
    /Continue to Install AAP/
  );
  assert.match(
    resolveAapInstallNextActionLabel({
      stage: AAP_INSTALL_GUIDED_STAGES.ready,
      continueAcknowledged: true
    }),
    /Run AAP Install/
  );
});
