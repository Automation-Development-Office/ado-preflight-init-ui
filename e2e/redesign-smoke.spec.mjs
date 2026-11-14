import { test, expect } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const fixtureJson = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'sample-preflight.json'
);

test.describe('redesign shell smoke', () => {
  test.describe.configure({ timeout: 90_000 });

  test('GET STARTED steps and Quick Actions are present', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText('GET STARTED')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Environment & Platform Selection', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Git configuration', exact: true })).toBeVisible();
    await expect(page.locator('.ado-tool-link', { hasText: 'Install OpenShift' })).toBeVisible();
    await expect(page.locator('.ado-tool-link', { hasText: 'Install AAP' })).toBeVisible();
    await expect(page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' })).toBeVisible();
    await expect(page.locator('.ado-tool-link', { hasText: 'Configure AAP' })).toBeVisible();
    await expect(page.locator('.ado-tool-link', { hasText: 'Onboard to AAP' })).toBeVisible();
    await expect(page.locator('.ado-tool-link', { hasText: 'Documentation' })).toBeVisible();
    await expect(page.locator('.ado-tool-link', { hasText: 'Run History' })).toBeVisible();
  });

  test('JSON import populates environment without exposing secrets in DOM dump', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /^Import JSON$/i }).click();
    await page.locator('input[type="file"]').setInputFiles(fixtureJson);
    const card = page.locator('.ado-import-summary-card');
    await expect(card.locator('.ado-import-summary-title')).toHaveText(/Configuration imported/i, { timeout: 15_000 });
    await expect(card.getByText(/ADO Preflight/i).first()).toBeVisible();
    await expect(card.getByText('Platforms', { exact: true })).toBeVisible();
    await expect(card.getByText('Components', { exact: true })).toBeVisible();
    await expect(card.getByText('Settings', { exact: true })).toBeVisible();
    await expect(card.getByText('Compatibility', { exact: true })).toBeVisible();
    await expect(card.locator('.ado-import-summary-value.is-success')).toHaveText(/Imported/i);
    await page.getByRole('button', { name: /^Apply to Wizard$/i }).click();
    await expect(page.locator('input[value="e2eclick"]')).toBeVisible({ timeout: 15_000 });
    const body = await page.locator('body').innerText();
    assertNoSecrets(body);
  });

  test('Documentation workspace opens', async ({ page }) => {
    await page.goto('/');
    await page.locator('.ado-tool-link', { hasText: 'Documentation' }).click();
    await expect(page.locator('.ado-docs-title')).toHaveText(/Documentation/i, { timeout: 15_000 });
    await expect(page.getByPlaceholder(/Search documentation/i)).toBeVisible();
    await expect(page.locator('.ado-docs-toc-heading', { hasText: 'Browse' })).toBeVisible();
  });

  test('API health endpoints respond', async ({ request }) => {
    const events = await request.get('/api/events');
    expect(events.ok()).toBeTruthy();
    const result = await request.get('/api/bootstrap/result');
    // Idle returns 404 JSON (not HTML) — same contract as live preflight.
    expect([200, 202, 404]).toContain(result.status());
    const json = await result.json();
    expect(json).toBeTruthy();
    expect(json.status === 'idle' || json.status === 'running' || typeof json === 'object').toBeTruthy();
  });

  test('wizard steps 1–6 navigate and Step 6 execution chrome is present', async ({ page }) => {
    await page.goto('/');
    // Unlock Step 4 by importing a fixture that selects OpenShift components.
    await page.getByRole('button', { name: /^Import JSON$/i }).click();
    await page.locator('input[type="file"]').setInputFiles(fixtureJson);
    await expect(page.locator('.ado-import-summary-title')).toHaveText(/Configuration imported/i, { timeout: 15_000 });
    await page.getByRole('button', { name: /^Apply to Wizard$/i }).click();
    await expect(page.locator('input[value="e2eclick"]')).toBeVisible({ timeout: 15_000 });

    const steps = [
      'Environment & Platform Selection',
      'Git configuration',
      'Platform Configuration',
      'Components & Profiles',
      'Review & Generate',
      'Bootstrap Execution'
    ];
    for (const title of steps) {
      await page.getByRole('button', { name: title, exact: true }).click();
      await expect(page.getByRole('button', { name: title, exact: true })).toHaveAttribute('aria-current', 'step');
    }
    await expect(
      page.getByText(/Workflow preview|Bootstrap Console|Run Bootstrap|Logs|Events/i).first()
    ).toBeVisible({ timeout: 10_000 });
  });

  test('Attention Needed lists OpenShift fields, highlights in red, and focuses first missing', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /^Import JSON$/i }).click();
    await page.locator('input[type="file"]').setInputFiles(fixtureJson);
    await expect(page.locator('.ado-import-summary-title')).toHaveText(/Configuration imported/i, { timeout: 15_000 });
    await page.getByRole('button', { name: /^Apply to Wizard$/i }).click();
    await expect(page.locator('input[value="e2eclick"]')).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: 'Platform Configuration', exact: true }).click();
    await page.getByRole('tab', { name: /OpenShift/i }).click();
    // Defaults may pre-fill API host; clear both required connection fields for a clean check.
    await page.locator('#field-openshift-api-host').fill('');
    await page.locator('#field-openshift-api-token').fill('');
    await expect(page.locator('.ado-attention-summary-title')).toContainText(/Attention Needed/i);
    await expect(page.locator('.ado-missing-field-link', { hasText: 'OpenShift API URL' })).toBeVisible();
    await expect(page.locator('.ado-missing-field-link', { hasText: 'OpenShift API Token' })).toBeVisible();
    await expect(page.locator('#field-openshift-api-host')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#field-openshift-api-token')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByText('OpenShift API URL is required.')).toBeVisible();
    await expect(page.getByText('OpenShift API Token is required.')).toBeVisible();

    await page.locator('.ado-missing-field-link', { hasText: 'OpenShift API URL' }).click();
    await expect(page.locator('#field-openshift-api-host')).toBeFocused({ timeout: 5_000 });

    await page.locator('#field-openshift-api-host').fill('https://api.example.com:6443');
    await expect(page.locator('#field-openshift-api-host')).toHaveAttribute('aria-invalid', 'false');
    await expect(page.getByText('OpenShift API URL is required.')).toHaveCount(0);
    await expect(page.locator('.ado-missing-field-link', { hasText: 'OpenShift API Token' })).toBeVisible();
  });

  test('Components & Profiles catalog uses AAP/ACM/ACS acronym capitalization', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /^Import JSON$/i }).click();
    await page.locator('input[type="file"]').setInputFiles(fixtureJson);
    await expect(page.locator('.ado-import-summary-title')).toHaveText(/Configuration imported/i, { timeout: 15_000 });
    await page.getByRole('button', { name: /^Apply to Wizard$/i }).click();
    await expect(page.locator('input[value="e2eclick"]')).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: 'Components & Profiles', exact: true }).click();
    await expect(page.locator('#ado-step4-profiles')).toContainText(/Automation Profile/i);
    await page.getByRole('button', { name: 'All Components', exact: true }).click();
    await page.getByPlaceholder('Search components...').fill('acm');
    await expect(page.locator('.ado-step4-row-title', { hasText: 'ACM Operator' })).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('body')).not.toContainText(/\bAcm Operator\b/);
    await page.getByPlaceholder('Search components...').fill('acs');
    await expect(page.locator('.ado-step4-row-title', { hasText: 'ACS Security' })).toBeVisible();
    await expect(page.locator('body')).not.toContainText(/\bAcs Security\b/);
    await page.getByPlaceholder('Search components...').fill('aap');
    await expect(page.locator('.ado-step4-row-title', { hasText: 'AAP Configuration' })).toBeVisible();
    await expect(page.locator('body')).not.toContainText(/\bAap Configuration\b/);
  });

  test('Step 2 Advanced Git Settings groups updates, TLS, and file handling', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Git configuration', exact: true }).click();
    await expect(page.getByText('Repository', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Verify Branch/i }).first()).toBeEnabled();
    const advancedToggle = page.getByText('Advanced Git Settings', { exact: true });
    await advancedToggle.click();
    await expect(page.locator('#ado-git-repo-updates')).toHaveText(/Repository Updates/i);
    await expect(page.locator('#ado-git-connection-security')).toHaveText(/Connection Security/i);
    await expect(page.locator('#ado-git-file-handling')).toContainText(/Existing File Handling/i);
    await expect(page.locator('#git-auto-push')).toBeVisible();
    await expect(page.locator('#git-auto-push')).not.toBeChecked();
    await expect(page.locator('#git-skip-tls-verify')).toBeVisible();
    await expect(page.locator('#git-override-group-vars-env')).toBeVisible();
    await expect(page.getByText('Replace existing environment variables')).toBeVisible();
    await expect(page.getByText('Replace existing job templates and workflows')).toBeVisible();
    await page.getByText('Git Tools', { exact: true }).click();
    await expect(page.getByRole('button', { name: /Test Git Connection/i })).toBeEnabled();
    await expect(page.getByText('Review & Publish').first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Review generated changes/i }).first()).toBeEnabled();
  });

  test('Step 4 defaults to Selected view with profiles and empty Explore action', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Environment & Platform Selection', exact: true }).click();
    await page.locator('#profile-target-openshift').click();
    await page.getByRole('button', { name: 'Components & Profiles', exact: true }).click();
    await expect(page.locator('#ado-step4-profiles')).toContainText(/Automation Profile/i);
    await expect(page.getByRole('button', { name: 'Selected', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.ado-step4-empty')).toContainText(/No components selected yet/i);
    await page.getByRole('button', { name: 'Explore Components', exact: true }).click();
    await expect(page.getByRole('button', { name: 'All Components', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByPlaceholder('Search components...')).toBeVisible();
    await expect(page.locator('.ado-step4-rows')).toBeVisible();
  });

  test('Step 1 layout uses four sections and collapses TLS Advanced', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Environment & Platform Selection', exact: true }).click();
    await expect(page.locator('.ado-setup-section-title', { hasText: 'Environment' })).toBeVisible();
    await expect(page.locator('.ado-setup-section-title', { hasText: 'Deployment Setup' })).toBeVisible();
    await expect(page.locator('.ado-setup-section-title', { hasText: 'Target Platforms' })).toBeVisible();
    await expect(page.locator('#ado-setup-security')).toContainText(/Automation Security/i);
    await expect(page.locator('#field-environment-name')).toBeVisible();
    await expect(page.locator('#field-environment-domain')).toBeVisible();
    await expect(page.locator('.ado-platform-target-grid')).toBeVisible();
    await expect(page.locator('#profile-target-openshift')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Advanced$/i })).toBeVisible();
    await expect(page.locator('#ado-tls-advanced-panel')).toHaveCount(0);
    await page.getByRole('button', { name: /^Advanced$/i }).click();
    await expect(page.locator('#ado-tls-advanced-panel')).toBeVisible();
    await expect(page.getByText('AAP / Controller API')).toBeVisible();
    await expect(page.getByText(/Under Construction/i).first()).toBeVisible();
  });

  test('Step 6 Simulation Mode checkbox is off by default and not in Download JSON', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Bootstrap Execution', exact: true }).click();
    const sim = page.locator('#ado-simulation-mode');
    await expect(sim).toBeVisible();
    await expect(sim).not.toBeChecked();
    await sim.check();
    await expect(page.getByRole('button', { name: /Run Simulation/i })).toBeVisible();
    await expect(page.locator('.ado-simulation-banner')).toContainText(/Local Generation Only/i);

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /^Download JSON$/i }).click()
    ]);
    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();
    const text = await page.evaluate(async () => {
      // Re-export via form state is covered by download event; read from page payload if needed.
      return document.body.innerText;
    });
    expect(text).not.toMatch(/"simulation"\s*:\s*true/);
    // Download file content when available
    if (downloadPath) {
      const fs = await import('node:fs');
      const raw = fs.readFileSync(downloadPath, 'utf8');
      expect(raw).not.toMatch(/"simulation"\s*:\s*true/);
      expect(raw).not.toMatch(/Simulation Mode/);
    }
  });

  test('Simulation Mode Workflow Progress shows Skipped — never 100% for apply/git', async ({ page }) => {
    const multiFixture = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      'fixtures',
      'simulation-multi-component.json'
    );
    await page.goto('/');
    await page.getByRole('button', { name: /^Import JSON$/i }).click();
    await page.locator('input[type="file"]').setInputFiles(multiFixture);
    await expect(page.locator('.ado-import-summary-title')).toHaveText(/Configuration imported/i, { timeout: 15_000 });
    await expect(page.locator('.ado-import-summary-card')).toContainText(/5 selected/i);
    await expect(page.locator('.ado-import-summary-card')).toContainText(/OpenShift/i);
    await expect(page.locator('.ado-import-summary-card')).toContainText(/AAP/i);
    await page.getByRole('button', { name: /^Apply to Wizard$/i }).click();
    await expect(page.locator('input[value="simsoak"]')).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: 'Components & Profiles', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Selected', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.getByPlaceholder('Search components...').fill('acm');
    await expect(page.locator('.ado-step4-row-title', { hasText: 'ACM Operator' })).toBeVisible({ timeout: 10_000 });
    await page.getByPlaceholder('Search components...').fill('acs');
    await expect(page.locator('.ado-step4-row-title', { hasText: 'ACS Security' })).toBeVisible();
    await page.getByPlaceholder('Search components...').fill('grafana');
    await expect(page.locator('.ado-step4-row-title', { hasText: /Grafana/i })).toBeVisible();

    await page.getByRole('button', { name: 'Bootstrap Execution', exact: true }).click();
    await page.locator('#ado-simulation-mode').check();
    await expect(page.getByRole('button', { name: /Run Simulation/i })).toBeVisible();

    const panel = page.locator('.ado-workflow-panel');
    await expect(panel).toBeVisible({ timeout: 10_000 });
    if (!(await panel.evaluate((el) => el.classList.contains('is-open')))) {
      await page.locator('.ado-workflow-toggle').click();
    }
    const skippedItems = page.locator('.ado-workflow-list li.is-skipped');
    await expect(skippedItems.filter({ hasText: /Apply Contoller objects/i })).toHaveCount(1);
    await expect(skippedItems.filter({ hasText: /Git push bootstrap repo/i })).toHaveCount(1);
    await expect(skippedItems.filter({ hasText: /Deploy ACM/i })).toHaveCount(1);
    await expect(skippedItems.filter({ hasText: /Deploy ACS/i })).toHaveCount(1);
    // Contoller YAML seed generation is local — must not be marked Skipped before the run.
    await expect(
      page.locator('.ado-workflow-list li.is-skipped').filter({ hasText: /Generate Contoller JT/i })
    ).toHaveCount(0);
    await expect(page.locator('.ado-workflow-list li').filter({ hasText: /Generate Contoller JT/i })).toHaveCount(1);
    await expect(page.locator('.ado-workflow-skipped').first()).toHaveText(/Skipped — Simulation Mode/);
    // External rows must not show a 100% progress bar.
    const count = await skippedItems.count();
    expect(count).toBeGreaterThanOrEqual(5);
    for (let i = 0; i < count; i += 1) {
      await expect(skippedItems.nth(i).locator('.ado-workflow-pct')).toHaveCount(0);
      await expect(skippedItems.nth(i).locator('.ado-workflow-skipped')).toBeVisible();
    }
    await expect(page.locator('.ado-workflow-sim-note')).toContainText(/skipped external actions/i);
  });
});

function assertNoSecrets(text) {
  expect(text).not.toMatch(/glpat-[A-Za-z0-9]/);
  expect(text).not.toMatch(/Bearer eyJ/);
  expect(text).not.toMatch(/-----BEGIN [A-Z ]*PRIVATE KEY-----/);
}
