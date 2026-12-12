/**
 * Console banner Replace/Update must override Common -e state=present.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyBannerStateStepOptions,
  isConsoleBannerPlaybook,
  normalizeBannerState
} from '../src/consoleBannerState.mjs';
import { expandStepOptionsForRunner } from '../src/playbookRunnerMapping.mjs';

test('normalizeBannerState maps aliases', () => {
  assert.equal(normalizeBannerState('update'), 'update');
  assert.equal(normalizeBannerState('Replace/Update'), 'add'); // unknown → add
  assert.equal(normalizeBannerState('new'), 'update');
  assert.equal(normalizeBannerState('present'), 'add');
  assert.equal(normalizeBannerState('absent'), 'delete');
});

test('banner playbook detection', () => {
  assert.equal(
    isConsoleBannerPlaybook('playbooks/openshift/ado-configure-console-banner-bootstrap.yml'),
    true
  );
  assert.equal(isConsoleBannerPlaybook('playbooks/openshift/ado-install-nfs-csi.yml'), false);
});

test('Replace/Update appends -e state=update after common present', () => {
  const stepId = 'openshift-console-banner';
  const planSteps = [{
    id: stepId,
    playbook: 'playbooks/openshift/ado-configure-console-banner-bootstrap.yml'
  }];
  const withBanner = applyBannerStateStepOptions({}, {
    bannerState: 'update',
    planSteps,
    selectedStepIds: [stepId]
  });
  const expanded = expandStepOptionsForRunner(withBanner);
  const extra = String(expanded[stepId]?.extra_args || '');
  assert.match(extra, /-e state=update\b/);
  // Simulate local_components argv order: global present first, step extra last → update wins.
  const argv = ['ansible-playbook', 'playbook.yml', '-e', 'state=present', ...extra.split(/\s+/)];
  const stateFlags = argv.filter((a, i) => a === '-e' && String(argv[i + 1] || '').startsWith('state='))
    .map((_, i) => {
      const idx = argv.findIndex((a, j) => j >= 0 && a === '-e' && String(argv[j + 1] || '').startsWith('state='));
      return null;
    });
  const lastState = [...argv].reverse().find((a) => /^state=/.test(a))
    || (() => {
      for (let i = argv.length - 1; i >= 0; i -= 1) {
        if (argv[i] === '-e' && String(argv[i + 1] || '').startsWith('state=')) {
          return argv[i + 1];
        }
      }
      return '';
    })();
  assert.equal(lastState, 'state=update');
  assert.ok(!stateFlags.includes('broken'));
});

test('non-banner playbooks are untouched', () => {
  const stepId = 'nfs';
  const out = applyBannerStateStepOptions(
    { [stepId]: { extra_args: '--check' } },
    {
      bannerState: 'update',
      planSteps: [{ id: stepId, playbook: 'playbooks/openshift/ado-install-nfs-csi.yml' }],
      selectedStepIds: [stepId]
    }
  );
  assert.equal(out[stepId].extra_args, '--check');
});
