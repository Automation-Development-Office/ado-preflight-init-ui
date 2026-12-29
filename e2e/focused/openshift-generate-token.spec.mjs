/**
 * Generate API Token from Kubeconfig — security corrections (mocked APIs).
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFocusedHarness } from './focusedHarness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SHOT_DIR = path.join(ROOT, 'docs/design/p0-screenshots');

// OpenShift installer layout (name sibling after nested context/cluster maps).
const FAKE_KUBECONFIG = `apiVersion: v1
clusters:
- cluster:
    server: https://api.ocp-dev.dev.example.com:6443
    insecure-skip-tls-verify: true
  name: ocp-dev
contexts:
- context:
    cluster: ocp-dev
    user: admin
  name: admin
current-context: admin
kind: Config
users:
- name: admin
  user:
    token: sha256~FAKECANARYOPENSHIFTTOKENFORUITESTONLY012345
`;

test.describe.configure({ mode: 'serial' });

let harness;

test.beforeAll(async () => {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
    throw new Error('dist/ missing — run npm run build first');
  }
  harness = await startFocusedHarness({ mode: 'passthrough', ttlSeconds: 600 });
});

test.afterAll(async () => {
  await harness?.stop();
});

async function openSharedOpenShiftForm(page) {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible({ timeout: 30_000 });
  const configureOcp = page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' }).first();
  if (await configureOcp.isVisible().catch(() => false)) {
    await configureOcp.click();
  }
  const apiHost = page.locator('#field-openshift-api-host');
  await expect(apiHost).toBeVisible({ timeout: 20_000 });
  await apiHost.fill('https://api.ocp-dev.dev.example.com:6443');
  const apps = page.locator('#field-openshift-apps-domain');
  if (await apps.isVisible().catch(() => false)) {
    await apps.fill('apps.ocp-dev.dev.example.com');
  }
  // Ensure skip TLS is checked so generate flow discloses insecure confirmation.
  const skipTls = page.getByLabel(/Skip TLS certificate verification/i);
  if (await skipTls.isVisible().catch(() => false)) {
    if (!(await skipTls.isChecked())) await skipTls.check();
  }
}

function mockGenerateApis(page, { failPartial = false } = {}) {
  return Promise.all([
    page.route('**/api/openshift/kubeconfig-inspect', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          contexts: ['admin'],
          contextName: 'admin',
          server: 'https://api.ocp-dev.dev.example.com:6443',
          clusterName: 'lab',
          userName: 'admin',
          insecureSkipTlsSuggested: true,
          hasCertificateAuthorityData: false
        })
      });
    }),
    page.route('**/api/openshift/generate-sa-token/preview', async (route) => {
      const posted = route.request().postDataJSON?.() || {};
      const password = posted.auth_mode === 'password';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          apiHost: 'https://api.ocp-dev.dev.example.com:6443',
          contextName: password ? 'preflight-password-auth' : 'admin',
          serviceAccount: 'ansible-sa',
          namespace: 'kube-system',
          clusterRole: 'cluster-admin',
          durationSeconds: 28800,
          skipTls: true,
          insecureSkipTlsSuggested: true,
          hasCertificateAuthorityData: false,
          authMethod: password ? 'password' : 'kubeconfig',
          reviewed: {
            apiHost: 'https://api.ocp-dev.dev.example.com:6443',
            contextName: password ? 'preflight-password-auth' : 'admin',
            namespace: 'kube-system',
            serviceAccount: 'ansible-sa',
            clusterRole: 'cluster-admin',
            durationSeconds: 28800,
            skipTls: true,
            confirmClusterRole: true,
            authMethod: password ? 'password' : 'kubeconfig'
          },
          plan: {
            serviceAccount: 'create',
            clusterRoleBinding: 'create',
            bindingName: 'ansible-sa-cluster-admin',
            tokenRequest: 'create'
          }
        })
      });
    }),
    page.route('**/api/openshift/generate-sa-token', async (route) => {
      if (failPartial) {
        await route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: false,
            code: 'insufficient-permissions',
            error: 'Insufficient permissions to create a service account token.',
            created: { sa: true, binding: true },
            failedStage: 'token'
          })
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          token: 'sha256~GENERATEDFAKETOKENFORUITESTONLY888',
          expirationTimestamp: '2099-06-01T12:00:00Z',
          apiHost: 'https://api.ocp-dev.dev.example.com:6443',
          populatedApiHost: false,
          serviceAccount: 'ansible-sa',
          namespace: 'kube-system',
          clusterRole: 'cluster-admin',
          contextName: 'admin',
          durationSeconds: 28800,
          created: { sa: true, binding: true },
          warnings: []
        })
      });
    }),
    page.route('**/api/openshift/ping', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          code: 'connected',
          summary: 'Connection successful',
          openshiftVersion: '4.21.8',
          identity: 'system:serviceaccount:kube-system:ansible-sa',
          appsDomainMatch: 'match',
          skipTls: true,
          rows: [
            { id: 'api', label: 'API connectivity', status: 'pass', detail: 'Reachable' },
            { id: 'auth', label: 'Authentication', status: 'pass', detail: 'Valid' }
          ]
        })
      });
    })
  ]);
}

async function selectKubeconfigAuth(page) {
  const passwordDefault = page.getByTestId('ocp-generate-auth-method');
  if (await passwordDefault.isVisible().catch(() => false)) {
    await page.getByTestId('ocp-generate-auth-kubeconfig').check();
  }
}

async function uploadAndConfirmPrivileges(page) {
  await page.getByTestId('ocp-generate-token').click();
  const modal = page.getByTestId('ocp-generate-token-modal');
  await expect(modal).toBeVisible();
  await selectKubeconfigAuth(page);
  // Extensionless name — mirrors real ~/kubeconfig / ~/.kube/config picks.
  await modal.getByTestId('ocp-generate-token-file').setInputFiles({
    name: 'kubeconfig',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(FAKE_KUBECONFIG, 'utf8')
  });
  await page.getByTestId('ocp-generate-token-confirm-role').check();
  await page.getByTestId('ocp-generate-token-confirm-insecure').check();
  return modal;
}

test('token help popover shows 8h commands with Copy', async ({ page }) => {
  await openSharedOpenShiftForm(page);
  await page.getByRole('button', { name: 'OpenShift API Token help' }).click();
  const helpBody = page.getByTestId('openshift-token-help-body');
  await expect(helpBody).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('openshift-token-help-commands')).toContainText('--duration=8h');
  await page.screenshot({
    path: path.join(SHOT_DIR, 'ocp-token-help-popover.png'),
    fullPage: false
  });
});

test('rendered file input has no accept; upload and review screenshots', async ({ page }) => {
  await mockGenerateApis(page);
  await openSharedOpenShiftForm(page);
  await page.getByTestId('ocp-generate-token').click();
  const modal = page.getByTestId('ocp-generate-token-modal');
  await expect(modal).toBeVisible();
  await selectKubeconfigAuth(page);

  // Prove the live DOM cannot filter by extension (native picker uses these attrs).
  const fileAttrs = await page.getByTestId('ocp-generate-token-file').evaluate((el) => ({
    tag: el.tagName,
    type: el.getAttribute('type'),
    accept: el.getAttribute('accept'),
    hasAcceptProperty: Boolean(el.accept),
    acceptProperty: el.accept || '',
    outerHTML: el.outerHTML
  }));
  expect(fileAttrs.type).toBe('file');
  expect(fileAttrs.accept).toBeNull();
  expect(fileAttrs.hasAcceptProperty).toBe(false);
  expect(fileAttrs.acceptProperty).toBe('');
  expect(fileAttrs.outerHTML).not.toMatch(/\saccept=/i);

  // Bundle must not ship showOpenFilePicker for this flow (that caused File type: Kubeconfig).
  const bundleHit = await page.evaluate(async () => {
    const scripts = [...document.querySelectorAll('script[src]')].map((s) => s.src);
    const js = scripts.find((src) => /\/assets\/index-.*\.js$/.test(src));
    if (!js) return { ok: false, reason: 'no index bundle' };
    const text = await fetch(js).then((r) => r.text());
    return {
      ok: true,
      hasShowOpenFilePicker: text.includes('showOpenFilePicker'),
      hasKubeconfigTypeDesc: /description:\s*["']Kubeconfig["']/.test(text)
        || text.includes('description:"Kubeconfig"')
        || text.includes("description:'Kubeconfig'")
    };
  });
  expect(bundleHit.ok).toBe(true);
  expect(bundleHit.hasShowOpenFilePicker).toBe(false);
  expect(bundleHit.hasKubeconfigTypeDesc).toBe(false);

  await modal.getByTestId('ocp-generate-token-file').setInputFiles({
    name: 'kubeconfig',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(FAKE_KUBECONFIG, 'utf8')
  });
  await page.getByTestId('ocp-generate-token-confirm-role').check();
  await page.getByTestId('ocp-generate-token-confirm-insecure').check();
  await expect(page.getByTestId('ocp-generate-token-kube-server')).toContainText('api.ocp-dev.dev.example.com');
  await page.getByTestId('ocp-generate-token-upload').scrollIntoViewIfNeeded();
  await modal.screenshot({
    path: path.join(SHOT_DIR, 'ocp-generate-token-upload-modal.png')
  });

  await page.getByTestId('ocp-generate-token-continue').click();
  await expect(page.getByTestId('ocp-generate-token-review')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('ocp-review-api-host')).toContainText('api.ocp-dev.dev.example.com');
  await expect(page.getByTestId('ocp-review-sa')).toContainText('ansible-sa');
  await expect(page.getByTestId('ocp-review-role')).toContainText('cluster-admin');
  await expect(page.getByTestId('ocp-review-sa-action')).toContainText('create');
  await modal.screenshot({
    path: path.join(SHOT_DIR, 'ocp-generate-token-confirm-review.png')
  });
  await expect(modal).toBeVisible();

  // Persist DOM proof for the report (not a claim about native OS filter UX).
  fs.writeFileSync(
    path.join(SHOT_DIR, 'ocp-generate-token-file-input-attrs.json'),
    `${JSON.stringify({
      verifiedAt: new Date().toISOString(),
      beforeRootCause:
        'Browse used window.showOpenFilePicker({ types:[{ description:"Kubeconfig", accept:{ "*/*":[".yaml",".yml",".json",...] } }], excludeAcceptAllOption:true }). '
        + 'Chromium treated the extension list as File type: Kubeconfig and hid extensionless files.',
      afterRenderedInput: fileAttrs,
      productionBundle: bundleHit
    }, null, 2)}\n`
  );
});

test('successful generate keeps token masked and auto-tests connection', async ({ page }) => {
  await mockGenerateApis(page);
  await openSharedOpenShiftForm(page);
  await uploadAndConfirmPrivileges(page);
  await page.getByTestId('ocp-generate-token-continue').click();
  await expect(page.getByTestId('ocp-generate-token-review')).toBeVisible();
  await page.getByTestId('ocp-generate-token-submit').click();

  await expect(page.getByTestId('ocp-generate-token-modal')).toBeHidden({ timeout: 15_000 });
  const token = page.locator('#field-openshift-api-token');
  await expect(token).toHaveValue('sha256~GENERATEDFAKETOKENFORUITESTONLY888');
  await expect(token).toHaveAttribute('type', 'password');
  await expect(page.getByRole('button', { name: /^Show$/i })).toBeVisible();
  await expect(page.getByTestId('ocp-generated-token-expiry')).toContainText('2099-06-01');
  await expect(page.getByTestId('ocp-connection-summary')).toContainText(/Connection successful/i, {
    timeout: 10_000
  });
  // Auto-validation succeeded — retest is available; no second primary "Test" click required.
  await expect(page.getByTestId('ocp-test-connection')).toContainText(/Retest connection/i);
  await expect(page.getByTestId('ocp-connection-verified')).toContainText(/Verified/i);

  await page.getByTestId('ocp-connection-test').scrollIntoViewIfNeeded();
  await page.screenshot({
    path: path.join(SHOT_DIR, 'ocp-generate-token-success-masked.png'),
    fullPage: false
  });
});

test('partial failure reports created resources and clears kubeconfig upload', async ({ page }) => {
  await mockGenerateApis(page, { failPartial: true });
  await openSharedOpenShiftForm(page);
  await uploadAndConfirmPrivileges(page);
  await page.getByTestId('ocp-generate-token-continue').click();
  await expect(page.getByTestId('ocp-generate-token-review')).toBeVisible();
  await page.getByTestId('ocp-generate-token-submit').click();

  await expect(page.getByTestId('ocp-generate-token-error')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('ocp-generate-token-partial-created')).toContainText(/service account: yes/i);
  await expect(page.getByTestId('ocp-generate-token-partial-created')).toContainText(/role binding: yes/i);
  await expect(page.getByTestId('ocp-generate-token-upload')).toContainText(/kubeconfig/i);
  await page.getByTestId('ocp-generate-token-error').scrollIntoViewIfNeeded();
  await page.screenshot({
    path: path.join(SHOT_DIR, 'ocp-generate-token-partial-failure.png'),
    fullPage: false
  });
});

test('Install OpenShift does not show Generate API Token', async ({ page }) => {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible({ timeout: 30_000 });
  await page.locator('.ado-tool-link', { hasText: 'Install OpenShift' }).first().click();
  await expect(page.getByRole('heading', { name: 'Install OpenShift', exact: true })).toBeVisible({
    timeout: 15_000
  });
  await expect(page.getByTestId('ocp-generate-token')).toHaveCount(0);
});

test('Configure OpenShift defaults to username/password; successful password generate populates masked token', async ({ page }) => {
  await mockGenerateApis(page);
  await openSharedOpenShiftForm(page);
  // Seed an existing token that must be preserved if generation fails, and replaced on success.
  await page.locator('#field-openshift-api-token').fill('sha256~FAKE-EXISTING-FORM-TOKEN-KEEP-ON-FAIL');
  await page.getByTestId('ocp-generate-token').click();
  const modal = page.getByTestId('ocp-generate-token-modal');
  await expect(modal).toBeVisible();
  await expect(page.getByTestId('ocp-generate-auth-method')).toBeVisible();
  await expect(page.getByTestId('ocp-generate-auth-password')).toBeChecked();
  await expect(page.getByTestId('ocp-generate-never-saved')).toContainText(/never saved/i);
  await expect(page.getByTestId('ocp-generate-auth-help')).toBeVisible();
  // No permanent technical explanation column / OAuth essay in the body.
  await expect(page.getByTestId('ocp-generate-token-modal')).not.toContainText(/challenging-client/i);
  const duration = page.getByTestId('ocp-generate-token-duration');
  await expect(duration).toHaveValue('8h');
  await expect(duration.locator('option')).toHaveCount(5);
  await page.getByTestId('ocp-generate-username').fill('kubeadmin');
  await page.getByTestId('ocp-generate-password').fill('CANARY-ocp-password');
  await page.getByTestId('ocp-generate-token-confirm-role').check();
  await page.getByTestId('ocp-generate-token-confirm-insecure').check();
  // Privilege ack sits directly under its warning block.
  const privilege = page.getByTestId('ocp-generate-token-privilege-alert');
  await expect(privilege).toContainText(/Elevated privileges/i);
  await expect(privilege.getByTestId('ocp-generate-token-confirm-role')).toBeVisible();
  await page.getByTestId('ocp-generate-token-continue').click();
  await expect(page.getByTestId('ocp-generate-token-review')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('ocp-review-auth-method')).toContainText(/Username and password/i);
  await page.getByTestId('ocp-generate-token-submit').click();
  await expect(page.getByTestId('ocp-generate-token-modal')).toBeHidden({ timeout: 15_000 });
  const token = page.locator('#field-openshift-api-token');
  await expect(token).toHaveValue('sha256~GENERATEDFAKETOKENFORUITESTONLY888');
  await expect(token).toHaveAttribute('type', 'password');
  await expect(page.getByTestId('ocp-generated-token-expiry')).toContainText('2099-06-01');
  await expect(page.getByTestId('ocp-connection-summary')).toContainText(/Connection successful/i, {
    timeout: 10_000
  });
});

test('password generate failure preserves existing form token', async ({ page }) => {
  await mockGenerateApis(page, { failPartial: true });
  await openSharedOpenShiftForm(page);
  await page.locator('#field-openshift-api-token').fill('sha256~FAKE-EXISTING-FORM-TOKEN-KEEP-ON-FAIL');
  await page.getByTestId('ocp-generate-token').click();
  await expect(page.getByTestId('ocp-generate-auth-password')).toBeChecked();
  await page.getByTestId('ocp-generate-username').fill('kubeadmin');
  await page.getByTestId('ocp-generate-password').fill('CANARY-ocp-password');
  await page.getByTestId('ocp-generate-token-confirm-role').check();
  await page.getByTestId('ocp-generate-token-confirm-insecure').check();
  await page.getByTestId('ocp-generate-token-continue').click();
  await expect(page.getByTestId('ocp-generate-token-review')).toBeVisible();
  await page.getByTestId('ocp-generate-token-submit').click();
  await expect(page.getByTestId('ocp-generate-token-error')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('#field-openshift-api-token')).toHaveValue('sha256~FAKE-EXISTING-FORM-TOKEN-KEEP-ON-FAIL');
});

test('Install AAP Generate Token offers username/password (default) and kubeconfig', async ({ page }) => {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible({ timeout: 30_000 });
  await page.locator('.ado-tool-link', { hasText: 'Install AAP' }).first().click();
  // Installer stages: Target → Configure (OpenShift connection + Generate Token).
  const configureStage = page.getByRole('tablist', { name: /Install AAP stages/i })
    .getByRole('button', { name: /Configure/i });
  if (await configureStage.isVisible().catch(() => false)) {
    await configureStage.click();
  } else {
    await page.getByRole('button', { name: /Configure/i }).first().click();
  }
  await expect(page.getByText('OpenShift connection', { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('ocp-generate-token')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('ocp-generate-token')).toHaveText(/^Generate API Token$/);
  await page.getByTestId('ocp-generate-token').click();
  await expect(page.getByTestId('ocp-generate-token-modal')).toBeVisible();
  await expect(page.getByTestId('ocp-generate-auth-method')).toBeVisible();
  await expect(page.getByTestId('ocp-generate-auth-password')).toBeChecked();
  await expect(page.getByTestId('ocp-generate-username')).toBeVisible();
  await page.getByTestId('ocp-generate-auth-kubeconfig').check();
  await expect(page.getByTestId('ocp-generate-token-upload')).toBeVisible();
});

async function modalBox(locator) {
  const box = await locator.boundingBox();
  expect(box).toBeTruthy();
  return box;
}

async function bodyOverflowPx(modal) {
  return modal.locator('.pf-v6-c-modal-box__body, .pf-v5-c-modal-box__body').first().evaluate(
    (el) => el.scrollHeight - el.clientHeight
  );
}

async function expectInViewport(locator, vp) {
  const box = await modalBox(locator);
  expect(box.y).toBeGreaterThanOrEqual(-1);
  expect(box.x).toBeGreaterThanOrEqual(-1);
  expect(box.y + box.height).toBeLessThanOrEqual(vp.height + 1);
  expect(box.x + box.width).toBeLessThanOrEqual(vp.width + 1);
}

async function expectUncovered(locator) {
  const covered = await locator.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + Math.min(rect.height / 2, 8));
    return !(hit === el || el.contains(hit) || hit?.contains?.(el));
  });
  expect(covered).toBe(false);
}

async function assertGenerateTokenLayout(page, vp, { allowBodyScroll }) {
  const modal = page.getByTestId('ocp-generate-token-modal');
  await expect(modal).toBeVisible();
  await expect(page.getByTestId('ocp-generate-token-security')).toBeVisible();
  await expect(page.getByTestId('ocp-generate-token-privilege-alert')).toContainText(/Elevated privileges/i);
  await expect(page.getByTestId('ocp-generate-token-insecure-alert')).toContainText(/TLS verification disabled/i);
  await expect(page.getByTestId('ocp-generate-token-confirm-role')).toBeVisible();
  await expect(page.getByTestId('ocp-generate-token-confirm-insecure')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible();
  await expect(page.getByTestId('ocp-generate-token-continue')).toBeVisible();

  const box = await modalBox(modal);
  expect(box.width).toBeLessThanOrEqual(Math.min(720, vp.width) + 40);
  expect(box.height).toBeLessThanOrEqual(vp.height + 1);
  await expectInViewport(page.getByRole('button', { name: 'Cancel' }), vp);
  await expectInViewport(page.getByTestId('ocp-generate-token-continue'), vp);
  const title = page.locator('#ocp-generate-token-title');
  await expect(title).toBeVisible();
  await expectInViewport(title, vp);
  await expectUncovered(title);
  await expectUncovered(page.getByRole('button', { name: 'Cancel' }));
  await expectUncovered(page.getByTestId('ocp-generate-token-continue'));

  const overflow = await bodyOverflowPx(modal);
  if (allowBodyScroll) {
    expect(overflow).toBeGreaterThanOrEqual(0);
    if (overflow > 2) {
      await modal.locator('.pf-v6-c-modal-box__body, .pf-v5-c-modal-box__body').first().evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
      await expectInViewport(page.getByTestId('ocp-generate-token-confirm-insecure'), vp);
      await expectUncovered(page.getByTestId('ocp-generate-token-confirm-insecure'));
      await expectUncovered(page.locator('#ocp-generate-token-title'));
      await expectUncovered(page.getByRole('button', { name: 'Cancel' }));
      await modal.locator('.pf-v6-c-modal-box__body, .pf-v5-c-modal-box__body').first().evaluate((el) => {
        el.scrollTop = 0;
      });
    }
  } else {
    expect(overflow).toBeLessThanOrEqual(2);
    await expectInViewport(page.getByTestId('ocp-generate-token-confirm-role'), vp);
    await expectInViewport(page.getByTestId('ocp-generate-token-confirm-insecure'), vp);
    await expectUncovered(page.getByTestId('ocp-generate-token-confirm-role'));
    await expectUncovered(page.getByTestId('ocp-generate-token-confirm-insecure'));
    await expectInViewport(page.getByText('Service account configuration'), vp);
  }

  if (vp.width >= 1024) {
    const username = page.getByTestId('ocp-generate-username');
    const sa = page.getByTestId('ocp-generate-token-sa');
    const ns = page.getByTestId('ocp-generate-token-namespace');
    if (await username.isVisible().catch(() => false)) {
      const userBox = await modalBox(username);
      const passBox = await modalBox(page.getByTestId('ocp-generate-password'));
      expect(Math.abs(userBox.y - passBox.y)).toBeLessThan(12);
      expect(passBox.x).toBeGreaterThan(userBox.x + userBox.width - 8);
    }
    const saBox = await modalBox(sa);
    const nsBox = await modalBox(ns);
    expect(Math.abs(saBox.y - nsBox.y)).toBeLessThan(12);
    expect(nsBox.x).toBeGreaterThan(saBox.x + saBox.width - 8);
  }
}

test('compact modal layout screenshots at common viewports', async ({ page }) => {
  test.setTimeout(180_000);
  await mockGenerateApis(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSharedOpenShiftForm(page);
  const viewports = [
    { name: '1920x1080', width: 1920, height: 1080, allowBodyScroll: false },
    { name: '1440x900', width: 1440, height: 900, allowBodyScroll: false },
    { name: '1366x768', width: 1366, height: 768, allowBodyScroll: false },
    { name: '1280x800', width: 1280, height: 800, allowBodyScroll: false },
    { name: '1024x600', width: 1024, height: 600, allowBodyScroll: true }
  ];

  for (const method of ['password', 'kubeconfig']) {
    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.getByTestId('ocp-generate-token').scrollIntoViewIfNeeded();
      await page.getByTestId('ocp-generate-token').click();
      const modal = page.getByTestId('ocp-generate-token-modal');
      await expect(modal).toBeVisible();
      if (method === 'password') {
        await expect(page.getByTestId('ocp-generate-auth-password')).toBeChecked();
        await expect(page.getByTestId('ocp-generate-username')).toBeVisible();
        await expect(page.getByTestId('ocp-generate-password')).toBeVisible();
        await expect(page.getByTestId('ocp-generate-never-saved')).toBeVisible();
      } else {
        await page.getByTestId('ocp-generate-auth-kubeconfig').check();
        await expect(page.getByTestId('ocp-generate-token-upload')).toBeVisible();
        await modal.getByTestId('ocp-generate-token-file').setInputFiles({
          name: 'kubeconfig',
          mimeType: 'text/plain',
          buffer: Buffer.from(FAKE_KUBECONFIG)
        });
        await expect(page.getByTestId('ocp-generate-token-kube-server')).toContainText('api.ocp-dev.dev.example.com');
      }
      await expect(page.getByText('Service account configuration')).toBeVisible();
      await assertGenerateTokenLayout(page, vp, { allowBodyScroll: vp.allowBodyScroll });
      await modal.screenshot({
        path: path.join(SHOT_DIR, `ocp-generate-token-layout-${method}-${vp.name}.png`)
      });
      await page.getByRole('button', { name: 'Cancel' }).click();
      await expect(modal).toBeHidden();
    }
  }
});

test('Normal wizard OpenShift defaults to username/password auth', async ({ page }) => {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible({ timeout: 30_000 });
  const nav = page.getByRole('navigation', { name: 'Preflight Init' });
  await nav.getByRole('button', { name: /Environment & Platform Selection/i }).click();
  const ocpTarget = page.locator('#profile-target-openshift');
  await expect(ocpTarget).toBeVisible({ timeout: 10_000 });
  if (!(await ocpTarget.isChecked())) {
    await ocpTarget.click();
  }
  await expect(ocpTarget).toBeChecked({ timeout: 10_000 });
  await nav.getByRole('button', { name: /Platform Configuration/i }).click();
  // Tab accessible name may include status text (Attention Needed / Ready).
  await page.getByRole('tab', { name: /OpenShift/i }).click();
  const generate = page.getByTestId('ocp-generate-token');
  await expect(generate).toBeVisible({ timeout: 20_000 });
  await expect(generate).toHaveText(/^Generate API Token$/);
  await generate.click();
  await expect(page.getByTestId('ocp-generate-token-modal')).toBeVisible();
  await expect(page.getByTestId('ocp-generate-auth-password')).toBeChecked();
  await expect(page.getByTestId('ocp-generate-username')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
});
