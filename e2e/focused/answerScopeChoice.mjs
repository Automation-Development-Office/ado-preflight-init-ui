/**
 * After Configure AAP / Configure OpenShift Next, answer the restored
 * "What should this run cover?" question when Step 4 has components the
 * operation does not own. Keep editing is never chosen here.
 */
export async function answerScopeChoiceIfAsked(page, mode = 'quick-only') {
  const popup = page.getByTestId('run-scope-choice');
  const appeared = await popup.waitFor({ state: 'visible', timeout: 2500 }).then(() => true).catch(() => false);
  if (!appeared) return false;
  const testId = mode === 'wizard' ? 'run-scope-wizard' : `run-scope-${mode}`;
  await popup.getByTestId(testId).click();
  await popup.waitFor({ state: 'hidden', timeout: 10_000 });
  return true;
}
