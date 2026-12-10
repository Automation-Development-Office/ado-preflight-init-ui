/**
 * Installation artifact readiness and handoff (O3).
 *
 * This file does NOT build installer configuration. install-config.yaml, agent-config.yaml,
 * the kernel-argument manifests, imageset-config.yaml, TRANSFER.md and the manifest come from
 * the O2 / O2.1 builders in server.js and src/installArtifacts.mjs. This file takes their
 * outputs, plus the validator's errors and rows, and answers four questions for an
 * administrator:
 *
 *   1. Is the configuration valid?                    capability states below
 *   2. Which artifacts exist, and which are not made  the artifact inventory
 *      by Preflight at all?
 *   3. Which external tools and infrastructure are    `external` and the media stages
 *      still required?
 *   4. What must happen before the nodes boot?        `steps`
 *
 * It also assembles ONE handoff bundle from those same outputs (`buildHandoffBundle`).
 *
 * What it never does: run openshift-install, oc-mirror or oc, contact a registry, a DNS
 * server, a BMC or a host, write a file, or read the environment. It reads no secret into any
 * output: the readiness model holds names, hosts, IP addresses, counts and SHA-256 checksums.
 * The pull secret and SSH key reach only the bundle's install-config.yaml and
 * credentials/pull-secret.json, and only when the caller says `includeSecrets`.
 *
 * Vocabulary
 *   Capability state   ready | needs_configuration | needs_external_action | not_verified | blocked
 *   Row status         blocked | fail | warn | not_checked | pending | pass | info | unavailable
 *   Artifact status    generated | referenced | missing | pending_external
 *
 *   needs_external_action  something must be PRODUCED outside Preflight: boot media, a mirror
 *                          archive, a tool on the host that builds media.
 *   not_verified           a CONDITION may already be true and Preflight cannot see it: DNS
 *                          records, DHCP, NTP, an open port, content already in the mirror.
 *   blocked                the choice is unsupported or unsafe (an old release, an architecture the
 *                          installer rejects, a private key in the trust bundle), a capability it
 *                          depends on is not ready, or it is unavailable.
 *
 * State precedence, worst first: blocked > needs_configuration > needs_external_action >
 * not_verified > ready. A row status `blocked` means editing a value inside the same choice will
 * not fix it; `fail` means a value is wrong or missing.
 *
 * Generating files is not producing boot media. `installationReady` is always false: nothing
 * here can prove the installer accepts the files, the nodes can boot, DNS exists or the mirror
 * holds the release.
 */

import crypto from 'node:crypto';
import { toYamlText } from './yamlEmit.mjs';
import { parseRelease } from './openshiftReleaseMatrix.mjs';
import { toolDownloads } from './openshiftReleaseCatalog.mjs';

export const HANDOFF_FORMAT = 1;
/** Version of the readiness identifiers below. Changing or removing an id means a new version. */
export const READINESS_CONTRACT_VERSION = 1;
export const HANDOFF_KIND = 'OpenShiftInstallationHandoff';

export const CAPABILITY_STATES = Object.freeze({
  ready: 'Ready',
  needs_configuration: 'Needs configuration',
  needs_external_action: 'Needs external action',
  not_verified: 'Not verified',
  blocked: 'Blocked'
});

export const ARTIFACT_STATUSES = Object.freeze({
  generated: 'Generated',
  referenced: 'Referenced',
  missing: 'Missing',
  pending_external: 'Pending external creation'
});

export const CAPABILITY_LABELS = Object.freeze({
  cluster: 'Cluster',
  nodes: 'Nodes and network',
  disconnected: 'Disconnected content',
  artifacts: 'Installation files',
  iso: 'Bootable ISO',
  pxe: 'PXE boot files',
  bundle: 'Handoff bundle',
  execution: 'Start installation'
});

const CAPABILITY_ORDER = ['cluster', 'nodes', 'disconnected', 'artifacts', 'iso', 'pxe', 'bundle', 'execution'];

/** What each capability needs before it can be considered at all. */
const DEPENDENCIES = Object.freeze({
  artifacts: ['cluster', 'nodes', 'disconnected'],
  iso: ['artifacts'],
  pxe: ['artifacts'],
  bundle: ['artifacts']
});

/**
 * The example values the Install OpenShift form ships with. They are shown as real values, so
 * a person who never edits them gets a configuration that validates. The readiness model
 * names them so they are replaced on purpose. A test keeps this list equal to the form's
 * defaults in src/App.jsx.
 */
export const FORM_EXAMPLE_VALUES = Object.freeze({
  // Empty on purpose: Preflight ships no lab-specific cluster examples.
  cluster_name: '',
  base_domain: '',
  machine_network_cidr: '',
  api_vip: '',
  ingress_vip: '',
  rendezvous_ip: ''
});

/**
 * Fields validateAgentInstaller fills in when they are blank, so the validator never reports
 * them missing. The readiness model reads the request as it arrived and says so.
 */
const SILENTLY_DEFAULTED = Object.freeze([
  ['cluster_name', 'Cluster name'],
  ['base_domain', 'Base domain'],
  ['openshift_version', 'OpenShift version'],
  ['machine_network_cidr', 'Machine network CIDR']
]);

// Red Hat's Agent-based Installer documentation (4.22) names 10.88.0.0/16 as the default Podman
// bridge network and says the machine network must not include it.
const PODMAN_BRIDGE_CIDR = '10.88.0.0/16';

const ARCH_FILE_NAME = Object.freeze({ amd64: 'x86_64', arm64: 'aarch64', ppc64le: 'ppc64le', s390x: 's390x' });

const text = (value) => String(value ?? '').trim();
export const sha256Text = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

// ---- IPv4 helpers (IPv6 is skipped, never guessed) ---------------------------------------------

function ipToInt(value) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text(value));
  if (!match) return null;
  const parts = match.slice(1).map(Number);
  if (parts.some((part) => part > 255)) return null;
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

function parseRange(cidr) {
  const [address, prefixText] = text(cidr).split('/');
  const base = ipToInt(address);
  const prefix = Number(prefixText);
  if (base === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null;
  const size = 2 ** (32 - prefix);
  const start = Math.floor(base / size) * size;
  return { start, end: start + size - 1 };
}

const rangesOverlap = (a, b) => a.start <= b.end && b.start <= a.end;

// ---- Issue routing -------------------------------------------------------------------------------

const NODE_ISSUE = /(MAC address|static IP|gateway|\bbond|interface name|second(?:ary)? interface|prefix length|DNS server|role must be|hostname|^Duplicate |^SNO |^HA clusters|NMState|port channel|LACP|root device|^Node \d|Rendezvous)/i;
const DISCONNECTED_ISSUE = /(mirror|registry|trust bundle|trust policy|additionalTrustBundle|imageContentSources|imageDigestSources|release repositor|exact release|credential for|^imageset:)/i;

/**
 * Which capability a validator message belongs to. The messages are plain strings from the
 * authoritative validator, so this is a documented table, kept honest by a test that feeds
 * it every message the validator can produce for a set of broken configurations.
 */
export function routeIssue(message) {
  const value = text(message);
  // The installer version is a cluster choice. Its messages say "mirrored", which is not a mirror problem.
  if (/^(openshift-install |Installer version )/.test(value)) return 'cluster';
  if (NODE_ISSUE.test(value)) return 'nodes';
  if (DISCONNECTED_ISSUE.test(value)) return 'disconnected';
  return 'cluster';
}

// ---- Row helpers ---------------------------------------------------------------------------------

function makeRows() {
  const rows = [];
  const add = (id, label, status, detail = '', extra = {}) => {
    rows.push({ id, label, status, detail, ...extra });
  };
  return { rows, add };
}

/** First row wins for an id, so a specific O3 row can replace a generic one. */
function dedupe(rows) {
  const seen = new Set();
  return rows.filter((row) => {
    if (seen.has(row.id)) return false;
    seen.add(row.id);
    return true;
  });
}

/** Worst first. The same order the contract publishes as `statePrecedence`. */
export const STATE_PRECEDENCE = Object.freeze(['blocked', 'needs_configuration', 'needs_external_action', 'not_verified', 'ready']);

export function stateFromRows(rows) {
  if (rows.some((row) => row.status === 'blocked')) return 'blocked';
  if (rows.some((row) => row.status === 'fail')) return 'needs_configuration';
  if (rows.some((row) => row.status === 'pending')) return 'needs_external_action';
  if (rows.some((row) => row.status === 'not_checked')) return 'not_verified';
  return 'ready';
}

/**
 * A validator message that is unsupported or unsafe, not merely wrong. Editing a value will not
 * fix these: the person has to choose a supported option or remove the unsafe content.
 */
const UNSUPPORTED_ISSUE = /(older than the releases Preflight generates|is not one the installer accepts|is not one oc-mirror mirrors|contains a private key)/i;
export const isUnsupportedIssue = (message) => UNSUPPORTED_ISSUE.test(text(message));

/**
 * Stable identifiers for the validator's messages. The message text is for people and may be
 * reworded; the code is for programs and may not. The first matching pattern wins. A message
 * with no code is reported under `<capability>-other-issue`, and a test keeps every message the
 * validator is known to produce coded.
 */
const ISSUE_CODES = Object.freeze([
  [/^Cluster name is required/, 'cluster-name-required'],
  [/^Base domain is required/, 'base-domain-required'],
  [/^Machine network CIDR is required/, 'machine-network-required'],
  [/^Cluster network CIDR is required/, 'cluster-network-required'],
  [/^Service network CIDR is required/, 'service-network-required'],
  [/^API VIP is required/, 'api-vip-required'],
  [/^Ingress VIP is required/, 'ingress-vip-required'],
  [/^Rendezvous IP is required/, 'rendezvous-ip-required'],
  [/^Pull secret is required/, 'pull-secret-required'],
  [/^SSH public key is required/, 'ssh-key-required'],
  [/is not a valid CIDR/, 'cidr-invalid'],
  [/^API VIP must be inside/, 'api-vip-outside-machine-network'],
  [/^Ingress VIP must be inside/, 'ingress-vip-outside-machine-network'],
  [/^Rendezvous IP must be inside/, 'rendezvous-ip-outside-machine-network'],
  [/^Rendezvous IP must not be the API or ingress VIP/, 'rendezvous-ip-is-vip'],
  [/^Pull secret must be valid JSON/, 'pull-secret-invalid'],
  [/^SSH public key must start with/, 'ssh-key-invalid'],
  [/^Single node uses platform none/, 'single-node-vips-ignored'],
  [/^Unsupported kernel argument operation/, 'kernel-argument-operation-invalid'],
  [/older than the releases Preflight generates/, 'release-unsupported'],
  [/^OpenShift version is (required|missing)/, 'release-missing'],
  [/^OpenShift \d+\.\d+ is a minor version/, 'release-minor-planning-only'],
  [/is newer than the releases Preflight has verified/, 'release-newer-unverified'],
  [/is not one of the releases Preflight has validated/, 'release-newer-unverified'],
  [/^Highest release to mirror .*(lower|different minor)/, 'release-range-invalid'],
  [/^Highest release to mirror/, 'release-range-invalid'],
  [/^The range .* names \d+ releases/, 'release-range-large'],
  [/CPU architecture .* is not one the installer accepts/, 'architecture-unsupported'],
  [/CPU architecture .* is not one oc-mirror mirrors/, 'architecture-unsupported'],
  [/^Architecture \w+: Preflight writes/, 'architecture-not-run-here'],
  [/^Installer version .* is not a version/, 'installer-version-invalid'],
  [/^openshift-install .* does not match OpenShift/, 'installer-version-mismatch'],
  [/^openshift-install .* same minor as release/, 'installer-patch-differs'],
  [/^imageset: /, 'imageset-schema-invalid'],
  [/^Disconnected registry image content sources/, 'mirror-content-sources-invalid'],
  [/^Mirror configuration key .* is not one the installer reads/, 'mirror-key-invalid'],
  [/^imageDigestSources is accepted by the installer/, 'mirror-digest-sources-unverified'],
  [/is the source itself/, 'mirror-is-source'],
  [/is on a public registry/, 'mirror-public-registry'],
  [/mirrored to more than one registry/, 'mirror-multiple-registries'],
  [/needs the exact release/, 'release-exact-required'],
  [/needs the mirror registry CA/, 'trust-bundle-required'],
  [/needs the mirror registry mappings/, 'mirror-mappings-required'],
  [/credential for|has no entry for the mirror registry/, 'pull-secret-registry-entry-missing'],
  [/trust bundle contains a private key/, 'trust-private-key'],
  [/trust bundle has no PEM certificate/, 'trust-no-certificate'],
  [/trust bundle has .* that cannot be read/, 'trust-unreadable'],
  [/trust bundle has .* that has expired/, 'trust-expired'],
  [/trust bundle has .* that is not valid yet/, 'trust-not-yet-valid'],
  [/trust bundle has .* that expires within/, 'trust-expiring'],
  [/trust bundle repeats/, 'trust-duplicates'],
  [/server certificate that does not name/, 'trust-host-mismatch'],
  [/^Trust bundle policy .* is not one the installer reads/, 'trust-policy-invalid'],
  [/policy is set but there is no additional trust bundle/, 'trust-policy-without-bundle'],
  [/^This release always uses/, 'trust-policy-ignored'],
  [/^additionalTrustBundlePolicy is not written/, 'trust-policy-decision'],
  [/^SNO requires exactly one/, 'sno-control-plane-count'],
  [/^SNO cannot include worker/, 'sno-no-workers'],
  [/^HA clusters require/, 'ha-control-plane-count'],
  [/hostname is required/, 'node-hostname-required'],
  [/^Duplicate hostname/, 'node-hostname-duplicate'],
  [/role must be master or worker/, 'node-role-invalid'],
  [/secondary MAC address is required/, 'node-bond-secondary-mac-required'],
  [/secondary MAC address is invalid/, 'node-bond-secondary-mac-invalid'],
  [/MAC address is required/, 'node-mac-required'],
  [/MAC address is invalid/, 'node-mac-invalid'],
  [/^Duplicate MAC address/, 'node-mac-duplicate'],
  [/secondary interface name is required/, 'node-bond-secondary-interface-required'],
  [/secondary interface must differ/, 'node-bond-interfaces-same'],
  [/bond name .* is not a valid interface name/, 'node-bond-name-invalid'],
  [/bond name must differ from its physical/, 'node-bond-name-collision'],
  [/bond name is required/, 'node-bond-name-required'],
  [/bond mode is required/, 'node-bond-mode-required'],
  [/bond mode .* is not one Preflight writes/, 'node-bond-mode-invalid'],
  [/bond mode .* is accepted by NMState/, 'node-bond-mode-unverified'],
  [/second interface name .* is not a valid/, 'node-bond-secondary-interface-invalid'],
  [/interface name .* is not a valid interface name/, 'node-interface-invalid'],
  [/interface name is required/, 'node-interface-required'],
  [/LACP|802\.3ad.*switch/, 'node-bond-lacp-note'],
  [/balance-xor usually needs/, 'node-bond-xor-note'],
  [/no root device hint/, 'node-disk-hint-missing'],
  [/static IP is required/, 'node-ip-required'],
  [/static IP must be inside/, 'node-ip-outside-machine-network'],
  [/^Duplicate IP address/, 'node-ip-duplicate'],
  [/prefix length must be/, 'node-prefix-invalid'],
  [/gateway must be a valid IP/, 'node-gateway-invalid'],
  [/DNS server is invalid/, 'node-dns-invalid'],
  [/(NMState|bond interface|bond port|distinct ports|IPv4 addressing|Addresses belong on the bond|unsupported mode)/, 'node-bond-nmstate-invalid']
]);

/**
 * The readiness contract: the identifiers a program (the ACM adapter, an exporter, a test) may
 * rely on. Capability ids, state ids and row statuses never change meaning. A row id may be
 * added; removing or renaming one needs a new READINESS_CONTRACT_VERSION. Display text (labels,
 * details, summaries) is not part of the contract.
 */
export const READINESS_CONTRACT = Object.freeze({
  version: READINESS_CONTRACT_VERSION,
  capabilities: Object.freeze([...CAPABILITY_ORDER]),
  states: Object.freeze(Object.keys(CAPABILITY_STATES)),
  statePrecedence: STATE_PRECEDENCE,
  rowStatuses: Object.freeze(['blocked', 'fail', 'warn', 'pending', 'not_checked', 'pass', 'info', 'unavailable']),
  artifactStatuses: Object.freeze(Object.keys(ARTIFACT_STATUSES)),
  /** Row ids a capability emits whatever the validator says. */
  rows: Object.freeze({
    cluster: Object.freeze([
      'architecture',
      'cluster-form',
      'credentials',
      'defaulted-base_domain',
      'defaulted-cluster_name',
      'defaulted-machine_network_cidr',
      'defaulted-openshift_version',
      'example-values',
      'network-overlap',
      'release-exact',
      'release-supported',
      'topology-supported',
      'vip-distinct'
    ]),
    nodes: Object.freeze([
      'dhcp',
      'disk-hint',
      'disk-hint-format',
      'disk-hint-missing',
      'dns',
      'node-addressing',
      'node-bmc',
      'node-bond',
      'node-count',
      'node-power',
      'ntp',
      'rendezvous-host',
      'rendezvous-port',
      'vip-node-clash'
    ]),
    disconnected: Object.freeze([
      'mirror-content',
      'mirror-key-imagedigestsources',
      'mirror-layout',
      'mirror-mappings',
      'mirror-populate',
      'mirror-reachable',
      'mirror-tls',
      'post-install-resources',
      'pull-secret-coverage',
      'registry-host-name',
      'registry-trust',
      'release-plan',
      'release-sources',
      'release-version',
      'trust-policy'
    ]),
    artifacts: Object.freeze([
      'file-agent-config',
      'file-imageset-config',
      'file-install-config',
      'file-transfer',
      'file-trust-bundle',
      'files-are-text'
    ]),
    iso: Object.freeze([
      'iso-config',
      'iso-created',
      'iso-delivery',
      'iso-installer-pairing',
      'iso-mirror-access',
      'iso-tools',
      'iso-verified'
    ]),
    pxe: Object.freeze([
      'pxe-base-url',
      'pxe-config',
      'pxe-created',
      'pxe-infrastructure',
      'pxe-installer-pairing',
      'pxe-mirror-access',
      'pxe-tools',
      'pxe-verified'
    ]),
    bundle: Object.freeze([
      'bundle-inputs',
      'bundle-pending'
    ]),
    execution: Object.freeze([
      'execution-gate'
    ])
  }),
  /** Row ids built from a variable part: one per generated manifest file. */
  dynamicRowPatterns: Object.freeze([/^file-manifest-.+$/, /^release-caution-[a-z0-9-]+$/]),
  /** A validator message with no code of its own is reported under `<capability>-other-issue`. */
  otherIssueSuffix: 'other-issue',
  /** Codes for validator messages. A code never changes meaning; its message text may change. */
  issueCodes: Object.freeze(ISSUE_CODES.map(([, code]) => code).filter((code, index, all) => all.indexOf(code) === index))
});

/** The stable code for a validator message, or null when none is assigned. */
export function issueCode(message) {
  const value = text(message);
  const hit = ISSUE_CODES.find(([pattern]) => pattern.test(value));
  return hit ? hit[1] : null;
}

/**
 * One row per issue code. Several nodes with the same problem share one row (the first message
 * is the label, the rest are in the detail), so an identifier never depends on how many nodes
 * there are or what they are called.
 */
function issueRows(add, capability, errors, warnings) {
  const mine = (message) => routeIssue(message) === capability;
  const groups = new Map();
  const collect = (message, level) => {
    const code = issueCode(message);
    const id = code || `${capability}-other-issue`;
    const key = `${level}:${id}`;
    if (!groups.has(key)) groups.set(key, { id, level, messages: [] });
    groups.get(key).messages.push(message);
  };
  errors.filter(mine).forEach((message) => collect(message, 'error'));
  warnings.filter(mine).forEach((message) => collect(message, 'warning'));
  const taken = new Set();
  groups.forEach((group) => {
    const id = taken.has(group.id) ? `${group.id}-${group.level}` : group.id;
    taken.add(id);
    const [first, ...rest] = group.messages;
    const status = group.level === 'warning' ? 'warn' : (isUnsupportedIssue(first) ? 'blocked' : 'fail');
    add(id, first, status, rest.join(' '), { code: id, count: group.messages.length });
  });
}

/** Rows from other builders may carry an index (`registry-host-name-0`). The index is not stable. */
function normalizeRowIds(rows) {
  const order = ['blocked', 'fail', 'warn', 'pending', 'not_checked', 'pass', 'info', 'unavailable'];
  const merged = new Map();
  rows.forEach((row) => {
    const id = String(row.id).replace(/-\d+$/, '');
    if (!merged.has(id)) {
      merged.set(id, { ...row, id });
      return;
    }
    const kept = merged.get(id);
    if (order.indexOf(row.status) < order.indexOf(kept.status)) kept.status = row.status;
    const extra = [row.label, row.detail].filter(Boolean).join(': ');
    kept.detail = [kept.detail, extra].filter(Boolean).join(' ');
  });
  return [...merged.values()];
}

// ---- Cluster -------------------------------------------------------------------------------------

function clusterRows({ config, rawInput, validation, disconnected }) {
  const { rows, add } = makeRows();
  const errors = validation.errors || [];
  const warnings = validation.warnings || [];
  const singleNode = config.topology === 'sno';

  // A release or architecture problem is already a row of its own below. Do not list it twice.
  const releaseDetails = new Set((validation.releaseChecks || [])
    .filter((row) => row.status !== 'pass' && row.id !== 'installer-pairing')
    .map((row) => text(row.detail)));
  issueRows(add, 'cluster',
    errors.filter((message) => !releaseDetails.has(text(message))),
    warnings.filter((message) => !releaseDetails.has(text(message))));

  const topology = text(config.topology) || 'ha';
  add('topology-supported', 'Topology is one Preflight supports', ['ha', 'sno'].includes(topology) ? 'pass' : 'blocked',
    ['ha', 'sno'].includes(topology)
      ? (singleNode ? 'Single node.' : 'Highly available (three control plane nodes).')
      : `Topology "${topology}" is not supported. Use ha or sno. Preflight does not write a compact or two-node layout.`);

  // Release and architecture rows come from the O2 validator unchanged. The installer pairing
  // row belongs to the tools that create media, so it is shown there.
  (validation.releaseChecks || [])
    .filter((row) => row.id !== 'installer-pairing')
    .forEach((row) => rows.push({ ...row, status: row.status === 'fail' && isUnsupportedIssue(row.detail) ? 'blocked' : row.status }));

  // Connected: a minor version is a plan, not a release. The installer binary decides which
  // release the media carries, so the tools, the mirror and the cluster only agree when the
  // release is named. Disconnected installs already fail on this in the mirror checks, so the
  // row is not repeated there.
  const selectedRelease = parseRelease(config.openshift_version);
  if (selectedRelease && !disconnected) {
    if (selectedRelease.exact) {
      add('release-exact', 'OpenShift release is an exact version', 'pass',
        `${selectedRelease.raw}. Use the installer and oc of this release so the tools and the cluster agree.`);
    } else {
      add('release-exact', 'OpenShift release is a minor version', 'warn',
        `${selectedRelease.raw} names a minor version only. Choose "Latest stable patch" or an exact release in the form before you create media, so the installer you download, the mirror content and the cluster use the same release.`);
    }
  }

  SILENTLY_DEFAULTED.forEach(([key, label]) => {
    if (!text(rawInput?.[key])) {
      add(`defaulted-${key}`, `${label} is empty`, 'fail',
        'Preflight would silently fill in a default and report the form as valid. Enter your own value so the files describe your cluster.');
    }
  });

  const examples = Object.keys(FORM_EXAMPLE_VALUES)
    .filter((key) => text(rawInput?.[key]) && text(rawInput[key]) === FORM_EXAMPLE_VALUES[key])
    .filter((key) => !(singleNode && (key === 'api_vip' || key === 'ingress_vip')));
  if (examples.length) {
    add('example-values', 'Some values are still the form\'s examples', 'warn',
      `${examples.join(', ')} still match the values the form starts with. Replace them unless they are really yours.`);
  }

  // Networks: overlapping ranges make the installer fail late.
  const ranges = [
    ['machine network', parseRange(config.machine_network_cidr)],
    ['cluster network', parseRange(config.cluster_network_cidr)],
    ['service network', parseRange(config.service_network_cidr)]
  ];
  const clashes = [];
  for (let i = 0; i < ranges.length; i += 1) {
    for (let j = i + 1; j < ranges.length; j += 1) {
      if (ranges[i][1] && ranges[j][1] && rangesOverlap(ranges[i][1], ranges[j][1])) {
        clashes.push(`${ranges[i][0]} and ${ranges[j][0]}`);
      }
    }
  }
  const podman = parseRange(PODMAN_BRIDGE_CIDR);
  const machine = ranges[0][1];
  if (machine && rangesOverlap(machine, podman)) {
    clashes.push(`machine network and ${PODMAN_BRIDGE_CIDR} (the default Podman bridge, which Red Hat documents as a conflict)`);
  }
  add('network-overlap', 'Network ranges do not overlap', clashes.length ? 'fail' : 'pass',
    clashes.length ? `Overlap: ${clashes.join('; ')}.` : 'Machine, cluster and service ranges are separate.');

  if (!singleNode) {
    const api = text(config.api_vip);
    const ingress = text(config.ingress_vip);
    if (api && api === ingress) {
      add('vip-distinct', 'API and ingress VIPs differ', 'fail', `Both are ${api}. They must be two addresses.`);
    }
  }

  const credentials = [];
  if (!text(config.pull_secret)) credentials.push('pull secret');
  if (!text(config.ssh_public_key)) credentials.push('SSH public key');
  add('credentials', 'Pull secret and SSH public key are present',
    credentials.length ? 'fail' : 'pass',
    credentials.length
      ? `Missing: ${credentials.join(', ')}.`
      : 'Present. Their contents are not shown here. The pull secret was not tested against Red Hat.');

  if (!errors.some((message) => routeIssue(message) === 'cluster') && !rows.some((row) => row.status === 'fail')) {
    add('cluster-form', 'Cluster identity, release and network ranges are valid', 'pass',
      `${singleNode ? 'Single node' : 'HA'}, ${text(config.cluster_name)}.${text(config.base_domain)}, ${disconnected ? 'disconnected' : 'connected'}.`);
  }
  return dedupe(rows);
}

// ---- Nodes and network ---------------------------------------------------------------------------

const HOSTNAME = /^[a-z0-9]([-a-z0-9.]{0,251}[a-z0-9])?$/;
const BMC_ADDRESS = /^(?:\d{1,3}(?:\.\d{1,3}){3}|[A-Za-z0-9]([-A-Za-z0-9.]*[A-Za-z0-9])?)$/;

export function expectedDnsRecords(config) {
  const cluster = text(config.cluster_name);
  const domain = text(config.base_domain);
  if (!cluster || !domain) return [];
  const single = config.topology === 'sno';
  const nodes = Array.isArray(config.nodes) ? config.nodes : [];
  const nodeIp = text(nodes.find((node) => node.networkMode === 'static' && text(node.ipAddress))?.ipAddress)
    || text(config.rendezvous_ip);
  const api = single ? nodeIp : text(config.api_vip);
  const ingress = single ? nodeIp : text(config.ingress_vip);
  return [
    { name: `api.${cluster}.${domain}`, target: api, purpose: 'Kubernetes API' },
    { name: `api-int.${cluster}.${domain}`, target: api, purpose: 'Internal API' },
    { name: `*.apps.${cluster}.${domain}`, target: ingress, purpose: 'Application routes' }
  ];
}

function nodeRows({ config, validation }) {
  const { rows, add } = makeRows();
  const errors = validation.errors || [];
  const warnings = validation.warnings || [];
  const nodes = Array.isArray(config.nodes) ? config.nodes : [];
  const masters = nodes.filter((node) => node.role === 'master');
  const workers = nodes.filter((node) => node.role === 'worker');
  const singleNode = config.topology === 'sno';
  const label = (node, index) => text(node.hostname) || `node ${index + 1}`;

  issueRows(add, 'nodes', errors, warnings);

  const countProblem = errors.some((message) => /^SNO |^HA clusters/.test(message));
  add('node-count', 'Control plane and worker counts match the topology', countProblem ? 'fail' : 'pass',
    `${singleNode ? 'Single node' : 'HA'}: ${plural(masters.length, 'control plane node')}, ${plural(workers.length, 'worker')}.`);

  const badNames = nodes.map((node, index) => [node, index])
    .filter(([node]) => text(node.hostname) && !HOSTNAME.test(text(node.hostname)))
    .map(([node, index]) => label(node, index));
  if (badNames.length) {
    add('hostnames-valid', 'Hostnames are lowercase DNS names', 'warn',
      `${badNames.join(', ')} should use lowercase letters, digits, dashes and dots. Preflight has not verified how the installer treats other forms.`);
  }

  // Disks.
  const noHint = nodes.map((node, index) => [node, index]).filter(([node]) => !text(node.diskDevice));
  const badHint = nodes.map((node, index) => [node, index])
    .filter(([node]) => text(node.diskDevice) && !text(node.diskDevice).startsWith('/dev/'));
  if (badHint.length) {
    add('disk-hint-format', 'Installation disk is a device path', 'fail',
      `${badHint.map(([node, index]) => label(node, index)).join(', ')}: the disk must be a /dev/ path such as /dev/sda.`);
  }
  if (noHint.length) {
    add('disk-hint-missing', 'Installation disk is chosen', 'warn',
      `${noHint.map(([node, index]) => label(node, index)).join(', ')} ${noHint.length === 1 ? 'has' : 'have'} no root device hint, so the installer picks a disk itself. Set one on hosts with more than one disk. Preflight cannot see the disks.`);
  } else if (nodes.length && !badHint.length) {
    add('disk-hint', 'Every node names its installation disk', 'pass', 'Whether each disk exists was not checked.');
  }

  // Addressing.
  const staticNodes = nodes.filter((node) => node.networkMode === 'static');
  const dhcpNodes = nodes.filter((node) => node.networkMode !== 'static');
  const addressingErrors = errors.some((message) => /static IP|Duplicate IP|gateway|prefix length|DNS server/i.test(message));
  if (nodes.length) {
    add('node-addressing', 'Node addresses', addressingErrors ? 'fail' : 'pass',
      `${plural(staticNodes.length, 'node')} with a static address, ${plural(dhcpNodes.length, 'node')} using DHCP.`);
  }

  // Bonds.
  const bonded = nodes.filter((node) => node.bondEnabled === true);
  if (bonded.length) {
    const bondErrors = errors.some((message) => /\bbond|second(?:ary)? interface|NMState|port/i.test(message));
    add('node-bond', 'NIC bonds are consistent', bondErrors ? 'fail' : 'pass',
      `${plural(bonded.length, 'node')} bonded. The NMState Preflight writes was checked against the form. The switch ports were not checked.`);
  }

  // Rendezvous (Red Hat: the rendezvous IP belongs to a control plane host).
  const rendezvous = text(config.rendezvous_ip);
  if (rendezvous) {
    const owner = nodes.find((node) => node.networkMode === 'static' && text(node.ipAddress) === rendezvous);
    const staticMasters = masters.filter((node) => node.networkMode === 'static');
    if (owner && owner.role !== 'master') {
      add('rendezvous-host', 'Rendezvous IP belongs to a control plane node', 'fail',
        `${rendezvous} is the address of ${text(owner.hostname) || 'a worker'}, which is a worker. Red Hat documents that the rendezvous IP must be assigned to a control plane host.`);
    } else if (!owner && masters.length && staticMasters.length === masters.length) {
      add('rendezvous-host', 'Rendezvous IP belongs to a control plane node', 'fail',
        `${rendezvous} is not the static address of any control plane node. Use the address of one of them.`);
    } else if (owner) {
      add('rendezvous-host', 'Rendezvous IP belongs to a control plane node', 'pass', `${rendezvous} is ${text(owner.hostname)}.`);
    } else {
      add('rendezvous-host', 'Rendezvous IP belongs to a control plane node', 'not_checked',
        `${rendezvous} must be the address one control plane host receives from DHCP. Reserve it for that host's MAC address. Preflight cannot see your DHCP server.`,
        { where: 'DHCP' });
    }
  }

  // VIPs against node addresses.
  if (!singleNode) {
    const vips = [text(config.api_vip), text(config.ingress_vip)].filter(Boolean);
    const taken = staticNodes.filter((node) => vips.includes(text(node.ipAddress)));
    if (taken.length) {
      add('vip-node-clash', 'VIPs are not node addresses', 'fail',
        `${taken.map((node) => text(node.hostname) || text(node.ipAddress)).join(', ')} use an API or ingress VIP as their own address.`);
    }
  }

  // BMC. Collected by the form for the boot runbook. The agent installer does not read it.
  const withBmc = nodes.map((node, index) => [node, index]).filter(([node]) => text(node.bmcIP));
  if (withBmc.length) {
    const invalid = withBmc.filter(([node]) => !BMC_ADDRESS.test(text(node.bmcIP)));
    const seen = new Map();
    const repeated = new Set();
    withBmc.forEach(([node]) => {
      const key = text(node.bmcIP).toLowerCase();
      if (seen.has(key)) repeated.add(text(node.bmcIP));
      seen.set(key, true);
    });
    const bad = [];
    if (invalid.length) bad.push(`not an address or hostname: ${invalid.map(([node, index]) => label(node, index)).join(', ')}`);
    if (repeated.size) bad.push(`used by more than one node: ${[...repeated].join(', ')}`);
    add('node-bmc', 'BMC addresses', bad.length ? 'fail' : 'pass',
      bad.length
        ? `${bad.join('; ')}.`
        : `${plural(withBmc.length, 'node')} ${withBmc.length === 1 ? 'has' : 'have'} a BMC address recorded for your boot runbook. The agent installer does not read it and Preflight does not contact it.`);
  } else {
    add('node-bmc', 'BMC addresses', 'info', 'None recorded. Not needed by the agent installer. They only help you mount media remotely.');
  }

  // Everything below needs the network or the machines. Named, not guessed.
  if (dhcpNodes.length) {
    add('dhcp', 'DHCP serves the nodes', 'not_checked',
      `${plural(dhcpNodes.length, 'node')} use DHCP. The server must hand each one an address, a gateway and DNS, normally by MAC reservation. Preflight cannot see your DHCP server.`,
      { where: 'DHCP' });
  }
  const records = expectedDnsRecords(config);
  if (records.length) {
    add('dns', 'DNS records exist', 'not_checked',
      `Needed: ${records.map((record) => `${record.name} -> ${record.target || '(address not set)'}`).join(', ')}. They may already exist. Preflight did not query DNS.`,
      { where: 'DNS' });
  }
  const ntp = text(config.ntp_sources);
  add('ntp', 'Time sources are reachable', 'not_checked',
    ntp ? `Sources in agent-config.yaml: ${ntp.replace(/\s+/g, ' ')}. Reachability was not checked.`
      : 'No additional NTP sources are set. The nodes use whatever time source their DHCP or firmware provides. Not checked.');
  add('rendezvous-port', 'Nodes can reach the rendezvous host on TCP 8090', 'not_checked',
    'Every node registers with the Assisted Service on the rendezvous host during discovery. Allow TCP 8090 from each node to the rendezvous host. The port is needed only during installation.',
    { where: 'Network' });
  add('node-power', 'Nodes are reachable and bootable', 'not_checked',
    'Preflight never contacts or boots the machines.');
  return dedupe(rows);
}

// ---- Disconnected content ------------------------------------------------------------------------

const REQUIREMENT_STATUS = Object.freeze({
  configured: 'pass',
  missing: 'fail',
  not_checked: 'not_checked',
  pending: 'pending',
  needs_decision: 'warn'
});
// Requirement rows that the validator checks already produce (same facts, other ids).
const COVERED_BY_CHECKS = new Set(['registry-trust', 'pull-secret', 'release-mappings']);

function disconnectedRows({ validation, generated, readiness }) {
  const { rows, add } = makeRows();
  issueRows(add, 'disconnected', validation.errors || [], validation.warnings || []);
  (validation.checks || []).forEach((row) => rows.push({ ...row }));

  const registryTier = (readiness?.tiers || []).find((tier) => tier.id === 'registry');
  (registryTier?.rows || []).forEach((row) => {
    // The mirror holding the content is something someone must make true, not a check that was skipped.
    if (row.id === 'mirror-content') {
      rows.push({ ...row, status: 'not_checked', where: 'Mirror registry',
        detail: 'The release and operators must already be in your mirror registry. Preflight does not run oc-mirror and does not read the registry, so it cannot tell whether they are there.' });
      rows.push({
        id: 'mirror-populate',
        label: 'Run oc-mirror to put the release in the registry',
        status: 'pending',
        where: 'Connected staging host, then the mirror registry',
        detail: 'Mirror to disk with imageset-config.yaml, carry the archive across, then mirror from disk to the registry. TRANSFER.md has the commands. Preflight runs none of it.'
      });
    } else {
      rows.push({ ...row });
    }
  });

  (generated?.artifacts?.requirements || [])
    .filter((row) => !COVERED_BY_CHECKS.has(row.id) && row.id !== 'mirror-content')
    .forEach((row) => rows.push({
      id: row.id,
      label: row.label,
      status: REQUIREMENT_STATUS[row.status] || 'not_checked',
      detail: row.detail,
      ...(row.status === 'pending' ? { where: 'After the cluster is installed' } : {})
    }));
  return dedupe(rows);
}


// ---- Managed installation tools (O5.1a) ----------------------------------------------------------

/**
 * Map the server-side tools inventory into artifact rows and a compact readiness summary.
 * Browser-supplied status is never authoritative: only what the server returned.
 */
export function toolsFromInventory(toolsInventory, { disconnected = false } = {}) {
  const tools = Array.isArray(toolsInventory?.tools) ? toolsInventory.tools : null;
  if (!tools) return null;

  const byId = Object.fromEntries(tools.map((tool) => [tool.id, tool]));
  const rows = [];
  const pushTool = (id, name, kind = 'tool') => {
    const tool = byId[id];
    if (!tool) return;
    const required = tool.requirement === 'required' || (tool.requirement === 'conditional' && disconnected);
    const state = tool.state || 'not_available';
    const detected = tool.detected || null;
    let status = 'missing';
    let statusNote = tool.stateLabel || state;
    let detail = '';
    if (state === 'available_verified' && detected?.versionStatus === 'match') {
      status = 'referenced';
      statusNote = detected.source === 'managed' ? 'Verified (managed storage)'
        : detected.source === 'mounted' ? 'Verified (administrator-provided)'
          : 'Verified';
      detail = `${detected.version || 'Prepared'} · ${detected.trustLabel || 'verified'} · ${detected.locationLabel || 'Preflight'}. Configuration files are ready separately; generate the Agent ISO on the Installation Console when ready.`;
    } else if (state === 'available_image' && (detected?.versionStatus === 'match' || detected?.versionStatus === 'compatible')) {
      status = 'referenced';
      statusNote = 'Available from container image';
      detail = `${detected.version || 'Present'} · ${detected.locationLabel || 'image'}. Version matches the selected release.`;
    } else if (state === 'available_image' || state === 'version_mismatch' || state === 'architecture_mismatch') {
      status = 'missing';
      statusNote = state === 'architecture_mismatch' ? 'Incompatible architecture' : 'Incompatible';
      detail = detected?.versionReason || detected?.version
        ? `${detected.version || 'Present'} · ${detected.versionReason || 'Does not match the selected release.'}`
        : 'Present but not suitable for the selected release. Prepare a matching copy in Installation Tools.';
    } else if (state === 'verification_failed') {
      status = 'missing';
      statusNote = 'Verification failed';
      detail = tool.operation?.error || 'The archive could not be verified. Do not use it.';
    } else if (state === 'needs_verification_files') {
      status = 'missing';
      statusNote = 'Needs verification files';
      detail = 'Upload sha256sum.txt.gpg (and the archive) so Preflight can verify the binary.';
    } else if (state === 'insufficient_storage') {
      status = 'missing';
      statusNote = 'Insufficient storage';
      detail = 'Free space or remove managed tools before preparing this one.';
    } else if (!required && disconnected === false && id === 'oc-mirror') {
      status = 'pending_external';
      statusNote = 'Optional';
      detail = 'Not needed for a connected installation.';
    } else {
      status = 'missing';
      statusNote = 'Not available';
      detail = required
        ? 'Prepare the matching tool in Installation Tools before generating boot media.'
        : 'Optional for this installation mode.';
    }
    rows.push({
      id: `tool-${id}`,
      name,
      kind,
      producedBy: 'Preflight (Installation Tools)',
      where: detected?.locationLabel || 'Installation Tools',
      status,
      statusLabel: ARTIFACT_STATUSES[status],
      statusNote,
      toolState: state,
      toolId: id,
      sensitive: false,
      sha256: '',
      checksumWithheld: false,
      detail,
      required
    });
  };

  pushTool('openshift-install', 'openshift-install (matching the release)');
  pushTool('oc', 'oc client');
  if (disconnected || byId['oc-mirror']) pushTool('oc-mirror', 'oc-mirror');

  const required = rows.filter((row) => row.required);
  const ready = required.every((row) => row.status === 'referenced');
  const anyMissing = required.some((row) => row.status === 'missing');
  const summaryStatus = ready ? 'ready' : anyMissing ? 'needs_configuration' : 'not_verified';
  return {
    rows,
    summaryStatus,
    summaryLabel: ready ? 'Prepared' : anyMissing ? 'Unavailable or incompatible' : 'Not verified',
    inventory: toolsInventory
  };
}

// ---- Artifact inventory --------------------------------------------------------------------------

// A checksum of a file that holds credentials would let anyone who can guess a low-entropy secret
// confirm the guess. Such a file is listed without one.
const entry = (value) => ({
  ...value,
  sha256: value.sensitive ? '' : value.sha256,
  checksumWithheld: Boolean(value.sensitive),
  statusLabel: ARTIFACT_STATUSES[value.status]
});

export function buildArtifactInventory({ config, generated, disconnected, prerequisites, validationOk, toolsInventory = null }) {
  const items = [];
  const art = generated?.artifacts || null;
  const checksum = (name) => art?.checksums?.[name] || '';
  const why = validationOk ? 'Generation did not produce it.' : 'Fix the configuration first. Generation stops at the first invalid form.';

  const generatedItem = (id, name, text_, extra = {}) => items.push(entry({
    id, name, kind: 'config', producedBy: 'Preflight', where: 'Handoff bundle',
    status: text_ ? 'generated' : 'missing',
    sensitive: false,
    sha256: text_ ? checksum(name) || sha256Text(text_) : '',
    detail: text_
      ? 'Built from the current form by the same builder the preview uses. Held in memory until you download or prepare the bundle.'
      : why,
    ...extra
  }));

  generatedItem('install-config', 'install-config.yaml', generated?.installConfig, {
    sensitive: true,
    note: 'Embeds the pull secret and SSH key in the real file.'
  });
  generatedItem('agent-config', 'agent-config.yaml', generated?.agentConfig);
  Object.keys(generated?.additionalManifests || {}).sort().forEach((rel) => {
    items.push(entry({
      id: `manifest-${rel}`, name: rel, kind: 'config', producedBy: 'Preflight', where: 'Handoff bundle',
      status: 'generated', sensitive: false,
      sha256: sha256Text(generated.additionalManifests[rel]),
      detail: 'Additional installer manifest from the kernel-argument settings.'
    }));
  });

  if (art?.imageset) {
    generatedItem('imageset-config', 'imageset-config.yaml', art.imageset);
  } else if (art?.planning) {
    items.push(entry({
      id: 'imageset-config', name: 'imageset-config.yaml', kind: 'mirror', producedBy: 'Preflight', where: 'Not produced',
      status: 'missing', sensitive: false, sha256: '',
      detail: 'Only a minor version was entered, so there is a planning file and no executable mirror plan. Enter a full release, or a highest release to mirror, to produce one.'
    }));
  } else if (disconnected) {
    items.push(entry({
      id: 'imageset-config', name: 'imageset-config.yaml', kind: 'mirror', producedBy: 'Preflight', where: 'Not produced',
      status: 'missing', sensitive: false, sha256: '', detail: why
    }));
  }
  if (art?.transfer) generatedItem('transfer', 'TRANSFER.md', art.transfer, { kind: 'doc' });
  if (art?.postInstall?.idms) generatedItem('post-install-idms', 'post-install/idms-preflight-preview.yaml', art.postInstall.idms, { kind: 'preview' });
  if (art?.postInstall?.itms) generatedItem('post-install-itms', 'post-install/itms-preflight-preview.yaml', art.postInstall.itms, { kind: 'preview' });
  if (text(config.additional_trust_bundle)) {
    items.push(entry({
      id: 'trust-bundle', name: 'trust/additional-trust-bundle.pem', kind: 'trust', producedBy: 'You (copied from the form)', where: 'Handoff bundle, when credentials are included',
      status: generated ? 'generated' : 'missing', sensitive: false, sha256: '',
      detail: 'The mirror registry CA you pasted. Public certificates only. Whether the registry accepts it was not checked.'
    }));
  }

  // Installation tools: prefer the managed tools inventory (O5.1a). Fall back to the
  // legacy pod-path probe only when the inventory was not supplied.
  const fromInventory = toolsFromInventory(toolsInventory, { disconnected });
  if (fromInventory) {
    fromInventory.rows.forEach((row) => items.push(entry({
      id: row.id,
      name: row.name,
      kind: row.kind,
      producedBy: row.producedBy,
      where: row.where,
      status: row.status,
      sensitive: false,
      sha256: '',
      detail: row.detail,
      note: row.statusNote,
      toolState: row.toolState,
      toolId: row.toolId
    })));
  } else {
    const installer = prerequisites?.checks?.find((row) => row.id === 'openshift-install');
    const oc = prerequisites?.checks?.find((row) => row.id === 'oc');
    items.push(entry({
      id: 'tool-openshift-install', name: 'openshift-install (matching the release)', kind: 'tool', producedBy: 'Preflight (Installation Tools)', where: 'Installation Tools',
      status: installer?.status === 'pass' ? 'referenced' : 'missing', sensitive: false, sha256: '',
      detail: installer?.status === 'pass'
        ? 'A copy is present. Confirm it matches the selected release in Installation Tools before creating boot media.'
        : 'Not available. Use Download & Prepare (or Upload & Prepare when disconnected) in Installation Tools.'
    }));
    items.push(entry({
      id: 'tool-oc', name: 'oc client', kind: 'tool', producedBy: 'Preflight (Installation Tools)', where: 'Installation Tools',
      status: oc?.status === 'pass' ? 'referenced' : 'missing', sensitive: false, sha256: '',
      detail: oc?.status === 'pass'
        ? 'A copy is present. Confirm it matches the selected release minor in Installation Tools.'
        : 'Not available. Prepare a matching oc in Installation Tools.'
    }));
  }
  if (disconnected) {
    items.push(entry({
      id: 'mirror-archive', name: 'oc-mirror archive', kind: 'mirror', producedBy: 'You (oc-mirror on a connected staging host)', where: 'Staging host',
      status: 'pending_external', sensitive: false, sha256: '',
      detail: 'Created by running oc-mirror with imageset-config.yaml. Preflight does not run it and cannot see the result.'
    }));
    items.push(entry({
      id: 'mirror-content', name: 'Release content in the mirror registry', kind: 'mirror', producedBy: 'You (oc-mirror, disk to mirror)', where: 'Mirror registry',
      status: 'pending_external', sensitive: false, sha256: '',
      detail: 'Not read by Preflight. Presence and path layout are unverified.'
    }));
  }

  const arch = ARCH_FILE_NAME[text(config.architecture) || 'amd64'];
  const named = (suffix) => (arch ? `agent.${arch}${suffix}` : `agent.<architecture>${suffix}`);
  const nameNote = arch === 'x86_64'
    ? 'File name as documented for x86_64.'
    : 'Named for the architecture. Read the exact name from the directory the installer writes.';
  items.push(entry({
    id: 'boot-iso', name: named('.iso'), kind: 'boot',
    producedBy: 'Preflight Installation Console (Generate ISO) or openshift-install agent create image',
    where: 'Installation Console or installer host',
    status: 'pending_external', sensitive: false, sha256: '',
    detail: `Not created yet. Prefer Generate ISO on the Installation Console when tools are prepared. ${nameNote}`
  }));
  [['boot-pxe-kernel', '-vmlinuz', 'Kernel'], ['boot-pxe-initrd', '-initrd.img', 'Initial RAM disk'], ['boot-pxe-rootfs', '-rootfs.img', 'Root file system']].forEach(([id, suffix, what]) => {
    items.push(entry({
      id, name: `boot-artifacts/${named(suffix)}`, kind: 'boot',
      producedBy: 'Preflight Installation Console (Generate PXE) or openshift-install agent create pxe-files',
      where: 'Installation Console or installer host, then your boot server',
      status: 'pending_external', sensitive: false, sha256: '',
      detail: `${what}. Not created yet. Prefer Generate PXE on the Installation Console when tools are prepared. ${nameNote}`
    }));
  });
  items.push(entry({
    id: 'boot-pxe-ipxe', name: `boot-artifacts/${named('.ipxe')}`, kind: 'boot',
    producedBy: 'Preflight Installation Console (Generate PXE) or openshift-install agent create pxe-files',
    where: 'Installation Console or installer host, then your boot server',
    status: 'pending_external', sensitive: false, sha256: '',
    detail: text(config.boot_artifacts_base_url)
      ? 'An iPXE script. The installer writes it because the boot artifacts base URL is set. Upload the files to exactly that URL.'
      : 'The installer writes an iPXE script only when the boot artifacts base URL is set, and it is not. Supply your own boot loader entry or set the URL.'
  }));
  return items;
}

// ---- ISO and PXE ---------------------------------------------------------------------------------

function mediaStages({ artifactsState, prerequisites, kind, toolsInventory = null, disconnected = false }) {
  const fromInventory = toolsFromInventory(toolsInventory, { disconnected });
  let toolsStatus = 'pending';
  let toolsDetail = 'openshift-install (matching the release) and oc are needed. Prepare them in Installation Tools.';
  if (fromInventory) {
    if (fromInventory.summaryStatus === 'ready') {
      toolsStatus = 'done';
      toolsDetail = 'Required installation tools are prepared and verified for the selected release. Boot media is still not created.';
    } else {
      toolsStatus = 'pending';
      toolsDetail = 'Required installation tools are missing, incompatible or unverified. Use Installation Tools before creating boot media.';
    }
  } else {
    const found = ['openshift-install', 'oc'].every((id) => prerequisites?.checks?.find((row) => row.id === id)?.status === 'pass');
    toolsStatus = found ? 'not_checked' : 'pending';
    toolsDetail = found
      ? 'openshift-install and oc are present. Confirm versions in Installation Tools; Agent ISO generation uses the managed installer on the Installation Console.'
      : toolsDetail;
  }
  return [
    {
      id: 'config', label: 'Configuration generated',
      status: artifactsState === 'ready' ? 'done' : 'pending',
      detail: artifactsState === 'ready'
        ? 'install-config.yaml and agent-config.yaml are built. That is configuration text, not boot media.'
        : 'Not yet. See Installation files.'
    },
    {
      id: 'tools', label: 'Required tools available',
      status: toolsStatus,
      detail: toolsDetail
    },
    {
      id: 'created', label: kind === 'iso' ? 'ISO created' : 'PXE files created',
      status: 'pending',
      detail: kind === 'iso'
        ? 'Not created yet. On the Installation Console, Generate ISO uses the prepared openshift-install.'
        : 'Not created yet. On the Installation Console, Generate PXE uses the prepared openshift-install (agent create pxe-files).'
    },
    {
      id: 'verified', label: 'Verified by a boot test',
      status: 'not_checked',
      detail: 'No node has been booted from it. Preflight does not boot machines.'
    }
  ];
}

function buildMedia({ kind, config, disconnected, artifactsState, prerequisites, toolsInventory = null }) {
  const arch = ARCH_FILE_NAME[text(config.architecture) || 'amd64'];
  const iso = kind === 'iso';
  const dir = '<install-dir>';
  const commands = [
    `mkdir ${dir}`,
    `cp -r config/. ${dir}/   # copy, do not move: the installer consumes the files in the install directory`,
    iso
      ? `openshift-install agent create image --dir ${dir}`
      : `openshift-install agent create pxe-files --dir ${dir}`
  ];
  const notes = iso
    ? [
      'The installer writes one ISO into the install directory. Make it reachable by every node: virtual media through the BMC, a USB stick, or another way you already use.',
      'Creating an ISO does not install the cluster. Booting the nodes from it starts the installation.',
      ...(disconnected ? ['In a disconnected install the host that creates the image must be able to read the release from your mirror registry. Preflight did not check that access.'] : [])
    ]
    : [
      'The installer writes a boot-artifacts directory. The set of files varies with the architecture. Upload them where your boot infrastructure serves them.',
      text(config.boot_artifacts_base_url)
        ? `The iPXE script points at ${text(config.boot_artifacts_base_url)}. The files must be uploaded to exactly that location.`
        : 'No boot artifacts base URL is set, so the installer will not write an iPXE script.',
      'Your DHCP, TFTP or HTTP boot servers and the nodes\' firmware boot order are yours. Preflight did not check any of them.',
      ...(disconnected ? ['In a disconnected install the host that creates the files must be able to read the release from your mirror registry. Preflight did not check that access.'] : [])
    ];
  return {
    id: kind,
    title: iso ? 'Bootable ISO' : 'PXE boot files',
    executedByPreflight: false,
    stages: mediaStages({ artifactsState, prerequisites, kind, toolsInventory, disconnected }),
    inputs: ['config/install-config.yaml', 'config/agent-config.yaml', ...(config.kernel_arguments ? ['config/openshift/ (additional manifests)'] : [])],
    commands,
    commandNote: 'Run these yourself. Preflight does not run them.',
    expectedArtifacts: iso ? ['boot-iso'] : ['boot-pxe-kernel', 'boot-pxe-initrd', 'boot-pxe-rootfs', 'boot-pxe-ipxe'],
    architectureFileName: arch || '',
    notes
  };
}

function mediaRows({ kind, config, disconnected, artifactsState, prerequisites, validation, toolsInventory = null }) {
  const { rows, add } = makeRows();
  const pairing = (validation.releaseChecks || []).find((row) => row.id === 'installer-pairing');
  const stages = mediaStages({ artifactsState, prerequisites, kind, toolsInventory, disconnected });
  add(`${kind}-config`, 'Configuration generated', stages[0].status === 'done' ? 'pass' : 'pending', stages[0].detail);
  const toolsRowStatus = stages[1].status === 'done' ? 'pass' : (stages[1].status === 'not_checked' ? 'not_checked' : 'pending');
  add(`${kind}-tools`, 'Required installation tools', toolsRowStatus, stages[1].detail, { where: 'Installation Tools' });
  if (pairing) rows.push({ ...pairing, id: `${kind}-installer-pairing` });
  if (disconnected) {
    add(`${kind}-mirror-access`, 'The host that creates the media can read the release from the mirror', 'pending',
      'Preflight did not check access to the mirror registry.', { where: 'Installer host' });
  }
  if (kind === 'pxe') {
    const base = text(config.boot_artifacts_base_url);
    if (!base) {
      add('pxe-base-url', 'Boot artifacts base URL', 'info', 'Not set. The installer writes no iPXE script without it.');
    } else if (!/^https?:\/\/[^\s/]+/i.test(base)) {
      add('pxe-base-url', 'Boot artifacts base URL', 'fail', 'It must start with http:// or https:// and name a host.');
    } else {
      add('pxe-base-url', 'Boot artifacts base URL', 'pass', 'Format is valid. Nothing was uploaded there and the server was not contacted.');
    }
    add('pxe-infrastructure', 'DHCP, TFTP or HTTP boot servers serve the files', 'pending',
      'Your boot infrastructure must offer the kernel, initrd and rootfs to the nodes. Preflight does not check it.', { where: 'Boot infrastructure' });
  } else {
    add('iso-delivery', 'The ISO is delivered to each node', 'pending',
      'Mount it as virtual media, write it to a USB stick, or use your own method. Preflight does not contact the BMC.', { where: 'Boot infrastructure' });
  }
  add(`${kind}-created`, kind === 'iso' ? 'ISO created' : 'PXE files created', 'pending', stages[2].detail, { where: 'Installer host' });
  add(`${kind}-verified`, 'Verified by a boot test', 'not_checked', stages[3].detail);
  return dedupe(rows);
}

// ---- Model ---------------------------------------------------------------------------------------

/**
 * @param {object} args
 * @param {object} args.config       normalized installer form (read for names, hosts, addresses; never copied)
 * @param {object} args.rawInput     the request as it arrived, before defaults were filled in
 * @param {object} args.validation   validateAgentInstaller result (errors, warnings, releaseChecks, checks)
 * @param {object|null} args.generated generateAgentInstallerFiles result, or null when the form is invalid
 * @param {boolean} args.disconnected
 * @param {object} [args.readiness]  the O1 readiness report (its registry rows are reused)
 * @param {object} [args.prerequisites] buildInstallerPrerequisites result
 * @param {{enabled:boolean, reason:string}} [args.executionGate]
 */
export function buildInstallHandoff({
  config, rawInput = {}, validation, generated = null, disconnected = false,
  readiness = null, prerequisites = null, toolsInventory = null,
  executionGate = { enabled: false, reason: '' }
}) {
  const validationOk = validation.valid === true;
  const bodies = {
    cluster: clusterRows({ config, rawInput, validation, disconnected }),
    nodes: nodeRows({ config, validation })
  };
  if (disconnected) bodies.disconnected = disconnectedRows({ validation, generated, readiness });

  const inventory = buildArtifactInventory({ config, generated, disconnected, prerequisites, validationOk, toolsInventory });
  const toolsSummary = toolsFromInventory(toolsInventory, { disconnected });

  // Installation files: what Preflight itself builds.
  const fileRows = makeRows();
  // Configuration files only. Installation tools are inventoried separately and must not
  // flip the Installation files capability to Needs configuration.
  inventory.filter((item) => item.kind !== 'tool' && item.kind !== 'boot' && (item.producedBy.startsWith('Preflight') || item.id === 'trust-bundle')).forEach((item) => {
    fileRows.add(`file-${item.id}`, item.name,
      item.status === 'generated' ? 'pass' : (item.id === 'imageset-config' && !disconnected ? 'info' : 'fail'),
      item.detail);
  });
  if (!inventory.some((item) => item.id === 'imageset-config') && !disconnected) {
    fileRows.add('file-imageset-config', 'imageset-config.yaml', 'info', 'Not needed for a connected install.');
  }
  fileRows.add('files-are-text', 'Generated files are configuration text', 'info',
    'They are not boot media. Boot media is created by openshift-install, outside Preflight.');
  bodies.artifacts = dedupe(fileRows.rows);

  const stateOf = {};
  const computed = {};
  const build = (id, rawRows, extra = {}) => {
    const rows = normalizeRowIds(rawRows);
    const own = stateFromRows(rows);
    const unresolved = (DEPENDENCIES[id] || []).filter((dep) => stateOf[dep] && ['needs_configuration', 'blocked'].includes(stateOf[dep]));
    const state = unresolved.length ? 'blocked' : own;
    stateOf[id] = state;
    computed[id] = {
      id,
      label: CAPABILITY_LABELS[id],
      state,
      ownState: own,
      stateLabel: CAPABILITY_STATES[state],
      blockedBy: unresolved,
      rows,
      ...extra
    };
  };

  build('cluster', bodies.cluster, {
    summary: 'Release, architecture, identity, network ranges and credentials.'
  });
  build('nodes', bodies.nodes, {
    summary: 'Roles, MAC addresses, addressing, bonds, disks, BMC records and the infrastructure the nodes need.'
  });
  if (disconnected) {
    build('disconnected', bodies.disconnected, {
      summary: 'Mirror mappings, registry trust, pull-secret coverage and the content that must already be in the mirror.'
    });
  }
  build('artifacts', bodies.artifacts, {
    summary: 'Configuration files Preflight builds from the form. Generated files are not a completed installation.'
  });

  const media = {
    iso: buildMedia({ kind: 'iso', config, disconnected, artifactsState: stateOf.artifacts, prerequisites, toolsInventory }),
    pxe: buildMedia({ kind: 'pxe', config, disconnected, artifactsState: stateOf.artifacts, prerequisites, toolsInventory })
  };
  build('iso', mediaRows({ kind: 'iso', config, disconnected, artifactsState: stateOf.artifacts, prerequisites, validation, toolsInventory }), {
    summary: 'Agent ISO can be generated in Preflight (Installation Console) when a verified openshift-install is prepared. This handoff still documents the external command for Method A.'
  });
  build('pxe', mediaRows({ kind: 'pxe', config, disconnected, artifactsState: stateOf.artifacts, prerequisites, validation, toolsInventory }), {
    summary: 'PXE boot files can be created on the Installation Console. Your boot infrastructure still serves them to the nodes.'
  });

  const bundleRows = makeRows();
  bundleRows.add('bundle-inputs', 'Installation files can be assembled', stateOf.artifacts === 'blocked' || stateOf.artifacts === 'needs_configuration' ? 'fail' : 'pass',
    stateOf.artifacts === 'ready' ? 'Preflight can write the handoff bundle now.' : 'Fix the configuration first.');
  bundleRows.add('bundle-pending', 'Items the bundle lists but does not contain', 'info',
    'Boot media, mirror content, DNS, DHCP and tools are outside Preflight. The bundle names each one.');
  build('bundle', bundleRows.rows, {
    summary: 'One download with the files, the status of every artifact, the prerequisites and the instructions.'
  });

  const gateRows = makeRows();
  gateRows.add('execution-gate', 'Generic installer run endpoint', 'unavailable',
    executionGate.reason || 'POST /api/openshift-agent/run stays closed. Use Generate ISO and Start monitoring on the Installation Console.');
  stateOf.execution = 'blocked';
  computed.execution = {
    id: 'execution',
    label: CAPABILITY_LABELS.execution,
    state: 'blocked',
    ownState: 'blocked',
    stateLabel: CAPABILITY_STATES.blocked,
    blockedBy: ['execution-gate'],
    rows: gateRows.rows,
    summary: 'Legacy /run stays closed. Prepare tools, Generate ISO, monitor and verify on the Installation Console.'
  };

  const capabilities = CAPABILITY_ORDER.filter((id) => computed[id]).map((id) => computed[id]);

  // Pending rows are the external work. One list, grouped by capability.
  const external = [];
  capabilities.forEach((capability) => {
    capability.rows.filter((row) => row.status === 'pending').forEach((row) => {
      external.push({ id: row.id, capability: capability.id, label: row.label, detail: row.detail, where: row.where || '' });
    });
  });
  // Boot media is already listed by the ISO and PXE rows. Mirror items are listed here once.
  inventory.filter((item) => item.status === 'pending_external' && item.kind !== 'boot').forEach((item) => {
    if (!external.some((row) => row.id === item.id)) {
      external.push({ id: item.id, capability: 'disconnected', label: item.name, detail: item.detail, where: item.where });
    }
  });

  // Conditions that may already be true. Preflight cannot see them, so they are not tasks.
  const unverified = [];
  capabilities.forEach((capability) => {
    capability.rows.filter((row) => row.status === 'not_checked').forEach((row) => {
      unverified.push({ id: row.id, capability: capability.id, label: row.label, detail: row.detail });
    });
  });

  const notVerified = unverified.length;
  const configurationComplete = ['cluster', 'nodes', 'disconnected']
    .filter((id) => stateOf[id])
    .every((id) => !['needs_configuration', 'blocked'].includes(stateOf[id]));
  const generatedCount = inventory.filter((item) => item.status === 'generated').length;
  const outstanding = external.length;
  const dns = expectedDnsRecords(config);

  const attention = [];
  const seenAttention = new Set();
  const pushAttention = (id, title, detail) => {
    if (seenAttention.has(id)) return;
    seenAttention.add(id);
    attention.push({ id, title, detail });
  };
  capabilities.forEach((capability) => {
    capability.rows.filter((row) => ['blocked', 'fail', 'warn'].includes(row.status)).forEach((row) => {
      // Group repeated disk warnings under one attention item.
      const key = row.id.startsWith('node-disk') || /no root device hint/i.test(row.label || '') || /no root device hint/i.test(row.detail || '')
        ? 'installation-disks'
        : row.id.startsWith('example') || row.id === 'example-values'
          ? 'example-values'
          : row.id;
      if (key === 'installation-disks') {
        pushAttention('installation-disks', 'Installation disks not specified', 'One or more nodes have no root device hint. Review hosts with multiple disks.');
      } else if (key === 'example-values') {
        pushAttention('example-values', 'Review example cluster settings', row.detail || 'Cluster name, domain, network or VIPs still match the defaults.');
      } else {
        pushAttention(row.id, row.label, row.detail || '');
      }
    });
  });
  if (toolsSummary && toolsSummary.summaryStatus !== 'ready') {
    const missingInstaller = toolsSummary.rows.find((row) => row.toolId === 'openshift-install' && row.status === 'missing');
    if (missingInstaller) {
      pushAttention('tool-openshift-install', 'OpenShift Installer unavailable', 'Prepare the matching installer before generating boot media.');
    }
  }

  const toolsStatusLabel = toolsSummary
    ? toolsSummary.summaryLabel
    : (['openshift-install', 'oc'].every((id) => prerequisites?.checks?.find((row) => row.id === id)?.status === 'pass') ? 'Present (versions not confirmed)' : 'Not available');

  const summary = {
    configurationComplete,
    filesGenerated: generatedCount > 0,
    generatedFiles: generatedCount,
    canExportBundle: stateOf.bundle === 'ready',
    bootMediaCreated: false,
    bootMediaVerified: false,
    externalActions: outstanding,
    notVerifiedChecks: unverified.length,
    installationReady: false,
    executionEnabled: executionGate.enabled === true,
    methodLabel: 'Agent-based Installer',
    clusterName: text(config.cluster_name) || '',
    release: text(config.openshift_version) || '',
    connectivity: disconnected ? 'Disconnected' : 'Connected',
    configurationStatus: generatedCount > 0 && configurationComplete ? 'Generated' : (configurationComplete ? 'Ready to generate' : 'Needs attention'),
    infrastructureStatus: 'Not verified',
    toolsStatus: toolsStatusLabel,
    bootMediaStatus: 'Not created',
    attention,
    headline: !configurationComplete
      ? 'The configuration needs changes before the files can be trusted.'
      : `Configuration is complete and ${plural(generatedCount, 'file')} can be generated. ${plural(outstanding, 'task')} outside Preflight ${outstanding === 1 ? 'is' : 'are'} still needed and ${plural(notVerified, 'condition')} ${notVerified === 1 ? 'is' : 'are'} not verified. This is not an installation-ready result.`
  };

  return {
    format: HANDOFF_FORMAT,
    contractVersion: READINESS_CONTRACT_VERSION,
    statePrecedence: [...STATE_PRECEDENCE],
    mode: disconnected ? 'disconnected' : 'connected',
    capabilities,
    summary,
    artifacts: inventory,
    tools: toolsSummary ? {
      status: toolsSummary.summaryStatus,
      label: toolsSummary.summaryLabel,
      rows: toolsSummary.rows.map((row) => ({
        id: row.toolId,
        name: row.name,
        status: row.status,
        statusNote: row.statusNote,
        toolState: row.toolState,
        detail: row.detail,
        required: row.required
      }))
    } : null,
    media,
    external,
    unverified,
    dns,
    steps: buildSteps({ capabilities, stateOf, config, disconnected, dns, toolsSummary }),
    limits: [
      'Generating configuration files is not producing a bootable ISO or PXE files.',
      'Preflight did not contact DNS, DHCP, a BMC, a registry, a switch or any node.',
      'Preflight did not run openshift-install, oc-mirror or oc.',
      'Nothing here proves that the installer accepts these files.'
    ]
  };
}

function buildSteps({ capabilities, stateOf, config, disconnected, dns, toolsSummary = null }) {
  const steps = [];
  const push = (label, detail) => steps.push({ n: steps.length + 1, label, detail });
  const broken = capabilities
    .filter((capability) => capability.id !== 'execution'
      && (capability.state === 'needs_configuration' || (capability.state === 'blocked' && capability.blockedBy.length === 0)))
    .map((capability) => capability.label);
  if (broken.length) push('Fix the configuration', `Resolve the failed or unsupported checks in: ${broken.join(', ')}.`);
  push('Review the generated files', 'Read install-config.yaml and agent-config.yaml. Replace any value that is still an example.');
  if (disconnected) {
    push('Populate the mirror', 'On a connected staging host, run oc-mirror with imageset-config.yaml (commands are in TRANSFER.md), then load the content into the mirror registry. Confirm the release is there.');
    push('Trust the mirror registry', 'The nodes need the mirror registry CA, and the pull secret needs an entry for the mirror host.');
  }
  if (dns.length) push('Create DNS records', dns.map((record) => `${record.name} -> ${record.target || '(address not set)'}`).join('; '));
  const cfg = Array.isArray(config.nodes) ? config.nodes : [];
  if (cfg.some((node) => node.networkMode !== 'static')) push('Prepare DHCP', 'Reserve an address per MAC for every DHCP node, including the rendezvous IP for a control plane node.');
  push('Open the network path', 'Allow TCP 8090 from every node to the rendezvous host. Make sure the nodes can reach a time source.');
  const tools = toolDownloads({ version: config.openshift_version, architecture: config.architecture });
  push('Prepare the installer tools', toolsSummary && toolsSummary.summaryStatus === 'ready'
    ? 'Required tools are prepared in Preflight for this release. Use Generate ISO on the Installation Console, or the Method A commands in the bundle.'
    : (tools
      ? `Prepare openshift-install and oc for ${text(config.openshift_version) || 'the selected release'} in Installation Tools (Download & Prepare or Upload & Prepare). Workstation downloads remain available as a secondary option.`
      : 'Prepare openshift-install and oc that match the release in Installation Tools.'));
  push('Create the boot media', 'Preferred: Installation Console → Generate ISO (managed openshift-install). Alternative: follow instructions/ISO.md or instructions/PXE.md in the bundle.');
  push('Deliver the media', 'Mount the ISO or serve the PXE files. Set each node\'s boot order.');
  push('Boot and monitor', 'Boot the nodes from the media, then use Start monitoring on the Installation Console. Verify when bootstrap completes.');
  return steps;
}

// ---- Handoff bundle ------------------------------------------------------------------------------

function markdownTable(rows) {
  return rows.map((row) => `| ${row.join(' | ')} |`).join('\n');
}

const statusWord = { pass: 'Passed', blocked: 'Blocked (unsupported or unsafe)', fail: 'Failed', warn: 'Warning', not_checked: 'Not checked', pending: 'Needs action outside Preflight', info: 'Note', unavailable: 'Not available' };

export function renderReadinessReport(handoff, { clusterLabel = '' } = {}) {
  const lines = [
    `# Installation readiness${clusterLabel ? ` — ${clusterLabel}` : ''}`,
    '',
    handoff.summary.headline,
    '',
    '**Installation ready: no.** Nodes are not booted yet. Use Generate ISO and Start monitoring on the Installation Console when tools are prepared; items below remain outside what this handoff verified.',
    ''
  ];
  handoff.capabilities.forEach((capability) => {
    lines.push(`## ${capability.label}: ${capability.stateLabel}`, '', capability.summary, '');
    if (capability.blockedBy.length) lines.push(`Blocked by: ${capability.blockedBy.join(', ')}.`, '');
    capability.rows.forEach((row) => {
      lines.push(`- **${statusWord[row.status] || row.status}** — ${row.label}${row.detail ? `: ${row.detail}` : ''}`);
    });
    lines.push('');
  });
  lines.push('## What this does not prove', '', ...handoff.limits.map((limit) => `- ${limit}`), '');
  return lines.join('\n');
}

function renderMediaInstructions(media, handoff, includeSecrets) {
  const lines = [
    `# ${media.title}`,
    '',
    ...(includeSecrets ? [] : [
      '> **Credentials are withheld from this bundle.** config/install-config.redacted.yaml is a redacted copy and cannot create media.',
      '> Export the bundle again with credentials included (or generate the real files in Preflight) before running the commands below.',
      ''
    ]),
    'Preflight prepared the inputs. It did not create anything below. Run these commands yourself, on a host that has `openshift-install` and `oc` matching the release.',
    '',
    '## Stages',
    ''
  ];
  media.stages.forEach((stage) => {
    const mark = { done: 'done', pending: 'pending', not_checked: 'not checked' }[stage.status];
    lines.push(`- **${stage.label}** (${mark}): ${stage.detail}`);
  });
  lines.push('', '## Commands', '', '```bash', ...media.commands, '```', '', media.commandNote, '', '## Notes', '');
  media.notes.forEach((note) => lines.push(`- ${note}`));
  lines.push('', '## Expected files (created by the installer, not by Preflight)', '');
  handoff.artifacts.filter((item) => media.expectedArtifacts.includes(item.id)).forEach((item) => {
    lines.push(`- \`${item.name}\` — ${item.detail}`);
  });
  lines.push('');
  return lines.join('\n');
}

function renderHandoffSummary(handoff, { clusterLabel, includeSecrets, bundlePaths }) {
  const lines = [
    `# OpenShift installation handoff${clusterLabel ? ` — ${clusterLabel}` : ''}`,
    '',
    handoff.summary.headline,
    '',
    ...(includeSecrets ? [
      '> **This bundle contains credentials.** config/install-config.yaml and credentials/pull-secret.json hold your pull secret and SSH public key.',
      '> Treat the ZIP like a password: do not mail, commit, attach or share it, store it only where you store other secrets, and delete it when the boot media is built.',
      ''
    ] : []),
    `Mode: ${handoff.mode}. Credentials in this bundle: ${includeSecrets ? 'included (pull secret and SSH key are in config/install-config.yaml and credentials/)' : 'withheld (config/install-config.redacted.yaml is a redacted copy and cannot be used to install)'}.`,
    '',
    '## Readiness by capability',
    '',
    markdownTable([['Capability', 'State'], ['---', '---'], ...handoff.capabilities.map((capability) => [capability.label, capability.stateLabel])]),
    '',
    '## Artifacts',
    '',
    markdownTable([['Artifact', 'Status', 'Made by', 'In this bundle'], ['---', '---', '---', '---'],
      ...handoff.artifacts.map((item) => [item.name, item.statusLabel, item.producedBy, bundlePaths[item.id] || '—'])]),
    '',
    '## Before the nodes boot',
    '',
    ...handoff.steps.map((step) => `${step.n}. **${step.label}.** ${step.detail}`),
    '',
    '## Tasks outside Preflight',
    '',
    ...(handoff.external.length ? handoff.external.map((row) => `- ${row.label}${row.where ? ` (${row.where})` : ''}`) : ['- Nothing listed.']),
    '',
    '## Conditions Preflight could not verify',
    '',
    ...(handoff.unverified.length ? handoff.unverified.map((row) => `- ${row.label}`) : ['- Nothing listed.']),
    '',
    '## What this does not prove',
    '',
    ...handoff.limits.map((limit) => `- ${limit}`),
    '',
    'See READINESS.md for every check, instructions/ for the boot media steps, and handoff-manifest.yaml for the machine-readable inventory.',
    ''
  ];
  return lines.join('\n');
}

function renderDisconnectedInstructions(handoff) {
  const lines = [
    '# Disconnected installation',
    '',
    'Preflight did not run oc-mirror, copy an image or contact a registry. `mirror/TRANSFER.md` has the staging and destination commands.',
    ''
  ];
  const caps = handoff.capabilities.find((capability) => capability.id === 'disconnected');
  (caps?.rows || []).forEach((row) => {
    lines.push(`- **${statusWord[row.status] || row.status}** — ${row.label}${row.detail ? `: ${row.detail}` : ''}`);
  });
  lines.push('');
  return lines.join('\n');
}

/** The YAML writer takes single-line strings. Collapse whitespace in every string. */
function oneLine(value) {
  if (typeof value === 'string') return value.replace(/\s+/g, ' ').trim();
  if (Array.isArray(value)) return value.map(oneLine);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, oneLine(child)]));
  return value;
}

/**
 * Assemble the handoff bundle from the outputs of the existing builders. Returns the files
 * (path -> text) and the manifest object. Nothing is written to disk here.
 *
 * @param {object} args
 * @param {object} args.handoff         buildInstallHandoff result
 * @param {object} args.generated       generateAgentInstallerFiles result (real, unmasked files)
 * @param {string} [args.redactedInstallConfig] masked install-config text, used when credentials are withheld
 * @param {object} args.config          normalized form (cluster identity, pull secret, trust bundle)
 * @param {boolean} [args.includeSecrets]
 * @param {Date} [args.now]
 */
export function buildHandoffBundle({ handoff, generated, redactedInstallConfig = '', config, includeSecrets = false, now = new Date() }) {
  if (!generated?.valid) {
    return { valid: false, errors: ['The configuration is not valid, so there is nothing to hand off. Fix it and try again.'], files: {}, manifest: null };
  }
  if (!handoff.summary.configurationComplete) {
    return { valid: false, errors: ['The readiness report shows the configuration needs changes. Resolve them before exporting.'], files: {}, manifest: null };
  }
  const art = generated.artifacts;
  const clusterLabel = `${text(config.cluster_name)}.${text(config.base_domain)}`;
  const files = {};
  const paths = {};
  const sensitive = new Set();
  const put = (id, rel, content, isSensitive = false) => {
    files[rel] = content;
    if (id) paths[id] = rel;
    if (isSensitive) sensitive.add(rel);
  };

  if (includeSecrets) {
    put('install-config', 'config/install-config.yaml', generated.installConfig, true);
    put(null, 'credentials/pull-secret.json', `${config.pull_secret}\n`, true);
    put(null, 'credentials/README.txt', 'Local credentials only. Do not commit, mail or attach this directory.\n');
    if (text(config.additional_trust_bundle)) put('trust-bundle', 'trust/additional-trust-bundle.pem', `${text(config.additional_trust_bundle)}\n`);
  } else {
    put('install-config', 'config/install-config.redacted.yaml', redactedInstallConfig || generated.installConfig);
  }
  put('agent-config', 'config/agent-config.yaml', generated.agentConfig);
  Object.entries(generated.additionalManifests || {}).forEach(([rel, content]) => {
    const safe = String(rel).split('/').filter((part) => part && part !== '.' && part !== '..').join('/');
    if (safe) put(`manifest-${rel}`, `config/${safe}`, content);
  });
  if (art.imageset) put('imageset-config', 'mirror/imageset-config.yaml', art.imageset);
  if (art.transfer) put('transfer', 'mirror/TRANSFER.md', art.transfer);
  if (art.postInstall?.idms) put('post-install-idms', 'mirror/post-install/idms-preflight-preview.yaml', art.postInstall.idms);
  if (art.postInstall?.itms) put('post-install-itms', 'mirror/post-install/itms-preflight-preview.yaml', art.postInstall.itms);
  put(null, 'install-artifacts-manifest.yaml', art.manifest);

  put(null, 'instructions/ISO.md', renderMediaInstructions(handoff.media.iso, handoff, includeSecrets));
  put(null, 'instructions/PXE.md', renderMediaInstructions(handoff.media.pxe, handoff, includeSecrets));
  if (handoff.mode === 'disconnected') put(null, 'instructions/DISCONNECTED.md', renderDisconnectedInstructions(handoff));
  put(null, 'READINESS.md', renderReadinessReport(handoff, { clusterLabel }));
  put(null, 'HANDOFF.md', renderHandoffSummary(handoff, { clusterLabel, includeSecrets, bundlePaths: paths }));

  const fileList = Object.keys(files).sort().map((rel) => ({
    path: rel,
    // No checksum for a file that holds credentials. The redacted copy is what a withheld bundle
    // ships, and its checksum is safe and accurate.
    sha256: sensitive.has(rel) ? '' : sha256Text(files[rel]),
    sha256_withheld: sensitive.has(rel),
    sensitive: sensitive.has(rel)
  }));

  const manifest = {
    apiVersion: 'ado.infra/v1',
    kind: HANDOFF_KIND,
    schema_version: 1,
    preflight_handoff_format: HANDOFF_FORMAT,
    readiness_contract_version: READINESS_CONTRACT_VERSION,
    generated_at: now.toISOString(),
    mode: handoff.mode,
    cluster: { name: text(config.cluster_name), base_domain: text(config.base_domain), topology: config.topology === 'sno' ? 'sno' : 'ha' },
    release: art.release,
    credentials: includeSecrets ? 'included' : 'withheld',
    installation_ready: false,
    execution_enabled: handoff.summary.executionEnabled,
    summary: {
      configuration_complete: handoff.summary.configurationComplete,
      boot_media_created: false,
      boot_media_verified: false,
      external_actions: handoff.summary.externalActions,
      not_verified_checks: handoff.summary.notVerifiedChecks
    },
    state_precedence: [...STATE_PRECEDENCE],
    capabilities: handoff.capabilities.map((capability) => ({
      id: capability.id,
      state: capability.state,
      own_state: capability.ownState,
      blocked_by: capability.blockedBy,
      rows: capability.rows.map((row) => ({ id: row.id, status: row.status }))
    })),
    artifacts: handoff.artifacts.map((item) => ({
      id: item.id,
      name: item.name,
      status: item.status,
      made_by: item.producedBy,
      path_in_bundle: paths[item.id] || '',
      sha256: item.sha256 || ''
    })),
    bundle_files: fileList,
    external_requirements: handoff.external.map((row) => ({ id: row.id, capability: row.capability, label: row.label, where: row.where })),
    does_not_prove: handoff.limits
  };
  const header = [
    'Preflight installation handoff manifest. Names, hosts, addresses, counts, dates and checksums only.',
    'It holds no pull secret, SSH key, token or certificate text, and no checksum of a file that does.'
  ];
  files['handoff-manifest.yaml'] = toYamlText(oneLine(manifest), header);
  paths.manifest = 'handoff-manifest.yaml';

  return { valid: true, errors: [], files, manifest, fileList, includeSecrets };
}
