/**
 * Method-specific release compatibility (O4.2).
 *
 * The shared release catalog says which OpenShift releases exist and which ones Preflight
 * validated Agent-based Installer artifacts for. It says nothing about AutoShift, ACM, MCE,
 * OpenShift GitOps or the Airgap Architect companion. This module answers, for ONE selected
 * installation method and ONE selected OpenShift release:
 *
 *   For each component the method relies on, is that release documented as supported,
 *   validated against documentation, verified at runtime, not verified, or unsupported?
 *
 * Rules
 *   - Pure. No network, no clock, no file read. It works offline and never changes the release.
 *   - The hub release and the target release are independent. A hub on 5.0 says nothing about a
 *     target on 5.0, and the other way round. An unknown hub release is "Not verified".
 *   - Evidence is data in this file (EVIDENCE, the tables below). Each finding names the
 *     component, its version or pinned revision, the OpenShift release it was judged for, the
 *     status, the evidence basis, the source, the date it was read and any limitation.
 *   - A permissive parser or schema is not evidence. A release that nothing rejects is not a
 *     release that something supports. The Airgap Architect companion therefore stays Not
 *     verified for every release.
 *   - Managed-cluster support is never inferred from hub-platform support.
 *   - Nothing here reads the release catalog's own flags. A refreshed catalog that lists a new
 *     release therefore cannot promote it. A finding changes only when this file is edited.
 *   - "Unsupported" needs authoritative evidence: a documented minimum, or a vendor list that
 *     starts above the release for the exact product version in play. Missing evidence is
 *     "Not verified", never "Unsupported".
 *
 * This is not readiness. It supplies one row per component, with a suggested readiness state, for
 * the ACM readiness adapter (O4.4). It never says installation is ready.
 */

import { parseRelease, selectReleaseProfile, EVIDENCE as MATRIX_EVIDENCE, EVIDENCE_RETRIEVED } from './openshiftReleaseMatrix.mjs';
import { compareMinors } from './openshiftReleaseCatalog.mjs';
import { READINESS_CONTRACT } from './installHandoff.mjs';
import {
  INSTALL_METHOD_AGENT,
  INSTALL_METHOD_AGENT_AUTOSHIFT,
  INSTALL_METHOD_AUTOSHIFT,
  AUTOSHIFT_UPSTREAM,
  installMethodOf
} from './openshiftInstallMethods.mjs';

export const COMPATIBILITY_CONTRACT_VERSION = 1;

/** When the sources below were read. Update with the data, never with the clock. */
export const COMPATIBILITY_CHECKED_ON = '2026-12-07';

export const COMPAT_STATUS = Object.freeze({
  DOCUMENTED_SUPPORT: 'documented_support',
  DOCUMENTATION_VALIDATED: 'documentation_validated',
  RUNTIME_VERIFIED: 'runtime_verified',
  NOT_VERIFIED: 'not_verified',
  UNSUPPORTED: 'unsupported'
});

/** Human labels. Display text is not part of the contract. */
export const COMPAT_STATUS_LABELS = Object.freeze({
  documented_support: 'Documented support',
  documentation_validated: 'Artifact generation validated against documentation',
  runtime_verified: 'Runtime verified',
  not_verified: 'Not verified',
  unsupported: 'Unsupported'
});

export const COMPAT_BASES = Object.freeze({
  vendor_documentation: 'Red Hat documentation or lifecycle data',
  upstream_project_documentation: 'Upstream project documentation',
  preflight_documentation_comparison: 'Generated files compared with Red Hat documentation',
  runtime_verification: 'Verified by running it',
  preflight_scope: 'The releases Preflight generates installation files for',
  none: 'No evidence'
});

export const COMPONENT_IDS = Object.freeze([
  'agent_installer_artifacts',
  'acm_hub',
  'acm_target',
  'mce_hub',
  'mce_target',
  'autoshift_hub',
  'autoshift_target',
  'gitops_hub',
  'airgap_architect',
  'operator_catalog'
]);

/**
 * What AutoShift pins (its `versions.yaml`). When the hub's installed ACM, MCE or GitOps release
 * has not been read, the pinned release is the one assessed, and the finding says so.
 */
export const AUTOSHIFT_PINS = Object.freeze({
  revision: AUTOSHIFT_UPSTREAM.verifiedCommit,
  readAtRevision: '33f3ee78',
  acm: '2.17',
  mce: '2.17',
  gitops: '1.22',
  openshift: '4.22'
});

const SOURCES = Object.freeze({
  'rh-lifecycle-acm': {
    title: 'Red Hat Product Life Cycles: Advanced Cluster Management for Kubernetes, OpenShift compatibility',
    url: 'https://access.redhat.com/product-life-cycles/api/v1/products?name=Red%20Hat%20Advanced%20Cluster%20Management%20for%20Kubernetes',
    basis: 'vendor_documentation',
    checkedOn: COMPATIBILITY_CHECKED_ON,
    note: 'Lists the OpenShift releases each ACM release runs on (the hub platform). It does not list managed-cluster support.'
  },
  'rh-lifecycle-mce': {
    title: 'Red Hat Product Life Cycles: multicluster engine for Kubernetes, OpenShift compatibility',
    url: 'https://access.redhat.com/product-life-cycles/api/v1/products?name=multicluster%20engine%20for%20Kubernetes',
    basis: 'vendor_documentation',
    checkedOn: COMPATIBILITY_CHECKED_ON,
    note: 'Lists the OpenShift releases each multicluster engine release runs on (the hub platform). The newest eight releases were recorded.'
  },
  'rh-lifecycle-gitops': {
    title: 'Red Hat Product Life Cycles: OpenShift GitOps, OpenShift compatibility',
    url: 'https://access.redhat.com/product-life-cycles/api/v1/products?name=Red%20Hat%20OpenShift%20GitOps',
    basis: 'vendor_documentation',
    checkedOn: COMPATIBILITY_CHECKED_ON,
    note: 'Lists the OpenShift releases each GitOps release runs on.'
  },
  'autoshift-readme-versions': {
    title: 'AutoShift README, Versions: OpenShift GitOps 1.22 supports OpenShift 4.18-4.22',
    url: 'https://github.com/auto-shift/autoshiftv2/blob/33f3ee789db0cf42d5e3dc94a756a9a67f1d9953/README.md',
    basis: 'upstream_project_documentation',
    checkedOn: COMPATIBILITY_CHECKED_ON,
    note: 'Read at upstream revision 33f3ee78. Preflight still pins afa72330 (re-pin is O4.7).'
  },
  'autoshift-versions': {
    title: 'AutoShift versions.yaml: the one combination AutoShift targets (OpenShift 4.22, ACM 2.17, GitOps 1.22)',
    url: 'https://github.com/auto-shift/autoshiftv2/blob/33f3ee789db0cf42d5e3dc94a756a9a67f1d9953/versions.yaml',
    basis: 'upstream_project_documentation',
    checkedOn: COMPATIBILITY_CHECKED_ON,
    note: 'Read at upstream revision 33f3ee78. The file calls the per-cluster example releases "sample data rather than a contract".'
  },
  'autoshift-quickstart-hub': {
    title: 'AutoShift quick start: the hub is an OpenShift cluster at 4.20 or later',
    url: 'https://github.com/auto-shift/autoshiftv2/blob/33f3ee789db0cf42d5e3dc94a756a9a67f1d9953/docs/quickstart.md',
    basis: 'upstream_project_documentation',
    checkedOn: COMPATIBILITY_CHECKED_ON,
    note: 'Read at upstream revision 33f3ee78.'
  },
  'acm-support-matrix': {
    title: 'Red Hat Advanced Cluster Management 2.17 support matrix (managed-cluster support)',
    url: 'https://access.redhat.com/articles/7142376',
    basis: 'none',
    checkedOn: null,
    note: 'Not read. The page needs a browser session. No managed-cluster support statement has been recorded for any release.'
  },
  'airgap-companion-source': {
    title: 'Airgap Architect companion generator (ado-airgap-architect, lib/generate.js)',
    url: '',
    basis: 'none',
    checkedOn: COMPATIBILITY_CHECKED_ON,
    note: 'The companion builds channel and catalog names from whatever release it is given and has no list of supported releases. It will not reject a release, which is not evidence that it supports one.'
  },
  'operator-catalog-unread': {
    title: 'Operator catalog index and channel names (registry.redhat.io redhat-operator-index)',
    url: '',
    basis: 'none',
    checkedOn: null,
    note: 'Not read. A registry read needs credentials. Whether an index exists for a release, and which channels it holds, has not been checked.'
  }
});

/**
 * Hub-platform lifecycle data, as read on COMPATIBILITY_CHECKED_ON. Each product release lists
 * the OpenShift minors Red Hat documents it on. `coverageFrom` is the oldest OpenShift minor the
 * recorded rows reach: below it the table says nothing, so a lookup is "Not verified".
 */
const LIFECYCLE = Object.freeze({
  acm: {
    label: 'ACM',
    source: 'rh-lifecycle-acm',
    coverageFrom: '4.9',
    releases: {
      '5.0': ['4.22', '5.0'],
      '2.17': ['4.20', '4.21', '4.22', '5.0'],
      '2.16': ['4.19', '4.20', '4.21', '4.22'],
      '2.15': ['4.18', '4.19', '4.20', '4.21'],
      '2.14': ['4.17', '4.18', '4.19', '4.20'],
      '2.13': ['4.16', '4.17', '4.18', '4.19'],
      '2.12': ['4.15', '4.16', '4.17', '4.18'],
      '2.11': ['4.14', '4.15', '4.16', '4.17'],
      '2.10': ['4.13', '4.14', '4.15', '4.16'],
      '2.9': ['4.12', '4.13', '4.14', '4.15'],
      '2.8': ['4.11', '4.12', '4.13', '4.14'],
      '2.7': ['4.10', '4.11', '4.12', '4.13'],
      '2.6': ['4.9', '4.10', '4.11', '4.12']
    }
  },
  mce: {
    label: 'MCE',
    source: 'rh-lifecycle-mce',
    coverageFrom: '4.14',
    releases: {
      '5.0': ['4.22', '5.0'],
      '2.17': ['4.20', '4.21', '4.22', '5.0'],
      '2.11': ['4.19', '4.20', '4.21', '4.22'],
      '2.10': ['4.18', '4.19', '4.20', '4.21'],
      '2.9': ['4.17', '4.18', '4.19', '4.20'],
      '2.8': ['4.16', '4.17', '4.18', '4.19'],
      '2.7': ['4.15', '4.16', '4.17', '4.18'],
      '2.6': ['4.14', '4.15', '4.16', '4.17']
    }
  },
  gitops: {
    label: 'OpenShift GitOps',
    source: 'rh-lifecycle-gitops',
    coverageFrom: '4.12',
    releases: {
      '1.22': ['4.18', '4.19', '4.20', '4.21', '4.22', '5.0'],
      '1.21': ['4.18', '4.19', '4.20', '4.21', '4.22'],
      '1.20': ['4.14', '4.16', '4.17', '4.18', '4.19', '4.20', '4.21'],
      '1.19': ['4.14', '4.16', '4.17', '4.18', '4.19', '4.20', '4.21'],
      '1.18': ['4.14', '4.16', '4.17', '4.18', '4.19', '4.20'],
      '1.17': ['4.12', '4.14', '4.15', '4.16', '4.17', '4.18', '4.19'],
      '1.16': ['4.12', '4.14', '4.15', '4.16', '4.17', '4.18'],
      '1.15': ['4.14', '4.15', '4.16', '4.17']
    },
    /** A second source that states a narrower range for one release. A disagreement is not support. */
    secondSource: {
      '1.22': { source: 'autoshift-readme-versions', minors: ['4.18', '4.19', '4.20', '4.21', '4.22'] }
    }
  }
});

const text = (value) => String(value ?? '').trim();

function minorOf(value) {
  const release = parseRelease(value);
  return release ? release.minorKey : '';
}

/** "2.17.0" -> "2.17". Product releases are not OpenShift releases, so this is a plain major.minor. */
function productMinor(value) {
  const match = text(value).match(/^v?(\d+)\.(\d+)/);
  return match ? `${Number(match[1])}.${Number(match[2])}` : '';
}

function sourceRef(id) {
  const entry = SOURCES[id];
  return { id, title: entry.title, url: entry.url, basis: entry.basis, checkedOn: entry.checkedOn, note: entry.note };
}

function listText(minors) {
  return minors.length > 1 ? `${minors.slice(0, -1).join(', ')} and ${minors[minors.length - 1]}` : minors.join('');
}

function lowest(minors) {
  return [...minors].sort(compareMinors)[0];
}

function highest(minors) {
  return [...minors].sort(compareMinors).pop();
}

/**
 * Judge one OpenShift minor against one product release's recorded list.
 * `unsupported` only when the minor is older than the lowest minor Red Hat lists for that exact
 * release. A newer minor, or a gap inside the list, is "Not verified": the list may simply not
 * have caught up.
 */
function lifecycleFinding(productId, productRelease, ocpMinor, { pinned }) {
  const product = LIFECYCLE[productId];
  const version = productMinor(productRelease);
  const via = pinned
    ? `${product.label} ${version} is the release AutoShift pins. The release installed on the hub has not been read.`
    : `${product.label} ${version} is the release installed on the hub.`;
  const base = {
    componentVersion: version || text(productRelease),
    evidence: [sourceRef(product.source)]
  };
  const row = product.releases[version];
  if (!row) {
    return {
      ...base,
      status: COMPAT_STATUS.NOT_VERIFIED,
      basis: 'none',
      limitation: `${via} That release is not in the lifecycle data recorded on ${COMPATIBILITY_CHECKED_ON}, so nothing is known about it.`
    };
  }
  if (!ocpMinor) {
    return { ...base, status: COMPAT_STATUS.NOT_VERIFIED, basis: 'none', limitation: `${via} The OpenShift release to judge is not known.` };
  }
  const second = product.secondSource?.[version];
  if (row.includes(ocpMinor)) {
    if (second && !second.minors.includes(ocpMinor)) {
      return {
        ...base,
        evidence: [sourceRef(product.source), sourceRef(second.source)],
        status: COMPAT_STATUS.NOT_VERIFIED,
        basis: 'none',
        limitation: `${via} Red Hat lifecycle data lists OpenShift ${ocpMinor} for ${product.label} ${version}, but the AutoShift documentation lists only ${listText(second.minors)}. The two sources disagree, so this is not treated as supported.`
      };
    }
    return {
      ...base,
      evidence: second ? [sourceRef(product.source), sourceRef(second.source)] : base.evidence,
      status: COMPAT_STATUS.DOCUMENTED_SUPPORT,
      basis: 'vendor_documentation',
      limitation: `${via} Red Hat lists OpenShift ${listText(row)} for it. This is the hub platform only.`
    };
  }
  if (compareMinors(ocpMinor, lowest(row)) < 0) {
    if (pinned) {
      // Only the release AutoShift pins was judged. The hub may run another, so this is not a
      // finding about the hub. It becomes "Unsupported" once the installed release is read.
      return {
        ...base,
        status: COMPAT_STATUS.NOT_VERIFIED,
        basis: 'none',
        limitation: `${via} Red Hat lists OpenShift ${listText(row)} for it, so ${ocpMinor} is older than the lowest release documented for that release. Another ${product.label} release may be installed. Run the hub check to read it.`
      };
    }
    return {
      ...base,
      status: COMPAT_STATUS.UNSUPPORTED,
      basis: 'vendor_documentation',
      limitation: `${via} Red Hat lists OpenShift ${listText(row)} for it, so ${ocpMinor} is older than the lowest release documented.`
    };
  }
  if (compareMinors(ocpMinor, highest(row)) > 0) {
    return {
      ...base,
      status: COMPAT_STATUS.NOT_VERIFIED,
      basis: 'none',
      limitation: `${via} Red Hat lists OpenShift ${listText(row)} for it. ${ocpMinor} is newer than that list, which may not have caught up. It is not marked unsupported.`
    };
  }
  return {
    ...base,
    status: COMPAT_STATUS.NOT_VERIFIED,
    basis: 'none',
    limitation: `${via} OpenShift ${ocpMinor} falls between releases in the list (${listText(row)}). It is not marked unsupported.`
  };
}

const NOT_VERIFIED_TARGET = (label, extra) => ({
  status: COMPAT_STATUS.NOT_VERIFIED,
  basis: 'none',
  evidence: [sourceRef('acm-support-matrix')],
  limitation: `No ${label} support statement for this OpenShift release has been recorded. ${extra} Hub platform support does not show target support.`
});

// ---- the components ------------------------------------------------------------------------

/**
 * Where a component applies. `roles` says which release is judged: the selected (target) release
 * or the hub release. `methods` lists the installation methods that rely on it.
 */
const COMPONENTS = Object.freeze({
  agent_installer_artifacts: {
    label: 'Agent-based Installer',
    short: 'Agent-based Installer',
    role: 'target',
    methods: [INSTALL_METHOD_AGENT, INSTALL_METHOD_AGENT_AUTOSHIFT],
    notApplicable: 'This method does not build installer media. The hub provisions the cluster.'
  },
  acm_hub: {
    label: 'ACM hub platform',
    short: 'ACM hub',
    role: 'hub',
    methods: [INSTALL_METHOD_AGENT_AUTOSHIFT, INSTALL_METHOD_AUTOSHIFT],
    notApplicable: 'This method does not use an ACM hub.'
  },
  acm_target: {
    label: 'ACM managed-cluster target',
    short: 'ACM managing this cluster',
    role: 'target',
    methods: [INSTALL_METHOD_AGENT_AUTOSHIFT, INSTALL_METHOD_AUTOSHIFT],
    notApplicable: 'This method does not use ACM.'
  },
  mce_hub: {
    label: 'MCE hub platform',
    short: 'MCE hub',
    role: 'hub',
    methods: [INSTALL_METHOD_AGENT_AUTOSHIFT, INSTALL_METHOD_AUTOSHIFT],
    notApplicable: 'This method does not use a multicluster engine hub.'
  },
  mce_target: {
    label: 'MCE provisioning target',
    short: 'MCE provisioning this cluster',
    role: 'target',
    methods: [INSTALL_METHOD_AUTOSHIFT],
    notApplicable: 'This method imports a cluster that already exists. The multicluster engine does not provision it.'
  },
  autoshift_hub: {
    label: 'AutoShift hub platform',
    short: 'AutoShift hub',
    role: 'hub',
    methods: [INSTALL_METHOD_AGENT_AUTOSHIFT, INSTALL_METHOD_AUTOSHIFT],
    notApplicable: 'This method does not use AutoShift.'
  },
  autoshift_target: {
    label: 'AutoShift target',
    short: 'AutoShift on this cluster',
    role: 'target',
    methods: [INSTALL_METHOD_AGENT_AUTOSHIFT, INSTALL_METHOD_AUTOSHIFT],
    notApplicable: 'This method does not use AutoShift.'
  },
  gitops_hub: {
    label: 'OpenShift GitOps dependency',
    short: 'OpenShift GitOps on the hub',
    role: 'hub',
    methods: [INSTALL_METHOD_AGENT_AUTOSHIFT, INSTALL_METHOD_AUTOSHIFT],
    notApplicable: 'This method does not use OpenShift GitOps.'
  },
  airgap_architect: {
    label: 'Airgap Architect companion',
    short: 'Airgap Architect',
    role: 'target',
    methods: [INSTALL_METHOD_AGENT, INSTALL_METHOD_AGENT_AUTOSHIFT, INSTALL_METHOD_AUTOSHIFT],
    needsDisconnected: true,
    notApplicable: 'Connected installs do not use the mirroring handoff.'
  },
  operator_catalog: {
    label: 'Operator catalog and channel resolution',
    short: 'Operator catalog and channels',
    role: 'target',
    methods: [INSTALL_METHOD_AGENT_AUTOSHIFT, INSTALL_METHOD_AUTOSHIFT],
    needsDisconnected: true,
    notApplicable: 'Connected installs resolve channels from the hub catalogs, which Preflight does not mirror.'
  }
});

export const COMPONENT_LABELS = Object.freeze(
  Object.fromEntries(COMPONENT_IDS.map((id) => [id, COMPONENTS[id].label]))
);

function appliesTo(component, method, disconnected) {
  if (!component.methods.includes(method)) return { applicable: false, reason: component.notApplicable };
  if (component.needsDisconnected && !disconnected) return { applicable: false, reason: component.notApplicable };
  return { applicable: true, reason: '' };
}

function agentArtifactsFinding(release) {
  if (!release) {
    return { componentVersion: 'infra.ado Agent-based Installer builders', status: COMPAT_STATUS.NOT_VERIFIED, basis: 'none', evidence: [], limitation: 'The selected OpenShift version is not a release.' };
  }
  const selection = selectReleaseProfile(release.raw);
  const componentVersion = 'Preflight Agent-based Installer file builders';
  if (selection.status === 'supported') {
    const evidence = (selection.profile?.evidence || [])
      .filter((id) => MATRIX_EVIDENCE[id])
      .map((id) => ({
        id,
        title: MATRIX_EVIDENCE[id].title,
        url: MATRIX_EVIDENCE[id].url,
        basis: 'preflight_documentation_comparison',
        checkedOn: MATRIX_EVIDENCE[id].retrieved || EVIDENCE_RETRIEVED,
        note: ''
      }));
    return {
      componentVersion,
      status: COMPAT_STATUS.DOCUMENTATION_VALIDATED,
      basis: 'preflight_documentation_comparison',
      evidence,
      limitation: 'The generated files were compared with the Red Hat documentation for this release. openshift-install was not run, so no installation was proven.'
    };
  }
  if (selection.status === 'unsupported') {
    return {
      componentVersion,
      status: COMPAT_STATUS.UNSUPPORTED,
      basis: 'preflight_scope',
      evidence: [],
      limitation: selection.message
    };
  }
  return {
    componentVersion,
    status: COMPAT_STATUS.NOT_VERIFIED,
    basis: 'none',
    evidence: [],
    limitation: selection.message || 'Preflight has not validated Agent-based Installer files for this release.'
  };
}

function hubUnknownFinding(label) {
  return {
    componentVersion: '',
    status: COMPAT_STATUS.NOT_VERIFIED,
    basis: 'none',
    evidence: [],
    limitation: `The hub's OpenShift release has not been read, so ${label} cannot be judged. Run the hub check.`
  };
}

function autoshiftHubFinding(hubMinor) {
  const evidence = [sourceRef('autoshift-quickstart-hub'), sourceRef('autoshift-versions')];
  const componentVersion = `AutoShift ${AUTOSHIFT_PINS.revision} (read at ${AUTOSHIFT_PINS.readAtRevision})`;
  const minimum = AUTOSHIFT_UPSTREAM.hubMinimumOpenShift;
  if (compareMinors(hubMinor, minimum) < 0) {
    return {
      componentVersion,
      status: COMPAT_STATUS.UNSUPPORTED,
      basis: 'upstream_project_documentation',
      evidence,
      limitation: `AutoShift documents a hub on OpenShift ${minimum} or later. This hub is ${hubMinor}.`
    };
  }
  if (compareMinors(hubMinor, AUTOSHIFT_PINS.openshift) <= 0) {
    return {
      componentVersion,
      status: COMPAT_STATUS.DOCUMENTED_SUPPORT,
      basis: 'upstream_project_documentation',
      evidence,
      limitation: hubMinor === AUTOSHIFT_PINS.openshift
        ? `OpenShift ${AUTOSHIFT_PINS.openshift} is the release AutoShift targets. This is the project's own statement, not Red Hat support, and Preflight has not run it.`
        : `AutoShift documents ${minimum} or later and its maintainers target ${AUTOSHIFT_PINS.openshift}. This hub is ${hubMinor}, below what they run. The project's own statement, not Red Hat support, and Preflight has not run it.`
    };
  }
  return {
    componentVersion,
    status: COMPAT_STATUS.NOT_VERIFIED,
    basis: 'none',
    evidence,
    limitation: `AutoShift documents a hub at ${minimum} or later but targets exactly ${AUTOSHIFT_PINS.openshift}, and its documentation does not mention ${hubMinor}. A minimum is not a statement that newer releases work.`
  };
}

function autoshiftTargetFinding(targetMinor, method) {
  const evidence = [sourceRef('autoshift-versions')];
  const componentVersion = `AutoShift ${AUTOSHIFT_PINS.revision} (read at ${AUTOSHIFT_PINS.readAtRevision})`;
  const verb = method === INSTALL_METHOD_AUTOSHIFT ? 'provisioning' : 'managing the cluster';
  if (targetMinor === AUTOSHIFT_PINS.openshift) {
    return {
      componentVersion,
      status: COMPAT_STATUS.DOCUMENTED_SUPPORT,
      basis: 'upstream_project_documentation',
      evidence,
      limitation: `OpenShift ${AUTOSHIFT_PINS.openshift} is the release AutoShift names as its target for ${verb}. This is the project's own statement, not Red Hat support, and Preflight has not run it.`
    };
  }
  return {
    componentVersion,
    status: COMPAT_STATUS.NOT_VERIFIED,
    basis: 'none',
    evidence,
    limitation: `AutoShift targets exactly OpenShift ${AUTOSHIFT_PINS.openshift}. Its documentation and examples do not state ${verb} on ${targetMinor || 'this release'}. A free-text version field that accepts it is not evidence.`
  };
}

function evaluate(id, { method, release, hub }) {
  const targetMinor = release?.minorKey || '';
  const hubMinor = minorOf(hub?.openshift);
  switch (id) {
    case 'agent_installer_artifacts':
      return agentArtifactsFinding(release);
    case 'acm_hub': {
      if (!hubMinor) return hubUnknownFinding('the ACM hub platform');
      const installed = productMinor(hub?.acm);
      return lifecycleFinding('acm', installed || AUTOSHIFT_PINS.acm, hubMinor, { pinned: !installed });
    }
    case 'mce_hub': {
      if (!hubMinor) return hubUnknownFinding('the multicluster engine hub platform');
      const installed = productMinor(hub?.mce);
      return lifecycleFinding('mce', installed || AUTOSHIFT_PINS.mce, hubMinor, { pinned: !installed });
    }
    case 'gitops_hub': {
      if (!hubMinor) return hubUnknownFinding('OpenShift GitOps');
      const installed = productMinor(hub?.gitops);
      return lifecycleFinding('gitops', installed || AUTOSHIFT_PINS.gitops, hubMinor, { pinned: !installed });
    }
    case 'autoshift_hub':
      return hubMinor ? autoshiftHubFinding(hubMinor) : hubUnknownFinding('AutoShift on the hub');
    case 'acm_target':
      return {
        componentVersion: hub?.acm ? `ACM ${productMinor(hub.acm)}` : `ACM (installed release not read; AutoShift pins ${AUTOSHIFT_PINS.acm})`,
        ...NOT_VERIFIED_TARGET('ACM managed-cluster', 'The ACM support matrix has not been read.')
      };
    case 'mce_target':
      return {
        componentVersion: hub?.mce ? `MCE ${productMinor(hub.mce)}` : `MCE (installed release not read; AutoShift pins ${AUTOSHIFT_PINS.mce})`,
        ...NOT_VERIFIED_TARGET('multicluster engine provisioning', 'The ACM support matrix has not been read.')
      };
    case 'autoshift_target':
      return autoshiftTargetFinding(targetMinor, method);
    case 'airgap_architect':
      return {
        componentVersion: 'Airgap Architect companion (ado-airgap-architect)',
        status: COMPAT_STATUS.NOT_VERIFIED,
        basis: 'none',
        evidence: [sourceRef('airgap-companion-source')],
        limitation: 'The companion accepts any release and has no list of supported releases. That is not evidence that it handles this one. Whether the operator catalog it names exists for this release has not been checked.'
      };
    case 'operator_catalog': {
      const acmMinor = productMinor(hub?.acm) || AUTOSHIFT_PINS.acm;
      const major = Number(acmMinor.split('.')[0]);
      return {
        componentVersion: `ACM ${acmMinor} operator channels`,
        status: COMPAT_STATUS.NOT_VERIFIED,
        basis: 'none',
        evidence: [sourceRef('operator-catalog-unread')],
        limitation: major >= 3
          ? `ACM ${acmMinor} is numbered 5.0 or later. The rule Preflight uses (release-2.M gives the multicluster engine channel stable-2.M-5) was written for ACM 2.x and is not applied to it. Channel names and the catalog index for this release have not been read.`
          : `Preflight derives operator channels from the ACM channel with the rule AutoShift documents for ACM 2.x (ACM ${acmMinor} here). The catalog index and channel names for this release have not been read from a catalog.`
      };
    }
    default:
      return { componentVersion: '', status: COMPAT_STATUS.NOT_VERIFIED, basis: 'none', evidence: [], limitation: 'Unknown component.' };
  }
}

const STATE_FOR_STATUS = Object.freeze({
  documented_support: 'ready',
  documentation_validated: 'ready',
  runtime_verified: 'ready',
  not_verified: 'not_verified',
  unsupported: 'blocked'
});
const ROW_STATUS_FOR_STATUS = Object.freeze({
  documented_support: 'pass',
  documentation_validated: 'pass',
  runtime_verified: 'pass',
  not_verified: 'not_checked',
  unsupported: 'blocked'
});

/**
 * @param {object} input
 * @param {string} input.method              `agent`, `agent_autoshift` or `autoshift`. Anything else is `agent`.
 * @param {string} input.release             The selected (target) OpenShift version: `5.0` or `5.0.3`.
 * @param {object} [input.hub]               What is known about the hub. Each field is optional.
 * @param {string} [input.hub.openshift]     The hub's OpenShift version. Independent of `release`.
 * @param {string} [input.hub.acm]           The installed ACM release, for example `2.17.0`.
 * @param {string} [input.hub.mce]           The installed multicluster engine release.
 * @param {string} [input.hub.gitops]        The installed OpenShift GitOps release.
 * @param {boolean} [input.disconnected]     Mirroring handoff and catalog resolution apply only when true.
 * @returns the assessment (see COMPATIBILITY_CONTRACT).
 */
export function assessMethodCompatibility({ method, release, hub = {}, disconnected = false } = {}) {
  const chosenMethod = installMethodOf({ install_method: method });
  const parsed = parseRelease(release);
  const hubInfo = {
    openshift: text(hub?.openshift),
    acm: text(hub?.acm),
    mce: text(hub?.mce),
    gitops: text(hub?.gitops)
  };
  const hubParsed = parseRelease(hubInfo.openshift);
  const components = COMPONENT_IDS.map((id) => {
    const component = COMPONENTS[id];
    const applies = appliesTo(component, chosenMethod, Boolean(disconnected));
    const base = {
      id,
      label: component.label,
      role: component.role,
      applicable: applies.applicable,
      notApplicableReason: applies.reason
    };
    if (!applies.applicable) {
      return {
        ...base,
        evaluatedOpenShift: '',
        componentVersion: '',
        status: null,
        statusLabel: '',
        basis: 'none',
        evidence: [],
        limitation: '',
        planning: 'allowed',
        readiness: null
      };
    }
    const finding = evaluate(id, { method: chosenMethod, release: parsed, hub: hubInfo });
    const evaluatedOpenShift = component.role === 'hub' ? (hubParsed?.minorKey || '') : (parsed?.minorKey || '');
    return {
      ...base,
      evaluatedOpenShift,
      componentVersion: finding.componentVersion,
      status: finding.status,
      statusLabel: COMPAT_STATUS_LABELS[finding.status],
      basis: finding.basis,
      evidence: finding.evidence,
      limitation: finding.limitation,
      // Planning and previews are allowed unless the finding is an authoritative "unsupported".
      planning: finding.status === COMPAT_STATUS.UNSUPPORTED ? 'blocked' : 'allowed',
      readiness: { state: STATE_FOR_STATUS[finding.status], rowStatus: ROW_STATUS_FOR_STATUS[finding.status] }
    };
  });

  const applicable = components.filter((item) => item.applicable);
  const precedence = READINESS_CONTRACT.statePrecedence;
  const worst = applicable
    .map((item) => item.readiness.state)
    .sort((a, b) => precedence.indexOf(a) - precedence.indexOf(b))[0] || 'ready';
  const idsWith = (status) => applicable.filter((item) => item.status === status).map((item) => item.id);

  return {
    contractVersion: COMPATIBILITY_CONTRACT_VERSION,
    checkedOn: COMPATIBILITY_CHECKED_ON,
    method: chosenMethod,
    disconnected: Boolean(disconnected),
    selected: {
      raw: text(release),
      valid: Boolean(parsed),
      minor: parsed?.minorKey || '',
      exact: Boolean(parsed?.exact)
    },
    hub: {
      known: Boolean(hubParsed),
      openshift: hubInfo.openshift,
      minor: hubParsed?.minorKey || '',
      acm: hubInfo.acm,
      mce: hubInfo.mce,
      gitops: hubInfo.gitops
    },
    components,
    summary: {
      state: worst,
      planning: applicable.some((item) => item.planning === 'blocked') ? 'blocked' : 'allowed',
      unsupported: idsWith(COMPAT_STATUS.UNSUPPORTED),
      notVerified: idsWith(COMPAT_STATUS.NOT_VERIFIED),
      supported: applicable
        .filter((item) => [COMPAT_STATUS.DOCUMENTED_SUPPORT, COMPAT_STATUS.DOCUMENTATION_VALIDATED, COMPAT_STATUS.RUNTIME_VERIFIED].includes(item.status))
        .map((item) => item.id),
      /** Always false. A compatibility finding never says an installation is ready. */
      installationReady: false
    }
  };
}

/**
 * The stable part of the result: what a program (the ACM readiness adapter, an exporter, a test)
 * may rely on. Component ids, statuses and bases never change meaning. A component id may be
 * added. Removing or renaming one needs a new COMPATIBILITY_CONTRACT_VERSION. Labels, limitation
 * text and evidence titles are display text and are not part of the contract.
 */
export const COMPATIBILITY_CONTRACT = Object.freeze({
  version: COMPATIBILITY_CONTRACT_VERSION,
  components: COMPONENT_IDS,
  statuses: Object.freeze(Object.values(COMPAT_STATUS)),
  bases: Object.freeze(Object.keys(COMPAT_BASES)),
  roles: Object.freeze(['hub', 'target']),
  /** The readiness state each status suggests. The adapter owns the final state. */
  suggestedState: STATE_FOR_STATUS,
  suggestedRowStatus: ROW_STATUS_FOR_STATUS,
  /** Row ids the ACM readiness adapter may use for these findings (one per component). */
  rowIdPrefix: 'compat-'
});

/**
 * Errors for findings that are authoritatively unsupported, for validators that block a choice.
 * "Not verified" never appears here.
 */
export function compatibilityBlockers(assessment) {
  return (assessment?.components || [])
    .filter((item) => item.applicable && item.status === COMPAT_STATUS.UNSUPPORTED)
    .map((item) => `${item.label} is unsupported for OpenShift ${item.evaluatedOpenShift || 'this release'}. ${item.limitation}`);
}
