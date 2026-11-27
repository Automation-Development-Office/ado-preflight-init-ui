/**
 * Compare test failures by identity, not by count.
 *
 * A count hides a swap: one test fixed and one broken still reads "17 failures". Identity
 * is `<test file>::<test name>` (nested subtests join their names with " > "). Line numbers
 * are not part of it, so editing a test file does not rename its failures.
 *
 * Input is the TAP stream from `node --test --test-reporter=tap`.
 */

/** @returns {{ id: string, file: string, name: string, error: string }[]} leaf failures only */
export function parseTapFailures(tap) {
  const lines = String(tap || '').split('\n');
  const failures = [];
  const stack = [];
  for (let index = 0; index < lines.length; index += 1) {
    const subtest = lines[index].match(/^(\s*)# Subtest: (.*)$/);
    if (subtest) {
      const depth = subtest[1].length / 4;
      stack.length = depth;
      stack[depth] = subtest[2];
      continue;
    }
    const result = lines[index].match(/^(\s*)not ok \d+ - (.*)$/);
    if (!result) continue;
    const depth = result[1].length / 4;
    let file = '';
    let failureType = '';
    let error = '';
    for (let look = index + 1; look < Math.min(lines.length, index + 40); look += 1) {
      if (/^\s*(not )?ok \d+ - /.test(lines[look]) || /^\s*# Subtest:/.test(lines[look])) break;
      const location = lines[look].match(/location: '.*\/([^/:']+):\d+:\d+'/);
      if (location) file = location[1];
      const type = lines[look].match(/failureType: '([^']+)'/);
      if (type) failureType = type[1];
      if (/^\s*error:/.test(lines[look])) {
        const inline = lines[look].match(/error:\s*'?(.+?)'?$/);
        error = inline && inline[1] !== '|-' ? inline[1] : (lines[look + 1] || '').trim();
      }
    }
    // A parent that failed only because a child failed is not a failure of its own.
    if (failureType === 'subtestsFailed') continue;
    const path = [...stack.slice(0, depth), result[2]].filter(Boolean);
    failures.push({ id: `${file || 'unknown'}::${path.join(' > ')}`, file: file || 'unknown', name: path.join(' > '), error: error.slice(0, 160) });
  }
  const seen = new Set();
  return failures.filter((failure) => (seen.has(failure.id) ? false : seen.add(failure.id)));
}

/**
 * @param {string[]} baselineIds  identities recorded as already failing
 * @param {string[]} currentIds   identities failing now
 */
export function compareFailures(baselineIds, currentIds) {
  const baseline = new Set(baselineIds);
  const current = new Set(currentIds);
  return {
    newFailures: [...current].filter((id) => !baseline.has(id)).sort(),
    fixed: [...baseline].filter((id) => !current.has(id)).sort(),
    unchanged: [...current].filter((id) => baseline.has(id)).sort()
  };
}
