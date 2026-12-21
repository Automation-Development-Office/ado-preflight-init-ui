/**
 * Recap text for generated collections/requirements.yml.
 *
 * Controller collection install always uses Hub/Galaxy names. Hub publish
 * checkboxes only control whether Preflight uploads collections; they do not
 * switch generation back to vendored type:dir trees.
 */

import fs from 'fs';
import path from 'path';

export const HUB_REQUIREMENTS_RECAP_HUB_NAMES = 'written (Hub/Galaxy names)';
export const HUB_REQUIREMENTS_RECAP_TYPE_DIR =
  'generated file still contains type:dir — Controller will not pull those collections from Hub';
export const HUB_REQUIREMENTS_RECAP_MISSING = 'not generated';
export const HUB_REQUIREMENTS_RECAP_VARS_ONLY = 'skipped (vars/vault only)';
export const HUB_REQUIREMENTS_RECAP_NO_HUB_NAMES =
  'generated, but Hub collection names were not found';

export function describeHubRequirementsRecap({
  requirementsText = '',
  varsOnly = false
} = {}) {
  if (varsOnly === true) {
    return HUB_REQUIREMENTS_RECAP_VARS_ONLY;
  }
  const text = String(requirementsText || '');
  if (!text.trim()) {
    return HUB_REQUIREMENTS_RECAP_MISSING;
  }
  if (/^\s*type:\s*dir\s*$/m.test(text) || /\btype:\s*dir\b/.test(text)) {
    return HUB_REQUIREMENTS_RECAP_TYPE_DIR;
  }
  if (/^\s*-\s*name:\s*\S+/m.test(text) || /^\s*name:\s*\S+/m.test(text)) {
    return HUB_REQUIREMENTS_RECAP_HUB_NAMES;
  }
  return HUB_REQUIREMENTS_RECAP_NO_HUB_NAMES;
}

export function readGeneratedRequirementsText(repoDir) {
  if (!repoDir) return '';
  const reqPath = path.join(repoDir, 'collections', 'requirements.yml');
  try {
    return fs.readFileSync(reqPath, 'utf8');
  } catch {
    return '';
  }
}

export function hubRequirementsRecapLine(data, repoDir) {
  const varsOnly = data?.git?.vars_only === true;
  const requirementsText = varsOnly ? '' : readGeneratedRequirementsText(repoDir);
  return `AAP Hub/Galaxy requirements.yml: ${describeHubRequirementsRecap({
    requirementsText,
    varsOnly
  })}`;
}
