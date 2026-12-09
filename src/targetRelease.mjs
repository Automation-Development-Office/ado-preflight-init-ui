/**
 * One authoritative OpenShift target release (O4.3).
 *
 * The release selector in Cluster details (`openshift.agent_installer.openshift_version`) is the
 * only place a person chooses the release the new cluster runs. Option C used to carry a second
 * field, `autoshift.openshift_patch_version`. That field is no longer shown. It is still read, so a
 * saved profile or imported JSON that has it keeps working, and it is still the key AutoShift's
 * `clusterInstall.openshiftVersion` is derived from.
 *
 * Rules, all pure (no I/O, no clock):
 *
 *   - The selector wins. The AutoShift value is derived from it: `derivedPatchVersion`.
 *   - AutoShift needs an exact release (major.minor.patch). A minor such as `5.0` is never turned
 *     into a patch here. Choosing a patch is the person's decision, made in the selector.
 *   - `5.0` is never rewritten to `4.22`, and nothing is ever rounded down.
 *   - A legacy value that only adds a patch to the selector's minor (selector `4.20`, legacy
 *     `4.20.8`) is the person's earlier choice. It is used, and shown as such, until they select it
 *     in the selector.
 *   - A legacy value that disagrees with the selector is a conflict. Neither value is dropped and
 *     nothing is guessed. The person resolves it with `resolveReleaseConflict`.
 *   - A legacy value is never required, and is never deleted by this module unless the caller
 *     applies `resolveReleaseConflict`, `adoptLegacyRelease` or `setSharedRelease`.
 */

import { parseRelease } from './openshiftReleaseMatrix.mjs';

export const EXACT_RELEASE = /^\d+\.\d+\.\d+$/;

const text = (value) => String(value ?? '').trim();

export const RELATIONSHIPS = Object.freeze({
  NONE: 'none',
  SHARED_ONLY: 'shared_only',
  MATCHING: 'matching',
  LEGACY_REFINES: 'legacy_refines',
  LEGACY_ONLY: 'legacy_only',
  CONFLICT: 'conflict'
});

export const RELEASE_STATUSES = Object.freeze({
  EXACT: 'exact',
  MINOR_ONLY: 'minor_only',
  NOT_EXACT: 'not_exact',
  INVALID: 'invalid',
  MISSING: 'missing',
  CONFLICT: 'conflict'
});

/**
 * A value is only repeated in a message when it is a release. Anything else, such as a secret
 * pasted into the field by mistake, is described and never echoed.
 */
export const displayRelease = (value) => (parseRelease(value) ? text(value) : (text(value) ? 'a value that is not a release' : 'nothing'));

const isExact = (value) => EXACT_RELEASE.test(text(value)) && Boolean(parseRelease(value));

/**
 * @param {object} agent  `openshift.agent_installer`
 * @returns {{
 *   shared: string, legacy: string,
 *   relationship: string, status: string,
 *   exact: string, derivedPatchVersion: string, minor: string,
 *   source: 'shared'|'legacy'|'',
 *   conflict: null | { shared: string, legacy: string, reason: string },
 *   message: string
 * }}
 */
export function resolveTargetRelease(agent) {
  const shared = text(agent?.openshift_version);
  const legacy = text(agent?.autoshift?.openshift_patch_version);
  const sharedParsed = parseRelease(shared);
  const legacyParsed = parseRelease(legacy);

  let relationship;
  let conflict = null;
  if (!legacy) {
    relationship = shared ? RELATIONSHIPS.SHARED_ONLY : RELATIONSHIPS.NONE;
  } else if (!shared) {
    relationship = RELATIONSHIPS.LEGACY_ONLY;
  } else if (legacy === shared) {
    relationship = RELATIONSHIPS.MATCHING;
  } else if (sharedParsed && legacyParsed && sharedParsed.minorKey === legacyParsed.minorKey) {
    if (!sharedParsed.exact && isExact(legacy)) {
      relationship = RELATIONSHIPS.LEGACY_REFINES;
    } else if (sharedParsed.exact && !legacyParsed.exact) {
      // The legacy value only names the minor the selector's release belongs to.
      relationship = RELATIONSHIPS.MATCHING;
    } else {
      relationship = RELATIONSHIPS.CONFLICT;
      conflict = { shared, legacy, reason: 'different_release' };
    }
  } else {
    relationship = RELATIONSHIPS.CONFLICT;
    conflict = {
      shared,
      legacy,
      reason: sharedParsed && legacyParsed ? 'different_minor' : 'not_a_release'
    };
  }

  const base = { shared, legacy, relationship, conflict, sharedLabel: displayRelease(shared), legacyLabel: displayRelease(legacy) };
  if (relationship === RELATIONSHIPS.CONFLICT) {
    return {
      ...base,
      status: RELEASE_STATUSES.CONFLICT,
      exact: '',
      derivedPatchVersion: '',
      minor: '',
      source: '',
      message: conflictMessage(conflict)
    };
  }

  const source = relationship === RELATIONSHIPS.LEGACY_ONLY || relationship === RELATIONSHIPS.LEGACY_REFINES ? 'legacy' : (shared ? 'shared' : '');
  const effective = source === 'legacy' ? legacy : shared;
  const parsed = parseRelease(effective);
  if (!effective) {
    return { ...base, status: RELEASE_STATUSES.MISSING, exact: '', derivedPatchVersion: '', minor: '', source: '', message: 'No OpenShift release is selected. Select one in Cluster details.' };
  }
  if (!parsed) {
    return { ...base, status: RELEASE_STATUSES.INVALID, exact: '', derivedPatchVersion: '', minor: '', source, message: `${displayRelease(effective) === 'nothing' ? 'The value' : 'The value entered'} is not an OpenShift release. Select one in Cluster details.` };
  }
  if (isExact(effective)) {
    return { ...base, status: RELEASE_STATUSES.EXACT, exact: effective, derivedPatchVersion: effective, minor: parsed.minorKey, source, message: '' };
  }
  if (!parsed.exact) {
    return {
      ...base,
      status: RELEASE_STATUSES.MINOR_ONLY,
      exact: '',
      derivedPatchVersion: '',
      minor: parsed.minorKey,
      source,
      message: `AutoShift provisioning needs an exact release (major.minor.patch). The release selector holds ${effective}, which is a minor version. Pick a patch release in Cluster details. Preflight does not choose one for you.`
    };
  }
  return {
    ...base,
    status: RELEASE_STATUSES.NOT_EXACT,
    exact: '',
    derivedPatchVersion: '',
    minor: parsed.minorKey,
    source,
    message: `AutoShift provisioning needs an exact release (major.minor.patch). ${effective} is a pre-release or build identifier. Select a released patch in Cluster details.`
  };
}

/**
 * The release to show and to assess compatibility for: the most specific release the person
 * chose. In a conflict the selector is shown (it is the authoritative field) and validation
 * blocks until the conflict is resolved.
 */
export function effectiveRelease(resolution) {
  if (resolution.status === RELEASE_STATUSES.CONFLICT) return resolution.shared;
  return resolution.exact || (resolution.source === 'legacy' ? resolution.legacy : resolution.shared);
}

function conflictMessage(conflict) {
  const what = {
    different_release: 'a different release of the same minor',
    different_minor: 'a different minor version',
    not_a_release: 'a value that is not an OpenShift release'
  }[conflict.reason] || 'a different value';
  return `The release selector says ${displayRelease(conflict.shared)} but an earlier Option C setting says ${displayRelease(conflict.legacy)} (${what}). Choose which one to keep. Neither was changed.`;
}

/** Plain-English notes for a resolution, for the method validator. Errors block, warnings do not. */
export function targetReleaseFindings(resolution) {
  const errors = [];
  const warnings = [];
  const missing = [];
  if (resolution.status === RELEASE_STATUSES.CONFLICT) {
    errors.push(resolution.message);
    missing.push('OpenShift release conflict');
  } else if (resolution.status !== RELEASE_STATUSES.EXACT) {
    errors.push(resolution.message);
    missing.push('OpenShift version (x.y.z)');
  } else if (resolution.source === 'legacy') {
    warnings.push(`AutoShift will provision OpenShift ${resolution.exact}, a release saved in an earlier Option C field. Select ${resolution.exact} in the release selector in Cluster details to make the selector the one source of the release.`);
  }
  return { errors, warnings, missing };
}

/** A copy of `agent` with the legacy Option C patch value cleared. Everything else is kept. */
function withoutLegacy(agent) {
  const next = { ...(agent || {}) };
  if (next.autoshift && typeof next.autoshift === 'object') {
    next.autoshift = { ...next.autoshift, openshift_patch_version: '' };
  }
  return next;
}

/**
 * The person resolved a conflict.
 * `choice` is `shared` (keep the selector) or `legacy` (keep the earlier Option C value).
 * The kept value becomes the selector's value and the legacy field is emptied, so the conflict
 * cannot return. Any other choice changes nothing.
 */
export function resolveReleaseConflict(agent, choice) {
  const current = resolveTargetRelease(agent);
  if (choice === 'legacy' && current.legacy) {
    return { ...withoutLegacy(agent), openshift_version: current.legacy };
  }
  if (choice === 'shared') return withoutLegacy(agent);
  return { ...(agent || {}) };
}

/** Make the earlier Option C release the selector's release (no conflict case). */
export function adoptLegacyRelease(agent) {
  const current = resolveTargetRelease(agent);
  if (current.status === RELEASE_STATUSES.CONFLICT || !current.legacy || current.source !== 'legacy') return { ...(agent || {}) };
  return { ...withoutLegacy(agent), openshift_version: current.legacy };
}

/**
 * The person selected a release in the selector. That is an explicit choice in the one
 * authoritative place, so an earlier Option C value that names a different release is retired and
 * reported (`retiredLegacy`), not left to turn into a conflict nobody asked for.
 * A value that does not change the release changes nothing.
 */
export function setSharedRelease(agent, value) {
  const next = { ...(agent || {}), openshift_version: value };
  const legacy = text(agent?.autoshift?.openshift_patch_version);
  if (!legacy || text(value) === text(agent?.openshift_version)) return { agent: next, retiredLegacy: '' };
  if (text(value) === legacy) return { agent: withoutLegacy(next), retiredLegacy: '' };
  return { agent: withoutLegacy(next), retiredLegacy: legacy };
}
