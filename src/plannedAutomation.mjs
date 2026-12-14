/**
 * Step 6 "Planned Automation" — what the current form intends to generate
 * before Bootstrap produces runnable playbooks.
 *
 * Reads live Step 4 / Configure OpenShift / Configure AAP selection only.
 * Does not invent a second selection list or pretend playbooks already exist.
 */

import { displayName, shortDisplayName } from './displayNames.mjs';
import {
  OCP_ACCESS_OPTIONS,
  OCP_ADO_OPERATOR_APPS,
  OCP_NETWORKING_OPTIONS,
  OCP_STORAGE_OPTIONS
} from './openshiftConfigureFlow.mjs';
import { operationLabel } from './quickOperationRecap.mjs';
import { applyStandaloneRun, isStandaloneRun } from './standaloneRun.mjs';
import {
  liveSelectedApps,
  liveSelectedOptions,
  reconcileLiveComponentSelection
} from './effectiveSelection.mjs';
import { plannedItemExecutionPhase } from './plannedAutomationPreview.mjs';
import {
  orderPlannedItemsForExecution,
  resolveBootstrapExecutionOwnership
} from './bootstrapExecutionOwnership.mjs';

function list(value) {
  return Array.isArray(value) ? value.filter(Boolean) : [];
}

function truthy(value) {
  return value === true || value === 'true';
}

const OCP_OPTION_META = new Map([
  ...OCP_ACCESS_OPTIONS.map((item) => [item.id, { label: item.label, group: 'Access & Security' }]),
  ...OCP_NETWORKING_OPTIONS.map((item) => [item.id, { label: item.label, group: 'Networking' }]),
  ...OCP_STORAGE_OPTIONS.map((item) => [item.id, { label: item.label, group: 'Storage & Registry' }]),
  ...OCP_ADO_OPERATOR_APPS.map((item) => [item.id, { label: item.label, group: 'Operators' }])
]);

/** Readable planned-item labels (prefer operator-facing wording over raw ids). */
const PLANNED_LABELS = {
  admin_htpasswd: 'Admin HTPasswd',
  console_banner: 'Console Banner',
  ldap_auth: 'LDAP authentication',
  oauth_rhbk: 'OAuth / RHBK (Keycloak)',
  update_pull_secret: 'Update pull secret',
  discover_routes_print: 'Discover OpenShift Routes',
  alternate_routes: 'Configure Additional Routes',
  update_default_ingress: 'Configure Default Ingress Certificate',
  integrated_image_registry: 'Configure OpenShift Image Registry',
  // Distinguish Storage Class parent vs NFS / iSCSI CSI drivers.
  storage_class: 'Storage class',
  nfs_csi: 'Configure NFS Storage',
  iscsi_csi: 'Configure Synology iSCSI Storage',
  controller_apply: 'Controller organization, inventory, project, and templates',
  hub_tabs_only: 'Hub / Galaxy / Auth (AAP tabs only)',
  hub_publish_ado: 'Publish infra.ado collection to Hub',
  hub_publish_preflight: 'Publish Preflight collections to Hub',
  hub_push_ee: 'Push execution environment to Hub',
  galaxy_setup: 'Galaxy credentials / setup',
  attach_aap_license: 'Attach AAP license',
  install_aap: 'Install Ansible Automation Platform'
};

function labelFor(id) {
  const key = String(id || '').trim();
  if (!key) return '';
  if (PLANNED_LABELS[key]) return PLANNED_LABELS[key];
  const meta = OCP_OPTION_META.get(key);
  if (meta?.label) return meta.label;
  return shortDisplayName(key) || displayName(key) || key;
}

function groupFor(id) {
  const meta = OCP_OPTION_META.get(id);
  if (meta?.group) return meta.group;
  if (id === 'nfs_csi' || id === 'iscsi_csi' || id === 'storage_class') return 'Storage';
  if (String(id).startsWith('hub_') || id === 'galaxy_setup' || id === 'controller_apply'
    || id === 'attach_aap_license' || id === 'install_aap' || id === 'hub_tabs_only') {
    return 'AAP';
  }
  return 'Components';
}

/**
 * Expand storage_class into concrete NFS / iSCSI planned items.
 * Never collapses both drivers into a single generic "Storage" row.
 */
export function expandStoragePlannedItems(data = {}) {
  const ocp = data.openshift || {};
  const opts = list(data.component_options?.openshift);
  if (!opts.includes('storage_class')) return [];

  const nfsOn = ocp.storage_class_nfs !== false;
  const iscsiOn = truthy(ocp.storage_class_iscsi);
  const items = [];

  if (nfsOn) {
    const phase = plannedItemExecutionPhase('nfs_csi', data);
    items.push({
      id: 'nfs_csi',
      label: labelFor('nfs_csi'),
      group: 'Storage',
      detail: [
        truthy(ocp.nfs_include_in_workflow) ? 'In OpenShift workflow' : null,
        ocp.install_nfs_during_bootstrap === false ? 'Playbook / JT only' : 'Install during Bootstrap'
      ].filter(Boolean).join(' · '),
      executionPhase: phase.phase,
      executionBadge: phase.badge,
      runsDuringBootstrap: phase.runsDuringBootstrap
    });
  }
  if (iscsiOn) {
    const phase = plannedItemExecutionPhase('iscsi_csi', data);
    items.push({
      id: 'iscsi_csi',
      label: labelFor('iscsi_csi'),
      group: 'Storage',
      detail: [
        truthy(ocp.iscsi_include_in_workflow) ? 'In OpenShift workflow' : null,
        truthy(ocp.install_iscsi_during_bootstrap) ? 'Install during Bootstrap' : 'Playbook / JT only'
      ].filter(Boolean).join(' · '),
      executionPhase: phase.phase,
      executionBadge: phase.badge,
      runsDuringBootstrap: phase.runsDuringBootstrap
    });
  }
  if (!nfsOn && !iscsiOn) {
    items.push({
      id: 'storage_class',
      label: labelFor('storage_class'),
      group: 'Storage',
      detail: 'No CSI driver enabled yet',
      executionPhase: 'generate',
      executionBadge: 'Generated during Bootstrap',
      runsDuringBootstrap: false
    });
  }
  return items;
}

function openshiftPlannedItems(data = {}) {
  const live = reconcileLiveComponentSelection(data);
  const opts = list(live.component_options?.openshift);
  const apps = list(live.component_apps?.openshift);
  const items = [];
  const seen = new Set();

  const push = (item) => {
    if (!item?.id || seen.has(item.id)) return;
    seen.add(item.id);
    if (!item.executionBadge) {
      const phase = plannedItemExecutionPhase(item.id, live);
      item.executionPhase = phase.phase;
      item.executionBadge = phase.badge;
      item.runsDuringBootstrap = phase.runsDuringBootstrap;
    }
    items.push(item);
  };

  opts.forEach((id) => {
    if (id === 'storage_class') {
      expandStoragePlannedItems(live).forEach(push);
      return;
    }
    push({
      id,
      label: labelFor(id),
      group: groupFor(id),
      detail: ''
    });
  });

  apps.forEach((id) => {
    push({
      id,
      label: labelFor(id),
      group: groupFor(id),
      detail: ''
    });
  });

  return items;
}

function withPhase(item, data) {
  const phase = plannedItemExecutionPhase(item.id, data);
  return {
    ...item,
    executionPhase: phase.phase,
    executionBadge: phase.badge,
    runsDuringBootstrap: phase.runsDuringBootstrap
  };
}

function aapPlannedItems(data = {}) {
  const aap = data.aap || {};
  const items = [];
  const hubOnly = isStandaloneRun(data);
  // Operator install only — install_during_bootstrap alone is not Install AAP
  // (collection may set it for license attach overlays).
  const operatorInstall = truthy(data.pre_installs?.install_aap);
  const licenseOnly = !operatorInstall && (
    truthy(data.pre_installs?.attach_aap_license)
    || truthy(data.pre_installs?.aap?.license_only)
    || truthy(data.component_config?.aap?.license_only)
  );

  if (operatorInstall) {
    items.push(withPhase({
      id: 'install_aap',
      label: labelFor('install_aap'),
      group: 'AAP',
      detail: ''
    }, data));
  }

  if (hubOnly) {
    items.push(withPhase({
      id: 'hub_tabs_only',
      label: labelFor('hub_tabs_only'),
      group: 'AAP',
      detail: ''
    }, data));
  } else if (aap.enabled !== false && !licenseOnly) {
    // License-only is standalone tab work — do not claim unrelated Controller apply.
    items.push(withPhase({
      id: 'controller_apply',
      label: labelFor('controller_apply'),
      group: 'AAP',
      detail: [
        aap.organization ? `Org ${aap.organization}` : null,
        aap.project ? `Project ${aap.project}` : null
      ].filter(Boolean).join(' · ')
    }, data));
  }

  if (truthy(aap.hub_publish_ado_collection)) {
    items.push(withPhase({
      id: 'hub_publish_ado',
      label: labelFor('hub_publish_ado'),
      group: 'AAP',
      detail: ''
    }, data));
  }
  if (truthy(aap.hub_publish_preflight_collections)) {
    items.push(withPhase({
      id: 'hub_publish_preflight',
      label: labelFor('hub_publish_preflight'),
      group: 'AAP',
      detail: ''
    }, data));
  }
  if (truthy(aap.hub_push_ee)) {
    items.push(withPhase({
      id: 'hub_push_ee',
      label: labelFor('hub_push_ee'),
      group: 'AAP',
      detail: ''
    }, data));
  }
  if (truthy(aap.galaxy_setup_enabled)
    || (Array.isArray(aap.galaxy_credentials) && aap.galaxy_credentials.length > 0)) {
    items.push(withPhase({
      id: 'galaxy_setup',
      label: labelFor('galaxy_setup'),
      group: 'AAP',
      detail: ''
    }, data));
  }
  if (truthy(data.pre_installs?.attach_aap_license)
    || truthy(data.pre_installs?.aap?.license_only)
    || truthy(data.component_config?.aap?.license_only)) {
    items.push(withPhase({
      id: 'attach_aap_license',
      label: labelFor('attach_aap_license'),
      group: 'AAP',
      detail: ''
    }, data));
  }

  return items;
}

function step4PlannedItems(data = {}) {
  const live = reconcileLiveComponentSelection(data);
  const apps = liveSelectedApps(live);
  const options = liveSelectedOptions(live);
  const items = [];
  const seen = new Set();

  options.forEach((entry) => {
    const id = typeof entry === 'string' ? entry : entry.id;
    if (!id || seen.has(id)) return;
    if (id === 'storage_class') {
      expandStoragePlannedItems(live).forEach((item) => {
        if (seen.has(item.id)) return;
        seen.add(item.id);
        items.push(item);
      });
      return;
    }
    seen.add(id);
    items.push({
      id,
      label: labelFor(id),
      group: groupFor(id),
      detail: ''
    });
  });

  apps.forEach((id) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    items.push({
      id,
      label: labelFor(id),
      group: groupFor(id),
      detail: ''
    });
  });

  return items;
}

/** Human name for one operation of a server-reviewed plan. Text only. */
export function reviewedOperationLabel(op) {
  if (!op || typeof op !== 'object') return '';
  if (op.kind === 'component' && op.app) return labelFor(op.app);
  if (op.kind === 'component-option' && op.option) return labelFor(op.option);
  return String(op.label || op.id || '').trim();
}

const AAP_OP_TO_PLANNED_ID = Object.freeze({
  'aap.controller_apply': 'controller_apply',
  'aap.galaxy_setup': 'galaxy_setup',
  'aap.hub_publish_ado': 'hub_publish_ado',
  'aap.hub_publish_preflight': 'hub_publish_preflight',
  'aap.hub_push_ee': 'hub_push_ee',
  'aap.license_attach': 'attach_aap_license',
  'aap.install': 'install_aap'
});

function reviewedPlannedId(op) {
  if (op.kind === 'component' && op.app) return String(op.app);
  if ((op.kind === 'component-option' || op.kind === 'cluster-change') && op.option) return String(op.option);
  return AAP_OP_TO_PLANNED_ID[op.id] || String(op.id || '');
}

/**
 * Planned Automation for a FOCUSED run: the operations the server's reviewed plan says will run,
 * and nothing else. Saved configuration that the plan excludes is not listed (it is not part of
 * this run). Built from `preview.included` only, so the list cannot disagree with what the server
 * accepts. Items keep the shape the Options / Preview / Explain actions already read.
 */
export function buildReviewedPlannedAutomation({ preview = null, data = {}, operationLabelText = '' } = {}) {
  const included = list(preview?.included);
  const items = [];
  const byId = new Map();
  included.forEach((op) => {
    if (!op || typeof op !== 'object') return;
    const id = reviewedPlannedId(op);
    if (!id) return;
    const existing = byId.get(id);
    if (existing) {
      // A cluster change is the option's mutation: one row, flagged as changing the cluster.
      if (op.kind === 'cluster-change') existing.runsDuringBootstrap = true;
      return;
    }
    const isAap = String(op.id || '').startsWith('aap.');
    const item = withPhase({
      id,
      label: reviewedOperationLabel(op),
      group: isAap ? 'AAP' : (op.kind === 'component' ? groupFor(id) : (groupFor(id) === 'Components' ? 'OpenShift' : groupFor(id))),
      detail: ''
    }, data);
    if (op.kind === 'cluster-change') item.runsDuringBootstrap = true;
    byId.set(id, item);
    items.push(item);
  });
  if (!items.length) return null;
  return {
    operation: { id: 'reviewed-run', label: operationLabelText || 'Reviewed run' },
    items: orderPlannedItemsForExecution(items)
  };
}

function resolveOperation(preferredOperation, data) {
  const ownership = resolveBootstrapExecutionOwnership({
    data,
    preferredOperation
  });
  if (ownership.operationId === 'none') {
    return { id: 'none', label: ownership.operationLabel };
  }
  if (ownership.operationId === 'bootstrap') {
    return { id: 'bootstrap', label: 'ADO Bootstrap' };
  }
  return {
    id: ownership.operationId,
    label: ownership.operationLabel || operationLabel(ownership.operationId)
  };
}

function selectionSourceLabel(operationId, ownership = null) {
  if (operationId === 'configure-openshift') return 'Selected in Configure OpenShift';
  if (operationId === 'configure-aap') return 'Selected in Configure AAP';
  if (operationId === 'install-aap') return 'Selected in Install AAP';
  if (operationId === 'install-openshift') return 'Selected in Install OpenShift';
  if (operationId === 'none') return 'No executable selection';
  if (ownership?.hasComponents && ownership?.hasConfigureOpenShift) {
    return 'Components & Profiles owns execution · Configure OpenShift settings preserved';
  }
  return 'Selected in Components & Profiles';
}

/**
 * @returns {null | {
 *   operation: { id: string, label: string },
 *   environment: string,
 *   mode: 'AAP' | 'No AAP',
 *   platform: string,
 *   target: string,
 *   items: Array<{ id: string, label: string, group: string, detail: string }>,
 *   statusLabel: string,
 *   footnote: string,
 *   generationHint: string
 * }}
 */
export function buildPlannedAutomationSummary({
  data = {},
  preferredOperation = null,
  bootstrapStatus = 'idle',
  bootstrapConfigStale = false
} = {}) {
  // Standalone runs drop components server-side; never list them as planned work.
  const live = reconcileLiveComponentSelection(applyStandaloneRun(data || {}));
  const ownership = resolveBootstrapExecutionOwnership({
    data: live,
    preferredOperation
  });
  const operation = resolveOperation(preferredOperation, live);
  if (operation.id === 'none' || !ownership.executable) return null;

  let items = [];

  if (operation.id === 'configure-openshift' || operation.id === 'install-openshift') {
    items = openshiftPlannedItems(live);
  } else if (operation.id === 'configure-aap' || operation.id === 'install-aap') {
    // AAP Quick Actions must not list saved OpenShift cluster prep (NFS / HTPasswd / banner).
    // Those selections stay in wizardData for Configure OpenShift; they are not this run.
    items = aapPlannedItems(live);
  } else {
    // Components-owned Bootstrap: include Step 4 components and preserved
    // Configure OpenShift operations (no silent drop, no duplicate ids).
    items = step4PlannedItems(live);
    openshiftPlannedItems(live).forEach((item) => {
      if (!items.some((existing) => existing.id === item.id)) items.push(item);
    });
    if (!items.length) items = aapPlannedItems(live);
  }

  items = orderPlannedItemsForExecution(items.map((item) => withPhase(item, live)));

  if (!items.length) return null;

  const aapEnabled = live.aap?.enabled !== false;
  const apiHost = String(live.openshift?.api_host || '').trim();
  const aapHost = String(live.aap?.hostname || '').trim();
  let target = '';
  let platform = '';
  // Prefer the operation's primary platform/endpoint.
  // Install AAP onto OpenShift must show the OpenShift API — never the existing
  // AAP Controller URL (defaults often look like https://aap-aap.apps...).
  if (operation.id === 'install-aap') {
    const installTarget = String(
      live?.pre_installs?.aap?.install_target
      || live?.component_config?.aap?.install_target
      || 'openshift'
    ).trim().toLowerCase();
    if (installTarget === 'rhel') {
      platform = 'Standalone RHEL';
      target = String(live?.pre_installs?.aap?.standalone_hostname || '').trim() || apiHost;
    } else {
      platform = 'OpenShift';
      target = apiHost;
    }
  } else if (operation.id === 'configure-aap') {
    platform = 'AAP';
    target = aapHost || apiHost;
  } else if (operation.id === 'configure-openshift' || operation.id === 'install-openshift') {
    platform = 'OpenShift';
    target = apiHost;
  } else if (list(live.components).includes('openshift') || apiHost) {
    platform = 'OpenShift';
    target = apiHost;
  } else if (aapEnabled || aapHost) {
    platform = 'AAP';
    target = aapHost;
  }

  // Draft fingerprint mismatch must not label an existing run as "Not started".
  const statusLabel = bootstrapStatus === 'running'
    ? 'Generating…'
    : bootstrapStatus === 'complete'
      ? 'Generated'
      : bootstrapStatus === 'failed'
        ? 'Failed'
        : bootstrapStatus === 'interrupted'
          ? 'Interrupted'
          : (bootstrapConfigStale ? 'Submitted run (draft changed)' : 'Not started');

  // Install AAP forces aap.enabled=false (local generate / no existing Controller).
  // Do not label that path as generic "No AAP".
  const mode = operation.id === 'install-aap'
    ? 'Install AAP (local generate)'
    : (aapEnabled ? 'AAP' : 'No AAP');

  return {
    operation,
    ownership,
    environment: String(live.environment || live.env || '').trim() || '—',
    mode,
    platform: platform || '—',
    target,
    items,
    statusLabel,
    footnote: `${selectionSourceLabel(operation.id, ownership)} · Pending Bootstrap generation`,
    generationHint: aapEnabled
      ? 'Generate first, then review Controller workflows after Bootstrap.'
      : 'Generate first, then run selected playbooks.'
  };
}
/**
 * Show Planned Automation before Generated Playbooks owns the console.
 */
export function shouldShowPlannedAutomation({
  summary = null,
  bootstrapStatus = 'idle',
  bootstrapConfigStale = false,
  hasRunnablePlaybookPlan = false
} = {}) {
  if (!summary || !Array.isArray(summary.items) || summary.items.length === 0) return false;
  if (bootstrapConfigStale) return true;
  if (hasRunnablePlaybookPlan && bootstrapStatus === 'complete') return false;
  return true;
}
