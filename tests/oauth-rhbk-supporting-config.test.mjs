/**
 * Configure OpenShift OAuth must keep saved RHBK TLS/CA configuration when RHBK
 * is excluded from execution. Generated vars and playbook selection are asserted
 * against the sibling infra.ado overlay when that checkout is present.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { loadServerFunctions } from './helpers/serverFunctions.mjs';
import { resolveRunPlan } from '../src/runPlan.mjs';
import { previewRunScope } from '../src/runScopeContract.mjs';
import { acceptExecution } from '../src/executionAcceptance.mjs';
import { createReviewTokenService } from '../src/reviewToken.mjs';
import { expectedPlaybooksForRhbkAndOauthSelection } from '../src/plannedAutomationPreview.mjs';
import { playbookAllowedForSelection } from '../src/playbookRunnerMapping.mjs';
import { resolveScopeOnSave } from '../src/runScopeSession.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OVERLAY = path.join(
  HERE, '..', '..', 'ado', 'roles', 'bootstrap_generate_env_vars', 'files',
  'overlay_preflight_component_values.py'
);

const serverFns = loadServerFunctions([
  'pruneInactiveComponentApps',
  'normalizePreflightPayload',
  'pruneSelectedPayload',
  'selectedComponentAppsFrom'
]);
const normalizeSelection = (copy) => serverFns.pruneInactiveComponentApps(copy);
const normalizePayload = (copy) => serverFns.normalizePreflightPayload(copy);

const CA_PEM = '-----BEGIN CERTIFICATE-----\nMIIBsupportingRHBKoauthCA==\n-----END CERTIFICATE-----\n';

function wizard({ aapEnabled = true, tls = true } = {}) {
  return {
    environment: 'dev',
    aap: {
      enabled: aapEnabled,
      hostname: aapEnabled ? 'https://aap.example' : '',
      organization: 'DEV',
      admin_password: 'CANARY-admin',
      vault_password: 'CANARY-vault',
      galaxy_setup_enabled: false
    },
    openshift: {
      api_host: 'https://api.ocp.example:6443',
      token: 'CANARY-ocp',
      apps_domain: 'apps.ocp.example',
      oauth_rhbk: {
        client_id: 'OpenshiftDev',
        fetch_client_secret: true,
        verify_ssl: true
      }
    },
    git: { auto_push: false, vars_only: false, branch: 'main', token: 'CANARY-git' },
    components: ['openshift'],
    component_apps: {
      openshift: ['rhbk'], rhel: [], patching: [], aws: [], provision: [], satellite: []
    },
    component_options: {
      openshift: ['oauth_rhbk'],
      rhbk: ['install', 'realm', 'client', 'federation']
    },
    component_config: {
      rhbk: {
        hostname: 'keycloak.apps.ocp.example',
        realm: 'rhdev',
        admin_user: 'admin',
        admin_password: 'CANARY-rhbk-admin',
        tls_mode: tls ? 'cert_manager' : 'edge',
        cert_manager: tls,
        ocp_rhbk_issuer_kind: 'ClusterIssuer',
        ocp_rhbk_issuer_name: 'idm-acme',
        namespace: 'keycloak',
        skip_tls_verify: false
      },
      cert_manager: {
        idm_ca_bundle_content_base64: Buffer.from(CA_PEM, 'utf8').toString('base64'),
        update_default_ingress: false
      }
    },
    pre_installs: { install_aap: false },
    vault: { encrypt: true }
  };
}

function focusedAccept(data) {
  const tokens = createReviewTokenService({ ttlSeconds: 120 });
  const runScope = { mode: 'quick-only', entry: 'configure-openshift' };
  const preview = previewRunScope({
    payload: data,
    runScope,
    normalizeSelection,
    normalizePayload,
    reviewTokens: tokens,
    focusedExecution: { enabled: true, eligibleEndpoints: ['bootstrap'] }
  });
  assert.equal(preview.status, 200, JSON.stringify(preview.body?.issues || preview.body));
  const accepted = acceptExecution({
    body: { ...data, run_scope: runScope, review_token: preview.body.review.token },
    reviewTokens: tokens,
    normalizeSelection,
    normalizePayload,
    focusedExecutionEnabled: true,
    eligibleEndpoints: ['bootstrap']
  });
  assert.equal(accepted.ok, true, JSON.stringify(accepted.body || accepted));
  return { preview, accepted };
}

function runOverlay(payload) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-oauth-support-'));
  const envDir = path.join(tmp, 'group_vars', 'all', 'dev');
  fs.mkdirSync(envDir, { recursive: true });
  const preflightPath = path.join(tmp, 'preflight.json');
  fs.writeFileSync(preflightPath, JSON.stringify(payload));
  const selected = ['openshift'];
  const result = spawnSync('python3', [OVERLAY], {
    env: {
      ...process.env,
      ADO_PREFLIGHT_JSON: preflightPath,
      ADO_ENV_DIR: envDir,
      ADO_SELECTED_COMPONENTS: JSON.stringify(selected)
    },
    encoding: 'utf8'
  });
  return { result, envDir, tmp };
}

function loadYaml(file) {
  const text = fs.readFileSync(file, 'utf8');
  const out = {};
  text.split('\n').forEach((line) => {
    const match = line.match(/^([A-Za-z0-9_]+):\s*(.*)$/);
    if (!match) return;
    const raw = match[2];
    if (raw === 'true') out[match[1]] = true;
    else if (raw === 'false') out[match[1]] = false;
    else out[match[1]] = raw.replace(/^['"]|['"]$/g, '');
  });
  return out;
}

test('Quick Action popup still treats saved RHBK as unrelated to Configure OpenShift', () => {
  const data = wizard();
  const scope = resolveScopeOnSave({ data, action: 'configure-openshift', runScope: null });
  assert.equal(scope.scope.mode, 'quick-only');
  assert.ok(scope.unrelated.some((item) => item.id === 'component:rhbk'));
});

test('focused OAuth keeps supporting RHBK config and drops RHBK execution, both AAP modes', () => {
  [true, false].forEach((aapEnabled) => {
    const data = wizard({ aapEnabled });
    const before = JSON.stringify(data);
    const plan = resolveRunPlan({
      data,
      scope: { mode: 'quick-only', entry: 'configure-openshift' },
      selection: 'strict'
    });
    assert.equal(JSON.stringify(data), before, 'saved configuration is not mutated');
    assert.deepEqual(plan.effectiveData.component_apps.openshift, []);
    assert.equal(plan.effectiveData.component_config.rhbk.tls_mode, 'cert_manager');
    assert.equal(plan.effectiveData.component_config.rhbk.ocp_rhbk_issuer_name, 'idm-acme');
    assert.equal(plan.effectiveData.component_options.rhbk, undefined);
    assert.equal(plan.effectiveData.component_config.cert_manager.update_default_ingress, false);

    const { accepted } = focusedAccept(data);
    const payload = accepted.payload;
    assert.ok(!(payload.component_apps?.openshift || []).includes('rhbk'));
    assert.equal(payload.component_config.rhbk.tls_mode, 'cert_manager');
    assert.equal(payload.component_config.rhbk.ocp_rhbk_issuer_name, 'idm-acme');
    assert.ok(payload.component_config.cert_manager.idm_ca_bundle_content_base64);
    assert.equal(payload.component_options.rhbk, undefined);
    assert.ok((payload.component_options.openshift || []).includes('oauth_rhbk'));

    const replay = resolveRunPlan({
      data: payload,
      scope: { mode: 'quick-only', entry: 'configure-openshift' },
      selection: 'strict'
    });
    assert.equal(replay.effectiveData.component_config.rhbk.tls_mode, 'cert_manager');
    assert.deepEqual(replay.effectiveData.component_apps.openshift, []);

    const paths = expectedPlaybooksForRhbkAndOauthSelection(payload);
    assert.ok(paths.includes('playbooks/openshift/ado-configure-oauth-with-rhbk-bootstrap.yml'));
    assert.ok(!paths.some((item) => item.includes('/rhbk/')));
    assert.ok(!paths.includes('playbooks/cert-manager/ado-deploy-and-configure-bootstrap.yml'));
    assert.equal(
      playbookAllowedForSelection('playbooks/rhbk/ado-deploy-and-configure-bootstrap.yml', payload),
      false
    );
    assert.equal(
      playbookAllowedForSelection('playbooks/openshift/ado-configure-oauth-with-rhbk-bootstrap.yml', payload),
      true
    );
  });
});

test('repeated focused OAuth in the same session keeps supporting config', () => {
  const data = wizard();
  const first = focusedAccept(data);
  const second = focusedAccept(data);
  assert.equal(first.accepted.payload.component_config.rhbk.namespace, 'keycloak');
  assert.equal(second.accepted.payload.component_config.rhbk.namespace, 'keycloak');
  assert.equal(JSON.stringify(data.component_apps.openshift), JSON.stringify(['rhbk']));
});

test('normalize and prune keep supporting config without selecting RHBK', () => {
  const data = wizard();
  const plan = resolveRunPlan({
    data,
    scope: { mode: 'quick-only', entry: 'configure-openshift' },
    selection: 'strict'
  });
  const copy = JSON.parse(JSON.stringify(plan.effectiveData));
  normalizeSelection(copy);
  normalizePayload(copy);
  const apps = serverFns.selectedComponentAppsFrom(copy);
  serverFns.pruneSelectedPayload(copy, apps);
  assert.ok(!apps.includes('rhbk'));
  assert.equal(copy.component_config.rhbk.tls_mode, 'cert_manager');
  assert.equal(copy.component_options.rhbk, undefined);
});

test('generated vars from focused payload mark in-cluster RHBK and copy CA onto vars_rhbk', () => {
  if (!fs.existsSync(OVERLAY)) {
    assert.fail(`sibling collection overlay missing: ${OVERLAY}`);
  }
  const { accepted } = focusedAccept(wizard());
  const { result, envDir } = runOverlay(accepted.payload);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const varsPath = path.join(envDir, 'vars_rhbk.yml');
  assert.ok(fs.existsSync(varsPath), 'vars_rhbk.yml was generated');
  const text = fs.readFileSync(varsPath, 'utf8');
  assert.match(text, /ocp_oidc_auth_keycloak_external:\s*false/);
  assert.match(text, /ocp_rhbk_issuer_name:\s*idm-acme/);
  assert.match(text, /tls_mode:\s*cert_manager/);
  assert.match(text, /BEGIN CERTIFICATE/);
  assert.doesNotMatch(text, /rhbk_clients:/);
  assert.equal(fs.existsSync(path.join(envDir, 'vars_cert_manager.yml')), false);
  const flat = loadYaml(varsPath);
  assert.equal(flat.ocp_oidc_auth_keycloak_external, false);
});

test('existing RHBK plus OAuth selection still includes RHBK playbooks', () => {
  const data = wizard();
  const plan = resolveRunPlan({
    data,
    scope: { mode: 'quick-plus-selected', entry: 'configure-openshift' },
    selection: 'strict'
  });
  assert.ok(plan.included.some((op) => op.id === 'component:rhbk'));
  const paths = expectedPlaybooksForRhbkAndOauthSelection(data);
  assert.ok(paths.some((item) => item.includes('/rhbk/')));
});
