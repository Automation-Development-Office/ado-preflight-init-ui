/**
 * Single contract: operator Install AAP vs standalone license attach.
 *
 * Collection-facing `component_config.aap.install_during_bootstrap` may be true for
 * license activation overlays. Preflight must NEVER treat that flag alone as
 * "Install Ansible Automation Platform" (operator install). Only
 * `pre_installs.install_aap === true` means operator installation.
 */

function truthy(value) {
  return value === true || value === 'true' || value === 1 || value === '1';
}

/** Full AAP operator / installer run (Install AAP Quick Action). */
export function installAapFullRequested(data = {}) {
  return truthy(data?.pre_installs?.install_aap);
}

/**
 * Standalone license activation against an existing AAP.
 * Mutually exclusive with a full Install AAP request.
 */
export function attachAapLicenseRequested(data = {}) {
  if (installAapFullRequested(data)) return false;
  return truthy(data?.pre_installs?.attach_aap_license)
    || truthy(data?.pre_installs?.aap?.license_only)
    || truthy(data?.component_config?.aap?.license_only);
}

/**
 * Operator installation only — never license-only, never sticky
 * install_during_bootstrap by itself.
 *
 * Use this for Planned Automation, execution-plan flags, Simulation blockers,
 * and any UI that says "Install AAP".
 */
export function installAapOperatorRequested(data = {}) {
  return installAapFullRequested(data);
}

/**
 * True when this run is license activation without operator install.
 */
export function licenseAttachOnlyRequested(data = {}) {
  return attachAapLicenseRequested(data) && !installAapFullRequested(data);
}

/**
 * Collection overlay may still set install_during_bootstrap for license attach.
 * That is not operator install. Prefer installAapOperatorRequested for UI/planning.
 *
 * @deprecated Prefer installAapOperatorRequested / attachAapLicenseRequested.
 */
export function installAapRequested(data = {}) {
  return installAapOperatorRequested(data);
}
