/**
 * Step 6 Workflow Progress for a focused Quick Action.
 *
 * Generic Bootstrap stages (playbook scaffolding, job template generation, Git
 * push, project sync) describe a full wizard run. A focused run is authorized
 * by the reviewed plan, so progress is built from that plan and from log
 * evidence. Stages that were never in scope are omitted, never shown as
 * Complete or Pending.
 *
 * Readback of the Gateway authenticator and a Keycloak sign-in are never
 * claimed from Ansible success. Those stay Not verified until Check in AAP
 * (or an operator login) actually happens. This file does not change what
 * Bootstrap executes.
 */

import { ACTION_IDS } from './runPlan.mjs';
import { assessGatewayAuthOutcome } from './gatewayAuthRunOutcome.mjs';
import { keycloakTargetFromOidcUrl } from './keycloakShared.mjs';
import { operationLabel } from './quickOperationRecap.mjs';

const list = (value) => (Array.isArray(value) ? value : []);
const text = (value) => (value === undefined || value === null ? '' : String(value).trim());

export const FOCUSED_WORKFLOW_KIND = 'focused';

const INAPPLICABLE_BOOTSTRAP_IDS = new Set([
  'bs-scaffold',
  'bs-seeds',
  'bs-git',
  'bs-sync',
  'bs-launch',
  'bs-playbooks',
  'bs-cluster-prep'
]);

function includedIds(preview) {
  return list(preview?.included).map((op) => text(op?.id)).filter(Boolean);
}

export function shouldPresentFocusedWorkflow({ kind, preview } = {}) {
  if (kind === 'legacy' || !preview || typeof preview !== 'object') return false;
  return list(preview.included).length > 0;
}

function keycloakOidc(data) {
  return data?.aap?.auth?.keycloak_oidc && typeof data.aap.auth.keycloak_oidc === 'object'
    ? data.aap.auth.keycloak_oidc
    : {};
}

function mappingsSelected(oidc) {
  if (text(oidc.superuser_groups)) return true;
  return list(oidc.organization_maps).some((row) => text(row?.groups));
}

function tlsLabel(oidc) {
  return oidc.verify_ssl === true ? 'Verify Keycloak certificate' : 'Skip TLS verification (lab only)';
}

export function focusedAuthFacts({ data, preferredOperation } = {}) {
  const oidc = keycloakOidc(data);
  const fromUrl = keycloakTargetFromOidcUrl(oidc.authorization_url || oidc.access_token_url);
  const keycloakAuth = oidc.enabled === true;
  return {
    operation: keycloakAuth && preferredOperation === 'configure-aap'
      ? 'Configure AAP Authentication'
      : (operationLabel(preferredOperation) || 'Focused operation'),
    targetAap: text(data?.aap?.hostname) || '—',
    authenticator: text(oidc.name) || (keycloakAuth ? 'Keycloak OIDC' : '—'),
    realm: fromUrl.realm || '—',
    clientId: text(oidc.key) || '—',
    tls: keycloakAuth ? tlsLabel(oidc) : '—',
    mappings: mappingsSelected(oidc)
  };
}

function row(id, label, detail) {
  return { id, label, detail, kind: FOCUSED_WORKFLOW_KIND, expected: 1 };
}

function statusLabel(state) {
  if (state === 'done') return 'Complete';
  if (state === 'failed') return 'Failed';
  if (state === 'running') return 'Running';
  if (state === 'skipped') return 'Skipped';
  if (state === 'not-applicable') return 'Not applicable';
  if (state === 'not-verified') return 'Not verified';
  return 'Pending';
}

function percentFor(state) {
  if (state === 'done') return 100;
  if (state === 'running') return 50;
  if (state === 'failed') return 1;
  return 0;
}

function mark(rowDef, state, detail) {
  return {
    ...rowDef,
    state,
    percent: percentFor(state),
    statusLabel: statusLabel(state),
    detail: detail || rowDef.detail
  };
}

function taskSeen(log, pattern) {
  const lines = String(log || '').split(/\r?\n/);
  return lines.some((line) => {
    const task = /^TASK \[(.+?)\]/.exec(line);
    return task ? pattern.test(task[1]) : pattern.test(line);
  });
}

function failedTask(log) {
  const lines = String(log || '').split(/\r?\n/);
  let current = '';
  for (const line of lines) {
    const task = /^TASK \[(.+?)\]/.exec(line);
    if (task) {
      current = task[1];
      continue;
    }
    if (/^(?:fatal|failed): \[/.test(line)) return current;
  }
  return '';
}

function stageState({ seen, failedHere, status, completeWithoutEvidence }) {
  const running = status === 'running';
  const failed = status === 'failed' || status === 'interrupted';
  const complete = status === 'complete';
  if (failedHere) return 'failed';
  if (running && seen) return 'running';
  if (seen && (complete || failed || running)) return failed && !complete ? (failedHere ? 'failed' : 'done') : 'done';
  if (seen) return 'done';
  if (failed) return 'pending';
  if (complete) return completeWithoutEvidence || 'not-verified';
  if (running) return 'pending';
  return 'pending';
}

function markAuthRows({ data, logText, status, exitCode }) {
  const oidc = keycloakOidc(data);
  const maps = mappingsSelected(oidc);
  const log = String(logText || '');
  const failName = failedTask(log);
  const generateSeen = taskSeen(log, /Build AAP gateway authenticators|bootstrap_generate_env_vars|Generating environment/i);
  const encryptSeen = taskSeen(log, /Encrypt generated vault|ansible-vault encrypt/i);
  const applySeen = taskSeen(log, /Gateway auth \|/);
  const mapsSeen = taskSeen(log, /authenticator map|Authenticator Map/i);
  const generateFailed = /Build AAP gateway authenticators|bootstrap_generate_env_vars/i.test(failName);
  const encryptFailed = /Encrypt generated vault|ansible-vault/i.test(failName);
  const applyFailed = /Gateway auth \|/i.test(failName);
  const mapsFailed = /authenticator map|Authenticator Map/i.test(failName);

  const outcome = assessGatewayAuthOutcome({
    requested: oidc.enabled === true,
    exitCode: exitCode == null ? (status === 'complete' ? 0 : status === 'failed' ? 1 : null) : Number(exitCode),
    log
  });

  const generate = mark(
    row('fa-generate', 'Authentication configuration generation', 'Write Gateway authenticator settings from the reviewed Keycloak configuration'),
    stageState({
      seen: generateSeen,
      failedHere: generateFailed && (status === 'failed' || status === 'interrupted'),
      status,
      completeWithoutEvidence: generateSeen || applySeen || outcome.outcome === 'ran' ? 'done' : 'not-verified'
    })
  );

  let encryptState = stageState({
    seen: encryptSeen,
    failedHere: encryptFailed && (status === 'failed' || status === 'interrupted'),
    status,
    completeWithoutEvidence: encryptSeen ? 'done' : (generate.state === 'done' && status === 'complete' ? 'not-verified' : 'pending')
  });
  if (status === 'complete' && !encryptSeen) encryptState = 'not-verified';
  const encrypt = mark(
    row('fa-encrypt', 'Credential encryption', 'Encrypt generated vault files that hold the client secret'),
    encryptState
  );

  let applyState = 'pending';
  let applyDetail = 'Apply the Gateway authenticator on the target AAP';
  if (outcome.outcome === 'failed' || applyFailed) {
    applyState = 'failed';
    applyDetail = outcome.message || applyDetail;
  } else if (outcome.outcome === 'skipped') {
    applyState = 'skipped';
    applyDetail = outcome.message;
  } else if (outcome.outcome === 'ran') {
    applyState = 'done';
    applyDetail = 'Gateway authentication tasks ran. This is not proof the authenticator is correct.';
  } else if (status === 'running' && applySeen) {
    applyState = 'running';
  } else if (status === 'complete' && outcome.outcome === 'unconfirmed') {
    applyState = 'not-verified';
    applyDetail = outcome.message;
  } else if (status === 'failed' && outcome.outcome === 'not-reached') {
    applyState = generate.state === 'failed' || encrypt.state === 'failed' ? 'pending' : 'failed';
    applyDetail = outcome.message;
  } else if (applySeen) {
    applyState = status === 'running' ? 'running' : 'done';
  }
  const apply = mark(
    row('fa-apply', 'Gateway authenticator application', applyDetail),
    applyState,
    applyDetail
  );

  const mapRows = [];
  if (maps) {
    let mapState = 'pending';
    if (mapsFailed) mapState = 'failed';
    else if (mapsSeen && status === 'running') mapState = 'running';
    else if (mapsSeen) mapState = 'done';
    else if (status === 'complete' && applyState === 'done') mapState = 'not-verified';
    else if (status === 'complete' && applyState === 'skipped') mapState = 'skipped';
    mapRows.push(mark(
      row('fa-maps', 'Authenticator mappings', 'Apply superuser and organization group maps when they are configured'),
      mapState
    ));
  }

  let readbackState = 'pending';
  if (status === 'complete' || status === 'failed' || status === 'interrupted') {
    readbackState = 'not-verified';
  } else if (status === 'running') {
    readbackState = 'pending';
  }
  const readback = mark(
    row(
      'fa-readback',
      'Authenticator readback verification',
      'Use Check in AAP after the run. Bootstrap success is not authenticator readback, and Preflight does not test a Keycloak sign-in.'
    ),
    readbackState
  );

  let finishState = 'pending';
  if (status === 'running') finishState = 'running';
  else if (status === 'failed' || status === 'interrupted') finishState = 'failed';
  else if (status === 'complete') finishState = applyState === 'failed' ? 'failed' : 'done';
  const finish = mark(
    row('fa-complete', 'Completion', 'Actual run result from the Bootstrap exit status'),
    finishState
  );

  return [generate, encrypt, apply, ...mapRows, readback, finish];
}

function actionRowLabel(op) {
  const id = text(op?.id);
  if (id === ACTION_IDS.gatewayAuth) return 'Gateway authentication';
  if (id === ACTION_IDS.galaxySetup) return 'Galaxy setup';
  if (id === ACTION_IDS.hubPublishAdo) return 'Publish ADO collection to Hub';
  if (id === ACTION_IDS.hubPublishPreflight) return 'Publish Preflight collections to Hub';
  if (id === ACTION_IDS.hubPushEe) return 'Push execution environment';
  if (id === ACTION_IDS.onboard) return 'Onboard AAP organization';
  if (id === ACTION_IDS.licenseAttach) return 'Attach AAP license';
  if (id === ACTION_IDS.controllerApply) return 'Apply Controller objects';
  if (id === ACTION_IDS.dedicatedHubPostgres) return 'Dedicated Hub Postgres';
  if (id === ACTION_IDS.install) return 'Install AAP';
  return text(op?.label) || id || 'Focused operation';
}

function actionEvidence(id, log) {
  if (id === ACTION_IDS.gatewayAuth) return /Gateway auth \|/;
  if (id === ACTION_IDS.galaxySetup) return /galaxy|Galaxy/i;
  if (id === ACTION_IDS.hubPublishAdo || id === ACTION_IDS.hubPublishPreflight || id === ACTION_IDS.hubPushEe) {
    return /automation hub|galaxy\.collection|execution environment|Hub/i;
  }
  if (id === ACTION_IDS.controllerApply) return /bootstrap_controller|infra\.aap_configuration|ansible\.controller/i;
  if (id === ACTION_IDS.licenseAttach) return /license/i;
  if (id === ACTION_IDS.onboard) return /onboard/i;
  if (id === ACTION_IDS.install) return /aap_ocp_install|Install AAP/i;
  return new RegExp(id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
}

function markGenericFocusedRows({ preview, data, logText, status, exitCode }) {
  const included = list(preview?.included);
  const ids = includedIds(preview);
  const authOnly = ids.length === 1 && ids[0] === ACTION_IDS.gatewayAuth;
  if (authOnly || (ids.includes(ACTION_IDS.gatewayAuth) && ids.every((id) => id === ACTION_IDS.gatewayAuth))) {
    return markAuthRows({ data, logText, status, exitCode });
  }

  const rows = [];
  const generateSeen = taskSeen(logText, /bootstrap_generate_env_vars|Writing Preflight JSON|Build AAP gateway authenticators/i);
  rows.push(mark(
    row('fa-generate', 'Configuration generation', 'Generate the settings this focused run needs'),
    stageState({
      seen: generateSeen,
      failedHere: /bootstrap_generate_env_vars/i.test(failedTask(logText)) && (status === 'failed' || status === 'interrupted'),
      status,
      completeWithoutEvidence: generateSeen ? 'done' : 'not-verified'
    })
  ));

  included.forEach((op) => {
    const id = text(op.id);
    if (!id || id === 'aap.install') return;
    if (id === ACTION_IDS.gatewayAuth) {
      rows.push(...markAuthRows({ data, logText, status, exitCode }).filter((entry) => (
        entry.id === 'fa-apply' || entry.id === 'fa-maps' || entry.id === 'fa-readback'
      )));
      return;
    }
    const pattern = actionEvidence(id, logText);
    const seen = taskSeen(logText, pattern);
    const failedHere = pattern.test(failedTask(logText)) && (status === 'failed' || status === 'interrupted');
    rows.push(mark(
      row(`fa-op-${id}`, actionRowLabel(op), `Authorized focused operation ${id}`),
      stageState({
        seen,
        failedHere,
        status,
        completeWithoutEvidence: seen ? 'done' : 'not-verified'
      })
    ));
  });

  let finishState = 'pending';
  if (status === 'running') finishState = 'running';
  else if (status === 'failed' || status === 'interrupted') finishState = 'failed';
  else if (status === 'complete') finishState = 'done';
  rows.push(mark(row('fa-complete', 'Completion', 'Actual run result from the Bootstrap exit status'), finishState));
  return rows;
}

/**
 * Marked Workflow Progress rows for a focused run, or null to keep the generic
 * Bootstrap stages (legacy wizard, or a focused review that is not ready).
 */
export function buildFocusedWorkflowRows({
  kind,
  preview,
  preferredOperation,
  data,
  logText,
  status,
  exitCode
} = {}) {
  if (!shouldPresentFocusedWorkflow({ kind, preview })) return null;
  // Install AAP already has its own install stages in the generic catalog.
  if (preferredOperation === 'install-aap' || includedIds(preview).includes(ACTION_IDS.install)) {
    return null;
  }
  // Full-engine focused runs still generate files, may push Git, and Without AAP
  // execute playbooks. Those stages belong in Workflow Progress. Standalone
  // AAP-tab runs do not, so they use the operation-specific rows below.
  const engine = text(preview?.engine);
  if (engine && engine !== 'standalone') return null;
  const ids = includedIds(preview);
  const authOnly = ids.length > 0 && ids.every((id) => id === ACTION_IDS.gatewayAuth);
  if (authOnly && preferredOperation === 'configure-aap') {
    return markAuthRows({ data, logText, status, exitCode });
  }
  if (ids.includes(ACTION_IDS.gatewayAuth) && keycloakOidc(data).enabled === true && ids.length === 1) {
    return markAuthRows({ data, logText, status, exitCode });
  }
  return markGenericFocusedRows({ preview, data, logText, status, exitCode });
}

export function focusedWorkflowOmitsInapplicableBootstrap(rows = []) {
  return !list(rows).some((row) => INAPPLICABLE_BOOTSTRAP_IDS.has(row?.id));
}

export { INAPPLICABLE_BOOTSTRAP_IDS };
