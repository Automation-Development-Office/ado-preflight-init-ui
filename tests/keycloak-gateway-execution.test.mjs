/**
 * Keycloak K1.1: TLS behaviour and the focused Gateway authentication run, by source inspection and
 * mocked execution only. Nothing here talks to AAP, Keycloak, a cluster or Ansible.
 *
 * The one piece of collection code that is executed is the Python that infra.ado's
 * generate_gateway_auth.yml embeds. It is lifted from the sibling `ado` checkout (read only),
 * given two temp paths, and run on fake input, exactly as the play would. That is the only way to
 * know what the collection really does with `verify_ssl`. If the checkout or PyYAML is missing,
 * those tests skip and say why.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { loadServerFunctions } from './helpers/serverFunctions.mjs';
import { ACTION_IDS } from '../src/runPlan.mjs';
import { previewRunScope, resolveScopedPlan } from '../src/runScopeContract.mjs';
import { GATEWAY_TLS_MODE, gatewayTlsIsSkipped, gatewayTlsMode, gatewayTlsSummary } from '../src/keycloakGatewayTls.mjs';
import { buildTlsOverview, applyGlobalSkipTls } from '../src/tlsOverview.mjs';
import { assessGatewayAuthOutcome } from '../src/gatewayAuthRunOutcome.mjs';
import { redactSecretsForLog } from '../log-redact.js';

const serverFns = loadServerFunctions(['pruneInactiveComponentApps', 'normalizePreflightPayload']);
const normalizeSelection = (copy) => serverFns.pruneInactiveComponentApps(copy);
const normalizePayload = (copy) => serverFns.normalizePreflightPayload(copy);

const SECRET = 'CANARY-fake-gateway-secret-7781';
const ids = (items) => items.map((o) => o.id);

function form({ keycloak = {}, extraAuth = {}, onboard = null, galaxy = false } = {}) {
  return {
    environment: 'dev',
    aap: {
      enabled: true,
      hostname: 'https://aap.example',
      organization: 'DEV',
      admin_username: 'admin',
      admin_password: 'x-admin',
      vault_password: 'x-vault',
      galaxy_setup_enabled: galaxy,
      ...(onboard ? { onboard } : {}),
      auth: {
        keycloak_oidc: {
          enabled: true,
          name: 'Keycloak OIDC',
          slug: 'keycloak-oidc',
          key: 'aap',
          secret: SECRET,
          authorization_url: 'https://kc.example/realms/lab/protocol/openid-connect/auth',
          access_token_url: 'https://kc.example/realms/lab/protocol/openid-connect/token',
          public_key: 'MIIB',
          groups_claim: 'groups',
          verify_ssl: true,
          superuser_groups: 'aap-admins',
          organization_maps: [{ organization: 'DEV', groups: 'aap-dev', role: 'Organization Member' }],
          ...keycloak
        },
        ...extraAuth
      }
    },
    openshift: { api_host: 'https://api.ocp.example:6443', token: 'x-ocp' },
    git: { auto_push: true, vars_only: false, branch: 'main', token: 'x-git' },
    components: ['provision'],
    component_apps: { provision: ['openshift_virt'], openshift: [], rhel: [], patching: [], aws: [], satellite: [] },
    component_options: {},
    component_config: { openshift_virt: { vm_name: 'web-01' } }
  };
}

const scope = { mode: 'quick-only', entry: 'configure-aap' };
const plan = (payload) => {
  const result = previewRunScope({ payload, runScope: scope, normalizeSelection, normalizePayload });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return result.body;
};
/** The payload exactly as it would be written to the preflight JSON for the focused run. */
const preparedPayload = (payload) => {
  const resolved = resolveScopedPlan({ payload, runScope: scope, normalizeSelection, normalizePayload });
  assert.equal(resolved.ok, true);
  assert.ok(resolved.plan.preparedPayload, 'a prepared payload exists');
  return resolved.plan.preparedPayload;
};

/* ============================================================ TLS: naming the cases */

test('TLS: the four cases are named exactly as the collection reads them ("is not True" means skip)', () => {
  assert.equal(gatewayTlsMode(true), GATEWAY_TLS_MODE.verify);
  assert.equal(gatewayTlsMode(false), GATEWAY_TLS_MODE.skip);
  assert.equal(gatewayTlsMode(undefined), GATEWAY_TLS_MODE.legacySkip);
  assert.equal(gatewayTlsMode(null), GATEWAY_TLS_MODE.legacySkip);
  for (const odd of ['true', 'false', 'yes', 1, 0, {}, []]) assert.equal(gatewayTlsMode(odd), GATEWAY_TLS_MODE.unrecognized, String(odd));
  assert.equal(gatewayTlsIsSkipped(true), false);
  for (const skipped of [false, undefined, null, 'true', 1, 'yes']) assert.equal(gatewayTlsIsSkipped(skipped), true, String(skipped));
});

test('TLS: the summary never carries the value and names the legacy case', () => {
  assert.match(gatewayTlsSummary(true), /verification on/);
  assert.match(gatewayTlsSummary(false), /off \(chosen\)/);
  assert.match(gatewayTlsSummary(undefined), /not set in the saved configuration/);
  assert.match(gatewayTlsSummary('CANARY-odd-value'), /not true or false/);
  assert.ok(!gatewayTlsSummary('CANARY-odd-value').includes('CANARY-odd-value'));
});

test('TLS: the form default verifies; a saved or imported configuration without the value keeps meaning "skip"', () => {
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  // New configuration: verify.
  assert.match(app, /New configurations verify Keycloak's certificate[\s\S]{0,200}verify_ssl: true,/);
  // Import / saved: a missing value is turned into an explicit false, never into true.
  assert.match(app, /normalizedInput\.aap\.auth\.keycloak_oidc\.verify_ssl === undefined\) \{\s*merged\.aap\.auth\.keycloak_oidc\.verify_ssl = false;/);
  assert.match(app, /if \(merged\.aap\.auth\.keycloak_oidc\.verify_ssl === undefined\) \{\s*merged\.aap\.auth\.keycloak_oidc\.verify_ssl = false;/);
  // Nothing in the UI rewrites an existing explicit value on load.
  assert.ok(!/keycloak_oidc\.verify_ssl = true/.test(app), 'no code sets verification on behind the user');
});

test('TLS: the Step 1 overview and the review both show a missing value as skipped, and say it is legacy', () => {
  const legacy = { aap: { auth: { keycloak_oidc: { enabled: true } } } };
  const row = buildTlsOverview(legacy).rows.find((r) => r.id === 'keycloak_gateway');
  assert.equal(row.skipVerify, true, 'a missing value is skip, as the collection reads it');
  assert.equal(row.legacyDefault, true);
  const chosen = buildTlsOverview({ aap: { auth: { keycloak_oidc: { enabled: true, verify_ssl: false } } } }).rows.find((r) => r.id === 'keycloak_gateway');
  assert.equal(chosen.skipVerify, true);
  assert.equal(chosen.legacyDefault, false);
  const verified = buildTlsOverview({ aap: { auth: { keycloak_oidc: { enabled: true, verify_ssl: true } } } }).rows.find((r) => r.id === 'keycloak_gateway');
  assert.equal(verified.skipVerify, false);
  // The global shortcut still writes explicit booleans and does not touch a disabled block.
  const next = applyGlobalSkipTls({ aap: { auth: { keycloak_oidc: { enabled: true } } }, git: {}, openshift: {}, tls_preferences: {} }, false);
  assert.equal(next.aap.auth.keycloak_oidc.verify_ssl, true);
});

/* ============================================================ TLS: the plan says it */

test('plan: verification on produces no TLS conflict', () => {
  const body = plan(form({ keycloak: { verify_ssl: true } }));
  assert.ok(!body.conflicts.some((c) => c.code === 'keycloak-gateway-tls-off'));
});

test('plan: verification off, missing or unrecognized each produce a warning that names the cause and the edit', () => {
  const cases = [
    [false, /chosen in the saved configuration/],
    [undefined, /no TLS verification setting/],
    ['true', /not true or false/]
  ];
  for (const [value, message] of cases) {
    const keycloak = value === undefined ? { verify_ssl: undefined } : { verify_ssl: value };
    const payload = form({ keycloak });
    if (value === undefined) delete payload.aap.auth.keycloak_oidc.verify_ssl;
    const body = plan(payload);
    const conflict = body.conflicts.find((c) => c.code === 'keycloak-gateway-tls-off');
    assert.ok(conflict, String(value));
    assert.equal(conflict.severity, 'warning');
    assert.match(conflict.message, message, String(value));
    assert.match(conflict.message, /VERIFY_SSL: false/);
    assert.deepEqual(conflict.edit, { workspace: 'configure-aap', tab: 'auth', field: 'aap.auth.keycloak_oidc.verify_ssl' });
    assert.deepEqual(conflict.operations, [ACTION_IDS.gatewayAuth]);
    assert.equal(body.executable, true, 'a warning does not block the run');
    assert.ok(!JSON.stringify(body).includes('CANARY-odd'), 'no value is quoted');
  }
});

test('plan: the saved verify_ssl is never changed by the plan, only reported', () => {
  const payload = form({ keycloak: { verify_ssl: false } });
  const before = JSON.stringify(payload);
  plan(payload);
  assert.equal(JSON.stringify(payload), before, 'the input configuration is untouched');
  const legacy = form();
  delete legacy.aap.auth.keycloak_oidc.verify_ssl;
  const prepared = preparedPayload(legacy);
  assert.ok(!('verify_ssl' in prepared.aap.auth.keycloak_oidc) || prepared.aap.auth.keycloak_oidc.verify_ssl === undefined,
    'the run copy does not invent a value either: the collection default (skip) applies, and the plan says so');
});

test('plan: a Keycloak that is switched off has no TLS conflict and no authentication operation', () => {
  const body = plan(form({ keycloak: { enabled: false, verify_ssl: false } }));
  assert.ok(!ids(body.included).includes(ACTION_IDS.gatewayAuth));
  assert.ok(!body.conflicts.some((c) => c.code === 'keycloak-gateway-tls-off'));
});

/* ============================================================ focused run: scope and variables */

test('focused run: the operation is executable on the standalone engine and carries no Controller work', () => {
  const body = plan(form());
  assert.equal(body.engine, 'standalone');
  assert.equal(body.executable, true, JSON.stringify(body.issues));
  assert.deepEqual(ids(body.included), [ACTION_IDS.gatewayAuth]);
  assert.equal(body.excluded.find((o) => o.id === ACTION_IDS.controllerApply)?.code, 'engine-mode');
});

test('focused run: the prepared payload is what the collection reads: Keycloak on, standalone flags written', () => {
  const prepared = preparedPayload(form());
  assert.equal(prepared.aap.auth.keycloak_oidc.enabled, true);
  assert.equal(prepared.aap.standalone_run, true);
  assert.equal(prepared.aap.hub_update_collection_only, true);
  assert.equal(prepared.aap.auth.keycloak_oidc.secret, SECRET, 'the secret reaches the run copy (and only there)');
});

test('focused run: other enabled methods are applied together, and the plan says so (not hidden)', () => {
  const body = plan(form({ extraAuth: { ldap: { enabled: true, server_uri: 'ldaps://ldap.example', bind_dn: 'cn=x', bind_password: 'x' } } }));
  const conflict = body.conflicts.find((c) => c.code === 'gateway-auth-applies-all-enabled-methods');
  assert.ok(conflict);
  assert.equal(conflict.severity, 'info');
  assert.match(conflict.message, /keycloak_oidc, ldap/);
  assert.match(conflict.message, /no run for a single method/);
  assert.ok(!plan(form()).conflicts.some((c) => c.code === 'gateway-auth-applies-all-enabled-methods'), 'Keycloak alone: nothing to warn about');
});

test('focused run: a method that is switched off is removed from the run copy, so it cannot be applied', () => {
  const payload = form({ extraAuth: { ldap: { enabled: false, server_uri: 'ldaps://ldap.example' }, keycloak_saml: { enabled: false } } });
  const prepared = preparedPayload(payload);
  assert.deepEqual(Object.keys(prepared.aap.auth), ['keycloak_oidc'], 'disabled methods are stripped by server normalization');
});

test('focused run: onboard tenants do not leak into a run that does not include onboarding', () => {
  const onboard = {
    enabled: false,
    keycloak: { admin_password: 'x', create_groups: true },
    tenants: [{ organization: 'TEN', enabled: true, admin_groups: 'ten-admin', developer_groups: 'ten-dev' }]
  };
  const prepared = preparedPayload(form({ onboard }));
  assert.equal(prepared.aap.onboard, undefined, 'server normalization drops onboarding that is not requested; no maps, no Keycloak groups');
});

test('focused run: the Galaxy and onboarding actions that ARE saved on run in the same Configure AAP run, and are listed', () => {
  const onboard = {
    enabled: true,
    keycloak: { admin_password: 'x', create_groups: true },
    tenants: [{ organization: 'TEN', enabled: true, admin_groups: 'ten-admin', developer_groups: 'ten-dev' }]
  };
  const body = plan(form({ onboard, galaxy: true }));
  assert.deepEqual(ids(body.included).sort(), [ACTION_IDS.galaxySetup, ACTION_IDS.gatewayAuth, ACTION_IDS.onboard].sort());
});

/* ============================================================ the collection, executed on fake input */

const COLLECTION = path.resolve(new URL('../../ado', import.meta.url).pathname);
const GENERATE = path.join(COLLECTION, 'roles/bootstrap_generate_env_vars/tasks/generate_gateway_auth.yml');
const APPLY = path.join(COLLECTION, 'roles/bootstrap_controller/tasks/apply_gateway_auth.yml');
const APPLY_25 = path.join(COLLECTION, 'roles/bootstrap_controller/tasks/apply_aap_25_plus.yml');
const AAP_TASKS = path.join(COLLECTION, 'roles/bootstrap_controller/tasks/aap.yml');
const haveCollection = fs.existsSync(GENERATE) && fs.existsSync(APPLY) && fs.existsSync(APPLY_25) && fs.existsSync(AAP_TASKS);
const pyYaml = spawnSync('python3', ['-c', 'import yaml'], { encoding: 'utf8' });
const canRunPython = haveCollection && pyYaml.status === 0;
const skipReason = !haveCollection ? 'sibling ado checkout not present' : 'python3 PyYAML not available';

/** The embedded Python of generate_gateway_auth.yml, with its two Jinja placeholders filled in. */
function runGenerator(preflight) {
  const yaml = fs.readFileSync(GENERATE, 'utf8');
  const start = yaml.indexOf("python3 <<'PYCODE'\n") + "python3 <<'PYCODE'\n".length;
  const end = yaml.indexOf('\n    PYCODE', start);
  const python = yaml.slice(start, end).split('\n').map((line) => line.replace(/^ {4}/, '')).join('\n');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gw-auth-'));
  const envDir = path.join(dir, 'env');
  fs.mkdirSync(envDir);
  const preflightPath = path.join(dir, 'preflight.json');
  fs.writeFileSync(preflightPath, JSON.stringify(preflight));
  const code = python
    .replace('{{ bootstrap_generate_env_vars_env_dir }}', envDir)
    .replace("{{ preflight_json | default('', true) }}", preflightPath);
  assert.ok(!/\{\{/.test(code), 'no unfilled template placeholder is left in the lifted code');
  const run = spawnSync('python3', ['-c', code], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const out = fs.readFileSync(path.join(envDir, 'vault_gateway_auth.yml'), 'utf8');
  const parsed = JSON.parse(spawnSync('python3', ['-c', 'import sys,yaml,json;print(json.dumps(yaml.safe_load(sys.stdin.read())))'], { input: out, encoding: 'utf8' }).stdout);
  const vaultFile = path.join(envDir, 'aap_vault.yml');
  const vault = fs.existsSync(vaultFile)
    ? JSON.parse(spawnSync('python3', ['-c', 'import sys,yaml,json;print(json.dumps(yaml.safe_load(sys.stdin.read())))'], { input: fs.readFileSync(vaultFile, 'utf8'), encoding: 'utf8' }).stdout)
    : {};
  fs.rmSync(dir, { recursive: true, force: true });
  return { out: parsed, vault };
}

test('collection: VERIFY_SSL false is written for anything that is not the boolean true', { skip: !canRunPython && skipReason }, () => {
  for (const value of [false, undefined, null, 'true', 'false', 1, 0, 'yes']) {
    const payload = preparedPayload(form({ keycloak: { verify_ssl: value } }));
    if (value === undefined) delete payload.aap.auth.keycloak_oidc.verify_ssl;
    const { out } = runGenerator(payload);
    const config = out.gateway_authenticators[0].configuration;
    assert.deepEqual(config.ADDITIONAL_UNVERIFIED_ARGS, { VERIFY_SSL: false }, `verify_ssl=${JSON.stringify(value)} is read as skip`);
  }
});

test('collection: only the boolean true keeps verification on (no ADDITIONAL_UNVERIFIED_ARGS)', { skip: !canRunPython && skipReason }, () => {
  const { out } = runGenerator(preparedPayload(form({ keycloak: { verify_ssl: true } })));
  assert.ok(!('ADDITIONAL_UNVERIFIED_ARGS' in out.gateway_authenticators[0].configuration));
});

test('collection: the UI default compare agrees with what the collection writes, for every value', { skip: !canRunPython && skipReason }, async () => {
  const { desiredAuthenticator } = await import('../src/keycloakAuthStatus.mjs');
  for (const value of [true, false, undefined, null, 'true', 1]) {
    const payload = preparedPayload(form({ keycloak: { verify_ssl: value } }));
    if (value === undefined) delete payload.aap.auth.keycloak_oidc.verify_ssl;
    const written = runGenerator(payload).out.gateway_authenticators[0].configuration;
    const wantedVerify = desiredAuthenticator(payload.aap.auth.keycloak_oidc).configuration.VERIFY_SSL;
    const writtenVerify = written.ADDITIONAL_UNVERIFIED_ARGS?.VERIFY_SSL !== false;
    assert.equal(wantedVerify, writtenVerify, `verify_ssl=${JSON.stringify(value)}`);
  }
});

test('collection: Keycloak alone yields one authenticator, its own maps, the secret in the vault file, and the flag the apply task reads', { skip: !canRunPython && skipReason }, () => {
  const { out, vault } = runGenerator(preparedPayload(form()));
  assert.equal(out.aap_auth_configure_gateway, true);
  assert.equal(out.gateway_authenticators.length, 1);
  const [auth] = out.gateway_authenticators;
  assert.equal(auth.slug, 'keycloak-oidc');
  assert.equal(auth.type, 'ansible_base.authentication.authenticator_plugins.keycloak');
  assert.equal(auth.configuration.KEY, 'aap');
  assert.equal(auth.configuration.GROUPS_CLAIM, 'groups');
  assert.deepEqual(out.gateway_authenticator_maps.map((m) => m.map_type).sort(), ['is_superuser', 'organization']);
  assert.ok(out.gateway_authenticator_maps.every((m) => m.authenticator === 'Keycloak OIDC'));
  assert.equal(vault.vault_aap_auth_keycloak_oidc_secret, SECRET);
});

test('collection: no other authentication method is generated unless it is enabled in the run copy', { skip: !canRunPython && skipReason }, () => {
  const { out } = runGenerator(preparedPayload(form({ extraAuth: { ldap: { enabled: false, server_uri: 'ldaps://x' } } })));
  assert.deepEqual(out.gateway_authenticators.map((a) => a.slug), ['keycloak-oidc']);
  const both = runGenerator(preparedPayload(form({ extraAuth: { ldap: { enabled: true, server_uri: 'ldaps://x', bind_dn: 'cn=a', bind_password: 'x' } } })));
  assert.deepEqual(both.out.gateway_authenticators.map((a) => a.slug).sort(), ['keycloak-oidc', 'ldap'], 'the known limit, as the plan says');
});

test('collection: onboarding maps appear only when onboarding survives normalization', { skip: !canRunPython && skipReason }, () => {
  const onboard = (enabled) => ({
    enabled,
    keycloak: { admin_password: 'x', create_groups: true },
    tenants: [{ organization: 'TEN', enabled: true, admin_groups: 'ten-admin', developer_groups: 'ten-dev' }]
  });
  const off = runGenerator(preparedPayload(form({ onboard: onboard(false) })));
  assert.ok(!off.out.gateway_authenticator_maps.some((m) => /Onboard/.test(m.name)));
  const on = runGenerator(preparedPayload(form({ onboard: onboard(true) })));
  assert.ok(on.out.gateway_authenticator_maps.some((m) => /Onboard TEN Admin/.test(m.name)));
});

test('collection: with Keycloak off in the run copy there is nothing to apply', { skip: !canRunPython && skipReason }, () => {
  const payload = preparedPayload(form());
  payload.aap.auth.keycloak_oidc.enabled = false;
  const { out } = runGenerator(payload);
  assert.equal(out.aap_auth_configure_gateway, false);
  assert.deepEqual(out.gateway_authenticators, []);
});

/* ============================================================ the apply task: scope by source */

test('apply: only the two Gateway roles run, and every other dispatcher is empty', { skip: !haveCollection && skipReason }, () => {
  const source = fs.readFileSync(APPLY, 'utf8');
  assert.match(source, /gateway_configuration_dispatcher_roles:\s*\n\s*- role: gateway_authenticators\s*\n\s*var: gateway_authenticators[\s\S]*?- role: gateway_authenticator_maps\s*\n\s*var: gateway_authenticator_maps/);
  for (const dispatcher of ['hub_configuration_dispatcher_roles', 'eda_configuration_dispatcher_roles', 'controller_configuration_dispatcher_roles']) {
    assert.match(source, new RegExp(`${dispatcher}: \\[\\]`), dispatcher);
  }
  const roles = [...source.matchAll(/- role: (\w+)/g)].map((m) => m[1]);
  assert.deepEqual(roles, ['gateway_authenticators', 'gateway_authenticator_maps'], 'no Controller, Hub or EDA role is named');
});

test('apply: the task is gated on the generated flag and a non-empty authenticator list', { skip: !haveCollection && skipReason }, () => {
  const source = fs.readFileSync(APPLY, 'utf8');
  assert.match(source, /when:\s*\n\s*- aap_auth_configure_gateway \| default\(false\) \| bool\s*\n\s*- gateway_authenticators \| default\(\[\]\) \| length > 0/);
});

test('apply: the standalone run reaches it after env generation loads the whole env directory, then ends the host', { skip: !haveCollection && skipReason }, () => {
  const aap = fs.readFileSync(AAP_TASKS, 'utf8');
  assert.match(aap, /AAP \| Load split environment vars[\s\S]*?include_vars:\s*\n\s*dir:[\s\S]*?group_vars\/all\/\{\{ bootstrap_controller_effective_env \}\}/,
    'vault_gateway_auth.yml is read after generation, not at play start');
  const apply = fs.readFileSync(APPLY_25, 'utf8');
  const standalone = apply.indexOf('apply_gateway_auth.yml');
  assert.ok(standalone > 0);
  const window = apply.slice(Math.max(0, standalone - 900), standalone + 900);
  assert.match(window, /bootstrap_controller_hub_update_collection_only/);
  assert.match(apply.slice(standalone), /meta: end_host/, 'the standalone run ends after its AAP work');
});

test('apply: the standalone path creates a Controller organization only for Galaxy or an EE push, never for authentication alone', { skip: !haveCollection && skipReason }, () => {
  const apply = fs.readFileSync(APPLY_25, 'utf8');
  const start = apply.indexOf('Ensure form organization before Hub/Galaxy Controller work (hub-only)');
  assert.ok(start > 0);
  const block = apply.slice(start, start + 900);
  assert.match(block, /galaxy_setup_enabled/);
  assert.match(block, /hub_push_ee/);
  assert.ok(!/gateway/i.test(block), 'authentication is not one of the reasons an organization is touched');
});

/* ============================================================ one execution path */

test('one execution path: the focused run is the single ansible-playbook run of run-ado-scaffolding.yml', () => {
  const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  const invocations = [...server.matchAll(/ansible-playbook\s*\\\\\s*\n\s*-c local\s*\\\\\s*\n\s*-i inventory\s*\\\\\s*\n\s*run-ado-scaffolding\.yml/g)];
  assert.equal(invocations.length, 1, 'exactly one command line runs the scaffolding playbook');
  assert.equal([...server.matchAll(/run-ado-scaffolding\.yml\s*\\\\/g)].length, 1);
  // Nothing else names the authenticator roles or the apply task.
  for (const needle of ['gateway_authenticators', 'gateway_authenticator_maps', 'ansible.platform.authenticator']) {
    const count = [...server.matchAll(new RegExp(needle.replace('.', '\\.'), 'g'))].length;
    assert.ok(count <= 6, `${needle} appears only in the collection install and overlay copy steps (${count})`);
  }
  // The only server route that writes authenticator settings is the Bootstrap handler.
  assert.ok(!/app\.(post|put|patch)\('\/api\/aap\/gateway-authenticator(?!\/check)/.test(server), 'no route applies an authenticator on its own');
});

test('one execution path: the focused scope reaches the run through the existing Bootstrap endpoint only', () => {
  const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(server, /const FOCUSED_EXECUTION_ENDPOINTS = \['bootstrap'\];/);
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.ok(!/gateway-authenticator\/apply|api\/aap\/gateway-authenticator\/(?!check)/.test(app));
});

/* ============================================================ what the run reports */

const LOG_HEAD = [
  'PLAY [Generate Bootstrap Repo and Configure AAP] ***',
  'TASK [infra.automation_development_office.bootstrap_controller : AAP | Load split environment vars] ***',
  'ok: [localhost]'
].join('\n');

test('outcome: not requested says nothing', () => {
  assert.deepEqual(assessGatewayAuthOutcome({ requested: false, exitCode: 0, log: LOG_HEAD }), { outcome: 'not-requested', task: '', message: '' });
});

test('outcome: a failure in a Gateway task is named, in both loop-item and plain forms', () => {
  for (const failure of [
    'fatal: [localhost]: FAILED! => {"msg": "Failed to sync resource"}',
    'failed: [localhost] (item=Keycloak OIDC) => {"msg": "bad"}'
  ]) {
    const log = `${LOG_HEAD}\nTASK [infra.aap_configuration.gateway_authenticators : Authenticators | Configuration] ***\n${failure}\n`;
    const result = assessGatewayAuthOutcome({ requested: true, exitCode: 2, log });
    assert.equal(result.outcome, 'failed');
    assert.match(result.task, /Authenticators \| Configuration/);
    assert.match(result.message, /failed in the task/);
    assert.match(result.message, /Nothing is claimed as applied/);
  }
  const maps = `${LOG_HEAD}\nTASK [infra.aap_configuration.gateway_authenticator_maps : Authenticator Map | Configuration] ***\nfatal: [localhost]: FAILED! => {}\n`;
  assert.equal(assessGatewayAuthOutcome({ requested: true, exitCode: 2, log: maps }).outcome, 'failed');
  const apply = `${LOG_HEAD}\nTASK [infra.automation_development_office.bootstrap_controller : Gateway auth | Apply authenticators and authenticator maps] ***\nfatal: [localhost]: FAILED! => {}\n`;
  assert.equal(assessGatewayAuthOutcome({ requested: true, exitCode: 2, log: apply }).outcome, 'failed');
});

test('outcome: a failure before Gateway authentication is reported as not reached, not as a Gateway failure', () => {
  const log = `${LOG_HEAD}\nTASK [infra.automation_development_office.bootstrap_controller : AAP connectivity | Call controller ping endpoint] ***\nfatal: [localhost]: FAILED! => {"status": 401}\n`;
  const result = assessGatewayAuthOutcome({ requested: true, exitCode: 2, log });
  assert.equal(result.outcome, 'not-reached');
  assert.match(result.message, /before reaching it/);
  assert.match(result.message, /Call controller ping endpoint/);
});

test('outcome: a clean exit with the skip message is NOT reported as applied', () => {
  const log = `${LOG_HEAD}\nTASK [infra.automation_development_office.bootstrap_controller : Gateway auth | Skip when no authenticators configured] ***\nok: [localhost] => {\n    "msg": "No gateway_authenticators configured; skipping AAP Auth apply."\n}\nPLAY RECAP ***\nlocalhost : ok=9 changed=0 failed=0\n`;
  const result = assessGatewayAuthOutcome({ requested: true, exitCode: 0, log });
  assert.equal(result.outcome, 'skipped');
  assert.match(result.message, /Nothing was written to AAP, even though the run succeeded/);
});

test('outcome: a clean run that applied is "ran", with a pointer to Check in AAP and no claim about the secret', () => {
  const log = `${LOG_HEAD}\nTASK [infra.automation_development_office.bootstrap_controller : Gateway auth | Apply authenticators and authenticator maps] ***\nTASK [infra.aap_configuration.gateway_authenticators : Authenticators | Configuration] ***\nchanged: [localhost]\nPLAY RECAP ***\nlocalhost : ok=12 changed=2 failed=0\n`;
  const result = assessGatewayAuthOutcome({ requested: true, exitCode: 0, log });
  assert.equal(result.outcome, 'ran');
  assert.match(result.message, /Check in AAP/);
  assert.match(result.message, /client secret cannot be read back/);
  assert.ok(!/\bapplied\b/i.test(result.message.replace(/not claimed as applied/i, '')), 'never says "applied"');
});

test('outcome: a clean exit with no sign of the tasks is unconfirmed, never applied', () => {
  const result = assessGatewayAuthOutcome({ requested: true, exitCode: 0, log: LOG_HEAD });
  assert.equal(result.outcome, 'unconfirmed');
  assert.equal(assessGatewayAuthOutcome({ requested: true, exitCode: 0, log: '' }).outcome, 'unconfirmed');
});

test('the result is reported through the existing run result and log, and the exit code still decides status', () => {
  const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(server, /status: code === 0 \? 'complete' : 'failed'/);
  assert.match(server, /assessGatewayAuthOutcome\(\{ requested: true, exitCode: code, log: latestLog \}\)/);
  assert.match(server, /\.\.\.\(gatewayAuthOutcome\.outcome !== 'not-requested'/);
});

test('log: an Ansible failure that prints the authenticator configuration does not leak the client secret', () => {
  const failure = [
    `fatal: [localhost]: FAILED! => {"changed": false, "invocation": {"module_args": {"configuration": {"ACCESS_TOKEN_URL": "https://kc.example/token", "KEY": "aap", "SECRET": "${SECRET}", "PUBLIC_KEY": "MIIB"}}}, "msg": "bad"}`,
    `failed: [localhost] (item=x) => {'configuration': {'SECRET': '${SECRET}', 'KEY': 'aap'}}`,
    `        SECRET: ${SECRET}`
  ].join('\n');
  const redacted = redactSecretsForLog(failure);
  assert.ok(!redacted.includes(SECRET), redacted);
  assert.match(redacted, /"KEY": "aap"/, 'non-secret settings stay readable for diagnosis');
});
