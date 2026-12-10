/**
 * Install OpenShift — installation method and disconnected choice.
 *
 * Preflight stays the one form. The Agent-Based Installer form, its validation
 * (`validateAgentInstaller` in server.js) and its generation are untouched. This
 * module adds a choice that sits beside that form:
 *
 *   agent            Agent-Based Installer (today's behavior, the default).
 *   agent_autoshift  Agent-Based Installer, then bring the cluster under AutoShift.
 *   autoshift        An existing ACM/GitOps hub provisions the cluster (AutoShift
 *                    cluster-install policies).
 *   airgapped        Agent-Based Installer for an air-gapped target (forces disconnected
 *                    config). Same engine as agent — ISO and PXE.
 *
 * Target `disconnected` defaults to Step 1 Connected/Disconnected; an explicit boolean
 * on this installation always wins. Air-Gapped Installation forces target disconnected.
 * Step 1 still controls Preflight connectivity and tool preparation.
 *
 * Everything here is pure and has no I/O. It records and checks what the person
 * chose. It does not generate AutoShift values, publish to Git, change ACM, or
 * run anything. Those arrive in later milestones and need separate approval.
 *
 * Stored under `openshift.agent_installer` so imported JSON and saved profiles
 * keep working. A value that is absent means "agent" and "connected".
 *
 * Facts below were checked against upstream AutoShift v2
 * (https://github.com/auto-shift/autoshiftv2, docs/cluster-install.md,
 * docs/disconnected.md, docs/quickstart.md, docs/releases.md). See
 * docs/design/autoshift-v2-discovery.md for the evidence and the open gaps.
 */

import { parseImageContentSources } from './imageContentSources.mjs';
import { scrubMessage, scrubMessages } from './secretGuard.mjs';
import { resolveTargetRelease, targetReleaseFindings } from './targetRelease.mjs';
import { optionCNodeLimitations } from './optionCNodeLimits.mjs';
import { coverageFromForm, profileInheritance, profileInheritanceMessages } from './autoshiftProfileDefaults.mjs';

export const INSTALL_METHOD_AGENT = 'agent';
export const INSTALL_METHOD_AGENT_AUTOSHIFT = 'agent_autoshift';
export const INSTALL_METHOD_AUTOSHIFT = 'autoshift';
export const INSTALL_METHOD_AIRGAPPED = 'airgapped';

export const INSTALL_METHODS_OCP = [
  {
    id: INSTALL_METHOD_AGENT,
    title: 'Agent-Based Installer',
    summary: 'Install OpenShift with the Agent-Based Installer. ISO or PXE media, then monitor the install.',
    usesAgentInstaller: true,
    needsHub: false,
    forcesDisconnected: false
  },
  {
    id: INSTALL_METHOD_AGENT_AUTOSHIFT,
    title: 'Agent-Based Installer + AutoShift',
    summary: 'Install with the Agent-Based Installer, then bring the new cluster under AutoShift management on an existing hub.',
    usesAgentInstaller: true,
    needsHub: true,
    forcesDisconnected: false
  },
  {
    id: INSTALL_METHOD_AUTOSHIFT,
    title: 'AutoShift-managed provisioning',
    summary: 'An existing ACM and GitOps hub provisions the cluster. No ISO is built here.',
    usesAgentInstaller: false,
    needsHub: true,
    forcesDisconnected: false
  },
  {
    id: INSTALL_METHOD_AIRGAPPED,
    title: 'Air-Gapped Installation',
    summary: 'Agent-Based Installer for an air-gapped target cluster. Enables disconnected mirror, trust bundle and registry settings. ISO or PXE.',
    usesAgentInstaller: true,
    needsHub: false,
    forcesDisconnected: true
  }
];

/**
 * What upstream AutoShift can provision, and what this Preflight build offers.
 * `enabled: false` means the option is shown but cannot be chosen yet. Upstream
 * support does not mean the form can collect the settings, so each platform is
 * switched on only when this build has the fields it needs.
 */
export const AUTOSHIFT_PROVISION_PLATFORMS = [
  {
    id: 'baremetal',
    label: 'Bare metal',
    mechanism: 'Assisted Installer with the SiteConfig operator (policy-cluster-install-siteconfig)',
    enabled: true,
    reason: ''
  },
  {
    id: 'aws',
    label: 'AWS',
    mechanism: 'Hive ClusterDeployment (policy-cluster-install-aws)',
    enabled: false,
    reason: 'AutoShift supports it. This form does not collect the AWS settings yet (credentials secret, region, instance types).'
  },
  {
    id: 'vmware',
    label: 'vSphere',
    mechanism: 'Hive ClusterDeployment (policy-cluster-install-vmware)',
    enabled: false,
    reason: 'AutoShift supports it. This form does not collect the vCenter settings yet (credentials secret, datacenter, network, datastore).'
  }
];

/** Clusterset profiles that ship with AutoShift for managed (spoke) clusters. */
export const AUTOSHIFT_PROFILES = [
  { id: 'managed', label: 'managed (full enterprise)' },
  { id: 'managed-disconnected', label: 'managed-disconnected (own site mirror)' },
  { id: 'sbx', label: 'sbx (sandbox)' },
  { id: 'custom', label: 'custom (my own values file)' }
];

/** Upstream facts the UI states. Keep in step with the discovery report. */
export const AUTOSHIFT_UPSTREAM = {
  repository: 'https://github.com/auto-shift/autoshiftv2.git',
  ociRepository: 'oci://quay.io/autoshift/policies',
  verifiedCommit: 'afa72330',
  hubMinimumOpenShift: '4.20'
};

export const AUTOSHIFT_DEFAULTS = {
  hub_api_host: '',
  gitops_namespace: 'openshift-gitops',
  source_mode: 'git',
  git_repo_url: '',
  git_branch: 'main',
  oci_repo: '',
  oci_version: '',
  values_repo_mode: 'separate',
  values_repo_url: '',
  values_repo_branch: 'main',
  values_repo_path: '',
  cluster_set: 'managed',
  // 'true' once a person typed the ClusterSet. A profile chosen later then leaves it alone.
  cluster_set_manual: '',
  version_tag: '',
  profile: 'managed',
  // 'true' when a person says they replaced or reviewed the example values a profile carries.
  profile_examples_reviewed: '',
  // ACM enrollment (Option B), Milestone 3A Phase 1: planning and simulation only. These are
  // form choices. None of them is a credential, and no enrollment runs.
  enrollment_method: 'auto',
  // 'true' when a person confirms what Preflight cannot check: the network path between hub and
  // target, the hub identity's create permissions, and (Disconnected) the images in the mirror.
  enrollment_attest_hub_path: '',
  enrollment_attest_permissions: '',
  enrollment_attest_images: '',
  exclude_policies: '',
  labels: '',
  provision_platform: 'baremetal',
  openshift_patch_version: '',
  bmc_credential_ref: 'default-bmc-cred',
  bmc_prefix: 'redfish-virtualmedia',
  pull_secret_ref: 'default-pull-secret',
  secret_source_namespace: 'cluster-install-secrets',
  mirror_ca_ref_name: '',
  mirror_ca_ref_key: 'ca-bundle.crt'
};

export const VALUES_REPO_MODES = [
  { id: 'separate', label: 'Separate AutoShift values repository' },
  { id: 'bootstrap', label: 'Reuse the Step 2 Git repository' }
];

const DNS_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;
const text = (value) => String(value ?? '').trim();
const K8S_NAME = /^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/;
const CONFIG_KEY = /^[-._a-zA-Z0-9]+$/;

/** `https://user:token@host/...` carries a secret. Used to refuse it, never to print it. */
export function urlHasCredentials(value) {
  return /^[a-z][a-z0-9+.-]*:\/\/[^/\s@]*:[^/\s@]*@/i.test(text(value));
}

/** The chosen method. Anything unknown or missing is the existing installer. */
export function installMethodOf(agent) {
  const id = text(agent?.install_method);
  return INSTALL_METHODS_OCP.some((method) => method.id === id) ? id : INSTALL_METHOD_AGENT;
}

export function installMethodInfo(id) {
  return INSTALL_METHODS_OCP.find((method) => method.id === id) || INSTALL_METHODS_OCP[0];
}

export function usesAutoshift(agent) {
  const method = installMethodOf(agent);
  return method === INSTALL_METHOD_AGENT_AUTOSHIFT || method === INSTALL_METHOD_AUTOSHIFT;
}

export function usesAgentInstallerMethod(agent) {
  return installMethodInfo(installMethodOf(agent)).usesAgentInstaller === true;
}

/** True only when the person ticked or cleared the box for this installation. */
export function isDisconnected(agent) {
  return agent?.disconnected === true;
}

/** Step 1 Connected / Disconnected. A form that has not set it counts as connected. */
export function step1Connectivity(source) {
  const mode = text(source?.deployment_mode || source?.connectivity).toLowerCase();
  return mode === 'disconnected' ? 'disconnected' : 'connected';
}

/**
 * The one answer to "is this installation's *target cluster* disconnected?".
 *
 * Step 1 is the default. A boolean stored under `agent_installer.disconnected` is an
 * explicit choice for this installation and always wins, so changing Step 1 later never
 * overwrites it. `null`/absent means "follow Step 1". Profiles saved before this
 * existed carry no value, so they follow Step 1.
 *
 * Air-Gapped Installation forces target disconnected. It does **not** change Preflight's
 * own connectivity — use `preflightToolsDisconnected` for Installation Tools Download vs Upload.
 */
export function disconnectedState(source) {
  const agent = source?.openshift?.agent_installer || {};
  const step1 = step1Connectivity(source);
  const method = installMethodOf(agent);
  if (method === INSTALL_METHOD_AIRGAPPED) {
    return {
      value: true,
      explicit: true,
      forcedByMethod: true,
      step1,
      differsFromStep1: step1 !== 'disconnected'
    };
  }
  const explicit = typeof agent.disconnected === 'boolean';
  return {
    value: explicit ? agent.disconnected : step1 === 'disconnected',
    explicit,
    forcedByMethod: false,
    step1,
    differsFromStep1: explicit && agent.disconnected !== (step1 === 'disconnected')
  };
}

/**
 * Whether Installation Tools must use offline Upload & Prepare.
 * Owned only by Step 1 Connected / Disconnected — never by Air-Gapped or target overrides.
 */
export function preflightToolsDisconnected(source) {
  return step1Connectivity(source) === 'disconnected';
}

/** AutoShift settings with defaults filled in. Unknown keys are dropped. */
export function normalizeAutoshift(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const [key, fallback] of Object.entries(AUTOSHIFT_DEFAULTS)) {
    const value = input[key];
    out[key] = value === undefined || value === null ? fallback : String(value);
  }
  if (!['git', 'oci'].includes(out.source_mode)) out.source_mode = 'git';
  // Auto-import is the default. Manual import is only ever an explicit choice.
  if (!['auto', 'manual'].includes(out.enrollment_method)) out.enrollment_method = 'auto';
  // Separate is the default. Reusing the Bootstrap repository is always an explicit choice.
  if (!VALUES_REPO_MODES.some((mode) => mode.id === out.values_repo_mode)) out.values_repo_mode = 'separate';
  return out;
}

/**
 * Choose a profile. The ClusterSet follows it, because a cluster inherits a profile only
 * when its ClusterSet has the profile's name. A ClusterSet the person typed is kept.
 * `custom` has no clusterset of its own, so it leaves the ClusterSet alone.
 */
export function selectAutoshiftProfile(autoshift, profile) {
  const current = normalizeAutoshift(autoshift);
  const next = { ...current, profile: String(profile ?? '') };
  const shipped = AUTOSHIFT_PROFILES.some((item) => item.id === next.profile && item.id !== 'custom');
  if (shipped && current.cluster_set_manual !== 'true') next.cluster_set = next.profile;
  return next;
}

/**
 * Set the ClusterSet by hand. Typing a value marks it as the person's choice, so a profile
 * chosen afterwards does not replace it. Clearing it hands the choice back to the profile.
 */
export function setAutoshiftClusterSet(autoshift, value) {
  const current = normalizeAutoshift(autoshift);
  const typed = String(value ?? '');
  if (!typed.trim()) {
    const shipped = AUTOSHIFT_PROFILES.some((item) => item.id === current.profile && item.id !== 'custom');
    return { ...current, cluster_set: shipped ? current.profile : '', cluster_set_manual: '' };
  }
  return { ...current, cluster_set: typed, cluster_set_manual: 'true' };
}

/**
 * Hub connection. Platform Configuration already holds the OpenShift API target,
 * so a blank local value inherits it. The token always comes from Platform
 * Configuration and is never copied into this section.
 */
export function resolveAutoshiftHub(source) {
  const local = text(source?.openshift?.agent_installer?.autoshift?.hub_api_host);
  const shared = text(source?.openshift?.api_host);
  if (local) return { apiHost: local, inherited: false, sharedAvailable: Boolean(shared) };
  return { apiHost: shared, inherited: Boolean(shared), sharedAvailable: Boolean(shared) };
}

/**
 * Where the AutoShift values repository lives.
 *
 * Separate is the default: GitOps reconciliation and Bootstrap configuration have
 * different lifecycles, so AutoShift values are never written into the Bootstrap
 * repository unless the person chose that. In "bootstrap" mode the Step 2 Git URL is
 * used and the files go under a sub-directory (default `autoshift`) so they cannot be
 * mixed with Bootstrap's own files.
 */
export function resolveValuesRepo(source) {
  const cfg = normalizeAutoshift(source?.openshift?.agent_installer?.autoshift);
  const shared = text(source?.aap?.git_url || source?.git?.url);
  if (cfg.values_repo_mode === 'bootstrap') {
    return { url: shared, mode: 'bootstrap', inherited: true, path: text(cfg.values_repo_path) || 'autoshift' };
  }
  return { url: text(cfg.values_repo_url), mode: 'separate', inherited: false, path: text(cfg.values_repo_path) };
}

/** Where the AutoShift charts come from. Upstream defaults apply only when connected. */
export function resolveChartSource(agent, disconnected = isDisconnected(agent)) {
  const cfg = normalizeAutoshift(agent?.autoshift);
  if (cfg.source_mode === 'oci') {
    return { mode: 'oci', url: cfg.oci_repo, version: cfg.oci_version, usesUpstreamDefault: false };
  }
  const url = cfg.git_repo_url;
  if (url) return { mode: 'git', url, version: cfg.git_branch, usesUpstreamDefault: false };
  if (disconnected) return { mode: 'git', url: '', version: cfg.git_branch, usesUpstreamDefault: false };
  return {
    mode: 'git',
    url: AUTOSHIFT_UPSTREAM.repository,
    version: cfg.git_branch,
    usesUpstreamDefault: true
  };
}

function masterCount(nodes) {
  return nodes.filter((node) => (node?.role || 'worker') === 'master').length;
}

/**
 * Check what the person chose. Returns plain English. Nothing here touches a
 * cluster, so none of this says anything is installed, mirrored or managed.
 *
 * @returns {{
 *   method: string,
 *   disconnected: boolean,
 *   errors: string[],
 *   warnings: string[],
 *   notes: string[],
 *   missing: string[],
 *   execution: { available: boolean, reason: string }
 * }}
 */
export function validateInstallMethod(source, { compatibility = null } = {}) {
  const agent = source?.openshift?.agent_installer || {};
  const method = installMethodOf(agent);
  const disconnectedInfo = disconnectedState(source);
  const disconnected = disconnectedInfo.value;
  const errors = [];
  const warnings = [];
  const notes = [];
  const missing = [];
  const add = (label, message) => {
    missing.push(label);
    errors.push(message || `${label} is required.`);
  };

  // A mapping that is written wrongly is an error whatever the method: install-config
  // generation reads it either way.
  const mappings = parseImageContentSources(agent.disconnected_registry);
  mappings.errors.forEach((message) => add('Mirror registry image content sources', message));
  warnings.push(...mappings.warnings);

  if (disconnected) {
    if (!text(agent.disconnected_registry)) {
      // Plain Agent-Based installs that only inherit Step 1 keep passing, as they always did.
      if (method === INSTALL_METHOD_AGENT && !disconnectedInfo.explicit && !disconnectedInfo.forcedByMethod) {
        warnings.push('Step 1 is Disconnected but no mirror registry mappings are entered. Add them if this install pulls from a mirror.');
      } else {
        add('Mirror registry image content sources',
          'Disconnected install needs the mirror registry mappings (Disconnected registry image content sources).');
      }
    }
    if (method === INSTALL_METHOD_AUTOSHIFT) {
      // The hub installs the cluster, so the CA travels as a hub ConfigMap reference.
      if (!text(normalizeAutoshift(agent.autoshift).mirror_ca_ref_name)) {
        warnings.push('No Mirror CA ConfigMap is named. A mirror registry with a private CA needs one on the hub.');
      }
    } else if (!text(agent.additional_trust_bundle)) {
      warnings.push('No additional trust bundle is set. A mirror registry with a private CA needs one.');
    }
    notes.push('Disconnected readiness is not proven by this form. Preflight does not run oc-mirror or check the mirror registry.');
  }

  if (method === INSTALL_METHOD_AGENT || method === INSTALL_METHOD_AIRGAPPED) {
    return {
      method, disconnected, errors, warnings, notes, missing,
      execution: { available: true, reason: '' }
    };
  }

  const cfg = normalizeAutoshift(agent.autoshift);

  const hub = resolveAutoshiftHub(source);
  if (!hub.apiHost) {
    add('ACM hub API host',
      'ACM hub API host is required. Set it in Platform Configuration (OpenShift API host) or enter one here.');
  }
  if (!text(cfg.gitops_namespace)) add('GitOps namespace');

  const chart = resolveChartSource(agent, disconnected);
  if (chart.mode === 'oci') {
    if (!/^oci:\/\/\S+$/.test(chart.url)) {
      add('AutoShift OCI repository', 'AutoShift OCI repository must look like oci://registry.example.com/autoshift/policies.');
    }
    if (!text(chart.version)) {
      add('AutoShift OCI version', 'Pin an AutoShift OCI version. Argo CD does not reliably follow a moving tag.');
    }
  } else if (!chart.url) {
    add('AutoShift Git repository',
      'A disconnected install cannot use the public AutoShift repository. Enter a Git server that clusters can reach.');
  } else if (chart.usesUpstreamDefault) {
    notes.push(`AutoShift charts will come from ${AUTOSHIFT_UPSTREAM.repository}. Fork it if you need to change policies.`);
  }

  for (const [label, url] of [
    ['AutoShift Git repository', chart.url],
    ['AutoShift values repository', resolveValuesRepo(source).url]
  ]) {
    if (urlHasCredentials(url)) {
      add(label, `${label} must not contain a username and password. Use the Git credentials in Step 2.`);
    }
  }

  const values = resolveValuesRepo(source);
  if (!values.url) {
    add('AutoShift values repository',
      values.mode === 'bootstrap'
        ? 'Reuse the Step 2 Git repository is selected, but Step 2 has no Project Git Source URL.'
        : 'AutoShift values repository is required. Enter the repository AutoShift reads, or choose to reuse the Step 2 Git repository.');
  }
  if (values.path && (/\.\./.test(values.path) || values.path.startsWith('/') || !/^[A-Za-z0-9._/-]+$/.test(values.path))) {
    add('Values repository path', 'Values repository path must be a relative folder name with letters, numbers, dots, dashes and slashes, and no "..".');
  }
  if (values.mode === 'bootstrap') {
    warnings.push(`AutoShift values will go in the Bootstrap repository under ${values.path}/. GitOps and Bootstrap reconcile on different lifecycles, so a separate repository is the default.`);
  }
  if (!text(cfg.values_repo_branch)) add('Values repository branch');

  if (!DNS_LABEL.test(cfg.cluster_set)) {
    add('ClusterSet', 'ClusterSet must be lowercase letters, numbers and hyphens (for example managed).');
  }
  // These values are written into generated files as names. A name has a fixed shape, so
  // anything else (a pasted token, a user:password pair) is refused, and the message does
  // not quote the value.
  const namesToCheck = [
    ['GitOps namespace', cfg.gitops_namespace, DNS_LABEL, 'a namespace name (lowercase letters, numbers and hyphens)'],
    ['Mirror CA ConfigMap', cfg.mirror_ca_ref_name, K8S_NAME, 'a Kubernetes resource name (lowercase letters, numbers, hyphens and dots)'],
    ['Mirror CA key', cfg.mirror_ca_ref_key, CONFIG_KEY, 'a ConfigMap key (letters, numbers, dots, dashes and underscores)']
  ];
  if (method === INSTALL_METHOD_AUTOSHIFT) {
    namesToCheck.push(
      ['Pull secret reference', cfg.pull_secret_ref, K8S_NAME, 'a Secret name (lowercase letters, numbers, hyphens and dots), not the pull secret itself'],
      ['BMC credential reference', cfg.bmc_credential_ref, K8S_NAME, 'a Secret name (lowercase letters, numbers, hyphens and dots), not a username or password'],
      ['Secret source namespace', cfg.secret_source_namespace, DNS_LABEL, 'a namespace name (lowercase letters, numbers and hyphens)']
    );
  }
  for (const [label, value, pattern, shape] of namesToCheck) {
    if (text(value) && !(text(value).length <= 253 && pattern.test(text(value)))) {
      add(label, `${label} must be ${shape}. The value is not shown.`);
    }
  }
  if (text(cfg.version_tag) && !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(cfg.version_tag)) {
    add('Version tag', 'Version tag may use letters, numbers, dots, dashes and slashes.');
  }
  if (disconnected && cfg.profile === 'managed') {
    warnings.push('Disconnected is on but the profile is "managed". The "managed-disconnected" profile carries the mirror settings.');
  }
  if (!disconnected && cfg.profile === 'managed-disconnected') {
    warnings.push('The "managed-disconnected" profile expects a mirror registry, but Disconnected is off.');
  }
  // Each shipped profile file defines ONE clusterset whose name is the profile name, and the
  // cluster inherits it only when its own clusterSet names it (verified by rendering the pinned
  // chart: the profile's labels and config are keyed by that clusterset name).
  if (cfg.profile !== 'custom' && AUTOSHIFT_PROFILES.some((profile) => profile.id === cfg.profile)
    && text(cfg.cluster_set) && text(cfg.cluster_set) !== cfg.profile) {
    warnings.push(`ClusterSet "${text(cfg.cluster_set)}" is not defined by the "${cfg.profile}" profile, which defines the clusterset "${cfg.profile}". A cluster inherits a profile only when its ClusterSet names it. Set ClusterSet to "${cfg.profile}", or define "${text(cfg.cluster_set)}" in your own values file.`);
  }
  // Values the chosen profile would hand this cluster without anyone choosing them.
  const inheritance = profileInheritance({
    profile: cfg.profile,
    clusterSet: cfg.cluster_set,
    labelText: cfg.labels,
    covered: coverageFromForm(agent, cfg, { disconnected })
  });
  const inherited = profileInheritanceMessages(inheritance, {
    profile: cfg.profile,
    reviewed: cfg.profile_examples_reviewed === 'true'
  });
  inherited.errors.forEach((message) => add('Profile example values', message));
  warnings.push(...inherited.warnings);
  const hubVersionNote = `AutoShift needs a hub on OpenShift ${AUTOSHIFT_UPSTREAM.hubMinimumOpenShift} or later with GitOps and ACM. Preflight has not checked the hub.`;
  notes.push(hubVersionNote);

  // Method compatibility (O4.2). `compatibility` is an assessment the caller built from the
  // selected release and, when it was read, the hub's release. Only an authoritative
  // "unsupported" blocks. "Not verified" never does, and the Agent-based Installer row is left to
  // the release validator that already owns it. Without an assessment nothing changes here.
  for (const item of Array.isArray(compatibility?.components) ? compatibility.components : []) {
    if (item.applicable && item.status === 'unsupported' && item.id !== 'agent_installer_artifacts') {
      add('Release compatibility', `${item.label} is unsupported for OpenShift ${item.evaluatedOpenShift || 'this release'}. ${item.limitation}`);
    }
  }

  if (method === INSTALL_METHOD_AGENT_AUTOSHIFT) {
    notes.push('AutoShift does not import a cluster that was installed elsewhere. The cluster must be imported into ACM first, and that step is not automated yet.');
    return {
      method, disconnected, errors, warnings, notes, missing,
      execution: {
        available: true,
        reason: 'The Agent-Based install runs as it does today. The AutoShift enrollment step does not run yet.'
      }
    };
  }

  // autoshift: the hub provisions the cluster.
  const platform = AUTOSHIFT_PROVISION_PLATFORMS.find((item) => item.id === cfg.provision_platform);
  if (!platform) {
    add('Provisioning platform', `Provisioning platform "${cfg.provision_platform}" is not one AutoShift supports (bare metal, AWS, vSphere).`);
  } else if (!platform.enabled) {
    add('Provisioning platform', `${platform.label} provisioning is not available in this build. ${platform.reason}`);
  }

  // One authoritative release (O4.3). The selector in Cluster details is the source. The Option C
  // patch field is no longer shown; an earlier saved value is still honoured, and a value that
  // disagrees with the selector is a conflict the person resolves. See src/targetRelease.mjs.
  const release = targetReleaseFindings(resolveTargetRelease(agent));
  release.errors.forEach((message, index) => add(release.missing[index] || 'OpenShift release', message));
  warnings.push(...release.warnings);

  if (platform?.id === 'baremetal') {
    const nodes = Array.isArray(agent.nodes) ? agent.nodes : [];
    if (!text(cfg.pull_secret_ref)) add('Pull secret reference');
    if (!text(cfg.bmc_credential_ref)) add('BMC credential reference');
    if (!text(cfg.secret_source_namespace)) add('Secret source namespace');
    const noBmc = nodes
      .map((node, index) => ({ node, index }))
      .filter(({ node }) => !text(node?.bmcIP));
    if (noBmc.length) {
      add('Node BMC address',
        `Every node needs a BMC address for bare-metal provisioning. Missing on: ${noBmc.map(({ node, index }) => text(node?.hostname) || `node ${index + 1}`).join(', ')}.`);
    }
    // Node settings the pinned AutoShift schema cannot describe (O4.3). The nodes are not changed.
    for (const limit of optionCNodeLimitations(agent)) {
      add('Node inventory (AutoShift)', `${limit.title} on ${limit.nodes.join(', ')}: ${limit.detail} ${limit.fix}`);
    }
    const masters = masterCount(nodes);
    if (nodes.length && ![1, 3].includes(masters)) {
      errors.push(`AutoShift bare-metal provisioning supports 1 (single node) or 3 control-plane nodes. This form has ${masters}.`);
      missing.push('Control-plane node count');
    }
    notes.push('The ISO is not built here. The hub reaches each node through its BMC (Redfish virtual media) and installs through the Assisted Installer.');
  }

  // Messages quote what was typed. A secret pasted into the wrong field must not come back out.
  return {
    method, disconnected,
    errors: scrubMessages(errors),
    warnings: scrubMessages(warnings),
    notes: scrubMessages(notes),
    missing,
    execution: {
      available: false,
      reason: 'AutoShift-managed provisioning does not run from Preflight yet. This build records the settings only.'
    }
  };
}

/** Short lines for the Step 5 recap. Method and disconnected only when not the default. */
export function installMethodRecapLines(source) {
  const agent = source?.openshift?.agent_installer || {};
  const method = installMethodOf(agent);
  const state = disconnectedState(source);
  const disconnected = state.value;
  // The default Agent-Based Installer shows nothing, unless Disconnected was chosen for it.
  if (method === INSTALL_METHOD_AGENT && !state.explicit) return [];
  const lines = [`Installation method: ${installMethodInfo(method).title}`];
  const disconnectedWhy = state.forcedByMethod
    ? 'Air-Gapped Installation'
    : (state.explicit ? 'set for this installation' : 'from Step 1');
  lines.push(`Target disconnected: ${disconnected ? 'yes' : 'no'} (${disconnectedWhy})`);
  if (usesAutoshift(agent)) {
    const cfg = normalizeAutoshift(agent.autoshift);
    const hub = resolveAutoshiftHub(source);
    lines.push(`ACM hub API host: ${hub.apiHost || '(empty)'}${hub.inherited ? ' (from Platform Configuration)' : ''}`);
    const chart = resolveChartSource(agent, disconnected);
    lines.push(`AutoShift ${chart.mode === 'oci' ? 'OCI' : 'Git'} source: ${chart.url || '(empty)'}`);
    lines.push(`ClusterSet: ${cfg.cluster_set || '(empty)'}`);
    const values = resolveValuesRepo(source);
    lines.push(`AutoShift values repository: ${values.url || '(empty)'}${values.mode === 'bootstrap' ? ` (Step 2 Git, folder ${values.path})` : ''}`);
    lines.push('AutoShift status: configuration only. Nothing is published, applied, imported into ACM, mirrored or installed.');
  }
  return lines.map(scrubMessage);
}

/**
 * Copy switch: changing method or the disconnected choice only changes those
 * keys. Every other field, including the AutoShift section, is kept.
 */
export function applyInstallMethod(agent, patch = {}) {
  const previousMethod = installMethodOf(agent);
  const next = { ...(agent || {}) };
  if (patch.install_method !== undefined) {
    next.install_method = INSTALL_METHODS_OCP.some((method) => method.id === patch.install_method)
      ? patch.install_method
      : INSTALL_METHOD_AGENT;
  }
  if (patch.disconnected === null) {
    delete next.disconnected; // back to following Step 1
  } else if (patch.disconnected !== undefined) {
    next.disconnected = patch.disconnected === true;
  }
  const method = installMethodOf(next);
  if (method === INSTALL_METHOD_AIRGAPPED) {
    next.disconnected = true;
  } else if (patch.install_method !== undefined && previousMethod === INSTALL_METHOD_AIRGAPPED
    && patch.disconnected === undefined) {
    // Leaving Air-Gapped returns target connectivity to Step 1 inheritance unless overridden.
    delete next.disconnected;
  }
  if (usesAutoshift(next) || next.autoshift) {
    next.autoshift = normalizeAutoshift(next.autoshift);
  }
  return next;
}
