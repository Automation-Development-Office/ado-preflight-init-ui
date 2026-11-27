import { test, expect } from '@playwright/test';

// Real-browser check for the Documentation workspace.
//
// Server-side render tests cannot see React *updates*. A heading that appears twice in one
// article produced duplicate React keys and DOM ids; on the next navigation React kept the
// stale sections, so an article showed other documents' Goals / Risks / Overview blocks.
// That only happened after opening several articles in one session, so this spec opens every
// article in one session, twice, in opposite orders, and requires each page to be identical
// both times and identical to a fresh load.

async function openDocumentation(page) {
  await page.goto('/');
  await page.locator('.ado-tool-link', { hasText: 'Documentation' }).click();
  await expect(page.locator('.ado-docs-article')).toBeVisible({ timeout: 20_000 });
}

async function expandAllCategories(page) {
  const closed = page.locator('.ado-docs-toc-group:not(.is-open) > .ado-docs-toc-group-btn');
  for (let n = await closed.count(); n > 0; n = await closed.count()) {
    await closed.first().click();
  }
}

async function tocLabels(page) {
  return page.locator('.ado-docs-toc-link').evaluateAll(buttons => buttons.map(b => b.textContent.trim()));
}

async function signature(page) {
  return page.locator('.ado-docs-article').evaluate(article => {
    const body = article.querySelector('.ado-docs-markdown');
    const ids = [...article.querySelectorAll('[id]')].map(el => el.id);
    return {
      h1: article.querySelector('h1')?.textContent.trim() || '',
      sections: [...body.querySelectorAll('section > h2, aside > .ado-docs-callout-title')].map(el => el.textContent.trim()),
      textLength: body.innerText.length,
      duplicateIds: ids.filter((id, i) => ids.indexOf(id) !== i)
    };
  });
}

async function open(page, label, index) {
  const links = page.locator('.ado-docs-toc-link');
  const target = index === undefined
    ? links.filter({ hasText: label }).first()
    : links.nth(index);
  await target.click();
  await expect(page.locator('.ado-docs-article h1').first()).toHaveText(label);
}

test.describe('Documentation workspace in a real browser', () => {
  test.describe.configure({ timeout: 600_000 });

  test('every article is the same page no matter what was opened before it', async ({ page }) => {
    await openDocumentation(page);
    await expandAllCategories(page);
    const labels = await tocLabels(page);
    expect(labels.length).toBeGreaterThan(100);

    const forward = new Map();
    for (let i = 0; i < labels.length; i += 1) {
      await open(page, labels[i], i);
      forward.set(i, await signature(page));
    }
    const reverse = new Map();
    for (let i = labels.length - 1; i >= 0; i -= 1) {
      await open(page, labels[i], i);
      reverse.set(i, await signature(page));
    }

    const problems = [];
    for (let i = 0; i < labels.length; i += 1) {
      const label = labels[i];
      const a = forward.get(i);
      const b = reverse.get(i);
      if (a.duplicateIds.length) problems.push(`${label}: duplicate DOM ids ${a.duplicateIds.join(', ')}`);
      if (JSON.stringify(a) !== JSON.stringify(b)) {
        problems.push(`${label}: differs by navigation order (${a.sections.length} vs ${b.sections.length} sections, ${a.textLength} vs ${b.textLength} chars)`);
      }
    }
    expect(problems).toEqual([]);

    // A fresh load of three unrelated articles must match what the long session showed.
    for (const label of ['ADO Preflight Init — User Guide', 'Install AAP', 'Satellite host registration']) {
      await openDocumentation(page);
      await expandAllCategories(page);
      await open(page, label);
      expect(await signature(page)).toEqual(forward.get(labels.indexOf(label)));
    }
  });

  test('Install AAP and Satellite registration hold only their own sections after other articles', async ({ page }) => {
    await openDocumentation(page);
    await expandAllCategories(page);
    for (const label of ['ADO Product Roadmap', 'ADO Roadmap Gap Analysis', 'ADO Preflight Init — User Guide']) await open(page, label);
    for (const label of ['Install AAP', 'Satellite host registration']) {
      await open(page, label);
      const { sections } = await signature(page);
      for (const foreign of ['Goals', 'Risks', 'Target capabilities']) {
        expect(sections, `${label} shows "${foreign}"`).not.toContain(foreign);
      }
    }
  });

  test('numbered steps lay out as one sentence per step', async ({ page }) => {
    await openDocumentation(page);
    await expandAllCategories(page);
    await open(page, 'ADO Preflight Init — User Guide');
    const steps = page.locator('.ado-docs-list-steps li');
    expect(await steps.count()).toBeGreaterThan(0);
    const broken = await steps.evaluateAll(items => items
      .map(li => {
        const text = li.querySelector('.ado-docs-step-text');
        const box = text?.getBoundingClientRect();
        const row = li.getBoundingClientRect();
        // The step text must use most of the row; a sentence split into flex columns is a few px wide.
        return !text || box.width < row.width * 0.5 ? li.textContent.trim().slice(0, 60) : '';
      })
      .filter(Boolean));
    expect(broken).toEqual([]);
  });
});
