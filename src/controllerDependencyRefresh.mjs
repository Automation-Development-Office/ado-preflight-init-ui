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

export const COLLECTION_FETCH_TASK = 'Fetch galaxy collections from collections/requirements.(yml/yaml)';
export const COLLECTION_FETCH_HEADER = `TASK [${COLLECTION_FETCH_TASK}]`;

export const REFRESH_VERIFICATION = Object.freeze({
  installed: 'installed',
  skipped: 'skipped',
  installFailed: 'install_failed',
  unverified: 'unverified'
});

function evidence(partial) {
  return {
    installed: false,
    skipped: false,
    failed: false,
    verified: false,
    verification: REFRESH_VERIFICATION.unverified,
    source: '',
    reason: 'Project update succeeded but dependency installation could not be verified.',
    ...partial
  };
}

export function looksLikeHtmlResponse(text, contentType = '') {
  if (/text\/html/i.test(String(contentType || ''))) return true;
  const start = String(text || '').trim().slice(0, 240).toLowerCase();
  return start.startsWith('<!doctype html') || start.startsWith('<html') || start.includes('<html');
}

/**
 * Stdout is usable only when Controller returned HTTP 200 with Ansible text.
 * HTTP error pages must never be treated as project-update output.
 */
export function inspectProjectUpdateStdoutResponse({
  status = 0,
  text = '',
  contentType = ''
} = {}) {
  const code = Number(status) || 0;
  const body = String(text || '');
  if (code === 401 || code === 403) {
    return {
      ok: false,
      kind: 'http_error',
      status: code,
      reason: `Controller project update stdout request was refused (HTTP ${code}).`
    };
  }
  if (code >= 400) {
    return {
      ok: false,
      kind: 'http_error',
      status: code,
      reason: `Controller project update stdout request failed (HTTP ${code}).`
    };
  }
  if (code && code !== 200) {
    return {
      ok: false,
      kind: 'http_error',
      status: code,
      reason: `Controller project update stdout request returned HTTP ${code}.`
    };
  }
  if (!body.trim()) {
    return {
      ok: false,
      kind: 'unavailable',
      status: code,
      reason: 'Controller project update stdout was empty or unavailable.'
    };
  }
  if (looksLikeHtmlResponse(body, contentType)) {
    return {
      ok: false,
      kind: 'http_error',
      status: code,
      reason: 'Controller returned an HTTP error page instead of project update stdout.'
    };
  }
  return { ok: true, kind: 'stdout', status: code || 200, text: body, reason: '' };
}

/**
 * Controller cache-hit syncs skip the galaxy collection fetch.
 * A real reinstall reports that fetch as changed, not skipping.
 */
export function interpretProjectUpdateStdout(stdout) {
  const text = String(stdout || '');
  if (looksLikeHtmlResponse(text)) {
    return evidence({
      source: 'stdout',
      reason: 'Controller returned an HTTP error page instead of project update stdout.'
    });
  }
  const idx = text.indexOf(COLLECTION_FETCH_HEADER);
  if (idx < 0) {
    return evidence({
      source: 'stdout',
      reason: 'Project update stdout did not include the Controller collection fetch task.'
    });
  }
  const rest = text.slice(idx + COLLECTION_FETCH_HEADER.length);
  const nextTask = rest.search(/\n(?:TASK \[|PLAY \[|PLAY RECAP)/);
  const after = nextTask >= 0 ? rest.slice(0, nextTask) : rest.slice(0, 400);
  if (/skipping:\s*\[localhost\]/.test(after)) {
    return evidence({
      skipped: true,
      verified: true,
      verification: REFRESH_VERIFICATION.skipped,
      source: 'stdout',
      reason: 'Controller skipped collection installation because the requirements cache was reused.'
    });
  }
  if (/failed:\s*\[localhost\]/.test(after) || /fatal:\s*\[localhost\]/.test(after)) {
    return evidence({
      failed: true,
      verified: true,
      verification: REFRESH_VERIFICATION.installFailed,
      source: 'stdout',
      reason: 'Controller collection installation failed.'
    });
  }
  if (/changed:\s*\[localhost\]/.test(after) || /ok:\s*\[localhost\]/.test(after)) {
    return evidence({
      installed: true,
      verified: true,
      verification: REFRESH_VERIFICATION.installed,
      source: 'stdout',
      reason: 'Controller ran ansible-galaxy collection install for this project.'
    });
  }
  return evidence({
    source: 'stdout',
    reason: 'Controller collection fetch task did not report a completed install.'
  });
}

function eventTaskName(event = {}) {
  return String(event.task || event.event_data?.task || '').trim();
}

/**
 * Structured project-update events are a fallback when text stdout is unavailable.
 * Success still requires a completed collection-fetch result event.
 */
export function interpretProjectUpdateEvents(events) {
  const list = Array.isArray(events) ? events : [];
  const fetchEvents = list.filter((event) => eventTaskName(event) === COLLECTION_FETCH_TASK);
  const failed = fetchEvents.find((event) => event.event === 'runner_on_failed' || event.failed === true);
  if (failed) {
    return evidence({
      failed: true,
      verified: true,
      verification: REFRESH_VERIFICATION.installFailed,
      source: 'events',
      reason: 'Controller collection installation failed.'
    });
  }
  const skipped = fetchEvents.find((event) => event.event === 'runner_on_skipped');
  if (skipped) {
    return evidence({
      skipped: true,
      verified: true,
      verification: REFRESH_VERIFICATION.skipped,
      source: 'events',
      reason: 'Controller skipped collection installation because the requirements cache was reused.'
    });
  }
  const installed = fetchEvents.find((event) => event.event === 'runner_on_ok');
  if (installed) {
    return evidence({
      installed: true,
      verified: true,
      verification: REFRESH_VERIFICATION.installed,
      source: 'events',
      reason: 'Controller ran ansible-galaxy collection install for this project.'
    });
  }
  return evidence({
    source: 'events',
    reason: 'Controller project update events did not include a completed collection fetch task.'
  });
}

/**
 * Prefer validated text stdout. Use events only when stdout cannot be verified.
 * Never report installation success without stdout or event evidence.
 */
export function verifyDependencyInstallation({
  stdoutResponse = null,
  events = null
} = {}) {
  const inspected = inspectProjectUpdateStdoutResponse(stdoutResponse || {});
  if (inspected.ok) {
    const fromStdout = interpretProjectUpdateStdout(inspected.text);
    if (fromStdout.verified) return fromStdout;
  }
  if (Array.isArray(events) && events.length) {
    const fromEvents = interpretProjectUpdateEvents(events);
    if (fromEvents.verified) return fromEvents;
  }
  const reason = inspected.ok
    ? 'Project update succeeded but dependency installation could not be verified.'
    : (inspected.reason || 'Project update succeeded but dependency installation could not be verified.');
  return evidence({
    source: inspected.ok ? 'stdout' : (inspected.kind || 'unavailable'),
    reason: inspected.ok
      ? reason
      : `${reason} Project update succeeded but dependency installation could not be verified.`
  });
}

export function formatDependencyRefreshRecap(outcome = {}) {
  if (!outcome || outcome.requested !== true) {
    if (outcome?.reason === 'without-aap') {
      return 'Controller project dependency refresh: not applicable (Without AAP)';
    }
    return 'Controller project dependency refresh: not requested';
  }
  const update = outcome.updateId || 'unknown';
  if (outcome.ok === true) {
    return `Controller project dependency refresh: succeeded (${outcome.reason || 'requested'}; project update ${update})`;
  }
  if (outcome.verification === REFRESH_VERIFICATION.skipped || outcome.skipped === true) {
    return `Controller project dependency refresh: skipped — ${outcome.error || outcome.verificationReason || 'Controller reused the requirements cache; collections were not reinstalled'} (project update ${update})`;
  }
  if (outcome.verification === REFRESH_VERIFICATION.unverified) {
    return `Controller project dependency refresh: failed — Project update succeeded but dependency installation could not be verified${outcome.error ? ` (${outcome.error})` : ''}`;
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
