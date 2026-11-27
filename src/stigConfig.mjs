/**
 * STIG hardening form rules (Preflight Init).
 *
 * UI = form only. The behaviour lives in the infra.automation_development_office
 * role `rhel_stig_cac`. These helpers only decide what the form shows and
 * which fields are required. The keys written to `component_config.stig`
 * are the ones `overlay_preflight_component_values.py` reads:
 *   profile, mode, remediation_approved, recovery_confirmed,
 *   controls, allow_protected.
 */

export const STIG_PROFILES = ['RHEL 8 STIG', 'RHEL 9 STIG', 'RHEL 10 STIG'];

/** Audit is the default. Only Remediate changes managed hosts. */
export const STIG_MODES = [
  {
    value: 'audit',
    label: 'Audit',
    changesHosts: false,
    help: 'Scan only. Changes nothing on the hosts. Needs OpenSCAP and the SCAP content already installed.'
  },
  {
    value: 'prepare',
    label: 'Prepare',
    changesHosts: true,
    help: 'Installs OpenSCAP and the SCAP Security Guide packages. Changes no STIG setting.'
  },
  {
    value: 'remediate',
    label: 'Remediate',
    changesHosts: true,
    help: 'Applies fixes for the controls you list, then scans again. Needs approval and a recovery confirmation.'
  },
  {
    value: 'verify',
    label: 'Verify',
    changesHosts: false,
    help: 'Scan only, like Audit, but the job fails if any selected control is not compliant.'
  }
];

export const DEFAULT_STIG_CONFIG = Object.freeze({
  profile: 'RHEL 9 STIG',
  mode: 'audit',
  remediation_approved: false,
  recovery_confirmed: false,
  controls: '',
  allow_protected: ''
});

export const STIG_MODE_VALUES = STIG_MODES.map(m => m.value);

const trim = v => String(v ?? '').trim();

export function stigMode(cfg) {
  const mode = trim(cfg?.mode).toLowerCase();
  return STIG_MODE_VALUES.includes(mode) ? mode : 'audit';
}

/**
 * Split a controls box into unique names. Accepts a string (commas,
 * semicolons, whitespace) or an array. Same rule as the playbook seed and
 * `stig_control_list` in the overlay.
 */
export function parseControlList(value) {
  const raw = Array.isArray(value) ? value.map(v => String(v ?? '')) : [String(value ?? '')];
  const seen = new Set();
  const out = [];
  raw.join('\n').split(/[\s,;]+/).forEach(item => {
    const name = item.trim();
    if (name && !seen.has(name)) {
      seen.add(name);
      out.push(name);
    }
  });
  return out;
}

/** Remediate and Verify must name controls. Audit may scan the whole profile. */
export function stigControlsRequired(cfg) {
  const mode = stigMode(cfg);
  return mode === 'remediate' || mode === 'verify';
}

/** Labels used by componentReadiness and fieldFocus. */
export const STIG_MISSING = {
  controls: 'STIG controls',
  approval: 'Remediation approval',
  recovery: 'Recovery confirmation'
};

export function missingStig(data) {
  const cfg = (data?.component_config && data.component_config.stig) || {};
  const missing = [];
  const mode = stigMode(cfg);
  if (stigControlsRequired(cfg) && parseControlList(cfg.controls).length === 0) {
    missing.push(STIG_MISSING.controls);
  }
  if (mode === 'remediate') {
    if (cfg.remediation_approved !== true) missing.push(STIG_MISSING.approval);
    if (cfg.recovery_confirmed !== true) missing.push(STIG_MISSING.recovery);
  }
  return missing;
}

/** Text for the controls box. Accepts a string or an imported array. */
export function controlListText(value) {
  return Array.isArray(value) ? value.join('\n') : String(value ?? '');
}

/**
 * Shape written to preflight JSON.
 * - Approval flags are cleared when the mode does not need them, so an old
 *   approval cannot ride along with a later mode change.
 * - Controls are exported as lists.
 * - The retired `remediate` key is dropped. The collection ignores it too.
 */
export function normalizeStigConfig(cfg) {
  const next = { ...DEFAULT_STIG_CONFIG, ...(cfg || {}) };
  next.mode = stigMode(next);
  next.remediation_approved = next.mode === 'remediate' && next.remediation_approved === true;
  next.recovery_confirmed = next.mode === 'remediate' && next.recovery_confirmed === true;
  next.controls = parseControlList(next.controls);
  next.allow_protected = parseControlList(next.allow_protected);
  delete next.remediate;
  return next;
}
