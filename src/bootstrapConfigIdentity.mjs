/**
 * Bootstrap configuration identity — non-secret fingerprint of execution-relevant
 * form state. Used to detect when Step 6 still shows a prior Bootstrap run after
 * the operator changed platforms, components, cluster, Git, or storage settings.
 *
 * Never includes credential values — only presence flags and public structure.
 */

import {
  configurationFingerprint,
  fingerprintComponentOptions
} from './wizardArchitecture.mjs';
import { isStandaloneRun } from './standaloneRun.mjs';

function list(value) {
  return Array.isArray(value) ? value.filter(Boolean) : [];
}

function bool(value) {
  return value === true || value === 'true';
}

/**
 * Expand the shared domain fingerprint with Bootstrap execution-relevant fields.
 * Secrets stay out; changing HTPasswd ↔ Storage Class, Git branch, cluster API,
 * or AAP mode must change the digest.
 *
 * Uses the same component_options canonicalization as configurationFingerprint
 * (platform + selected-app options). Never correlates on selected_component_apps.
 */
export function bootstrapExecutionFingerprint(data = {}) {
  const base = configurationFingerprint(data || {});
  const aap = data?.aap || {};
  const git = data?.git || {};
  const ocp = data?.openshift || {};

  return {
    ...base,
    component_options: fingerprintComponentOptions(data || {}),
    aap_enabled: aap.enabled !== false,
    aap_organization: String(aap.organization || '').trim(),
    aap_project: String(aap.project || '').trim(),
    aap_execution_environment: aap.enabled === false
      ? ''
      : String(aap.execution_environment || '').trim(),
    aap_hub_push_ee: aap.enabled !== false && bool(aap.hub_push_ee),
    aap_hub_ee_name: aap.enabled !== false && bool(aap.hub_push_ee)
      ? String(aap.hub_ee_name || '').trim()
      : '',
    aap_hub_ee_execution_environment_name: aap.enabled !== false && bool(aap.hub_push_ee)
      ? String(aap.hub_ee_execution_environment_name || '').trim()
      : '',
    standalone_run: isStandaloneRun(data),
    git_branch: String(aap.git_branch || git.branch || 'main').trim() || 'main',
    git_auto_push: bool(git.auto_push),
    git_vars_only: bool(git.vars_only),
    git_refresh_controller_dependencies: aap.enabled === false
      ? false
      : (bool(git.refresh_controller_dependencies) || git?.overrides?.all === true || git.overwrite_generated === true),
    ocp_api_host: String(ocp.api_host || '').trim(),
    ocp_apps_domain: String(ocp.apps_domain || '').trim(),
    storage_class_nfs: ocp.storage_class_nfs !== false,
    storage_class_iscsi: bool(ocp.storage_class_iscsi),
    nfs_include_in_workflow: bool(ocp.nfs_include_in_workflow),
    iscsi_include_in_workflow: bool(ocp.iscsi_include_in_workflow),
    install_nfs_during_bootstrap: ocp.install_nfs_during_bootstrap !== false,
    install_iscsi_during_bootstrap: bool(ocp.install_iscsi_during_bootstrap),
    install_htpasswd_during_bootstrap: ocp.install_htpasswd_during_bootstrap !== false,
    nfs_server: String(ocp.nfs_server || '').trim(),
    nfs_share: String(ocp.nfs_share || '').trim(),
    nfs_storage_class: String(ocp.nfs_storage_class || ocp.storage_class_name || '').trim(),
    ansible_state: String(data?.ansible?.state || 'present').trim() || 'present'
  };
}

/** Sync correlation hash (browser + Node; no node:crypto). */
function correlationDigest(canonical) {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x9e3779b9;
  const text = String(canonical || '');
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + ((i % 7) + 1)), 0x01000193) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

export function bootstrapExecutionFingerprintDigest(data = {}) {
  return correlationDigest(JSON.stringify(bootstrapExecutionFingerprint(data)));
}

const FINGERPRINT_LABELS = Object.freeze({
  environment: 'Environment',
  domain: 'Domain',
  deployment_mode: 'Deployment mode',
  components: 'Components',
  component_apps: 'Selected apps',
  component_options: 'Component options',
  git_url: 'Git URL',
  git_branch: 'Git branch',
  git_token_set: 'Git token',
  vault_set: 'Vault password',
  oauth_set: 'AAP OAuth token',
  ocp_token_set: 'OpenShift token',
  aap_hostname: 'AAP hostname',
  aap_enabled: 'Use AAP',
  aap_organization: 'AAP organization',
  aap_project: 'AAP project',
  aap_execution_environment: 'Execution Environment',
  aap_hub_push_ee: 'Hub EE publication',
  aap_hub_ee_name: 'Hub image name',
  aap_hub_ee_execution_environment_name: 'Hub Controller EE name',
  standalone_run: 'AAP standalone run',
  git_auto_push: 'Git auto-push',
  git_vars_only: 'Git vars only',
  git_refresh_controller_dependencies: 'Refresh Controller project dependencies',
  ocp_api_host: 'OpenShift API host',
  ocp_apps_domain: 'OpenShift apps domain',
  storage_class_nfs: 'NFS storage class',
  storage_class_iscsi: 'iSCSI storage class',
  nfs_include_in_workflow: 'NFS in workflow',
  iscsi_include_in_workflow: 'iSCSI in workflow',
  install_nfs_during_bootstrap: 'Install NFS',
  install_iscsi_during_bootstrap: 'Install iSCSI',
  install_htpasswd_during_bootstrap: 'Install HTPasswd',
  nfs_server: 'NFS server',
  nfs_share: 'NFS share',
  nfs_storage_class: 'NFS storage class name',
  ansible_state: 'Ansible state'
});

function describeFingerprintValue(key, value) {
  if (key.endsWith('_set')) return value ? 'set' : 'not set';
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (value === '' || value === null || value === undefined) return '(empty)';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/**
 * Which fingerprint fields differ between a run and the current form.
 * Non-secret values only (the fingerprint holds presence flags for secrets).
 *
 * @returns {Array<{ key: string, label: string, was: string, now: string }>}
 */
export function describeFingerprintChanges({ runFingerprint, formData } = {}) {
  if (!runFingerprint || typeof runFingerprint !== 'object') return [];
  const current = bootstrapExecutionFingerprint(formData || {});
  const keys = new Set([...Object.keys(runFingerprint), ...Object.keys(current)]);
  const changes = [];
  keys.forEach((key) => {
    const was = runFingerprint[key];
    const now = current[key];
    if (JSON.stringify(was) === JSON.stringify(now)) return;
    changes.push({
      key,
      label: FINGERPRINT_LABELS[key] || key,
      was: describeFingerprintValue(key, was),
      now: describeFingerprintValue(key, now),
      // Raw (non-secret) values for readable summaries. The strings above are for diagnostics.
      wasValue: was,
      nowValue: now
    });
  });
  return changes;
}

/**
 * True when a prior Bootstrap run's fingerprint does not match the current form.
 * Missing run fingerprint ⇒ not "stale results" (nothing to isolate); treat as no current run.
 */
export function isBootstrapRunStaleForForm({ formData, runFingerprintDigest } = {}) {
  const runDigest = String(runFingerprintDigest || '').trim();
  if (!runDigest) return false;
  const formDigest = bootstrapExecutionFingerprintDigest(formData || {});
  return formDigest !== runDigest;
}

export const BOOTSTRAP_CONFIG_CHANGED_TITLE = 'Configuration changed since this run started';

export const BOOTSTRAP_CONFIG_CHANGED_BODY = 'Viewing execution for the previously submitted configuration. '
  + 'Draft edits do not erase that run. Review the new draft separately when you are ready to start a new Bootstrap.';

/**
 * Console view for a submitted Bootstrap/Install run.
 * Draft fingerprint mismatch must never invent "Not started" over a real run.
 *
 * @returns {{
 *   draftDiverged: boolean,
 *   consoleBootstrapStatus: string,
 *   consoleComponentPlan: object|null,
 *   consoleWorkflowLog: string,
 *   consolePlaybookExecutionStatus: string,
 *   consolePlaybooksExecutedOnce: boolean,
 *   consoleWorkflowSnapshot: object|null,
 *   viewingSubmittedRun: boolean
 * }}
 */
export function resolveSubmittedExecutionConsoleView({
  bootstrapConfigStale = false,
  bootstrapStatus = 'idle',
  lastBootstrapResult = null,
  componentPlan = null,
  events = '',
  preview = '',
  playbookExecutionStatus = 'idle',
  playbooksExecutedOnce = false,
  workflowProgressSnapshot = null
} = {}) {
  const submittedStatus = String(lastBootstrapResult?.status || '').trim();
  const terminalOrActive = ['running', 'complete', 'failed', 'interrupted'].includes(submittedStatus);
  let consoleBootstrapStatus = bootstrapStatus;
  // Never hide an in-flight submitted run behind idle (button would re-enable).
  if (bootstrapStatus === 'idle' && submittedStatus === 'running') {
    consoleBootstrapStatus = 'running';
  } else if (
    // Draft divergence used to force idle — recover display from the submitted result.
    bootstrapConfigStale
    && bootstrapStatus === 'idle'
    && terminalOrActive
  ) {
    consoleBootstrapStatus = submittedStatus;
  }
  return {
    draftDiverged: bootstrapConfigStale === true,
    consoleBootstrapStatus,
    consoleComponentPlan: componentPlan,
    consoleWorkflowLog: `${events || ''}\n${preview || ''}`,
    consolePlaybookExecutionStatus: playbookExecutionStatus,
    consolePlaybooksExecutedOnce: playbooksExecutedOnce === true,
    consoleWorkflowSnapshot: workflowProgressSnapshot,
    viewingSubmittedRun: (bootstrapConfigStale === true && terminalOrActive)
      || (bootstrapStatus === 'idle' && submittedStatus === 'running')
  };
}
/**
 * Authorize a generated-playbook preview/run against the last successful local Bootstrap.
 * Rejects stale plan IDs, fingerprint mismatches, and unknown playbook steps.
 *
 * @returns {{ ok: true } | { ok: false, status: number, error: string }}
 */
export function authorizeGeneratedPlaybookRequest({
  body = {},
  localContext = null,
  plan = null,
  formFingerprintDigest = ''
} = {}) {
  if (!localContext || !localContext.id) {
    return {
      ok: false,
      status: 404,
      error: 'No successful local Bootstrap is available for the current configuration. Run Bootstrap first.'
    };
  }

  const planId = body.planId != null ? String(body.planId) : '';
  if (planId && planId !== String(localContext.id)) {
    return {
      ok: false,
      status: 409,
      error: 'Playbook plan does not belong to the last successful Bootstrap run. '
        + 'Run Bootstrap for the current configuration before executing playbooks.'
    };
  }

  const contextFp = String(
    localContext.fingerprintDigest
    || body.expectedFingerprintDigest
    || ''
  ).trim();
  const formFp = String(
    formFingerprintDigest
    || body.formFingerprintDigest
    || body.expectedFingerprintDigest
    || ''
  ).trim();

  if (contextFp && !formFp) {
    return {
      ok: false,
      status: 409,
      error: 'Playbook request is missing the configuration fingerprint for this Bootstrap run. '
        + 'Run Bootstrap again before previewing or executing generated playbooks.'
    };
  }

  if (formFp && contextFp && formFp !== contextFp) {
    return {
      ok: false,
      status: 409,
      error: 'Configuration has changed since this Bootstrap run. '
        + 'Run Bootstrap again before previewing or executing generated playbooks.'
    };
  }

  const expectedRunId = String(body.expectedRunId || body.runId || '').trim();
  const contextRunId = String(localContext.runId || '').trim();
  if (expectedRunId && contextRunId && expectedRunId !== contextRunId) {
    return {
      ok: false,
      status: 409,
      error: 'Playbook run request does not match the last Bootstrap run ID. '
        + 'Run Bootstrap for the current configuration.'
    };
  }

  const steps = Array.isArray(body.steps) ? body.steps.map(String) : [];
  if (!steps.length) {
    return {
      ok: false,
      status: 400,
      error: 'Select at least one playbook step to preview or run.'
    };
  }

  const planSteps = Array.isArray(plan?.steps) ? plan.steps : [];
  if (planSteps.length) {
    const allowed = new Set(
      planSteps.flatMap((step) => [String(step.id || ''), String(step.playbook || '')].filter(Boolean))
    );
    const unknown = steps.filter((id) => !allowed.has(String(id)));
    if (unknown.length) {
      return {
        ok: false,
        status: 409,
        error: `Selected playbook(s) are not part of this Bootstrap run's plan: ${unknown.join(', ')}`
      };
    }
  }

  return { ok: true };
}
