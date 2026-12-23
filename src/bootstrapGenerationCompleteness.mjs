/**
 * Compare requested Bootstrap intent with playbooks actually present after Bootstrap.
 * Ansible exit 0 is not the same as "every requested option generated its playbook."
 * A failed Bootstrap must never report Generation completeness: ok.
 */

import { buildPlannedAutomationSummary } from './plannedAutomation.mjs';
import {
  expectedPlaybookForPlannedId,
  expectedPlaybooksForGrafanaSelection,
  expectedPlaybooksForRhbkAndOauthSelection
} from './plannedAutomationPreview.mjs';
import { playbookAllowedForSelection } from './playbookRunnerMapping.mjs';

export const CERT_MANAGER_DEPLOY_PLAYBOOK =
  'playbooks/cert-manager/ado-deploy-and-configure-bootstrap.yml';

export const DEFAULT_INGRESS_PLAYBOOK =
  'playbooks/cert-manager/ado-update-default-ingress-cert-bootstrap.yml';

function normPath(playbook) {
  return String(playbook || '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function listPlaybookPaths(planOrPaths) {
  if (Array.isArray(planOrPaths)) {
    return planOrPaths.map(normPath).filter(Boolean);
  }
  const steps = Array.isArray(planOrPaths?.steps) ? planOrPaths.steps : [];
  return steps
    .filter((step) => step && step.available !== false)
    .map((step) => normPath(step.playbook || step.id))
    .filter(Boolean);
}

export function resolveIngressGenerationIntent(data = {}) {
  const opts = Array.isArray(data.component_options?.openshift)
    ? data.component_options.openshift.map(String)
    : [];
  const cfg = data.component_config?.cert_manager || {};
  const apps = Array.isArray(data.component_apps?.openshift)
    ? data.component_apps.openshift.map(String)
    : [];
  const selected = Array.isArray(data.selected_component_apps)
    ? data.selected_component_apps.map(String)
    : [];
  const wantIngress = opts.includes('update_default_ingress')
    || cfg.update_default_ingress === true;
  const wantDeploy = apps.includes('cert_manager')
    || selected.includes('cert_manager')
    || (Array.isArray(data.components) && data.components.includes('cert_manager'));
  return { wantIngress, wantDeploy };
}

/**
 * Playbooks expected for the current selection (OpenShift configure + cert-manager).
 */
export function expectedPlaybooksForSelection(data = {}) {
  const expected = [];
  const seen = new Set();
  const push = (path) => {
    const n = normPath(path);
    if (!n || seen.has(n)) return;
    seen.add(n);
    expected.push(n);
  };

  const intent = resolveIngressGenerationIntent(data);
  if (intent.wantDeploy) push(CERT_MANAGER_DEPLOY_PLAYBOOK);
  if (intent.wantIngress) push(DEFAULT_INGRESS_PLAYBOOK);

  try {
    const summary = buildPlannedAutomationSummary({ data });
    (summary?.items || []).forEach((item) => {
      const path = expectedPlaybookForPlannedId(item.id);
      if (path) push(path);
    });
  } catch (_err) {
    // planned summary is best-effort; cert-manager intent above still applies
  }

  expectedPlaybooksForRhbkAndOauthSelection(data).forEach(push);
  expectedPlaybooksForGrafanaSelection(data).forEach(push);

  return expected;
}

/**
 * @returns {{
 *   ok: boolean,
 *   errors: string[],
 *   warnings: string[],
 *   expected: string[],
 *   found: string[],
 *   matched: string[],
 *   missing: string[],
 *   unexpected: string[],
 *   ansibleExitCode: number|null,
 *   intent: object
 * }}
 */
export function assessBootstrapGenerationCompleteness({
  data = {},
  plan = null,
  playbookPaths = null,
  ansibleExitCode = null
} = {}) {
  const intent = resolveIngressGenerationIntent(data);
  const found = listPlaybookPaths(playbookPaths ?? plan);
  const foundSet = new Set(found);
  const matched = found.filter((path) => {
    try {
      return playbookAllowedForSelection(path, data);
    } catch (_err) {
      return true;
    }
  });
  const matchedSet = new Set(matched);

  const expected = expectedPlaybooksForSelection(data);
  const missing = expected.filter((path) => !matchedSet.has(path) && !foundSet.has(path));
  // Prefer selection-filtered match; if plan has the path but filter rejects it,
  // treat as missing (stale prior-run plan).
  const missingOrStale = expected.filter((path) => !matchedSet.has(path));

  const unexpected = [];
  if (!intent.wantDeploy && foundSet.has(CERT_MANAGER_DEPLOY_PLAYBOOK)) {
    unexpected.push(CERT_MANAGER_DEPLOY_PLAYBOOK);
  }

  const errors = [];
  const warnings = [];
  const exitFailed = ansibleExitCode !== null
    && ansibleExitCode !== undefined
    && Number(ansibleExitCode) !== 0;

  if (exitFailed) {
    errors.push(
      `Bootstrap Ansible exited with code ${ansibleExitCode}. `
      + 'Playbook generation and/or cluster prep did not finish successfully — '
      + 'do not treat Generation completeness as ok.'
    );
    if (found.length && matched.length === 0 && expected.length) {
      errors.push(
        'component-run-plan.json does not match the current selection '
        + '(likely a prior-run leftover after a failure before generate).'
      );
    }
  }

  if (intent.wantIngress && missingOrStale.includes(DEFAULT_INGRESS_PLAYBOOK)) {
    errors.push(
      'Default Ingress Certificate was selected, but '
      + `${DEFAULT_INGRESS_PLAYBOOK} was not generated. `
      + 'Do not run Certificate Manager deploy as a substitute. '
      + 'Rebuild/reinstall the infra.ado collection with the No-AAP ingress '
      + 'playbook gate fix, then re-run Bootstrap.'
    );
  }
  if (intent.wantDeploy && missingOrStale.includes(CERT_MANAGER_DEPLOY_PLAYBOOK)) {
    errors.push(
      'Certificate Manager was selected, but '
      + `${CERT_MANAGER_DEPLOY_PLAYBOOK} was not generated.`
    );
  }

  missingOrStale.forEach((path) => {
    if (
      path === DEFAULT_INGRESS_PLAYBOOK
      || path === CERT_MANAGER_DEPLOY_PLAYBOOK
    ) {
      return;
    }
    if (!exitFailed) {
      errors.push(
        `Selected automation expected ${path}, but it was not present `
        + 'in the generated playbook plan for this selection.'
      );
    }
  });

  if (!exitFailed && expected.length && matched.length === 0 && found.length > 0) {
    errors.push(
      'Generated playbook plan does not match the current selection '
      + '(stale prior-run plan). Re-run Bootstrap to regenerate.'
    );
  }

  if (unexpected.length) {
    warnings.push(
      'Certificate Manager deploy playbook is present, but Certificate Manager '
      + 'was not selected. It is not a substitute for Default Ingress Certificate.'
    );
  }

  if (exitFailed && expected.length === 0 && matched.length === 0) {
    warnings.push(
      'No generated playbooks matched this selection. Cluster prep may have run '
      + '(for example NFS CSI during Bootstrap) even though scaffolding failed.'
    );
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    expected,
    found,
    matched,
    missing: missingOrStale,
    unexpected,
    ansibleExitCode: ansibleExitCode === undefined ? null : ansibleExitCode,
    intent
  };
}
