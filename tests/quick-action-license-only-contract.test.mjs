/**
 * P0 — Configure AAP license-only execution contract.
 *
 * Uses the real resolveRunPlan, emptyBootstrapPayloadRejection, planned automation,
 * and live Bootstrap flags. Does not mock planner/admission success.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  attachAapLicenseRequested,
  installAapFullRequested,
  installAapOperatorRequested,
  licenseAttachOnlyRequested
} from '../src/aapOperationFlags.mjs';
import { emptyBootstrapPayloadRejection } from '../src/bootstrapRunState.mjs';
import {
  buildBootstrapExecutionPlan,
  installAapRequested as planInstallRequested,
  resolveLiveBootstrapFlags
} from '../src/bootstrapExecutionPlan.mjs';
import {
  buildPlannedAutomationSummary,
  buildReviewedPlannedAutomation
} from '../src/plannedAutomation.mjs';
import { applyQuickOperationIntent } from '../src/quickOperationRecap.mjs';
import { listRequiredSecretGaps } from '../src/preflightSecrets.mjs';
import { resolveRunPlan } from '../src/runPlan.mjs';
import { resolveScopeOnSave } from '../src/runScopeSession.mjs';
import { wizardStep1Gaps } from '../src/wizardArchitecture.mjs';
import { buildReviewPlanView } from '../src/reviewPlanView.mjs';

function cleanLicenseForm(overrides = {}) {
  return {
    environment: 'dev',
    domain: 'example.lab',
    platform: [],
    components: [],
    component_apps: {},
    component_options: {},
    pre_installs: {
      install_aap: false,
      attach_aap_license: true,
      aap: {
        license_only: true,
        license_mode: 'rhn',
        rhn_username: 'svc',
        rhn_password: 'secret'
      }
    },
    component_config: {
      aap: {
        // Sticky overlay flag that historically made UI claim "Install AAP".
        install_during_bootstrap: true,
        license_only: true,
        license_mode: 'rhn'
      }
    },
    aap: {
      enabled: true,
      hostname: 'https://aap.example.lab',
      organization: 'DEV',
      project: 'DEV-project',
      inventory: 'DEV-inv',
      admin_password: 'admin-secret',
      vault_password: 'vault-secret',
      git_url: 'https://git.example.lab/bootstrap.git',
      standalone_run: false,
      hub_update_collection_only: false
    },
    openshift: {
      api_host: '',
      token: ''
    },
    git: { auto_push: false, token: '' },
    ...overrides
  };
}

describe('aapOperationFlags — install vs license', () => {
  it('does not treat install_during_bootstrap alone as operator install', () => {
    const data = cleanLicenseForm();
    assert.equal(installAapFullRequested(data), false);
    assert.equal(installAapOperatorRequested(data), false);
    assert.equal(attachAapLicenseRequested(data), true);
    assert.equal(licenseAttachOnlyRequested(data), true);
    assert.equal(planInstallRequested(data), false);
  });
});

describe('license-only planning and admission (real modules)', () => {
  it('Planned Automation lists Attach license only — never Install AAP', () => {
    const data = applyQuickOperationIntent(cleanLicenseForm(), 'configure-aap');
    const summary = buildPlannedAutomationSummary({
      data,
      preferredOperation: 'configure-aap'
    });
    assert.ok(summary);
    const ids = summary.items.map((i) => i.id);
    assert.ok(ids.includes('attach_aap_license'));
    assert.ok(!ids.includes('install_aap'), `unexpected Install AAP in ${ids.join(',')}`);
    assert.ok(!ids.includes('controller_apply'), `unexpected Controller apply in ${ids.join(',')}`);
  });

  it('Step 5 flags are license scope — not Full ADO Bootstrap / Install AAP', () => {
    const data = applyQuickOperationIntent(cleanLicenseForm(), 'configure-aap');
    const flags = resolveLiveBootstrapFlags(data);
    assert.equal(flags.installAapDuringBootstrap, false);
    assert.equal(flags.licenseAttachOnly, true);
    assert.equal(flags.configureAap, false);
    assert.equal(flags.bootstrap_apply_aap_configs, false);
    assert.equal(flags.generate_aap_configs, false);

    const plan = buildBootstrapExecutionPlan(data);
    assert.match(plan.scopeLabel, /License/i);
    assert.doesNotMatch(plan.scopeLabel, /Full ADO Bootstrap/i);
    assert.ok(plan.lines.some((l) => /License/i.test(l)));

    const view = buildReviewPlanView({ data });
    assert.match(String(view?.execution?.bootstrapScope || ''), /License/i);
    assert.match(String(view?.header?.scopeLabel || ''), /License/i);
  });

  it('admission accepts license-only with no platforms or Install AAP', () => {
    const body = cleanLicenseForm();
    // Clear sticky install_during so this mirrors a corrected outbound payload.
    body.component_config.aap.install_during_bootstrap = false;
    const reject = emptyBootstrapPayloadRejection(body);
    assert.equal(reject, null, reject?.error);
  });

  it('resolveRunPlan includes only aap.license_attach — not aap.install', () => {
    const data = applyQuickOperationIntent(cleanLicenseForm(), 'configure-aap');
    const plan = resolveRunPlan({
      data,
      scope: {
        mode: 'quick-only',
        entry: 'configure-aap',
        includeActions: ['aap.license_attach'],
        excludeActions: []
      }
    });
    const included = (plan.included || []).map((o) => o.id);
    assert.deepEqual(included.filter((id) => id === 'aap.install'), []);
    assert.ok(included.includes('aap.license_attach'), `included=${included.join(',')}`);
    assert.equal(plan.engine, 'standalone');
    assert.ok(!included.includes('aap.controller_apply'));

    const reviewed = buildReviewedPlannedAutomation({
      preview: { included: plan.included, engine: plan.engine },
      data,
      operationLabelText: 'Configure AAP'
    });
    assert.ok(reviewed);
    assert.deepEqual(reviewed.items.map((i) => i.id), ['attach_aap_license']);
  });

  it('prepared payload from resolveRunPlan cannot enable operator install', () => {
    const data = applyQuickOperationIntent(cleanLicenseForm(), 'configure-aap');
    const plan = resolveRunPlan({
      data,
      scope: {
        mode: 'quick-only',
        entry: 'configure-aap',
        includeActions: ['aap.license_attach'],
        excludeActions: []
      }
    });
    const prepared = plan.effectiveData || data;
    assert.equal(prepared.pre_installs?.install_aap, false);
    assert.equal(installAapOperatorRequested(prepared), false);
    assert.equal(attachAapLicenseRequested(prepared), true);
    // Standalone engine stamps hub-only flags; unrelated OpenShift prep stays off.
    assert.equal(prepared.aap?.standalone_run, true);
    assert.equal(prepared.pre_installs?.install_aap, false);
  });

  it('does not require core platform or OpenShift token for configure-aap', () => {
    const data = cleanLicenseForm({
      components: ['openshift'],
      component_apps: { openshift: ['grafana'] },
      openshift: { api_host: 'https://api.example:6443', token: '' }
    });
    assert.ok(!wizardStep1Gaps(data, { preferredOperation: 'configure-aap' })
      .some((g) => /target platform/i.test(g)));
    const gaps = listRequiredSecretGaps(data, { preferredOperation: 'configure-aap' });
    assert.ok(
      !gaps.some((g) => /openshift\.token|OpenShift API token/i.test(g.label || g.path || '')),
      JSON.stringify(gaps)
    );
  });

  it('clean license-only Continue uses focused quick-only — never legacy everything-saved', () => {
    const data = applyQuickOperationIntent(cleanLicenseForm(), 'configure-aap');
    const result = resolveScopeOnSave({ data, action: 'configure-aap', runScope: null });
    assert.equal(result.scope?.mode, 'quick-only');
    assert.equal(result.scope?.entry, 'configure-aap');
    assert.ok(
      result.reason === 'default-focused-empty' || result.reason === 'default-focused',
      result.reason
    );
  });

  it('leftover Install AAP intent is cleared by configure-aap intent; license survives', () => {
    const dirty = cleanLicenseForm({
      pre_installs: {
        install_aap: true,
        attach_aap_license: true,
        aap: { license_only: false, license_mode: 'rhn' }
      },
      component_config: {
        aap: { install_during_bootstrap: true, license_only: false }
      }
    });
    const next = applyQuickOperationIntent(dirty, 'configure-aap');
    assert.equal(next.pre_installs.install_aap, false);
    assert.equal(next.component_config.aap.install_during_bootstrap, false);
    assert.equal(next.pre_installs.attach_aap_license, true);
    assert.equal(next.component_config.aap.license_only, true);
    assert.equal(next.pre_installs.aap.license_only, true);
  });
});
