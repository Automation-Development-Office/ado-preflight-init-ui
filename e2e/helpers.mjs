import { expect } from '@playwright/test';

export async function openPreflight(page) {
  await page.goto('/');
  // Brand line is a styled div in the masthead (not a heading role).
  await expect(page.locator('#ado-masthead')).toContainText(/Ansible Automation Pre-Flight INIT/i);
  await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible();
}

function labeledInput(page, label) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return page
    .locator('.pf-v6-c-form__label-text')
    .filter({ hasText: new RegExp(escaped) })
    .first()
    .locator('xpath=following::input[1]');
}

/** Fill the text input for a PatternFly form label. */
export async function fillFormGroup(page, label, value) {
  await labeledInput(page, label).fill(value);
}

/** Legacy click-through titles → current redesign nav labels. */
const WIZARD_STEP_ALIASES = {
  'Core Environment': 'Environment & Platform Selection',
  'Component Configuration': 'Components & Profiles',
  'Configure Components': 'Components & Profiles',
  'Platform Configuration & Profiles': 'Platform Configuration',
  'Git Configuration': 'Git configuration',
  'Review': 'Review & Generate',
  'Bootstrap': 'Bootstrap Execution'
};

export async function expandWizardStep(page, stepNumber, title) {
  const modern = WIZARD_STEP_ALIASES[title] || title;
  const button = page
    .getByRole('button', { name: modern, exact: true })
    .or(page.getByRole('button', { name: new RegExp(`Step ${stepNumber}\\.\\s+${title}`) }));
  await expect(button.first()).toBeVisible();
  const target = button.first();
  // Redesign uses aria-current=step; older shells used aria-expanded.
  const expanded = await target.getAttribute('aria-expanded');
  const current = await target.getAttribute('aria-current');
  if (expanded === 'false' || (expanded == null && current !== 'step')) {
    await target.click();
  }
  if (expanded != null) {
    await expect(target).toHaveAttribute('aria-expanded', 'true');
  } else {
    await expect(target).toHaveAttribute('aria-current', 'step');
  }
}

/**
 * Click a platform control. Do not use locator.check() — selecting a platform
 * remounts the wizard, so Playwright never sees the original input stay checked.
 */
export async function selectTargetPlatform(page, group) {
  await page.locator(`#profile-target-${group}`).click();
}

export async function checkAppBesideButton(page, name) {
  const button = page.getByRole('button', { name, exact: true }).first();
  await button.scrollIntoViewIfNeeded();
  await button.locator('xpath=preceding-sibling::*//input[@type="checkbox"]').click();
}

/** PatternFly 6 often leaves checkbox/radio accessible names empty; caption is a sibling. */
export async function clickControlByCaption(page, caption, type = 'checkbox') {
  const named = page.getByRole(type, { name: caption, exact: true });
  if (await named.count()) {
    await named.first().scrollIntoViewIfNeeded();
    await named.first().click();
    return;
  }
  const captionNode = page.getByText(caption, { exact: true }).first();
  await captionNode.scrollIntoViewIfNeeded();
  await captionNode.locator(`xpath=preceding::input[@type="${type}"][1]`).click();
}

export async function clickEveryTab(scope) {
  const tabs = scope.getByRole('tab');
  const count = await tabs.count();
  expect(count).toBeGreaterThan(0);
  for (let index = 0; index < count; index += 1) {
    const tab = tabs.nth(index);
    await tab.scrollIntoViewIfNeeded();
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
  }
  return count;
}

export async function clickContinue(page, name) {
  await page.getByRole('button', { name, exact: true }).click();
}

export async function expectShowHide(page, label) {
  const input = labeledInput(page, label);
  const toggle = page
    .locator('.pf-v6-c-form__label-text')
    .filter({ hasText: new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) })
    .first()
    .locator('xpath=following::button[normalize-space()="Show" or normalize-space()="Hide"][1]');
  await expect(input).toHaveAttribute('type', 'password');
  await toggle.click();
  await expect(input).toHaveAttribute('type', 'text');
  await toggle.click();
  await expect(input).toHaveAttribute('type', 'password');
}
