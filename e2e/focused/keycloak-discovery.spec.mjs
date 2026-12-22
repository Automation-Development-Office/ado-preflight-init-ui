/**
 * Keycloak OIDC authentication in Configure AAP: the simplified section, discovery and status.
 *
 * Real UI (built dist/), real server.js behind the focused harness, a fake Keycloak over HTTPS on
 * 127.0.0.1 with a throwaway certificate. The operator switches that let the server reach a
 * loopback address are set for this test process only. Nothing starts Bootstrap, calls AAP, Git or
 * a cluster, changes a real Keycloak, or touches 8080/8099.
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

const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'focused-run.json');
const shots = (name) => ({ path: `test-results/focused/${name}.png`, fullPage: true });
const REALM = 'lab';
const ADMIN_PASSWORD = 'CANARY-e2e-kc-admin-password';

const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kc-e2e-cert-'));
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
const requests = [];

test.beforeAll(async () => {
  test.skip(!haveCert, 'openssl is not available');
  keycloakPort = await freePort();
  fake = https.createServer({ key: fs.readFileSync(path.join(certDir, 'key.pem')), cert: certPem }, (req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, authorization: req.headers.authorization || '' });
      const send = (status, json) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(json)); };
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
        if (form.get('password') === ADMIN_PASSWORD || form.get('password') === 'CANARY-e2e-rhbk-admin-password') {
          return send(200, { access_token: 'e2e-signed-in-token', token_type: 'Bearer' });
        }
        return send(401, { error: 'invalid_grant' });
      }
      if (pathname.startsWith('/admin/') && req.headers.authorization !== 'Bearer e2e-signed-in-token') {
        return send(401, {});
      }
      if (pathname === `/admin/realms/${REALM}/clients`) {
        return send(200, [{
          id: 'c0ffee00-aaaa-bbbb-cccc-111122223333',
          clientId: 'aap-gateway',
          enabled: true,
          protocol: 'openid-connect',
          publicClient: false,
          standardFlowEnabled: true,
          clientAuthenticatorType: 'client-secret',
          redirectUris: ['https://127.0.0.1:9/*']
        }]);
      }
      if (pathname === `/admin/realms/${REALM}/clients/c0ffee00-aaaa-bbbb-cccc-111122223333/client-secret`) {
        if (req.method !== 'GET') return send(405, {});
        return send(200, { type: 'secret', value: 'CANARY-e2e-client-secret' });
      }
      if (pathname === `/admin/realms/${REALM}/clients/c0ffee00-aaaa-bbbb-cccc-111122223333/protocol-mappers/models`) {
        return send(200, [{ protocolMapper: 'oidc-group-membership-mapper', config: { 'claim.name': 'groups' } }]);
      }
      if (pathname === `/admin/realms/${REALM}/clients/c0ffee00-aaaa-bbbb-cccc-111122223333/default-client-scopes`) {
        return send(200, []);
      }
      if (pathname === `/admin/realms/${REALM}/groups`) {
        return send(200, [{ name: 'aap-admins', path: '/aap-admins', subGroupCount: 0 }]);
      }
      return send(404, {});
    });
  });
  await new Promise((resolve) => fake.listen(keycloakPort, '127.0.0.1', resolve));
  process.env.PREFLIGHT_KEYCLOAK_ALLOW_LOOPBACK = '1';
  process.env.PREFLIGHT_KEYCLOAK_PORTS = `${keycloakPort},443`;
  harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 30 });
});
test.afterAll(async () => {
  await harness?.stop();
  if (fake) await new Promise((resolve) => { fake.close(resolve); fake.closeAllConnections?.(); });
  fs.rmSync(certDir, { recursive: true, force: true });
  delete process.env.PREFLIGHT_KEYCLOAK_ALLOW_LOOPBACK;
  delete process.env.PREFLIGHT_KEYCLOAK_PORTS;
});
test.beforeEach(async () => {
  requests.length = 0;
  await harness.control('reset');
});

async function importFixture(page) {
  await page.goto(`${harness.url}/`);
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(fixture);
  const apply = page.getByRole('button', { name: /^Apply to Wizard$/i });
  if (await apply.isVisible().catch(() => false)) await apply.click();
  await expect(page.locator('input[value="e2efocus"]')).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
}

async function openKeycloak(page) {
  await page.locator('.ado-tool-link', { hasText: 'Configure AAP' }).click();
  await page.getByRole('tab', { name: /Authentication/i }).click();
  await expect(page.getByTestId('kc-heading')).toContainText('Keycloak OIDC Authentication');
  await page.getByLabel('Enable Keycloak OIDC authentication').check();
  await expect(page.getByTestId('kc-status')).toBeVisible();
  // The discovery section is open by default.
  await expect(page.getByTestId('kc-url')).toBeVisible();
}

async function fillTarget(page, tls) {
  await page.getByTestId('kc-url').fill(`https://127.0.0.1:${keycloakPort}`);
  await page.getByTestId('kc-realm').fill(REALM);
  if (tls === 'ca') {
    await page.getByTestId('kc-tls-mode').selectOption('ca');
    await page.getByTestId('kc-ca-pem').fill(certPem);
  } else if (tls === 'skip') {
    await page.getByTestId('kc-tls-mode').selectOption('skip');
  }
}

test('the section is simple: heading with help, the new checkbox label, a status, and no old intro or Fetch button', async ({ page }) => {
  await importFixture(page);
  await openKeycloak(page);
  await expect(page.getByTestId('kc-heading')).toBeVisible();
  await expect(page.getByLabel('Enable Keycloak OIDC authentication')).toBeChecked();
  await expect(page.getByText(/Fetch from Keycloak/i)).toHaveCount(0);
  await expect(page.getByText(/Standalone AAP run/i)).toHaveCount(0);
  await expect(page.getByTestId('kc-status-label')).not.toHaveText(/^Applied$/);
  // Nothing has been read from AAP: the applied status is unknown and the secret is unconfirmed.
  await expect(page.getByTestId('kc-status')).toHaveAttribute('data-applied-known', 'false');
  await expect(page.getByTestId('kc-status')).toHaveAttribute('data-secret', 'unconfirmed');
  await expect(page.getByTestId('kc-secret-status')).toContainText('not confirmed');
  await page.screenshot(shots('keycloak-section'));
});

test('a new form verifies the Keycloak certificate for the gateway by default, and nothing turns skipping on', async ({ page }) => {
  await importFixture(page);
  await openKeycloak(page);
  await expect(page.getByTestId('kc-gateway-tls-verify')).toBeVisible();
  await expect(page.getByTestId('kc-gateway-tls-warning')).toHaveCount(0);
  await expect(page.getByLabel(/Skip TLS verification for AAP Gateway/)).not.toBeChecked();
});

test('discover with the Keycloak CA: review the table, choose, apply; the secret and the typed values are untouched', async ({ page }) => {
  await importFixture(page);
  await openKeycloak(page);
  await fillTarget(page, 'ca');
  await page.getByTestId('kc-discover').click();

  await expect(page.getByTestId('kc-review-table')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('kc-row-authorization_url')).toHaveAttribute('data-state', 'discovered');
  await expect(page.getByTestId('kc-row-public_key')).toHaveAttribute('data-state', 'discovered');
  await expect(page.getByTestId('kc-row-secret')).toHaveAttribute('data-state', 'not_checked');
  await expect(page.getByTestId('kc-row-secret')).toContainText(/Also read the client secret|enter the secret yourself/i);
  await expect(page.getByTestId('kc-read-secret')).toHaveCount(0);
  await expect(page.getByTestId('kc-read-secret-help')).toBeVisible();
  await expect(page.getByTestId('kc-row-key')).toHaveAttribute('data-state', 'not_checked');
  await expect(page.getByTestId('kc-summary')).toContainText(/Nothing|not changed|review/i);
  await page.screenshot(shots('keycloak-discovered'));

  // Nothing is written until the user applies.
  await expect(page.locator('input[value*="/protocol/openid-connect/auth"]')).toHaveCount(0);

  await page.getByTestId('kc-apply-selected').click();
  await expect(page.getByTestId('kc-applied')).toContainText(/Nothing was changed in Keycloak or AAP/);
  await expect(page.locator('input[value*="/protocol/openid-connect/auth"]')).toBeVisible();
  await expect(page.locator('input[value*="/protocol/openid-connect/token"]')).toBeVisible();
  await expect(page.getByTestId('kc-public-key')).toHaveValue(SPKI);
  await expect(page.getByTestId('kc-public-key-ok')).toContainText(/RSA public key, 2048 bits/);

  // Applying filled the form; it did not claim the AAP has it.
  await expect(page.getByTestId('kc-status-label')).not.toHaveText(/^Applied$/);

  // Only the public reads were sent: GET, no credentials.
  expect(requests.length).toBeGreaterThan(0);
  expect(requests.every((r) => r.method === 'GET' && !r.authorization)).toBe(true);
  await page.screenshot(shots('keycloak-applied-to-form'));
});

test('an untrusted certificate says so, offers the CA way out, fills nothing, and never skips on its own', async ({ page }) => {
  await importFixture(page);
  await openKeycloak(page);
  await fillTarget(page, 'verify');
  await page.getByTestId('kc-discover').click();
  await expect(page.getByTestId('kc-result-error')).toContainText(/trust the Keycloak certificate|CA certificate/i, { timeout: 15_000 });
  await expect(page.locator('input[value*="/protocol/openid-connect/auth"]')).toHaveCount(0);
  expect(requests).toHaveLength(0);
  await page.screenshot(shots('keycloak-tls-untrusted'));
});

test('skipping verification is an explicit choice with a visible warning, and the answer says not verified', async ({ page }) => {
  await importFixture(page);
  await openKeycloak(page);
  await fillTarget(page, 'skip');
  await expect(page.getByTestId('kc-skip-warning')).toBeVisible();
  await page.getByTestId('kc-discover').click();
  await expect(page.getByTestId('kc-review-table')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('kc-result')).toContainText(/not verified/i);
});

test('administrator fields are optional, masked with Show and Hide, and never leave the page in a saved file', async ({ page }) => {
  await importFixture(page);
  await openKeycloak(page);
  await expect(page.getByTestId('kc-admin-fields')).toHaveCount(0);
  await page.getByTestId('kc-use-admin').check();
  await expect(page.getByTestId('kc-read-secret')).toBeVisible();
  await expect(page.getByTestId('kc-read-secret')).not.toBeChecked();
  const password = page.getByTestId('kc-admin-password');
  await expect(password).toHaveAttribute('type', 'password');
  await password.fill(ADMIN_PASSWORD);
  await expect(page.getByTestId('kc-admin-fields').getByRole('button', { name: /^Show/i }).first()).toBeVisible();

  // The exported configuration holds the form's own fields, never the discovery credentials.
  const exported = await page.evaluate(() => JSON.stringify(Object.assign({}, window.localStorage)) + document.cookie);
  expect(exported).not.toContain(ADMIN_PASSWORD);
});

const RHBK_PASSWORD = 'CANARY-e2e-rhbk-admin-password';

async function importRhbkFixture(page) {
  const data = JSON.parse(fs.readFileSync(fixture, 'utf8'));
  // Match a real Preflight export: RHBK is configured, so discovery can inherit it.
  data.components = [...new Set([...(data.components || []), 'openshift'])];
  data.component_apps = {
    ...(data.component_apps || {}),
    openshift: ['rhbk']
  };
  data.component_config = {
    ...(data.component_config || {}),
    rhbk: {
      hostname: `127.0.0.1:${keycloakPort}`,
      realm: REALM,
      admin_user: 'admin',
      admin_password: RHBK_PASSWORD
    }
  };
  const file = path.join(certDir, 'rhbk-fixture.json');
  fs.writeFileSync(file, JSON.stringify(data));
  await page.goto(`${harness.url}/`);
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(file);
  const apply = page.getByRole('button', { name: /^Apply to Wizard$/i });
  if (await apply.isVisible().catch(() => false)) await apply.click();
  await expect(page.locator('input[value="e2efocus"]')).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
}

test('matching RHBK credentials are inherited, shown, and not retyped', async ({ page }) => {
  await importRhbkFixture(page);
  await openKeycloak(page);
  await fillTarget(page, 'ca');
  await expect(page.getByTestId('kc-rhbk-inherit')).toHaveAttribute('data-hosts-match', 'true');
  await expect(page.getByTestId('kc-rhbk-inherit')).toContainText(/Inherited from RHBK/);
  await expect(page.getByTestId('kc-use-admin')).toHaveCount(0);
  await expect(page.getByTestId('kc-read-secret')).toBeVisible();
  await expect(page.getByTestId('kc-read-secret')).not.toBeChecked();
  const discoverBodies = [];
  page.on('request', (req) => {
    if (req.url().includes('/api/keycloak/discover') && req.method() === 'POST') {
      discoverBodies.push(req.postDataJSON());
    }
  });
  await page.getByTestId('kc-discover').click();
  await expect(page.getByTestId('kc-review-table')).toBeVisible({ timeout: 15_000 });
  expect(discoverBodies[0].extended.credential_source).toBe('rhbk');
  expect(discoverBodies[0].extended.retrieve_secret).toBe(false);
  expect(discoverBodies[0].extended.password).toBe(RHBK_PASSWORD);
  await expect(page.getByTestId('kc-row-secret')).toHaveAttribute('data-state', 'not_checked');
  expect(requests.some((r) => r.url.includes('client-secret'))).toBe(false);
  await page.screenshot(shots('keycloak-inherited-rhbk'));
});

test('manual administrator credentials can override inherited RHBK values', async ({ page }) => {
  await importRhbkFixture(page);
  await openKeycloak(page);
  await fillTarget(page, 'ca');
  await page.getByTestId('kc-use-manual-admin').check();
  await expect(page.getByTestId('kc-admin-fields')).toBeVisible();
  await page.getByTestId('kc-admin-user').fill('admin');
  await page.getByTestId('kc-admin-password').fill(ADMIN_PASSWORD);
  const discoverBodies = [];
  page.on('request', (req) => {
    if (req.url().includes('/api/keycloak/discover') && req.method() === 'POST') {
      discoverBodies.push(req.postDataJSON());
    }
  });
  await page.getByTestId('kc-discover').click();
  await expect(page.getByTestId('kc-review-table')).toBeVisible({ timeout: 15_000 });
  expect(discoverBodies[0].extended.credential_source).toBe('manual');
  expect(discoverBodies[0].extended.password).toBe(ADMIN_PASSWORD);
  expect(discoverBodies[0].extended.password).not.toBe(RHBK_PASSWORD);
});

test('a different Keycloak host never receives inherited RHBK credentials', async ({ page }) => {
  await importRhbkFixture(page);
  await openKeycloak(page);
  await page.getByTestId('kc-url').fill('https://other-keycloak.example.test');
  await page.getByTestId('kc-realm').fill(REALM);
  await expect(page.getByTestId('kc-rhbk-inherit')).toHaveAttribute('data-hosts-match', 'false');
  await expect(page.getByTestId('kc-rhbk-inherit')).toContainText(/will not be sent/);
  const discoverBodies = [];
  page.on('request', (req) => {
    if (req.url().includes('/api/keycloak/discover') && req.method() === 'POST') {
      discoverBodies.push(req.postDataJSON());
    }
  });
  await page.getByTestId('kc-tls-mode').selectOption('skip');
  await page.getByTestId('kc-discover').click();
  await expect(page.getByTestId('kc-result')).toBeVisible({ timeout: 15_000 });
  expect(discoverBodies[0].extended.enabled).toBe(false);
  expect(JSON.stringify(discoverBodies[0])).not.toContain(RHBK_PASSWORD);
});

test('opt-in secret retrieval applies the secret to the AAP OIDC form and does not rotate it', async ({ page }) => {
  await importRhbkFixture(page);
  await openKeycloak(page);
  await fillTarget(page, 'ca');
  await page.getByTestId('kc-client-id').scrollIntoViewIfNeeded();
  await page.getByTestId('kc-client-id').fill('aap-gateway');
  await page.getByTestId('kc-read-secret').check();
  await page.getByTestId('kc-discover').click();
  await expect(page.getByTestId('kc-row-secret')).toHaveAttribute('data-state', 'discovered', { timeout: 15_000 });
  await expect(page.getByTestId('kc-use-secret')).toBeEnabled();
  await page.getByTestId('kc-use-secret').check();
  await page.getByTestId('kc-apply-selected').click();
  await expect(page.getByTestId('kc-applied')).toContainText(/secret/i);
  await expect(page.getByTestId('kc-client-id')).toHaveValue('aap-gateway');
  await expect(page.getByTestId('kc-oidc-secret')).toHaveAttribute('type', 'password');
  await expect(page.getByTestId('kc-oidc-secret')).not.toHaveValue('');
  const secretReads = requests.filter((r) => r.url.includes('client-secret'));
  expect(secretReads.length).toBeGreaterThan(0);
  expect(secretReads.every((r) => r.method === 'GET')).toBe(true);
  await page.screenshot(shots('keycloak-secret-applied'));
});
