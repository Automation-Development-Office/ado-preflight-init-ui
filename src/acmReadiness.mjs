/**
 * ACM readiness for Install methods B and C (O4.4).
 *
 * One pure function, `buildAcmReadiness`, turns the allowlisted form state and whatever hub
 * evidence the SERVER holds into a readiness result. It is a separate contract from the Agent
 * readiness (`READINESS_CONTRACT` in installHandoff.mjs), which is unchanged. It reuses that
 * contract's states, row statuses and precedence so one reader understands both.
 *
 * This module owns no validation. It calls the validators that already exist and arranges their
 * answers into rows:
 *
 *   validateInstallMethod, generateAutoshiftValues   method, repository, release, node limits
 *   resolveTargetRelease                              the one authoritative release (O4.3)
 *   assessMethodCompatibility                         documented support, hub and target
 *   enrollment planner + simulation                   Method B prerequisites and plan
 *   hub evidence (hubEvidence.mjs)                    what the server read, and when
 *
 * Nothing here makes a request, reads a Secret, contacts a BMC, runs a tool or writes a file.
 *
 * Evidence bases (every row carries one):
 *   verified     the Preflight server read it from the hub, inside the freshness period
 *   derived      worked out from the form, from shared validators or from bundled documentation
 *   attested     a person said so. Preflight cannot see it. Never becomes pass.
 *   not_checked  nobody has established it
 *
 * What a result never means:
 *   valid generated configuration  is not verified infrastructure
 *   documented Hub support         is not managed-cluster support
 *   a generated values file        is not applied configuration
 *   a configured Git repository    is not a published repository
 *   a configured BMC address       is not a reachable BMC
 *   a configured mirror            is not verified mirror content
 *   a successful simulation        is not an enrolled cluster
 * Only `acm-values` can reach Ready. `acm-handoff` stays Needs external action.
 */

import {
  CAPABILITY_STATES,
  READINESS_CONTRACT,
  STATE_PRECEDENCE,
  stateFromRows
} from './installHandoff.mjs';
import {
  INSTALL_METHOD_AGENT,
  INSTALL_METHOD_AGENT_AUTOSHIFT,
  INSTALL_METHOD_AUTOSHIFT,
  disconnectedState,
  installMethodInfo,
  installMethodOf,
  normalizeAutoshift,
  resolveValuesRepo,
  validateInstallMethod
} from './openshiftInstallMethods.mjs';
import { generateAutoshiftValues } from './autoshiftValues.mjs';
import {
  RELEASE_STATUSES,
  displayRelease,
  effectiveRelease,
  resolveTargetRelease
} from './targetRelease.mjs';
import { assessMethodCompatibility } from './methodCompatibility.mjs';
import { hubFactsFromReport } from './methodCompatibilityView.mjs';
import { resolveHubConnection } from './hubDiscovery.mjs';
import { hubOrigin } from './hubEvidence.mjs';
import {
  NOTHING_ENROLLED,
  buildEnrollmentPlan,
  enrollmentInputsFromForm,
  evaluateEnrollmentPrerequisites,
  simulateEnrollment,
  validateEnrollmentPlan
} from './acmEnrollment.mjs';
import { AGENT_INSTALL_EXECUTION } from './agentInstallChecks.mjs';
import { scrubMessage, scrubPatterns } from './secretGuard.mjs';

export const ACM_READINESS_CONTRACT_VERSION = 1;
export const ACM_READINESS_KIND = 'AcmReadiness';

const text = (value) => String(value ?? '').trim();
const list = (value) => (Array.isArray(value) ? value : []);

const K8S_NAME = /^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/;

const B = INSTALL_METHOD_AGENT_AUTOSHIFT;
const C = INSTALL_METHOD_AUTOSHIFT;

// ---- the contract -----------------------------------------------------------------------

export const ACM_CAPABILITY_ORDER = Object.freeze([
  'acm-method', 'acm-hub', 'acm-values', 'acm-enrollment', 'acm-provisioning', 'acm-handoff'
]);

export const ACM_CAPABILITY_LABELS = Object.freeze({
  'acm-method': 'Method and release',
  'acm-hub': 'ACM hub',
  'acm-values': 'AutoShift values',
  'acm-enrollment': 'Cluster enrollment',
  'acm-provisioning': 'Bare-metal provisioning',
  'acm-handoff': 'Handoff to you'
});

/** Which install methods a capability describes. Used for applicability, never as a new state. */
export const ACM_CAPABILITY_APPLIES = Object.freeze({
  'acm-method': Object.freeze([B, C]),
  'acm-hub': Object.freeze([B, C]),
  'acm-values': Object.freeze([B, C]),
  'acm-enrollment': Object.freeze([B]),
  'acm-provisioning': Object.freeze([C]),
  'acm-handoff': Object.freeze([B, C])
});

const NOT_APPLICABLE_REASON = Object.freeze({
  'acm-enrollment': 'Option C provisions a new cluster through the hub. There is no existing cluster to enroll.',
  'acm-provisioning': 'Option B enrolls a cluster that already exists. The hub does not provision it.'
});

/** Row ids a capability may emit. A row may be added; removing or renaming one needs a new contract version. */
const ROW_LABELS = Object.freeze({
  // acm-method
  'method-selected': 'Installation method',
  'method-cluster-identity': 'Cluster name and base domain',
  'method-ssh-key': 'SSH public key',
  'method-gitops-namespace': 'GitOps namespace',
  'method-chart-source': 'AutoShift chart source',
  'method-clusterset': 'ClusterSet and profile',
  'method-autoshift-options': 'AutoShift options',
  'release-selected': 'Target release',
  'release-conflict': 'Release selector agreement',
  'release-exact': 'Exact release',
  'disc-mirror-refs': 'Mirror mappings',
  'disc-mirror-ca': 'Mirror CA',
  'disc-mirror-content': 'Mirror content',
  'acm-method-other-issue': 'Other validation issue',
  // acm-hub
  'hub-configured': 'Hub connection settings',
  'hub-evidence': 'Hub check',
  'hub-reachable': 'Hub reachable',
  'hub-authenticated': 'Hub credential accepted',
  'hub-openshift-release': 'Hub OpenShift release',
  'hub-acm': 'ACM operator',
  'hub-multiclusterhub': 'MultiClusterHub',
  'hub-mce': 'multicluster engine',
  'hub-gitops': 'OpenShift GitOps operator',
  'hub-argocd': 'Argo CD instance',
  'hub-apis': 'Required hub APIs',
  'hub-permissions': 'Hub identity permissions',
  // acm-values
  'values-generated': 'Values generated',
  'values-schema': 'AutoShift schema check',
  'values-no-secrets': 'No secrets in the values',
  'values-profile-examples': 'Profile example values',
  'values-repo-url': 'Values repository',
  'values-repo-separate': 'Values repository separation',
  'values-repo-no-credentials': 'No credentials in the repository URL',
  'values-repo-path': 'Values repository path and branch',
  'values-not-carried': 'Settings not carried into the values',
  // acm-enrollment: `enroll-<prerequisite id>` plus these
  'enroll-plan': 'Enrollment plan',
  'enroll-simulation': 'Enrollment simulation',
  // acm-provisioning
  'prov-platform': 'Provisioning platform',
  'prov-topology': 'Cluster topology',
  'prov-nodes': 'Node inventory',
  'prov-node-limits': 'Node settings AutoShift can describe',
  'prov-bmc-address': 'BMC addresses',
  'prov-bmc-reachable': 'BMC reachability',
  'prov-secret-refs': 'Secret names',
  'prov-secrets-exist': 'Secrets on the hub',
  'prov-release-image': 'Release image on the hub',
  'prov-mirror-content': 'Mirror content for provisioning',
  'prov-permissions': 'Hub permission to provision',
  // acm-handoff
  'handoff-values-files': 'Values files',
  'handoff-enrollment-plan': 'Enrollment plan file',
  'handoff-secrets-list': 'Secrets to create',
  'handoff-publish': 'Publish the values',
  'handoff-enroll': 'Enroll the cluster',
  'handoff-provision': 'Provision the cluster',
  'handoff-not-done': 'What Preflight did not do'
});

const ROWS_BY_CAPABILITY = Object.freeze({
  'acm-method': ['method-selected', 'method-cluster-identity', 'method-ssh-key', 'method-gitops-namespace', 'method-chart-source', 'method-clusterset', 'method-autoshift-options', 'release-selected', 'release-conflict', 'release-exact', 'disc-mirror-refs', 'disc-mirror-ca', 'disc-mirror-content', 'acm-method-other-issue'],
  'acm-hub': ['hub-configured', 'hub-evidence', 'hub-reachable', 'hub-authenticated', 'hub-openshift-release', 'hub-acm', 'hub-multiclusterhub', 'hub-mce', 'hub-gitops', 'hub-argocd', 'hub-apis', 'hub-permissions'],
  'acm-values': ['values-generated', 'values-schema', 'values-no-secrets', 'values-profile-examples', 'values-repo-url', 'values-repo-separate', 'values-repo-no-credentials', 'values-repo-path', 'values-not-carried'],
  'acm-enrollment': ['enroll-plan', 'enroll-simulation'],
  'acm-provisioning': ['prov-platform', 'prov-topology', 'prov-nodes', 'prov-node-limits', 'prov-bmc-address', 'prov-bmc-reachable', 'prov-secret-refs', 'prov-secrets-exist', 'prov-release-image', 'prov-mirror-content', 'prov-permissions'],
  'acm-handoff': ['handoff-values-files', 'handoff-enrollment-plan', 'handoff-secrets-list', 'handoff-publish', 'handoff-enroll', 'handoff-provision', 'handoff-not-done']
});

export const EVIDENCE_BASES = Object.freeze(['verified', 'derived', 'attested', 'not_checked']);

export const ACM_READINESS_CONTRACT = Object.freeze({
  version: ACM_READINESS_CONTRACT_VERSION,
  kind: ACM_READINESS_KIND,
  /** The Agent readiness contract this one sits beside and does not replace. */
  siblingContract: Object.freeze({ id: 'READINESS_CONTRACT', version: READINESS_CONTRACT.version, changed: false }),
  capabilities: ACM_CAPABILITY_ORDER,
  applies: ACM_CAPABILITY_APPLIES,
  states: Object.freeze(Object.keys(CAPABILITY_STATES)),
  statePrecedence: STATE_PRECEDENCE,
  rowStatuses: READINESS_CONTRACT.rowStatuses,
  evidenceBases: EVIDENCE_BASES,
  /** Static row ids. Dynamic ids follow `dynamicRows`. */
  rows: Object.freeze(Object.fromEntries(Object.entries(ROWS_BY_CAPABILITY).map(([id, rows]) => [id, Object.freeze([...rows])]))),
  dynamicRows: Object.freeze({
    'compat-<componentId>': 'One row per applicable method-compatibility component (documented support only).',
    'enroll-<prerequisiteId>': 'One row per Method B enrollment prerequisite from the enrollment planner.',
    '<capability>-other-issue': 'A validator message with no stable code. The tests keep this empty for every known message.'
  }),
  /**
   * What a capability can never exceed, whatever the form says. Only acm-values can be Ready.
   * Each ceiling is held by a row that is always Not checked or Needs external action.
   */
  ceilings: Object.freeze({
    'acm-method': 'ready',
    'acm-hub': 'not_verified',
    'acm-values': 'ready',
    'acm-enrollment': 'not_verified',
    'acm-provisioning': 'not_verified',
    'acm-handoff': 'needs_external_action'
  }),
  neverImplied: Object.freeze([
    'Valid generated configuration is not verified infrastructure.',
    'Documented hub support is not managed-cluster support.',
    'A generated values file is not an applied configuration.',
    'A configured Git repository is not a published repository.',
    'A configured BMC address is not a reachable BMC.',
    'A configured mirror is not verified mirror content.',
    'A successful enrollment simulation is not an enrolled cluster.'
  ]),
  executionAvailable: false
});

// ---- validator messages -> stable codes --------------------------------------------------

/**
 * Validator messages are English sentences. A program cannot rely on a sentence, so each known
 * message pattern maps to a stable code, a capability and a row. `row: null` means another row
 * already carries that finding (the release rows and the compatibility rows), so the message is
 * not listed twice. `row` may name one row per method. `blocking` means unsupported or unsafe:
 * the row is Blocked, not Needs configuration.
 *
 * A message that matches nothing lands on `<capability>-other-issue`. A test runs a battery of
 * broken configurations and fails if any known message does that.
 */
export const ACM_ISSUE_CODES = Object.freeze([
  // release: carried by release-selected / release-conflict / release-exact
  { code: 'ACM_RELEASE_CONFLICT', pattern: /^The release selector says/, capability: 'acm-method', row: null },
  { code: 'ACM_RELEASE_NOT_EXACT', pattern: /^AutoShift provisioning needs an exact release/, capability: 'acm-method', row: null },
  { code: 'ACM_RELEASE_LEGACY', pattern: /^AutoShift will provision OpenShift/, capability: 'acm-method', row: null },
  { code: 'ACM_RELEASE_INVALID', pattern: /^(No OpenShift release is selected|The value( entered)? is not an OpenShift release)/, capability: 'acm-method', row: null },
  { code: 'ACM_COMPAT_UNSUPPORTED', pattern: /is unsupported for OpenShift/, capability: 'acm-method', row: null },
  // blocking: unsafe content
  { code: 'ACM_VALUES_SECRET', pattern: /^Generation refused: secret-looking content/, capability: 'acm-values', row: 'values-no-secrets', blocking: true },
  { code: 'ACM_VALUES_REPO_CREDENTIALS', pattern: /^AutoShift values repository must not contain a username/, capability: 'acm-values', row: 'values-repo-no-credentials', blocking: true },
  { code: 'ACM_CHART_REPO_CREDENTIALS', pattern: /^AutoShift Git repository must not contain a username/, capability: 'acm-method', row: 'method-chart-source', blocking: true },
  { code: 'ACM_PROVISION_PLATFORM', pattern: /^(Provisioning platform|(AWS|vSphere|Bare metal) provisioning is not available)/, capability: 'acm-provisioning', row: 'prov-platform', blocking: true },
  // profile example values the cluster would inherit
  { code: 'ACM_PROFILE_EXAMPLES', pattern: /profile ships example values|^The "[^"]*" profile sets /, capability: 'acm-values', row: 'values-profile-examples' },
  // method
  { code: 'ACM_CLUSTER_IDENTITY', pattern: /^(Cluster name must be|Base domain is required)/, capability: 'acm-method', row: 'method-cluster-identity' },
  { code: 'ACM_SSH_KEY', pattern: /^(The )?SSH public key/, capability: 'acm-method', row: 'method-ssh-key' },
  { code: 'ACM_GITOPS_NAMESPACE', pattern: /^GitOps namespace/, capability: 'acm-method', row: 'method-gitops-namespace' },
  { code: 'ACM_CLUSTERSET', pattern: /^ClusterSet /, capability: 'acm-method', row: 'method-clusterset' },
  { code: 'ACM_CHART_SOURCE', pattern: /^(AutoShift (Git|OCI) |Pin an AutoShift OCI|Version tag|A disconnected install cannot use the public AutoShift)/, capability: 'acm-method', row: 'method-chart-source' },
  { code: 'ACM_AUTOSHIFT_OPTIONS', pattern: /^(Label line|Label "|Excluded policy names)/, capability: 'acm-method', row: 'method-autoshift-options' },
  { code: 'ACM_SINGLE_NODE_VIPS', pattern: /^API and ingress VIPs are not used/, capability: { [B]: 'acm-method', [C]: 'acm-provisioning' }, row: { [B]: 'method-autoshift-options', [C]: 'prov-topology' } },
  // disconnected
  { code: 'ACM_MIRROR_MAPPINGS', pattern: /^(Line \d+|Step 1 is Disconnected|Disconnected install needs the mirror|Mirror registry host differs|The mirror "|The release repositories are mirrored|imageDigestSources is accepted|Mirror configuration key)/, capability: 'acm-method', row: 'disc-mirror-refs' },
  { code: 'ACM_DISCONNECTED_PROFILE', pattern: /^(Disconnected is on but the profile|The "managed-disconnected" profile expects a mirror)/, capability: 'acm-method', row: 'disc-mirror-refs' },
  { code: 'ACM_MIRROR_CA', pattern: /(trust bundle|Mirror CA)/, capability: 'acm-method', row: 'disc-mirror-ca' },
  // values repository
  { code: 'ACM_VALUES_REPO_URL', pattern: /^(AutoShift values repository is required|Reuse the Step 2 Git repository)/, capability: 'acm-values', row: 'values-repo-url' },
  { code: 'ACM_VALUES_REPO_SHARED', pattern: /^AutoShift values will go in the Bootstrap repository/, capability: 'acm-values', row: 'values-repo-separate' },
  { code: 'ACM_VALUES_REPO_PATH', pattern: /^Values repository (path|branch)/, capability: 'acm-values', row: 'values-repo-path' },
  { code: 'ACM_VALUES_SCHEMA', pattern: /^Generated values do not match the AutoShift schema/, capability: 'acm-values', row: 'values-schema' },
  // hub
  { code: 'ACM_HUB_HOST', pattern: /^ACM hub API host is required/, capability: 'acm-hub', row: 'hub-configured' },
  // provisioning
  { code: 'ACM_NODE_LIMIT', pattern: /^(Bonded|Mixed DHCP and static|Some nodes use static|Different |Static nodes use)/, capability: 'acm-provisioning', row: 'prov-node-limits' },
  { code: 'ACM_BMC_ADDRESS', pattern: /^Every node needs a BMC address/, capability: 'acm-provisioning', row: 'prov-bmc-address' },
  { code: 'ACM_TOPOLOGY', pattern: /^AutoShift bare-metal provisioning supports 1/, capability: 'acm-provisioning', row: 'prov-topology' },
  { code: 'ACM_NODE_HOSTNAME', pattern: /^Host name /, capability: 'acm-provisioning', row: 'prov-nodes' },
  { code: 'ACM_SECRET_REFERENCE', pattern: /^(Pull secret reference|BMC credential reference|Secret source namespace)/, capability: 'acm-provisioning', row: 'prov-secret-refs' }
]);

/** Route one validator message. Never throws and never echoes more than the message it was given. */
export function routeAcmIssue(message, method) {
  const body = text(message);
  const pick = (value) => (value && typeof value === 'object' ? value[method] || null : value);
  for (const entry of ACM_ISSUE_CODES) {
    if (!entry.pattern.test(body)) continue;
    return { code: entry.code, capability: pick(entry.capability), row: pick(entry.row), blocking: entry.blocking === true, known: true };
  }
  return { code: 'ACM_OTHER_ISSUE', capability: 'acm-method', row: 'acm-method-other-issue', blocking: false, known: false };
}

// ---- rows -------------------------------------------------------------------------------

function makeRow(id, status, basis, detail, extra = {}) {
  return { id, label: ROW_LABELS[id] || id, status, basis, detail: text(detail), ...extra };
}

/** Group routed validator messages by capability and row. */
function routeAll(errors, warnings, method) {
  const byRow = new Map();
  const seen = new Set();
  const put = (message, severity) => {
    const body = text(message);
    if (!body || seen.has(`${severity}\0${body}`)) return;
    seen.add(`${severity}\0${body}`);
    const routed = routeAcmIssue(body, method);
    if (!routed.row || !routed.capability) return;
    const key = `${routed.capability}\0${routed.row}`;
    if (!byRow.has(key)) byRow.set(key, { capability: routed.capability, row: routed.row, errors: [], warnings: [], blocking: false, codes: new Set() });
    const slot = byRow.get(key);
    slot[severity === 'error' ? 'errors' : 'warnings'].push(body);
    if (routed.blocking && severity === 'error') slot.blocking = true;
    slot.codes.add(routed.code);
  };
  list(errors).forEach((message) => put(message, 'error'));
  list(warnings).forEach((message) => put(message, 'warning'));
  return byRow;
}

const joinMessages = (items) => items.join(' ');

/** A row whose truth is whatever the shared validators said about it. Basis is derived. */
function issueRow(issues, capability, id, passDetail, { warnAsInfo = false } = {}) {
  const slot = issues.get(`${capability}\0${id}`);
  if (slot?.errors.length) {
    return makeRow(id, slot.blocking ? 'blocked' : 'fail', 'derived', joinMessages(slot.errors), { codes: [...slot.codes] });
  }
  if (slot?.warnings.length) {
    return makeRow(id, warnAsInfo ? 'info' : 'warn', 'derived', joinMessages(slot.warnings), { codes: [...slot.codes] });
  }
  return makeRow(id, 'pass', 'derived', passDetail);
}

const repoHost = (url) => {
  try {
    return new URL(text(url)).host || 'a repository';
  } catch {
    return 'a repository';
  }
};

// ---- compatibility rows -----------------------------------------------------------------

const COMPAT_BY_CAPABILITY = Object.freeze({
  'acm-method': ['agent_installer_artifacts', 'airgap_architect', 'operator_catalog'],
  'acm-hub': ['acm_hub', 'mce_hub', 'autoshift_hub', 'gitops_hub'],
  enrollment: ['acm_target', 'mce_target', 'autoshift_target'],
  provisioning: ['acm_target', 'mce_target', 'autoshift_target']
});

function compatBasis(component) {
  if (component.status === 'runtime_verified') return 'verified';
  if (component.status === 'documented_support' || component.status === 'documentation_validated' || component.status === 'unsupported') return 'derived';
  return 'not_checked';
}

function compatRows(assessment, ids) {
  return list(assessment?.components)
    .filter((component) => ids.includes(component.id) && component.applicable)
    .map((component) => makeRow(
      `compat-${component.id}`,
      component.readiness?.rowStatus || 'not_checked',
      compatBasis(component),
      `${component.statusLabel || 'Not verified'}. ${text(component.limitation)}`,
      { label: component.label }
    ));
}

// ---- hub rows ---------------------------------------------------------------------------

const EVIDENCE_REQUIRED = 'Not read. Press Check hub.';

function hubRows({ connection, evidence, report, method, attestedPermissions }) {
  const rows = [];
  const origin = hubOrigin(connection.apiHost);
  const findings = report?.findings || null;
  const current = Boolean(report && evidence?.current);
  const notRead = (why) => `Not read. ${why}`;
  const whyNotCurrent = evidence?.state === 'stale' ? `The last check is no longer valid: ${evidence.reason}` : EVIDENCE_REQUIRED;

  if (connection.usable) {
    rows.push(makeRow('hub-configured', 'pass', 'derived', `The hub at ${origin || 'the configured address'} will be read with ${connection.inherited ? 'the Platform Configuration connection' : 'the hub override address and the Platform Configuration token'}. No other credential is accepted.`));
  } else {
    rows.push(makeRow('hub-configured', 'fail', 'derived', connection.message || 'The hub connection is not configured.', { codes: ['ACM_HUB_CONNECTION'] }));
  }

  const state = evidence?.state || 'missing';
  rows.push(makeRow(
    'hub-evidence',
    state === 'fresh' ? 'pass' : (['partial', 'unavailable', 'permission_denied'].includes(state) ? 'warn' : 'not_checked'),
    ['fresh', 'partial', 'unavailable', 'permission_denied'].includes(state) ? 'verified' : 'not_checked',
    evidence?.reason || EVIDENCE_REQUIRED,
    { evidenceState: state }
  ));

  const fact = (id, status, basis, detail) => rows.push(makeRow(id, status, basis, detail));

  if (!current) {
    for (const id of ['hub-reachable', 'hub-authenticated', 'hub-openshift-release', 'hub-acm', 'hub-multiclusterhub', 'hub-mce', 'hub-gitops', 'hub-argocd', 'hub-apis']) {
      fact(id, 'not_checked', 'not_checked', whyNotCurrent);
    }
  } else {
    const connectivity = findings?.connectivity?.state;
    fact('hub-reachable',
      connectivity === 'reachable' ? 'pass' : (connectivity === 'unreachable' ? 'fail' : 'not_checked'),
      connectivity === 'reachable' || connectivity === 'unreachable' ? 'verified' : 'not_checked',
      connectivity === 'reachable' ? 'The hub API answered. That does not mean any release is supported.' : (connectivity === 'unreachable' ? 'No request got a usable answer (network, TLS, timeout or server error). Nothing is known about this hub.' : notRead('No request was made.')));
    const auth = findings?.authentication?.state;
    fact('hub-authenticated',
      auth === 'authenticated' ? 'pass' : (auth === 'denied' ? 'fail' : 'not_checked'),
      auth === 'authenticated' || auth === 'denied' ? 'verified' : 'not_checked',
      auth === 'authenticated' ? 'The hub accepted the credential for at least one request.' : (auth === 'denied' ? 'The hub refused the credential. A resource that could not be read is not reported as missing.' : notRead('No request got an answer that shows whether the credential is accepted.')));

    const openshift = findings?.openshift;
    if (openshift?.state === 'read') {
      fact('hub-openshift-release', 'pass', 'verified', `The hub reports OpenShift ${text(openshift.version)}. That is the release it runs. It is not a compatibility statement.`);
    } else if (openshift?.state === 'absent') {
      fact('hub-openshift-release', 'fail', 'verified', 'The hub did not report an OpenShift release (no ClusterVersion). ACM and AutoShift expect an OpenShift hub.');
    } else {
      fact('hub-openshift-release', 'not_checked', 'not_checked', notRead(openshift?.reason === 'denied' ? 'The hub refused this read.' : 'The hub could not be read for this fact.'));
    }

    const operator = (id, label, entry, { requiredFor = [B, C] } = {}) => {
      const needed = requiredFor.includes(method);
      if (entry?.state === 'installed') {
        const detail = `${label} ${text(entry.version) || '(version not read)'} is installed${entry.channel ? ` on channel ${text(entry.channel)}` : ''}.`;
        if (entry.healthy === false) fact(id, 'fail', 'verified', `${detail} Its ClusterServiceVersion is not Succeeded.`);
        else fact(id, 'pass', 'verified', entry.healthy === true ? `${detail} Its ClusterServiceVersion is Succeeded.` : `${detail} Its health was not read.`);
      } else if (entry?.state === 'subscribed') {
        fact(id, 'fail', 'verified', `${label} has a Subscription but no installed ClusterServiceVersion.`);
      } else if (entry?.state === 'absent') {
        fact(id, needed ? 'fail' : 'warn', 'verified', `${label} is not subscribed on the hub. A hub that could not be read is reported as not read, so this is a read that found nothing.`);
      } else {
        fact(id, 'not_checked', 'not_checked', notRead(entry?.reason === 'denied' ? 'The hub refused this read.' : 'The hub could not be read for this fact.'));
      }
    };
    operator('hub-acm', 'The ACM operator', findings?.acm);

    const hubItem = list(report?.items).find((entry) => entry.id === 'acm-hub');
    if (hubItem?.state === 'pass') fact('hub-multiclusterhub', 'pass', 'verified', text(hubItem.detail) || 'A MultiClusterHub is running.');
    else if (hubItem?.state === 'fail') fact('hub-multiclusterhub', 'fail', 'verified', text(hubItem.detail) || 'The MultiClusterHub is not running.');
    else fact('hub-multiclusterhub', 'not_checked', 'not_checked', notRead('The MultiClusterHub could not be read.'));

    operator('hub-mce', 'The multicluster engine', findings?.mce, { requiredFor: [C] });
    operator('hub-gitops', 'The OpenShift GitOps operator', findings?.gitops);

    const argo = list(report?.items).find((entry) => entry.id === 'argocd');
    if (argo?.state === 'pass') fact('hub-argocd', 'pass', 'verified', text(argo.detail) || 'An Argo CD instance is available.');
    else if (argo?.state === 'fail') fact('hub-argocd', 'fail', 'verified', text(argo.detail) || 'No usable Argo CD instance was found.');
    else fact('hub-argocd', 'not_checked', 'not_checked', notRead('Argo CD could not be read.'));

    const apis = findings?.requiredApis;
    if (apis?.state === 'met') fact('hub-apis', 'pass', 'verified', 'Every required hub API and operator that Preflight reads was read and met.');
    else if (apis?.state === 'not_met') {
      const missing = list(apis.items).filter((entry) => entry.state === 'not_met').map((entry) => entry.label).filter(Boolean);
      fact('hub-apis', 'fail', 'verified', `Not met: ${missing.join(', ') || 'a required API'}.`);
    } else fact('hub-apis', 'not_checked', 'not_checked', notRead('At least one required API could not be read.'));
  }

  // Permission is never read. The hub is read-only to Preflight; whether the identity may create
  // ManagedClusters or ClusterDeployments is not something a GET shows.
  rows.push(attestedPermissions
    ? makeRow('hub-permissions', 'not_checked', 'attested', 'You said the hub identity has the permissions it needs. Preflight cannot check that. An attestation is not verified evidence.')
    : makeRow('hub-permissions', 'not_checked', 'not_checked', 'Whether the hub identity may create the resources this method needs is not checked. Preflight only reads.'));
  return rows;
}

// ---- enrollment rows (Method B) ---------------------------------------------------------

function enrollmentRows({ prerequisites, plan, simulation, planValidation }) {
  const rows = list(prerequisites?.items).map((entry) => {
    const basis = entry.basis === 'unverified' ? 'not_checked' : entry.basis;
    if (entry.state === 'ready') {
      // An attestation is a statement by a person. It never becomes a pass.
      if (basis === 'attested') return makeRow(`enroll-${entry.id}`, 'not_checked', 'attested', `${text(entry.detail)} Attested by you. Preflight cannot check it.`, { label: entry.label });
      return makeRow(`enroll-${entry.id}`, 'pass', basis === 'verified' ? 'verified' : 'derived', entry.detail, { label: entry.label });
    }
    if (entry.state === 'blocked') return makeRow(`enroll-${entry.id}`, 'fail', basis === 'verified' ? 'verified' : 'derived', entry.detail, { label: entry.label });
    if (entry.state === 'unsupported') return makeRow(`enroll-${entry.id}`, 'blocked', 'derived', entry.detail, { label: entry.label });
    return makeRow(`enroll-${entry.id}`, 'not_checked', basis === 'attested' ? 'attested' : 'not_checked', entry.detail, { label: entry.label });
  });
  rows.push(planValidation.valid
    ? makeRow('enroll-plan', 'info', 'derived', `A plan (${plan.planId}) was derived from the form and the hub evidence. A plan is not an enrollment.`)
    : makeRow('enroll-plan', 'fail', 'derived', `The enrollment plan is not valid: ${planValidation.issues.join(' ')}`));
  rows.push(makeRow('enroll-simulation', 'info', 'derived', `${simulation.label} Outcome: ${simulation.outcome}. ${NOTHING_ENROLLED}`, { simulated: true }));
  return rows;
}

// ---- values rows ------------------------------------------------------------------------

function valuesRows({ issues, values, source }) {
  const rows = [];
  const generated = values.ok === true;
  const repo = resolveValuesRepo(source);
  const slot = (id) => issues.get(`acm-values\0${id}`);

  rows.push(generated
    ? makeRow('values-generated', 'pass', 'derived', `${values.files.length} files were generated in memory from the form. Generated is not applied, and it is not published.`)
    : makeRow('values-generated', 'fail', 'derived', 'The values were not generated. Fix the items marked Needs configuration or Blocked.'));

  const schemaIssue = slot('values-schema');
  rows.push(schemaIssue?.errors.length
    ? makeRow('values-schema', 'fail', 'derived', joinMessages(schemaIssue.errors), { codes: [...schemaIssue.codes] })
    : (generated
      ? makeRow('values-schema', 'pass', 'derived', 'The generated values match the pinned AutoShift schema. This is a structure check, not a Helm render and not a policy run.')
      : makeRow('values-schema', 'not_checked', 'not_checked', 'Not evaluated until the values generate.')));

  const secretIssue = slot('values-no-secrets');
  rows.push(secretIssue?.errors.length
    ? makeRow('values-no-secrets', 'blocked', 'derived', joinMessages(secretIssue.errors), { codes: [...secretIssue.codes] })
    : (generated
      ? makeRow('values-no-secrets', 'pass', 'derived', 'The generated files were scanned for secret-looking content and none was found. Secrets stay on the hub and are referenced by name.')
      : makeRow('values-no-secrets', 'not_checked', 'not_checked', 'Not evaluated until the values generate.')));

  rows.push(issueRow(issues, 'acm-values', 'values-profile-examples', 'The cluster does not inherit unreviewed example values from a shipped profile.'));
  rows.push(issueRow(issues, 'acm-values', 'values-repo-url', `Values will be written for ${repo.url ? repoHost(repo.url) : 'a repository'}. A configured repository is not a published one.`));
  rows.push(issueRow(issues, 'acm-values', 'values-repo-separate', 'The values go in a repository separate from the Bootstrap repository.'));
  rows.push(issueRow(issues, 'acm-values', 'values-repo-no-credentials', 'The repository address carries no username or password.'));
  rows.push(issueRow(issues, 'acm-values', 'values-repo-path', 'The values folder and branch are valid names.'));

  const carried = list(values.unsupported).filter((entry) => entry.id !== 'profile-example-values');
  rows.push(carried.length
    ? makeRow('values-not-carried', 'info', 'derived', `Not written into the values: ${carried.map((entry) => text(entry.label)).filter(Boolean).join(', ')}.`)
    : makeRow('values-not-carried', 'info', 'derived', 'Every setting this method collects is carried into the values, or kept out on purpose (secrets and certificates are referenced by name).'));
  return rows;
}

// ---- provisioning rows (Method C) -------------------------------------------------------

function provisioningRows({ issues, agent, cfg, disconnected, compat }) {
  const rows = [];
  const nodes = list(agent.nodes);
  const masters = nodes.filter((node) => text(node?.role).toLowerCase() === 'master').length;
  const workers = nodes.length - masters;

  rows.push(issueRow(issues, 'acm-provisioning', 'prov-platform', 'Bare metal is the supported provisioning platform in this build.'));

  const topology = issues.get('acm-provisioning\0prov-topology');
  if (topology?.errors.length) rows.push(makeRow('prov-topology', 'fail', 'derived', joinMessages(topology.errors), { codes: [...topology.codes] }));
  else if (!nodes.length) rows.push(makeRow('prov-topology', 'fail', 'derived', 'The node inventory is empty. Bare-metal provisioning needs one control-plane node or three.', { codes: ['ACM_TOPOLOGY'] }));
  else rows.push(makeRow('prov-topology', topology?.warnings.length ? 'info' : 'pass', 'derived', `${masters} control-plane and ${workers} worker nodes. ${topology?.warnings.length ? joinMessages(topology.warnings) : ''}`.trim()));

  const nodeIssue = issues.get('acm-provisioning\0prov-nodes');
  rows.push(nodeIssue?.errors.length
    ? makeRow('prov-nodes', 'fail', 'derived', joinMessages(nodeIssue.errors), { codes: [...nodeIssue.codes] })
    : (nodes.length
      ? makeRow('prov-nodes', 'pass', 'derived', `${nodes.length} nodes are described (host names, roles and addresses from the form).`)
      : makeRow('prov-nodes', 'fail', 'derived', 'No nodes are described.')));

  rows.push(issueRow(issues, 'acm-provisioning', 'prov-node-limits', 'Every node setting entered can be described by the pinned AutoShift schema.'));
  rows.push(issueRow(issues, 'acm-provisioning', 'prov-bmc-address', 'A BMC address is entered for every node. Preflight did not contact any of them.'));

  rows.push(makeRow('prov-bmc-reachable', 'not_checked', 'not_checked', 'Preflight does not contact BMCs. A configured BMC address is not a reachable BMC, and no BMC credential was tried.'));
  rows.push(issueRow(issues, 'acm-provisioning', 'prov-secret-refs', 'The pull secret, BMC credential and source namespace names are valid names. Names only: no Secret was read.'));
  rows.push(makeRow('prov-secrets-exist', 'not_checked', 'not_checked', 'Whether those Secrets exist on the hub is not checked. Preflight never reads a Secret.'));
  rows.push(makeRow('prov-release-image', 'not_checked', 'not_checked', 'Whether the hub has a release image for the selected release is not checked.'));
  rows.push(disconnected
    ? makeRow('prov-mirror-content', 'not_checked', 'not_checked', 'A configured mirror is not verified mirror content. Preflight did not run oc-mirror or read the registry.')
    : makeRow('prov-mirror-content', 'info', 'derived', 'Connected install: no mirror content is required.'));
  rows.push(makeRow('prov-permissions', 'not_checked', 'not_checked', 'Whether the hub may create the provisioning resources is not checked. Preflight only reads, and there is no attestation for this in this phase.'));
  rows.push(...compatRows(compat, COMPAT_BY_CAPABILITY.provisioning));
  return rows;
}

// ---- handoff rows -----------------------------------------------------------------------

function handoffRows({ method, values, plan, planValidation, cfg, valuesState }) {
  const rows = [];
  const generated = values.ok === true;
  const blocked = ['blocked', 'needs_configuration'].includes(valuesState);

  rows.push(generated
    ? makeRow('handoff-values-files', 'pass', 'derived', `${values.files.length} text files can be handed to you. They are not written anywhere by Preflight.`)
    : makeRow('handoff-values-files', 'fail', 'derived', 'There are no values to hand off until the values generate.'));
  if (method === B) {
    rows.push(planValidation?.valid
      ? makeRow('handoff-enrollment-plan', 'pass', 'derived', 'The enrollment plan can be handed to you as text. It is a plan, not an enrollment.')
      : makeRow('handoff-enrollment-plan', 'fail', 'derived', 'The enrollment plan is not valid yet.'));
  }
  if (method === C) {
    // Only a valid Kubernetes name is ever repeated. Anything else typed into a reference field
    // (a pasted pull secret, a user:password pair) is described, never echoed.
    const nameOf = (value) => (K8S_NAME.test(text(value)) && text(value).length <= 253 ? text(value) : (text(value) ? 'a value that is not a valid name (not shown)' : ''));
    const names = [
      cfg.pull_secret_ref && `pull secret ${nameOf(cfg.pull_secret_ref)}`,
      cfg.bmc_credential_ref && `BMC credential ${nameOf(cfg.bmc_credential_ref)}`,
      cfg.mirror_ca_ref_name && `mirror CA ConfigMap ${nameOf(cfg.mirror_ca_ref_name)}`
    ].filter(Boolean);
    rows.push(makeRow('handoff-secrets-list', 'info', 'derived', names.length ? `Create these on the hub yourself (names only): ${names.join('; ')}.` : 'No Secret names are set yet.'));
  }
  rows.push(makeRow('handoff-publish', 'pending', 'not_checked', 'Copy the generated values into the values repository and publish them yourself. Preflight never pushes. A configured repository is not a published repository.', { where: 'Your Git repository' }));
  if (method === B) {
    rows.push(makeRow('handoff-enroll', 'pending', 'not_checked', 'Import the cluster into ACM yourself. Preflight plans and simulates only. A successful simulation is not an enrolled cluster.', { where: 'The ACM hub' }));
  } else {
    rows.push(makeRow('handoff-provision', 'pending', 'not_checked', "Create the hub Secrets, then set createCluster to 'true' yourself when the cluster should be provisioned. Preflight never starts provisioning.", { where: 'The ACM hub and your values repository' }));
  }
  rows.push(makeRow('handoff-not-done', 'info', 'derived', 'Preflight did not apply the values, publish them, contact a BMC, mirror content, enroll a cluster or provision one.'));
  return { rows, blockedByValues: blocked };
}

// ---- release rows -----------------------------------------------------------------------

function releaseRows({ release, method }) {
  const rows = [];
  const shown = displayRelease(release.exact || release.shared || release.legacy);
  const selectedOk = [RELEASE_STATUSES.EXACT, RELEASE_STATUSES.MINOR_ONLY, RELEASE_STATUSES.NOT_EXACT].includes(release.status);
  if (selectedOk) {
    rows.push(makeRow('release-selected', 'pass', 'derived', `OpenShift ${shown} is selected (${release.status === RELEASE_STATUSES.EXACT ? 'exact release' : 'minor version only'}). The hub and the target releases are independent.`));
  } else if (release.status === RELEASE_STATUSES.CONFLICT) {
    rows.push(method === C
      ? makeRow('release-selected', 'fail', 'derived', 'The selector and an earlier Option C setting disagree, so no single release is selected. See the next row.', { codes: ['ACM_RELEASE_CONFLICT'] })
      : makeRow('release-selected', 'pass', 'derived', `OpenShift ${displayRelease(release.shared)} from the selector is used. An earlier Option C setting disagrees; see the next row.`));
  } else {
    rows.push(makeRow('release-selected', 'fail', 'derived', release.message || 'No release is selected.', { codes: ['ACM_RELEASE_SELECTION'] }));
  }

  if (release.status === RELEASE_STATUSES.CONFLICT) {
    rows.push(makeRow('release-conflict', method === C ? 'fail' : 'warn', 'derived', release.message, { codes: ['ACM_RELEASE_CONFLICT'] }));
  } else if (release.relationship === 'legacy_refines' || release.relationship === 'legacy_only') {
    rows.push(makeRow('release-conflict', 'info', 'derived', 'An earlier Option C release setting is still saved and agrees with the selector. Nothing was changed.'));
  } else {
    rows.push(makeRow('release-conflict', 'pass', 'derived', 'There is one release source, the selector in Cluster details.'));
  }

  if (method === C) {
    rows.push(release.status === RELEASE_STATUSES.EXACT
      ? makeRow('release-exact', 'pass', 'derived', `${shown} is an exact release, which hub provisioning requires.`)
      : makeRow('release-exact', 'fail', 'derived', release.message || 'Hub provisioning needs an exact release.', { codes: ['ACM_RELEASE_NOT_EXACT'] }));
  } else {
    rows.push(makeRow('release-exact', 'info', 'derived', 'Enrollment does not install a release, so an exact release is not required for this method.'));
  }
  return rows;
}

// ---- assembly ---------------------------------------------------------------------------

function capabilityOf(id, rows, { applicable = true, reason = '' } = {}) {
  if (!applicable) {
    return { id, label: ACM_CAPABILITY_LABELS[id], applicable: false, notApplicableReason: reason, state: null, stateLabel: '', summary: reason, rows: [] };
  }
  const state = stateFromRows(rows);
  return {
    id,
    label: ACM_CAPABILITY_LABELS[id],
    applicable: true,
    notApplicableReason: '',
    state,
    stateLabel: CAPABILITY_STATES[state],
    summary: summaryOf(id, state, rows),
    rows
  };
}

function summaryOf(id, state, rows) {
  const count = (status) => rows.filter((row) => row.status === status).length;
  const parts = [];
  if (count('blocked')) parts.push(`${count('blocked')} blocked`);
  if (count('fail')) parts.push(`${count('fail')} to fix`);
  if (count('pending')) parts.push(`${count('pending')} for you to do`);
  if (count('not_checked')) parts.push(`${count('not_checked')} not checked`);
  const tail = parts.length ? ` ${parts.join(', ')}.` : '';
  const lead = {
    'acm-method': 'Method, release and mirror settings.',
    'acm-hub': 'What the server read from the hub, and when.',
    'acm-values': 'Whether the AutoShift values can be generated from the form.',
    'acm-enrollment': 'Whether an existing cluster could be enrolled. Planned and simulated only.',
    'acm-provisioning': 'Whether the hub could provision the cluster. Nothing is contacted.',
    'acm-handoff': 'What you do outside Preflight.'
  }[id];
  return `${lead}${tail}`;
}

const worstState = (states) => STATE_PRECEDENCE.find((state) => states.includes(state)) || 'ready';

/** The answer for Method A, or anything that is not B or C. Nothing here applies. */
function notApplicable(method) {
  return {
    format: 1,
    kind: ACM_READINESS_KIND,
    contractVersion: ACM_READINESS_CONTRACT_VERSION,
    applicable: false,
    method,
    reason: 'ACM readiness describes Agent-Based Installer + AutoShift (B) and AutoShift bare-metal provisioning (C). The Agent-Based Installer (A) uses the Install readiness.',
    capabilities: [],
    summary: { installationReady: false, enrollmentPerformed: false, provisioningStarted: false, valuesPublished: false, valuesApplied: false, executionEnabled: AGENT_INSTALL_EXECUTION.enabled === true }
  };
}

/**
 * Which Agent capabilities describe this method (O3.1 ids). Method A: all. Method B: all, because
 * the cluster is still installed by the Agent-Based Installer. Method C: the hub provisions
 * through each node's BMC, so installer media (artifacts, iso, pxe, bundle) does not apply.
 */
export function agentCapabilityApplicability(method) {
  const all = READINESS_CONTRACT.capabilities;
  const medialess = new Set(['artifacts', 'iso', 'pxe', 'bundle']);
  return Object.fromEntries(all.map((id) => {
    const off = method === C && medialess.has(id);
    return [id, off
      ? { applicable: false, reason: 'Option C: the hub provisions through each node\'s BMC. Preflight builds no installer media for this method.' }
      : { applicable: true, reason: '' }];
  }));
}

/**
 * @param {object} args
 * @param {object} args.source     allowlisted form state (see acmReadinessRequest.mjs)
 * @param {{evidence: object, report: object|null}|null} [args.hubEvidence]  from the evidence store
 */
export function buildAcmReadiness({ source, hubEvidence = null } = {}) {
  const agent = source?.openshift?.agent_installer || {};
  const method = installMethodOf(agent);
  if (method !== B && method !== C) return notApplicable(method);

  const cfg = normalizeAutoshift(agent.autoshift);
  const disconnected = disconnectedState(source).value;
  const release = resolveTargetRelease(agent);
  const effective = effectiveRelease(release);
  const evidence = hubEvidence?.evidence || { state: 'missing', current: false, reason: EVIDENCE_REQUIRED, hub: '' };
  // Only current evidence the server holds may supply a hub fact. Anything else leaves it unread.
  const report = evidence.current ? hubEvidence?.report || null : null;
  const hubFacts = report ? hubFactsFromReport(report) : {};

  const compat = assessMethodCompatibility({ method, release: effective, hub: hubFacts, disconnected });
  const check = validateInstallMethod(source);
  const values = generateAutoshiftValues(source);
  const connection = resolveHubConnection(source);
  const issues = routeAll([...check.errors, ...values.errors], [...check.warnings, ...values.warnings], method);

  // Enrollment (B): reuse the planner and the simulation. They read the same server evidence.
  let prerequisites = null;
  let plan = null;
  let planValidation = null;
  let simulation = null;
  if (method === B) {
    const inputs = enrollmentInputsFromForm(source);
    const discovery = report ? enrollmentDiscovery({ report, evidence, inputs }) : null;
    prerequisites = evaluateEnrollmentPrerequisites({ inputs, discovery });
    plan = buildEnrollmentPlan({ inputs, discovery, prerequisites });
    planValidation = validateEnrollmentPlan(plan);
    simulation = simulateEnrollment(plan);
  }

  // acm-method
  const methodRows = [
    makeRow('method-selected', 'pass', 'derived', `${installMethodInfo(method)?.title || method}. Hub and target releases are assessed separately.`),
    issueRow(issues, 'acm-method', 'method-cluster-identity', 'The cluster name and base domain are valid.'),
    issueRow(issues, 'acm-method', 'method-ssh-key', 'An SSH public key is set.'),
    issueRow(issues, 'acm-method', 'method-gitops-namespace', 'The GitOps namespace is a valid name.'),
    issueRow(issues, 'acm-method', 'method-chart-source', 'The AutoShift chart source is valid.'),
    issueRow(issues, 'acm-method', 'method-clusterset', 'The ClusterSet and profile agree.'),
    issueRow(issues, 'acm-method', 'method-autoshift-options', 'The AutoShift options are valid.'),
    ...releaseRows({ release, method }),
    issueRow(issues, 'acm-method', 'disc-mirror-refs', disconnected ? 'The mirror mappings are well formed. Their content is not verified.' : 'Connected install: no mirror mappings are required.'),
    issueRow(issues, 'acm-method', 'disc-mirror-ca', disconnected ? 'The mirror CA settings are consistent.' : 'Connected install: no mirror CA is required.'),
    ...compatRows(compat, COMPAT_BY_CAPABILITY['acm-method'])
  ];
  if (disconnected) {
    methodRows.push(makeRow('disc-mirror-content', 'not_checked', 'not_checked', 'A configured mirror is not verified mirror content. Preflight did not run oc-mirror or read the registry.'));
  }
  // Messages no code matched. Visible, never dropped.
  const other = [...issues.values()].filter((slot) => slot.row === 'acm-method-other-issue');
  if (other.length) {
    const errors = other.flatMap((slot) => slot.errors);
    const warnings = other.flatMap((slot) => slot.warnings);
    methodRows.push(makeRow('acm-method-other-issue', errors.length ? 'fail' : 'warn', 'derived', joinMessages([...errors, ...warnings]), { codes: ['ACM_OTHER_ISSUE'] }));
  }

  // acm-hub
  const hub = hubRows({ connection, evidence, report, method, attestedPermissions: method === B && inputsAttested(source, 'permissions') });
  const hubIssue = issues.get('acm-hub\0hub-configured');
  const hubRowList = hub.map((row) => (row.id === 'hub-configured' && hubIssue?.errors.length && row.status === 'pass'
    ? makeRow('hub-configured', 'fail', 'derived', joinMessages(hubIssue.errors), { codes: [...hubIssue.codes] })
    : row));
  hubRowList.push(...compatRows(compat, COMPAT_BY_CAPABILITY['acm-hub']));

  // acm-values
  const valuesRowList = valuesRows({ issues, values, source });
  const valuesState = stateFromRows(valuesRowList);

  // acm-enrollment / acm-provisioning
  const enrollmentRowList = method === B
    ? [...enrollmentRows({ prerequisites, plan, simulation, planValidation }), ...compatRows(compat, COMPAT_BY_CAPABILITY.enrollment)]
    : [];
  const provisioningRowList = method === C
    ? provisioningRows({ issues, agent, cfg, disconnected, compat })
    : [];

  // acm-handoff
  const handoff = handoffRows({ method, values, plan, planValidation, cfg, valuesState });

  const capabilities = [
    capabilityOf('acm-method', methodRows),
    capabilityOf('acm-hub', hubRowList),
    capabilityOf('acm-values', valuesRowList),
    capabilityOf('acm-enrollment', enrollmentRowList, { applicable: method === B, reason: NOT_APPLICABLE_REASON['acm-enrollment'] }),
    capabilityOf('acm-provisioning', provisioningRowList, { applicable: method === C, reason: NOT_APPLICABLE_REASON['acm-provisioning'] }),
    capabilityOf('acm-handoff', handoff.rows)
  ];

  // The handoff cannot be Needs external action while the values are not even generated.
  const handoffCapability = capabilities.find((capability) => capability.id === 'acm-handoff');
  if (handoff.blockedByValues && handoffCapability.state !== 'blocked') {
    handoffCapability.state = valuesState === 'blocked' ? 'blocked' : 'needs_configuration';
    handoffCapability.stateLabel = CAPABILITY_STATES[handoffCapability.state];
    handoffCapability.dependsOn = [{ id: 'acm-values', state: valuesState }];
  }

  // Ceilings. A capability that holds a row Preflight can never verify cannot be Ready.
  for (const capability of capabilities) {
    if (!capability.applicable) continue;
    const ceiling = ACM_READINESS_CONTRACT.ceilings[capability.id];
    if (STATE_PRECEDENCE.indexOf(capability.state) > STATE_PRECEDENCE.indexOf(ceiling)) {
      capability.state = ceiling;
      capability.stateLabel = CAPABILITY_STATES[ceiling];
    }
  }

  const applicable = capabilities.filter((capability) => capability.applicable);
  const allRows = applicable.flatMap((capability) => capability.rows.map((row) => ({ ...row, capability: capability.id })));
  const external = allRows.filter((row) => row.status === 'pending').map((row) => ({ id: row.id, capability: row.capability, label: row.label, detail: row.detail, where: row.where || '' }));
  const unverified = allRows.filter((row) => row.status === 'not_checked').map((row) => ({ id: row.id, capability: row.capability, label: row.label, basis: row.basis, detail: row.detail }));
  const evidenceCounts = Object.fromEntries(EVIDENCE_BASES.map((basis) => [basis, allRows.filter((row) => row.basis === basis).length]));
  const overall = worstState(applicable.map((capability) => capability.state));
  const valuesReady = valuesState === 'ready';

  const result = {
    format: 1,
    kind: ACM_READINESS_KIND,
    contractVersion: ACM_READINESS_CONTRACT_VERSION,
    statePrecedence: [...STATE_PRECEDENCE],
    applicable: true,
    method,
    mode: disconnected ? 'disconnected' : 'connected',
    release: {
      selected: displayRelease(release.shared || release.legacy),
      exact: release.exact || '',
      status: release.status,
      relationship: release.relationship,
      source: release.source,
      conflict: release.conflict ? { reason: release.conflict.reason } : null,
      message: release.message
    },
    hubEvidence: evidence,
    compatibility: compat,
    capabilities,
    agentCapabilities: agentCapabilityApplicability(method),
    summary: {
      state: overall,
      stateLabel: CAPABILITY_STATES[overall],
      valuesReady,
      externalActions: external.length,
      notVerifiedChecks: unverified.length,
      evidence: evidenceCounts,
      installationReady: false,
      enrollmentPerformed: false,
      provisioningStarted: false,
      valuesPublished: false,
      valuesApplied: false,
      executionEnabled: AGENT_INSTALL_EXECUTION.enabled === true,
      headline: valuesReady
        ? `The AutoShift values can be generated. ${external.length} task${external.length === 1 ? '' : 's'} outside Preflight ${external.length === 1 ? 'is' : 'are'} still needed and ${unverified.length} condition${unverified.length === 1 ? ' is' : 's are'} not verified. This is not a ready cluster.`
        : 'The configuration needs changes before the AutoShift values can be generated.'
    },
    external,
    unverified,
    enrollment: method === B
      ? {
        planId: plan.planId,
        planValid: planValidation.valid,
        prerequisites: { state: prerequisites.state, counts: prerequisites.counts },
        simulation: { simulated: true, outcome: simulation.outcome, requestsMade: simulation.requestsMade, resourcesCreated: simulation.resourcesCreated },
        enrollmentPerformed: false
      }
      : null,
    limits: [
      'Generated configuration is not verified infrastructure.',
      'Preflight did not contact a BMC, a registry, a mirror, a target cluster or any node.',
      'Hub facts come only from a read-only hub check the server made, and only while that check is fresh.',
      'Documented hub support is not managed-cluster support.',
      'Nothing was applied, published, enrolled, mirrored or provisioned.'
    ]
  };
  return scrubDeep(result);
}

/**
 * The stored hub check as the enrollment planner reads it. The target API probe belongs to ONE
 * target address. If the cluster name or base domain changed since the check, that probe says
 * nothing about the new address, so it is withheld. The hub facts are unaffected: they do not
 * depend on which cluster is being enrolled.
 */
function enrollmentDiscovery({ report, evidence, inputs }) {
  const facts = report.enrollmentFacts || null;
  const probed = text(facts?.targetApi?.apiUrl);
  const moved = facts?.targetApi && facts.targetApi.state !== 'not_checked' && probed !== text(inputs.target?.apiUrl);
  const enrollmentFacts = moved
    ? { ...facts, targetApi: { apiUrl: '', state: 'not_checked', reason: 'The last check was for a different target address. Press Check hub again.' } }
    : facts;
  return { ...report, ...(enrollmentFacts ? { enrollmentFacts } : {}), apiHost: evidence.hub, checkedAt: evidence.checkedAt };
}

function inputsAttested(source, which) {
  const auto = normalizeAutoshift(source?.openshift?.agent_installer?.autoshift);
  const key = { permissions: 'enrollment_attest_permissions', hubPath: 'enrollment_attest_hub_path', images: 'enrollment_attest_images' }[which];
  return auto[key] === 'true';
}

/** Pattern-only scrub of every string. The messages are already scrubbed; this is the last gate. */
function scrubDeep(value) {
  if (typeof value === 'string') return scrubPatterns(value);
  if (Array.isArray(value)) return value.map(scrubDeep);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, scrubDeep(entry)]));
  return value;
}

/**
 * Put the Agent readiness and the ACM readiness side by side for a request. Method A: the Agent
 * handoff is returned unchanged, byte for byte. Method B or C: both are returned, the Agent
 * capabilities carry their applicability, and the overall state excludes `execution`, which is
 * never available.
 */
export function mergeAgentAndAcmReadiness({ handoff, acm }) {
  if (!acm || acm.applicable !== true) return handoff;
  const applicability = acm.agentCapabilities || agentCapabilityApplicability(acm.method);
  const agentCapabilities = list(handoff?.capabilities).map((capability) => ({
    ...capability,
    applicable: applicability[capability.id]?.applicable !== false,
    notApplicableReason: applicability[capability.id]?.reason || ''
  }));
  const states = [
    ...agentCapabilities.filter((capability) => capability.applicable && capability.id !== 'execution').map((capability) => capability.state),
    ...acm.capabilities.filter((capability) => capability.applicable).map((capability) => capability.state)
  ];
  const state = worstState(states);
  return {
    method: acm.method,
    agent: { ...handoff, capabilities: agentCapabilities },
    acm,
    overall: {
      state,
      stateLabel: CAPABILITY_STATES[state],
      executionAvailable: false,
      installationReady: false
    }
  };
}

export { scrubMessage };
