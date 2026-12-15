/**
 * Read-only Contoller execution-environment validation.
 *
 * Preflight must never silently substitute a different EE (for example
 * ee-supported-rhel9) when the configured name is missing. This module classifies
 * lookup results and decides when Bootstrap admission must require an existing EE.
 */

import { ACTION_IDS } from './runPlan.mjs';

export const EE_CHECK_VERSION = 1;

export const EE_CHECK_CODE = Object.freeze({
  ok: 'ok',
  missing_config: 'missing-config',
  unreachable: 'unreachable',
  authentication: 'authentication-failed',
  permission: 'permission-denied',
  not_found: 'execution-environment-not-found',
  org_unavailable: 'execution-environment-org-unavailable',
  stale: 'stale-check'
});

function trim(value) {
  return String(value || '').trim();
}

function hostKey(hostname) {
  return trim(hostname).replace(/\/+$/, '').toLowerCase();
}

/**
 * Non-secret fingerprint. Changing hostname, token, org, TLS, or EE name
 * invalidates a prior Check EE result. Never returns secret values.
 */
export function executionEnvironmentCheckFingerprint(aap = {}) {
  const token = trim(aap?.oauth_token);
  const secretPart = token
    ? `oauth:${token.length}:${token.slice(0, 2)}:${token.slice(-2)}`
    : 'oauth:0';
  return [
    `host:${hostKey(aap?.hostname)}`,
    `org:${trim(aap?.organization)}`,
    `ee:${trim(aap?.execution_environment)}`,
    `tls:${aap?.skip_tls_verify === true ? '0' : '1'}`,
    secretPart
  ].join('::');
}

/**
 * True when this run generates Contoller job templates that reference an EE that
 * must already exist (not created by the same run's Hub EE push).
 */
export function planRequiresExistingExecutionEnvironment(plan = {}, aap = {}) {
  if (aap?.enabled === false) return false;
  const included = Array.isArray(plan?.included)
    ? plan.included.map((op) => (typeof op === 'string' ? op : op?.id))
    : (Array.isArray(plan?.includedOperationIds) ? plan.includedOperationIds : []);
  if (!included.includes(ACTION_IDS.controllerApply)) return false;
  const eeName = trim(aap?.execution_environment);
  if (!eeName) return false;
  const creating = aap?.hub_push_ee === true && aap?.hub_ee_create_execution_environment !== false;
  if (creating) {
    const created = trim(aap?.hub_ee_execution_environment_name);
    if (created && created === eeName) return false;
  }
  return true;
}

/**
 * Compact available EE list for UI selection (name + image only).
 */
export function summarizeAvailableExecutionEnvironments(results = [], { limit = 25 } = {}) {
  const list = Array.isArray(results) ? results : [];
  const out = [];
  const seen = new Set();
  for (const row of list) {
    const name = trim(row?.name);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push({
      name,
      image: trim(row?.image || row?.summary_fields?.image || ''),
      organization: trim(
        row?.summary_fields?.organization?.name
        || (typeof row?.organization === 'string' ? row.organization : '')
        || ''
      )
    });
    if (out.length >= limit) break;
  }
  return out;
}

function organizationNameFromEe(row) {
  return trim(
    row?.summary_fields?.organization?.name
    || (row?.organization && typeof row.organization === 'object' ? row.organization.name : '')
    || (typeof row?.organization === 'string' ? row.organization : '')
  );
}

/**
 * Decide whether an exact-name Contoller EE result is usable for the selected org.
 * Global EEs (no organization) are available to every org.
 */
export function evaluateExecutionEnvironmentMatch({
  name = '',
  organization = '',
  matches = [],
  available = []
} = {}) {
  const wanted = trim(name);
  const org = trim(organization);
  const hits = (Array.isArray(matches) ? matches : []).filter((row) => trim(row?.name) === wanted);
  const availableSummary = summarizeAvailableExecutionEnvironments(available.length ? available : matches);

  if (!wanted) {
    return {
      ok: false,
      code: EE_CHECK_CODE.missing_config,
      message: 'Execution Environment name is required.',
      found: false,
      name: '',
      image: '',
      organization: '',
      available: availableSummary
    };
  }

  if (!hits.length) {
    return {
      ok: false,
      code: EE_CHECK_CODE.not_found,
      message: `Execution environment "${wanted}" was not found on Contoller.`,
      found: false,
      name: wanted,
      image: '',
      organization: '',
      available: availableSummary
    };
  }

  const hit = hits[0];
  const eeOrg = organizationNameFromEe(hit);
  // Contoller global EEs have no organization; org-scoped EEs must match the form org.
  if (eeOrg && org && eeOrg !== org) {
    return {
      ok: false,
      code: EE_CHECK_CODE.org_unavailable,
      message:
        `Execution environment "${wanted}" belongs to organization "${eeOrg}", `
        + `not "${org}". Choose an EE available to ${org}, or change Organization.`,
      found: true,
      name: wanted,
      image: trim(hit.image || ''),
      organization: eeOrg,
      available: availableSummary
    };
  }

  return {
    ok: true,
    code: EE_CHECK_CODE.ok,
    message: `Execution environment "${wanted}" is available.`,
    found: true,
    name: wanted,
    image: trim(hit.image || ''),
    organization: eeOrg || '(global)',
    available: availableSummary
  };
}

/**
 * Map transport / HTTP failures to operator-facing codes (no secrets).
 */
export function classifyExecutionEnvironmentTransportError(err = {}) {
  const status = Number(err?.status || err?.statusCode || 0);
  const message = String(err?.message || err || '');
  if (status === 401 || /HTTP 401\b/i.test(message) || /unauthorized/i.test(message)) {
    return {
      ok: false,
      code: EE_CHECK_CODE.authentication,
      message: 'Contoller authentication failed. Check the OAuth token (or admin credentials for Configure AAP).'
    };
  }
  if (status === 403 || /HTTP 403\b/i.test(message) || /forbidden/i.test(message)) {
    return {
      ok: false,
      code: EE_CHECK_CODE.permission,
      message: 'Contoller denied access to execution environments. The token may lack permission to list EEs.'
    };
  }
  if (/timeout|ENOTFOUND|ECONNREFUSED|ECONNRESET|certificate|TLS|network/i.test(message)) {
    return {
      ok: false,
      code: EE_CHECK_CODE.unreachable,
      message: 'Contoller was unreachable. Check AAP Hostname URL, network access, and TLS settings.'
    };
  }
  return {
    ok: false,
    code: EE_CHECK_CODE.unreachable,
    message: 'Contoller execution environment lookup failed.'
  };
}

/**
 * Classify a Check EE / live lookup result for Bootstrap admission or Review.
 * Server admission always performs a fresh Contoller lookup; the UI Check EE
 * result is advisory until the fingerprint still matches.
 */
export function evaluateExecutionEnvironmentAdmission({
  aap = {},
  plan = null,
  includedOperationIds = null,
  checkResult = null,
  expectedFingerprint = ''
} = {}) {
  const planLike = plan || { includedOperationIds: includedOperationIds || [] };
  if (!planRequiresExistingExecutionEnvironment(planLike, aap)) {
    return { block: false, code: '', message: '', required: false };
  }
  const fingerprint = executionEnvironmentCheckFingerprint(aap);
  if (!checkResult || typeof checkResult !== 'object') {
    return {
      block: true,
      code: EE_CHECK_CODE.not_found,
      message:
        'Execution Environment must exist on Contoller before job templates are generated. '
        + 'Use Check EE under Platform Configuration → AAP Resources.',
      required: true,
      fingerprint
    };
  }
  if (trim(expectedFingerprint) && trim(expectedFingerprint) !== fingerprint) {
    return {
      block: true,
      code: EE_CHECK_CODE.stale,
      message: 'Execution Environment check is out of date. Run Check EE again after changing AAP connection or EE name.',
      required: true,
      fingerprint
    };
  }
  if (checkResult.ok === true && checkResult.code === EE_CHECK_CODE.ok) {
    return { block: false, code: '', message: '', required: true, fingerprint };
  }
  return {
    block: true,
    code: checkResult.code || EE_CHECK_CODE.not_found,
    message: checkResult.message
      || `Execution environment "${trim(aap.execution_environment)}" was not found on Contoller.`,
    required: true,
    fingerprint,
    available: Array.isArray(checkResult.available) ? checkResult.available : []
  };
}

/**
 * Default Contoller EE name used only when the form field is empty — never as a
 * silent substitute for a typed but missing name during generate/apply.
 */
export const DEFAULT_CONTROLLER_EXECUTION_ENVIRONMENT = 'ee-supported-rhel9';
