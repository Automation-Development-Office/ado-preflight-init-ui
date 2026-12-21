/**
 * Controller project dependency refresh.
 *
 * AAP 2.5–2.6 project sync reuses collections when collections/requirements.yml
 * is unchanged, even if Hub republished the same collection version with new
 * content. Changing that file changes the Controller requirements hash and
 * forces ansible-galaxy to reinstall. Ordinary project sync success is not
 * proof that installation ran.
 *
 * Without AAP never contacts Controller.
 */

export const REQUIREMENTS_REFRESH_MARKER = 'ado-preflight-dependency-refresh';

function bool(value) {
  return value === true || value === 'true';
}

export function usingAap(data = {}) {
  return data?.aap?.enabled !== false;
}

export function replaceAllGeneratedContent(data = {}) {
  const git = data?.git || {};
  return git?.overrides?.all === true || git?.overwrite_generated === true;
}

/**
 * Effective refresh for this run.
 * `collectionContentChanged` is true when Preflight detected a same-version
 * ADO collection tarball whose checksum differs from the last recorded artifact.
 */
export function shouldRefreshControllerDependencies(data = {}, {
  collectionContentChanged = false
} = {}) {
  if (!usingAap(data)) return false;
  if (replaceAllGeneratedContent(data)) return true;
  if (bool(data?.git?.refresh_controller_dependencies)) return true;
  return collectionContentChanged === true;
}

export function refreshDecisionReason(data = {}, {
  collectionContentChanged = false
} = {}) {
  if (!usingAap(data)) return 'without-aap';
  if (replaceAllGeneratedContent(data)) return 'replace-all';
  if (bool(data?.git?.refresh_controller_dependencies)) return 'operator-selected';
  if (collectionContentChanged === true) return 'same-version-collection-changed';
  return 'not-requested';
}

export function stampRequirementsYaml(text, stamp) {
  const source = String(text || '');
  const token = String(stamp || '').trim();
  if (!token) {
    throw new Error('Dependency refresh stamp is required.');
  }
  const line = `# ${REQUIREMENTS_REFRESH_MARKER}: ${token}`;
  const marker = new RegExp(`^# ${REQUIREMENTS_REFRESH_MARKER}:.*$`, 'm');
  if (marker.test(source)) {
    return source.replace(marker, line);
  }
  const trimmed = source.replace(/\s*$/, '');
  return `${trimmed}\n${line}\n`;
}

/**
 * Controller cache-hit syncs skip the galaxy collection fetch.
 * A real reinstall reports that fetch as changed, not skipping.
 */
export function interpretProjectUpdateStdout(stdout) {
  const text = String(stdout || '');
  const fetchHeader = 'TASK [Fetch galaxy collections from collections/requirements.(yml/yaml)]';
  const idx = text.indexOf(fetchHeader);
  if (idx < 0) {
    return {
      installed: false,
      skipped: false,
      reason: 'Project update stdout did not include the Controller collection fetch task.'
    };
  }
  const rest = text.slice(idx + fetchHeader.length);
  const nextTask = rest.search(/\n(?:TASK \[|PLAY \[|PLAY RECAP)/);
  const after = nextTask >= 0 ? rest.slice(0, nextTask) : rest.slice(0, 400);
  if (/skipping:\s*\[localhost\]/.test(after)) {
    return {
      installed: false,
      skipped: true,
      reason: 'Controller skipped collection installation because the requirements cache was reused.'
    };
  }
  if (/changed:\s*\[localhost\]/.test(after) || /ok:\s*\[localhost\]/.test(after)) {
    return {
      installed: true,
      skipped: false,
      reason: 'Controller ran ansible-galaxy collection install for this project.'
    };
  }
  return {
    installed: false,
    skipped: false,
    reason: 'Controller collection fetch task did not report a completed install.'
  };
}

export function formatDependencyRefreshRecap(outcome = {}) {
  if (!outcome || outcome.requested !== true) {
    if (outcome?.reason === 'without-aap') {
      return 'Controller project dependency refresh: not applicable (Without AAP)';
    }
    return 'Controller project dependency refresh: not requested';
  }
  if (outcome.ok === true) {
    return `Controller project dependency refresh: succeeded (${outcome.reason || 'requested'}; project update ${outcome.updateId || 'unknown'})`;
  }
  return `Controller project dependency refresh: failed — ${outcome.error || outcome.reason || 'installation was not verified'}`;
}

export function sameVersionCollectionChanged({
  previous = null,
  current = null
} = {}) {
  if (!previous || !current) return false;
  const prevVersion = String(previous.version || '').trim();
  const currVersion = String(current.version || '').trim();
  const prevSha = String(previous.sha256 || '').trim();
  const currSha = String(current.sha256 || '').trim();
  if (!prevVersion || !currVersion || !prevSha || !currSha) return false;
  return prevVersion === currVersion && prevSha !== currSha;
}
