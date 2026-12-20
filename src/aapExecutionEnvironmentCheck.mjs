/**
 * Read-only Contoller execution-environment validation.
 *
 * Preflight must never silently substitute a different EE (for example
 * ee-supported-rhel9) when the configured name is missing. Lookup is exact
 * name plus the selected organization. Accessible global EEs are allowed.
 * This module classifies lookup results and decides when Bootstrap admission
 * must require an existing EE.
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
  ambiguous: 'execution-environment-ambiguous',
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
 * An empty selected name still requires a check so admission can fail clearly.
 */
export function planRequiresExistingExecutionEnvironment(plan = {}, aap = {}) {
  if (aap?.enabled === false) return false;
  const included = Array.isArray(plan?.included)
    ? plan.included.map((op) => (typeof op === 'string' ? op : op?.id))
    : (Array.isArray(plan?.includedOperationIds) ? plan.includedOperationIds : []);
  if (!included.includes(ACTION_IDS.controllerApply)) return false;
  const eeName = trim(aap?.execution_environment);
  const creating = aap?.hub_push_ee === true && aap?.hub_ee_create_execution_environment !== false;
  if (creating && eeName) {
    const created = trim(aap?.hub_ee_execution_environment_name);
    if (created && created === eeName) return false;
  }
  return true;
}

export function organizationNameFromEe(row) {
  return trim(
    row?.summary_fields?.organization?.name
    || (row?.organization && typeof row.organization === 'object' ? row.organization.name : '')
    || (typeof row?.organization === 'string' ? row.organization : '')
  );
}

/**
 * True when the EE is global or belongs to the selected organization.
 */
export function executionEnvironmentAvailableToOrganization(row, organization = '') {
  const org = trim(organization);
  const eeOrg = organizationNameFromEe(row);
  if (!eeOrg) return true;
  if (!org) return true;
  return eeOrg === org;
}

/**
 * Compact available EE list for UI selection (name + image + organization).
 * When organization is set, keep global EEs and EEs in that organization.
 */
export function summarizeAvailableExecutionEnvironments(results = [], { limit = 25, organization = '' } = {}) {
  const list = Array.isArray(results) ? results : [];
  const org = trim(organization);
  const out = [];
  const seen = new Set();
  for (const row of list) {
    const name = trim(row?.name);
    if (!name || seen.has(name)) continue;
    if (org && !executionEnvironmentAvailableToOrganization(row, org)) continue;
    seen.add(name);
    out.push({
      name,
      image: trim(row?.image || row?.summary_fields?.image || ''),
      organization: organizationNameFromEe(row)
    });
    if (out.length >= limit) break;
  }
  return out;
}

function imageFromEe(row) {
  return trim(row?.image || row?.summary_fields?.image || '');
}

/**
 * Decide whether an exact-name Contoller EE result is usable for the selected org.
 * Global EEs (no organization) are available to every org.
 * Same name in more than one usable scope is ambiguous.
 */
export function evaluateExecutionEnvironmentMatch({
  name = '',
  organization = '',
  matches = [],
  available = []
} = {}) {
  const wanted = trim(name);
  const org = trim(organization);
  const namedHits = (Array.isArray(matches) ? matches : []).filter((row) => trim(row?.name) === wanted);
  const usableHits = namedHits.filter((row) => executionEnvironmentAvailableToOrganization(row, org));
  const availableSummary = summarizeAvailableExecutionEnvironments(
    available.length ? available : matches,
    { organization: org }
  );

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

  if (!namedHits.length) {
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

  if (!usableHits.length) {
    const hit = namedHits[0];
    const eeOrg = organizationNameFromEe(hit);
    return {
      ok: false,
      code: EE_CHECK_CODE.org_unavailable,
      message:
        `Execution environment "${wanted}" belongs to organization "${eeOrg}", `
        + `not "${org}". Choose an EE available to ${org}, or change Organization.`,
      found: true,
      name: wanted,
      image: imageFromEe(hit),
      organization: eeOrg,
      available: availableSummary
    };
  }

  if (usableHits.length > 1) {
    const scopes = usableHits.map((row) => organizationNameFromEe(row) || '(global)').join(', ');
    return {
      ok: false,
      code: EE_CHECK_CODE.ambiguous,
      message:
        `Execution environment "${wanted}" is ambiguous for organization "${org || '(none)'}": `
        + `found in ${scopes}. Choose a unique EE name for this organization.`,
      found: true,
      name: wanted,
      image: '',
      organization: org,
      available: availableSummary
    };
  }

  const hit = usableHits[0];
  const eeOrg = organizationNameFromEe(hit);
  return {
    ok: true,
    code: EE_CHECK_CODE.ok,
    message: `Execution environment "${wanted}" is available.`,
    found: true,
    name: wanted,
    image: imageFromEe(hit),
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
  if (!trim(aap?.execution_environment)) {
    return {
      block: true,
      code: EE_CHECK_CODE.missing_config,
      message: 'Execution Environment name is required for Using AAP job templates.',
      required: true,
      fingerprint
    };
  }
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
 * Default Contoller EE name used only as the first-run form suggestion.
 * Never a silent substitute for a typed or imported name during generate/apply.
 */
export const DEFAULT_CONTROLLER_EXECUTION_ENVIRONMENT = 'ee-supported-rhel9';
