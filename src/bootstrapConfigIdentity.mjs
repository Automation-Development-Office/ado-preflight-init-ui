/**
 * Bootstrap configuration identity — execution fingerprint of form state.
 *
 * Two views of the same configuration:
 * - bootstrapExecutionFingerprint: non-secret structure and secret *presence*
 *   flags, for human-readable "what changed" lists and browser stale detection.
 * - bootstrapExecutionFingerprintDigest: SHA-256 of that non-secret fingerprint.
 *   Safe to store, log, and return. It is not a secret-derived verifier.
 *
 * Secret values, CA material, and other execution payload fields are compared
 * by the server-held HMAC in executionIdentity.mjs. The browser may also compare
 * the in-memory submitted payload for the current session. A prior run's
 * artifacts may be reused only when the server HMAC still matches.
 */

import {
  configurationFingerprint,
  fingerprintComponentOptions
} from './wizardArchitecture.mjs';
import { isStandaloneRun } from './standaloneRun.mjs';
import { sha256Hex } from './runPlan.mjs';
import { grafanaOidcIdentityFields } from './grafanaOidc.mjs';

function list(value) {
  return Array.isArray(value) ? value.filter(Boolean) : [];
}

function bool(value) {
  return value === true || value === 'true';
}

/**
 * Keys that are not saved configuration. They must not make an otherwise
 * unchanged form look stale, and they must not be persisted with the payload.
 */
const EXECUTION_IDENTITY_OMIT_KEYS = new Set([
  'run_scope',
  'review_token',
  'selected_component_apps',
  'simulation',
  'generate_only',
  '_ui',
  '_scrubbed',
  '_scrubbed_note'
]);

function canonicalExecutionValue(value) {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalExecutionValue).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).filter((key) => !EXECUTION_IDENTITY_OMIT_KEYS.has(key)).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalExecutionValue(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

/**
 * Canonical text of the execution-relevant payload. Includes secret values so a
 * replaced token is a different identity. The server HMACs this text. Callers
 * must never log it or send it back to the browser.
 */
export function canonicalExecutionPayload(data = {}) {
  const source = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  return canonicalExecutionValue(source);
}

/**
 * Expand the shared domain fingerprint with Bootstrap execution-relevant fields.
 * Secrets stay out of this object; changing HTPasswd ↔ Storage Class, Git branch,
 * cluster API, or AAP mode must change the structural view.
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
      : (bool(aap.force_controller_collection_refresh)
        || bool(git.refresh_controller_dependencies)),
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
    ansible_state: String(data?.ansible?.state || 'present').trim() || 'present',
    oauth_realm: String(
      ocp.oauth_rhbk?.realm
      || data?.component_config?.rhbk?.realm
      || ''
    ).trim(),
    oauth_verify_ssl: ocp.oauth_rhbk?.verify_ssl !== false,
    oauth_ca_set: Boolean(String(
      ocp.oauth_rhbk?.ca_pem
      || ocp.oauth_rhbk?.ca_cert
      || data?.aap?.auth?.keycloak_oidc?.ca_pem
      || ''
    ).trim()),
    oauth_client_secret_set: Boolean(String(ocp.oauth_rhbk?.client_secret || '').trim()
      && ocp.oauth_rhbk?.client_secret !== '[redacted]'),
    configure_openshift_selected: data?.execution_selection?.configure_openshift !== false,
    configure_aap_selected: data?.execution_selection?.configure_aap !== false,
    ...grafanaOidcIdentityFields(data)
  };
}

/**
 * Browser- and API-visible configuration identity. SHA-256 of the non-secret
 * structural fingerprint. Credentials are presence flags only.
 */
export function bootstrapExecutionFingerprintDigest(data = {}) {
  return sha256Hex(canonicalExecutionValue(bootstrapExecutionFingerprint(data || {})));
}

/**
 * Digest of an already-built structural fingerprint object.
 */
export function structuralDigestFromFingerprintObject(fingerprint) {
  if (!fingerprint || typeof fingerprint !== 'object' || Array.isArray(fingerprint)) return '';
  return sha256Hex(canonicalExecutionValue(fingerprint));
}

/**
 * Public fingerprint for API and history. A 64-hex stored digest that is not
 * backed by a structural fingerprint is omitted so a legacy secret-derived
 * SHA-256 is not echoed as an offline verifier.
 */
export function publicFingerprintDigestFromRecord(record = {}) {
  if (record?.fingerprint && typeof record.fingerprint === 'object' && !Array.isArray(record.fingerprint)) {
    return structuralDigestFromFingerprintObject(record.fingerprint) || null;
  }
  const stored = String(record?.fingerprintDigest || '').trim();
  if (record?.fingerprintKind === 'structural-v1' && stored) return stored;
  if (/^[a-f0-9]{64}$/.test(stored)) return null;
  return stored || null;
}

/**
 * Structural digest of the current configuration on a playbook preview/run
 * request. Authorization uses the server HMAC, not this digest.
 */
export function formFingerprintFromPlaybookBody(body = {}) {
  if (body?.preflight && typeof body.preflight === 'object' && !Array.isArray(body.preflight)) {
    return bootstrapExecutionFingerprintDigest(body.preflight);
  }
  return String(body?.formFingerprintDigest || '').trim();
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
  ansible_state: 'Ansible state',
  oauth_realm: 'OAuth realm',
  oauth_verify_ssl: 'OAuth TLS verification',
  oauth_ca_set: 'OAuth CA certificate',
  configure_openshift_selected: 'Configure OpenShift selected for execution',
  configure_aap_selected: 'Configure AAP selected for execution',
  oauth_client_secret_set: 'OAuth client secret',
  grafana_oidc_enabled: 'Grafana OIDC',
  grafana_oidc_mode: 'Grafana OIDC Keycloak mode',
  grafana_oidc_hostname: 'Grafana OIDC Keycloak hostname',
  grafana_oidc_realm: 'Grafana OIDC realm',
  grafana_oidc_client_id: 'Grafana OIDC client ID',
  grafana_oidc_issuer: 'Grafana OIDC issuer',
  grafana_oidc_skip_tls: 'Grafana OIDC Skip TLS',
  grafana_oidc_ca_set: 'Grafana OIDC CA certificate',
  grafana_oidc_client_secret_set: 'Grafana OIDC client secret',
  grafana_oidc_admin_password_set: 'Grafana OIDC Keycloak admin password',
  grafana_oidc_retrieve_secret: 'Grafana OIDC secret retrieval',
  grafana_oidc_attach_groups_scope: 'Grafana OIDC attach Keycloak groups scope',
  execution_identity: 'Credentials or other execution settings'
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
 * When only a secret or another hashed field changed, reports that execution
 * settings changed without printing the secret.
 *
 * @returns {Array<{ key: string, label: string, was: string, now: string }>}
 */
export function describeFingerprintChanges({
  runFingerprint,
  formData,
  runFingerprintDigest,
  sessionPayload = null
} = {}) {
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
  if (
    isBootstrapRunStaleForForm({
      formData,
      runFingerprintDigest,
      runFingerprint,
      sessionPayload
    })
    && changes.length === 0
  ) {
    changes.push({
      key: 'execution_identity',
      label: FINGERPRINT_LABELS.execution_identity,
      was: 'previous run',
      now: 'changed',
      wasValue: null,
      nowValue: null
    });
  }
  return changes;
}

/**
 * True when a prior Bootstrap run's fingerprint does not match the current form.
 * Missing run fingerprint ⇒ not "stale results" (nothing to isolate); treat as no current run.
 *
 * Browser comparison uses the non-secret structural identity. When the current
 * session still holds the submitted payload, secret and CA changes are detected
 * locally. The server HMAC remains authoritative for execution.
 */
export function isBootstrapRunStaleForForm({
  formData,
  runFingerprintDigest,
  runFingerprint = null,
  sessionPayload = null
} = {}) {
  if (runFingerprint && typeof runFingerprint === 'object' && !Array.isArray(runFingerprint)) {
    if (JSON.stringify(bootstrapExecutionFingerprint(formData || {}))
      !== JSON.stringify(runFingerprint)) {
      return true;
    }
  } else {
    const runDigest = String(runFingerprintDigest || '').trim();
    if (runDigest) {
      const formDigest = bootstrapExecutionFingerprintDigest(formData || {});
      if (formDigest !== runDigest) return true;
    }
  }
  if (sessionPayload && typeof sessionPayload === 'object' && !Array.isArray(sessionPayload)) {
    return canonicalExecutionPayload(formData || {}) !== canonicalExecutionPayload(sessionPayload);
  }
  return false;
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

const GENERATION_IDENTITY_MISSING_ERROR = 'Generated artifacts cannot be authorized because this run has no valid generation identity. '
  + 'Run Bootstrap again before previewing or executing generated playbooks.';

function isHexGenerationIdentity(value) {
  return /^[a-f0-9]{64}$/.test(String(value || '').trim());
}

/**
 * Authorize a generated-playbook preview/run against the last successful local Bootstrap.
 * Rejects stale plan IDs, missing or legacy generation identity, HMAC mismatches,
 * and unknown playbook steps.
 *
 * Execution requires a server-held generation identity associated with this
 * operation. Historical fingerprintDigest values, client-supplied digests, and
 * expectedFingerprintDigest never authorize execution.
 *
 * @returns {{ ok: true } | { ok: false, status: number, error: string }}
 */
export function authorizeGeneratedPlaybookRequest({
  body = {},
  localContext = null,
  plan = null,
  identityFor = null,
  identitiesMatch = null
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

  const storedIdentity = String(localContext.generationIdentity || '').trim();
  if (!isHexGenerationIdentity(storedIdentity) || typeof identityFor !== 'function') {
    return {
      ok: false,
      status: 409,
      error: GENERATION_IDENTITY_MISSING_ERROR
    };
  }

  const hasPreflight = Boolean(
    body?.preflight && typeof body.preflight === 'object' && !Array.isArray(body.preflight)
  );
  if (!hasPreflight) {
    return {
      ok: false,
      status: 409,
      error: 'Playbook request is missing the current configuration. '
        + 'Run Bootstrap again before previewing or executing generated playbooks.'
    };
  }

  const currentIdentity = String(identityFor(body.preflight) || '').trim();
  const matched = typeof identitiesMatch === 'function'
    ? identitiesMatch(storedIdentity, currentIdentity)
    : (isHexGenerationIdentity(currentIdentity) && storedIdentity === currentIdentity);
  if (!matched) {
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
