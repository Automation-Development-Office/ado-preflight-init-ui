/**
 * Mirrors server.js scaffolding flags for generation-only safety checks.
 * Keep in sync with handleScaffoldingRequest -e derivation (apply / push / hub).
 *
 * Live POST /api/bootstrap still ties Contoller apply to aap.enabled (default on).
 * Simulation Mode may keep aap.enabled for local Contoller YAML generation while
 * forcing apply_aap_configs=false independently.
 * Generate Only (live) keeps the real Git remote and vault, but forces Contoller
 * apply and Git push off — producing publishable artifacts without external mutate.
 */

const OPENSHIFT_INSTALL_DURING_BOOTSTRAP_OPTIONS = new Set([
  'admin_htpasswd',
  'integrated_image_registry',
  'nfs_csi',
  'storage_class',
  'iscsi_csi'
]);

function truthy(value) {
  return value === true || value === 'true';
}

export function aapEnabled(data) {
  return data?.aap?.enabled !== false;
}

export function installAapRequested(data) {
  return truthy(data?.pre_installs?.install_aap)
    || truthy(data?.component_config?.aap?.install_during_bootstrap);
}

export function hubOnlyRequested(data) {
  return truthy(data?.aap?.standalone_run)
    || truthy(data?.aap?.hub_update_collection_only)
    || truthy(data?.hub?.update_only);
}

/** Explicit opt-in. Default / omitted is off (matches UI + normalizePreflightPayload). */
export function autoGitPush(data) {
  return data?.git?.auto_push === true;
}

export function varsOnly(data) {
  return truthy(data?.git?.vars_only);
}

/** OpenShift options that still mutate the cluster during scaffolding even when Contoller apply is off. */
export function openshiftInstallDuringBootstrapSelected(data) {
  const opts = Array.isArray(data?.component_options?.openshift)
    ? data.component_options.openshift
    : [];
  return opts.some(id => OPENSHIFT_INSTALL_DURING_BOOTSTRAP_OPTIONS.has(id));
}

/**
 * Derive the apply/push/generate flags the server would pass to ansible-playbook
 * for a normal (live) bootstrap. Matches server.js when install_aap is false
 * and hub-only is off.
 */
export function deriveScaffoldingFlags(data) {
  const enabled = aapEnabled(data);
  const installAap = installAapRequested(data);
  const configureAap = enabled && !installAap;
  const hub = hubOnlyRequested(data);
  const vars = varsOnly(data) && !hub;
  // Hub-only never git-pushes (same as live POST /api/bootstrap).
  const push = hub ? false : autoGitPush(data);

  return {
    configureAap,
    hubUpdateCollectionOnly: hub,
    varsOnly: vars,
    autoGitPush: push,
    generate_playbooks: !(hub || vars),
    generate_aap_configs: configureAap && !hub && !vars,
    apply_aap_configs: configureAap && !vars,
    bootstrap_apply_aap_configs: configureAap && !hub && !vars,
    bootstrap_controller_apply_aap_configs: configureAap && !vars,
    generate_env_vars_use_aap: configureAap,
    generate_playbook_repo_git_push: push,
    generate_playbook_repo_git_commit: push,
    generate_playbook_repo_git_mode: push ? 'push' : 'manual'
  };
}

/**
 * Simulation Mode flags: keep Using AAP for local Contoller YAML generation,
 * but never enable Contoller apply, Git push, or Hub-only shortcuts.
 */
export function deriveSimulationScaffoldingFlags(data) {
  const enabled = aapEnabled(data);
  const installAap = installAapRequested(data);
  // Install AAP must already be stripped by prepareSimulationPayload.
  const configureAap = enabled && !installAap;
  const vars = varsOnly(data);
  // Hub-only / standalone must already be stripped — treat as off for generate.
  const hub = false;

  return {
    configureAap,
    hubUpdateCollectionOnly: false,
    varsOnly: vars,
    autoGitPush: false,
    generate_playbooks: !vars,
    generate_aap_configs: configureAap && !vars,
    // Hard rule: Simulation never applies Contoller objects over the API.
    apply_aap_configs: false,
    bootstrap_apply_aap_configs: false,
    bootstrap_controller_apply_aap_configs: false,
    generate_env_vars_use_aap: configureAap && !vars,
    generate_playbook_repo_git_push: false,
    generate_playbook_repo_git_commit: false,
    generate_playbook_repo_git_mode: 'manual'
  };
}

function externalMutationBlockers(data) {
  const blockers = [];
  if (installAapRequested(data)) blockers.push('Install AAP during bootstrap is selected');
  if (hubOnlyRequested(data)) blockers.push('Hub-only / standalone collection update is selected');
  if (autoGitPush(data)) blockers.push('git.auto_push is enabled');
  if (openshiftInstallDuringBootstrapSelected(data)) {
    blockers.push('OpenShift during-bootstrap options are selected (htpasswd/registry/storage)');
  }
  if (truthy(data?.aap?.hub_publish_ado_collection) || truthy(data?.aap?.hub_publish_preflight_collections)) {
    blockers.push('Hub collection publish is selected');
  }
  if (truthy(data?.aap?.hub_push_ee)) blockers.push('Hub EE push is selected');
  if (truthy(data?.pre_installs?.attach_aap_license)) {
    blockers.push('Attach AAP license during bootstrap is selected');
  }
  if (truthy(data?.openshift?.install_htpasswd_during_bootstrap)
    || truthy(data?.openshift?.install_image_registry_during_bootstrap)
    || truthy(data?.openshift?.install_nfs_during_bootstrap)
    || truthy(data?.openshift?.install_iscsi_during_bootstrap)) {
    blockers.push('OpenShift install-during-bootstrap flags are still set');
  }
  return blockers;
}

/**
 * True when scaffolding should only write local files (no Contoller apply, no Git push,
 * no Hub-only, no install-AAP, no OpenShift during-bootstrap cluster options).
 *
 * @param {object} data
 * @param {{ simulation?: boolean }} [opts]
 *   When simulation is true, evaluate Simulation flags (aap.enabled may stay true
 *   for local Contoller YAML generate while apply stays false).
 *   Live callers omit opts — aap.enabled still implies Contoller apply and is unsafe.
 */
export function isGenerationOnlySafe(data, opts = {}) {
  if (externalMutationBlockers(data).length) return false;
  const flags = opts.simulation === true
    ? deriveSimulationScaffoldingFlags(data)
    : deriveScaffoldingFlags(data);
  return (
    flags.apply_aap_configs === false
    && flags.bootstrap_apply_aap_configs === false
    && flags.bootstrap_controller_apply_aap_configs === false
    && flags.generate_playbook_repo_git_push === false
    && flags.generate_playbooks === true
  );
}

export function generationOnlyBlockers(data, opts = {}) {
  const blockers = externalMutationBlockers(data);
  const flags = opts.simulation === true
    ? deriveSimulationScaffoldingFlags(data)
    : deriveScaffoldingFlags(data);
  if (flags.apply_aap_configs
    || flags.bootstrap_apply_aap_configs
    || flags.bootstrap_controller_apply_aap_configs) {
    blockers.push(
      'Contoller apply would run (apply_aap_configs would be true — live Using AAP still applies)'
    );
  }
  if (flags.generate_playbook_repo_git_push) {
    blockers.push('Git push would run (generate_playbook_repo_git_push would be true)');
  }
  if (flags.generate_playbooks !== true) {
    blockers.push('Playbook generation would be skipped');
  }
  return blockers;
}

/**
 * Prove Simulation execution flags never enable an external Contoller/Git/Hub path.
 * Returns [] when safe; otherwise human-readable violations.
 */
export function simulationExecutionBlockers(flags = {}) {
  const blockers = [];
  const mustBeFalse = [
    'apply_aap_configs',
    'bootstrap_apply_aap_configs',
    'bootstrap_controller_apply_aap_configs',
    'generate_playbook_repo_git_push',
    'generate_playbook_repo_git_commit',
    'hubUpdateCollectionOnly',
    'autoGitPush'
  ];
  for (const key of mustBeFalse) {
    if (flags[key] === true) {
      blockers.push(`Simulation execution flag ${key} must be false`);
    }
  }
  if (flags.generate_playbook_repo_git_mode === 'push') {
    blockers.push('Simulation git mode must be manual (not push)');
  }
  if (flags.generate_playbooks !== true) {
    blockers.push('Simulation must generate playbooks');
  }
  return blockers;
}

/** User-facing banner / result label for Simulation Mode. */
export const SIMULATION_RESULT_LABEL = 'Simulation — Local Generation Only';

/** User-facing banner / result label for Generate Only (publishable, no external mutate). */
export const GENERATE_ONLY_RESULT_LABEL = 'Generate Only — Artifacts Ready to Review';

/**
 * Generate Only flags: same Contoller/Git safety as Simulation, but intended for
 * the real bootstrap clone (publishable). Does not invent a disposable remote.
 */
export function deriveGenerateOnlyScaffoldingFlags(data) {
  return deriveSimulationScaffoldingFlags(data);
}

export function generateOnlyExecutionBlockers(flags = {}) {
  return simulationExecutionBlockers(flags);
}

/**
 * Prepare a live Generate Only payload: keep real Git URL/branch/vault, force
 * auto_push off, strip Hub/install-during-bootstrap mutations. Contoller apply
 * is forced off via deriveGenerateOnlyScaffoldingFlags, not by clearing aap.enabled.
 */
export function prepareGenerateOnlyPayload(raw = {}) {
  const prepared = prepareSimulationPayload(raw);
  // Restore real vault requirement — Generate Only must not invent secrets.
  const originalVault = String(raw?.aap?.vault_password || raw?.vault_password || '').trim();
  if (!originalVault) {
    prepared.blockers = [
      ...(prepared.blockers || []),
      'Vault password is required for Generate Only (Credentials → Vault)'
    ];
    prepared.safe = false;
    if (prepared.data?.aap) delete prepared.data.aap.vault_password;
  } else if (prepared.data?.aap) {
    prepared.data.aap.vault_password = originalVault;
    prepared.syntheticVault = false;
    prepared.warnings = (prepared.warnings || []).filter(
      (w) => !/synthetic password/i.test(w)
    );
  }
  // Keep caller Git remote — do not rewrite to file:// simulation remotes.
  const realUrl = String(raw?.aap?.git_url || raw?.git?.url || '').trim();
  const realBranch = String(raw?.aap?.git_branch || raw?.git?.branch || '').trim();
  if (prepared.data?.aap) {
    if (realUrl) prepared.data.aap.git_url = realUrl;
    if (realBranch) prepared.data.aap.git_branch = realBranch;
  }
  if (prepared.data?.git) {
    if (realUrl) prepared.data.git.url = realUrl;
    if (realBranch) prepared.data.git.branch = realBranch;
    prepared.data.git.auto_push = false;
    // Generate Only should not wipe the clone like Simulation's disposable workspace.
    prepared.data.git.overrides = {
      all: false,
      group_vars_current_env: raw?.git?.overrides?.group_vars_current_env === true,
      job_and_workflow_templates: raw?.git?.overrides?.job_and_workflow_templates === true
    };
    prepared.data.git.overwrite_generated = false;
  }
  prepared.scaffoldingFlags = deriveGenerateOnlyScaffoldingFlags(prepared.data);
  const execBlockers = generateOnlyExecutionBlockers(prepared.scaffoldingFlags);
  prepared.blockers = [
    ...(prepared.blockers || []).filter((b) => !/synthetic/i.test(b)),
    ...generationOnlyBlockers(prepared.data, { simulation: true }),
    ...execBlockers
  ];
  // Deduplicate
  prepared.blockers = [...new Set(prepared.blockers)];
  prepared.safe = prepared.blockers.length === 0
    && isGenerationOnlySafe(prepared.data, { simulation: true });
  prepared.label = GENERATE_ONLY_RESULT_LABEL;
  prepared.mode = 'generate_only';
  return prepared;
}

/** Progressive workflow stages for the Bootstrap console primary action. */
export const WORKFLOW_STAGES = {
  idle: 'idle',
  generated: 'generated',
  reviewed: 'reviewed',
  published: 'published',
  synced: 'synced',
  applied: 'applied'
};

/**
 * Recommend the next primary user action after a result / candidate state.
 * Beginners follow this; advanced users can still pick any stage action.
 */
export function recommendNextWorkflowAction({
  generationMode = '',
  hasCandidate = false,
  published = false,
  synced = false,
  applied = false
} = {}) {
  if (applied) {
    return {
      stage: WORKFLOW_STAGES.applied,
      id: 'done',
      label: 'Automation configured',
      detail: 'Contoller objects were applied. Launch jobs only when you intend to run them.'
    };
  }
  if (synced) {
    return {
      stage: WORKFLOW_STAGES.synced,
      id: 'apply',
      label: 'Apply AAP Configuration',
      detail: 'Create or update Contoller inventory, credentials, and job templates. Does not launch jobs.'
    };
  }
  if (published) {
    return {
      stage: WORKFLOW_STAGES.published,
      id: 'sync',
      label: 'Sync AAP Project',
      detail: 'Pull published playbooks into Contoller. Does not apply job templates yet.'
    };
  }
  if (hasCandidate) {
    return {
      stage: WORKFLOW_STAGES.reviewed,
      id: 'publish',
      label: 'Publish approved changes',
      detail: 'Push the reviewed automation to Git. Contoller is not changed yet.'
    };
  }
  if (generationMode === 'generate_only' || generationMode === 'simulation') {
    return {
      stage: WORKFLOW_STAGES.generated,
      id: 'review',
      label: 'Review Changes',
      detail: generationMode === 'simulation'
        ? 'Review simulation artifacts. Publish requires a Generate Only (or live) candidate from the real Git clone.'
        : 'Review what will be published before anything reaches Git or Contoller.'
    };
  }
  return {
    stage: WORKFLOW_STAGES.idle,
    id: 'generate_only',
    label: 'Generate Only',
    detail: 'Create publishable automation on this pod without Git push or Contoller changes.'
  };
}

/**
 * Contoller apply-only flags: use already-generated configs, never push Git,
 * never regenerate playbooks, never launch the Contoller smoke-test job.
 */
export function deriveApplyOnlyScaffoldingFlags(data) {
  const enabled = aapEnabled(data);
  const installAap = installAapRequested(data);
  const configureAap = enabled && !installAap;
  const vars = varsOnly(data);
  return {
    configureAap,
    hubUpdateCollectionOnly: false,
    varsOnly: vars,
    autoGitPush: false,
    generate_playbooks: false,
    generate_aap_configs: false,
    apply_aap_configs: configureAap && !vars,
    bootstrap_apply_aap_configs: configureAap && !vars,
    bootstrap_controller_apply_aap_configs: configureAap && !vars,
    generate_env_vars_use_aap: false,
    generate_playbook_repo_git_push: false,
    generate_playbook_repo_git_commit: false,
    generate_playbook_repo_git_mode: 'manual',
    bootstrap_controller_aap_smoke_test_enabled: false,
    launch_jobs: false
  };
}

export function applyOnlyExecutionBlockers(flags = {}) {
  const blockers = [];
  if (flags.generate_playbooks === true) {
    blockers.push('Apply Only must not regenerate playbooks');
  }
  if (flags.generate_aap_configs === true) {
    blockers.push('Apply Only must not regenerate Contoller YAML');
  }
  if (flags.generate_playbook_repo_git_push === true || flags.autoGitPush === true) {
    blockers.push('Apply Only must not push Git');
  }
  if (flags.bootstrap_controller_aap_smoke_test_enabled === true || flags.launch_jobs === true) {
    blockers.push('Apply Only must not launch Contoller jobs');
  }
  if (flags.apply_aap_configs !== true) {
    blockers.push('Apply Only requires Contoller apply flags to be true when Using AAP');
  }
  return blockers;
}

/**
 * Force a payload into the Simulation contract (local generate only).
 * Preserves aap.enabled so Contoller YAML / aap_config_vars can generate.
 * Contoller API apply is disabled via deriveSimulationScaffoldingFlags, not by
 * clearing aap.enabled.
 * Does not mutate the caller's object. Never writes Ansible/JSON key renames.
 */
export function prepareSimulationPayload(raw = {}) {
  const data = JSON.parse(JSON.stringify(raw || {}));
  const warnings = [];
  const forced = [];

  if (!data.aap || typeof data.aap !== 'object') data.aap = {};
  if (!data.git || typeof data.git !== 'object') data.git = {};
  if (!data.pre_installs || typeof data.pre_installs !== 'object') data.pre_installs = {};
  if (!data.openshift || typeof data.openshift !== 'object') data.openshift = {};
  if (!data.component_options || typeof data.component_options !== 'object') {
    data.component_options = {};
  }
  if (!data.component_config || typeof data.component_config !== 'object') {
    data.component_config = {};
  }

  // Preserve Using AAP for local Contoller scaffolding. Apply is forced off separately.
  if (data.aap.enabled === undefined) {
    data.aap.enabled = true;
  }
  if (data.aap.enabled !== false) {
    forced.push(
      'aap.enabled preserved for local Contoller config generation (apply forced off via -e)'
    );
  } else {
    forced.push('aap.enabled=false — Contoller YAML generation skipped (playbooks/vars still generate)');
  }

  for (const key of [
    'standalone_run',
    'hub_update_collection_only',
    'hub_publish_ado_collection',
    'hub_publish_preflight_collections',
    'hub_push_ee'
  ]) {
    if (truthy(data.aap[key])) {
      forced.push(`aap.${key} → false`);
      data.aap[key] = false;
    } else {
      data.aap[key] = false;
    }
  }

  if (data.git.auto_push !== false) {
    forced.push('git.auto_push → false');
    data.git.auto_push = false;
  }
  if (truthy(data.git.vars_only)) {
    forced.push('git.vars_only → false (full local playbook generation)');
  }
  data.git.vars_only = false;

  if (truthy(data.pre_installs.install_aap)) {
    forced.push('pre_installs.install_aap → false');
  }
  data.pre_installs.install_aap = false;
  if (truthy(data.pre_installs.attach_aap_license)) {
    forced.push('pre_installs.attach_aap_license → false');
  }
  data.pre_installs.attach_aap_license = false;
  data.pre_installs.openshift_agent_enabled = false;

  if (data.component_config.aap && typeof data.component_config.aap === 'object') {
    if (truthy(data.component_config.aap.install_during_bootstrap)) {
      forced.push('component_config.aap.install_during_bootstrap → false');
    }
    data.component_config.aap.install_during_bootstrap = false;
  }

  const ocpOpts = Array.isArray(data.component_options.openshift)
    ? data.component_options.openshift
    : [];
  const strippedOpts = ocpOpts.filter(id => OPENSHIFT_INSTALL_DURING_BOOTSTRAP_OPTIONS.has(id));
  if (strippedOpts.length) {
    warnings.push(
      `Removed OpenShift during-bootstrap options from this simulation: ${strippedOpts.join(', ')}`
    );
    data.component_options.openshift = ocpOpts.filter(
      id => !OPENSHIFT_INSTALL_DURING_BOOTSTRAP_OPTIONS.has(id)
    );
  }
  for (const flag of [
    'install_htpasswd_during_bootstrap',
    'install_image_registry_during_bootstrap',
    'install_nfs_during_bootstrap',
    'install_iscsi_during_bootstrap'
  ]) {
    if (truthy(data.openshift[flag])) {
      warnings.push(`Cleared openshift.${flag} for simulation`);
    }
    data.openshift[flag] = false;
  }

  // Simulation must not leave a client-supplied simulation flag in written JSON.
  delete data.simulation;
  delete data._simulation;

  let syntheticVault = false;
  const vault = String(data.aap.vault_password || data.vault_password || '').trim();
  if (!vault) {
    data.aap.vault_password = `simulation-vault-${Date.now().toString(36)}`;
    syntheticVault = true;
    warnings.push('No vault password provided — generated a synthetic password for local vault encrypt only');
  }

  const scaffoldingFlags = deriveSimulationScaffoldingFlags(data);
  const blockers = [
    ...generationOnlyBlockers(data, { simulation: true }),
    ...simulationExecutionBlockers(scaffoldingFlags)
  ];
  const safe = blockers.length === 0 && isGenerationOnlySafe(data, { simulation: true });

  return {
    data,
    safe,
    blockers,
    forced,
    warnings,
    syntheticVault,
    scaffoldingFlags,
    label: SIMULATION_RESULT_LABEL
  };
}
