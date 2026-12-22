/**
 * Focused Configure AAP Authentication: Step 6 Workflow Progress follows the
 * reviewed operation, not generic Bootstrap Git / playbook / job-template stages.
 * Stub harness only. Never touches 8080/8099 or live AAP.
 */
import { test, expect } from '@playwright/test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { startFocusedHarness } from './focusedHarness.mjs';
import { answerScopeChoiceIfAsked } from './answerScopeChoice.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = (name) => ({ path: `test-results/focused/${name}.png`, fullPage: true });

const { publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const SPKI = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');

const SUCCESS_LOG = `
TASK [Build AAP gateway authenticators from preflight auth] ********************
ok: [localhost]
TASK [Encrypt generated vault files] *******************************************
changed: [localhost]
TASK [Gateway auth | Apply authenticators and authenticator maps] **************
changed: [localhost]
PLAY RECAP *********************************************************************
localhost                  : ok=114  changed=12  failed=0
`;

let harness;
let tmp;

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'focused-auth-progress-'));
  if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
    throw new Error('dist/ missing — run npm run build first');
  }
  harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 180 });
});

test.afterAll(async () => {
  await harness?.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.beforeEach(async () => {
  await harness.control('reset');
});

function writeAuthForm(name) {
  const form = {
    environment: 'dev',
    domain: 'example.test',
    deployment_mode: 'connected',
    components: [],
    component_apps: {},
    component_options: {},
    platform: [],
    aap: {
      enabled: true,
      hostname: 'https://aap.example.test',
      organization: 'DEV',
      oauth_token: 'CANARY-auth-progress-oauth',
      admin_username: 'admin',
      admin_password: 'CANARY-auth-progress-admin',
      vault_password: 'CANARY-auth-progress-vault',
      galaxy_setup_enabled: false,
      auth: {
        keycloak_oidc: {
          enabled: true,
          name: 'Keycloak OIDC',
          key: 'aap-gateway',
          secret: 'CANARY-auth-progress-secret',
          authorization_url: 'https://keycloak.example.test/realms/rhdev/protocol/openid-connect/auth',
          access_token_url: 'https://keycloak.example.test/realms/rhdev/protocol/openid-connect/token',
          public_key: SPKI,
          verify_ssl: true
        }
      }
    },
    git: { auto_push: false, vars_only: false, branch: 'main' },
    openshift: { api_host: 'https://api.example.test:6443', token: 'CANARY-auth-progress-ocp' },
    pre_installs: { install_aap: false, attach_aap_license: false },
    component_config: {},
    vault: { encrypt: true }
  };
  const file = path.join(tmp, name);
  fs.writeFileSync(file, JSON.stringify(form));
  return file;
}

async function importFile(page, file) {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(file);
  const apply = page.getByRole('button', { name: /^Apply to Wizard$/i });
  if (await apply.isVisible().catch(() => false)) await apply.click();
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape');
}

async function toStep6(page) {
  await page.locator('.ado-tool-link', { hasText: 'Configure AAP' }).click();
  await page.getByRole('tab', { name: /Authentication/i }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, { timeout: 20_000 });
  await page.getByRole('button', { name: 'Continue to Bootstrap', exact: true }).click();
  await expect(page.getByTestId('execution-summary')).toBeVisible({ timeout: 15_000 });
}

test('completed Configure AAP Authentication shows focused stages, not generic Git or playbook progress', async ({ page }) => {
  await importFile(page, writeAuthForm('auth.json'));
  await toStep6(page);
  await page.locator('#assistant-run-bootstrap').click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(1);
  await harness.control('logs', { text: SUCCESS_LOG });
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await expect(page.getByTestId('execution-summary')).toHaveAttribute('data-phase', 'succeeded', { timeout: 15_000 });

  const workflow = page.getByTestId('workflow-progress');
  await expect(workflow).toBeVisible({ timeout: 15_000 });
  await expect(workflow.getByTestId('focused-auth-scope')).toContainText('Configure AAP Authentication');
  await expect(workflow.getByTestId('focused-auth-scope')).toContainText('aap.example.test');
  await expect(workflow.getByTestId('focused-auth-scope')).toContainText('rhdev');
  await expect(workflow.getByTestId('focused-auth-scope')).toContainText('aap-gateway');
  await expect(workflow.locator('[data-row-id="fa-generate"]')).toContainText(/Complete/);
  await expect(workflow.locator('[data-row-id="fa-encrypt"]')).toContainText(/Complete/);
  await expect(workflow.locator('[data-row-id="fa-apply"]')).toContainText(/Complete/);
  await expect(workflow.locator('[data-row-id="fa-readback"]')).toContainText(/Not verified/);
  await expect(workflow.locator('[data-row-id="fa-complete"]')).toContainText(/Complete/);
  await expect(workflow).not.toContainText('Pushing Bootstrap repository to Git');
  await expect(workflow).not.toContainText('Scaffolding component playbooks');
  await expect(workflow).not.toContainText('Generate Contoller JT');
  await expect(workflow).not.toContainText('project sync');
  await expect(workflow).not.toContainText(/OAuth login succeeded|sign-in succeeded/i);
  await workflow.scrollIntoViewIfNeeded();
  await page.screenshot(shots('focused-auth-workflow-complete'));
});

test('failed focused authentication marks the Gateway stage Failed', async ({ page }) => {
  await importFile(page, writeAuthForm('auth-fail.json'));
  await toStep6(page);
  await page.locator('#assistant-run-bootstrap').click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(1);
  await harness.control('logs', {
    text: 'TASK [Build AAP gateway authenticators from preflight auth]\nok: [localhost]\nTASK [Gateway auth | Apply authenticators and authenticator maps]\nfatal: [localhost]: FAILED!\n'
  });
  await harness.control('outcome', { outcome: 'failed', exitCode: 2 });
  await expect(page.getByTestId('execution-summary')).toHaveAttribute('data-phase', 'failed', { timeout: 15_000 });
  const workflow = page.getByTestId('workflow-progress');
  await expect(workflow.locator('[data-row-id="fa-apply"]')).toContainText(/Failed/);
  await expect(workflow.locator('[data-row-id="fa-complete"]')).toContainText(/Failed/);
  await workflow.scrollIntoViewIfNeeded();
  await page.screenshot(shots('focused-auth-workflow-failed'));
});
