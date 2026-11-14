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
  ensureAapInstallHubStorageDefaults,
  resolveAapInstallFlags
} from './aapInstallComponents.mjs';
import {
  credentialReviewStatuses,
  hasConfiguredSecret,
  listRequiredSecretGaps
} from './preflightSecrets.mjs';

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

  if (action === 'install-aap') {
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
    // Day-2 Contoller connection — not an Install AAP run.
    // Do not force hub-only here; scope stays whatever the form/import already has.
    if (copy.aap.enabled === false && !copy.pre_installs.install_aap) {
      copy.aap.enabled = true;
    }
    if (!copy.pre_installs.install_aap) {
      copy.pre_installs.install_aap = false;
      if (copy.component_config.aap && typeof copy.component_config.aap === 'object') {
        copy.component_config.aap.install_during_bootstrap = false;
      }
    }
  } else if (action === 'configure-openshift') {
    const hasOcp = copy.components.includes('openshift') || copy.components.includes('all');
    if (!hasOcp) copy.components = [...copy.components, 'openshift'];
  }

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
  if (/ocp\.prod\.|apps\.ocp\.prod\./.test(host)) {
    lines.push(
      'Target note: API host looks like OpenShift PROD — MinIO and AAP install destinations must match this cluster (not DEV).'
    );
  } else if (/ocp-dev\.|apps\.ocp-dev\./.test(host)) {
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
      const storageClasses = Array.isArray(helpers.storageClasses) ? helpers.storageClasses : [];
      const rwxEvidence = Array.isArray(helpers.rwxEvidence) ? helpers.rwxEvidence : [];
      aapInstallReviewExtraLines(cfg, { storageClasses, rwxEvidence }).forEach((line) => lines.push(line));
      openshiftApiTargetHints(apiHost).forEach((line) => lines.push(line));
      if (!apiHost) missing.push('OpenShift API host');
      if (!secretIsSet(source.openshift?.token)) missing.push('OpenShift API token');
      if (!cfg.namespace) missing.push('AAP namespace');
      aapInstallStorageMissing(cfg, { storageClasses, rwxEvidence }).forEach((item) => missing.push(item));
      aapInstallDatabaseMissing(cfg, { storageClasses }).forEach((item) => missing.push(item));
    }
    lines.push(`License mode: ${pre.license_mode || cfg.license_mode || 'none'}`);
    lines.push(`Admin password: ${secretIsSet(source.aap?.admin_password) ? 'set' : '(empty)'}`);
    lines.push(`Vault password: ${secretIsSet(source.aap?.vault_password) ? 'set' : '(empty)'}`);
    if (!secretIsSet(source.aap?.admin_password)) missing.push('AAP admin password');
    if (!secretIsSet(source.aap?.vault_password)) missing.push('Vault password');
    const storageClassesForChecks = Array.isArray(helpers.storageClasses) ? helpers.storageClasses : [];
    const rwxEvidenceForChecks = Array.isArray(helpers.rwxEvidence) ? helpers.rwxEvidence : [];
    const storageMissing = target === 'rhel'
      ? []
      : aapInstallStorageMissing(cfg, {
        storageClasses: storageClassesForChecks,
        rwxEvidence: rwxEvidenceForChecks
      });
    const hubWarnings = target === 'rhel'
      ? []
      : aapInstallHubStorageWarnings(cfg, {
        storageClasses: storageClassesForChecks,
        rwxEvidence: rwxEvidenceForChecks
      });
    const databaseMissing = target === 'rhel'
      ? []
      : aapInstallDatabaseMissing(cfg, { storageClasses: storageClassesForChecks });
    const databaseWarnings = target === 'rhel'
      ? []
      : aapInstallDatabaseWarnings(cfg, { storageClasses: storageClassesForChecks });
    const fieldMissing = missing.filter(
      (m) => !storageMissing.includes(m) && !databaseMissing.includes(m)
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
    }
  } else if (action === 'install-openshift') {
    const agent = source.openshift?.agent_installer || {};
    const apiHost = String(source.openshift?.api_host || '').trim();
    lines.push('Operation: Install OpenShift (agent installer settings)');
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
    checks.push({
      id: 'install-ocp',
      label: 'OpenShift install prerequisites',
      ok: missing.length === 0,
      fix: missing.length ? `Still needed: ${missing.join(', ')}` : ''
    });
  } else if (action === 'configure-aap') {
    const hubOnly = source.aap?.standalone_run === true
      || source.aap?.hub_update_collection_only === true
      || source.hub?.update_only === true;
    lines.push('Operation: Configure AAP (day-2 Contoller / Hub / Galaxy — same ADO Bootstrap path)');
    lines.push(
      hubOnly
        ? 'Scope: Run AAP tabs only (Hub/Galaxy/Auth) — inventory/project/JT/WT Contoller apply skipped'
        : 'Scope: Full ADO Bootstrap by default (uncheck Hub → Run AAP tabs only to limit)'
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
    const ocpReview = openshiftConfigureReview(source) || { lines: [], missing: [], hasPlatform: false };
    lines.push(...(ocpReview.lines || []));
    (ocpReview.missing || []).forEach((m) => missing.push(m));
    if (!ocpReview.hasPlatform) {
      lines.push('Note: select OpenShift on Step 1 / platforms before Bootstrap if it is not already selected.');
    }
    const apiHost = String(source.openshift?.api_host || '').trim();
    lines.push(`OpenShift API host: ${apiHost || '(empty)'}`);
    openshiftApiTargetHints(apiHost).forEach((line) => lines.push(line));
    if (!apiHost) missing.push('OpenShift API host');
    if (!source.openshift?.token) missing.push('OpenShift API token');
    checks.push({
      id: 'configure-ocp',
      label: 'OpenShift connection settings',
      ok: Boolean(apiHost && source.openshift?.token) && (ocpReview.missing || []).length === 0,
      fix: missing.length ? `Still needed: ${[...new Set(missing)].join(', ')}` : ''
    });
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
  const credStatuses = credentialReviewStatuses(source, { preferredOperation: action });
  lines.push('Credential status (Review ≡ Bootstrap):');
  credStatuses.forEach((row) => {
    lines.push(`  ${row.label}: ${credentialStatusWord(row.status)}`);
  });

  const secretGaps = listRequiredSecretGaps(source, { preferredOperation: action });
  secretGaps.forEach((gap) => {
    const label = gap.label || gap.path;
    if (!missing.includes(label)) missing.push(label);
  });
  const secretsOk = secretGaps.length === 0;
  checks.push({
    id: 'credentials',
    label: 'Required credentials available (not redacted placeholders)',
    ok: secretsOk,
    fix: secretsOk
      ? ''
      : `Still needed: ${secretGaps.map((g) => g.label || g.path).join(', ')}`
  });

  const uniqueMissing = [...new Set(missing)];
  return {
    action,
    label: operationLabel(action),
    lines,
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

  return list.filter((issue) => {
    const step = String(issue.step || '').toLowerCase();
    const msg = String(issue.message || '').toLowerCase();
    if (action === 'install-aap' || action === 'configure-aap') {
      return step === 'aap' || step === 'platforms' || step === 'core' || step === 'setup'
        || /aap|vault|galaxy|hub|oauth|organization|project|admin password/.test(msg);
    }
    if (action === 'install-openshift' || action === 'configure-openshift') {
      return step === 'core' || step === 'setup' || step === 'platforms' || step === 'components'
        || /openshift|api host|token|pull secret|cluster|domain/.test(msg);
    }
    return true;
  });
}
