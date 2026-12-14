/**
 * P0 — Real server planner + admission + prepared payload for license-only.
 * Does not mock planner or admission success responses.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { emptyBootstrapPayloadRejection } from '../src/bootstrapRunState.mjs';
import { createReviewTokenService } from '../src/reviewToken.mjs';
import { acceptExecution } from '../src/executionAcceptance.mjs';
import { previewRunScope } from '../src/runScopeContract.mjs';
import { applyQuickOperationIntent } from '../src/quickOperationRecap.mjs';
import {
  attachAapLicenseRequested,
  installAapOperatorRequested
} from '../src/aapOperationFlags.mjs';
import { ACTION_IDS } from '../src/runPlan.mjs';
import { loadServerFunctions } from './helpers/serverFunctions.mjs';

const serverFns = loadServerFunctions(['pruneInactiveComponentApps', 'normalizePreflightPayload']);
const normalizeSelection = (copy) => serverFns.pruneInactiveComponentApps(copy);
const normalizePayload = (copy) => serverFns.normalizePreflightPayload(copy);

function licensePayload(extra = {}) {
  return applyQuickOperationIntent({
    environment: 'dev',
    domain: 'example.lab',
    platform: [],
    components: [],
    component_apps: {},
    component_options: {},
    pre_installs: {
      install_aap: false,
      attach_aap_license: true,
      aap: { license_only: true, license_mode: 'rhn' }
    },
    component_config: {
      aap: { install_during_bootstrap: false, license_only: true, license_mode: 'rhn' }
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
    openshift: { api_host: '', token: '' },
    git: { auto_push: false },
    ...extra
  }, 'configure-aap');
}

function ids(list) {
  return (Array.isArray(list) ? list : []).map((o) => o.id || o);
}

describe('license-only prepareExecution (real planner + admission)', () => {
  it('preview → token → acceptExecution admits license-only; payload has no Install AAP', () => {
    const tokens = createReviewTokenService({ ttlSeconds: 120 });
    const payload = licensePayload();
    assert.equal(emptyBootstrapPayloadRejection(payload), null);

    const runScope = {
      mode: 'quick-only',
      entry: 'configure-aap',
      includeActions: [ACTION_IDS.licenseAttach],
      excludeActions: []
    };
    const preview = previewRunScope({
      payload,
      runScope,
      normalizeSelection,
      normalizePayload,
      reviewTokens: tokens,
      focusedExecution: { enabled: true, eligibleEndpoints: ['bootstrap'] }
    });
    assert.equal(preview.status, 200, JSON.stringify(preview.body?.issues || preview.body));
    assert.ok(ids(preview.body.included).includes(ACTION_IDS.licenseAttach));
    assert.ok(!ids(preview.body.included).includes(ACTION_IDS.install));
    assert.equal(preview.body.engine, 'standalone');
    assert.ok(preview.body.review?.token);

    const accepted = acceptExecution({
      body: {
        ...payload,
        run_scope: runScope,
        review_token: preview.body.review.token
      },
      reviewTokens: tokens,
      normalizeSelection,
      normalizePayload,
      focusedExecutionEnabled: true,
      eligibleEndpoints: ['bootstrap']
    });
    assert.equal(accepted.ok, true, JSON.stringify(accepted.body || accepted));
    assert.equal(installAapOperatorRequested(accepted.payload), false);
    assert.equal(attachAapLicenseRequested(accepted.payload), true);
    assert.equal(accepted.payload.pre_installs?.install_aap, false);
    assert.equal(accepted.payload.component_config?.aap?.install_during_bootstrap, false);
    assert.equal(accepted.plan.engine, 'standalone');
    assert.ok(ids(accepted.plan.included).includes(ACTION_IDS.licenseAttach));
    assert.ok(!ids(accepted.plan.included).includes(ACTION_IDS.install));
  });

  it('leftover OpenShift components stay out of the prepared license-only included ops', () => {
    const tokens = createReviewTokenService({ ttlSeconds: 120 });
    const payload = licensePayload({
      components: ['openshift'],
      component_apps: { openshift: ['grafana'] },
      component_options: { openshift: ['storage_class', 'admin_htpasswd'] },
      openshift: {
        api_host: 'https://api.example:6443',
        token: '',
        install_nfs_during_bootstrap: true,
        storage_class_nfs: true
      }
    });
    const runScope = {
      mode: 'quick-only',
      entry: 'configure-aap',
      includeActions: [ACTION_IDS.licenseAttach],
      excludeActions: []
    };
    const preview = previewRunScope({
      payload,
      runScope,
      normalizeSelection,
      normalizePayload,
      reviewTokens: tokens,
      focusedExecution: { enabled: true, eligibleEndpoints: ['bootstrap'] }
    });
    assert.equal(preview.status, 200, JSON.stringify(preview.body?.issues || preview.body));
    const included = ids(preview.body.included);
    assert.ok(!included.some((id) => String(id).startsWith('component:')
      || String(id).startsWith('option:')
      || String(id).startsWith('cluster:')));
    assert.ok(included.includes(ACTION_IDS.licenseAttach));
    assert.ok(!included.includes(ACTION_IDS.install));
  });
});
