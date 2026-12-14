/**
 * Wizard state architecture — failing tests that reproduce:
 * - Step 4 locked when platforms are selected without components
 * - OpenShift / RHEL / Patching targets stripped after reconcile
 * - AAP mode toggle must not clear platforms / components / credentials
 *
 * Run before claiming AAP-mode / Step 4 fixes.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { reconcileLiveComponentSelection, liveSelectedApps } from '../src/effectiveSelection.mjs';
import {
  TARGET_PLATFORMS,
  selectedTargetPlatforms,
  hasTargetPlatform,
  isStep4Accessible,
  applyAapExecutionMode,
  configurationFingerprint,
  wizardStep1Gaps,
  wizardStep4ComponentGaps,
  setTargetPlatformSelected
} from '../src/wizardArchitecture.mjs';
import { holdLiveSecrets, exportPreflightPayload,
  cloneLivePayloadForVaultEncrypt
} from '../src/preflightSecrets.mjs';
import { buildReviewModel } from '../src/reviewModel.mjs';
import { buildBootstrapExecutionPlan } from '../src/bootstrapExecutionPlan.mjs';

const PLATFORMS = TARGET_PLATFORMS;

function baseForm(overrides = {}) {
  return {
    environment: 'dev',
    domain: 'dev.example.com',
    deployment_mode: 'disconnected',
    components: [],
    component_apps: {
      openshift: [],
      rhel: [],
      patching: [],
      satellite: [],
      aws: [],
      provision: []
    },
    component_options: {},
    component_config: {},
    selected_component_apps: [],
    aap: {
      enabled: true,
      hostname: 'https://aap.example',
      organization: 'DEV',
      vault_password: 'vault-keep',
      oauth_token: 'oauth-keep',
      git_url: 'https://gitlab.example/group/repo.git',
      git_branch: 'main'
    },
    git: { token: 'glpat-KEEP_EXACT', auto_push: false, skip_tls_verify: true },
    openshift: { api_host: 'https://api.example:6443', token: 'sha256~KEEP_OCP', apps_domain: 'apps.example' },
    ...overrides
  };
}

// ——— Reproduce screenshots: platform without apps must unlock Step 4 ———

test('selecting OpenShift alone keeps platform and unlocks Step 4 (both AAP modes)', () => {
  for (const usingAap of [true, false]) {
    let data = applyAapExecutionMode(baseForm(), usingAap);
    data = setTargetPlatformSelected(data, 'openshift', true);
    data = reconcileLiveComponentSelection(data);

    assert.ok(
      selectedTargetPlatforms(data).includes('openshift'),
      `OpenShift must remain selected after reconcile (usingAap=${usingAap})`
    );
    assert.equal(
      isStep4Accessible(data, { installOnly: false }),
      true,
      `Step 4 must be accessible with OpenShift only (usingAap=${usingAap})`
    );
    assert.deepEqual(
      wizardStep1Gaps(data),
      [],
      `Step 1 must not demand components when a platform is selected (usingAap=${usingAap})`
    );
  }
});

test('selecting Standalone/RHEL or Patching alone unlocks Step 4 in No AAP mode', () => {
  for (const platform of ['rhel', 'patching']) {
    let data = applyAapExecutionMode(baseForm(), false);
    data = setTargetPlatformSelected(data, platform, true);
    data = reconcileLiveComponentSelection(data);
    assert.ok(selectedTargetPlatforms(data).includes(platform), platform);
    assert.equal(isStep4Accessible(data), true, `${platform} unlocks Step 4`);
  }
});

test('Satellite / AWS / Provisioning unlock Step 4 in both AAP modes (seeded apps OK)', () => {
  for (const usingAap of [true, false]) {
    for (const platform of ['satellite', 'aws', 'provision']) {
      let data = applyAapExecutionMode(baseForm(), usingAap);
      data = setTargetPlatformSelected(data, platform, true);
      data = reconcileLiveComponentSelection(data);
      assert.equal(isStep4Accessible(data), true, `${platform} usingAap=${usingAap}`);
      assert.ok(selectedTargetPlatforms(data).includes(platform));
    }
  }
});

test('multiple platforms with zero components: Step 4 accessible; component gap is Step 4 only', () => {
  let data = applyAapExecutionMode(baseForm(), false);
  for (const p of ['openshift', 'rhel', 'satellite']) {
    data = setTargetPlatformSelected(data, p, true);
  }
  // Clear seeded satellite app to force "platform only"
  data.component_apps.satellite = [];
  data = reconcileLiveComponentSelection(data);

  assert.deepEqual(selectedTargetPlatforms(data).sort(), ['openshift', 'rhel', 'satellite']);
  assert.equal(isStep4Accessible(data), true);
  assert.deepEqual(wizardStep1Gaps(data), []);
  assert.ok(wizardStep4ComponentGaps(data).length >= 1);
});

test('no platforms: Step 4 locked; Step 1 reports missing target platform (not "profile or component")', () => {
  const data = reconcileLiveComponentSelection(applyAapExecutionMode(baseForm(), false));
  assert.equal(hasTargetPlatform(data), false);
  assert.equal(isStep4Accessible(data), false);
  const gaps = wizardStep1Gaps(data);
  assert.ok(gaps.some((g) => /target platform/i.test(g)));
  assert.ok(!gaps.some((g) => /profile or component/i.test(g)));
});

// ——— AAP mode must not mutate configuration domains ———

test('switching AAP mode repeatedly preserves platforms, components, git, and credentials', () => {
  let data = baseForm();
  data = setTargetPlatformSelected(data, 'openshift', true);
  data = setTargetPlatformSelected(data, 'satellite', true);
  data.component_apps.openshift = ['grafana', 'rhbk'];
  data.component_config = { grafana: { admin_password: 'g-secret' } };
  data = reconcileLiveComponentSelection(data);

  const before = configurationFingerprint(data);
  assert.equal(before.git_token_set, true);
  assert.equal(before.vault_set, true);

  data = applyAapExecutionMode(data, false);
  data = reconcileLiveComponentSelection(data);
  let mid = configurationFingerprint(data);
  assert.deepEqual(mid.components, before.components);
  assert.deepEqual(mid.component_apps, before.component_apps);
  assert.equal(mid.git_token_set, true);
  assert.equal(mid.vault_set, true);
  assert.equal(mid.oauth_set, true);
  assert.equal(mid.ocp_token_set, true);
  assert.equal(data.aap.enabled, false);
  assert.equal(isStep4Accessible(data), true);

  data = applyAapExecutionMode(data, true);
  data = reconcileLiveComponentSelection(data);
  mid = configurationFingerprint(data);
  assert.deepEqual(mid.components, before.components);
  assert.deepEqual(mid.component_apps, before.component_apps);
  assert.equal(data.aap.enabled, true);
  assert.equal(data.git.token, 'glpat-KEEP_EXACT');
  assert.equal(data.aap.vault_password, 'vault-keep');
});

test('AAP mode does not change Step 4 accessibility for the same platforms', () => {
  let data = setTargetPlatformSelected(baseForm(), 'openshift', true);
  data = reconcileLiveComponentSelection(data);
  const withAap = isStep4Accessible(applyAapExecutionMode(data, true));
  const noAap = isStep4Accessible(applyAapExecutionMode(data, false));
  assert.equal(withAap, noAap);
  assert.equal(withAap, true);
});

// ——— Matrix: every platform × AAP mode ———

test('matrix: each target platform unlocks Step 4 in Using AAP and Not using AAP', () => {
  const results = [];
  for (const usingAap of [true, false]) {
    for (const platform of PLATFORMS) {
      let data = applyAapExecutionMode(baseForm({ components: [], component_apps: {
        openshift: [], rhel: [], patching: [], satellite: [], aws: [], provision: []
      } }), usingAap);
      data = setTargetPlatformSelected(data, platform, true);
      data = reconcileLiveComponentSelection(data);
      const ok = isStep4Accessible(data) && selectedTargetPlatforms(data).includes(platform);
      results.push({ usingAap, platform, ok, platforms: selectedTargetPlatforms(data) });
      assert.equal(ok, true, JSON.stringify({ usingAap, platform, platforms: selectedTargetPlatforms(data) }));
    }
  }
  assert.equal(results.length, PLATFORMS.length * 2);
});

test('matrix: multi-platform + one/many components — Step 5/plan follow live selection', () => {
  for (const usingAap of [true, false]) {
    let data = applyAapExecutionMode(baseForm(), usingAap);
    data = setTargetPlatformSelected(data, 'openshift', true);
    data = setTargetPlatformSelected(data, 'rhel', true);
    data.component_apps.openshift = ['grafana'];
    data.component_apps.rhel = ['idm'];
    data = reconcileLiveComponentSelection(data);

    assert.equal(isStep4Accessible(data), true);
    assert.deepEqual(liveSelectedApps(data).sort(), ['grafana', 'idm']);

    const review = buildReviewModel({ data, bootstrapStatus: 'idle' });
    const ids = review.items.map((i) => i.id);
    assert.ok(ids.includes('grafana') || review.overview.selectedCount >= 1);

    const plan = buildBootstrapExecutionPlan(data);
    assert.ok(plan);
  }
});

test('deselecting a platform removes it; other platforms and secrets remain', () => {
  let data = setTargetPlatformSelected(baseForm(), 'openshift', true);
  data = setTargetPlatformSelected(data, 'aws', true);
  data = reconcileLiveComponentSelection(data);
  data = setTargetPlatformSelected(data, 'openshift', false);
  data = reconcileLiveComponentSelection(data);
  assert.ok(!selectedTargetPlatforms(data).includes('openshift'));
  assert.ok(selectedTargetPlatforms(data).includes('aws'));
  assert.equal(data.git.token, 'glpat-KEEP_EXACT');
});

test('install-only locks Step 4 even when platforms are present', () => {
  let data = setTargetPlatformSelected(baseForm(), 'openshift', true);
  data = reconcileLiveComponentSelection(data);
  assert.equal(isStep4Accessible(data, { installOnly: true }), false);
  assert.equal(isStep4Accessible(data, { installOnly: false }), true);
});

// ——— Export / import must not be gated by AAP mode ———

test('full-secret export/import preserves platforms and credentials across AAP modes', () => {
  let data = applyAapExecutionMode(baseForm(), false);
  data = setTargetPlatformSelected(data, 'openshift', true);
  data.component_apps.openshift = ['grafana'];
  data = reconcileLiveComponentSelection(data);

  const exported = cloneLivePayloadForVaultEncrypt(data);
  const imported = holdLiveSecrets(exported, {});
  const again = applyAapExecutionMode(imported, true);
  assert.equal(again.git.token, 'glpat-KEEP_EXACT');
  assert.ok(selectedTargetPlatforms(again).includes('openshift'));
  assert.equal(isStep4Accessible(again), true);
});

test('redacted import over live form preserves credentials and platforms', () => {
  let live = setTargetPlatformSelected(baseForm(), 'openshift', true);
  live.component_apps.openshift = ['gitlab'];
  live = reconcileLiveComponentSelection(live);
  const scrubbed = exportPreflightPayload(live, { includeSecrets: false });
  scrubbed.aap.enabled = false;
  const held = holdLiveSecrets(scrubbed, live);
  assert.equal(held.git.token, 'glpat-KEEP_EXACT');
  assert.equal(held.aap.vault_password, 'vault-keep');
  assert.ok(selectedTargetPlatforms(held).includes('openshift'));
});

// ——— reconcile must not strip empty-but-selected platforms (root cause) ———

test('reconcileLiveComponentSelection keeps OpenShift with empty component_apps', () => {
  const data = reconcileLiveComponentSelection({
    components: ['openshift'],
    component_apps: {
      openshift: [],
      rhel: [],
      patching: [],
      satellite: [],
      aws: [],
      provision: []
    },
    component_options: {},
    aap: { enabled: false }
  });
  assert.deepEqual(data.components, ['openshift']);
  assert.equal(isStep4Accessible(data), true);
});

test('install-openshift does not require a target platform in Step 1 gaps', () => {
  const data = reconcileLiveComponentSelection(applyAapExecutionMode(baseForm(), false));
  assert.ok(wizardStep1Gaps(data).some((g) => /target platform/i.test(g)));
  assert.deepEqual(
    wizardStep1Gaps(data, { preferredOperation: 'install-openshift' }),
    wizardStep1Gaps(data).filter((g) => !/target platform/i.test(g))
  );
  assert.ok(!wizardStep1Gaps(data, { preferredOperation: 'install-openshift' }).some((g) => /target platform/i.test(g)));
  assert.ok(!wizardStep1Gaps(data, { preferredOperation: 'install-aap' }).some((g) => /target platform/i.test(g)));
  assert.ok(!wizardStep1Gaps(data, { preferredOperation: 'configure-aap' }).some((g) => /target platform/i.test(g)));
});

test('attach_aap_license does not require a target platform in Step 1 gaps', () => {
  const data = reconcileLiveComponentSelection(applyAapExecutionMode(baseForm(), false));
  data.pre_installs = { ...(data.pre_installs || {}), attach_aap_license: true };
  assert.ok(!wizardStep1Gaps(data).some((g) => /target platform/i.test(g)));
});
