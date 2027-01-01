/**
 * View-only Contoller workflow catalog for preflight UI.
 * Mirrors bootstrap_controller/files/workflows seed graphs (not live AAP API).
 * A node is shown only when its job template would be generated.
 */

/** @typedef {{ id: string, label: string, jobTemplate: string, componentKeys?: string[], kind?: 'jt'|'workflow' }} WfNode */
/** @typedef {{ id: string, name: string, description: string, nodes: WfNode[], edges: { from: string, to: string }[] }} WfGraph */

/**
 * Job-template keys that bootstrap_controller actually generates.
 * These match bootstrap_generate_env_vars playbook selectors, not the
 * OpenShift platform checkbox by itself.
 */
export const UI_OPENSHIFT_APPS = [
  'aap', 'acs', 'acm', 'bookstack', 'cert_manager', 'console', 'devspaces',
  'dev_hub', 'dirsrv', 'eck', 'gitops', 'gitlab', 'grafana', 'kafka', 'minio',
  'netbox', 'oadp', 'ocp_compliance', 'ocp_virtualization', 'mtv', 'openshift',
  'pega', 'quay', 'rhbk', 'openshift_networking', 'zabbix',
];

/** Present in stale imports. Generation ignores them unless a future UI selects them. */
export const NON_UI_PLAYBOOK_APPS = ['gitlab_runner', 'web_terminal', 'ocp_descheduler'];

/** Map workflow node id → component keys that cause its job template to be generated. */
export const OPENSHIFT_NODE_COMPONENTS = {
  'Enable Integrated Image Registry': ['integrated_image_registry'],
  'Create Admin HTPasswd User': ['admin_htpasswd'],
  'Configure LDAP in OpenShift': ['openshift_ldap_auth'],
  'Configure Console Plugins': ['console'],
  'Configure Console Banner': ['console_banner'],
  'Deploy ACM': ['acm'],
  'Deploy OpenShift Virtualization': ['ocp_virtualization'],
  'Deploy MTV': ['mtv'],
  'Deploy Web Terminal': ['web_terminal'],
  'Deploy OpenShift Descheduler': ['ocp_descheduler'],
  'Deploy OpenShift Compliance Operator': ['ocp_compliance'],
  'Install NFS CSI': ['nfs_csi_workflow'],
  'Install Synology iSCSI CSI': ['iscsi_csi_workflow'],
  'Update Pull Secret': ['pull_secret_workflow'],
  'Cert Manager Workflow': ['cert_manager'],
  'RHBK Workflow': ['rhbk'],
  'Configure OAuth/RHBK in OpenShift': ['openshift_oauth_rhbk'],
  'Grafana Workflow': ['grafana'],
  'Deploy GitLab': ['gitlab'],
  'Deploy Kafka': ['kafka'],
  'Deploy ECK': ['eck'],
  'Quay Workflow': ['quay'],
  'Deploy DevSpaces': ['devspaces'],
  'Dev Hub Workflow': ['dev_hub'],
  'Zabbix Workflow': ['zabbix'],
  'BookStack Workflow': ['bookstack'],
  'MinIO Workflow': ['minio'],
  'NetBox Workflow': ['netbox'],
  'Deploy ACS': ['acs'],
  'Install AAP on OpenShift': ['aap'],
  'Deploy 389ds': ['dirsrv'],
  'Deploy GitOps': ['gitops'],
  'Deploy OADP': ['oadp'],
  'Deploy Pega': ['pega'],
  'Alt Routes Workflow': [
    'openshift_print_alt_routes',
    'openshift_add_alt_routes',
    'openshift_add_ingress_with_route',
  ],
  'Print ADO Routes': ['openshift_discover_routes_print'],
};

function asList(value) {
  return Array.isArray(value) ? value.map((item) => String(item).trim().toLowerCase()).filter(Boolean) : [];
}

/**
 * Selectors that bootstrap uses for OpenShift workflow job templates.
 * A platform checkbox of openshift with no apps and no options generates none of these nodes.
 */
export function workflowPreviewKeys(preflight = {}) {
  const components = asList(preflight.components);
  const all = components.includes('all');
  const openshiftOn = all || components.includes('openshift');
  const apps = asList(preflight.component_apps?.openshift);
  const options = asList(preflight.component_options?.openshift);
  const keys = new Set();

  if (openshiftOn) {
    const source = all ? UI_OPENSHIFT_APPS : apps;
    for (const app of source) {
      if (UI_OPENSHIFT_APPS.includes(app) && app !== 'openshift') keys.add(app);
    }
    if (options.includes('admin_htpasswd')) keys.add('admin_htpasswd');
    if (options.includes('integrated_image_registry')) keys.add('integrated_image_registry');
    if (options.includes('console_banner')) keys.add('console_banner');
    if (options.includes('ldap_auth')) keys.add('openshift_ldap_auth');
    if (options.includes('oauth_rhbk')) keys.add('openshift_oauth_rhbk');
    if (options.includes('discover_routes_print')) keys.add('openshift_discover_routes_print');
    const altOn = options.includes('alternate_routes') || options.includes('discover_routes_alt');
    const alt = preflight.openshift?.alternate_routes || {};
    if (altOn && alt.print_alt_routes !== false) keys.add('openshift_print_alt_routes');
    if (altOn && (alt.add_alt_routes != null ? alt.add_alt_routes !== false : options.includes('discover_routes_alt'))) {
      keys.add('openshift_add_alt_routes');
    }
    if (altOn && alt.add_ingress_with_route === true) keys.add('openshift_add_ingress_with_route');
    const openshiftCfg = preflight.openshift || {};
    const storageOn = options.includes('storage_class');
    if (storageOn && openshiftCfg.storage_class_nfs !== false && openshiftCfg.nfs_include_in_workflow === true) {
      keys.add('nfs_csi_workflow');
    }
    if (storageOn && openshiftCfg.storage_class_iscsi === true && openshiftCfg.iscsi_include_in_workflow === true) {
      keys.add('iscsi_csi_workflow');
    }
    if (options.includes('update_pull_secret') && openshiftCfg.pull_secret_include_in_workflow === true) {
      keys.add('pull_secret_workflow');
    }
  }

  // Default Ingress Certificate needs cert_manager workflow scaffolding for the
  // ingress JT, but Step 4 "Certificate Manager" remains a separate explicit app.
  if (
    preflight.component_config?.cert_manager?.update_default_ingress === true
    || (preflight.component_options?.openshift || []).includes('update_default_ingress')
  ) {
    keys.add('cert_manager');
  }

  for (const component of components) {
    if (NON_UI_PLAYBOOK_APPS.includes(component)) continue;
    if (UI_OPENSHIFT_APPS.includes(component) && component !== 'openshift') keys.add(component);
  }

  return [...keys];
}

/** @type {WfGraph} */
export const OPENSHIFT_WORKFLOW = {
  id: 'ado-openshift-workflow',
  name: 'ADO | OpenShift Workflow',
  description:
    'Contoller workflow after bootstrap sync — cert/RHBK first, then selected apps, then route summary.',
  nodes: [
    { id: 'Enable Integrated Image Registry', label: 'Enable Integrated Image Registry', jobTemplate: 'ADO | Enable Integrated Image Registry', kind: 'jt' },
    { id: 'Create Admin HTPasswd User', label: 'Create Admin HTPasswd User', jobTemplate: 'ADO | Create Admin HTPasswd User', kind: 'jt' },
    { id: 'Configure LDAP in OpenShift', label: 'Configure LDAP in OpenShift', jobTemplate: 'ADO | Configure LDAP in OpenShift', kind: 'jt' },
    { id: 'Configure Console Plugins', label: 'Configure Console Plugins', jobTemplate: 'ADO | Configure Console Plugins', kind: 'jt' },
    { id: 'Configure Console Banner', label: 'Configure Console Banner', jobTemplate: 'ADO | Configure Console Banner', kind: 'jt' },
    { id: 'Deploy ACM', label: 'Deploy ACM', jobTemplate: 'ADO | Deploy ACM', kind: 'jt' },
    { id: 'Deploy OpenShift Virtualization', label: 'Deploy OpenShift Virtualization', jobTemplate: 'ADO | Deploy OpenShift Virtualization', kind: 'jt' },
    { id: 'Deploy MTV', label: 'Deploy MTV', jobTemplate: 'ADO | Deploy MTV', kind: 'jt' },
    { id: 'Deploy Web Terminal', label: 'Deploy Web Terminal', jobTemplate: 'ADO | Deploy Web Terminal', kind: 'jt' },
    { id: 'Deploy OpenShift Descheduler', label: 'Deploy OpenShift Descheduler', jobTemplate: 'ADO | Deploy OpenShift Descheduler', kind: 'jt' },
    { id: 'Deploy OpenShift Compliance Operator', label: 'Deploy OpenShift Compliance Operator', jobTemplate: 'ADO | Deploy OpenShift Compliance Operator', kind: 'jt' },
    { id: 'Install NFS CSI', label: 'Install NFS CSI', jobTemplate: 'ADO | Install NFS CSI Storage', kind: 'jt' },
    { id: 'Install Synology iSCSI CSI', label: 'Install Synology iSCSI CSI', jobTemplate: 'ADO | Install Synology iSCSI CSI Storage', kind: 'jt' },
    { id: 'Update Pull Secret', label: 'Update Pull Secret', jobTemplate: 'ADO | Update pull secret', kind: 'jt' },
    { id: 'Cert Manager Workflow', label: 'Cert Manager Workflow', jobTemplate: 'ADO | Cert Manager Workflow', kind: 'workflow' },
    { id: 'RHBK Workflow', label: 'RHBK Workflow', jobTemplate: 'ADO | RHBK Workflow', kind: 'workflow' },
    { id: 'Configure OAuth/RHBK in OpenShift', label: 'Configure OAuth/RHBK in OpenShift', jobTemplate: 'ADO | Configure OAuth/RHBK in OpenShift', kind: 'jt' },
    { id: 'Grafana Workflow', label: 'Grafana Workflow', jobTemplate: 'ADO | Grafana Workflow', kind: 'workflow' },
    { id: 'Deploy GitLab', label: 'Deploy GitLab', jobTemplate: 'ADO | Deploy GitLab', kind: 'jt' },
    { id: 'Deploy Kafka', label: 'Deploy Kafka', jobTemplate: 'ADO | Deploy Kafka', kind: 'jt' },
    { id: 'Deploy ECK', label: 'Deploy ECK', jobTemplate: 'ADO | Deploy ECK', kind: 'jt' },
    { id: 'Quay Workflow', label: 'Quay Workflow', jobTemplate: 'ADO | Quay Workflow', kind: 'workflow' },
    { id: 'Deploy DevSpaces', label: 'Deploy DevSpaces', jobTemplate: 'ADO | Deploy DevSpaces', kind: 'jt' },
    { id: 'Dev Hub Workflow', label: 'Dev Hub Workflow', jobTemplate: 'ADO | Dev Hub Workflow', kind: 'workflow' },
    { id: 'Zabbix Workflow', label: 'Zabbix Workflow', jobTemplate: 'ADO | Zabbix Workflow', kind: 'workflow' },
    { id: 'BookStack Workflow', label: 'BookStack Workflow', jobTemplate: 'ADO | BookStack Workflow', kind: 'workflow' },
    { id: 'MinIO Workflow', label: 'MinIO Workflow', jobTemplate: 'ADO | MinIO Workflow', kind: 'workflow' },
    { id: 'NetBox Workflow', label: 'NetBox Workflow', jobTemplate: 'ADO | NetBox Workflow', kind: 'workflow' },
    { id: 'Deploy ACS', label: 'Deploy ACS', jobTemplate: 'ADO | Deploy ACS', kind: 'jt' },
    { id: 'Install AAP on OpenShift', label: 'Install AAP on OpenShift', jobTemplate: 'ADO | Install AAP on OpenShift', kind: 'jt' },
    { id: 'Deploy 389ds', label: 'Deploy 389ds', jobTemplate: 'ADO | Deploy 389ds', kind: 'jt' },
    { id: 'Deploy GitOps', label: 'Deploy GitOps', jobTemplate: 'ADO | Deploy GitOps', kind: 'jt' },
    { id: 'Deploy OADP', label: 'Deploy OADP', jobTemplate: 'ADO | Deploy OADP', kind: 'jt' },
    { id: 'Deploy Pega', label: 'Deploy Pega', jobTemplate: 'ADO | Deploy Pega', kind: 'jt' },
    { id: 'Alt Routes Workflow', label: 'Alt Routes Workflow', jobTemplate: 'ADO | Alt Routes Workflow', kind: 'workflow' },
    { id: 'Print ADO Routes', label: 'Print ADO Routes', jobTemplate: 'ADO | Deploy Discover Routes and Print', kind: 'jt' },
  ],
  edges: [
    // Parallel early roots → sinks
    ...[
      'Enable Integrated Image Registry',
      'Create Admin HTPasswd User',
      'Configure LDAP in OpenShift',
      'Configure Console Plugins',
      'Configure Console Banner',
      'Deploy ACM',
      'Deploy OpenShift Virtualization',
      'Deploy MTV',
      'Deploy Web Terminal',
      'Deploy OpenShift Descheduler',
      'Deploy OpenShift Compliance Operator',
      'Install NFS CSI',
      'Install Synology iSCSI CSI',
      'Update Pull Secret',
    ].flatMap((id) => [
      { from: id, to: 'Print ADO Routes' },
      { from: id, to: 'Alt Routes Workflow' },
    ]),
    { from: 'Cert Manager Workflow', to: 'RHBK Workflow' },
    { from: 'RHBK Workflow', to: 'Configure OAuth/RHBK in OpenShift' },
    ...[
      'Grafana Workflow',
      'Deploy GitLab',
      'Deploy Kafka',
      'Deploy ECK',
      'Quay Workflow',
      'Deploy DevSpaces',
      'Dev Hub Workflow',
      'Zabbix Workflow',
      'BookStack Workflow',
      'MinIO Workflow',
      'NetBox Workflow',
      'Deploy ACS',
      'Install AAP on OpenShift',
      'Deploy 389ds',
      'Deploy GitOps',
      'Deploy OADP',
      'Deploy Pega',
    ].flatMap((id) => [
      { from: 'Configure OAuth/RHBK in OpenShift', to: id },
      { from: id, to: 'Print ADO Routes' },
      { from: id, to: 'Alt Routes Workflow' },
    ]),
  ],
};

/**
 * Concrete bootstrap steps for the current form. Omitted when the matching
 * option is off (Hub, git push, Contoller apply).
 *
 * @param {{
 *   environment?: string,
 *   usingAap?: boolean,
 *   varsOnly?: boolean,
 *   gitAutoPush?: boolean,
 *   gitUrl?: string,
 *   gitBranch?: string,
 *   aapProject?: string,
 *   aapOrganization?: string,
 *   hubPublishAdo?: boolean,
 *   hubPublishPreflight?: boolean,
 *   hubPushEe?: boolean,
 *   hubOnly?: boolean,
 * }} ctx
 */
export function buildBootstrapSteps(ctx = {}) {
  const env = String(ctx.environment || 'prod').trim() || 'prod';
  const usingAap = ctx.usingAap !== false;
  const varsOnly = ctx.varsOnly === true;
  const hubOnly = ctx.hubOnly === true;
  const gitUrl = String(ctx.gitUrl || '').trim();
  const gitBranch = String(ctx.gitBranch || 'main').trim() || 'main';
  const project = String(ctx.aapProject || 'ADO-project').trim();
  const org = String(ctx.aapOrganization || 'ADO').trim();

  const hubBits = [];
  if (ctx.hubPublishAdo) hubBits.push('publish infra.automation_development_office');
  if (ctx.hubPublishPreflight) hubBits.push('publish preflight collections');
  if (ctx.hubPushEe) hubBits.push('push execution environment');
  const hubOn = hubBits.length > 0 || hubOnly;

  /** @type {{ id: string, label: string, detail: string, kind: 'bootstrap' }[]} */
  const steps = [
    {
      id: 'bs-workspace',
      label: 'Preparing workspace on pod',
      detail: 'Create or reuse the disposable Bootstrap workspace on the Preflight pod',
      kind: 'bootstrap',
    },
    {
      id: 'bs-preflight',
      label: 'Writing Preflight JSON',
      detail: `ado-preflight-${env}.json next to the bootstrap clone (CLI extra var preflight_json)`,
      kind: 'bootstrap',
    },
    {
      id: 'bs-env',
      label: 'Generating environment variables and Vault',
      detail: `bootstrap_generate_env_vars → group_vars/all/${env}/`,
      kind: 'bootstrap',
    },
  ];

  if (!varsOnly && !hubOnly) {
    steps.push({
      id: 'bs-scaffold',
      label: 'Scaffolding component playbooks',
      detail: 'bootstrap_generate_playbook_repo writes playbooks/ for selected components',
      kind: 'bootstrap',
    });
  }

  if (usingAap && !varsOnly && !hubOnly) {
    steps.push({
      id: 'bs-seeds',
      label: 'Generate Contoller JT and workflow seeds',
      detail: `bootstrap_controller writes configs/job_templates and configs/workflows for org ${org}`,
      kind: 'bootstrap',
    });
  }

  if (hubOn) {
    steps.push({
      id: 'bs-hub',
      label: 'Automation Hub',
      detail: hubBits.length
        ? hubBits.join('; ')
        : 'Hub-only run (collection / EE update without full component scaffolding)',
      kind: 'bootstrap',
    });
  }

  if (usingAap && !varsOnly && !hubOnly) {
    steps.push({
      id: 'bs-apply',
      label: 'Apply Contoller objects',
      detail: `Create or update org ${org}, inventory, project ${project}, vault credential, EE, job templates, and workflows`,
      kind: 'bootstrap',
    });
  }

  // Cluster-mutating prep (NFS / HTPasswd / registry) runs after playbook generation
  // and must not leave Git push looking like the failed stage.
  if (ctx.clusterPrepDuringBootstrap === true) {
    steps.push({
      id: 'bs-cluster-prep',
      label: 'OpenShift cluster prep',
      detail: 'NFS CSI / HTPasswd / image registry install during Bootstrap (after playbook generation)',
      kind: 'bootstrap',
    });
  }

  if (ctx.gitAutoPush === true && gitUrl) {
    steps.push({
      id: 'bs-git',
      label: 'Pushing Bootstrap repository to Git',
      detail: `${gitUrl}  ·  branch ${gitBranch}`,
      kind: 'bootstrap',
    });
    if (usingAap) {
      steps.push({
        id: 'bs-sync',
        label: 'Contoller project sync',
        detail: `Project ${project} pulls ${gitBranch} from ${gitUrl}`,
        kind: 'bootstrap',
      });
    }
  } else if (ctx.showGitSkipped === true) {
    steps.push({
      id: 'bs-git',
      label: 'Pushing Bootstrap repository to Git',
      detail: gitUrl
        ? `Git auto-push is off for this run (${gitUrl})`
        : 'Git auto-push is off or no repository URL is configured',
      kind: 'bootstrap',
      gitOutcome: 'skipped'
    });
  }

  if (usingAap && !hubOnly) {
    steps.push({
      id: 'bs-launch',
      label: 'Contoller runs workflows and job templates',
      detail: 'ADO | OpenShift Workflow (and other component workflows) after project sync',
      kind: 'bootstrap',
    });
  }

  // No-AAP / local runner: generation is not deployment. Surface playbook execution
  // as its own stage so a failed Deploy MinIO OIDC cannot zero out generation bars.
  if (usingAap === false && ctx.includePlaybookExecution === true) {
    steps.push({
      id: 'bs-playbooks',
      label: 'Executing selected playbooks',
      detail: 'Local ansible-playbook runs for selected generated playbooks (No AAP)',
      kind: 'playbooks',
    });
  }

  return steps;
}

/** @deprecated static list — use buildBootstrapSteps */
export const BOOTSTRAP_CHAIN = {
  id: 'ado-bootstrap-chain',
  name: 'Preflight Bootstrap (ansible-playbook)',
  description: 'What Run Bootstrap executes on the preflight pod.',
  steps: [],
};

/**
 * @param {string[]} selectedComponents
 * @param {object} [opts]
 * @param {boolean} [opts.usingAap]
 */
export function filterOpenShiftWorkflow(selectedComponents, opts = {}) {
  const selected = new Set(
    (Array.isArray(selectedComponents) ? selectedComponents : workflowPreviewKeys(selectedComponents || {}))
      .map((c) => String(c).trim())
      .filter(Boolean)
  );

  const nodeActive = (nodeId) => {
    const keys = OPENSHIFT_NODE_COMPONENTS[nodeId];
    if (!keys || !keys.length) return false;
    return keys.some((k) => selected.has(k));
  };

  const activeIds = opts.usingAap === false
    ? new Set()
    : new Set(OPENSHIFT_WORKFLOW.nodes.map((n) => n.id).filter((id) => nodeActive(id)));

  const nodes = OPENSHIFT_WORKFLOW.nodes.filter((n) => activeIds.has(n.id));
  const edges = OPENSHIFT_WORKFLOW.edges.filter(
    (e) => activeIds.has(e.from) && activeIds.has(e.to)
  );

  return {
    ...OPENSHIFT_WORKFLOW,
    nodes,
    edges,
    inactiveCount: OPENSHIFT_WORKFLOW.nodes.length - nodes.length,
  };
}

/**
 * Linear bootstrap steps, then the filtered OpenShift workflow.
 * Last bootstrap step fans out to every Contoller root.
 */
export function buildCombinedPreviewGraph(selectedComponents, ctx = {}) {
  const controller = filterOpenShiftWorkflow(selectedComponents, ctx);
  const steps = buildBootstrapSteps(ctx);
  const usingAap = ctx.usingAap !== false;

  const nodes = steps.map((s) => ({
    id: s.id,
    label: s.label,
    jobTemplate: s.detail,
    kind: 'bootstrap',
  }));

  const edges = [];
  for (let i = 0; i < steps.length - 1; i += 1) {
    edges.push({ from: steps[i].id, to: steps[i + 1].id });
  }

  if (usingAap && controller.nodes.length) {
    nodes.push(...controller.nodes);
    edges.push(...controller.edges);
    const last = steps[steps.length - 1];
    const incoming = new Set(controller.edges.map((e) => e.to));
    const roots = controller.nodes.filter((n) => !incoming.has(n.id));
    const targets = roots.length ? roots : controller.nodes.slice(0, 1);
    if (last) {
      for (const root of targets) {
        edges.push({ from: last.id, to: root.id });
      }
    }
  }

  return {
    name: usingAap
      ? 'Bootstrap then ADO | OpenShift Workflow'
      : 'Bootstrap (no Contoller apply)',
    description: usingAap
      ? 'Every preflight bootstrap step, then the Contoller workflow for the apps selected on this form.'
      : 'Preflight bootstrap only. Contoller job templates are not applied.',
    nodes,
    edges,
    inactiveCount: controller.inactiveCount,
  };
}

/** Layer nodes by longest path from roots (for column layout). */
export function layoutWorkflowLayers(graph) {
  const ids = new Set(graph.nodes.map((n) => n.id));
  const incoming = Object.fromEntries([...ids].map((id) => [id, []]));
  const outgoing = Object.fromEntries([...ids].map((id) => [id, []]));
  for (const e of graph.edges) {
    if (!ids.has(e.from) || !ids.has(e.to)) continue;
    outgoing[e.from].push(e.to);
    incoming[e.to].push(e.from);
  }
  const roots = [...ids].filter((id) => incoming[id].length === 0);
  const depth = {};
  const queue = roots.map((id) => [id, 0]);
  while (queue.length) {
    const [id, d] = queue.shift();
    depth[id] = Math.max(depth[id] ?? 0, d);
    for (const next of outgoing[id]) {
      queue.push([next, d + 1]);
    }
  }
  const maxD = Math.max(0, ...Object.values(depth));
  const layers = Array.from({ length: maxD + 1 }, () => []);
  for (const n of graph.nodes) {
    layers[depth[n.id] ?? 0].push(n);
  }
  return layers;
}

const BOOTSTRAP_TASK_TOTALS = {
  'bs-workspace': 2,
  'bs-cluster-prep': 40,
  'bs-preflight': 4,
  'bs-env': 36,
  'bs-scaffold': 18,
  'bs-seeds': 16,
  'bs-hub': 8,
  'bs-apply': 80,
  'bs-git': 4,
  'bs-sync': 18,
  'bs-playbooks': 12,
};

export const WORKFLOW_GROUP_BOOTSTRAP = 'Bootstrap';
export const WORKFLOW_GROUP_AAP_INSTALL = 'AAP install';

/** Bootstrap rows an Install AAP run actually uses. */
const INSTALL_AAP_BOOTSTRAP_STEP_IDS = new Set([
  'bs-workspace',
  'bs-preflight',
  'bs-env',
  'bs-cluster-prep',
  'bs-hub',
]);

/**
 * Install AAP stages, in the order infra.aap_utilities.aap_ocp_install runs them.
 * Each row is matched from its Ansible task names in classifyActivity().
 */
export const AAP_INSTALL_WORKFLOW_ROWS = Object.freeze([
  {
    id: 'aap-prep',
    label: 'Prepare namespace and connection',
    detail: 'aap_ocp_install: validate inputs, log in to OpenShift, create the namespace',
    kind: 'aap-install',
    group: WORKFLOW_GROUP_AAP_INSTALL,
    expected: 16,
  },
  {
    id: 'aap-operator',
    label: 'Install AAP operator',
    detail: 'aap_ocp_install: operator group, subscription, install plan, wait for the CSV to succeed',
    kind: 'aap-install',
    group: WORKFLOW_GROUP_AAP_INSTALL,
    expected: 16,
  },
  {
    id: 'aap-platform',
    label: 'Create AAP platform',
    detail: 'aap_ocp_install: build and apply the AnsibleAutomationPlatform custom resource',
    kind: 'aap-install',
    group: WORKFLOW_GROUP_AAP_INSTALL,
    expected: 14,
  },
  {
    id: 'aap-ready',
    label: 'Wait for AAP to answer',
    detail: 'aap_ocp_install: wait for the platform route and login page, then verify the install',
    kind: 'aap-install',
    group: WORKFLOW_GROUP_AAP_INSTALL,
    expected: 8,
  },
]);

/** Map an aap_ocp_install / install_aap task header to an AAP install row id. */
function classifyAapInstallActivity(text) {
  if (/install_aap\s*:\s*(?:Verify|Accept|Record|Fail when)/i.test(text)) return 'aap-ready';
  if (!/aap_ocp_install\s*:/i.test(text)) return null;
  if (/install-operator\b/i.test(text)) return 'aap-operator';
  if (/build-platform-cr\b|install-platform\s*\|\s*Create automation platform/i.test(text)) return 'aap-platform';
  if (/install-platform\b/i.test(text)) return 'aap-ready';
  if (/finalization\b/i.test(text)) return 'aap-ready';
  return 'aap-prep';
}

/** Bootstrap / Contoller steps that Simulation Mode must never show as complete. */
export const SIMULATION_EXTERNAL_STEP_IDS = new Set([
  'bs-hub',
  'bs-apply',
  'bs-cluster-prep',
  'bs-git',
  'bs-sync',
  'bs-launch'
]);

export const SIMULATION_SKIPPED_LABEL = 'Skipped — Simulation Mode';
export const SIMULATION_GENERATED_LABEL = 'Generated';
export const SIMULATION_NOT_SUPPORTED_LABEL = 'Not Supported';

/** True when a workflow row is an external action (apply/push/Hub/JT) in Simulation Mode. */
export function isSimulationExternalRow(row) {
  if (!row) return false;
  // Contoller JT/WF nodes are Contoller job launches — not local YAML generation.
  if (row.kind === 'controller') return true;
  // Simulation never installs AAP on a cluster.
  if (row.kind === 'aap-install') return true;
  return SIMULATION_EXTERNAL_STEP_IDS.has(row.id);
}

function escapeRegExp(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function controllerExecuted(header, row) {
  const isPlayOrJob = /^(?:PLAY|JOB)\s+\[/i.test(header);
  const isLaunch = /\blaunch(?:ing|ed)?\b/i.test(header);
  if (!isPlayOrJob && !isLaunch) return false;
  if (/\b(?:copy|remove)\b/i.test(header)) return false;
  if (/create\/update job template/i.test(header)) return false;
  const names = [row.label, row.detail].filter(Boolean);
  return names.some((name) => {
    const escaped = escapeRegExp(name);
    if (!escaped) return false;
    return new RegExp(escaped, 'i').test(header);
  });
}

/** Map one Ansible header to the workflow row it actually belongs to. */
function classifyActivity(header, rows) {
  const text = String(header || '');
  // Install AAP runs: attribute aap_ocp_install tasks to their own rows. Without
  // this they were counted against whichever bootstrap row logged last
  // (usually "Generate env vars and vault"), which then showed as the failure.
  if ((rows || []).some((row) => row.kind === 'aap-install')) {
    const aapId = classifyAapInstallActivity(text);
    if (aapId) return aapId;
  }
  const controllers = (rows || [])
    .filter((row) => row.kind === 'controller')
    .sort((a, b) => String(b.label || '').length - String(a.label || '').length);
  for (const row of controllers) {
    if (controllerExecuted(text, row)) return row.id;
  }
  if (/project sync|project update|sync per project|forced sync|playbooks to become available|sync controller projects/i.test(text)) {
    return 'bs-sync';
  }
  if (/(?:^|[^a-z])git push|push generated (?:repo|playbooks)/i.test(text)) return 'bs-git';
  if (/preparing workspace|create(?:d)? workspace|bootstrap workspace|clone bootstrap|mkdir.*workspace/i.test(text)) {
    return 'bs-workspace';
  }
  if (/writing preflight json/i.test(text)) return 'bs-preflight';
  if (/bootstrap_generate_env_vars/i.test(text)) return 'bs-env';
  if (/bootstrap_generate_playbook_repo/i.test(text)) return 'bs-scaffold';
  if (/publish infra\.automation_development_office|automation hub|galaxy\.collection/i.test(text)) return 'bs-hub';
  if (/aap configs \|/i.test(text)) return 'bs-seeds';
  // Cluster prep must win over generic bootstrap_controller matching so NFS /
  // HTPasswd failures are not attributed to Git push or Contoller apply.
  if (
    /ocp_nfs_storage|install_nfs_csi|NFS CSI\s*\|/i.test(text)
    || /install_htpasswd|admin_htpasswd|Create Admin HTPasswd/i.test(text)
    || /install_image_registry|integrated image registry/i.test(text)
    || /install_iscsi_csi|ocp_iscsi_storage|iSCSI CSI\s*\|/i.test(text)
  ) {
    return knownHasClusterPrep(rows) ? 'bs-cluster-prep' : 'bs-apply';
  }
  if (/bootstrap_controller|infra\.aap_configuration|ansible\.controller/i.test(text)) return 'bs-apply';
  return null;
}

function knownHasClusterPrep(rows) {
  return Array.isArray(rows) && rows.some((row) => row && row.id === 'bs-cluster-prep');
}

function stepPercent(state, seen, expected) {
  if (state === 'pending' || state === 'skipped') return 0;
  if (state === 'done') return 100;
  const total = Math.max(Number(expected) || 1, 1);
  const raw = Math.round((100 * seen) / total);
  if (state === 'running') return Math.min(99, Math.max(1, raw));
  if (state === 'failed') return Math.min(99, Math.max(seen > 0 ? 1 : 0, raw));
  return 0;
}

/**
 * Filter buildBootstrapSteps to the stages that apply for this execution phase.
 * Kept here (same module as buildBootstrapSteps) to avoid import cycles with
 * consoleWorkflowPlan.mjs.
 */
export function resolveApplicableBootstrapSteps(ctx = {}) {
  const usingAap = ctx.usingAap !== false;
  const phase = String(ctx.executionPhase || 'generation');
  const simulation = ctx.simulation === true;

  if (phase === 'idle') return [];

  if (phase === 'playbooks') {
    return [
      {
        id: 'bs-playbooks',
        label: 'Executing selected playbooks',
        detail: 'Local ansible-playbook runs for selected generated playbooks (No AAP)',
        kind: 'playbooks'
      }
    ];
  }

  const planCtx = {
    ...ctx,
    clusterPrepDuringBootstrap: usingAap && ctx.clusterPrepDuringBootstrap === true,
    includePlaybookExecution: !usingAap && !simulation && phase === 'session',
    gitAutoPush: simulation ? false : ctx.gitAutoPush === true,
    // Surface Git as Skipped when auto-push is off so a finished run never leaves it Pending.
    showGitSkipped: !simulation && ctx.gitAutoPush !== true
  };

  let steps = buildBootstrapSteps(planCtx).filter((step) => step.id !== 'bs-launch');
  if (!usingAap) {
    steps = steps.filter((step) => step.id !== 'bs-cluster-prep');
  }
  if (phase === 'generation') {
    steps = steps.filter((step) => step.id !== 'bs-playbooks');
  }
  return steps;
}

/**
 * Ordered rows for the console workflow panel from the applicable execution plan.
 * Pass ctx.executionPhase so No AAP playbook reruns do not list generation or Git,
 * and No AAP never lists Bootstrap cluster prep.
 */
export function bootstrapWorkflowRows(preflight = {}, ctx = {}) {
  const installAap = preflight?.pre_installs?.install_aap === true;
  let steps = resolveApplicableBootstrapSteps(ctx);
  // Install AAP does not scaffold playbooks, push Git, or apply Contoller objects.
  if (installAap) steps = steps.filter((step) => INSTALL_AAP_BOOTSTRAP_STEP_IDS.has(step.id));
  // Using AAP: Preflight prepares automation (generate, Git, Contoller apply/sync).
  // Component JT/workflow *execution* is owned by AAP — never count those nodes in
  // Bootstrap progress or completion (avoids "8 of 9" with Cert Manager Workflow pending).
  // Without AAP: local playbook execution stays in resolveApplicableBootstrapSteps (bs-playbooks).
  // Contoller workflow preview graphs still use filterOpenShiftWorkflow / buildCombinedPreviewGraph.
  return [
    ...steps.map((step) => ({
      id: step.id,
      label: step.label,
      detail: step.detail,
      kind: step.kind || 'bootstrap',
      ...(step.gitOutcome ? { gitOutcome: step.gitOutcome } : {}),
      ...(installAap ? { group: WORKFLOW_GROUP_BOOTSTRAP } : {}),
      expected: BOOTSTRAP_TASK_TOTALS[step.id] || 8,
    })),
    ...(installAap ? AAP_INSTALL_WORKFLOW_ROWS.map((row) => ({ ...row })) : []),
  ];
}

/**
 * Mark each row from the live log.
 * The running row is the phase of the latest Ansible task, not the last
 * row whose name appears anywhere. Copying a workflow file is not that
 * workflow running. Controller nodes stay pending until a PLAY, JOB, or
 * launch line names them.
 *
 * @param {object[]} rows
 * @param {string} logText
 * @param {string} status
 * @param {{
 *   simulation?: boolean,
 *   playbookExecutionStatus?: string,
 *   playbooksExecutedOnce?: boolean,
 * }} [opts]
 *   When simulation is true, Contoller apply / Git push / Hub / project sync /
 *   Contoller JT *launches* are skipped (never 100%). Local Contoller YAML seed
 *   generation (bs-seeds) still shows Generated when the run completed.
 *   playbookExecutionStatus drives the No-AAP bs-playbooks row from backend
 *   outcome (not invented percentages).
 */
/**
 * Last Ansible TASK header and whether FAILED - RETRYING follows it.
 * Used for Workflow Progress detail while retries continue.
 *
 * @returns {{ task: string, retrying: boolean }}
 */
export function extractCurrentAnsibleTask(logText = '') {
  let task = '';
  let retrying = false;
  for (const raw of String(logText || '').split('\n')) {
    const line = String(raw || '');
    const match = line.match(/^\s*TASK \[(.+?)\]/);
    if (match) {
      task = String(match[1] || '').trim();
      retrying = false;
      continue;
    }
    if (task && /FAILED - RETRYING/i.test(line)) {
      retrying = true;
    }
  }
  return { task, retrying };
}

function shortWorkflowTaskName(taskHeader = '') {
  const raw = String(taskHeader || '').trim();
  if (!raw) return '';
  const parts = raw.split(/\s+:\s+/);
  return (parts.length > 1 ? parts[parts.length - 1] : raw).trim();
}

export function markWorkflowRows(rows, logText, status, opts = {}) {
  const simulation = opts.simulation === true;
  const playbookExec = String(opts.playbookExecutionStatus || 'idle');
  const playbooksOnce = opts.playbooksExecutedOnce === true;
  const text = String(logText || '');
  const list = Array.isArray(rows) ? rows : [];
  const known = new Set(list.map((row) => row.id));
  const seen = Object.fromEntries(list.map((row) => [row.id, 0]));
  const started = new Set();
  let currentId = null;
  const currentTaskInfo = extractCurrentAnsibleTask(text);

  for (const line of text.split('\n')) {
    const header = /^(?:TASK|PLAY|JOB) \[/.test(line);
    // FAILED - RETRYING keeps the current stage Running — do not treat as completion.
    const activity = header
      ? line
      : (/Writing preflight JSON\b/i.test(line) || /Starting selected playbooks\b/i.test(line)
        ? line
        : null);
    if (activity) {
      let id = classifyActivity(activity, list);
      if (!id && known.has('bs-playbooks') && (
        /Starting selected playbooks\b/i.test(activity)
        || /PLAY \[ADO\s*\|/i.test(activity)
        || /playbooks\/.+\.yml/i.test(activity)
      )) {
        id = 'bs-playbooks';
      }
      if (id && known.has(id)) {
        // Never advance external phases from incidental TASK noise during simulation.
        if (simulation && isSimulationExternalRow({ id, kind: list.find(r => r.id === id)?.kind })) {
          continue;
        }
        currentId = id;
        started.add(id);
      }
      continue;
    }
    if (currentId && /^(?:ok|changed|skipping|failed|fatal):/i.test(line)) {
      seen[currentId] += 1;
    }
  }

  const recap = /^PLAY RECAP\b/m.test(text);
  const failed = status === 'failed';
  const running = status === 'running';
  const complete = status === 'complete';
  const playbookActive = playbookExec === 'running'
    || playbookExec === 'failed'
    || playbookExec === 'complete'
    || playbooksOnce;

  const marked = list.map((row) => {
    if (simulation && isSimulationExternalRow(row)) {
      return {
        ...row,
        state: 'skipped',
        percent: 0,
        statusLabel: SIMULATION_SKIPPED_LABEL
      };
    }
    // Explicit Git-off rows must never stay Pending after a finished workflow.
    if (row.id === 'bs-git' && row.gitOutcome === 'skipped') {
      return {
        ...row,
        state: 'skipped',
        percent: 0,
        statusLabel: 'Skipped'
      };
    }
    if (row.id === 'bs-playbooks') {
      let state = 'pending';
      if (playbookExec === 'running' || (running && currentId === 'bs-playbooks')) state = 'running';
      else if (playbookExec === 'failed' || (failed && (currentId === 'bs-playbooks' || playbooksOnce))) {
        state = 'failed';
      } else if (playbookExec === 'complete' || (complete && playbooksOnce)) state = 'done';
      else if (started.has('bs-playbooks') && failed) state = 'failed';
      else if (started.has('bs-playbooks') && complete) state = 'done';
      const doneLabel = simulation ? SIMULATION_GENERATED_LABEL : 'Complete';
      const statusLabel = state === 'done'
        ? doneLabel
        : state === 'running'
          ? (opts.playbookProgressLabel || 'Running')
          : state === 'failed'
            ? 'Failed'
            : 'Pending';
      let detail = row.detail;
      if (state === 'running' && currentTaskInfo.task) {
        const short = shortWorkflowTaskName(currentTaskInfo.task);
        detail = currentTaskInfo.retrying
          ? `Retrying: ${short}`
          : `Current task: ${short}`;
      }
      return {
        ...row,
        detail,
        state,
        percent: stepPercent(state, Math.max(seen[row.id] || 0, state === 'done' ? row.expected : 0), row.expected),
        statusLabel
      };
    }
    const did = started.has(row.id);
    const localGeneration = row.kind === 'bootstrap' && !SIMULATION_EXTERNAL_STEP_IDS.has(row.id);
    let state = 'pending';
    if (running && did && row.id === currentId) state = 'running';
    else if (failed && did && row.id === currentId) state = 'failed';
    else if (did) state = 'done';
    // Local generation only — never promote Git / Hub / apply via PLAY RECAP alone.
    else if ((complete || playbookActive) && recap && localGeneration) {
      state = 'done';
    } else if (playbookActive && localGeneration && (complete || playbooksOnce || playbookExec !== 'idle')) {
      // Prior generation finished; keep Complete while playbooks run (session view).
      state = 'done';
    }
    // Workspace is complete once later generation stages have evidence.
    if (
      row.id === 'bs-workspace'
      && state === 'pending'
      && (started.has('bs-preflight') || started.has('bs-env') || started.has('bs-scaffold')
        || ((complete || playbookActive) && recap))
    ) {
      state = 'done';
    }
    const doneLabel = simulation ? SIMULATION_GENERATED_LABEL : 'Complete';
    let statusLabel = state === 'done'
      ? doneLabel
      : state === 'running'
        ? 'Running'
        : state === 'failed'
          ? 'Failed'
          : 'Pending';
    // Git without push evidence stays Pending. Authoritative session outcomes
    // (Complete / Skipped / Failed) are applied via applySessionGitOutcomeToRows —
    // never invent "Not verified" as a terminal status.
    if (
      row.id === 'bs-git'
      && state === 'pending'
      && (complete || failed || playbookActive)
      && !simulation
    ) {
      statusLabel = 'Pending';
    }
    let detail = row.detail;
    if (state === 'running' && currentTaskInfo.task && row.id === currentId) {
      const short = shortWorkflowTaskName(currentTaskInfo.task);
      detail = currentTaskInfo.retrying
        ? `Retrying: ${short}`
        : `Current task: ${short}`;
    }
    return {
      ...row,
      detail,
      state,
      percent: stepPercent(state, seen[row.id], row.expected),
      statusLabel
    };
  });

  // Failed run with no attributed stage: mark the playbook row or last started row.
  if (failed && !marked.some((row) => row.state === 'failed')) {
    const pbIdx = marked.findIndex((row) => row.id === 'bs-playbooks');
    if (pbIdx >= 0 && (playbookExec === 'failed' || playbooksOnce || started.has('bs-playbooks'))) {
      marked[pbIdx] = {
        ...marked[pbIdx],
        state: 'failed',
        percent: stepPercent('failed', seen['bs-playbooks'] || 1, marked[pbIdx].expected),
        statusLabel: 'Failed'
      };
    } else if (currentId) {
      const idx = marked.findIndex((row) => row.id === currentId);
      if (idx >= 0) {
        marked[idx] = {
          ...marked[idx],
          state: 'failed',
          percent: stepPercent('failed', seen[currentId] || 1, marked[idx].expected),
          statusLabel: 'Failed'
        };
      }
    }
  }

  return marked;
}

/** Rows that count toward workflow completion (excludes Simulation skips). */
export function workflowActiveRows(rows) {
  return (rows || []).filter((row) => row && row.state !== 'skipped');
}

/** Concise list of simulation-skipped step labels for summaries. */
export function simulationSkippedLabels(rows) {
  return (rows || [])
    .filter((row) => row && row.state === 'skipped')
    .map((row) => row.label)
    .filter(Boolean);
}
