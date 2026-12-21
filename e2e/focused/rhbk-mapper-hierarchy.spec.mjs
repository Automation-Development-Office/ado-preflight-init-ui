/**
 * RHBK Step 4 hierarchy and mapper forms.
 * Focused harness only. Never touches 8080/8099.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFocusedHarness } from './focusedHarness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SHOT_DIR = path.join(ROOT, 'docs/design/p0-screenshots');

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1440, height: 900 } });

let harness;
let tmp;

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rhbk-hierarchy-'));
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
    throw new Error('dist/ missing — run npm run build first');
  }
  harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 300 });
});

test.afterAll(async () => {
  await harness?.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.beforeEach(async () => {
  await harness.control('reset');
});

function baseForm(options, rhbk = {}) {
  return {
    environment: 'DEV',
    domain: 'example.test',
    deployment_mode: 'disconnected',
    components: ['openshift'],
    component_apps: { openshift: ['rhbk'] },
    component_options: { rhbk: options },
    component_config: {
      rhbk: {
        hostname: 'keycloak.apps.example.test',
        admin_user: 'admin',
        admin_password: 'Chosen-admin-1',
        realm: 'rhdev',
        federation_name: 'LDAP',
        federation_provider: 'ldap',
        federation_ldap_url: 'ldap://idm.example.test',
        federation_bind_dn: 'uid=bind,cn=users,cn=accounts,dc=example,dc=com',
        federation_bind_password: 'bind-secret',
        federation_users_dn: 'cn=users,cn=accounts,dc=example,dc=com',
        group_mapper_sync_mode: 'READ_ONLY',
        group_mapper_membership_attribute: 'member',
        group_mapper_membership_attribute_type: 'DN',
        group_mapper_group_name_attribute: 'cn',
        group_mapper_group_object_classes: 'groupOfNames',
        group_mapper_preserve_inheritance: 'false',
        group_mapper_ignore_missing_groups: 'false',
        client_scope_name: 'groups',
        client_scope_protocol: 'openid-connect',
        client_scope_mapper_name: 'groups',
        client_scope_mapper_claim: 'groups',
        client_scope_mapper_claim_type: 'String',
        clients: [{ id: 'grafana-client', name: 'Grafana', redirect_uris: '', web_origins: '' }],
        application_token_mappers: [],
        ...rhbk
      }
    },
    aap: {
      enabled: false,
      vault_password: 'CANARY-rhbk-vault',
      hostname: 'https://127.0.0.1:9',
      organization: 'DEV',
      project: 'DEV-project',
      inventory: 'DEV-inv',
      skip_tls_verify: true
    },
    git: {
      auto_push: false,
      vars_only: false,
      branch: 'main',
      skip_tls_verify: true,
      url: 'https://git.example.test/bootstrap.git',
      token: 'glpat-E2E-RHBK-HIER'
    },
    openshift: {
      api_host: 'https://api.example.test:6443',
      token: 'CANARY-rhbk-ocp',
      apps_domain: 'apps.example.test',
      skip_tls_verify: true
    },
    pre_installs: { install_aap: false, attach_aap_license: false },
    vault: { encrypt: true }
  };
}

async function importFile(page, file) {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible({ timeout: 30_000 });
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(file);
  await page.getByText('Environment & Platform Selection', { exact: true }).first().click();
  await expect(page.locator('input[value="DEV"]')).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
}

async function openRhbkEditor(page) {
  await page.getByText('Components & Profiles', { exact: true }).first().click();
  const box = page.locator('#step4-row-app-rhbk');
  if (await box.count() === 0) {
    await page.getByRole('button', { name: /All Components|Explore Components/i }).first().click();
    const search = page.getByPlaceholder(/Search components/i);
    if (await search.isVisible().catch(() => false)) await search.fill('rhbk');
  }
  await expect(page.locator('#step4-row-app-rhbk')).toBeVisible({ timeout: 15_000 });
  if (!(await page.locator('#step4-row-app-rhbk').isChecked())) {
    await page.locator('#step4-row-app-rhbk').check();
  }
  const row = page.locator('.ado-step4-row').filter({ has: page.locator('#step4-row-app-rhbk') });
  await row.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByTestId('rhbk-option-grid')).toBeVisible({ timeout: 20_000 });
}

test('compact option grid and mapper forms render with required-field validation', async ({ page }) => {
  const file = path.join(tmp, 'hierarchy.json');
  fs.writeFileSync(file, JSON.stringify(baseForm(['federation', 'group_mapper', 'client_scopes', 'client', 'client_mappers'])));
  await importFile(page, file);
  await openRhbkEditor(page);

  const grid = page.getByTestId('rhbk-option-grid');
  await page.getByText('RHBK (Keycloak) Options', { exact: true }).scrollIntoViewIfNeeded();
  await expect(page.getByText('RHBK (Keycloak) Options', { exact: true })).toBeVisible();
  await expect(page.getByLabel('All RHBK (Keycloak) Options')).toBeVisible();
  await expect(page.getByTestId('rhbk-option-hierarchy')).toHaveCount(0);
  await expect(grid.getByText('Install RHBK', { exact: true })).toBeVisible();
  await expect(grid.getByText('Realm', { exact: true })).toBeVisible();
  await expect(grid.getByText('Application Clients', { exact: true })).toBeVisible();
  await expect(grid.getByText('Token Mappers', { exact: true })).toBeVisible();
  await expect(grid.getByText('Identity Providers', { exact: true })).toBeVisible();
  await expect(grid.getByText('LDAP Federation', { exact: true })).toBeVisible();
  await expect(grid.getByText('Group Mapping', { exact: true })).toBeVisible();
  await expect(grid.getByText('Shared Client Scopes', { exact: true })).toBeVisible();
  await expect(grid.getByText('Identity Provider Mappers')).toHaveCount(0);
  await expect(page.getByText('Requires an existing')).toHaveCount(0);
  await expect(page.getByText('Existing Keycloak connection')).toBeVisible();

  const install = grid.locator('#rhbk-option-install');
  const realm = grid.locator('#rhbk-option-realm');
  const clients = grid.locator('#rhbk-option-client');
  const tokenMappers = grid.locator('#rhbk-option-client_mappers');
  const idp = grid.locator('#rhbk-option-idp');
  const ldap = grid.locator('#rhbk-option-federation');
  const groups = grid.locator('#rhbk-option-group_mapper');
  const scopes = grid.locator('#rhbk-option-client_scopes');
  const installBox = await install.boundingBox();
  const realmBox = await realm.boundingBox();
  const clientsBox = await clients.boundingBox();
  const tokenBox = await tokenMappers.boundingBox();
  const idpBox = await idp.boundingBox();
  const ldapBox = await ldap.boundingBox();
  const groupsBox = await groups.boundingBox();
  const scopesBox = await scopes.boundingBox();
  expect(installBox && realmBox && clientsBox && tokenBox).toBeTruthy();
  expect(idpBox && ldapBox && groupsBox && scopesBox).toBeTruthy();
  expect(Math.abs(installBox.y - realmBox.y)).toBeLessThan(16);
  expect(Math.abs(realmBox.y - clientsBox.y)).toBeLessThan(16);
  expect(realmBox.x).toBeGreaterThan(installBox.x + 40);
  expect(clientsBox.x).toBeGreaterThan(realmBox.x + 40);
  expect(tokenBox.y).toBeGreaterThan(clientsBox.y + 12);
  expect(tokenBox.x).toBeGreaterThan(clientsBox.x + 8);
  expect(Math.abs(idpBox.y - ldapBox.y)).toBeLessThan(16);
  expect(Math.abs(ldapBox.y - scopesBox.y)).toBeLessThan(16);
  expect(ldapBox.x).toBeGreaterThan(idpBox.x + 40);
  expect(scopesBox.x).toBeGreaterThan(ldapBox.x + 40);
  expect(groupsBox.y).toBeGreaterThan(ldapBox.y + 12);
  expect(groupsBox.x).toBeGreaterThan(ldapBox.x + 8);
  await expect(grid.getByTestId('rhbk-option-children-client')).toBeVisible();
  await expect(grid.getByTestId('rhbk-option-children-federation')).toBeVisible();

  await grid.scrollIntoViewIfNeeded();
  await expect(page.getByLabel('All RHBK (Keycloak) Options')).toBeVisible();
  await expect(page.getByText('Existing Keycloak connection')).toBeVisible();
  await page.screenshot({
    path: path.join(SHOT_DIR, 'rhbk-configuration-compact.png'),
    fullPage: false
  });

  await page.getByRole('tab', { name: 'Application Clients' }).click();
  await expect(page.getByTestId('rhbk-config-secondary-tabs')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Clients', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Token Mappers' })).toBeVisible();
  await page.getByTestId('rhbk-config-tabs').scrollIntoViewIfNeeded();
  await page.screenshot({
    path: path.join(SHOT_DIR, 'rhbk-configuration-nested-tabs.png')
  });

  await page.getByRole('tab', { name: 'LDAP Federation' }).click();
  await expect(page.getByRole('tab', { name: 'Connection', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Group Mapping' }).click();
  await expect(page.getByText('LDAP federation provider name')).toBeVisible();
  await expect(page.getByText('LDAP groups DN')).toBeVisible();
  await expect(page.getByTestId('rhbk-discover-ldap-groups')).toBeVisible();
  await expect(page.getByText('Defaults populated from Federation configuration')).toBeVisible();
  await expect(page.locator('[data-field-path="component_config.rhbk.group_mapper_groups_dn"]')).toHaveValue('cn=groups,cn=accounts,dc=example,dc=com');
  await expect(page.locator('[data-field-path="component_config.rhbk.group_mapper_sync_mode"]')).toBeVisible();
  await expect(page.getByText(/^Claim Name$/)).toHaveCount(0);
  await page.getByText('LDAP federation provider name').scrollIntoViewIfNeeded();
  await page.screenshot({
    path: path.join(SHOT_DIR, 'rhbk-ldap-group-mapping.png')
  });

  await page.getByRole('tab', { name: 'Application Clients' }).click();
  await page.getByRole('tab', { name: 'Token Mappers' }).click();
  await page.getByRole('button', { name: 'Add groups preset' }).click();
  await expect(page.getByText('Mapper 1')).toBeVisible();
  await expect(page.getByText('Target client', { exact: true })).toBeVisible();
  await expect(page.getByText('Token claim type')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add username preset' })).toBeVisible();
  await page.getByText('Token claim type').scrollIntoViewIfNeeded();
  await page.screenshot({
    path: path.join(SHOT_DIR, 'rhbk-application-token-mappers.png')
  });

  await page.getByRole('tab', { name: 'Shared Client Scopes' }).click();
  await expect(page.getByText('Token claim name')).toBeVisible();
  await expect(page.getByText('Token claim type')).toBeVisible();
  await page.getByText('Token claim type').scrollIntoViewIfNeeded();
  await page.screenshot({
    path: path.join(SHOT_DIR, 'rhbk-shared-client-scopes.png')
  });
});

test('child-only selection opens the parent tab and does not check the parent', async ({ page }) => {
  const file = path.join(tmp, 'child-only.json');
  fs.writeFileSync(file, JSON.stringify(baseForm(['client_mappers', 'group_mapper'])));
  await importFile(page, file);
  await openRhbkEditor(page);

  await expect(page.locator('#rhbk-option-client')).not.toBeChecked();
  await expect(page.locator('#rhbk-option-client_mappers')).toBeChecked();
  await expect(page.locator('#rhbk-option-federation')).not.toBeChecked();
  await expect(page.locator('#rhbk-option-group_mapper')).toBeChecked();

  await expect(page.getByRole('tab', { name: 'Application Clients' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Clients', exact: true })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Token Mappers' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add groups preset' })).toBeVisible();

  await page.getByRole('tab', { name: 'LDAP Federation' }).click();
  await expect(page.getByRole('tab', { name: 'Connection', exact: true })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Group Mapping' })).toBeVisible();
  await expect(page.getByText('LDAP federation provider name')).toBeVisible();
  await expect(page.getByText('Group Mapping uses an existing LDAP federation provider. Federation will not be created.')).toBeVisible();
  await expect(page.getByTestId('rhbk-discover-ldap-groups')).toBeVisible();
  await expect(page.locator('#rhbk-option-federation')).not.toBeChecked();
  await expect(page.locator('#rhbk-option-client')).not.toBeChecked();
});

test('missing LDAP groups DN shows Attention Needed', async ({ page }) => {
  const file = path.join(tmp, 'missing-groups-dn.json');
  fs.writeFileSync(file, JSON.stringify(baseForm(['group_mapper'], {
    federation_users_dn: '',
    group_mapper_groups_dn: ''
  })));
  await importFile(page, file);
  await page.getByText('Components & Profiles', { exact: true }).first().click();
  await expect(page.locator('#step4-row-app-rhbk')).toBeVisible({ timeout: 15_000 });
  const row = page.locator('.ado-step4-row').filter({ has: page.locator('#step4-row-app-rhbk') });
  await expect(row.getByText(/Attention Needed/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(row.getByText('LDAP groups DN', { exact: true })).toBeVisible();
  await row.getByText('LDAP groups DN', { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({
    path: path.join(SHOT_DIR, 'rhbk-missing-required-fields.png')
  });
});
