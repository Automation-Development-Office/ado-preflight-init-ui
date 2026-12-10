/**
 * AutoShift v2 values generation (milestone 2: generate and preview only).
 *
 * Turns the validated Install OpenShift form into the files an AutoShift values
 * repository holds, using the real upstream schema pinned in `autoshiftSchema.mjs`.
 *
 * What this module does NOT do, by design:
 *   - It never writes to disk, runs Git, calls ACM, Argo CD, a hub or a registry.
 *     It returns text. Publishing is a later milestone and needs its own approval.
 *   - It never puts a secret in a file. Pull secrets, BMC credentials, tokens and
 *     certificates are referenced by Secret/ConfigMap NAME only, and every file is
 *     scanned before it is returned. A hit refuses the whole generation.
 *   - It does not start provisioning. The per-cluster file is written with
 *     `createCluster: 'false'`. AutoShift only validates and acts on a cluster whose
 *     `createCluster` is 'true', so the generated file is inert until a person flips
 *     it. (AutoShift-managed provisioning stays blocked at Step 5 either way.)
 *
 * Methods:
 *   agent_autoshift  The cluster is installed elsewhere and must already be in ACM.
 *                    Writes the cluster's AutoShift settings (clusterSet, labels,
 *                    disconnected mirror). Does not import the cluster into ACM.
 *   autoshift        Bare-metal cluster install through the hub (SiteConfig). Writes
 *                    networking, hosts, disconnected and clusterInstall.
 *
 * Pure. No I/O.
 */

import {
  AUTOSHIFT_UPSTREAM,
  INSTALL_METHOD_AGENT,
  INSTALL_METHOD_AGENT_AUTOSHIFT,
  INSTALL_METHOD_AUTOSHIFT,
  INSTALL_METHOD_AIRGAPPED,
  usesAutoshift,
  disconnectedState,
  installMethodOf,
  normalizeAutoshift,
  resolveChartSource,
  resolveValuesRepo,
  validateInstallMethod
} from './openshiftInstallMethods.mjs';
import {
  AUTOSHIFT_SCHEMA_REVISION,
  isValidLabelName,
  validateClusterValuesDocument,
  validateGlobalValuesDocument
} from './autoshiftSchema.mjs';
import {
  parseImageContentSources,
  splitRegistryReference,
  usableImageContentSources
} from './imageContentSources.mjs';
import { profileInheritance, profileInheritanceMessages } from './autoshiftProfileDefaults.mjs';
import { scanForSecrets, scrubItems, scrubMessage, scrubMessages, scrubPatterns } from './secretGuard.mjs';
import { sshPublicKeyMessage, sshPublicKeyProblem } from './sshPublicKey.mjs';
import { resolveTargetRelease } from './targetRelease.mjs';
import { toYamlText } from './yamlEmit.mjs';

const text = (value) => String(value ?? '').trim();
const DNS_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;

export const GENERATION_STATEMENT = 'Generated only. Nothing was published to Git, applied to the hub, imported into ACM, mirrored or installed.';

/** What the three states mean. Milestone 2 only ever reaches the first. */
export const READINESS_STATES = [
  { id: 'generated', label: 'Generated', meaning: 'Configuration and instructions exist as text.' },
  { id: 'mirrored', label: 'Mirrored', meaning: 'Image content has actually been copied into a registry.' },
  { id: 'ready', label: 'Ready', meaning: 'Registry, artifacts, credentials and prerequisites have been verified.' }
];

// Secret detection lives in secretGuard.mjs so the Airgap mapping shares it.
export { scanForSecrets };

function normalizeMacAddress(value) {
  const hex = text(value).replace(/[^0-9a-fA-F]/g, '').toLowerCase();
  return hex.length === 12 ? hex.match(/.{2}/g).join(':') : text(value).toLowerCase();
}

function splitWords(value) {
  return text(value).split(/[\s,]+/).filter(Boolean);
}

/** `key: value` lines. Returns the map and any malformed lines. */
export function parseLabelLines(value) {
  const labels = {};
  const errors = [];
  text(value).split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const match = line.match(/^([^:=\s]+)\s*[:=]\s*(.*)$/);
    if (!match) {
      errors.push(`Label line ${index + 1} must look like key: value.`);
      return;
    }
    const name = match[1];
    const labelValue = match[2].trim().replace(/^(['"])(.*)\1$/, '$2');
    if (!isValidLabelName(name)) {
      errors.push(`Label "${name}" is not a valid label name.`);
      return;
    }
    labels[name] = labelValue;
  });
  return { labels, errors };
}

function shortHostname(node, clusterName, baseDomain) {
  const host = text(node?.hostname).toLowerCase();
  const suffix = `.${clusterName}.${baseDomain}`.toLowerCase();
  return host.endsWith(suffix) ? host.slice(0, -suffix.length) : host;
}

/**
 * Convert the Disconnected mappings into AutoShift's `disconnected` block.
 * AutoShift names the registry host once and lists each source with only the path
 * under that host, so every mirror must live on one host.
 */
function buildDisconnectedBlock(agent, cfg, unsupported, errors, warnings) {
  const parsed = parseImageContentSources(agent.disconnected_registry);
  const usable = usableImageContentSources(parsed);
  if (!usable.length) return null;

  const first = splitRegistryReference(usable[0].mirrors[0]);
  const host = first.host;
  const mirrors = [];
  let releaseImage = '';
  for (const entry of usable) {
    const [primary, ...extra] = entry.mirrors;
    const target = splitRegistryReference(primary);
    if (target.host !== host) {
      errors.push(`Mirror registry host differs between mappings (${host} and ${target.host}). AutoShift names one mirror registry per cluster.`);
      continue;
    }
    mirrors.push(target.path ? { source: entry.source, mirror: target.path } : { source: entry.source });
    if (extra.length) {
      unsupported.push({
        id: `extra-mirror-${entry.source}`,
        label: `Additional mirrors for ${entry.source}`,
        detail: `AutoShift takes one mirror per source. Used ${primary}; not mapped: ${extra.join(', ')}.`,
        blocking: false
      });
    }
    if (entry.source === 'quay.io/openshift-release-dev/ocp-release' && target.path
      && target.path !== 'openshift-release-dev/ocp-release') {
      releaseImage = target.path;
    }
  }

  const registry = { host };
  if (releaseImage) registry.releaseImage = releaseImage;
  const caName = text(cfg.mirror_ca_ref_name);
  if (caName) {
    registry.caRef = {
      name: caName,
      key: text(cfg.mirror_ca_ref_key) || 'ca-bundle.crt',
      namespace: text(cfg.secret_source_namespace) || 'cluster-install-secrets'
    };
  } else if (text(agent.additional_trust_bundle)) {
    warnings.push('The additional trust bundle is a certificate and is not copied into the values file. Name a hub ConfigMap that holds it (Mirror CA ConfigMap) so AutoShift can reference it.');
  }
  registry.mirrors = mirrors;

  unsupported.push({
    id: 'disconnected-catalogs',
    label: 'Operator catalog sources',
    detail: 'disconnected.catalogs (imagePath and tag of each mirrored operator index) is not generated, because the form does not know your mirror layout. Add it to your values file. The managed-disconnected profile carries only an example (redhat/redhat-operator-index, tag v4.22).',
    blocking: false
  });
  return { mirrorRegistry: registry };
}

function buildBareMetalConfig(agent, cfg, names, issues) {
  const { errors, warnings, unsupported } = issues;
  const { clusterName, baseDomain } = names;
  const nodes = Array.isArray(agent.nodes) ? agent.nodes : [];
  const masters = nodes.filter((node) => (node?.role || 'worker') === 'master');
  const workers = nodes.filter((node) => node?.role === 'worker');

  const staticNodes = nodes.filter((node) => node?.networkMode === 'static');
  const mixed = staticNodes.length > 0 && staticNodes.length < nodes.length;
  if (mixed) {
    errors.push('Some nodes use static addressing and some use DHCP. AutoShift describes one interface layout for the whole cluster, so use one or the other.');
  }
  const bonded = nodes.filter((node) => node?.bondEnabled === true);
  if (bonded.length) {
    unsupported.push({
      id: 'bonded-interfaces',
      label: 'Bonded interfaces',
      detail: `Not mapped yet (${bonded.map((node) => text(node.hostname) || 'node').join(', ')}). Turn bonding off for AutoShift provisioning, or add the bond to the values file by hand.`,
      blocking: true
    });
    errors.push('Bonded interfaces are not mapped to AutoShift values yet.');
  }

  const hostEntries = {};
  const seenShort = new Set();
  nodes.forEach((node, index) => {
    const short = shortHostname(node, clusterName, baseDomain);
    const label = text(node?.hostname) || `node ${index + 1}`;
    if (!DNS_LABEL.test(short)) {
      errors.push(`Host name "${label}" must be a short name (lowercase letters, numbers, hyphens). AutoShift builds the full name as <host>.${clusterName}.${baseDomain}.`);
      return;
    }
    if (seenShort.has(short)) {
      errors.push(`Host name "${short}" appears twice.`);
      return;
    }
    seenShort.add(short);
    const mac = normalizeMacAddress(node.macAddress);
    const entry = {
      role: node.role === 'master' ? 'master' : 'worker',
      bmcIP: text(node.bmcIP),
      bmcPrefix: text(cfg.bmc_prefix) || 'redfish-virtualmedia',
      bootMACAddress: mac,
      interfaces: [{ macAddress: mac, name: text(node.interfaceName) || 'eno1' }]
    };
    if (text(node.diskDevice)) entry.rootDeviceHints = { deviceName: text(node.diskDevice) };
    if (node.networkMode === 'static' && !mixed) {
      entry.networking = {
        interfaces: {
          mgmt: {
            ipv4: { addresses: [{ ip: text(node.ipAddress), prefixLength: Number(node.prefixLength) || 24 }] }
          }
        }
      };
    }
    hostEntries[short] = entry;

    const notMapped = [];
    if (text(node.labels)) notMapped.push('labels');
    if (text(node.taints)) notMapped.push('taints');
    if (notMapped.length) {
      unsupported.push({
        id: `node-${short}-${notMapped.join('-')}`,
        label: `Node ${notMapped.join(' and ')} on ${label}`,
        detail: 'Node labels and taints are not part of AutoShift cluster install values. Set them after install (infraNodes and storageNodes cover bare-metal infra and storage roles).',
        blocking: false
      });
    }
  });

  const networking = {
    clusterNetwork: { cidr: text(agent.cluster_network_cidr), hostPrefix: Number(agent.cluster_network_host_prefix) || 23 },
    machineNetwork: { cidr: text(agent.machine_network_cidr) },
    serviceNetwork: [text(agent.service_network_cidr)]
  };

  if (staticNodes.length && !mixed) {
    const ifNames = [...new Set(staticNodes.map((node) => text(node.interfaceName) || 'eno1'))];
    const gateways = [...new Set(staticNodes.map((node) => text(node.gateway)).filter(Boolean))];
    if (ifNames.length > 1) {
      errors.push(`Static nodes use different interface names (${ifNames.join(', ')}). AutoShift describes one interface layout for the whole cluster.`);
    } else {
      networking.interfaces = {
        mgmt: { type: 'ethernet', name: ifNames[0], state: 'up', ipv4: 'static', ipv6: 'disabled' }
      };
      if (gateways.length > 1) {
        errors.push(`Static nodes use different gateways (${gateways.join(', ')}). AutoShift takes one default route for the cluster.`);
      } else if (gateways.length === 1) {
        networking.routes = { default: { destination: '0.0.0.0/0', gateway: gateways[0], interface: ifNames[0] } };
      }
      const dns = [...new Set(staticNodes.flatMap((node) => splitWords(node.dnsServers)))];
      if (dns.length) networking.dns = { servers: dns };
    }
  }

  const multiNode = masters.length > 1;
  const install = {
    createCluster: 'false',
    platform: 'baremetal',
    baseDomain,
    // Derived from the one release selector (O4.3). Empty when the selector is a minor, a
    // pre-release or in conflict with an earlier Option C value: validation reports that, and no
    // patch is guessed. The output key and shape are unchanged.
    openshiftVersion: resolveTargetRelease(agent).derivedPatchVersion,
    controlPlaneAgents: masters.length
  };
  if (workers.length) install.workerAgents = workers.length;
  if (multiNode) {
    install.apiVip = text(agent.api_vip);
    install.ingressVip = text(agent.ingress_vip);
    if (!workers.length) install.mastersSchedulable = true;
  }
  install.pullSecretRef = text(cfg.pull_secret_ref);
  install.bmcCredentialRef = text(cfg.bmc_credential_ref);
  install.secretSourceNamespace = text(cfg.secret_source_namespace);
  install.sshPublicKey = text(agent.ssh_public_key);
  const ntp = splitWords(agent.ntp_sources);
  if (ntp.length) install.ntpSources = ntp;

  if (text(agent.proxy_http) || text(agent.proxy_https) || text(agent.proxy_no_proxy)) {
    unsupported.push({
      id: 'proxy',
      label: 'Cluster-wide proxy',
      detail: 'AutoShift clusterInstall has no proxy field, so the proxy settings are not carried into the values file.',
      blocking: false
    });
  }
  if (text(agent.kernel_arguments)) {
    unsupported.push({
      id: 'kernel-arguments',
      label: 'Kernel arguments',
      detail: 'AutoShift clusterInstall has no kernel argument field, so they are not carried into the values file.',
      blocking: false
    });
  }
  if (text(agent.boot_artifacts_base_url)) {
    unsupported.push({
      id: 'boot-artifacts',
      label: 'Boot artifacts base URL',
      detail: 'Not used. The hub boots each node through its BMC (Redfish virtual media), not from boot artifacts.',
      blocking: false
    });
  }
  if (!multiNode && (text(agent.api_vip) || text(agent.ingress_vip))) {
    warnings.push('API and ingress VIPs are not used for a single-node cluster, so they are left out.');
  }

  return { networking, hosts: hostEntries, clusterInstall: install };
}

function repoPrefix(repo) {
  const value = text(repo.path).replace(/^\/+|\/+$/g, '');
  return value ? `${value}/` : '';
}

function ociChartRepository(url) {
  const bare = text(url).replace(/^oci:\/\//, '').replace(/\/+$/, '');
  return bare.endsWith('/policies') ? bare.slice(0, -'/policies'.length) : bare;
}

function buildApplicationReference({ cfg, chart, repo, clusterName }) {
  const prefix = repoPrefix(repo);
  const valueFiles = ['values/global.yaml', `$siteValues/${prefix}global.yaml`];
  if (cfg.profile !== 'custom') valueFiles.push(`values/clustersets/${cfg.profile}.yaml`);
  valueFiles.push(`$siteValues/${prefix}clusters/${clusterName}.yaml`);

  const valuesSource = { repoURL: repo.url, targetRevision: text(cfg.values_repo_branch) || 'main', ref: 'siteValues' };
  const chartSource = chart.mode === 'oci'
    ? {
      repoURL: ociChartRepository(chart.url),
      chart: 'autoshift',
      targetRevision: chart.version,
      helm: {
        valueFiles,
        parameters: [{ name: 'autoshiftOciVersion', value: '$ARGOCD_APP_SOURCE_TARGET_REVISION' }]
      }
    }
    : {
      repoURL: chart.url,
      targetRevision: chart.version,
      path: 'autoshift',
      helm: {
        valueFiles,
        parameters: [
          { name: 'autoshiftGitRepo', value: '$ARGOCD_APP_SOURCE_REPO_URL' },
          { name: 'autoshiftGitBranchTag', value: '$ARGOCD_APP_SOURCE_TARGET_REVISION' }
        ]
      }
    };
  const namespace = text(cfg.gitops_namespace) || 'openshift-gitops';
  return {
    apiVersion: 'argoproj.io/v1alpha1',
    kind: 'Application',
    metadata: { name: 'autoshift', namespace },
    spec: {
      project: 'default',
      sources: [valuesSource, chartSource],
      destination: { server: 'https://kubernetes.default.svc', namespace },
      syncPolicy: { automated: { prune: false, selfHeal: true } }
    }
  };
}

function readmeText({ method, cfg, repo, files, unsupported, withheld, warnings, clusterName }) {
  const methodLine = method === INSTALL_METHOD_AUTOSHIFT
    ? 'AutoShift-managed provisioning (bare metal through the hub)'
    : 'Agent-Based Installer + AutoShift (the cluster is installed elsewhere)';
  const out = [];
  out.push(`# AutoShift values for ${clusterName}`, '');
  out.push(`Generated by ADO Preflight Init. ${GENERATION_STATEMENT}`, '');
  out.push(`- Method: ${methodLine}`);
  out.push(`- AutoShift schema: ${AUTOSHIFT_SCHEMA_REVISION.repository} at ${AUTOSHIFT_SCHEMA_REVISION.commit.slice(0, 8)}`);
  out.push(`- Values repository: ${repo.shared ? 'the Step 2 Bootstrap repository (you chose to reuse it)' : 'a separate repository'}`);
  out.push('', '## Files', '');
  files.forEach((file) => out.push(`- \`${file.path}\` - ${file.description}`));
  out.push('', '## Not done', '');
  out.push('- Nothing was committed or pushed. Copy the files into the values repository yourself, or wait for the publish step.');
  if (method === INSTALL_METHOD_AUTOSHIFT) {
    out.push("- `createCluster` is `'false'`. AutoShift ignores the cluster until it is `'true'`. Preflight does not set it.");
  } else {
    out.push('- The cluster is not imported into ACM by this file. It must already be a managed cluster.');
  }
  out.push('- Nothing was mirrored. Generated is not Mirrored, and Mirrored is not Ready.');
  if (withheld.length) {
    out.push('', '## Kept out of these files', '');
    withheld.forEach((item) => out.push(`- ${item.label}: ${item.reason}`));
  }
  if (method === INSTALL_METHOD_AUTOSHIFT) {
    out.push('', '## Secrets the hub needs (names only)', '');
    out.push(`Create these in the \`${text(cfg.secret_source_namespace)}\` namespace on the hub. Their values are never stored by Preflight.`, '');
    out.push(`- Pull secret: \`${text(cfg.pull_secret_ref)}\``);
    out.push(`- BMC credential: \`${text(cfg.bmc_credential_ref)}\``);
    if (text(cfg.mirror_ca_ref_name)) out.push(`- Mirror CA ConfigMap: \`${text(cfg.mirror_ca_ref_name)}\``);
    out.push('', 'See `docs/cluster-install.md` in AutoShift for the commands.');
  }
  if (unsupported.length) {
    out.push('', '## Not carried over', '');
    unsupported.forEach((item) => out.push(`- ${item.label}: ${item.detail}`));
  }
  if (warnings.length) {
    out.push('', '## Warnings', '');
    warnings.forEach((item) => out.push(`- ${item}`));
  }
  return `${out.join('\n')}\n`;
}

const emptyResult = (method, extra = {}) => ({
  applicable: false,
  ok: false,
  method,
  errors: [],
  warnings: [],
  notes: [],
  unsupported: [],
  withheld: [],
  files: [],
  repo: null,
  schema: { ok: true, issues: [], revision: AUTOSHIFT_SCHEMA_REVISION },
  execution: { generated: false, published: false, applied: false, statement: GENERATION_STATEMENT },
  ...extra
});

/**
 * @param {object} source  the Preflight form state
 * @returns generation result. `files` is empty unless `ok`.
 */
function generateAutoshiftValuesUnscrubbed(source) {
  const agent = source?.openshift?.agent_installer || {};
  const method = installMethodOf(agent);
  if (!usesAutoshift(agent)) return emptyResult(method, { ok: true });

  const base = emptyResult(method, { applicable: true });
  const check = validateInstallMethod(source);
  base.errors.push(...check.errors);
  base.warnings.push(...check.warnings);
  base.notes.push(...check.notes);

  const cfg = normalizeAutoshift(agent.autoshift);
  const clusterName = text(agent.cluster_name);
  const baseDomain = text(agent.base_domain);
  const repo = resolveValuesRepo(source);
  base.repo = {
    mode: repo.mode,
    url: repo.url,
    branch: text(cfg.values_repo_branch) || 'main',
    path: repo.path,
    shared: repo.mode === 'bootstrap'
  };

  if (!clusterName || !DNS_LABEL.test(clusterName)) {
    base.errors.push('Cluster name must be lowercase letters, numbers and hyphens so it can be an AutoShift cluster key.');
  }
  if (!baseDomain) base.errors.push('Base domain is required.');
  const keyProblem = sshPublicKeyProblem(agent.ssh_public_key);
  if (!text(agent.ssh_public_key)) {
    base.errors.push('SSH public key is required.');
  } else if (keyProblem) {
    base.errors.push(sshPublicKeyMessage(keyProblem));
  }

  const { labels, errors: labelErrors } = parseLabelLines(cfg.labels);
  base.errors.push(...labelErrors);
  const excluded = splitWords(cfg.exclude_policies);
  const badExcluded = excluded.filter((name) => !DNS_LABEL.test(name));
  if (badExcluded.length) base.errors.push(`Excluded policy names must be lowercase letters, numbers and hyphens: ${badExcluded.join(', ')}.`);

  const names = { clusterName, baseDomain };
  const issues = { errors: base.errors, warnings: base.warnings, unsupported: base.unsupported };
  const config = {};
  if (text(cfg.cluster_set)) config.clusterSet = text(cfg.cluster_set);
  if (text(cfg.version_tag)) config.versionTag = text(cfg.version_tag);

  let installParts = null;
  if (method === INSTALL_METHOD_AUTOSHIFT) {
    installParts = buildBareMetalConfig(agent, cfg, names, issues);
    config.networking = installParts.networking;
    config.hosts = installParts.hosts;
  }
  if (disconnectedState(source).value) {
    const block = buildDisconnectedBlock(agent, cfg, base.unsupported, base.errors, base.warnings);
    if (block) config.disconnected = block;
  }
  if (installParts) config.clusterInstall = installParts.clusterInstall;

  // What the chosen profile would hand this cluster that nobody chose. Judged against what
  // was actually generated into the cluster file, not against the form.
  const inheritance = profileInheritance({
    profile: cfg.profile,
    clusterSet: cfg.cluster_set,
    labelText: cfg.labels,
    covered: {
      mirrorHost: Boolean(config.disconnected?.mirrorRegistry?.host),
      mirrorCa: Boolean(config.disconnected?.mirrorRegistry?.caRef),
      mirrors: Boolean(config.disconnected?.mirrorRegistry?.mirrors?.length)
    }
  });
  const inherited = profileInheritanceMessages(inheritance, {
    profile: cfg.profile,
    reviewed: cfg.profile_examples_reviewed === 'true'
  });
  base.errors.push(...inherited.errors);
  base.warnings.push(...inherited.warnings);
  if (inheritance.inherits && (inheritance.blocking.length || inheritance.warnings.length)) {
    base.unsupported.push({
      id: 'profile-example-values',
      label: `${text(cfg.profile)} profile values this cluster inherits`,
      detail: `AutoShift merges this cluster first, then its clusterset, then the global defaults, so a key this file does not set comes from the profile: ${[...inheritance.blocking, ...inheritance.warnings].map((entry) => entry.label).join('; ')}. Verified by rendering the pinned chart. Preflight does not edit the profile.`,
      blocking: inheritance.blocking.length > 0 && cfg.profile_examples_reviewed !== 'true'
    });
  }

  base.withheld.push(
    { label: 'Pull secret', reason: 'never written. The file names the hub Secret instead.' },
    { label: 'Git and registry credentials', reason: 'never written. They stay in Platform Configuration and the hub.' }
  );
  if (method === INSTALL_METHOD_AUTOSHIFT) {
    base.withheld.push({ label: 'BMC credentials', reason: 'never written. The file names the hub Secret instead.' });
  }
  if (text(agent.additional_trust_bundle)) {
    base.withheld.push({ label: 'Additional trust bundle (certificate)', reason: 'not copied. Reference a hub ConfigMap with Mirror CA ConfigMap.' });
  }

  if (base.errors.length) return base;

  const clusterDoc = { clusters: { [clusterName]: { config } } };
  if (Object.keys(labels).length) clusterDoc.clusters[clusterName].labels = labels;
  const globalDoc = {
    gitopsNamespace: text(cfg.gitops_namespace) || 'openshift-gitops',
    policyGenerator: resolveChartSource(agent, disconnectedState(source).value).mode !== 'oci'
  };
  if (excluded.length) globalDoc.excludePolicies = excluded;

  const schemaCluster = validateClusterValuesDocument(clusterDoc);
  const schemaGlobal = validateGlobalValuesDocument(globalDoc);
  base.schema = {
    ok: schemaCluster.ok && schemaGlobal.ok,
    issues: [...schemaCluster.issues, ...schemaGlobal.issues],
    revision: AUTOSHIFT_SCHEMA_REVISION
  };
  if (!base.schema.ok) {
    base.errors.push(...base.schema.issues.map((issue) => `Generated values do not match the AutoShift schema: ${issue.message}`));
    return base;
  }

  const prefix = repoPrefix(base.repo);
  const header = (lines) => [
    ...lines,
    `AutoShift schema pinned to ${AUTOSHIFT_SCHEMA_REVISION.commit.slice(0, 8)}.`,
    GENERATION_STATEMENT
  ];
  const chart = resolveChartSource(agent, disconnectedState(source).value);
  const files = [
    {
      path: `${prefix}global.yaml`,
      kind: 'values',
      description: 'Fleet-wide AutoShift settings (GitOps namespace, policy rendering, excluded policies).',
      content: toYamlText(globalDoc, header(['Generated by ADO Preflight Init: AutoShift global values.']))
    },
    {
      path: `${prefix}clusters/${clusterName}.yaml`,
      kind: 'values',
      description: method === INSTALL_METHOD_AUTOSHIFT
        ? "Per-cluster install values (networking, hosts, disconnected, clusterInstall). createCluster is 'false'."
        : 'Per-cluster AutoShift settings for a cluster that is already managed by ACM.',
      content: toYamlText(clusterDoc, header(method === INSTALL_METHOD_AUTOSHIFT
        ? [
          'Generated by ADO Preflight Init: AutoShift bare-metal cluster install.',
          "createCluster is 'false' on purpose. AutoShift ignores this cluster until it is 'true'."
        ]
        : [
          'Generated by ADO Preflight Init: AutoShift settings for an existing managed cluster.',
          'The cluster must already be imported into ACM. This file does not import it.'
        ]))
    }
  ];

  if (repo.url) {
    files.push({
      path: 'reference/autoshift-application.reference.yaml',
      kind: 'reference',
      description: 'Reference Argo CD Application that reads these files. Your hub already has one; add the two valueFiles lines to it.',
      content: toYamlText(
        buildApplicationReference({ cfg, chart, repo: base.repo, clusterName }),
        header([
          'Reference only. Not applied. Keep your hub clusterset file in valueFiles too.',
          'valueFiles without $siteValues resolve inside the AutoShift chart; $siteValues resolves in your values repository.'
        ])
      )
    });
  }

  files.push({
    path: 'README.md',
    kind: 'readme',
    description: 'What was generated, what was left out and what still has to happen.',
    content: readmeText({
      method, cfg, repo: base.repo, files, unsupported: scrubItems(base.unsupported),
      withheld: base.withheld, warnings: scrubMessages(base.warnings), clusterName
    })
  });

  const leaked = [];
  for (const file of files) {
    const found = scanForSecrets(file.content);
    if (found.length) leaked.push(`${file.path} (${found.join(', ')})`);
  }
  if (leaked.length) {
    base.errors.push(`Generation refused: secret-looking content in ${leaked.join('; ')}. Nothing was returned. Move the value to a Secret and reference it by name.`);
    return base;
  }

  base.files = files;
  base.ok = true;
  base.execution = { generated: true, published: false, applied: false, statement: GENERATION_STATEMENT };
  base.notes.push(`Schema checked against AutoShift ${AUTOSHIFT_SCHEMA_REVISION.commit.slice(0, 8)}. This is a structure check, not a Helm render.`);
  if (method === INSTALL_METHOD_AGENT_AUTOSHIFT) {
    base.notes.push('ACM enrollment is a later step. This file does not import the cluster, and no AutoShift management has happened.');
  }
  return base;
}

/**
 * Public entry. Every message a person reads (errors, warnings, notes, the lists of what
 * was left out) quotes what they typed, so each one is scrubbed before it leaves.
 */
export function generateAutoshiftValues(source) {
  const result = generateAutoshiftValuesUnscrubbed(source);
  return {
    ...result,
    repo: result.repo ? { ...result.repo, url: scrubPatterns(result.repo.url), path: scrubPatterns(result.repo.path) } : null,
    errors: scrubMessages(result.errors),
    warnings: scrubMessages(result.warnings),
    notes: scrubMessages(result.notes),
    unsupported: scrubItems(result.unsupported),
    withheld: scrubItems(result.withheld)
  };
}

export { AUTOSHIFT_UPSTREAM, scrubMessage };
