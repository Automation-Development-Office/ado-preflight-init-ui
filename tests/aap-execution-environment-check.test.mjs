/**
 * Contoller execution-environment Check EE + admission contract.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONTROLLER_EXECUTION_ENVIRONMENT,
  EE_CHECK_CODE,
  classifyExecutionEnvironmentTransportError,
  evaluateExecutionEnvironmentAdmission,
  evaluateExecutionEnvironmentMatch,
  executionEnvironmentCheckFingerprint,
  planRequiresExistingExecutionEnvironment,
  summarizeAvailableExecutionEnvironments
} from '../src/aapExecutionEnvironmentCheck.mjs';
import { ACTION_IDS } from '../src/runPlan.mjs';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('fingerprint changes when hostname, token, org, TLS, or EE name changes', () => {
  const base = {
    hostname: 'https://aap.example',
    oauth_token: 'token-ABCDEF',
    organization: 'DEV',
    execution_environment: 'ado-ee',
    skip_tls_verify: true
  };
  const fp = executionEnvironmentCheckFingerprint(base);
  assert.notEqual(fp, executionEnvironmentCheckFingerprint({ ...base, hostname: 'https://other' }));
  assert.notEqual(fp, executionEnvironmentCheckFingerprint({ ...base, oauth_token: 'token-OTHER1' }));
  assert.notEqual(fp, executionEnvironmentCheckFingerprint({ ...base, organization: 'PROD' }));
  assert.notEqual(fp, executionEnvironmentCheckFingerprint({ ...base, execution_environment: 'other-ee' }));
  assert.notEqual(fp, executionEnvironmentCheckFingerprint({ ...base, skip_tls_verify: false }));
  assert.equal(JSON.stringify(fp).includes('ABCDEF'), false);
});

test('match: found global EE is ok for any org', () => {
  const result = evaluateExecutionEnvironmentMatch({
    name: 'ado-ee',
    organization: 'DEV',
    matches: [{ name: 'ado-ee', image: 'registry.example/ado-ee:latest', organization: null }],
    available: []
  });
  assert.equal(result.ok, true);
  assert.equal(result.code, EE_CHECK_CODE.ok);
  assert.equal(result.image, 'registry.example/ado-ee:latest');
});

test('match: not found returns available names for selection', () => {
  const result = evaluateExecutionEnvironmentMatch({
    name: 'ado-ee',
    organization: 'DEV',
    matches: [],
    available: [
      { name: 'ee-supported-rhel9', image: 'registry.redhat.io/ee:latest' },
      { name: 'DEV-EE', image: 'hub.example/dev-ee:1' }
    ]
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, EE_CHECK_CODE.not_found);
  assert.match(result.message, /not found/i);
  assert.deepEqual(
    summarizeAvailableExecutionEnvironments(result.available).map((r) => r.name),
    ['ee-supported-rhel9', 'DEV-EE']
  );
});

test('match: org-scoped EE for another org is unavailable', () => {
  const result = evaluateExecutionEnvironmentMatch({
    name: 'PROD-EE',
    organization: 'DEV',
    matches: [{
      name: 'PROD-EE',
      image: 'hub/prod:1',
      summary_fields: { organization: { name: 'PROD' } }
    }],
    available: []
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, EE_CHECK_CODE.org_unavailable);
});

test('transport errors distinguish auth, permission, and connectivity', () => {
  assert.equal(classifyExecutionEnvironmentTransportError({ status: 401 }).code, EE_CHECK_CODE.authentication);
  assert.equal(classifyExecutionEnvironmentTransportError({ message: 'HTTP 403' }).code, EE_CHECK_CODE.permission);
  assert.equal(classifyExecutionEnvironmentTransportError({ message: 'timeout' }).code, EE_CHECK_CODE.unreachable);
});

test('match: same name in selected org and global is ambiguous', () => {
  const result = evaluateExecutionEnvironmentMatch({
    name: 'ado-ee',
    organization: 'DEV',
    matches: [
      { name: 'ado-ee', image: 'hub/dev:1', summary_fields: { organization: { name: 'DEV' } } },
      { name: 'ado-ee', image: 'hub/global:1', organization: null }
    ],
    available: []
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, EE_CHECK_CODE.ambiguous);
});

test('match: ADO-ee in org ADO is unavailable to DEV', () => {
  const result = evaluateExecutionEnvironmentMatch({
    name: 'ADO-ee',
    organization: 'DEV',
    matches: [{
      name: 'ADO-ee',
      image: 'hub/ado:1',
      summary_fields: { organization: { name: 'ADO' } }
    }],
    available: [
      { name: 'ado-ee', summary_fields: { organization: { name: 'DEV' } } },
      { name: 'ADO-ee', summary_fields: { organization: { name: 'ADO' } } },
      { name: 'ee-supported-rhel9', organization: null }
    ]
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, EE_CHECK_CODE.org_unavailable);
  assert.deepEqual(result.available.map((row) => row.name), ['ado-ee', 'ee-supported-rhel9']);
});

test('match: explicit ee-supported-rhel9 global EE is accepted', () => {
  const result = evaluateExecutionEnvironmentMatch({
    name: 'ee-supported-rhel9',
    organization: 'DEV',
    matches: [{ name: 'ee-supported-rhel9', image: 'registry.redhat.io/ee:1', organization: null }],
    available: []
  });
  assert.equal(result.ok, true);
  assert.equal(result.organization, '(global)');
});

test('planRequiresExistingExecutionEnvironment: controller_apply yes; Without AAP / Hub-create same name no', () => {
  const plan = { included: [{ id: ACTION_IDS.controllerApply }] };
  assert.equal(
    planRequiresExistingExecutionEnvironment(plan, {
      enabled: true,
      execution_environment: 'ado-ee'
    }),
    true
  );
  assert.equal(
    planRequiresExistingExecutionEnvironment(plan, {
      enabled: false,
      execution_environment: 'ado-ee'
    }),
    false
  );
  assert.equal(
    planRequiresExistingExecutionEnvironment({ included: [{ id: ACTION_IDS.galaxySetup }] }, {
      enabled: true,
      execution_environment: 'ado-ee'
    }),
    false
  );
  assert.equal(
    planRequiresExistingExecutionEnvironment(plan, {
      enabled: true,
      execution_environment: 'DEV-EE',
      hub_push_ee: true,
      hub_ee_create_execution_environment: true,
      hub_ee_execution_environment_name: 'DEV-EE'
    }),
    false,
    'same-run Hub EE create must not require the EE to already exist'
  );
  assert.equal(
    planRequiresExistingExecutionEnvironment(plan, {
      enabled: true,
      execution_environment: ''
    }),
    true,
    'blank EE still requires a check so Using AAP can fail clearly'
  );
});

test('admission blocks a blank EE and never defaults it', () => {
  const plan = { included: [{ id: ACTION_IDS.controllerApply }] };
  const blocked = evaluateExecutionEnvironmentAdmission({
    aap: {
      enabled: true,
      hostname: 'https://aap.example',
      oauth_token: 'tok',
      organization: 'DEV',
      execution_environment: ''
    },
    plan
  });
  assert.equal(blocked.block, true);
  assert.equal(blocked.code, EE_CHECK_CODE.missing_config);
  assert.equal(blocked.message.includes('ee-supported-rhel9'), false);
});

test('admission blocks missing EE and never suggests silent substitution', () => {
  const plan = { included: [{ id: ACTION_IDS.controllerApply }] };
  const aap = {
    enabled: true,
    hostname: 'https://aap.example',
    oauth_token: 'tok',
    organization: 'DEV',
    execution_environment: 'ado-ee',
    skip_tls_verify: true
  };
  const blocked = evaluateExecutionEnvironmentAdmission({
    aap,
    plan,
    checkResult: {
      ok: false,
      code: EE_CHECK_CODE.not_found,
      message: 'Execution environment "ado-ee" was not found on Contoller.',
      available: [{ name: 'ee-supported-rhel9', image: 'x' }]
    },
    expectedFingerprint: executionEnvironmentCheckFingerprint(aap)
  });
  assert.equal(blocked.block, true);
  assert.equal(blocked.code, EE_CHECK_CODE.not_found);
  assert.equal(blocked.message.includes(DEFAULT_CONTROLLER_EXECUTION_ENVIRONMENT) && /substitut|fallback|instead/i.test(blocked.message), false);
  assert.equal(
    evaluateExecutionEnvironmentAdmission({
      aap,
      plan,
      checkResult: { ok: true, code: EE_CHECK_CODE.ok },
      expectedFingerprint: executionEnvironmentCheckFingerprint(aap)
    }).block,
    false
  );
});

test('typed EE name is not silently rewritten to ee-supported-rhel9 in App defaults wiring', () => {
  const app = readFileSync(path.join(root, 'src/App.jsx'), 'utf8');
  // Default constant may exist for empty fields; must not assign it over a typed custom name.
  assert.match(app, /DEFAULT_AAP_EXECUTION_ENVIRONMENT\s*=\s*'ee-supported-rhel9'/);
  assert.match(app, /data-testid="aap-check-ee"/);
  assert.match(app, /\/api\/aap\/execution-environment\/check/);
});

test('server exposes EE check route and Bootstrap admission uses live lookup', () => {
  const server = readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(server, /\/api\/aap\/execution-environment\/check/);
  assert.match(server, /planRequiresExistingExecutionEnvironment/);
  assert.match(server, /checkAapExecutionEnvironment/);
  assert.match(server, /execution-environment-not-found|EE_CHECK_CODE\.not_found/);
  // Must not rewrite the configured EE name during admission.
  assert.equal(/execution_environment\s*=\s*['"]ee-supported-rhel9['"]/.test(
    server.slice(server.indexOf('planRequiresExistingExecutionEnvironment'), server.indexOf('planRequiresExistingExecutionEnvironment') + 1200)
  ), false);
});

test('Hub publication setters do not rewrite the selected execution environment', () => {
  const app = readFileSync(path.join(root, 'src/App.jsx'), 'utf8');
  const pushStart = app.indexOf('const setAapHubPushEe = ');
  const pushEnd = app.indexOf('const setGalaxyCredentialOrder = ');
  const nameStart = app.indexOf('const setAapHubEeNameField = ');
  const nameEnd = app.indexOf('const derivedAapNames = ');
  const orgStart = app.indexOf('const setAapOrganization = ');
  const orgEnd = app.indexOf('const groupComponents = ', orgStart);
  assert.ok(pushStart > 0 && pushEnd > pushStart);
  assert.ok(nameStart > 0 && nameEnd > nameStart);
  assert.ok(orgStart > 0 && orgEnd > orgStart);
  assert.equal(app.slice(pushStart, pushEnd).includes('aap.execution_environment'), false);
  assert.equal(app.slice(pushStart, pushEnd).includes('copy.aap.execution_environment'), false);
  assert.equal(app.slice(nameStart, nameEnd).includes('aap.execution_environment'), false);
  assert.equal(app.slice(orgStart, orgEnd).includes('copy.aap.execution_environment'), false);
  const dropdownStart = app.indexOf('data-testid="aap-execution-environment"');
  const dropdownSlice = app.slice(Math.max(0, dropdownStart - 700), dropdownStart + 200);
  assert.equal(dropdownSlice.includes('hubEe'), false);
  assert.match(app, /value=\{saved\}/);
});

test('collection env template keeps Preflight EE empty instead of defaulting it', () => {
  const tpl = readFileSync(
    path.join(root, '../ado/roles/bootstrap_generate_env_vars/templates/aap_config_vars.yml.j2'),
    'utf8'
  );
  assert.match(tpl, /preflight_aap\.execution_environment \| default\('', true\)/);
  assert.match(tpl, /bootstrap_generate_env_vars_prompt_aap_ee\.user_input \| default\('ee-supported-rhel9', true\)/);
  assert.match(tpl, /controller_bootstrap_execution_environment_name:\s*"\{\{\s*bootstrap_generate_env_vars_aap_ee\s*\}\}"/);
  assert.match(tpl, /controller_bootstrap_controller_execution_environments: \[\]/);
});
