/**
 * Focused Step 5 recap for Install/Configure sidebar shortcuts.
 * Keeps those tools as separate entry points into the shared wizard.
 */

import {
  aapInstallReviewExtraLines,
  aapInstallStorageMissing,
  aapInstallHubStorageWarnings,
  aapInstallDatabaseMissing,
  aapInstallDatabaseWarnings,
  aapInstallModeMissing,
  ensureAapInstallHubStorageDefaults,
  resolveAapInstallFlags
} from './aapInstallComponents.mjs';
import {
  aapInstallDefaultStorageMissing,
  assessAapInstallStorageReadiness
} from './aapInstallStorageReadiness.mjs';
import {
  installMethodRecapLines,
  validateInstallMethod
} from './openshiftInstallMethods.mjs';
import { buildInstallPreviews } from './autoshiftPreview.mjs';
import { scrubPatterns } from './secretGuard.mjs';
import { isStandaloneRun } from './standaloneRun.mjs';
import {
  credentialReviewStatuses,
  hasConfiguredSecret,
  listRequiredSecretGaps
} from './preflightSecrets.mjs';
import { nfsCsiChartRequiredByPlan } from './nfsCsiChartAvailability.mjs';

const OPERATION_LABELS = {
  'install-aap': 'Install AAP',
  'install-openshift': 'Install OpenShift',
  'configure-aap': 'Configure AAP',
  'configure-openshift': 'Configure OpenShift'
};

export function operationLabel(action) {
  return OPERATION_LABELS[action] || String(action || '');
}

export function isInstallConfigureOperation(action) {
  return Object.prototype.hasOwnProperty.call(OPERATION_LABELS, action);
}

/**
 * Whether Step 5 footer Continue to Bootstrap may proceed for a Quick Action.
 * Reuses buildOperationRecap checks (git is advisory and does not block Continue).
 * Non–Install/Configure operations always allow Continue (full wizard readiness).
 */
export function operationReviewCanContinue(action, source = {}, helpers = {}) {
  if (!isInstallConfigureOperation(action)) return true;
  const recap = buildOperationRecap(action, source, helpers);
  return (recap.checks || []).filter((check) => check.id !== 'git').every((check) => check.ok);
}

/**
 * After Save & Continue, stamp the selected sidebar operation onto wizard state
 * so Bootstrap (and Step 5/6) know what the user requested. Draft apply still
 * skips protected paths; this intentional step sets them for the chosen tool.
 */
export function applyQuickOperationIntent(wizard, action) {
  const copy = JSON.parse(JSON.stringify(wizard || {}));
  if (!copy.pre_installs) copy.pre_installs = {};
  if (!copy.aap) copy.aap = {};
  if (!copy.component_config) copy.component_config = {};
  if (!Array.isArray(copy.components)) copy.components = [];

  // Install AAP and Install OpenShift are separate operations. Applying one must
  // not leave the other switched on, or the console keeps showing the other
  // operation's guided execution, workflow rows and run gates. (A file that was
  // exported while both were on opens the "Choose a workspace" prompt; the one
  // picked wins.)
  if (action === 'install-aap') {
    copy.pre_installs.openshift_agent_enabled = false;
    copy.pre_installs.openshift_agent_flag = false;
    copy.pre_installs.install_aap = true;
    copy.aap.enabled = false;
    if (!copy.pre_installs.aap) copy.pre_installs.aap = {};
    copy.pre_installs.aap.license_only = false;
    if (!copy.pre_installs.aap.install_target) {
      copy.pre_installs.aap.install_target = 'openshift';
    }
    if (!copy.component_config.aap || typeof copy.component_config.aap !== 'object') {
      copy.component_config.aap = {};
    }
    copy.component_config.aap.install_during_bootstrap = true;
    copy.component_config.aap.license_only = false;
    copy.component_config.aap.install_target = copy.pre_installs.aap.install_target;
    // Hub file defaults when Hub is on — never clobber explicit S3/azure.
    ensureAapInstallHubStorageDefaults(copy.component_config.aap);
  } else if (action === 'install-openshift') {
    copy.pre_installs.install_aap = false;
    if (copy.component_config.aap && typeof copy.component_config.aap === 'object') {
      copy.component_config.aap.install_during_bootstrap = false;
      copy.component_config.aap.license_only = false;
    }
    if (copy.pre_installs.aap && typeof copy.pre_installs.aap === 'object') {
      copy.pre_installs.aap.license_only = false;
    }
    copy.pre_installs.openshift_agent_enabled = true;
    copy.pre_installs.openshift_agent_flag = true;
    if (!copy.pre_installs.openshift_agent || typeof copy.pre_installs.openshift_agent !== 'object') {
      copy.pre_installs.openshift_agent = { api_host: '', pull_secret: '', ssh_public_key: '' };
    }
    const agent = copy.openshift?.agent_installer || {};
    copy.pre_installs.openshift_agent.api_host = copy.pre_installs.openshift_agent.api_host
      || copy.openshift?.api_host
      || '';
    copy.pre_installs.openshift_agent.pull_secret = copy.pre_installs.openshift_agent.pull_secret
      || agent.pull_secret
      || '';
    copy.pre_installs.openshift_agent.ssh_public_key = copy.pre_installs.openshift_agent.ssh_public_key
      || agent.ssh_public_key
      || '';
  } else if (action === 'configure-aap') {
    // Day-2 Controller connection — not an Install AAP run. Clear install intent so a prior
    // Install AAP visit cannot leave engine=install-aap on a Configure AAP (or legacy) path.
    // Step 4 OpenShift selections are untouched. Preserve attach_aap_license / license_only.
    copy.pre_installs.install_aap = false;
    const attachLicense = copy.pre_installs.attach_aap_license === true;
    if (copy.component_config.aap && typeof copy.component_config.aap === 'object') {
      copy.component_config.aap.install_during_bootstrap = false;
      if (attachLicense) {
        copy.component_config.aap.license_only = true;
      } else {
        copy.component_config.aap.license_only = false;
      }
    }
    if (copy.pre_installs.aap && typeof copy.pre_installs.aap === 'object') {
      copy.pre_installs.aap.license_only = attachLicense;
    }
    if (copy.aap.enabled === false) {
      copy.aap.enabled = true;
    }
  } else if (action === 'configure-openshift') {
    // Configure OpenShift must not inherit a leftover full AAP install intent. OpenShift
    // component_options / apps stay exactly as Step 4 saved them.
    copy.pre_installs.install_aap = false;
    if (copy.component_config.aap && typeof copy.component_config.aap === 'object') {
      copy.component_config.aap.install_during_bootstrap = false;
      copy.component_config.aap.license_only = false;
    }
    if (copy.pre_installs.aap && typeof copy.pre_installs.aap === 'object') {
      copy.pre_installs.aap.license_only = false;
    }
  }
  // Configure OpenShift does not add/remove Step 4 selections. When OpenShift is not selected,
  // Review says so (see openshiftConfigureReview) and Step 4 is where to select it.

  return copy;
}

const AAP_VERSION_DOTTED = {
  24: '2.4',
  25: '2.5',
  26: '2.6',
  27: '2.7',
  '24': '2.4',
  '25': '2.5',
  '26': '2.6',
  '27': '2.7'
};

function aapDottedVersion(version) {
  const raw = String(version || '').trim();
  if (!raw) return '';
  if (AAP_VERSION_DOTTED[raw]) return AAP_VERSION_DOTTED[raw];
  if (Object.values(AAP_VERSION_DOTTED).includes(raw)) return raw;
  return raw;
}

function secretIsSet(value) {
  return hasConfiguredSecret(value);
}

function credentialStatusWord(status) {
  if (status === 'available') return 'Available';
  if (status === 'not_required') return 'Not required';
  if (status === 'enabled') return 'Enabled';
  if (status === 'disabled') return 'Disabled';
  return 'Missing';
}

/**
 * Inline Review hints for OpenShift API host (DEV vs PROD). Not a modal / not a blocker.
 * Preflight never silently switches targets — the operator must change the API host if wrong.
 */
export function openshiftApiTargetHints(apiHost = '') {
  const host = String(apiHost || '').trim().toLowerCase();
  if (!host) return [];
  const lines = [];
  // Environment-agnostic: only label from generic .prod. / .dev. DNS segments — never a personal lab hostname.
  if (/(^|[.-])prod([.-]|$)/.test(host) || /\.prod\./.test(host)) {
    lines.push(
      'Target note: API host looks like OpenShift PROD — MinIO and AAP install destinations must match this cluster (not DEV).'
    );
  } else if (/(^|[.-])dev([.-]|$)/.test(host) || /\.dev\./.test(host)) {
    lines.push(
      'Target note: API host looks like OpenShift DEV — MinIO and AAP install destinations must match this cluster (not PROD).'
    );
  }
  return lines;
}

/**
 * Build human-readable recap lines + missing prerequisites for one operation.
 * Pure — does not mutate form state.
 */
export function buildOperationRecap(action, source = {}, helpers = {}) {
  const {
    installAapTarget = () => 'openshift',
    openshiftConfigureReview = () => ({ lines: [], missing: [], hasPlatform: false })
  } = helpers;

  const lines = [];
  const missing = [];
  const checks = [];
  const previews = [];

  const env = String(source.environment || source.env || '').trim();
  const domain = String(source.domain || '').trim();
  lines.push(`Active environment: ${env || '(empty)'}${domain ? ` · ${domain}` : ''}`);
  checks.push({
    id: 'environment',
    label: 'Environment selected (Step 1)',
    ok: Boolean(env),
    fix: env ? '' : 'Open Step 1 and choose an environment.'
  });

  if (action === 'install-aap') {
    const target = installAapTarget(source);
    const cfg = source.component_config?.aap || {};
    const pre = source.pre_installs?.aap || {};
    const flags = resolveAapInstallFlags(cfg);
    lines.push(target === 'rhel' ? 'Operation: Install AAP on Standalone (RHEL)' : 'Operation: Install AAP on OpenShift');
    lines.push(`AAP version: ${cfg.deployment_version || aapDottedVersion(source.aap?.version) || '(empty)'}`);
    lines.push(
      `AAP components: Controller=${flags.install_controller ? 'yes' : 'no'}, `
      + `Hub=${flags.install_hub ? 'yes' : 'no'}, EDA=${flags.install_eda ? 'yes' : 'no'}`
    );
    lines.push(
      'Note: Install AAP components are not the same as Bootstrap Step 3/4 platforms — '
      + 'this operation scaffolds AAP install playbooks via pre_installs.install_aap.'
    );
    if (target === 'rhel') {
      lines.push(`RHEL / VM hostname: ${pre.standalone_hostname || '(empty)'}`);
      lines.push(`SSH user: ${pre.aap_setup_ssh_user || '(empty)'}`);
      if (!pre.standalone_hostname) missing.push('RHEL / VM hostname');
      if (!pre.aap_setup_ssh_user) missing.push('SSH user');
    } else {
      const apiHost = String(source.openshift?.api_host || '').trim();
      lines.push(`OpenShift API host: ${apiHost || '(empty)'}`);
      lines.push(`OpenShift API token: ${secretIsSet(source.openshift?.token) ? 'set' : '(empty)'}`);
      lines.push(`Namespace: ${cfg.namespace || '(empty)'}`);
      const storageClasses = Array.isArray(helpers.storageClasses)
        ? helpers.storageClasses
        : null;
      const rwxEvidence = Array.isArray(helpers.rwxEvidence) ? helpers.rwxEvidence : [];
      const storageDiscoveryRan = helpers.storageDiscoveryRan === true
        || Array.isArray(helpers.storageClasses);
      aapInstallReviewExtraLines(cfg, {
        storageClasses: storageClasses || [],
        rwxEvidence,
        storageDiscoveryRan
      }).forEach((line) => lines.push(line));
      openshiftApiTargetHints(apiHost).forEach((line) => lines.push(line));
      if (!apiHost) missing.push('OpenShift API host');
      if (!secretIsSet(source.openshift?.token)) missing.push('OpenShift API token');
      if (!cfg.namespace) missing.push('AAP namespace');
      aapInstallStorageMissing(cfg, {
        storageClasses: storageClasses || [],
        rwxEvidence
      }).forEach((item) => missing.push(item));
      aapInstallDatabaseMissing(cfg, {
        storageClasses: storageClasses || []
      }).forEach((item) => missing.push(item));
      aapInstallDefaultStorageMissing(cfg, {
        storageClasses,
        discoveryRan: storageDiscoveryRan
      }).forEach((item) => {
        if (!missing.includes(item)) missing.push(item);
      });
    }
    lines.push(`License mode: ${pre.license_mode || cfg.license_mode || 'none'}`);
    // Missing admin_username key defaults to admin (form + collection); cleared '' blocks.
    const adminUsername = String(source.aap?.admin_username ?? 'admin').trim();
    lines.push(`Admin username: ${adminUsername || '(empty)'}`);
    lines.push(`Admin password: ${secretIsSet(source.aap?.admin_password) ? 'set' : '(empty)'}`);
    lines.push(`Vault password: ${secretIsSet(source.aap?.vault_password) ? 'set' : '(empty)'}`);
    if (!adminUsername) missing.push('AAP admin username');
    if (!secretIsSet(source.aap?.admin_password)) missing.push('AAP admin password');
    if (!secretIsSet(source.aap?.vault_password)) missing.push('Vault password');
    const storageClassesForChecks = Array.isArray(helpers.storageClasses)
      ? helpers.storageClasses
      : null;
    const rwxEvidenceForChecks = Array.isArray(helpers.rwxEvidence) ? helpers.rwxEvidence : [];
    const storageDiscoveryRan = helpers.storageDiscoveryRan === true
      || Array.isArray(helpers.storageClasses);
    const storageMissing = target === 'rhel'
      ? []
      : aapInstallStorageMissing(cfg, {
        storageClasses: storageClassesForChecks || [],
        rwxEvidence: rwxEvidenceForChecks
      });
    const hubWarnings = target === 'rhel'
      ? []
      : aapInstallHubStorageWarnings(cfg, {
        storageClasses: storageClassesForChecks || [],
        rwxEvidence: rwxEvidenceForChecks
      });
    const databaseMissing = target === 'rhel'
      ? []
      : aapInstallDatabaseMissing(cfg, { storageClasses: storageClassesForChecks || [] });
    const databaseWarnings = target === 'rhel'
      ? []
      : aapInstallDatabaseWarnings(cfg, { storageClasses: storageClassesForChecks || [] });
    const clusterDefaultStorage = target === 'rhel'
      ? { blockers: [], warnings: [], tone: 'neutral', title: '' }
      : assessAapInstallStorageReadiness({
        cfg,
        storageClasses: storageClassesForChecks,
        discoveryRan: storageDiscoveryRan,
        discoveryError: helpers.storageDiscoveryError || ''
      });
    const defaultStorageMissing = target === 'rhel'
      ? []
      : aapInstallDefaultStorageMissing(cfg, {
        storageClasses: storageClassesForChecks,
        discoveryRan: storageDiscoveryRan,
        discoveryError: helpers.storageDiscoveryError || ''
      });
    const modeMissing = target === 'rhel'
      ? []
      : aapInstallModeMissing(cfg, {
        inventory: helpers.aapInstallDiscoveryInventory || null,
        installTarget: target
      });
    modeMissing.forEach((item) => {
      if (!missing.includes(item)) missing.push(item);
    });
    defaultStorageMissing.forEach((item) => {
      if (!missing.includes(item)) missing.push(item);
    });
    const fieldMissing = missing.filter(
      (m) => !storageMissing.includes(m)
        && !databaseMissing.includes(m)
        && !modeMissing.includes(m)
        && !defaultStorageMissing.includes(m)
    );
    checks.push({
      id: 'install-aap-target',
      label: target === 'rhel' ? 'Standalone install fields' : 'OpenShift install fields',
      ok: fieldMissing.length === 0,
      fix: fieldMissing.length ? `Still needed: ${fieldMissing.join(', ')}` : ''
    });
    if (target !== 'rhel') {
      checks.push({
        id: 'install-aap-database',
        label: 'PostgreSQL / Database Configuration',
        ok: databaseMissing.length === 0,
        severity: databaseMissing.length ? 'error' : (databaseWarnings.length ? 'warning' : 'ok'),
        fix: databaseMissing.length
          ? `Still needed: ${databaseMissing.join(', ')} — Edit Install AAP → General → Database Configuration`
          : (databaseWarnings.length ? databaseWarnings[0] : ''),
        warnings: databaseWarnings,
        editTarget: 'install-aap-general'
      });
      checks.push({
        id: 'install-aap-hub-storage',
        label: 'Automation Hub storage (file PVC or S3/MinIO)',
        ok: storageMissing.length === 0,
        severity: storageMissing.length
          ? 'error'
          : (hubWarnings.length ? 'warning' : 'ok'),
        fix: storageMissing.length
          ? `Still needed: ${storageMissing.join(', ')} — Edit Install AAP → Automation Hub`
          : (hubWarnings.length ? hubWarnings[0] : ''),
        warnings: hubWarnings,
        editTarget: 'install-aap-hub'
      });
      checks.push({
        id: 'install-aap-cluster-default-storage',
        label: 'AAP Storage Readiness (cluster default StorageClass)',
        ok: defaultStorageMissing.length === 0,
        severity: defaultStorageMissing.length
          ? 'error'
          : (clusterDefaultStorage.warnings?.length ? 'warning' : 'ok'),
        fix: defaultStorageMissing.length
          ? defaultStorageMissing[0]
          : (clusterDefaultStorage.warnings?.[0] || ''),
        warnings: clusterDefaultStorage.warnings || [],
        editTarget: 'install-aap-general'
      });
      checks.push({
        id: 'install-aap-mode',
        label: 'Existing installation mode (Fresh / Resume / Clean Reinstall)',
        ok: modeMissing.length === 0,
        severity: modeMissing.length ? 'error' : 'ok',
        fix: modeMissing.length
          ? modeMissing[0]
          : '',
        editTarget: 'install-aap-general'
      });
      lines.push(
        `Install mode: ${cfg.install_mode || '(not selected — Discover required)'}`
      );
    }
  } else if (action === 'install-openshift') {
    const agent = source.openshift?.agent_installer || {};
    const apiHost = String(source.openshift?.api_host || '').trim();
    lines.push('Operation: Install OpenShift (agent installer settings)');
    lines.push('Step 6: prepare tools, Generate ISO, Download ISO, Start monitoring after boot, then Verify. Advanced holds Method A validate/preview/handoff.');
    lines.push('Not checked here: registry reachability, certificate acceptance, mirrored content, DNS, NTP and node access. Step 6 lists what Preflight could and could not check.');
    lines.push(`Cluster name: ${agent.cluster_name || source.openshift?.cluster_name || '(empty)'}`);
    lines.push(`Base domain: ${agent.base_domain || source.domain || '(empty)'}`);
    lines.push(`API host: ${apiHost || '(empty)'}`);
    lines.push(`Pull secret: ${agent.pull_secret ? 'set' : '(empty)'}`);
    lines.push(`SSH public key: ${agent.ssh_public_key ? 'set' : '(empty)'}`);
    openshiftApiTargetHints(apiHost).forEach((line) => lines.push(line));
    if (!(agent.cluster_name || source.openshift?.cluster_name)) missing.push('Cluster name');
    if (!(agent.base_domain || source.domain)) missing.push('Base domain');
    if (!agent.pull_secret) missing.push('Pull secret');
    if (!agent.ssh_public_key) missing.push('SSH public key');
    // Installation method and Disconnected. Adds nothing for the default Agent-Based Installer.
    const installMethod = validateInstallMethod(source);
    installMethodRecapLines(source).forEach((line) => lines.push(line));
    installMethod.missing.forEach((label) => missing.push(label));
    // Generated AutoShift values and airgap mapping. Text only: nothing is published or run.
    const installPreview = buildInstallPreviews(source);
    previews.push(...installPreview.previews);
    if (installMethod.method !== 'agent') {
      const extra = installPreview.generation.errors.filter((message) => !installMethod.errors.includes(message));
      if (extra.length) {
        missing.push('AutoShift values cannot be generated');
        checks.push({
          id: 'autoshift-values',
          label: 'AutoShift values can be generated',
          ok: false,
          severity: 'error',
          fix: extra.join(' ')
        });
      }
    }
    checks.push({
      id: 'install-ocp',
      label: 'OpenShift install prerequisites',
      ok: missing.length === 0,
      fix: missing.length ? `Still needed: ${[...new Set(missing)].join(', ')}` : ''
    });
    if (!installMethod.execution.available) {
      checks.push({
        id: 'install-method',
        label: 'Installation method can run from Preflight',
        ok: false,
        severity: 'error',
        fix: installMethod.execution.reason
      });
    }
  } else if (action === 'configure-aap') {
    const hubOnly = isStandaloneRun(source);
    const licenseOnly = source?.pre_installs?.attach_aap_license === true
      && source?.pre_installs?.install_aap !== true;
    lines.push(
      licenseOnly
        ? 'Operation: Configure AAP — License (attach to existing AAP; no operator install)'
        : 'Operation: Configure AAP (day-2 Contoller / Hub / Galaxy — same ADO Bootstrap path)'
    );
    lines.push(
      licenseOnly
        ? 'Scope: license activation only — no Install AAP, no core platform, no unrelated Controller apply'
        : (hubOnly
          ? 'Scope: older saved "Run AAP tabs only" setting (Hub/Galaxy/Auth) — applies to Run everything saved; a reviewed run uses the scope you choose'
          : 'Scope: chosen on the next screen — Configure AAP only (just the AAP settings you enabled), or Run everything saved (full ADO Bootstrap)')
    );
    lines.push(`AAP hostname: ${source.aap?.hostname || '(empty)'}`);
    lines.push(`Version: ${aapDottedVersion(source.aap?.version) || '(empty)'}`);
    lines.push(`Organization: ${source.aap?.organization || '(empty)'}`);
    lines.push(`Project: ${source.aap?.project || '(empty)'}`);
    lines.push(`Inventory: ${source.aap?.inventory || '(empty)'}`);
    lines.push(`Admin password: ${secretIsSet(source.aap?.admin_password) ? 'set' : '(empty)'}`);
    lines.push(`OAuth token: ${secretIsSet(source.aap?.oauth_token) ? 'set' : '(empty)'}`);
    lines.push(`Vault password: ${secretIsSet(source.aap?.vault_password) ? 'set' : '(empty)'}`);
    lines.push(`Git auto_push: ${source.git?.auto_push === true ? 'on' : 'off'}`);
    if (!source.aap?.hostname) missing.push('AAP hostname');
    if (!secretIsSet(source.aap?.oauth_token) && !secretIsSet(source.aap?.admin_password)) {
      missing.push('OAuth token or admin password');
    }
    if (!secretIsSet(source.aap?.vault_password)) missing.push('Vault password');
    checks.push({
      id: 'configure-aap',
      label: 'AAP connection settings',
      ok: missing.length === 0,
      fix: missing.length ? `Still needed: ${missing.join(', ')}` : ''
    });
  } else if (action === 'configure-openshift') {
    lines.push('Operation: Configure OpenShift (existing cluster settings for ADO automation)');
    const chartHelpers = {
      bundledVersions: helpers.nfsBundledVersions,
      disconnected: helpers.disconnected,
      customChartOk: helpers.nfsCustomChartOk,
      customChartConsumable: helpers.nfsCustomChartConsumable,
      customMeta: helpers.nfsCustomMeta,
      catalogLoading: helpers.nfsCatalogLoading === true
    };
    const ocpReview = openshiftConfigureReview(source, chartHelpers)
      || { lines: [], missing: [], chartMissing: [], hasPlatform: false };
    lines.push(...(ocpReview.lines || []));
    // Connection / platform gaps only — never fold NFS chart into connection settings.
    (ocpReview.missing || []).forEach((m) => missing.push(m));
    if (!ocpReview.hasPlatform) {
      lines.push('Warning: OpenShift is not selected in Step 4 (Components & Profiles). Configure OpenShift does not select it for you, so a run that follows the Step 4 selection will not apply these settings until you select it there.');
    }
    const apiHost = String(source.openshift?.api_host || '').trim();
    lines.push(`OpenShift API host: ${apiHost || '(empty)'}`);
    openshiftApiTargetHints(apiHost).forEach((line) => lines.push(line));
    if (!apiHost) missing.push('OpenShift API host');
    if (!source.openshift?.token) missing.push('OpenShift API token');
    const connectionMissing = [...new Set(
      [...(ocpReview.missing || [])].concat(
        !apiHost ? ['OpenShift API host'] : [],
        !source.openshift?.token ? ['OpenShift API token'] : []
      )
    )];
    const chartMissing = Array.isArray(ocpReview.chartMissing)
      ? ocpReview.chartMissing
      : [];
    chartMissing.forEach((m) => {
      if (!missing.includes(m)) missing.push(m);
    });
    checks.push({
      id: 'configure-ocp',
      label: 'OpenShift connection settings',
      ok: connectionMissing.length === 0,
      fix: connectionMissing.length ? `Still needed: ${connectionMissing.join(', ')}` : ''
    });
    if (chartMissing.length) {
      checks.push({
        id: 'configure-ocp-nfs-chart',
        label: 'Configure NFS Storage — Helm chart',
        ok: false,
        severity: 'error',
        fix: chartMissing[0]
      });
    } else if (nfsCsiChartRequiredByPlan(source) && helpers.nfsBundledVersions !== undefined) {
      checks.push({
        id: 'configure-ocp-nfs-chart',
        label: 'Configure NFS Storage — Helm chart',
        ok: true,
        fix: ''
      });
    }
  }

  const gitUrl = source.aap?.git_url || source.git?.url || '';
  checks.push({
    id: 'git',
    label: 'Git project URL (for Bootstrap publish when enabled)',
    ok: Boolean(String(gitUrl).trim()) || action === 'configure-openshift'
      || action === 'install-aap'
      || action === 'install-openshift',
    fix: String(gitUrl).trim() ? '' : 'Set Project Git Source URL on Step 2 if Bootstrap should publish.'
  });

  // Same credential preflight Bootstrap uses — statuses only, never secret values.
  // Install OpenShift (O1.1) is the exception: the installer preparation (validate, generate,
  // download, bundle) runs on the Preflight server from the installer form alone. It uses no Vault
  // password, no AAP or Controller credential, no Git token and no existing-cluster token, so none
  // of those are asked for or can block Continue. The installer's own requirements (pull secret,
  // SSH public key, cluster name, domain, mirror settings) are checked above.
  const installerOnly = action === 'install-openshift';
  const credStatuses = installerOnly
    ? []
    : credentialReviewStatuses(source, { preferredOperation: action });
  lines.push(installerOnly
    ? 'Credentials: Bootstrap credentials are not used by the installer preparation.'
    : 'Credential status (Review ≡ Bootstrap):');
  credStatuses.forEach((row) => {
    lines.push(`  ${row.label}: ${credentialStatusWord(row.status)}`);
  });

  const secretGaps = installerOnly
    ? []
    : listRequiredSecretGaps(source, { preferredOperation: action });
  secretGaps.forEach((gap) => {
    const label = gap.label || gap.path;
    if (!missing.includes(label)) missing.push(label);
  });
  const secretsOk = secretGaps.length === 0;
  checks.push({
    id: 'credentials',
    label: installerOnly
      ? 'Bootstrap credentials (not used by the installer preparation)'
      : 'Required credentials available (not redacted placeholders)',
    ok: secretsOk,
    fix: secretsOk
      ? ''
      : `Still needed: ${secretGaps.map((g) => g.label || g.path).join(', ')}`
  });

  const uniqueMissing = [...new Set(missing)];
  return {
    action,
    label: operationLabel(action),
    // A secret pasted into a field the recap quotes (cluster name, domain, a URL) must not be printed.
    lines: lines.map(scrubPatterns),
    previews,
    missing: uniqueMissing,
    checks,
    credentialStatuses: credStatuses,
    secretGaps,
    ready: uniqueMissing.length === 0 && checks.filter((c) => c.id !== 'git').every((c) => c.ok)
  };
}

/** Keep only readiness issues that matter for the active sidebar operation. */
export function filterReadinessForOperation(action, issues = []) {
  const list = Array.isArray(issues) ? issues : [];
  if (!isInstallConfigureOperation(action)) return list;
  // Install OpenShift (O1.1): the issues passed in are Bootstrap requirements (target platform,
  // Vault password, Controller and Git settings). None of them apply to the installer preparation.
  // Its own requirements are in buildOperationRecap(...).missing, which the caller lists separately.
  if (action === 'install-openshift') return [];

  return list.filter((issue) => {
    const step = String(issue.step || '').toLowerCase();
    const msg = String(issue.message || '').toLowerCase();
    // Configure AAP never needs OpenShift API / target-platform readiness from saved platforms.
    if (action === 'configure-aap') {
      if (/openshift api|target platform|^platform for /i.test(msg)) return false;
      return step === 'aap' || step === 'platforms' || step === 'core' || step === 'setup'
        || step === 'operation' || /aap|vault|organization|hostname|oauth|admin password/i.test(msg);
    }
    if (action === 'install-aap') {
      return step === 'aap' || step === 'platforms' || step === 'core' || step === 'setup'
        || /aap|vault|galaxy|hub|oauth|organization|project|admin password/.test(msg);
    }
    if (action === 'configure-openshift') {
      return step === 'core' || step === 'setup' || step === 'platforms' || step === 'components'
        || step === 'operation'
        || /openshift|api host|token|pull secret|cluster|domain|helm chart|csi-driver-nfs|nfs storage/.test(msg);
    }
    return true;
  });
}
