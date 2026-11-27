/**
 * Clean Reinstall confirmation UX — phrase + acknowledgement enablement.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  requiredCleanReinstallPhrase,
  assessCleanReinstallCleanupEnablement,
  clearedCleanReinstallConfirmation
} from '../src/aapInstallDiscovery.mjs';

test('required phrase includes the namespace (not DELETE alone)', () => {
  assert.equal(requiredCleanReinstallPhrase('aap-chad'), 'DELETE aap-chad');
  assert.equal(requiredCleanReinstallPhrase(''), 'DELETE <namespace>');
  assert.notEqual(requiredCleanReinstallPhrase('aap-chad'), 'DELETE');
});

test('incomplete DELETE alone does not enable cleanup', () => {
  const status = assessCleanReinstallCleanupEnablement({
    namespace: 'aap-chad',
    phrase: 'DELETE',
    acknowledged: true,
    planDigest: 'aap-clean-abc',
    planItemCount: 10
  });
  assert.equal(status.phraseOk, false);
  assert.equal(status.ackOk, true);
  assert.equal(status.canExecute, false);
  assert.ok(status.missing.some((m) => /DELETE aap-chad exactly/i.test(m)));
  assert.match(status.phraseHint, /complete phrase/i);
  assert.equal(status.requiredPhrase, 'DELETE aap-chad');
});

test('acknowledgement alone does not enable cleanup', () => {
  const status = assessCleanReinstallCleanupEnablement({
    namespace: 'aap-chad',
    phrase: '',
    acknowledged: true,
    planDigest: 'aap-clean-abc',
    planItemCount: 10
  });
  assert.equal(status.canExecute, false);
  assert.ok(status.missing.some((m) => /DELETE aap-chad exactly/i.test(m)));
});

test('exact phrase alone does not enable cleanup without acknowledgement', () => {
  const status = assessCleanReinstallCleanupEnablement({
    namespace: 'aap-chad',
    phrase: 'DELETE aap-chad',
    acknowledged: false,
    planDigest: 'aap-clean-abc',
    planItemCount: 10
  });
  assert.equal(status.phraseOk, true);
  assert.equal(status.ackOk, false);
  assert.equal(status.canExecute, false);
  assert.ok(status.missing.some((m) => /acknowledgement/i.test(m)));
});

test('exact phrase + acknowledgement + plan enables Execute cleanup', () => {
  const status = assessCleanReinstallCleanupEnablement({
    namespace: 'aap-chad',
    phrase: 'DELETE aap-chad',
    acknowledged: true,
    planDigest: 'aap-clean-abc',
    planItemCount: 10
  });
  assert.equal(status.canExecute, true);
  assert.deepEqual(status.missing, []);
});

test('acknowledgement may be true while phrase incomplete (checkbox not gated)', () => {
  // UI must allow toggling acknowledgement even when phrase is wrong —
  // previously the checkbox silently no-op'd which looked broken.
  const status = assessCleanReinstallCleanupEnablement({
    namespace: 'aap-chad',
    phrase: 'DELETE',
    acknowledged: true,
    planDigest: 'aap-clean-abc',
    planItemCount: 10
  });
  assert.equal(status.ackOk, true);
  assert.equal(status.canExecute, false);
});

test('busy or missing plan keeps Execute cleanup disabled', () => {
  assert.equal(assessCleanReinstallCleanupEnablement({
    namespace: 'aap-chad',
    phrase: 'DELETE aap-chad',
    acknowledged: true,
    cleanupBusy: true,
    planDigest: 'aap-clean-abc',
    planItemCount: 10
  }).canExecute, false);

  assert.equal(assessCleanReinstallCleanupEnablement({
    namespace: 'aap-chad',
    phrase: 'DELETE aap-chad',
    acknowledged: true,
    planDigest: '',
    planItemCount: 0
  }).canExecute, false);
});

test('clearedCleanReinstallConfirmation strips delete authorization', () => {
  const cleared = clearedCleanReinstallConfirmation({
    namespace: 'aap-chad',
    install_mode: 'clean_reinstall',
    clean_reinstall_confirmed: true,
    clean_reinstall_plan_digest: 'aap-clean-abc',
    clean_reinstall_confirm_api_host: 'https://api.ocp-dev.dev.rhlab:6443',
    clean_reinstall_confirm_namespace: 'aap-chad',
    clean_reinstall_confirm_phrase: 'DELETE aap-chad'
  });
  assert.equal(cleared.install_mode, 'clean_reinstall');
  assert.equal(cleared.clean_reinstall_confirmed, false);
  assert.equal(cleared.clean_reinstall_plan_digest, '');
  assert.equal(cleared.clean_reinstall_confirm_phrase, '');
  assert.equal(cleared.namespace, 'aap-chad');
});
