/**
 * Banner state override acceptance: exclusive to console-banner playbook.
 * Does not modify the collection; documents collection update semantics.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyBannerStateStepOptions,
  normalizeBannerState,
  bannerActionHelp
} from '../src/consoleBannerState.mjs';
import { expandStepOptionsForRunner } from '../src/playbookRunnerMapping.mjs';

const BANNER = {
  id: 'banner',
  playbook: 'playbooks/openshift/ado-configure-console-banner-bootstrap.yml'
};
const HTPASS = {
  id: 'htpass',
  playbook: 'playbooks/openshift/ado-create-htpass-admin-user-bootstrap.yml'
};
const NFS = {
  id: 'nfs',
  playbook: 'playbooks/openshift/ado-install-nfs-csi-bootstrap.yml'
};

function lastStateFlag(extraArgs) {
  const tokens = String(extraArgs || '').trim().split(/\s+/);
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    if (tokens[i] === '-e' && String(tokens[i + 1] || '').startsWith('state=')) {
      return tokens[i + 1];
    }
    if (/^state=/.test(tokens[i])) return tokens[i];
  }
  return null;
}

test('Add / Replace/Update / Delete map to collection actions', () => {
  assert.equal(normalizeBannerState('add'), 'add');
  assert.equal(normalizeBannerState('update'), 'update');
  assert.equal(normalizeBannerState('delete'), 'delete');
  assert.match(bannerActionHelp('update'), /ADO-managed/i);
  assert.match(bannerActionHelp('delete'), /ADO-managed/i);
  assert.match(bannerActionHelp('add'), /another ADO banner|creates another/i);
});

test('per-playbook override touches only the banner step among a multi-playbook selection', () => {
  const selected = [BANNER.id, HTPASS.id, NFS.id];
  const planSteps = [BANNER, HTPASS, NFS];
  for (const action of ['add', 'update', 'delete']) {
    const applied = applyBannerStateStepOptions(
      {
        [HTPASS.id]: { extra_args: '--check' },
        [NFS.id]: { extra_args: '--diff' }
      },
      { bannerState: action, planSteps, selectedStepIds: selected }
    );
    const expanded = expandStepOptionsForRunner(applied);
    assert.equal(lastStateFlag(expanded[BANNER.id]?.extra_args), `state=${action}`);
    assert.equal(expanded[HTPASS.id]?.extra_args, '--check');
    assert.equal(expanded[NFS.id]?.extra_args, '--diff');
    assert.equal(lastStateFlag(expanded[HTPASS.id]?.extra_args), null);
    assert.equal(lastStateFlag(expanded[NFS.id]?.extra_args), null);
  }
});

test('Common -e state=present still applies globally; banner step wins last', () => {
  const applied = applyBannerStateStepOptions({}, {
    bannerState: 'update',
    planSteps: [BANNER, HTPASS],
    selectedStepIds: [BANNER.id, HTPASS.id]
  });
  const bannerExtra = expandStepOptionsForRunner(applied)[BANNER.id].extra_args;
  // Simulate local_components argv order for each step.
  const bannerArgv = ['ansible-playbook', BANNER.playbook, '-e', 'state=present', ...bannerExtra.split(/\s+/)];
  const htpassArgv = ['ansible-playbook', HTPASS.playbook, '-e', 'state=present'];
  const lastBanner = (() => {
    for (let i = bannerArgv.length - 1; i >= 0; i -= 1) {
      if (bannerArgv[i] === '-e' && String(bannerArgv[i + 1] || '').startsWith('state=')) {
        return bannerArgv[i + 1];
      }
    }
    return null;
  })();
  assert.equal(lastBanner, 'state=update');
  assert.equal(htpassArgv.includes('state=present') || htpassArgv[htpassArgv.indexOf('-e') + 1] === 'state=present', true);
  assert.ok(!String(expandStepOptionsForRunner(applied)[HTPASS.id]?.extra_args || '').includes('state='));
});

test('repeated identical update remains the same override (idempotent mapping)', () => {
  const once = applyBannerStateStepOptions({}, {
    bannerState: 'update',
    planSteps: [BANNER],
    selectedStepIds: [BANNER.id]
  });
  const twice = applyBannerStateStepOptions(once, {
    bannerState: 'update',
    planSteps: [BANNER],
    selectedStepIds: [BANNER.id]
  });
  assert.equal(lastStateFlag(twice[BANNER.id].extra_args), 'state=update');
  assert.equal(
    String(twice[BANNER.id].extra_args).match(/-e state=update/g)?.length,
    1
  );
});

test('collection update semantics (documented): replace all ADO-managed, not unrelated', () => {
  // Role ocp_console_banner: update→new deletes ADO-managed (label/prefix) then creates one.
  // Unrelated ConsoleNotifications are never selected. Ambiguous multi-ADO targets are
  // intentionally replaced as a set — Preflight does not invent a single-target picker here.
  const help = bannerActionHelp('update');
  assert.match(help, /ADO-managed/);
  assert.match(help, /Unrelated banners are left alone|replacement/i);
});
