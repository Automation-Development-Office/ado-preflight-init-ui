/**
 * P0-A — Credentials / controllerApply-only focused execution must survive
 * preparation consistency and handoff under the same execution scope.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { ACTION_IDS } from '../src/runPlan.mjs';
import { applyQuickOperationIntent } from '../src/quickOperationRecap.mjs';
import { acceptExecution, prepareExecution } from '../src/executionAcceptance.mjs';
import { createReviewTokenService } from '../src/reviewToken.mjs';
import {
  previewRunScope,
  resolveScopedPlan,
  verifyHandoff
} from '../src/runScopeContract.mjs';
import { loadServerFunctions } from './helpers/serverFunctions.mjs';

const serverFns = loadServerFunctions(['pruneInactiveComponentApps', 'normalizePreflightPayload']);
const normalizeSelection = (c) => serverFns.pruneInactiveComponentApps(c);
const normalizePayload = (c) => serverFns.normalizePreflightPayload(c);

function credentialsForm() {
  return applyQuickOperationIntent({
    environment: 'dev',
    domain: 'example.lab',
    components: [],
    pre_installs: { install_aap: false, attach_aap_license: false },
    component_config: {},
    aap: {
      enabled: true,
      hostname: 'https://aap.example.lab',
      organization: 'DEV',
      project: 'p',
      inventory: 'i',
      admin_username: 'admin',
      admin_password: 'a',
      vault_password: 'v',
      vault_credential_name: 'ADO Vault',
      oauth_token: 'oauth-x',
      git_url: 'https://git.example.lab/r.git',
      hub_publish_ado_collection: false,
      galaxy_setup_enabled: false
    },
    git: { auto_push: false }
  }, 'configure-aap');
}

const CREDENTIALS_SCOPE = {
  mode: 'quick-only',
  entry: 'configure-aap',
  includeActions: [ACTION_IDS.controllerApply],
  excludeActions: []
};

function licenseForm() {
  return applyQuickOperationIntent({
    environment: 'dev',
    domain: 'example.lab',
    components: [],
    pre_installs: {
      install_aap: false,
      attach_aap_license: true,
      aap: { license_only: true, license_mode: 'rhn', rhn_username: 'u', rhn_password: 'p' }
    },
    component_config: {
      aap: { license_only: true, license_mode: 'rhn', install_during_bootstrap: false }
    },
    aap: {
      enabled: true,
      hostname: 'https://aap.example.lab',
      organization: 'DEV',
      project: 'p',
      inventory: 'i',
      admin_password: 'a',
      vault_password: 'v',
      git_url: 'https://git.example.lab/r.git'
    },
    git: { auto_push: false }
  }, 'configure-aap');
}

function hubForm() {
  return applyQuickOperationIntent({
    environment: 'dev',
    domain: 'example.lab',
    components: [],
    pre_installs: { install_aap: false },
    aap: {
      enabled: true,
      hostname: 'https://aap.example.lab',
      organization: 'DEV',
      project: 'p',
      inventory: 'i',
      admin_password: 'a',
      vault_password: 'v',
      git_url: 'https://git.example.lab/r.git',
      hub_publish_ado_collection: true,
      hub_hostname: 'https://hub.example.lab',
      galaxy_hub_token: 'hub-token'
    },
    git: { auto_push: false }
  }, 'configure-aap');
}

function galaxyForm() {
  return applyQuickOperationIntent({
    environment: 'dev',
    domain: 'example.lab',
    components: [],
    pre_installs: { install_aap: false },
    aap: {
      enabled: true,
      hostname: 'https://aap.example.lab',
      organization: 'DEV',
      project: 'p',
      inventory: 'i',
      admin_password: 'a',
      vault_password: 'v',
      git_url: 'https://git.example.lab/r.git',
      galaxy_setup_enabled: true,
      galaxy_hub_token: 'galaxy-token',
      galaxy_credentials: [{
        id: 'validated',
        name: 'Validated',
        enabled: true,
        url: 'https://hub.example/api/galaxy/content/validated/'
      }]
    },
    git: { auto_push: false }
  }, 'configure-aap');
}

function authForm() {
  return applyQuickOperationIntent({
    environment: 'dev',
    domain: 'example.lab',
    components: [],
    pre_installs: { install_aap: false },
    aap: {
      enabled: true,
      hostname: 'https://aap.example.lab',
      organization: 'DEV',
      project: 'p',
      inventory: 'i',
      admin_password: 'a',
      vault_password: 'v',
      git_url: 'https://git.example.lab/r.git',
      auth: {
        keycloak_oidc: {
          enabled: true,
          name: 'Keycloak OIDC',
          slug: 'keycloak-oidc',
          key: 'aap',
          secret: 's3cret',
          authorization_url: 'https://kc.example/realms/lab/protocol/openid-connect/auth',
          access_token_url: 'https://kc.example/realms/lab/protocol/openid-connect/token',
          public_key: 'MIIB',
          groups_claim: 'groups',
          verify_ssl: true,
          superuser_groups: 'aap-admins',
          organization_maps: [{ organization: 'DEV', groups: 'aap-dev', role: 'Organization Member' }]
        }
      }
    },
    git: { auto_push: false }
  }, 'configure-aap');
}

function admit(payload, includeActions) {
  const tokens = createReviewTokenService({ ttlSeconds: 120 });
  const runScope = {
    mode: 'quick-only',
    entry: 'configure-aap',
    includeActions,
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
  const token = preview.body?.review?.token;
  const accepted = token
    ? acceptExecution({
      body: { ...payload, run_scope: runScope, review_token: token },
      reviewTokens: tokens,
      normalizeSelection,
      normalizePayload,
      focusedExecutionEnabled: true,
      eligibleEndpoints: ['bootstrap']
    })
    : { ok: false, status: 400, body: { code: 'no-token', issues: preview.body?.issues } };
  return { preview, accepted, tokens, runScope };
}

describe('P0-A credentials-only focused execution', () => {
  it('selects exactly aap.controller_apply and stays preparation-consistent', () => {
    const data = credentialsForm();
    const resolved = resolveScopedPlan({
      payload: data,
      runScope: CREDENTIALS_SCOPE,
      normalizeSelection,
      normalizePayload
    });
    assert.equal(resolved.ok, true);
    assert.deepEqual(
      resolved.plan.included.map((o) => o.id),
      [ACTION_IDS.controllerApply]
    );
    assert.equal(resolved.plan.preparation.consistent, true, JSON.stringify(resolved.plan.preparation));
    assert.deepEqual(resolved.plan.preparation.drift, []);
    assert.ok(!resolved.plan.included.some((o) => o.id === ACTION_IDS.licenseAttach));
    assert.ok(!resolved.plan.included.some((o) => o.id === ACTION_IDS.hubPublishAdo));
    assert.ok(!resolved.plan.included.some((o) => o.id === ACTION_IDS.galaxySetup));
    assert.ok(!resolved.plan.included.some((o) => o.id === ACTION_IDS.gatewayAuth));
  });

  it('preview issues a review token and admission + handoff succeed', () => {
    const data = credentialsForm();
    const { preview, accepted, runScope } = admit(data, [ACTION_IDS.controllerApply]);
    assert.equal(preview.status, 200);
    assert.equal(preview.body.execution?.enabled, true);
    assert.ok(preview.body.review?.token, 'review token required');
    assert.deepEqual(preview.body.included.map((o) => o.id), [ACTION_IDS.controllerApply]);
    assert.equal(accepted.ok, true, JSON.stringify(accepted.body || accepted));
    assert.deepEqual(accepted.plan.included.map((o) => o.id), [ACTION_IDS.controllerApply]);

    const handoff = verifyHandoff(accepted.plan, accepted.payload);
    assert.equal(handoff.ok, true, JSON.stringify(handoff));

    // Fresh preview + seal path (separate token service).
    const tokens = createReviewTokenService({ ttlSeconds: 120 });
    const freshPreview = previewRunScope({
      payload: data,
      runScope,
      normalizeSelection,
      normalizePayload,
      reviewTokens: tokens,
      focusedExecution: { enabled: true, eligibleEndpoints: ['bootstrap'] }
    });
    const fresh = prepareExecution({
      body: { ...data, run_scope: runScope, review_token: freshPreview.body.review.token },
      endpoint: 'bootstrap',
      reviewTokens: tokens,
      normalizeSelection,
      normalizePayload,
      focusedExecutionEnabled: true,
      eligibleEndpoints: ['bootstrap']
    });
    assert.equal(fresh.ok, true);
    assert.equal(fresh.seal(fresh.payload).ok, true);
  });

  it('still rejects real execution-plan drift when normalization expands what runs', () => {
    const tokens = createReviewTokenService({ ttlSeconds: 60 });
    const wizardPayload = {
      environment: 'dev',
      aap: {
        enabled: true,
        hostname: 'https://aap.example.lab',
        organization: 'DEV',
        admin_password: 'a',
        vault_password: 'v',
        galaxy_setup_enabled: false
      },
      openshift: { api_host: 'https://api.ocp.example:6443', token: 't' },
      git: { auto_push: false },
      components: ['provision'],
      component_apps: {
        provision: ['openshift_virt'],
        openshift: [],
        rhel: [],
        patching: [],
        aws: [],
        satellite: []
      },
      component_options: {},
      component_config: { openshift_virt: { vm_name: 'web-01' } }
    };
    const reselects = (copy) => {
      const out = normalizePayload(copy);
      out.components = [...out.components, 'openshift'];
      out.component_options = { ...(out.component_options || {}), openshift: ['nfs_csi'] };
      return out;
    };
    const drifted = previewRunScope({
      payload: wizardPayload,
      runScope: { mode: 'wizard', entry: null, includeActions: [], excludeActions: [] },
      normalizeSelection,
      normalizePayload: reselects,
      reviewTokens: tokens
    });
    assert.equal(drifted.body.preparation.consistent, false);
    assert.ok(drifted.body.issues.some((i) => i.code === 'execution-plan-drift'));
    assert.equal(drifted.body.review?.token, null);
  });
});

describe('P0-A sibling Configure AAP contracts remain valid', () => {
  it('license-only', () => {
    const { preview, accepted } = admit(licenseForm(), [ACTION_IDS.licenseAttach]);
    assert.ok(preview.body.review?.token);
    assert.deepEqual(preview.body.included.map((o) => o.id), [ACTION_IDS.licenseAttach]);
    assert.equal(accepted.ok, true);
  });

  it('hub-only', () => {
    const { preview, accepted } = admit(hubForm(), [ACTION_IDS.hubPublishAdo]);
    assert.ok(preview.body.review?.token);
    assert.deepEqual(preview.body.included.map((o) => o.id), [ACTION_IDS.hubPublishAdo]);
    assert.equal(accepted.ok, true);
  });

  it('galaxy-only', () => {
    const { preview, accepted } = admit(galaxyForm(), [ACTION_IDS.galaxySetup]);
    assert.ok(preview.body.review?.token);
    assert.deepEqual(preview.body.included.map((o) => o.id), [ACTION_IDS.galaxySetup]);
    assert.equal(accepted.ok, true);
  });

  it('authentication-only', () => {
    const { preview, accepted } = admit(authForm(), [ACTION_IDS.gatewayAuth]);
    assert.ok(preview.body.review?.token);
    assert.deepEqual(preview.body.included.map((o) => o.id), [ACTION_IDS.gatewayAuth]);
    assert.equal(accepted.ok, true);
  });

  it('wizard scope remains preparation-consistent', () => {
    const data = credentialsForm();
    data.components = ['provision'];
    data.component_apps = { provision: ['openshift_virt'], openshift: [], rhel: [], patching: [], aws: [], satellite: [] };
    data.component_config = { openshift_virt: { vm_name: 'web-01' } };
    const resolved = resolveScopedPlan({
      payload: data,
      runScope: { mode: 'wizard', entry: null, includeActions: [], excludeActions: [] },
      normalizeSelection,
      normalizePayload
    });
    assert.equal(resolved.ok, true);
    assert.equal(resolved.plan.preparation.consistent, true, JSON.stringify(resolved.plan.preparation));
    // Wizard without includeActions uses payload selection — not forced to controllerApply-only.
    assert.ok(resolved.plan.included.length >= 1);
  });
});
