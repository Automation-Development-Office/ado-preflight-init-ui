/**
 * Presentation model for Step 5 Review cards.
 * Does not change Bootstrap flag formulas or payload construction —
 * only reshapes existing resolveLiveBootstrapFlags / form fields for UI.
 */

import {
  buildBootstrapExecutionPlan,
  liveAutoGitPush,
  resolveLiveBootstrapFlags
} from './bootstrapExecutionPlan.mjs';
import { displayName, shortDisplayName } from './displayNames.mjs';
import { buildReviewModel } from './reviewModel.mjs';
import { applyStandaloneRun } from './standaloneRun.mjs';
import { gatewayTlsIsSkipped, gatewayTlsMode, GATEWAY_TLS_MODE } from './keycloakGatewayTls.mjs';
import { buildRhbkExecutionPlan } from './rhbkExecutionPlan.mjs';
import { buildTlsOverview } from './tlsOverview.mjs';
import {
  refreshDecisionReason,
  shouldRefreshControllerDependencies
} from './controllerDependencyRefresh.mjs';

const PLATFORM_GROUPS = ['openshift', 'rhel', 'patching', 'aws', 'provision', 'satellite'];

function hasText(value) {
  return Boolean(String(value || '').trim());
}

function textOrNotConfigured(value) {
  const t = String(value || '').trim();
  return t || 'Not configured';
}

function chipLabelForItem(item) {
  const platform = item.platform
    ? displayName(item.platform)
    : (PLATFORM_GROUPS.includes(item.id) ? displayName(item.id) : '');
  let name = shortDisplayName(item.id) || item.label || displayName(item.id);
  if (item.id === 'update_default_ingress') name = 'Update Default Ingress';
  if (item.id === 'nfs_csi') name = 'NFS CSI Storage';
  if (item.id === 'iscsi_csi') name = 'Synology iSCSI CSI Storage';
  if (item.id === 'rhel' && item.kind === 'shell') name = 'Base Configuration';
  if (item.id === 'satellite' && item.kind === 'shell') name = 'Configure Satellite';
  if (item.id === 'patching' && item.kind === 'shell') name = 'Configure Patching';
  if (platform && name && !String(name).startsWith(platform)) {
    return `${platform} — ${name}`;
  }
  return name || platform || item.id;
}

const GIT_PROVIDER_LABELS = Object.freeze({
  gitlab: 'GitLab',
  github: 'GitHub',
  bitbucket: 'Bitbucket',
  azure_repos: 'Azure DevOps',
  gitea: 'Gitea',
  other: 'Generic Git'
});

function enabledDisabled(flag) {
  return flag ? 'Enabled' : 'Disabled';
}

function gitSkipTlsEnabled(git = {}) {
  return git.skip_tls_verify === true
    || git.skip_tls_verify === 'true'
    || git.skip_tls_verify === 1;
}

/**
 * Strip credentials from a repository URL before Review displays it.
 * Never returns username, password, token, or secret query values.
 */
export function sanitizeReviewGitUrl(raw) {
  const text = String(raw || '').trim();
  if (!text) return '';
  try {
    const parsed = new URL(text);
    parsed.username = '';
    parsed.password = '';
    const drop = [];
    parsed.searchParams.forEach((_value, key) => {
      if (/token|password|passwd|secret|auth|key/i.test(key)) drop.push(key);
    });
    drop.forEach((key) => parsed.searchParams.delete(key));
    return parsed.toString();
  } catch {
    return text
      .replace(/^(https?:\/\/)([^/@\s]+)@/i, '$1')
      .replace(/\/\/([^/@\s]+)@/, '//')
      .replace(/([?&])(token|password|passwd|secret|auth|access_token|private_token)=[^&]*/gi, '$1')
      .replace(/[?&]$/, '');
  }
}

function hostnameFromGitUrl(raw) {
  const text = String(raw || '').trim();
  if (!text) return '';
  try {
    return new URL(text).hostname.toLowerCase();
  } catch {
    const ssh = text.match(/^(?:ssh:\/\/)?(?:[^@]+@)?([^/:]+)/i);
    return ssh ? String(ssh[1] || '').toLowerCase() : '';
  }
}

/**
 * Prefer the Step 2 provider. If it is missing, detect from the hostname.
 * Self-hosted hosts that contain a known product name still match.
 */
export function resolveReviewGitProvider(data = {}, rawUrl = '') {
  const configured = String(data.scm_tool || data.git?.scm_tool || '').trim().toLowerCase();
  if (configured && GIT_PROVIDER_LABELS[configured]) {
    return {
      id: configured === 'other' ? 'generic' : configured,
      label: GIT_PROVIDER_LABELS[configured],
      source: 'configured'
    };
  }
  if (configured) {
    return { id: configured, label: configured, source: 'configured' };
  }
  const host = hostnameFromGitUrl(rawUrl);
  if (!host) {
    return { id: 'generic', label: 'Generic Git', source: 'undetected' };
  }
  if (host === 'github.com' || host.endsWith('.github.com') || host.includes('github')) {
    return { id: 'github', label: 'GitHub', source: 'hostname' };
  }
  if (host.includes('gitlab')) {
    return { id: 'gitlab', label: 'GitLab', source: 'hostname' };
  }
  if (host.includes('bitbucket')) {
    return { id: 'bitbucket', label: 'Bitbucket', source: 'hostname' };
  }
  if (
    host === 'dev.azure.com'
    || host.endsWith('.visualstudio.com')
    || host.includes('azure.com')
    || host.includes('azuredevops')
  ) {
    return { id: 'azure_repos', label: 'Azure DevOps', source: 'hostname' };
  }
  if (host.includes('gitea')) {
    return { id: 'gitea', label: 'Gitea', source: 'hostname' };
  }
  return { id: 'generic', label: 'Generic Git', source: 'hostname' };
}

function additionalEnvironmentNames(data = {}) {
  const primary = String(data.environment || data.env || '').trim().toLowerCase();
  const raw = data.additional_environments;
  const list = Array.isArray(raw)
    ? raw
    : String(raw || '').split(/[,\s]+/);
  return list
    .map((name) => String(name || '').trim())
    .filter((name) => name && name.toLowerCase() !== primary);
}

function globalTlsBypassLabel(data = {}) {
  const state = buildTlsOverview(data).preference.state;
  if (state === 'all') return 'Enabled';
  if (state === 'mixed') return 'Mixed';
  return 'Disabled';
}

function resolveEnvironmentSummary(data = {}, flags = {}) {
  const extras = additionalEnvironmentNames(data);
  const connected = data.deployment_mode === 'connected';
  return {
    executionMode: flags.aapEnabled ? 'Using AAP' : 'Without AAP',
    environmentType: textOrNotConfigured(data.environment || data.env),
    connectivity: connected ? 'Connected' : 'Disconnected (Air-gapped)',
    globalTlsBypass: globalTlsBypassLabel(data),
    domain: hasText(data.domain) ? String(data.domain).trim() : '',
    additionalEnvironments: extras.length ? extras.join(', ') : '',
    generateAdditionalGroupVars: extras.length
      ? enabledDisabled(data.additional_environments_create_group_vars === true)
      : ''
  };
}

function resolveGitInfo(data = {}, flags = {}) {
  const aap = data.aap || {};
  const git = data.git || {};
  const enabled = liveAutoGitPush(data);
  const rawUrl = String(aap.git_url || git.url || '').trim();
  const sanitized = sanitizeReviewGitUrl(rawUrl);
  const provider = resolveReviewGitProvider(data, sanitized || rawUrl);
  const overrides = git.overrides || {};
  const replaceAll = overrides.all === true || git.overwrite_generated === true;
  const replaceEnv = replaceAll || overrides.group_vars_current_env === true;
  const replaceTemplates = replaceAll || overrides.job_and_workflow_templates === true;
  return {
    enabled,
    statusLabel: enabled ? 'Enabled' : 'Disabled',
    hint: 'Independent of AAP mode.',
    provider: provider.label,
    providerSource: provider.source,
    url: sanitized || 'Not configured',
    branch: textOrNotConfigured(aap.git_branch || git.branch || 'main'),
    urlConfigured: hasText(sanitized),
    branchConfigured: hasText(aap.git_branch || git.branch || 'main'),
    autoPush: enabledDisabled(enabled),
    skipPreflightTls: enabledDisabled(gitSkipTlsEnabled(git)),
    controllerTlsBypass: flags.aapEnabled
      ? enabledDisabled(git.controller_skip_tls_verify === true)
      : '',
    replaceEnvironmentVariables: replaceAll ? 'Included' : enabledDisabled(replaceEnv),
    replaceJobTemplates: replaceAll ? 'Included' : enabledDisabled(replaceTemplates),
    replaceAll: enabledDisabled(replaceAll),
    replaceAllEnabled: replaceAll,
    replaceAllWarning: replaceAll
      ? 'Destructive re-clone and regeneration of generated content.'
      : '',
    refreshControllerDependencies: flags.aapEnabled
      ? (shouldRefreshControllerDependencies(data)
        ? (refreshDecisionReason(data) === 'replace-all' ? 'Included' : 'Enabled')
        : 'Disabled')
      : 'Not applicable'
  };
}

function scopeAndPlaybook(flags) {
  if (!flags.aapEnabled) {
    return {
      executionMode: 'Local / No AAP',
      bootstrapScope: 'Generate playbooks without Controller apply',
      playbookExecution: 'Local Ansible runner',
      controllerApply: 'No — Controller configuration will not be applied'
    };
  }
  if (flags.licenseAttachOnly) {
    return {
      executionMode: 'Using AAP',
      bootstrapScope: 'Configure AAP — License (attach to existing AAP)',
      playbookExecution: 'License attach only — no operator install',
      controllerApply: 'No — unrelated Controller configuration is not applied'
    };
  }
  if (flags.hubUpdateCollectionOnly) {
    return {
      executionMode: 'Using AAP',
      bootstrapScope: 'Run AAP tabs only (Hub/Galaxy/Auth)',
      playbookExecution: 'Controller (hub-only — JT/WT apply skipped)',
      controllerApply: 'Limited — Hub/Galaxy/Auth only'
    };
  }
  if (flags.varsOnly) {
    return {
      executionMode: 'Using AAP',
      bootstrapScope: 'Vars / vault files only',
      playbookExecution: 'Controller project vars only',
      controllerApply: 'No full Controller apply this run'
    };
  }
  if (flags.installAapDuringBootstrap) {
    return {
      executionMode: 'Using AAP',
      bootstrapScope: 'Install AAP during bootstrap',
      playbookExecution: 'Controller day-2 apply deferred',
      controllerApply: 'Deferred until Using AAP after install'
    };
  }
  return {
    executionMode: 'Using AAP',
    bootstrapScope: flags.configureAap
      ? 'Full ADO Bootstrap (generate + apply Controller configs)'
      : 'Generate without Controller apply',
    playbookExecution: flags.configureAap
      ? 'Controller job templates / workflows after publish + sync'
      : 'Local generation; Controller apply off',
    controllerApply: flags.bootstrap_apply_aap_configs
      ? 'Yes — Controller configuration will be applied'
      : 'No — Controller configuration will not be applied'
  };
}

function executionEnvironmentReview(data = {}, flags = {}) {
  const aap = data.aap || {};
  if (!flags.aapEnabled) {
    return {
      organization: '',
      executionEnvironment: '',
      hubPushEe: false,
      hubImageName: '',
      hubControllerEeName: ''
    };
  }
  const hubPush = aap.hub_push_ee === true;
  return {
    organization: textOrNotConfigured(aap.organization),
    executionEnvironment: textOrNotConfigured(aap.execution_environment),
    hubPushEe: hubPush,
    hubImageName: hubPush ? textOrNotConfigured(aap.hub_ee_name) : '',
    hubControllerEeName: hubPush ? textOrNotConfigured(aap.hub_ee_execution_environment_name) : ''
  };
}

function flagRows(flags) {
  const keys = [
    'generate_playbooks',
    'generate_aap_configs',
    'bootstrap_apply_aap_configs',
    'bootstrap_hub_update_collection_only'
  ];
  return keys.map((key) => {
    const value = Boolean(flags[key]);
    return {
      key,
      value,
      label: value ? 'true' : 'false',
      tone: value ? 'success' : 'neutral'
    };
  });
}

function buildPlatformSections(data = {}, reviewItems = []) {
  const components = Array.isArray(data.components) ? data.components : [];
  const all = components.includes('all');
  const sections = [];

  PLATFORM_GROUPS.forEach((group) => {
    if (!all && !components.includes(group)) return;
    const apps = Array.isArray(data.component_apps?.[group])
      ? data.component_apps[group].filter(Boolean)
      : [];
    const opts = Array.isArray(data.component_options?.[group])
      ? data.component_options[group].filter(Boolean)
      : [];
    const cfg = data.component_config?.[group] || {};
    const rows = [];
    const selectedLabels = reviewItems
      .filter((item) => item.platform === group || item.id === group)
      .map((item) => chipLabelForItem(item));

    if (group === 'openshift') {
      const ocp = data.openshift || {};
      rows.push({
        label: 'OpenShift API',
        value: textOrNotConfigured(ocp.api_host),
        href: hasText(ocp.api_host) ? String(ocp.api_host).trim() : null,
        tone: hasText(ocp.api_host) ? 'info' : 'neutral'
      });
      rows.push({
        label: 'OpenShift apps domain',
        value: textOrNotConfigured(ocp.apps_domain),
        tone: hasText(ocp.apps_domain) ? 'info' : 'neutral'
      });
      if (opts.includes('update_default_ingress')) {
        const cm = data.component_config?.cert_manager || {};
        rows.push({
          label: 'Default Ingress',
          value: cm.update_default_ingress === true
            ? 'Selected (TLS PEMs under Certificate Manager config)'
            : 'Selected',
          tone: 'info'
        });
      }
      rows.push({
        label: 'Selected OpenShift automation',
        value: selectedLabels.length
          ? selectedLabels.join('; ')
          : (apps.length || opts.length
            ? [...apps, ...opts].map((id) => displayName(id)).join(', ')
            : 'Platform selected — no apps/options yet'),
        tone: selectedLabels.length || apps.length || opts.length ? 'info' : 'neutral'
      });
    } else if (group === 'rhel') {
      const host = cfg.hostname || cfg.hosts;
      const hostText = Array.isArray(host)
        ? host.filter(Boolean).join(', ')
        : String(host || '').trim();
      rows.push({
        label: 'RHEL target',
        value: textOrNotConfigured(hostText),
        tone: hostText ? 'info' : 'neutral'
      });
      const mode = data.deployment_mode || data.connectivity;
      rows.push({
        label: 'RHEL connection',
        value: mode === 'disconnected'
          ? 'Air-gapped (disconnected)'
          : mode === 'connected'
            ? 'Connected'
            : 'Not configured',
        tone: mode ? 'info' : 'neutral'
      });
      if (hasText(cfg.version) || hasText(cfg.rhel_version)) {
        rows.push({
          label: 'RHEL version(s)',
          value: String(cfg.version || cfg.rhel_version).trim(),
          tone: 'info'
        });
      }
      rows.push({
        label: 'Selected RHEL automation',
        value: selectedLabels.length
          ? selectedLabels.join('; ')
          : (apps.length ? apps.map((id) => displayName(id)).join(', ') : 'Base Configuration'),
        tone: 'info'
      });
    } else if (group === 'satellite') {
      const sat = data.component_config?.satellite || {};
      rows.push({
        label: 'Satellite URL',
        value: textOrNotConfigured(sat.hostname || sat.server_url || sat.url),
        tone: hasText(sat.hostname || sat.server_url || sat.url) ? 'info' : 'neutral'
      });
      rows.push({
        label: 'Selected Satellite operations',
        value: selectedLabels.length
          ? selectedLabels.join('; ')
          : (opts.length
            ? opts.map((id) => displayName(id)).join(', ')
            : (apps.length ? apps.map((id) => displayName(id)).join(', ') : 'Configure Satellite')),
        tone: 'info'
      });
    } else if (group === 'patching') {
      rows.push({
        label: 'Patching scope',
        value: selectedLabels.length
          ? selectedLabels.join('; ')
          : (apps.length ? apps.map((id) => displayName(id)).join(', ') : 'Configure Patching'),
        tone: 'info'
      });
      const host = cfg.hostname || cfg.hosts || cfg.inventory;
      const hostText = Array.isArray(host)
        ? host.filter(Boolean).join(', ')
        : String(host || '').trim();
      rows.push({
        label: 'Target inventory',
        value: textOrNotConfigured(hostText),
        tone: hostText ? 'info' : 'neutral'
      });
      if (hasText(cfg.maintenance_window) || hasText(cfg.window)) {
        rows.push({
          label: 'Maintenance settings',
          value: String(cfg.maintenance_window || cfg.window).trim(),
          tone: 'info'
        });
      }
    } else if (group === 'aws') {
      const aws = data.component_config?.aws || data.aws || {};
      rows.push({
        label: 'Region',
        value: textOrNotConfigured(aws.default_region || aws.region),
        tone: hasText(aws.default_region || aws.region) ? 'info' : 'neutral'
      });
      rows.push({
        label: 'Selected AWS automation',
        value: selectedLabels.length
          ? selectedLabels.join('; ')
          : (apps.length ? apps.map((id) => displayName(id)).join(', ') : 'Not configured'),
        tone: apps.length || selectedLabels.length ? 'info' : 'neutral'
      });
    } else if (group === 'provision') {
      rows.push({
        label: 'Selected provisioning',
        value: selectedLabels.length
          ? selectedLabels.join('; ')
          : (apps.length ? apps.map((id) => displayName(id)).join(', ') : 'Not configured'),
        tone: apps.length || selectedLabels.length ? 'info' : 'neutral'
      });
    }

    sections.push({
      id: group,
      title: displayName(group),
      rows
    });
  });

  return sections;
}

function buildSecuritySection(data = {}, flags = {}) {
  const aap = data.aap || {};
  const ocp = data.openshift || {};
  const git = data.git || {};
  const vaultSet = hasText(aap.vault_password);
  const vaultName = String(aap.vault_credential_name || '').trim();
  const rows = [];
  const warnings = [];

  rows.push({
    label: flags.aapEnabled ? 'Vault credential' : 'Local vault encrypt',
    value: vaultSet
      ? (vaultName
        ? `Vault password set (${vaultName})`
        : 'Vault password set')
      : 'Vault password missing',
    tone: vaultSet ? 'success' : 'error',
    hint: flags.aapEnabled
      ? undefined
      : '(used for generated vault files, not Controller)'
  });

  if (vaultName) {
    rows.push({
      label: 'Vault credential name',
      value: vaultName,
      tone: 'info'
    });
  }

  const ocpSkip = ocp.skip_tls_verify === true || ocp.verify_ssl === false;
  const aapSkip = aap.skip_tls_verify === true || aap.verify_ssl === false;
  const gitSkip = git.skip_tls_verify === true;
  const controllerGitSkip = git.controller_skip_tls_verify === true;
  const oidc = aap.auth?.keycloak_oidc;
  const gatewayKeycloakOn = flags.aapEnabled && oidc?.enabled === true;
  const gatewaySkip = gatewayKeycloakOn && gatewayTlsIsSkipped(oidc.verify_ssl);
  const gatewayMode = gatewayTlsMode(oidc?.verify_ssl);
  rows.push({
    label: 'TLS verification',
    value: [
      hasText(ocp.api_host)
        ? `OpenShift: ${ocpSkip ? 'skipped (lab CA)' : 'verify enabled'}`
        : null,
      flags.aapEnabled
        ? `AAP API: ${aapSkip ? 'skipped' : 'verify enabled'}`
        : null,
      gatewayKeycloakOn
        ? `AAP Gateway → Keycloak: ${gatewaySkip
          ? (gatewayMode === GATEWAY_TLS_MODE.skip ? 'skipped' : 'skipped (not set, legacy default)')
          : 'verify enabled'}`
        : null,
      `Preflight Git: ${gitSkip ? 'skipped' : 'verify enabled'}`,
      flags.aapEnabled
        ? `Controller Git (project sync): ${controllerGitSkip ? 'bypass requested (Controller-wide AWX_TASK_ENV)' : 'verify enabled'}`
        : null
    ].filter(Boolean).join(' · ') || 'Not configured',
    tone: (ocpSkip || aapSkip || gitSkip || controllerGitSkip || gatewaySkip) ? 'warning' : 'info'
  });
  if (flags.aapEnabled && hasText(aap.version)) {
    rows.push({
      label: 'AAP version',
      value: String(aap.version).includes('.')
        ? String(aap.version)
        : ({ 24: '2.4', 25: '2.5', 26: '2.6', 27: '2.7' }[String(aap.version)] || String(aap.version)),
      tone: 'info'
    });
  }

  if (!vaultSet) {
    warnings.push('Vault password is required before Bootstrap can encrypt generated vault files.');
  }
  if (flags.aapEnabled && !hasText(aap.hostname)) {
    warnings.push('AAP Controller hostname is empty.');
  }
  if (liveAutoGitPush(data) && !hasText(aap.git_url || git.url)) {
    warnings.push('Git auto-push is enabled but repository URL is not configured.');
  }

  return { rows, warnings };
}

/**
 * @returns structured Step 5 card model. `plan.lines` / `plan.flags` stay authoritative.
 */
export function buildReviewPlanView({
  data: rawData = {},
  bootstrapStatus = 'idle',
  validationIssues = null
} = {}) {
  // What the server will run. A standalone run drops components, so none are shown as chips.
  const data = applyStandaloneRun(rawData || {});
  const flags = resolveLiveBootstrapFlags(data);
  const plan = buildBootstrapExecutionPlan(data);
  const review = buildReviewModel({
    data,
    bootstrapStatus,
    validationIssues
  });
  const chips = review.items.length
    ? review.items.map((item) => ({
      id: `${item.kind}:${item.id}`,
      label: chipLabelForItem(item),
      validation: item.validation || 'ok',
      validationMessage: item.validationMessage || ''
    }))
    : [];
  // Platform selected with no apps/options yet — still show a readable chip.
  if (!chips.length) {
    const components = Array.isArray(data.components) ? data.components : [];
    const all = components.includes('all');
    PLATFORM_GROUPS.forEach((group) => {
      if (!all && !components.includes(group)) return;
      chips.push({
        id: `platform:${group}`,
        label: displayName(group),
        validation: 'ok',
        validationMessage: ''
      });
    });
  }

  const execution = {
    ...scopeAndPlaybook(flags),
    ...executionEnvironmentReview(data, flags)
  };
  const environment = resolveEnvironmentSummary(data, flags);
  const git = resolveGitInfo(data, flags);
  const security = buildSecuritySection(data, flags);
  const platforms = buildPlatformSections(data, review.items);
  const rhbkPlan = buildRhbkExecutionPlan(data);

  return {
    plan,
    flags,
    review,
    header: {
      scopeLabel: plan.scopeLabel,
      hubOnly: plan.hubOnly === true,
      noAap: plan.noAap === true
    },
    selection: {
      chips,
      emptyLabel: 'No platforms, components, or options selected yet.'
    },
    environment,
    execution,
    git,
    resolvedFlags: flagRows(flags),
    platforms,
    rhbkPlan: rhbkPlan.applicable ? rhbkPlan : null,
    security,
    /** Fingerprint for “payload identical” checks — mirrors live flags only. */
    effectiveFlagsFingerprint: JSON.stringify({
      generate_playbooks: flags.generate_playbooks,
      generate_aap_configs: flags.generate_aap_configs,
      bootstrap_apply_aap_configs: flags.bootstrap_apply_aap_configs,
      bootstrap_hub_update_collection_only: flags.bootstrap_hub_update_collection_only,
      autoGitPush: flags.autoGitPush,
      generate_playbook_repo_git_push: flags.generate_playbook_repo_git_push
    }),
    /** Same human lines as before the card redesign (regression anchor). */
    legacyLines: plan.lines
  };
}
