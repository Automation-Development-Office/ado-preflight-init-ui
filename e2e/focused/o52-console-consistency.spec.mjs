/**
 * O5.2 — side-by-side Bootstrap Console consistency.
 *
 * Same viewport: standard Bootstrap Step 6 vs Install OpenShift Step 6.
 * Uses the focused harness on a free port (never 8080 or 8099). No pod rebuild.
 * No real cluster, AAP, Git, or `/api/openshift-agent/run`.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFocusedHarness } from './focusedHarness.mjs';
import { answerScopeChoiceIfAsked } from './answerScopeChoice.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(ROOT, '..', '..', 'tests', 'fixtures', 'openshift-install');
const FOCUSED = path.join(ROOT, '..', 'fixtures', 'focused-run.json');
const SHOTS = path.join(ROOT, '..', '..', 'test-results', 'focused');
const VIEWPORT = { width: 1440, height: 1100 };

const readJson = (name) => JSON.parse(fs.readFileSync(path.join(FIXTURES, name), 'utf8'));

let harness;
let tmp;

test.beforeAll(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'o52-console-'));
  const fake = path.join(tmp, 'openshift-install');
  fs.writeFileSync(fake, `#!/bin/sh
set -e
dir=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "--dir" ]; then dir="$2"; shift 2; continue; fi
  shift
done
printf 'E2E_AGENT_ISO' > "$dir/agent.x86_64.iso"
echo "fixture iso created"
`, { mode: 0o755 });
  process.env.PREFLIGHT_ISO_DIR = path.join(tmp, 'installations');
  process.env.PREFLIGHT_ISO_INSTALLER_PATH = fake;
  process.env.PREFLIGHT_ISO_INSTALLER_VERSION = '4.18.5';
  process.env.PREFLIGHT_ISO_RESERVE_BYTES = '1024';
  process.env.PREFLIGHT_ISO_PEAK_BYTES = '1024';
  process.env.PREFLIGHT_ISO_MAX_BYTES = String(1024 * 1024);
  process.env.PREFLIGHT_TOOLS_DIR = path.join(tmp, 'tools');
  process.env.PREFLIGHT_TOOLS_DOWNLOADS = 'false';
  harness = await startFocusedHarness({ mode: 'passthrough', ttlSeconds: 600 });
});

test.afterAll(async () => {
  await harness?.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

async function shotCard(page, name) {
  await page.setViewportSize(VIEWPORT);
  await page.waitForTimeout(200);
  const card = page.locator('.ado-console-card.is-workspace').first();
  await expect(card).toBeVisible({ timeout: 15_000 });
  await card.screenshot({ path: path.join(SHOTS, name) });
}

test('side-by-side: shared Bootstrap Console chrome for Bootstrap vs Install OpenShift', async ({ page }) => {
  await page.setViewportSize(VIEWPORT);

  // --- Standard Bootstrap Step 6 (Configure AAP focused fixture) ---
  await page.goto(`${harness.url}/`);
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(FOCUSED);
  const apply = page.getByRole('button', { name: /^Apply to Wizard$/i });
  if (await apply.isVisible().catch(() => false)) await apply.click();
  await expect(page.locator('input[value="e2efocus"]')).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');

  await page.locator('.ado-tool-link', { hasText: 'Configure AAP' }).click();
  await page.getByRole('tab', { name: /Galaxy/i }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  const scopeOnly = page.getByRole('button', { name: 'Configure AAP only', exact: true });
  if (await scopeOnly.isVisible().catch(() => false)) await scopeOnly.click();
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, { timeout: 20_000 });
  await page.getByRole('button', { name: 'Continue to Bootstrap', exact: true }).click();

  await expect(page.getByTestId('bootstrap-console-step6')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('ADO Bootstrap Console')).toBeVisible();
  await expect(page.getByTestId('execution-summary')).toBeVisible();
  await expect(page.getByTestId('logs-console')).toBeVisible();
  await expect(page.locator('#ado-simulation-mode')).toBeVisible();
  await expect(page.locator('#assistant-workflow-preview')).toBeVisible();
  await page.screenshot({ path: path.join(SHOTS, 'o52-step6-bootstrap-full.png') });
  await shotCard(page, 'o52-step6-bootstrap.png');

  // --- Install OpenShift Step 6 ---
  const installer = { ...readJson('connected-4.18.input.json'), disconnected: false };
  const installFile = path.join(tmp, 'install-openshift.json');
  fs.writeFileSync(installFile, JSON.stringify({
    environment: 'e2eo52',
    domain: 'example.test',
    deployment_mode: 'connected',
    components: ['openshift'],
    aap: { enabled: false, vault_password: 'CANARY-o52-e2e-vault-password' },
    git: { auto_push: false, vars_only: false, branch: 'main' },
    openshift: { api_host: 'https://127.0.0.1:9', agent_installer: installer },
    preferred_operation: 'install-openshift',
    quick_action: 'install-openshift'
  }));

  await page.goto(`${harness.url}/`);
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(installFile);
  await expect(page.locator('.ado-tool-link', { hasText: 'Install OpenShift' })).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');

  await page.locator('.ado-tool-link', { hasText: 'Install OpenShift' }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByTestId('install-openshift-review')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('install-openshift-review-continue').click();

  await expect(page.getByTestId('install-openshift-step6')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('ADO Bootstrap Console')).toBeVisible();
  await expect(page.getByTestId('execution-summary')).toBeVisible();
  await expect(page.getByTestId('execution-summary')).toHaveAttribute('data-mode', 'install-openshift');
  await expect(page.getByTestId('logs-console')).toBeVisible();
  await expect(page.getByTestId('install-iso-console')).toBeVisible();
  await expect(page.getByTestId('install-progress-panel')).toBeVisible();
  await expect(page.getByTestId('install-openshift-primary')).toBeVisible();
  // Ansible-only controls are not present for Install OpenShift.
  await expect(page.locator('#ado-simulation-mode')).toHaveCount(0);
  await expect(page.locator('#assistant-workflow-preview')).toHaveCount(0);
  await expect(page.getByTestId('planned-automation')).toHaveCount(0);
  // One Advanced section.
  await expect(page.getByTestId('install-openshift-step6-advanced')).toHaveCount(1);
  await shotCard(page, 'o52-step6-install-openshift.png');

  // Full-page pair at identical viewport for the report.
  await page.setViewportSize(VIEWPORT);
  await page.screenshot({ path: path.join(SHOTS, 'o52-step6-install-openshift-full.png') });
});
