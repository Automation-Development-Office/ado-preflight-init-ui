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
    standalone_run: bool(aap.standalone_run) || bool(aap.hub_update_collection_only) || bool(data?.hub?.update_only),
    git_branch: String(aap.git_branch || git.branch || 'main').trim() || 'main',
    git_auto_push: bool(git.auto_push),
    git_vars_only: bool(git.vars_only),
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

export const BOOTSTRAP_CONFIG_CHANGED_TITLE = 'Bootstrap not started for current configuration';

export const BOOTSTRAP_CONFIG_CHANGED_BODY = 'Your configuration has changed since the last Bootstrap. '
  + 'Run Bootstrap to generate playbooks for the current selection.';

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
