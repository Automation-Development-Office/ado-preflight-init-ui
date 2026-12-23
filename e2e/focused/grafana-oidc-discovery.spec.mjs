/**
 * Grafana OIDC reuses saved Keycloak configuration and the shared discovery API.
 * Focused harness only. Never touches 8080/8099, a real cluster, or a real Keycloak.
 */
import { test, expect } from '@playwright/test';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { startFocusedHarness } from './focusedHarness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const REALM = 'rhdev';
const ADMIN_PASSWORD = 'CANARY-e2e-grafana-kc-admin';
const CLIENT_SECRET = 'CANARY-e2e-grafana-client-secret';
const shots = (name) => ({ path: `test-results/focused/${name}.png`, fullPage: true });

const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'grafana-oidc-e2e-cert-'));
const openssl = spawnSync('openssl', [
  'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1',
  '-addext', 'subjectAltName=IP:127.0.0.1',
  '-keyout', path.join(certDir, 'key.pem'), '-out', path.join(certDir, 'cert.pem')
], { encoding: 'utf8' });
const haveCert = openssl.status === 0;
const certPem = haveCert ? fs.readFileSync(path.join(certDir, 'cert.pem'), 'utf8') : '';
const { publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const SPKI = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

let harness;
let fake;
let keycloakPort;
let tmp;
const requests = [];

test.beforeAll(async () => {
  test.skip(!haveCert, 'openssl is not available');
  if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
    throw new Error('dist/ missing — run npm run build first');
  }
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'grafana-oidc-e2e-'));
  keycloakPort = await freePort();
  fake = https.createServer({ key: fs.readFileSync(path.join(certDir, 'key.pem')), cert: certPem }, (req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url });
      const send = (status, json) => {
        res.statusCode = status;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(json));
      };
      const pathname = req.url.split('?')[0];
      const base = `https://127.0.0.1:${keycloakPort}/realms/${REALM}`;
      if (pathname === `/realms/${REALM}/.well-known/openid-configuration`) {
        return send(200, {
          issuer: base,
          authorization_endpoint: `${base}/protocol/openid-connect/auth`,
          token_endpoint: `${base}/protocol/openid-connect/token`,
          jwks_uri: `${base}/protocol/openid-connect/certs`
        });
      }
      if (pathname === `/realms/${REALM}`) return send(200, { realm: REALM, public_key: SPKI });
      if (pathname === `/realms/${REALM}/protocol/openid-connect/certs`) {
        return send(200, { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'RS256' }] });
      }
      if (pathname === '/realms/master/protocol/openid-connect/token') {
        const form = new URLSearchParams(body);
        if (form.get('password') === ADMIN_PASSWORD) {
          return send(200, { access_token: 'e2e-signed-in-token', token_type: 'Bearer' });
        }
        return send(401, { error: 'invalid_grant' });
      }
      if (pathname.startsWith('/admin/') && req.headers.authorization !== 'Bearer e2e-signed-in-token') {
        return send(401, {});
      }
      if (pathname === `/admin/realms/${REALM}/clients`) {
        return send(200, [{
          id: 'c0ffee00-aaaa-bbbb-cccc-444455556666',
          clientId: 'grafana-client',
          name: 'Grafana',
          enabled: true,
          protocol: 'openid-connect',
          publicClient: false,
          standardFlowEnabled: true,
          clientAuthenticatorType: 'client-secret',
          redirectUris: ['https://grafana.apps.example.test/login/generic_oauth']
        }]);
      }
      if (pathname === `/admin/realms/${REALM}/clients/c0ffee00-aaaa-bbbb-cccc-444455556666/client-secret`) {
        if (req.method !== 'GET') return send(405, {});
        return send(200, { type: 'secret', value: CLIENT_SECRET });
      }
      if (pathname === `/admin/realms/${REALM}/clients/c0ffee00-aaaa-bbbb-cccc-444455556666/protocol-mappers/models`) {
        return send(200, []);
      }
      if (pathname === `/admin/realms/${REALM}/clients/c0ffee00-aaaa-bbbb-cccc-444455556666/default-client-scopes`) {
        return send(200, []);
      }
      if (pathname === `/admin/realms/${REALM}/clients/c0ffee00-aaaa-bbbb-cccc-444455556666/optional-client-scopes`) {
        return send(200, []);
      }
      if (pathname === `/admin/realms/${REALM}/groups`) {
        return send(200, []);
      }
      return send(404, {});
    });
  });
  await new Promise((resolve) => fake.listen(keycloakPort, '127.0.0.1', resolve));
  process.env.PREFLIGHT_KEYCLOAK_ALLOW_LOOPBACK = '1';
  process.env.PREFLIGHT_KEYCLOAK_PORTS = `${keycloakPort},443`;
  harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 300 });
});

test.afterAll(async () => {
  await harness?.stop();
  if (fake) await new Promise((resolve) => { fake.close(resolve); fake.closeAllConnections?.(); });
  fs.rmSync(certDir, { recursive: true, force: true });
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  delete process.env.PREFLIGHT_KEYCLOAK_ALLOW_LOOPBACK;
  delete process.env.PREFLIGHT_KEYCLOAK_PORTS;
});

test.beforeEach(async () => {
  requests.length = 0;
  await harness.control('reset');
});

function writeForm(name) {
  const form = {
    environment: 'DEV',
    domain: 'example.test',
    deployment_mode: 'connected',
    components: ['openshift'],
    component_apps: { openshift: ['grafana'], rhel: [], patching: [], aws: [], provision: [], satellite: [] },
    component_options: { grafana: ['oidc'] },
    component_config: {
      grafana: {
        hostname: 'grafana.apps.example.test',
        admin_password: 'grafana-admin',
        oidc: {
          enabled: true,
          keycloak_mode: 'configured',
          client_id: 'grafana-client',
          retrieve_client_secret: false,
          skip_tls_verify: true,
          verify_ssl: false
        }
      },
      rhbk: {
        hostname: `127.0.0.1:${keycloakPort}`,
        realm: REALM,
        admin_user: 'admin',
        admin_password: ADMIN_PASSWORD,
        skip_tls_verify: true
      }
    },
    aap: {
      enabled: false,
      vault_password: 'CANARY-grafana-vault',
      hostname: 'https://127.0.0.1:9',
      organization: 'DEV'
    },
    git: { auto_push: false, vars_only: false, branch: 'main' },
    openshift: {
      api_host: 'https://api.example.test:6443',
      token: 'CANARY-grafana-ocp',
      apps_domain: 'apps.example.test',
      skip_tls_verify: true
    },
    vault: { encrypt: true }
  };
  const file = path.join(tmp, name);
  fs.writeFileSync(file, JSON.stringify(form));
  return file;
}

async function importForm(page, file) {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible({ timeout: 30_000 });
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(file);
  await page.getByText('Environment & Platform Selection', { exact: true }).first().click();
  await expect(page.locator('input[value="DEV"]')).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
}

async function openGrafanaOidc(page) {
  await page.getByText('Components & Profiles', { exact: true }).first().click();
  const box = page.locator('#step4-row-app-grafana');
  if (await box.count() === 0) {
    await page.getByRole('button', { name: /All Components|Explore Components/i }).first().click();
    const search = page.getByPlaceholder(/Search components/i);
    if (await search.isVisible().catch(() => false)) await search.fill('grafana');
  }
  await expect(page.locator('#step4-row-app-grafana')).toBeVisible({ timeout: 15_000 });
  if (!(await page.locator('#step4-row-app-grafana').isChecked())) {
    await page.locator('#step4-row-app-grafana').check();
  }
  const row = page.locator('.ado-step4-row').filter({ has: page.locator('#step4-row-app-grafana') });
  await row.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByText('Grafana Options', { exact: true })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('tab', { name: /OIDC Auth/i }).click();
  await expect(page.getByTestId('grafana-oidc-panel')).toBeVisible();
}

test('Grafana OIDC inherits saved Keycloak without selecting RHBK and discovers the client', async ({ page }) => {
  await importForm(page, writeForm('grafana-oidc.json'));
  await openGrafanaOidc(page);

  await expect(page.getByTestId('grafana-oidc-mode-configured')).toHaveCount(0);
  await expect(page.getByTestId('grafana-oidc-retrieve-secret')).toHaveCount(0);
  await expect(page.getByTestId('grafana-oidc-inherited')).toContainText('Saved RHBK values are filled in and stay editable');
  await expect(page.getByTestId('grafana-oidc-keycloak-url')).toHaveValue(new RegExp(`127\\.0\\.0\\.1:${keycloakPort}`));
  await expect(page.getByTestId('grafana-oidc-keycloak-url')).toBeEditable();
  await expect(page.getByTestId('grafana-oidc-realm')).toHaveValue(REALM);
  await expect(page.getByTestId('grafana-oidc-realm')).toBeEditable();
  await expect(page.locator('#step4-row-app-rhbk')).toHaveCount(0);

  await page.getByTestId('grafana-oidc-test-connection').click();
  await expect(page.getByTestId('grafana-oidc-connection-status')).toContainText(/Connected|verified|success/i, { timeout: 20_000 });

  await page.getByTestId('grafana-oidc-discover-clients').click();
  await expect(page.getByTestId('grafana-oidc-discovery-result')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('grafana-oidc-use-client-grafana-client')).toBeVisible();
  expect(requests.some((row) => row.url.includes('/client-secret'))).toBe(false);

  await page.getByTestId('grafana-oidc-use-client-grafana-client').click();
  await expect(page.getByTestId('grafana-oidc-client-id')).toHaveValue('grafana-client');
  await expect(page.getByTestId('grafana-oidc-issuer')).toHaveValue(`https://127.0.0.1:${keycloakPort}/realms/${REALM}`);
  await expect(page.getByTestId('grafana-oidc-client-secret')).toHaveValue(CLIENT_SECRET, { timeout: 20_000 });
  await expect(page.getByTestId('grafana-oidc-redirect-check')).toHaveAttribute('data-status', 'pass');
  await expect(page.getByTestId('grafana-oidc-groups-scope')).toHaveAttribute('data-assigned', 'no');
  await expect(page.getByTestId('grafana-oidc-groups-scope')).toContainText(/requires groups/i);
  await expect(page.getByTestId('grafana-oidc-attach-groups-scope')).not.toBeChecked();
  await expect(page.getByTestId('grafana-oidc-discovery-result')).not.toContainText(CLIENT_SECRET);
  await expect(page.getByTestId('grafana-oidc-discovery-result')).not.toContainText(ADMIN_PASSWORD);
  expect(requests.some((row) => row.method === 'GET' && row.url.includes('/client-secret'))).toBe(true);
  expect(requests.some((row) => row.method !== 'GET' && row.method !== 'POST' && row.url.includes('/admin/'))).toBe(false);
  expect(requests.some((row) => row.method === 'PUT' || row.method === 'PATCH')).toBe(false);

  await page.getByTestId('grafana-oidc-client-id').fill('grafana-client-changed');
  await expect(page.getByTestId('grafana-oidc-discovery-result')).toHaveCount(0);
  await page.screenshot(shots('grafana-oidc-discovery'));
});

test('Using AAP still fills saved Keycloak and keeps the fields editable', async ({ page }) => {
  const file = writeForm('grafana-oidc-aap.json');
  const form = JSON.parse(fs.readFileSync(file, 'utf8'));
  form.aap.enabled = true;
  form.aap.hostname = 'https://aap.example.test';
  form.aap.organization = 'DEV';
  fs.writeFileSync(file, JSON.stringify(form));
  await importForm(page, file);
  await openGrafanaOidc(page);
  await expect(page.getByTestId('grafana-oidc-keycloak-url')).toBeEditable();
  await expect(page.getByTestId('grafana-oidc-realm')).toHaveValue(REALM);
  await expect(page.getByTestId('grafana-oidc-realm')).toBeEditable();
  await expect(page.getByTestId('grafana-oidc-test-connection')).toBeEnabled();
  await expect(page.getByTestId('grafana-oidc-discover-clients')).toBeEnabled();
});

test('live leftover issuer keeps Keycloak fields editable and explains a missing realm', async ({ page }) => {
  const file = writeForm('grafana-oidc-live-shape.json');
  const form = JSON.parse(fs.readFileSync(file, 'utf8'));
  delete form.component_config.rhbk;
  form.aap.enabled = false;
  form.component_config.grafana.oidc = {
    enabled: true,
    client_id: 'grafana',
    client_secret: 'pasted-secret',
    issuer: 'https://keycloak.apps.example.test/',
    issuer_manual: true,
    fetch_secret_from_rhbk: true
  };
  fs.writeFileSync(file, JSON.stringify(form));
  await importForm(page, file);
  await openGrafanaOidc(page);
  await expect(page.getByTestId('grafana-oidc-mode-configured')).toHaveCount(0);
  await expect(page.getByTestId('grafana-oidc-keycloak-url')).toBeEditable();
  await expect(page.getByTestId('grafana-oidc-realm')).toBeEditable();
  await expect(page.getByTestId('grafana-oidc-realm')).toHaveValue('');
  await expect(page.getByTestId('grafana-oidc-keycloak-url')).toHaveValue(/keycloak\.apps\.example\.test/);
  await page.getByTestId('grafana-oidc-discover-clients').click();
  await expect(page.getByTestId('grafana-oidc-problem')).toContainText(/Realm/);
  await page.getByTestId('grafana-oidc-realm').fill('rhdev');
  await expect(page.getByTestId('grafana-oidc-realm')).toHaveValue('rhdev');
});

test('manual Grafana OIDC keeps paste fields without requiring discovery', async ({ page }) => {
  const file = writeForm('grafana-oidc-manual.json');
  const form = JSON.parse(fs.readFileSync(file, 'utf8'));
  delete form.component_config.rhbk;
  form.component_config.grafana.oidc = {
    enabled: true,
    client_id: 'grafana-client',
    issuer: 'https://sso.corp.example.test/realms/corp',
    issuer_manual: true,
    client_secret: 'pasted-secret',
    client_secret_manual: true
  };
  fs.writeFileSync(file, JSON.stringify(form));
  await importForm(page, file);
  await openGrafanaOidc(page);
  await expect(page.getByTestId('grafana-oidc-discover-clients')).toBeVisible();
  await expect(page.getByTestId('grafana-oidc-issuer')).toHaveValue('https://sso.corp.example.test/realms/corp');
  await expect(page.getByTestId('grafana-oidc-client-secret')).toHaveValue('pasted-secret');
  await expect(page.getByTestId('grafana-oidc-attach-groups-scope')).not.toBeChecked();
});
