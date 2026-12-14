/**
 * Resolved Bootstrap execution plan for Step 5 Review.
 * Mirrors live POST /api/bootstrap scaffolding flags (not Simulation / Generate Only).
 * Keep generate/apply/push formulas aligned with server.js handleScaffoldingRequest.
 */

import {
  attachAapLicenseRequested,
  installAapOperatorRequested,
  licenseAttachOnlyRequested
} from './aapOperationFlags.mjs';
import { applyStandaloneRun, isStandaloneRun } from './standaloneRun.mjs';

function truthy(value) {
  return value === true || value === 'true' || value === 1 || value === '1';
}

function hasText(value) {
  return Boolean(String(value || '').trim());
}

export function aapEnabled(data) {
  return data?.aap?.enabled !== false;
}

/** Operator Install AAP only — never license-only via install_during_bootstrap. */
export function installAapRequested(data) {
  return installAapOperatorRequested(data);
}

/**
 * Explicit hub-only / standalone — never inferred from empty components.
 * Same precedence rule server.js applies (see standaloneRun.mjs), not an OR of the flags.
 */
export function hubOnlyRequested(data) {
  return isStandaloneRun(data);
}

/**
 * Git publish for live Bootstrap. Default off; hub-only never pushes.
 * Matches normalizePreflightPayload (undefined → false) + live auto_push opt-in.
 */
export function liveAutoGitPush(data, hubOnly = hubOnlyRequested(data)) {
  if (hubOnly) return false;
  return data?.git?.auto_push === true;
}

export function varsOnlyRequested(data, hubOnly = hubOnlyRequested(data)) {
  return truthy(data?.git?.vars_only) && !hubOnly;
}

/**
 * Live Run Bootstrap flags — same formulas as server.js when not sim/generate-only/apply-only.
 *
 * License-only (attach without install_aap) is standalone AAP-tab work: never Full Bootstrap
 * and never Install AAP during bootstrap, even when install_during_bootstrap is set for the
 * collection overlay.
 */
export function resolveLiveBootstrapFlags(data = {}) {
  const enabled = aapEnabled(data);
  const installAap = installAapOperatorRequested(data);
  const licenseOnly = licenseAttachOnlyRequested(data);
  // License-only matches resolveRunPlan engine=standalone for tab actions.
  const hubUpdateCollectionOnly = hubOnlyRequested(data) || licenseOnly;
  const configureAap = enabled && !installAap && !licenseOnly;
  const varsOnly = varsOnlyRequested(data, hubUpdateCollectionOnly);
  const autoGitPush = liveAutoGitPush(data, hubUpdateCollectionOnly);

  return {
    aapEnabled: enabled,
    installAapDuringBootstrap: installAap,
    licenseAttachOnly: licenseOnly,
    attachAapLicense: attachAapLicenseRequested(data),
    configureAap,
    hubUpdateCollectionOnly,
    varsOnly,
    autoGitPush,
    generate_playbooks: !(hubUpdateCollectionOnly || varsOnly),
    generate_aap_configs: configureAap && !hubUpdateCollectionOnly && !varsOnly,
    apply_aap_configs: configureAap && !varsOnly,
    bootstrap_apply_aap_configs: configureAap && !hubUpdateCollectionOnly && !varsOnly,
    bootstrap_controller_apply_aap_configs: configureAap && !varsOnly,
    generate_env_vars_use_aap: configureAap,
    generate_playbook_repo_git_push: autoGitPush,
    generate_playbook_repo_git_commit: autoGitPush,
    generate_playbook_repo_git_mode: autoGitPush ? 'push' : 'manual',
    bootstrap_hub_update_collection_only: hubUpdateCollectionOnly
  };
}

function enabledGalaxyCredentials(data) {
  const creds = data?.aap?.galaxy_credentials;
  if (!Array.isArray(creds)) return [];
  return creds.filter(cred => (
    cred
    && cred.enabled !== false
    && (cred.id || cred.name || cred.url)
  ));
}

function selectedAutomationLabels(data) {
  // Live component_apps / components only — never prefer stale selected_component_apps.
  const components = Array.isArray(data?.components)
    ? data.components.filter(c => String(c || '').trim() && c !== 'all')
    : [];
  const platformGroups = ['openshift', 'rhel', 'patching', 'aws', 'provision', 'satellite'];
  const apps = [];
  if (Array.isArray(data?.components) && data.components.includes('all')) {
    platformGroups.forEach((group) => {
      (Array.isArray(data?.component_apps?.[group]) ? data.component_apps[group] : []).forEach((app) => {
        if (app) apps.push(`${group}/${app}`);
      });
    });
  } else {
    components.forEach((component) => {
      if (platformGroups.includes(component)) {
        const selected = Array.isArray(data?.component_apps?.[component])
          ? data.component_apps[component]
          : [];
        selected.forEach((app) => {
          if (app) apps.push(`${component}/${app}`);
        });
      } else if (component) {
        apps.push(component);
      }
    });
  }
  const options = [];
  platformGroups.forEach((group) => {
    if (!components.includes(group) && !(Array.isArray(data?.components) && data.components.includes('all'))) {
      return;
    }
    (Array.isArray(data?.component_options?.[group]) ? data.component_options[group] : []).forEach((id) => {
      if (id) options.push(`${group}/${id}`);
    });
  });
  return {
    components,
    apps: [...apps, ...options.filter((opt) => !apps.includes(opt))]
  };
}

/**
 * Clear hub-only / standalone for a fresh Configure AAP entry (sidebar).
 * Does not run on import — import preserves file settings.
 */
export function resetHubOnlyForFreshConfigureAap(data) {
  const copy = JSON.parse(JSON.stringify(data || {}));
  if (!copy.aap) copy.aap = {};
  copy.aap.standalone_run = false;
  copy.aap.hub_update_collection_only = false;
  if (copy.hub && typeof copy.hub === 'object') {
    copy.hub.update_only = false;
  }
  return copy;
}

/** Short notice when an imported file enables hub-only (preserve, do not silent-override). */
export function importHubOnlyNotice(data) {
  if (!hubOnlyRequested(data)) return '';
  return 'Imported scope: Run AAP tabs only (Hub/Galaxy/Auth) — inventory, project, JT, and WT Contoller apply are skipped '
    + 'when you choose Run everything saved. A reviewed run (for example Configure AAP only) ignores it. '
    + 'Use Clear the saved setting in Configure AAP to remove it.';
}

/**
 * Human-readable Bootstrap plan for Step 5. Reflects resolved flags + form fields;
 * does not invent JT/WT names that selected automation will not generate.
 *
 * When Not using AAP (aap.enabled === false), Contoller URL/org/credentials/
 * inventory/project/JT details are omitted even if retained in form state from
 * an import. Retained fields stay in JSON for switching back to Using AAP.
 */
export function buildBootstrapExecutionPlan(rawData = {}) {
  // Describe what the server will run: a standalone run drops components server-side, so
  // the plan must not list them as "Selected components" next to "Job templates: skipped".
  const data = applyStandaloneRun(rawData || {});
  const flags = resolveLiveBootstrapFlags(data);
  const aap = data.aap || {};
  const ocp = data.openshift || {};
  const org = String(aap.organization || '').trim() || '(empty)';
  const inventory = String(aap.inventory || '').trim() || '(empty)';
  const project = String(aap.project || '').trim() || '(empty)';
  const galaxy = enabledGalaxyCredentials(data);
  const automation = selectedAutomationLabels(data);
  const lines = [];
  const noAap = !flags.aapEnabled;

  if (automation.apps.length) {
    lines.push(`Selected components: ${automation.apps.join(', ')}`);
  } else if (automation.components.length) {
    lines.push(`Selected platforms: ${automation.components.join(', ')} (no component apps)`);
  } else {
    lines.push('Selected components: (none)');
  }

  if (noAap) {
    lines.push('Execution mode: Local / No AAP');
    lines.push('Bootstrap scope: Generate playbooks without Contoller apply');
    lines.push('Playbook execution: Local Ansible runner');
    lines.push(
      `Resolved flags: generate_playbooks=${flags.generate_playbooks}`
      + ` generate_aap_configs=${flags.generate_aap_configs}`
      + ` bootstrap_apply_aap_configs=${flags.bootstrap_apply_aap_configs}`
      + ` bootstrap_hub_update_collection_only=${flags.hubUpdateCollectionOnly}`
    );
    if (hasText(ocp.api_host) || automation.components.includes('openshift') || automation.components.includes('all')) {
      lines.push(`OpenShift API: ${hasText(ocp.api_host) ? ocp.api_host : '(empty)'}`);
      if (hasText(ocp.apps_domain)) lines.push(`OpenShift apps domain: ${ocp.apps_domain}`);
    } else {
      lines.push('OpenShift target: (not selected for this run)');
    }
    if (hasText(aap.vault_password)) {
      lines.push('Local vault encrypt: Vault password set (used for generated vault files, not Contoller)');
    } else {
      lines.push('Local vault encrypt: Vault password missing (required for Bootstrap encrypt)');
    }
    lines.push(
      flags.autoGitPush
        ? 'Git publishing: enabled (auto_push) — independent of AAP mode'
        : 'Git publishing: off (Review & Publish / manual) — independent of AAP mode'
    );
    return {
      flags,
      lines,
      hubOnly: false,
      noAap: true,
      scopeLabel: 'Local / No AAP'
    };
  }

  lines.push(`AAP Controller: ${hasText(aap.hostname) ? aap.hostname : '(empty)'}`);
  if (hasText(ocp.api_host) || automation.components.includes('openshift') || automation.components.includes('all')) {
    lines.push(`OpenShift API: ${hasText(ocp.api_host) ? ocp.api_host : '(empty)'}`);
    if (hasText(ocp.apps_domain)) lines.push(`OpenShift apps domain: ${ocp.apps_domain}`);
  } else {
    lines.push('OpenShift target: (not selected for this run)');
  }

  lines.push(`Organization: ${org}`);

  if (flags.licenseAttachOnly) {
    lines.push('Bootstrap scope: Configure AAP — License (attach to existing AAP; no operator install)');
  } else if (flags.hubUpdateCollectionOnly) {
    lines.push('Bootstrap scope: Run AAP tabs only (Hub/Galaxy/Auth) — not full Contoller scaffolding');
  } else if (flags.varsOnly) {
    lines.push('Bootstrap scope: Vars / vault files only');
  } else if (flags.installAapDuringBootstrap) {
    lines.push('Bootstrap scope: Install AAP during bootstrap (Controller day-2 apply deferred until Using AAP)');
  } else if (flags.configureAap) {
    lines.push('Bootstrap scope: Full ADO Bootstrap (Using AAP)');
  } else {
    lines.push('Bootstrap scope: Generate without Contoller apply (Not using AAP)');
  }

  lines.push(
    `Resolved flags: generate_playbooks=${flags.generate_playbooks}`
    + ` generate_aap_configs=${flags.generate_aap_configs}`
    + ` bootstrap_apply_aap_configs=${flags.bootstrap_apply_aap_configs}`
    + ` bootstrap_hub_update_collection_only=${flags.hubUpdateCollectionOnly}`
  );

  const credentialBits = [];
  if (galaxy.length) {
    credentialBits.push(`Galaxy/Hub (${galaxy.map(c => c.name || c.id).join(', ')})`);
  }
  if (hasText(aap.vault_credential_name) || hasText(aap.vault_password)) {
    credentialBits.push(`${aap.vault_credential_name || 'Vault'} — expected when vault password is set`);
  }
  const machine = aap.machine_credential && typeof aap.machine_credential === 'object'
    ? aap.machine_credential
    : {};
  const machineName = String(machine.name || '').trim();
  const machineSshKey = String(machine.ssh_key_data || '').trim();
  if (machineName) {
    if (machineSshKey) {
      credentialBits.push(`${machineName} — expected (SSH key present)`);
    } else {
      credentialBits.push(
        `${machineName} — Not configured (SSH key missing); Bootstrap skips Machine credential create`
      );
    }
  }
  const scmName = aap.scm_credential?.name || aap.source_control_credential_name;
  const gitToken = String(data?.git?.token || aap.git_token || '').trim();
  if (hasText(scmName) || gitToken) {
    if (gitToken) {
      credentialBits.push(`${scmName || 'Source Control'} — expected (Git token present)`);
    } else if (hasText(scmName)) {
      credentialBits.push(
        `${scmName} — Not configured (Git token missing); project may sync without SCM cred`
      );
    }
  }
  const registry = aap.container_registry_credential;
  if (registry && registry.enabled !== false && hasText(registry.name)) {
    const registrySecret = String(registry.password || registry.token || '').trim();
    if (registrySecret) {
      credentialBits.push(`${registry.name} — expected (registry secret present)`);
    } else {
      credentialBits.push(
        `${registry.name} — Not configured (registry password/token missing)`
      );
    }
  }
  lines.push(`Credentials: ${credentialBits.length ? credentialBits.join('; ') : '(none configured)'}`);

  if (flags.hubUpdateCollectionOnly) {
    lines.push('Inventory: skipped (hub-only)');
    lines.push('Project: skipped (hub-only)');
    lines.push('Job templates / workflows: skipped (hub-only)');
  } else if (!flags.generate_aap_configs) {
    lines.push(`Inventory: ${inventory} (configs not generated/applied this run)`);
    lines.push(`Project: ${project} (configs not generated/applied this run)`);
    lines.push('Job templates / workflows: not applied this run');
  } else {
    lines.push(`Inventory: ${inventory} (generate + apply)`);
    lines.push(`Project: ${project} (generate + apply)`);
    if (automation.components.length === 0 && automation.apps.length === 0) {
      lines.push(
        'Job templates / workflows: none selected — Bootstrap will not invent JT/WT; '
        + 'org/credentials/inventory/project still apply when Using AAP'
      );
    } else {
      const labels = [
        ...(automation.components.length ? [`platforms: ${automation.components.join(', ')}`] : []),
        ...(automation.apps.length ? [`apps: ${automation.apps.join(', ')}`] : [])
      ];
      lines.push(
        `Job templates / workflows: from selected automation (${labels.join('; ')}) — `
        + 'exact JT/WT names come from ADO Bootstrap generation'
      );
    }
  }

  lines.push(
    flags.autoGitPush
      ? 'Git publishing: enabled (auto_push)'
      : 'Git publishing: off (Review & Publish / manual)'
  );

  return {
    flags,
    lines,
    hubOnly: flags.hubUpdateCollectionOnly,
    noAap: false,
    scopeLabel: flags.licenseAttachOnly
      ? 'Configure AAP — License'
      : (flags.hubUpdateCollectionOnly
        ? 'Run AAP tabs only (Hub/Galaxy/Auth)'
        : (flags.configureAap ? 'Full ADO Bootstrap' : 'Limited / no Contoller apply'))
  };
}
