/**
 * The documented ACM dependency of OpenShift Virtualization, checked in the real UI:
 * the checkbox behavior, both help links, and the Assistant answers.
 * Never starts Bootstrap or touches 8080/8099.
 */
import { test, expect } from '@playwright/test';

import { startFocusedHarness } from './focusedHarness.mjs';

let harness;
test.beforeAll(async () => { harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 300 }); });
test.afterAll(async () => { await harness?.stop(); });

const FORM = {
  environment: 'DEV',
  domain: 'example.test',
  deployment_mode: 'connected',
  components: ['openshift'],
  component_apps: { openshift: ['ocp_virtualization'], rhel: [], patching: [], aws: [], provision: [], satellite: [] },
  component_options: {},
  component_config: {},
  aap: { enabled: false, vault_password: 'CANARY-vault' },
  git: { auto_push: false, vars_only: false, branch: 'main' },
  openshift: { api_host: 'https://127.0.0.1:9', token: 'CANARY-ocp', apps_domain: 'apps.example.test', skip_tls_verify: true },
  vault: { encrypt: true }
};

const select = (page, id) => page.locator(`#step4-row-app-${id}`);
const row = (page, id) => page.locator('.ado-step4-row').filter({ has: select(page, id) });
const help = (page, id, name) => row(page, id).getByRole('button', { name, exact: true }).first();
const lastAnswer = page => page.locator('[data-message-part="answer"]').last();

async function openStep4(page, apps = ['ocp_virtualization']) {
  const form = { ...FORM, component_apps: { ...FORM.component_apps, openshift: apps } };
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible({ timeout: 30_000 });
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles({
    name: 'virt.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(form))
  });
  await page.getByText('Environment & Platform Selection', { exact: true }).first().click();
  await expect(page.locator('input[value="DEV"]')).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
  await page.getByText('Components & Profiles', { exact: true }).first().click();
  await expect(select(page, 'ocp_virtualization')).toBeChecked({ timeout: 15_000 });
}

test('Multicluster Observability selects ACM as documented', async ({ page }) => {
  await openStep4(page);
  // Step 4 lists only selected components after an import.
  await expect(select(page, 'acm')).toHaveCount(0);
  await row(page, 'ocp_virtualization').getByRole('button', { name: 'Edit', exact: true }).click();
  const box = page.locator('#ocp-virt-acm-observability');
  await expect(box).not.toBeChecked();
  await box.check();
  await expect(select(page, 'acm')).toBeChecked();
  await box.uncheck();
  await expect(select(page, 'acm')).toBeChecked();
  await box.check();

  await help(page, 'ocp_virtualization', 'What does this do?').click();
  await expect(lastAnswer(page)).toContainText('OpenShift Virtualization does not require ACM', { timeout: 20_000 });

  await help(page, 'acm', 'What does this do?').click();
  await expect(lastAnswer(page)).toContainText('Why ACM was selected.');
  await expect(lastAnswer(page)).toContainText('observability_enabled=true');

  const input = page.getByRole('textbox', { name: /Ask ADO Assistant/i });
  for (const question of [
    'Why was ACM automatically selected?',
    'Why are there two generated playbooks when I selected OpenShift Virtualization?',
    'Does OpenShift Virtualization require ACM?',
    'Do I need S3 storage for OpenShift Virtualization?',
    'Can I install OpenShift Virtualization without ACM?',
    'What does Fleet Virt metrics do?'
  ]) {
    const before = await page.locator('[data-message-part="answer"]').count();
    await input.fill(question);
    await input.press('Enter');
    await expect(page.locator('[data-message-part="answer"]')).toHaveCount(before + 1);
    await expect(lastAnswer(page)).toContainText('Automatic ACM selection.');
  }
});

for (const [id, title] of [['ocp_virtualization', 'OCP Virtualization'], ['acm', 'ACM Operator']]) {
  test(`Configuration help for ${title} includes the explanation`, async ({ page }) => {
    await openStep4(page, ['ocp_virtualization', 'acm']);
    await help(page, id, 'Configuration help').click();
    const article = page.locator('.ado-docs-article');
    await expect(article.locator('h1').first()).toHaveText(title, { timeout: 20_000 });
    await expect(article.locator('#field-reference')).toBeInViewport();
    // The viewer shows the explanation directly after Field reference.
    const section = article.locator('#field-reference + #multicluster-observability-and-acm');
    await expect(section.locator('h2')).toHaveText('Multicluster Observability and ACM');
    await expect(section).toContainText('Thanos uses S3-compatible object storage');
  });
}
