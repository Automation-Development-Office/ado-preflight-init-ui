/**
 * Stable documentation IDs for Preflight Init UI controls.
 * Content lives in docs/preflight-user-guide/*.md — do not duplicate long prose here.
 * When adding a control: add an entry here, a matching <!-- help-id: ... --> section
 * in the guide, and keep tests/ui-help-coverage.test.mjs green.
 *
 * Prefer one help affordance per workspace/step/section — not per field.
 */

export const UI_HELP_ENTRIES = [
  // —— Toolbar ——
  {
    id: 'toolbar.download_json',
    label: 'Download JSON',
    locations: ['masthead', 'bootstrap-execution-actions'],
    doc: 'docs/preflight-user-guide/toolbar-and-json.md',
    summary: 'Masthead menu (order): With Secrets (primary full backup, confirms first), Without Secrets (redacted), or Ansible Vault encrypted (.vault.json).',
    ask: 'What does Download JSON do?'
  },
  {
    id: 'toolbar.download_scrubbed_json',
    label: 'Download JSON — Without Secrets',
    locations: ['masthead', 'bootstrap-execution-actions'],
    doc: 'docs/preflight-user-guide/toolbar-and-json.md',
    summary: 'Safe share export with [redacted] credentials. Cannot restore Git PAT into a fresh session alone — use With Secrets for a full backup.',
    ask: 'What is Download JSON Without Secrets?'
  },
  {
    id: 'toolbar.download_secrets_json',
    label: 'Download JSON — With Secrets',
    locations: ['masthead', 'bootstrap-execution-actions'],
    doc: 'docs/preflight-user-guide/toolbar-and-json.md',
    summary: 'Primary full backup including Git PAT and other credentials after confirmation. Filename ends with -secrets.json. Store securely.',
    ask: 'What is Download JSON With Secrets?'
  },
  {
    id: 'toolbar.download_encrypted_json',
    label: 'Download Encrypted JSON',
    locations: ['masthead', 'bootstrap-execution-actions'],
    doc: 'docs/preflight-user-guide/toolbar-and-json.md',
    summary: 'Ansible Vault encrypt of the full configuration (.vault.json). Reuses Step 1 Vault password when set; never displays it.',
    ask: 'What is Download Encrypted JSON?'
  },
  {
    id: 'toolbar.import_json',
    label: 'Import JSON',
    locations: ['masthead'],
    doc: 'docs/preflight-user-guide/toolbar-and-json.md',
    summary: 'Masthead menu: Import JSON (plaintext/redacted) or Import Encrypted JSON (always prompts for the file Vault password).',
    ask: 'What does Import JSON do?'
  },
  {
    id: 'toolbar.import_encrypted_json',
    label: 'Import Encrypted JSON',
    locations: ['masthead'],
    doc: 'docs/preflight-user-guide/toolbar-and-json.md',
    summary: 'Decrypts an ansible-vault Preflight file then runs the normal import pipeline. Always asks for the file password.',
    ask: 'What is Import Encrypted JSON?'
  },
  {
    id: 'toolbar.ado_assistant',
    label: 'ADO Assistant',
    locations: ['masthead'],
    doc: 'docs/preflight-user-guide/assistant.md',
    summary: 'Local documentation search over the Assistant knowledge bundle. Not a cloud language model.',
    ask: 'What is the ADO Assistant?'
  },

  // —— Wizard steps ——
  {
    id: 'wizard.overview',
    label: 'GET STARTED wizard',
    locations: ['sidebar', 'wizard'],
    doc: 'docs/preflight-user-guide/wizard.md',
    summary: 'Six-step path that builds one preflight JSON for UI and CLI bootstrap.',
    ask: 'How does the Preflight Init wizard work?'
  },
  {
    id: 'wizard.step1',
    label: 'Step 1 — Environment & Platform Selection',
    locations: ['wizard-step-1'],
    doc: 'docs/preflight-user-guide/wizard.md',
    summary: 'Environment name, domain, connectivity, platform checkboxes, and vault password.',
    ask: 'What do I configure on Step 1?'
  },
  {
    id: 'wizard.step2',
    label: 'Step 2 — Git configuration',
    locations: ['wizard-step-2'],
    doc: 'docs/preflight-user-guide/wizard.md',
    summary: 'Repository URL, credentials, auto-push, and Git tools for the bootstrap project.',
    ask: 'What do I configure on Step 2 Git?'
  },
  {
    id: 'wizard.step3',
    label: 'Step 3 — Platform Configuration',
    locations: ['wizard-step-3'],
    doc: 'docs/preflight-user-guide/wizard.md',
    summary: 'Per-platform connection tabs (AAP, OpenShift, and other selected platforms). Profiles live on Step 4.',
    ask: 'What do I configure on Step 3?'
  },
  {
    id: 'wizard.step4',
    label: 'Step 4 — Components & Profiles',
    locations: ['wizard-step-4'],
    doc: 'docs/preflight-user-guide/wizard.md',
    summary: 'Automation profiles plus searchable component catalog with Ready / Needs configuration / Not validated / Under Construction status.',
    ask: 'What do I do on Step 4 Components and Profiles?'
  },
  {
    id: 'wizard.step5',
    label: 'Step 5 — Review & Validate',
    locations: ['wizard-step-5'],
    doc: 'docs/preflight-user-guide/wizard.md',
    summary: 'Review effective selection and the Bootstrap execution plan (same flags as Step 6). Not using AAP hides Contoller details and shows Local / No AAP.',
    ask: 'What does Review and Generate do?'
  },
  {
    id: 'wizard.step6',
    label: 'Step 6 — Bootstrap Execution',
    locations: ['wizard-step-6', 'bootstrap-execution'],
    doc: 'docs/preflight-user-guide/wizard.md',
    summary: 'Live Run Bootstrap console, logs, flush, workflow preview, and optional local playbook runs.',
    ask: 'What happens on Bootstrap Execution?'
  },

  // —— Execution ——
  {
    id: 'execution.flush_workspace',
    label: 'Flush pod workspace',
    locations: ['bootstrap-execution-actions'],
    doc: 'docs/preflight-user-guide/bootstrap-execution.md',
    summary: 'Deletes the pod bootstrap clone. Does not delete remote Git or Contoller objects. Form values stay.',
    ask: 'What does Flush Workspace delete?'
  },
  {
    id: 'execution.flush_workspace_collections',
    label: 'Flush workspace + collections',
    locations: ['bootstrap-execution-actions'],
    doc: 'docs/preflight-user-guide/bootstrap-execution.md',
    summary: 'Same as flush, and also wipes /workspace/collections so the next bootstrap reinstalls collections.',
    ask: 'What does Flush workspace + collections delete?'
  },
  {
    id: 'execution.run_bootstrap',
    label: 'Run Bootstrap',
    locations: ['bootstrap-execution'],
    doc: 'docs/preflight-user-guide/wizard.md',
    summary: 'POST /api/bootstrap with the current payload. Generates automation on the pod; may push Git when auto-push is on.',
    ask: 'What happens when I click Run Bootstrap?'
  },
  {
    id: 'execution.simulation_mode',
    label: 'Simulation Mode',
    locations: ['bootstrap-execution'],
    doc: 'docs/preflight-user-guide/bootstrap-execution.md',
    summary:
      'Real local Ansible scaffolding in a disposable workspace. Blocks Contoller apply, Git push, Hub, and cluster changes. Not saved in exported JSON.',
    ask: 'What is Simulation Mode?'
  },
  {
    id: 'execution.workflow_preview',
    label: 'Workflow preview',
    locations: ['bootstrap-execution', 'git-tools'],
    doc: 'docs/preflight-user-guide/bootstrap-execution.md',
    summary: 'Shows expected Contoller/bootstrap workflow rows from the current form. Does not execute jobs.',
    ask: 'What is Workflow preview?'
  },
  {
    id: 'execution.run_selected_playbooks',
    label: 'Run selected playbooks',
    locations: ['bootstrap-execution'],
    doc: 'docs/preflight-user-guide/bootstrap-execution.md',
    summary: 'Not using AAP: run generated playbooks inside the pod after a successful Bootstrap.',
    ask: 'What does Run selected playbooks do?'
  },

  // —— Git ——
  {
    id: 'git.repository_url',
    label: 'Repository URL',
    locations: ['wizard-step-2'],
    doc: 'docs/preflight-user-guide/git-configuration.md',
    summary: 'Bootstrap clone and Contoller project SCM URL (aap.git_url).',
    ask: 'How do I configure Git?'
  },
  {
    id: 'git.auto_push',
    label: 'Automatically push generated automation to Git',
    locations: ['wizard-step-2-advanced'],
    doc: 'docs/preflight-user-guide/git-configuration.md',
    summary: 'Default off. When on, Run Bootstrap may commit/push unattended (experienced/pipeline). When off, review results after Run Bootstrap and push from your normal Git workflow. Off for Hub-only / standalone runs by design.',
    ask: 'What does auto-push to Git do?'
  },
  {
    id: 'git.review_publish',
    label: 'Git publish after Bootstrap',
    locations: ['documentation'],
    doc: 'docs/preflight-user-guide/git-integration.md',
    summary: 'Normal path: configure, validate, Run Bootstrap, then publish generated automation from your Git workflow or Contoller project sync. Staged Review & Publish UI was removed from Preflight Init.',
    ask: 'How do I publish generated automation to Git after Bootstrap?'
  },
  {
    id: 'git.integration.overview',
    label: 'Git Integration (scope)',
    locations: ['documentation'],
    doc: 'docs/preflight-user-guide/git-integration.md',
    summary: 'Git supports publishing ADO automation. Preflight is not a general-purpose Git client.',
    ask: 'What Git features does Preflight support?'
  },
  {
    id: 'git.specify_username',
    label: 'Specify Git username',
    locations: ['wizard-step-2'],
    doc: 'docs/preflight-user-guide/git-configuration.md',
    summary: 'Optional. When off, provider defaults apply (oauth2 / Bitbucket x-token-auth).',
    ask: 'When should I specify a Git username?'
  },
  {
    id: 'git.vars_only',
    label: 'Vars-only bootstrap',
    locations: ['wizard-step-2-advanced', 'wizard-step-3'],
    doc: 'docs/preflight-user-guide/git-configuration.md',
    summary: 'Updates generated vars without rewriting the full Contoller object set. Use when shared Contoller objects already exist.',
    ask: 'What does vars-only bootstrap do?'
  },
  {
    id: 'git.hub_only',
    label: 'Hub-only / standalone collection update',
    locations: ['wizard-step-3'],
    doc: 'docs/preflight-user-guide/git-configuration.md',
    summary: 'Publishes or refreshes the collection on Hub without a full Git-driven Contoller rewrite.',
    ask: 'What does Hub-only bootstrap do?'
  },
  {
    id: 'step1.automation_security',
    label: 'Automation Security (vault)',
    locations: ['wizard-step-1'],
    doc: 'docs/preflight-user-guide/git-configuration.md',
    summary: 'Ansible Vault password required for every bootstrap encrypt path.',
    ask: 'Where is the vault password configured?'
  },
  {
    id: 'git.tools.test_connection',
    label: 'Test Git Connection',
    locations: ['wizard-step-2'],
    doc: 'docs/preflight-user-guide/git-configuration.md',
    summary: 'Read-only /api/git/test (ls-remote). Verifies reachability and authentication. Never commits, pushes, or creates branches.',
    ask: 'What does Git Test Connection do?'
  },
  {
    id: 'git.tools.check_branch',
    label: 'Verify Branch',
    locations: ['wizard-step-2'],
    doc: 'docs/preflight-user-guide/git-configuration.md',
    summary: 'Read-only /api/git/verify-branch. Confirms the configured branch exists. Never creates or modifies branches.',
    ask: 'What does Git Verify Branch do?'
  },
  {
    id: 'git.tools.preview_output',
    label: 'Preview Output',
    locations: ['wizard-step-2'],
    doc: 'docs/preflight-user-guide/git-configuration.md',
    summary: 'Opens the same Workflow preview modal used on Bootstrap Execution.',
    ask: 'What does Git Preview Output do?'
  },
  {
    id: 'git.tools.diagnostics',
    label: 'Git Diagnostics',
    locations: ['wizard-step-2'],
    doc: 'docs/preflight-user-guide/git-configuration.md',
    summary: 'Client-side redacted summary of Git settings. Never prints token or password values.',
    ask: 'What does Git Diagnostics show?'
  },

  // —— Quick Actions ——
  {
    id: 'qa.install_openshift',
    label: 'Install OpenShift',
    locations: ['sidebar'],
    doc: 'docs/preflight-user-guide/install-openshift.md',
    summary: 'Sidebar shortcut: fill the Install OpenShift form, Save & Continue to Step 5 Review & Validate, then Step 6 Run Bootstrap. Same Bootstrap engine as the main wizard.',
    ask: 'What does Install OpenShift do?'
  },
  {
    id: 'qa.install_aap',
    label: 'Install AAP',
    locations: ['sidebar'],
    doc: 'docs/preflight-user-guide/install-aap.md',
    summary: 'Sidebar shortcut: fill Install AAP, Save & Continue to Step 5 focused recap, then Step 6 Run Bootstrap. Distinct from Configure AAP; same shared Bootstrap path.',
    ask: 'What does Install AAP run?'
  },
  {
    id: 'qa.configure_openshift',
    label: 'Configure OpenShift',
    locations: ['sidebar'],
    doc: 'docs/preflight-user-guide/configure-openshift.md',
    summary: 'Sidebar shortcut for day-2 OpenShift settings. Save & Continue → Step 5 Review & Validate → Step 6 Run Bootstrap.',
    ask: 'Walk me through configuring OpenShift.'
  },
  {
    id: 'qa.configure_aap',
    label: 'Configure AAP',
    locations: ['sidebar'],
    doc: 'docs/preflight-user-guide/configure-aap.md',
    summary: 'Sidebar shortcut for Contoller/Hub/Galaxy/auth forms. Save & Continue → Step 5 Review & Validate → Step 6 Run Bootstrap.',
    ask: 'What is the difference between Install AAP and Configure AAP?'
  },
  {
    id: 'qa.onboard_aap',
    label: 'Onboard to AAP',
    locations: ['sidebar'],
    doc: 'docs/preflight-user-guide/onboarding.md',
    summary: 'Tenant/org onboarding draft for an existing AAP. Generate is available for AAP onboard.',
    ask: 'Walk me through onboarding to AAP.'
  },
  {
    id: 'qa.onboard_openshift',
    label: 'Onboard to OpenShift',
    locations: ['sidebar'],
    doc: 'docs/preflight-user-guide/onboarding.md',
    summary: 'Under Construction — draft intent only. Generate Automation is not wired yet.',
    ask: 'What does Onboard to OpenShift do?',
    implemented: false
  },
  {
    id: 'qa.onboard_satellite',
    label: 'Onboard to Satellite',
    locations: ['sidebar'],
    doc: 'docs/preflight-user-guide/onboarding.md',
    summary: 'Under Construction — draft intent only. Generate Automation is not wired yet.',
    ask: 'What does Onboard to Satellite do?',
    implemented: false
  },

  // —— Support ——
  {
    id: 'support.run_history',
    label: 'Run History',
    locations: ['sidebar', 'support'],
    doc: 'docs/preflight-user-guide/bootstrap-execution.md',
    summary: 'AAP-style jobs table of retained Bootstrap and playbook runs with logs, events, redacted config, and results on this container filesystem.',
    ask: 'What does Run History show?'
  },
  {
    id: 'support.documentation',
    label: 'Documentation',
    locations: ['sidebar', 'support'],
    doc: 'docs/preflight-user-guide/README.md',
    summary: 'Opens the Documentation workspace over the same local knowledge bundle as the Assistant.',
    ask: 'How do I use the Documentation workspace?'
  },
  {
    id: 'support.ado_product_roadmap',
    label: 'ADO Product Roadmap',
    locations: ['documentation', 'support'],
    doc: 'docs/preflight-user-guide/ado-product-roadmap.md',
    summary: 'Code-grounded roadmap: Preflight stability first, then component reliability, STIG, Virt networking; ACM deployment outputs are Tabled.',
    ask: 'What is on the ADO Product Roadmap?'
  },
  {
    id: 'support.ado_roadmap_gap_analysis',
    label: 'ADO Roadmap gap analysis',
    locations: ['documentation', 'support'],
    doc: 'docs/preflight-user-guide/ado-roadmap-gap-analysis.md',
    summary: 'Compares roadmap phases to existing infra.ado roles and Preflight UI — role presence is not completion.',
    ask: 'What are the gaps between the ADO roadmap and current code?'
  },

  // —— Deploy / OpenShift fields ——
  {
    id: 'deploy.preflight_ui',
    label: 'Deploy preflight UI to OpenShift',
    locations: ['configure-openshift', 'install-openshift-tools'],
    doc: 'docs/preflight-user-guide/configure-openshift.md',
    summary: 'Applies the preflight UI Deployment/Route to the cluster using the configured OpenShift API.',
    ask: 'What does Deploy preflight UI to OpenShift do?'
  },
  {
    id: 'openshift.api_host',
    label: 'OpenShift API Host',
    locations: ['wizard-step-3'],
    doc: 'docs/preflight-user-guide/configure-openshift.md',
    summary: 'Cluster API URL used for connection tests and generated OpenShift automation auth.',
    ask: 'What is the OpenShift API Host used for in Preflight?'
  },
  {
    id: 'openshift.apps_domain',
    label: 'OpenShift Apps Domain',
    locations: ['wizard-step-3'],
    doc: 'docs/preflight-user-guide/configure-openshift.md',
    summary: 'Autofills routed app hostnames as prefix.apps_domain unless you override a field manually.',
    ask: 'How does the OpenShift apps domain fill component hostnames?'
  },
  {
    id: 'openshift.token',
    label: 'OpenShift API Token',
    locations: ['wizard-step-3'],
    doc: 'docs/preflight-user-guide/configure-openshift.md',
    summary: 'Bearer token for OpenShift API calls. Required when OpenShift automation or install paths need the cluster.',
    ask: 'What OpenShift API token does Preflight need?'
  },
  {
    id: 'openshift.skip_tls',
    label: 'OpenShift TLS Certificate Verification',
    locations: ['wizard-step-3'],
    doc: 'docs/preflight-user-guide/configure-openshift.md',
    summary: 'Per-connection Skip TLS for the OpenShift API. Global apply-to-all is Under Construction.',
    ask: 'When should I skip OpenShift TLS certificate verification?'
  },

  // —— Components / readiness ——
  {
    id: 'components.overview',
    label: 'Components and profiles',
    locations: ['wizard-step-4'],
    doc: 'docs/preflight-user-guide/components.md',
    summary: 'Platform and app selections that drive generated playbooks, job templates, and workflows.',
    ask: 'How do component selections affect bootstrap?'
  },
  {
    id: 'components.readiness',
    label: 'Component readiness status',
    locations: ['wizard-step-4', 'wizard-step-5'],
    doc: 'docs/preflight-user-guide/components.md',
    summary: 'Ready means required fields passed a validator. Not validated means the UI cannot certify readiness — the component can still be used.',
    ask: 'What does readiness status mean for Ready Needs configuration and Not validated?'
  },
  {
    id: 'component.acm',
    label: 'Advanced Cluster Management (ACM)',
    locations: ['wizard-step-4', 'components'],
    doc: 'docs/preflight-user-guide/components.md',
    summary: 'Selects ACM install automation. Observability needs S3 settings; policy mode validation is still incomplete.',
    ask: 'What happens when I select ACM?'
  },
  {
    id: 'component.grafana',
    label: 'Grafana',
    locations: ['wizard-step-4', 'components'],
    doc: 'docs/preflight-user-guide/components.md',
    summary: 'Selects Grafana install/configure automation (infra.ado.install_grafana). Admin password is required for Ready.',
    ask: 'What happens when I select Grafana?'
  },
  {
    id: 'component.rhbk',
    label: 'RHBK (Keycloak)',
    locations: ['wizard-step-4', 'components'],
    doc: 'docs/preflight-user-guide/components.md',
    summary: 'Selects Red Hat Build of Keycloak automation (infra.ado.install_rhbk). Admin password is required for Ready.',
    ask: 'What happens when I select RHBK?'
  },
  {
    id: 'component.cert_manager',
    label: 'cert-manager',
    locations: ['wizard-step-4', 'components'],
    doc: 'docs/preflight-user-guide/components.md',
    summary: 'Deploys cert-manager. Optional issuer (IdM ACME, AWS PCA, custom). Router wildcard uses Default Ingress Cert.',
    ask: 'What happens when I select cert-manager?'
  },
  {
    id: 'component.update_default_ingress',
    label: 'Configure Default Ingress Certificate',
    locations: ['wizard-step-4', 'components', 'configure-openshift'],
    doc: 'docs/preflight-user-guide/components.md',
    summary: 'Replaces OpenShift default IngressController TLS via ocp_default_ingress_cert. PEMs under cert_manager config. Cluster change runs with the Contoller JT after publish/sync — not during Generate Only.',
    ask: 'What will ADO Bootstrap do for Configure Default Ingress Certificate with the current selections?'
  },
  {
    id: 'component.storage_class',
    label: 'Storage class / NFS CSI',
    locations: ['wizard-step-4', 'components', 'configure-openshift'],
    doc: 'docs/preflight-user-guide/components.md',
    summary: 'Installs NFS CSI (ocp_nfs_storage) and/or Synology iSCSI from the Storage class option.',
    ask: 'What will ADO Bootstrap do for NFS CSI StorageClass with the current selections?'
  },
  {
    id: 'component.gitlab',
    label: 'GitLab',
    locations: ['wizard-step-4', 'components'],
    doc: 'docs/preflight-user-guide/components.md',
    summary: 'Selects GitLab automation (infra.ado.install_gitlab). Root/admin password is required for Ready.',
    ask: 'What happens when I select GitLab?'
  },

  // —— Under Construction features ——
  {
    id: 'feature.catalog_subscriptions',
    label: 'Generate Catalog Subscriptions',
    locations: ['configure-openshift'],
    doc: 'docs/preflight-user-guide/configure-openshift.md',
    summary: 'Under Construction — discover PackageManifests works; generating Subscriptions is not wired yet.',
    ask: 'What does Generate Catalog Subscriptions do?',
    implemented: false
  },
  {
    id: 'feature.tls_apply_all',
    label: 'Global TLS apply to all connections',
    locations: ['wizard-step-1'],
    doc: 'docs/preflight-user-guide/wizard.md',
    summary: 'Under Construction — preference overview only; does not mutate per-connection Skip TLS yet.',
    ask: 'What does Apply TLS to all connections do?',
    implemented: false
  },
  {
    id: 'feature.run_history_archive',
    label: 'Run History archive',
    locations: ['support'],
    doc: 'docs/preflight-user-guide/bootstrap-execution.md',
    summary: 'In-container filesystem archive (default 10 runs) under /var/lib/ado-preflight/history with search, filters, and per-run detail tabs. Resets if the container is recreated.',
    ask: 'How does Run History retention work?',
    implemented: true
  }
];

export function uiHelpById(id) {
  return UI_HELP_ENTRIES.find(entry => entry.id === id) || null;
}

export function uiHelpAsk(id) {
  return uiHelpById(id)?.ask || '';
}

export function uiHelpSummary(id) {
  const entry = uiHelpById(id);
  return entry?.summary || entry?.ask || '';
}

export function uiHelpDocPath(id) {
  const entry = uiHelpById(id);
  return entry ? `ado-preflight-ui/${entry.doc}` : '';
}

/** Map wizard step id → help registry id. */
export function wizardStepHelpId(stepId) {
  const map = {
    setup: 'wizard.step1',
    path: 'wizard.step2',
    platforms: 'wizard.step3',
    configure: 'wizard.step4',
    review: 'wizard.step5',
    execution: 'wizard.step6'
  };
  return map[stepId] || 'wizard.overview';
}

/** Map Quick Action / support workspace → help registry id. */
export function workspaceHelpId(quickAction, supportWorkspace) {
  if (supportWorkspace === 'run-history') return 'support.run_history';
  if (supportWorkspace === 'documentation') return 'support.documentation';
  const map = {
    'install-openshift': 'qa.install_openshift',
    'install-aap': 'qa.install_aap',
    'configure-openshift': 'qa.configure_openshift',
    'configure-aap': 'qa.configure_aap',
    'onboard-aap': 'qa.onboard_aap',
    'onboard-openshift': 'qa.onboard_openshift',
    'onboard-satellite': 'qa.onboard_satellite'
  };
  return map[quickAction] || '';
}
