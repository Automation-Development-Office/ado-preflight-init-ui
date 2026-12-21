/**
 * RHBK Step 4 → Step 5 / runner execution-scope plan.
 *
 * Explicit component_options.rhbk selections authorize operations.
 * Populated config fields, vault LDAP seeds, and Install never imply Day 2.
 */

import { componentOptionLabels } from './catalogDefinitions.mjs';
import { rhbkOptionDisplayLabel } from './rhbkConfigHierarchy.mjs';
import {
  RHBK_ORCHESTRATE_PLAYBOOK,
  rhbkInstallSelected,
  rhbkSelectedOptionsList,
  rhbkUsesStandaloneOrchestrator
} from './playbookRunnerMapping.mjs';

/** Ordered Day-2 / install options shown in Review (standalone omitted here). */
export const RHBK_EXECUTION_OPTIONS = Object.freeze([
  'install',
  'realm',
  'client',
  'idp',
  'federation',
  'group_mapper',
  'client_scopes',
  'client_mappers'
]);

export const RHBK_OPTION_PLAYBOOK = Object.freeze({
  install: 'playbooks/rhbk/ado-deploy-and-configure-bootstrap.yml',
  realm: 'playbooks/rhbk/ado-manage-realm-bootstrap.yml',
  federation: 'playbooks/rhbk/ado-realm-bootstrap.yml',
  group_mapper: 'playbooks/rhbk/ado-setup-mapper-bootstrap.yml',
  client_mappers: 'playbooks/rhbk/ado-manage-application-token-mappers-bootstrap.yml',
  client: 'playbooks/rhbk/ado-manage-client-bootstrap.yml',
  idp: 'playbooks/rhbk/ado-manage-entraid-idp.yml',
  client_scopes: 'playbooks/rhbk/ado-manage-client-scope-bootstrap.yml'
});

export const RHBK_OPTION_TITLE = Object.freeze({
  install: 'Deploy RHBK',
  realm: 'Configure realm',
  client: 'Configure application clients',
  idp: 'Configure OpenID Connect identity provider',
  federation: 'Configure LDAP user federation',
  group_mapper: 'Configure LDAP group mapping',
  client_scopes: 'Configure shared client scopes',
  client_mappers: 'Configure application token mappers'
});

export const RHBK_OPTION_SUMMARY = Object.freeze({
  install: 'Operator, managed database credentials, PostgreSQL, TLS and Keycloak',
  realm: 'Create or update the selected Keycloak realm',
  client: 'Create or update OIDC clients and attach existing default scopes',
  idp: 'Configure an OIDC identity provider on the target realm',
  federation: 'Create or update the LDAP user federation provider',
  group_mapper: 'Map LDAP groups into Keycloak from the named federation provider',
  client_scopes: 'Create the shared scope and its group-membership protocol mapper',
  client_mappers: 'Add OIDC protocol mappers to the selected application client'
});

/** Prerequisites that are not auto-executed when missing from selection. */
export const RHBK_OPTION_DEPENDENCIES = Object.freeze({
  realm: ['install'],
  federation: ['realm'],
  group_mapper: ['federation'],
  client_mappers: ['client'],
  client: ['realm'],
  idp: ['realm'],
  client_scopes: ['realm']
});

function rhbkAppSelected(data = {}) {
  const apps = Array.isArray(data.component_apps?.openshift)
    ? data.component_apps.openshift.map(String)
    : [];
  const components = Array.isArray(data.components) ? data.components.map(String) : [];
  return apps.includes('rhbk') || components.includes('rhbk');
}

/**
 * Normalize Step 4 RHBK option list.
 * - Explicit array (including []) is authoritative.
 * - Missing options with rhbk app selected → legacy install-only (not Select All).
 * - Missing rhbk app → no operations.
 */
export function resolveRhbkSelectedOptions(data = {}) {
  return rhbkSelectedOptionsList(data);
}

export function rhbkOptionLabel(option) {
  return rhbkOptionDisplayLabel(option)
    || componentOptionLabels[option]
    || RHBK_OPTION_TITLE[option]
    || String(option || '');
}

/**
 * Structured execution plan for Review / Playwright assertions.
 */
export function buildRhbkExecutionPlan(data = {}) {
  if (!rhbkAppSelected(data)) {
    return {
      applicable: false,
      selected: [],
      unselected: [],
      steps: [],
      unselectedLabels: [],
      dependencyNotes: [],
      modeLabel: data?.aap?.enabled === false ? 'Without AAP' : 'Using AAP'
    };
  }

  const selected = resolveRhbkSelectedOptions(data);
  const selectedSet = new Set(selected);
  const unselected = RHBK_EXECUTION_OPTIONS.filter((o) => !selectedSet.has(o));
  const cfg = data.component_config?.rhbk || {};
  const realmName = String(cfg.realm || cfg.rhbk_realm || '').trim();

  const steps = [];
  let index = 1;
  for (const option of RHBK_EXECUTION_OPTIONS) {
    if (!selectedSet.has(option)) continue;
    // OpenShift Deploy only when Install is authorized (not standalone-only).
    if (option === 'install' && !rhbkInstallSelected(data)) continue;
    const title = RHBK_OPTION_TITLE[option] || rhbkOptionLabel(option);
    let detail = RHBK_OPTION_SUMMARY[option] || '';
    if (option === 'realm' && realmName) {
      detail = `Realm: ${realmName}`;
    }
    const deps = RHBK_OPTION_DEPENDENCIES[option] || [];
    const missingDeps = deps.filter((d) => !selectedSet.has(d));
    steps.push({
      index: index++,
      option,
      title,
      detail,
      playbook: RHBK_OPTION_PLAYBOOK[option] || null,
      missingDependencies: missingDeps,
      dependencyNote: missingDeps.length
        ? `${title} expects ${missingDeps.map(rhbkOptionLabel).join(', ')} to already exist; `
          + 'Preflight will not create them unless those options are selected.'
        : ''
    });
  }

  const dependencyNotes = steps
    .filter((s) => s.dependencyNote)
    .map((s) => s.dependencyNote);

  const env = String(data.environment || data.env || '').trim();
  const modeLabel = data?.aap?.enabled === false ? 'Without AAP' : 'Using AAP';

  const useOrchestrator = rhbkUsesStandaloneOrchestrator(data);
  const noAuthorizedOps = selected.length === 0;

  return {
    applicable: true,
    selected,
    unselected,
    unselectedLabels: unselected.map(rhbkOptionLabel),
    steps,
    dependencyNotes,
    modeLabel,
    environment: env,
    noAuthorizedOps,
    headline: env
      ? `RHBK execution plan · ${modeLabel} · ${env}`
      : `RHBK execution plan · ${modeLabel}`,
    emptySelectionLabel: noAuthorizedOps
      ? 'No authorized RHBK operations (explicit empty selection). Nothing will install or configure.'
      : '',
    willNotExecuteLabel: noAuthorizedOps
      ? 'No authorized RHBK operations. Nothing will execute.'
      : (unselected.length
        ? `${unselected.map(rhbkOptionLabel).join(', ')} will not execute.`
        : ''),
    /**
     * Without AAP: parent playbook when operations are selected.
     * Using AAP: Contoller RHBK Workflow when operations are selected.
     * Explicit []: no orchestrator (never invent Install).
     */
    orchestrator: noAuthorizedOps
      ? null
      : (useOrchestrator
        ? {
          kind: 'playbook',
          playbook: RHBK_ORCHESTRATE_PLAYBOOK,
          label: 'RHBK orchestration playbook (imports selected children)'
        }
        : {
          kind: 'controller_workflow',
          label: 'ADO | RHBK Workflow (job templates for selected operations)'
        })
  };
}

/**
 * Playbook paths that should be dispatched for the current selection
 * (Without AAP runner / plan recommendation input).
 * Without AAP → orchestration parent only (children imported inside it).
 * Using AAP / Day-2 override → individual authorized children.
 */
export function rhbkAuthorizedPlaybooks(data = {}) {
  if (rhbkUsesStandaloneOrchestrator(data)) {
    return [RHBK_ORCHESTRATE_PLAYBOOK];
  }
  const plan = buildRhbkExecutionPlan(data);
  const paths = [];
  const seen = new Set();
  for (const step of plan.steps || []) {
    if (!step.playbook || seen.has(step.playbook)) continue;
    seen.add(step.playbook);
    paths.push(step.playbook);
  }
  return paths;
}
