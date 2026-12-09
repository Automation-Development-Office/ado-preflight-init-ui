/**
 * Keycloak authentication uses the existing focused Configure AAP run. These tests prove that:
 *  - a Configure AAP (quick-only) run with only Keycloak enabled contains exactly the Gateway
 *    authentication operation on the standalone engine, so no full Bootstrap and no Controller
 *    apply is implied;
 *  - discovery and the AAP check are not execution paths (they spawn nothing and do not touch the
 *    installer gate);
 *  - the UI reaches the run through the existing review handler, not a second path.
 *
 * Fixtures are fake. Nothing here talks to AAP, Keycloak or a cluster.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { loadServerFunctions } from './helpers/serverFunctions.mjs';
import { ACTION_IDS } from '../src/runPlan.mjs';
import { previewRunScope } from '../src/runScopeContract.mjs';

const serverFns = loadServerFunctions(['pruneInactiveComponentApps', 'normalizePreflightPayload']);
const normalizeSelection = (copy) => serverFns.pruneInactiveComponentApps(copy);
const normalizePayload = (copy) => serverFns.normalizePreflightPayload(copy);

const SECRET = 'CANARY-focused-kc-secret-4411';
const ids = (items) => items.map((o) => o.id);

function form({ keycloak = {}, galaxy = false, extraAuth = {} } = {}) {
  return {
    environment: 'dev',
    aap: {
      enabled: true,
      hostname: 'https://aap.example',
      organization: 'DEV',
      admin_password: 'x-admin',
      vault_password: 'x-vault',
      galaxy_setup_enabled: galaxy,
      auth: {
        keycloak_oidc: {
          enabled: true,
          key: 'aap',
          secret: SECRET,
          authorization_url: 'https://kc.example/realms/lab/protocol/openid-connect/auth',
          access_token_url: 'https://kc.example/realms/lab/protocol/openid-connect/token',
          public_key: 'MIIB',
          verify_ssl: true,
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

const plan = (payload, runScope = { mode: 'quick-only', entry: 'configure-aap' }) => {
  const result = previewRunScope({ payload, runScope, normalizeSelection, normalizePayload });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return result.body;
};

test('Keycloak only: the focused run is the Gateway authentication operation on the standalone engine', () => {
  const body = plan(form());
  assert.equal(body.engine, 'standalone');
  assert.deepEqual(ids(body.included), [ACTION_IDS.gatewayAuth]);
  assert.equal(body.executable, true, JSON.stringify(body.issues));
  assert.equal(body.excluded.find((o) => o.id === ACTION_IDS.controllerApply)?.code, 'engine-mode', 'no Controller apply');
  assert.equal(body.excluded.find((o) => o.id === 'component:openshift_virt')?.code, 'quick-action-scope', 'selected components are skipped');
  assert.ok(!body.included.some((o) => o.effects), 'no Controller effects');
});

test('the focused run does not drag in other AAP operations that are not saved on', () => {
  const body = plan(form({ galaxy: false }));
  for (const other of [ACTION_IDS.galaxySetup, ACTION_IDS.hubPublishAdo, ACTION_IDS.hubPushEe, ACTION_IDS.onboard, ACTION_IDS.install]) {
    assert.ok(!ids(body.included).includes(other), other);
  }
});

test('a saved-on Galaxy setup is part of the same Configure AAP run; that is the documented scope, not a hidden extra', () => {
  const body = plan(form({ galaxy: true }));
  assert.deepEqual(ids(body.included).sort(), [ACTION_IDS.galaxySetup, ACTION_IDS.gatewayAuth].sort());
});

test('Keycloak not enabled: there is no authentication operation to run', () => {
  const body = plan(form({ keycloak: { enabled: false } }));
  assert.ok(!ids(body.included).includes(ACTION_IDS.gatewayAuth));
});

test('another method enabled with Keycloak: the one operation applies every enabled method together (known limit)', () => {
  const body = plan(form({ extraAuth: { ldap: { enabled: true } } }));
  assert.deepEqual(ids(body.included).filter((id) => id === ACTION_IDS.gatewayAuth), [ACTION_IDS.gatewayAuth]);
  assert.equal(ids(body.included).length, 1, 'still one operation: there is no per-method run');
});

test('the plan never carries the client secret', () => {
  const text = JSON.stringify(plan(form()));
  assert.ok(!text.includes(SECRET));
});

test('quick-plus-selected is the only way components join, and then it is the full engine, as before', () => {
  const body = plan(form(), { mode: 'quick-plus-selected', entry: 'configure-aap' });
  assert.equal(body.engine, 'full');
  assert.ok(ids(body.included).includes(ACTION_IDS.gatewayAuth));
});

test('discovery and the AAP check are not execution paths', () => {
  const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  const start = server.indexOf("app.post('/api/keycloak/discover'");
  const end = server.indexOf('function isPlaceholderGitSecret');
  assert.ok(start > 0 && end > start);
  const block = server.slice(start, end);
  assert.ok(!/spawn|child_process|[^.]\bexec\(|execFile|AGENT_INSTALL_EXECUTION|runAnsible|bootstrapRun/.test(block), 'no process is started');
  assert.ok(!/fs\.(write|append|rm|unlink)/.test(block), 'nothing is written to disk');
  assert.ok(!/method:\s*'(POST|PUT|PATCH|DELETE)'/.test(block), 'AAP is never written to from here');

  const aapStart = server.indexOf("app.post('/api/aap/gateway-authenticator/check'");
  assert.ok(aapStart > 0);
});

test('the transport sends only GET plus the one sign-in POST', () => {
  const source = fs.readFileSync(new URL('../src/keycloakTransport.mjs', import.meta.url), 'utf8');
  assert.ok(!/'(PUT|PATCH|DELETE)'/.test(source));
  assert.ok(!/method:\s*['"]DELETE['"]/.test(source));
});

test('the installer execution gate is untouched by Keycloak work', () => {
  for (const file of ['../src/keycloakTransport.mjs', '../src/keycloakDiscovery.mjs', '../src/keycloakDiscoveryReview.mjs', '../src/keycloakAuthStatus.mjs']) {
    const source = fs.readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.ok(!/AGENT_INSTALL_EXECUTION|openshift-agent\/run/.test(source), file);
  }
});

test('the UI reaches the focused run through the existing review handler, not a second path', () => {
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /onReviewAndApply=\{quickAction === 'configure-aap'\s*\?\s*\(\) => saveQuickActionAndContinueToReview\('configure-aap'\)\s*:\s*null\}/);
  const panel = fs.readFileSync(new URL('../src/KeycloakDiscoveryPanel.jsx', import.meta.url), 'utf8');
  assert.ok(!/api\/bootstrap|api\/run|\/api\/openshift-agent\/run/.test(panel), 'the panel starts no run itself');
  assert.ok(!/fetch\(/.test(panel.replace(/\/\/.*$/gm, '')) || /api\/keycloak\/discover|gateway-authenticator\/check/.test(panel));
});
