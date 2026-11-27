/**
 * Which "Review & Validate" requirements apply to the run being reviewed (C4 regression fix).
 *
 * The legacy readiness list (`wizardRequirements`) was written for a full Bootstrap: it asks for an
 * environment, a target platform, platform fields for every selected component, and so on. A run
 * that carries NO components (an "AAP tabs only" run, or a focused Quick Action such as Hub or
 * Galaxy) never needs a target platform, so showing "at least one target platform (core)" next to a
 * server review that says "Problems to fix: none" is two answers to one question.
 *
 * This module answers one thing: does the run carry components? If it does, the legacy list is used
 * as is. If not, only the component-selection requirements are removed. Environment, Git, Vault,
 * AAP connection and credential requirements stay: they are real prerequisites of the AAP
 * operations too. Pure. No credential, payload or token is read or returned.
 */

import { isStandaloneRun } from './standaloneRun.mjs';

const COMPONENT_KINDS = new Set(['component', 'component-option']);

/** true / false when the server's plan says; null when there is no plan to read. */
export function previewCarriesComponents(preview) {
  if (!preview || typeof preview !== 'object' || !Array.isArray(preview.included)) return null;
  return preview.included.some((op) => op && COMPONENT_KINDS.has(op.kind));
}

/**
 * Does the run being reviewed carry components?
 *
 *   focused  the server's review decides (the client never resolves a focused plan). While there is
 *            no review yet nothing runs and the Run gate is closed, so: no.
 *   legacy / stale  today's rule: a saved "Run AAP tabs only" flag drops every component, anything
 *            else is a full Bootstrap that does carry them. Unchanged for a full Bootstrap.
 */
export function runCarriesComponents({ kind = 'legacy', preview = null, data = null } = {}) {
  if (kind === 'focused') return previewCarriesComponents(preview) === true;
  return !isStandaloneRun(data);
}

const PLATFORM_REQUIREMENT = /target platform|^Platform for /i;

/**
 * @param {{core?: string[], components?: string[], git?: string[], aap?: string[]}} requirements
 * @param {{carriesComponents: boolean}} options
 * @returns the same shape; a new object. Unchanged content when the run carries components.
 */
export function scopeRequirementsToRun(requirements, { carriesComponents = true } = {}) {
  const source = requirements && typeof requirements === 'object' ? requirements : {};
  if (carriesComponents) return { ...source };
  const out = { ...source };
  out.core = (Array.isArray(source.core) ? source.core : []).filter((m) => !PLATFORM_REQUIREMENT.test(String(m)));
  if ('components' in source) out.components = [];
  return out;
}
