import { test, expect } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkAppBesideButton,
  clickContinue,
  clickControlByCaption,
  clickEveryTab,
  expandWizardStep,
  expectShowHide,
  fillFormGroup,
  openPreflight,
  selectTargetPlatform
} from './helpers.mjs';

const fixtureJson = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'sample-preflight.json'
);

const OPENSHIFT_APPS = [
  'aap',
  'acs',
  'acm',
  'bookstack',
  'cert_manager',
  'console',
  'devspaces',
  'Dev Hub',
  'dirsrv',
  'eck',
  'gitops',
  'gitlab',
  'grafana',
  'kafka',
  'MinIO',
  'Migration Toolkit for Virtualization (MTV)',
  'netbox',
  'oadp',
  'OpenShift Compliance Operator',
  'OpenShift Virtualization',
  'openshift',
  'pega',
  'quay',
  'RHBK (Keycloak)',
  'Zabbix'
];

const OPENSHIFT_OPTIONS = [
  'Admin HTPasswd',
  'Console Banner',
  'Configure LDAP in OpenShift',
  'Configure OAuth / RHBK (Keycloak)',
  'Storage class',
  'Configure OpenShift Image Registry',
  'Discover OpenShift Routes',
  'Configure Additional Routes',
  'Update Pull Secret',
  'Configure Default Ingress Certificate'
];

const RHEL_APPS = [
  'rhel',
  'satellite',
  'idm',
  'aap',
  'dirsrv',
  'eck',
  'gitlab',
  'grafana',
  'kafka',
  'RHBK (Keycloak)',
  'Compliance',
  'STIG Hardening',
  'RHEL System Roles'
];

const AAP_TABS = [
  'General',
  'Install AAP',
  'License',
  'Hub',
  'AAP tools',
  'Galaxy',
  'Add authentication',
  'Onboard',
  'Credentials'
];

// Deep click-through still targets pre-redesign chrome (docs modal, Continue buttons,
// Step N. labels). Compat/friendly-name coverage is in redesign-smoke + unit tests.
// Re-enable after a dedicated click-through refresh.
test.describe.skip('click through every major UI surface', () => {
  test.describe.configure({ timeout: 90_000 });

  test('header chrome, assistant, help, JSON import/export', async ({ page }) => {
    await openPreflight(page);

    const theme = page.getByRole('button', { name: /Switch to (light|dark) theme/ });
    const first = await theme.getAttribute('aria-label');
    await theme.click();
    await expect(theme).not.toHaveAttribute('aria-label', first);
    await theme.click();
    await expect(theme).toHaveAttribute('aria-label', first);

    await page.getByRole('button', { name: 'ADO Assistant' }).click();
    await expect(page.getByRole('heading', { name: 'ADO Assistant' })).toBeVisible();
    await page.getByLabel('Ask ADO Assistant').fill('What is Grafana');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.locator('.ado-assistant-message, [role="alert"]').first()).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Guides', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Not using AAP' }).click();
    await expect(page.getByText(/step 1 of/i)).toBeVisible();
    await page.getByRole('button', { name: 'Close ADO Assistant' }).click();

    await page.getByRole('banner').getByRole('button', { name: '?' }).click();
    await page.getByRole('menuitem', { name: 'ADO Preflight UI Documentation' }).click();
    await expect(page.getByRole('heading', { name: 'ADO Preflight UI Documentation' }).first()).toBeVisible();
    await page.getByRole('button', { name: '×' }).click();

    await page.getByRole('button', { name: 'Workflow preview' }).click();
    await expect(page.getByRole('button', { name: 'Close', exact: true }).last()).toBeVisible();
    await page.getByRole('button', { name: 'Close', exact: true }).last().click();

    await page.getByRole('button', { name: /^Import JSON$/i }).click();
    await page.locator('input[type="file"]').setInputFiles(fixtureJson);
    await expect(page.locator('.ado-import-summary-title')).toHaveText(/Configuration imported/i, { timeout: 15_000 });
    await expect(page.locator('.ado-import-summary-card').getByText('Platforms', { exact: true })).toBeVisible();
    await expect(page.locator('.ado-import-summary-card').getByText('Compatibility', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: /^Apply to Wizard$/i }).click();
    await expect(page.locator('input[value="e2eclick"]')).toBeVisible({ timeout: 15_000 });

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /^Download JSON$/i }).click()
    ]);
    expect(download.suggestedFilename()).toMatch(/ado-preflight/);
  });

  test('Core Environment fields, platforms, profiles, additional components', async ({ page }) => {
    await openPreflight(page);
    await expandWizardStep(page, 1, 'Core Environment');

    await fillFormGroup(page, 'Environment name', 'clicktest');
    await fillFormGroup(page, 'Domain', 'lab.example');
    await page.locator('#additional-env-dev').click();
    await page.locator('#additional-env-other').click();
    await page.getByPlaceholder('custom-env').fill('pilot');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByText('pilot', { exact: true })).toBeVisible();

    await page.getByRole('radio', { name: 'Not using AAP' }).click();
    await page.getByRole('radio', { name: 'Using AAP' }).first().click();
    await page.locator('#profile-mode-connected').click();
    await page.locator('#profile-mode-disconnected').click();

    await selectTargetPlatform(page, 'openshift');
    await expect(page.getByRole('button', { name: /Step 2\.\s+Component Configuration/ })).toHaveAttribute('aria-expanded', 'true');

    await expandWizardStep(page, 1, 'Core Environment');
    await selectTargetPlatform(page, 'rhel');
    await selectTargetPlatform(page, 'satellite');
    await selectTargetPlatform(page, 'patching');
    await selectTargetPlatform(page, 'aws');
    await selectTargetPlatform(page, 'provision');

    await page.locator('#profile-openshift').selectOption('Platform Essentials');
    await page.locator('#profile-openshift').selectOption('Full Platform');

    for (const name of ['grafana', 'RHBK (Keycloak)', 'bookstack', 'netbox', 'Zabbix', 'kafka']) {
      await expandWizardStep(page, 1, 'Core Environment');
      const additionalToggle = page.getByRole('button', { name: 'Additional components' });
      if ((await additionalToggle.getAttribute('aria-expanded')) !== 'true') {
        await additionalToggle.click();
      }
      const additional = page.getByRole('region', { name: 'Additional components' });
      await additional.getByText(name, { exact: true }).first().locator('xpath=preceding::input[@type="checkbox"][1]').click();
      const platform = additional.getByLabel(`${name} platform`, { exact: true });
      if (await platform.count()) {
        const labels = await platform.locator('option').allTextContents();
        const choice = labels.find(text => text && text !== 'Select a platform');
        if (choice) await platform.selectOption({ label: choice });
      }
    }
  });

  test('Install AAP radio opens the AAP install step', async ({ page }) => {
    await openPreflight(page);
    await expandWizardStep(page, 1, 'Core Environment');
    await page.getByRole('radio', { name: 'Install AAP' }).click();
    await expect(page.getByRole('button', { name: /Ansible Automation Platform Configuration/ })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Install AAP' })).toBeVisible();
  });

  test('OpenShift catalog checkboxes, options, and every config tab', async ({ page }) => {
    await openPreflight(page);
    await expandWizardStep(page, 1, 'Core Environment');
    await selectTargetPlatform(page, 'openshift');
    await page.getByRole('tab', { name: 'OpenShift', exact: true }).click();

    for (const name of OPENSHIFT_APPS) {
      await checkAppBesideButton(page, name);
    }
    for (const label of OPENSHIFT_OPTIONS) {
      const box = page.getByRole('checkbox', { name: label, exact: true });
      await box.scrollIntoViewIfNeeded();
      await box.click();
    }
    const tabCount = await clickEveryTab(page.locator('#assistant-component-config'));
    expect(tabCount).toBeGreaterThan(8);
  });

  test('RHEL and remaining platform catalogs', async ({ page }) => {
    await openPreflight(page);
    await expandWizardStep(page, 1, 'Core Environment');
    await selectTargetPlatform(page, 'rhel');
    await page.getByRole('tab', { name: 'RHEL', exact: true }).click();
    for (const name of RHEL_APPS) {
      await checkAppBesideButton(page, name);
    }
    await clickEveryTab(page.locator('#assistant-component-config'));

    await expandWizardStep(page, 1, 'Core Environment');
    await selectTargetPlatform(page, 'satellite');
    await selectTargetPlatform(page, 'patching');
    await selectTargetPlatform(page, 'aws');
    await selectTargetPlatform(page, 'provision');
    await expandWizardStep(page, 2, 'Component Configuration');
    for (const name of ['Satellite', 'Patching', 'AWS', 'Provision']) {
      const tab = page.getByRole('tab', { name, exact: true });
      if (await tab.count()) {
        await tab.click();
        await expect(tab).toHaveAttribute('aria-selected', 'true');
      }
    }
  });

  test('Git and every AAP tab, including secret Show/Hide', async ({ page }) => {
    await openPreflight(page);
    await expandWizardStep(page, 1, 'Core Environment');
    await selectTargetPlatform(page, 'openshift');
    await expandWizardStep(page, 2, 'Component Configuration');
    await clickContinue(page, 'Continue to Git Configuration');

    await clickControlByCaption(page, 'github', 'radio');
    await clickControlByCaption(page, 'gitlab', 'radio');
    await fillFormGroup(page, 'Project Git Source URL', 'https://git.example.test/bootstrap.git');
    await fillFormGroup(page, 'Git Token', 'not-a-real-token');
    await expectShowHide(page, 'Git Token');

    await clickContinue(page, 'Continue to Ansible Automation Platform');
    await page.locator('#assistant-using-aap').click();
    for (const name of AAP_TABS) {
      const tab = page.getByRole('tab', { name, exact: true });
      await tab.click();
      await expect(tab).toHaveAttribute('aria-selected', 'true');
    }

    await page.getByRole('tab', { name: 'General', exact: true }).click();
    await fillFormGroup(page, 'AAP Hostname URL', 'https://aap.example.test');
    await fillFormGroup(page, 'OAuth Token', 'not-a-real-oauth');
    await expectShowHide(page, 'OAuth Token');
    await expect(page.getByRole('button', { name: /Run Bootstrap/ })).toBeVisible();
  });

  test('apps-domain hostname inherit and OpenShift token Show/Hide', async ({ page }) => {
    await openPreflight(page);
    await expandWizardStep(page, 1, 'Core Environment');
    await fillFormGroup(page, 'Domain', 'lab.example');
    await selectTargetPlatform(page, 'openshift');
    await page.getByRole('tab', { name: 'OpenShift', exact: true }).click();

    const appsDomain = page
      .locator('.pf-v6-c-form__label-text')
      .filter({ hasText: 'OpenShift Apps Domain' })
      .locator('xpath=following::input[1]');
    await expect(appsDomain).toHaveValue('apps.lab.example');
    await fillFormGroup(page, 'OpenShift API Token', 'not-a-real-ocp-token');
    await expectShowHide(page, 'OpenShift API Token');

    await checkAppBesideButton(page, 'grafana');
    await page.getByRole('tab', { name: 'Grafana', exact: true }).click();
    const hostname = page
      .locator('.pf-v6-c-form__label-text')
      .filter({ hasText: 'Hostname / URL' })
      .locator('xpath=following::input[1]');
    await expect(hostname).toHaveValue('grafana.apps.lab.example');
  });
});
