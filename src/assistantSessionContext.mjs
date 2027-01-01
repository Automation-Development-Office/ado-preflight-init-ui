/**
 * Redacted live Preflight session context for the offline Assistant.
 * Separates: what is selected | what Bootstrap will do | how docs describe it.
 * Never includes tokens, passwords, private keys, or PEM bodies.
 */

import { displayName } from './displayNames.mjs';
import {
  PLATFORM_GROUPS,
  liveSelectedApps,
  liveSelectedOptions,
  reconcileLiveComponentSelection
} from './effectiveSelection.mjs';
import { buildBootstrapExecutionPlan, resolveLiveBootstrapFlags } from './bootstrapExecutionPlan.mjs';
import { componentReadiness } from './componentReadiness.mjs';
import { hasConfiguredSecret } from './preflightSecrets.mjs';
import { currentExecutionLines, isPartOfCurrentExecution } from './assistantCurrentExecution.mjs';

const SECRET_KEY_RE = /password|token|secret|private_key|ssh_key|pull_secret|kubeconfig|oauth|api_key|manifest|_base64|tls_crt|tls_key|ca_crt|ingress_tls|ingress_ca|pem/i;

/** Known component → ADO role / playbook facts (verified in collection seeds). */
export const COMPONENT_IMPLEMENTATION = {
  update_default_ingress: {
    label: 'Configure Default Ingress Certificate',
    role: 'infra.automation_development_office.ocp_default_ingress_cert',
    playbook: 'playbooks/cert-manager/ado-update-default-ingress-cert-bootstrap.yml',
    jobTemplate: 'ado-openshift-update-default-ingress-cert-bootstrap',
    workflow: 'ado-cert-manager-workflow-bootstrap',
    docs: [
      'infra.automation_development_office/roles/ocp_default_ingress_cert/README.md',
      'ado-preflight-ui/docs/preflight-user-guide/components.md'
    ],
    changes: [
      'Replaces the OpenShift default IngressController TLS certificate (router wildcard for *.apps.<domain>)',
      'Optionally trusts the issuing CA cluster-wide via Proxy/cluster trustedCA when trust_ca_clusterwide is enabled'
    ],
    requiredFields: [
      'component_config.cert_manager.ingress_tls_crt (PEM present)',
      'component_config.cert_manager.ingress_tls_key (PEM present)',
      'component_config.cert_manager.ingress_ca_crt when trust CA cluster-wide is on'
    ],
    verify: [
      'Open an *.apps.<domain> route and confirm the presented certificate matches the uploaded wildcard',
      'If trust CA was enabled, confirm Proxy/cluster trustedCA references the ConfigMap created by the role'
    ]
  },
  storage_class: {
    label: 'Storage class (NFS CSI / iSCSI)',
    role: 'infra.automation_development_office.ocp_nfs_storage',
    playbook: 'playbooks/openshift/ado-install-nfs-csi-bootstrap.yml',
    docs: [
      'infra.automation_development_office/roles/ocp_nfs_storage/README.md',
      'ado-preflight-ui/docs/preflight-user-guide/configure-openshift.md'
    ],
    changes: [
      'Installs NFS CSI driver / StorageClass when NFS CSI is enabled under Storage class',
      'Synology iSCSI is a sibling toggle under the same option'
    ],
    requiredFields: [
      'nfs_server and nfs_share when NFS CSI is enabled'
    ],
    verify: [
      'oc get storageclass (or console) shows the configured NFS/iSCSI StorageClass'
    ]
  },
  nfs_csi: {
    label: 'NFS CSI',
    role: 'infra.automation_development_office.ocp_nfs_storage',
    playbook: 'playbooks/openshift/ado-install-nfs-csi-bootstrap.yml',
    docs: ['infra.automation_development_office/roles/ocp_nfs_storage/README.md'],
    changes: ['Installs NFS CSI driver and StorageClass from Preflight Storage class → NFS CSI settings'],
    requiredFields: ['nfs_server', 'nfs_share'],
    verify: ['StorageClass exists and apps can bind PVCs']
  },
  cert_manager: {
    label: 'cert-manager',
    role: 'infra.automation_development_office.ocp_cert_manager',
    playbook: 'playbooks/cert-manager/ado-install-cert-manager-bootstrap.yml',
    docs: [
      'infra.automation_development_office/roles/ocp_cert_manager/README.md',
      'ado-preflight-ui/docs/preflight-user-guide/components.md'
    ],
    changes: [
      'Deploys cert-manager operator',
      'Optional issuer configuration (IdM ACME, AWS PCA, or custom PEMs)'
    ],
    requiredFields: ['Issuer-specific fields only when an issuer option is selected'],
    verify: ['cert-manager pods Running; optional ClusterIssuer Ready']
  },
  grafana: {
    label: 'Grafana',
    role: 'infra.automation_development_office.install_grafana',
    docs: ['ado-preflight-ui/docs/preflight-user-guide/components.md'],
    changes: ['Generates Grafana install/configure automation and Controller JT/workflow nodes when Using AAP'],
    requiredFields: ['admin password'],
    verify: ['Grafana route responds; admin login works']
  }
};

function list(value) {
  return Array.isArray(value) ? value.filter(Boolean) : [];
}

function redactConfigSummary(cfg = {}) {
  if (!cfg || typeof cfg !== 'object') return {};
  const out = {};
  Object.entries(cfg).forEach(([key, value]) => {
    if (SECRET_KEY_RE.test(key)) {
      out[key] = hasConfiguredSecret(typeof value === 'string' ? value : '')
        || (typeof value === 'string' && value.trim().length > 0)
        ? '(set)'
        : '(empty)';
      return;
    }
    if (value == null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      out[key] = value;
    }
  });
  return out;
}

function detectExecutionMode(payload = {}, {
  simulationMode = false,
  generateOnly = false,
  lastBootstrapResult = null
} = {}) {
  if (simulationMode || payload.simulation === true) {
    return {
      id: 'simulation',
      label: 'Simulation — Local Generation Only',
      generates: true,
      appliesController: false,
      pushesGit: false,
      runsClusterPlaybooks: false
    };
  }
  const lastMode = String(lastBootstrapResult?.mode || '').toLowerCase();
  if (
    generateOnly
    || payload.generate_only === true
    || lastMode === 'generate_only'
  ) {
    return {
      id: 'generate_only',
      label: 'Generate Only',
      generates: true,
      appliesController: false,
      pushesGit: false,
      runsClusterPlaybooks: false
    };
  }
  const flags = resolveLiveBootstrapFlags(payload);
  return {
    id: 'live',
    label: flags.hubUpdateCollectionOnly
      ? 'Live Bootstrap (AAP tabs only)'
      : (flags.configureAap ? 'Live Bootstrap (Using AAP)' : 'Live Bootstrap (Not using AAP / limited apply)'),
    generates: flags.generate_playbooks,
    appliesController: flags.apply_aap_configs || flags.bootstrap_apply_aap_configs,
    pushesGit: flags.autoGitPush,
    runsClusterPlaybooks: false // JT launch is separate Controller/user action after sync
  };
}

/**
 * Build a secret-free session snapshot for Assistant ranking and answers.
 */
export function buildAssistantSessionContext({
  data = {},
  initStep = '',
  bootstrapStatus = 'idle',
  lastBootstrapResult = null,
  simulationMode = false,
  generateOnly = false,
  focusComponent = '',
  currentExecution = undefined,
  preferredOperation = '',
  installOpenShift = null
} = {}) {
  const live = reconcileLiveComponentSelection(data);
  const apps = liveSelectedApps(live);
  const options = liveSelectedOptions(live).map((o) => o.id);
  const selected = [...new Set([...apps, ...options])];
  const platforms = PLATFORM_GROUPS.filter((group) => {
    const groupApps = list(live.component_apps?.[group]);
    const groupOpts = list(live.component_options?.[group]);
    return groupApps.length > 0 || groupOpts.length > 0;
  });

  const readiness = {};
  selected.forEach((id) => {
    readiness[id] = componentReadiness(id, live, { selected: true });
  });

  const plan = buildBootstrapExecutionPlan(live);
  const mode = detectExecutionMode(live, {
    simulationMode,
    generateOnly,
    lastBootstrapResult
  });
  const focus = String(focusComponent || '').trim();
  // When Generate Only / Simulation is active, do not quote live apply flags as if they run now.
  let executionPlanLines = plan.lines || [];
  if (!mode.appliesController) {
    executionPlanLines = executionPlanLines.map((line) => {
      if (/^Resolved flags:/.test(line)) {
        return line
          .replace(/bootstrap_apply_aap_configs=true/g, 'bootstrap_apply_aap_configs=false (forced by Generate Only/Simulation)')
          .replace(/bootstrap_apply_aap_configs=false/g, 'bootstrap_apply_aap_configs=false');
      }
      if (/generate \+ apply\)/.test(line)) {
        return line.replace(/generate \+ apply\)/g, 'generate only — Controller apply skipped this run)');
      }
      if (/^Bootstrap scope: Full ADO Bootstrap/.test(line)) {
        return `${line} — Controller apply skipped this run (${mode.label})`;
      }
      return line;
    });
    executionPlanLines = [
      `Active console mode: ${mode.label} (artifacts only; no Controller apply / Git push this run)`,
      ...executionPlanLines
    ];
  }

  const componentConfigs = {};
  selected.forEach((id) => {
    const cfgKey = id === 'update_default_ingress' ? 'cert_manager' : id;
    if (live.component_config?.[cfgKey]) {
      componentConfigs[id] = redactConfigSummary(live.component_config[cfgKey]);
    }
  });

  return {
    wizardStep: initStep || '',
    environment: String(live.environment || '').trim() || '(unset)',
    domain: String(live.domain || '').trim() || '(unset)',
    platforms,
    selectedComponents: selected.map((id) => ({
      id,
      label: displayName(id) || id
    })),
    focusComponent: focus,
    focusLabel: focus ? (displayName(focus) || focus) : '',
    readiness,
    componentConfigs,
    openshiftApiHost: String(live.openshift?.api_host || '').trim()
      ? '(set)'
      : '(empty)',
    openshiftAppsDomain: String(live.openshift?.apps_domain || '').trim() || '(empty)',
    aapEnabled: live.aap?.enabled !== false,
    vaultPasswordSet: hasConfiguredSecret(live.aap?.vault_password),
    aapAuthSet: hasConfiguredSecret(live.aap?.oauth_token)
      || hasConfiguredSecret(live.aap?.admin_password),
    gitTokenSet: hasConfiguredSecret(live.git?.token),
    gitAutoPush: live.git?.auto_push === true,
    executionMode: mode,
    preferredOperation: String(preferredOperation || '').trim(),
    // Install OpenShift stage hint only — never kubeconfig contents or credentials.
    installOpenShift: installOpenShift && typeof installOpenShift === 'object'
      ? {
        stage: String(installOpenShift.stage || '').slice(0, 80),
        stateLabel: String(installOpenShift.stateLabel || '').slice(0, 80),
        installationId: String(installOpenShift.installationId || '').slice(0, 80),
        release: String(installOpenShift.release || '').slice(0, 40),
        clusterName: String(installOpenShift.clusterName || '').slice(0, 80)
      }
      : null,
    // What Step 6 presents (server-reviewed plan or Step 6 plan). Null for callers that have none.
    ...(currentExecution !== undefined ? { currentExecution } : {}),
    executionPlanLines,
    bootstrapStatus: bootstrapStatus || 'idle',
    lastResultStatus: lastBootstrapResult?.status || '',
    lastResultError: String(lastBootstrapResult?.error || '').slice(0, 400)
  };
}

function matchFocusedComponent(question, session) {
  const q = String(question || '').toLowerCase();
  if (session?.focusComponent) return session.focusComponent;
  const ids = (session?.selectedComponents || []).map((c) => c.id);
  const aliases = {
    update_default_ingress: ['ingress', 'ingress certificate', 'default ingress', 'router cert', 'wildcard'],
    nfs_csi: ['nfs', 'nfs csi', 'nfs-csi', 'storage class'],
    storage_class: ['storage class', 'nfs', 'iscsi'],
    cert_manager: ['cert-manager', 'cert manager'],
    grafana: ['grafana']
  };
  for (const id of ids) {
    const words = aliases[id] || [id.replace(/_/g, ' '), displayName(id).toLowerCase()];
    if (words.some((w) => w && q.includes(w))) return id;
  }
  // Explicit ask about a known component even if not selected
  for (const [id, words] of Object.entries(aliases)) {
    if (words.some((w) => q.includes(w)) && /bootstrap|will|do|current|select|configure|certificate/.test(q)) {
      return id;
    }
  }
  return '';
}

/**
 * What the person is asking for. A focused component only says WHICH component the question
 * is about (so retrieval ranks its page first); it never decides WHAT is being asked.
 *
 *  - field_help   one form field: answered from the component's field reference
 *  - plan         what Bootstrap will do for the current selection: live-session answer
 *  - session_fact credentials / redaction / execution-mode facts about this session
 *  - docs         everything else: normal documentation retrieval
 */
export const ASSISTANT_INTENT = Object.freeze({
  FIELD_HELP: 'field_help',
  PLAN: 'plan',
  SESSION_FACT: 'session_fact',
  DOCS: 'docs'
});

const QUOTE = '["\u201c\u201d\u2018\u2019\']';
// The seed built by componentHelp.mjs fieldHelpEntry(), plus the natural variants of it.
const FIELD_HELP_RE = new RegExp(
  `^\\s*(?:what does|what is|explain)\\s+the\\s+${QUOTE}.+${QUOTE}\\s+field\\b`
  + '|^\\s*what does this field do\\b',
  'i'
);

const PLAN_PATTERNS = [
  /what will (ado )?bootstrap do/,
  /what happens (for|with|when)/,
  /with the current (selection|selections|config)/,
  /for the current (preflight )?(selection|selections)/,
  /for (configure |the )?default ingress/,
  /explain (the )?(component|selection|configure)/,
  /required configuration.*bootstrap generates/
];

const SESSION_FACT_RE = /current selection|step 5|execution plan|generate only|controller apply|redacted|\[redacted\]|credential|vault password|git token|aap (auth|oauth|password)/;

export function classifyAssistantIntent(question) {
  const raw = String(question || '');
  if (FIELD_HELP_RE.test(raw)) return ASSISTANT_INTENT.FIELD_HELP;
  const q = raw.toLowerCase();
  if (PLAN_PATTERNS.some((re) => re.test(q))) return ASSISTANT_INTENT.PLAN;
  if (SESSION_FACT_RE.test(q)) return ASSISTANT_INTENT.SESSION_FACT;
  return ASSISTANT_INTENT.DOCS;
}

export const isFieldHelpQuestion = (question) => classifyAssistantIntent(question) === ASSISTANT_INTENT.FIELD_HELP;

// ---------------------------------------------------------------------------
// OpenShift Virtualization and ACM Multicluster Observability.
// The explanation lives in a ### subsection of both component pages; only the
// question matching lives here.
// ---------------------------------------------------------------------------
export const OBSERVABILITY_SECTION = 'Multicluster Observability and ACM';

const ACM_WORD = /\bacm\b|advanced cluster management/;
const VIRT_WORD = /\b(virtualization|virt|kubevirt|cnv|ocp_virtualization)\b/;

/** True for questions about the automatic ACM dependency of OpenShift Virtualization. */
export function isObservabilityDependencyQuestion(question, session = null) {
  const q = String(question || '').toLowerCase();
  if (isFieldHelpQuestion(q)) return false;
  if (/roadmap|autoshift|grafana|uninstall|\babsent\b|stuck/.test(q)) return false;
  const acm = ACM_WORD.test(q);
  const virt = VIRT_WORD.test(q);
  if (/fleet[ -]virt(ualization)?[ -](metrics|overview|monitoring)/.test(q)) return true;
  if (/multi[ -]?cluster[ -]?observability|observability_enabled/.test(q)) return true;
  if (/\bobservability\b/.test(q) && (acm || virt)) return true;
  if (acm && virt) return true;
  if (acm && /\b(auto[ -]?(matic(ally)?|select\w*|check\w*|add\w*|enabl\w*)|by itself|on its own)\b/.test(q)) return true;
  if (acm && /\bwhy\b/.test(q) && /\b(selected|checked|added|included|generated|enabled)\b/.test(q)) return true;
  if (virt && /\bs3\b|object storage|\bthanos\b/.test(q)) return true;
  if (/\b(two|2|extra|additional|another|second|multiple|more)\b.{0,30}\b(playbooks?|job templates?)\b/.test(q)) {
    if (virt) return true;
    // "Why are there two playbooks?" from someone who has both components selected.
    const selected = (session?.selectedComponents || []).map((c) => c.id);
    return selected.includes('acm') && selected.includes('ocp_virtualization');
  }
  return false;
}

/** { doc, title, body } for the Observability subsection of a component page, or null. */
export function observabilitySection(documents, componentId = 'ocp_virtualization') {
  const doc = (documents || []).find((item) => String(item.path || '').endsWith(`/docs/components/${componentId}.md`));
  if (!doc) return null;
  const marker = `\n### ${OBSERVABILITY_SECTION}\n`;
  const text = String(doc.text || '');
  const start = text.indexOf(marker);
  if (start < 0) return null;
  const body = text.slice(start + marker.length)
    .split(/\n#{2,3} |\n<!-- generated:/)[0]
    .trim();
  return body ? { doc, title: OBSERVABILITY_SECTION, body } : null;
}

/**
 * Structured contextual answer from live session + known implementation facts.
 * Returns null when the question is not about the current selection/plan.
 */
export function buildContextualAssistantAnswer(question, session, documents = []) {
  if (!session) return null;
  const q = String(question || '').trim();
  if (!q) return null;
  // Intent decides. Focus only picks the component the plan/session answer is about.
  const intent = classifyAssistantIntent(q);
  if (intent === ASSISTANT_INTENT.FIELD_HELP || intent === ASSISTANT_INTENT.DOCS) return null;

  const focus = matchFocusedComponent(q, session);

  const impl = focus ? COMPONENT_IMPLEMENTATION[focus] : null;
  const selected = session.selectedComponents || [];
  const readiness = focus ? session.readiness?.[focus] : null;
  const cfg = focus ? session.componentConfigs?.[focus] : null;
  const mode = session.executionMode || {};

  const selectedLines = [
    `Environment: ${session.environment}`,
    `Wizard step: ${session.wizardStep || '(unknown)'}`,
    `Platforms: ${session.platforms?.length ? session.platforms.join(', ') : '(none)'}`,
    `Selected automation: ${
      selected.length
        ? selected.map((c) => c.label || c.id).join(', ')
        : '(none)'
    }`,
    focus ? `Focus component: ${session.focusLabel || displayName(focus) || focus}` : '',
    `OpenShift API: ${session.openshiftApiHost}; apps domain: ${session.openshiftAppsDomain}`,
    `Using AAP: ${session.aapEnabled ? 'yes' : 'no'}; vault password: ${session.vaultPasswordSet ? 'set' : 'missing'}; AAP auth: ${session.aapAuthSet ? 'set' : 'missing'}; Git token: ${session.gitTokenSet ? 'set' : 'missing'}`
  ].filter(Boolean);

  if (cfg && Object.keys(cfg).length) {
    const bits = Object.entries(cfg)
      .filter(([, v]) => v !== '' && v != null)
      .slice(0, 8)
      .map(([k, v]) => `\`${k}=${v}\``);
    if (bits.length) selectedLines.push(`Config summary (secrets redacted): ${bits.join('; ')}`);
  }
  if (readiness) {
    selectedLines.push(
      `Readiness: ${readiness.label || readiness.status}`
      + (readiness.missing?.length ? ` — missing: ${readiness.missing.join(', ')}` : '')
    );
  }

  const willDo = [
    `Execution mode: ${mode.label || 'Live Bootstrap'}`,
    `Generates playbooks/group_vars: ${mode.generates ? 'yes' : 'no'}`,
    `Applies Controller objects this run: ${mode.appliesController ? 'yes' : 'no'}`,
    `Git auto-push this run: ${mode.pushesGit ? 'yes' : 'no'}`,
    'Cluster/component playbooks run later via Controller JT/workflow (or local Run selected playbooks when Not using AAP) — Bootstrap itself scaffolds and optionally applies Controller objects.'
  ];

  // The current execution is what Step 6 presents. It is never derived again from the saved selection.
  const execution = session.currentExecution || null;
  const hasExecutionContext = session.currentExecution !== undefined;
  const implLines = [];
  const observability = intent === ASSISTANT_INTENT.PLAN && ['acm', 'ocp_virtualization'].includes(focus)
    ? observabilitySection(documents, focus)
    : null;
  if (impl) {
    implLines.push(`ADO role: ${impl.role}`);
    if (impl.playbook) implLines.push(`Bootstrap playbook seed: ${impl.playbook}`);
    if (impl.jobTemplate) implLines.push(`Controller job template seed: ${impl.jobTemplate}`);
    (impl.changes || []).forEach((line) => implLines.push(line));
  } else if (focus && !observability) {
    implLines.push(
      `No curated implementation card for "${focus}" yet. Use the matched documentation sources below; do not invent role names.`
    );
  }

  if (hasExecutionContext) {
    currentExecutionLines(execution).forEach((line) => willDo.push(line));
    if (focus) {
      const label = session.focusLabel || displayName(focus) || focus;
      const inRun = isPartOfCurrentExecution(execution, focus);
      willDo.push(
        inRun === true
          ? `Component information — ${label}: part of the current execution.`
          : inRun === false
            ? `Component information — ${label}: documentation only. It is not part of the current execution.`
            : `Component information — ${label}: documentation only. Whether it is part of a run cannot be confirmed (current execution unavailable).`
      );
      implLines.forEach((line) => willDo.push(`  ${line}`));
    }
  } else {
    implLines.forEach((line) => willDo.push(line));
    if (session.executionPlanLines?.length) {
      willDo.push('Step 5 execution plan (live selection):');
      session.executionPlanLines.slice(0, 12).forEach((line) => willDo.push(`- ${line}`));
    }
  }

  const howItWorks = [];
  if (impl?.docs?.length) {
    howItWorks.push(`Primary docs: ${impl.docs.join('; ')}`);
  }
  if (impl?.requiredFields?.length) {
    howItWorks.push(`Required fields: ${impl.requiredFields.join('; ')}`);
  }
  if (impl?.verify?.length) {
    howItWorks.push(`After execution, verify: ${impl.verify.join('; ')}`);
  }
  if (/generate only|controller apply|simulation/i.test(q)) {
    howItWorks.push(
      'Generate Only / Simulation produce artifacts without Controller apply or Git push. Live Using AAP Bootstrap still applies Controller objects even when auto_push is off. Component cluster changes happen when Controller jobs (or local playbooks) run after publish/sync.'
    );
  }
  if (/redacted|\[redacted\]|import.*secret|git.*token/i.test(q)) {
    howItWorks.push(
      'Redacted JSON imports clear placeholders like [redacted]; they never become live credentials. Paste real tokens before Test Connection or Bootstrap.'
    );
  }
  if (session.bootstrapStatus && session.bootstrapStatus !== 'idle') {
    howItWorks.push(`Latest Bootstrap status: ${session.bootstrapStatus}${session.lastResultError ? ` — ${session.lastResultError}` : ''}`);
  }

  const docHits = [];
  const needles = new Set([
    focus,
    impl?.role,
    ...(impl?.docs || [])
  ].filter(Boolean).map((s) => String(s).toLowerCase()));
  (documents || []).forEach((doc) => {
    const path = String(doc.path || '').toLowerCase();
    if ([...needles].some((n) => n && path.includes(n.replace(/^infra\.automation_development_office\//, '')))) {
      docHits.push(doc);
    }
  });
  if (observability) {
    const cited = docHits.indexOf(observability.doc);
    if (cited >= 0) docHits.splice(cited, 1);
    docHits.unshift(observability.doc);
  }
  if (impl?.role) {
    const roleShort = impl.role.split('.').pop();
    (documents || []).forEach((doc) => {
      if (String(doc.path || '').toLowerCase().includes(`/roles/${roleShort}/readme.md`)) {
        if (!docHits.includes(doc)) docHits.unshift(doc);
      }
    });
  }

  const answer = [
    '## What is selected (live Preflight session)',
    ...selectedLines.map((l) => `- ${l}`),
    '',
    '## What Bootstrap will do (execution plan + ADO implementation)',
    ...willDo.map((l) => (l.startsWith('-') ? l : `- ${l}`)),
    '',
    '## How it works (local ADO documentation)',
    ...(howItWorks.length
      ? howItWorks.map((l) => `- ${l}`)
      : observability ? [] : ['- Open the cited role README / Preflight user guide for variables and examples.']),
    ...(observability ? ['', `### ${observability.title}`, observability.body] : []),
    '',
    'This answer combines your current form selection with local ADO docs. It is not a language model and does not invent unsupported operations.'
  ].join('\n');

  return {
    kind: 'documented',
    topic: focus || 'session-context',
    answer,
    documents: docHits.slice(0, 3),
    commands: [],
    contextual: true
  };
}

/** Boost retrieval needles from the live selection. */
export function sessionRetrievalNeedles(session) {
  const needles = new Set();
  (session?.selectedComponents || []).forEach((c) => {
    needles.add(String(c.id || '').toLowerCase());
    needles.add(String(c.label || '').toLowerCase());
    const impl = COMPONENT_IMPLEMENTATION[c.id];
    if (impl?.role) needles.add(impl.role.split('.').pop());
  });
  if (session?.focusComponent) {
    needles.add(session.focusComponent.toLowerCase());
    const impl = COMPONENT_IMPLEMENTATION[session.focusComponent];
    if (impl?.role) needles.add(impl.role.split('.').pop());
  }
  return needles;
}
