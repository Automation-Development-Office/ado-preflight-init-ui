/**
 * OpenShift release and CPU architecture matrix for the Agent-Based Installer.
 *
 * One place says which OpenShift releases and architectures Preflight generates
 * installation files for, which fields each release uses, and what each claim rests on.
 * Nothing here reads a registry, runs openshift-install or runs oc-mirror. It is pure.
 *
 * The release catalog (openshiftReleaseCatalog.mjs) says which releases exist, which is the
 * newest and what Red Hat's lifecycle says. THIS file says which of them Preflight has
 * validated. A catalog refresh can add patch releases and a newer minor. It can never make a
 * release validated: only a profile below does that.
 *
 * Validated range (from RELEASE_PROFILES): 4.18, 4.19, 4.20, 4.21, 4.22 and 5.0.
 *   below 4.18    refused. The field rules below were read for 4.18 and later only.
 *   a release newer than the newest profile, or between profiles with none of its own,
 *                 accepted with a warning. It uses the nearest earlier verified field set and
 *                 Preflight says it has not verified that release.
 *
 * Every rule carries `status`:
 *   verified    read in the Red Hat documentation, or in the upstream source, on the date
 *               in EVIDENCE_RETRIEVED (or the date on the evidence entry). The evidence ids
 *               point at EVIDENCE.
 *   unverified  a choice Preflight makes that no source read for this phase confirms.
 *               It is shown as such. It is never presented as proven.
 *
 * "Validated" means the generated files were compared with the Red Hat documentation for that
 * release. It does not mean openshift-install was run: Preflight never runs it.
 *
 * Golden YAML files are not evidence. They pin what Preflight writes. They do not show
 * that an installer accepts it.
 */

export const RELEASE_MATRIX_FORMAT = 1;
export const EVIDENCE_RETRIEVED = '2026-11-27';
/** The date the 4.21, 4.22 and 5.0 documentation, the lifecycle API and the mirror listings were read (entries marked retrieved). */
export const RELEASE_EVIDENCE_RETRIEVED = '2026-12-07';

const RH = 'https://docs.redhat.com/en/documentation/openshift_container_platform';
const ABI = 'installing_an_on-premise_cluster_with_the_agent-based_installer';

export const EVIDENCE = Object.freeze({
  'rh-418-abi-install': {
    title: 'Agent-based Installer: installing a cluster with customizations (4.18)',
    url: `${RH}/4.18/html/${ABI}/installing-with-agent-based-installer`,
    kind: 'red-hat-docs'
  },
  'rh-418-abi-prepare': {
    title: 'Agent-based Installer: preparing to install, supported architectures and validation checks (4.18)',
    url: `${RH}/4.18/html/${ABI}/preparing-to-install-with-agent-based-installer`,
    kind: 'red-hat-docs'
  },
  'rh-418-abi-params': {
    title: 'Agent-based Installer: installation configuration parameters (4.18)',
    url: `${RH}/4.18/html/${ABI}/installation-config-parameters-agent`,
    kind: 'red-hat-docs'
  },
  'rh-419-abi-install': {
    title: 'Agent-based Installer: installing a cluster with customizations (4.19)',
    url: `${RH}/4.19/html/${ABI}/installing-with-agent-based-installer`,
    kind: 'red-hat-docs'
  },
  'rh-420-abi-install': {
    title: 'Agent-based Installer: installing a cluster with customizations (4.20)',
    url: `${RH}/4.20/html/${ABI}/installing-with-agent-based-installer`,
    kind: 'red-hat-docs'
  },
  'rh-420-abi-params': {
    title: 'Agent-based Installer: installation configuration parameters (4.20)',
    url: `${RH}/4.20/html/${ABI}/installation-config-parameters-agent`,
    kind: 'red-hat-docs'
  },
  'rh-418-ocmirror-v2': {
    title: 'Disconnected environments: oc-mirror plugin v2 (4.18)',
    url: `${RH}/4.18/html/disconnected_environments/about-installing-oc-mirror-v2`,
    kind: 'red-hat-docs'
  },
  'rh-418-relnotes-installer': {
    title: 'Release notes 4.18, installer bug fixes (OCPBUGS-42670, OCPBUGS-45630)',
    url: `${RH}/4.18/html/release_notes/ocp-release-note-installer-bug-fixes_release-notes`,
    kind: 'red-hat-docs'
  },
  'rh-418-custom-pki': {
    title: 'Configuring a custom PKI (4.18)',
    url: `${RH}/4.18/html/configuring_network_settings/configuring-a-custom-pki`,
    kind: 'red-hat-docs'
  },
  'rh-421-abi-install': {
    title: 'Agent-based Installer: installing a cluster with customizations (4.21)',
    url: `${RH}/4.21/html/${ABI}/installing-with-agent-based-installer`,
    kind: 'red-hat-docs',
    retrieved: '2026-12-07'
  },
  'rh-421-abi-params': {
    title: 'Agent-based Installer: installation configuration parameters (4.21)',
    url: `${RH}/4.21/html/${ABI}/installation-config-parameters-agent`,
    kind: 'red-hat-docs',
    retrieved: '2026-12-07'
  },
  'rh-422-abi-install': {
    title: 'Agent-based Installer: installing a cluster with customizations (4.22)',
    url: `${RH}/4.22/html/${ABI}/installing-with-agent-based-installer`,
    kind: 'red-hat-docs',
    retrieved: '2026-12-07'
  },
  'rh-422-abi-params': {
    title: 'Agent-based Installer: installation configuration parameters (4.22)',
    url: `${RH}/4.22/html/${ABI}/installation-config-parameters-agent`,
    kind: 'red-hat-docs',
    retrieved: '2026-12-07'
  },
  'rh-50-abi-install': {
    title: 'Agent-based Installer: installing a cluster with customizations (5.0)',
    url: `${RH}/5.0/html/${ABI}/installing-with-agent-based-installer`,
    kind: 'red-hat-docs',
    retrieved: '2026-12-07'
  },
  'rh-50-abi-prepare': {
    title: 'Agent-based Installer: preparing to install, requirements and validation checks (5.0)',
    url: `${RH}/5.0/html/${ABI}/preparing-to-install-with-agent-based-installer`,
    kind: 'red-hat-docs',
    retrieved: '2026-12-07'
  },
  'rh-50-abi-params': {
    title: 'Agent-based Installer: installation configuration parameters (5.0)',
    url: `${RH}/5.0/html/${ABI}/installation-config-parameters-agent`,
    kind: 'red-hat-docs',
    retrieved: '2026-12-07'
  },
  'rh-422-ocmirror-v2': {
    title: 'Disconnected environments: oc-mirror plugin v2 (4.22)',
    url: `${RH}/4.22/html/disconnected_environments/about-installing-oc-mirror-v2`,
    kind: 'red-hat-docs',
    retrieved: '2026-12-07'
  },
  'rh-50-ocmirror': {
    title: 'Disconnected environments: mirroring images by using oc-mirror plugin v2 (5.0)',
    url: `${RH}/5.0/html/disconnected_environments/mirroring-images-by-using-oc-mirror-plugin`,
    kind: 'red-hat-docs',
    retrieved: '2026-12-07'
  },
  'rh-lifecycle-api': {
    title: 'Red Hat product life cycles: OpenShift Container Platform (general availability and support dates)',
    url: 'https://access.redhat.com/product-life-cycles/api/v1/products?name=OpenShift%20Container%20Platform%204',
    kind: 'red-hat-api',
    retrieved: '2026-12-07'
  },
  'rh-update-graph': {
    title: 'OpenShift update graph (Cincinnati): the stable channel lists the releases Red Hat publishes',
    url: 'https://api.openshift.com/api/upgrades_info/v1/graph?channel=stable-5.0&arch=amd64',
    kind: 'red-hat-api',
    retrieved: '2026-12-07'
  },
  'rh-mirror-clients': {
    title: 'Red Hat mirror: OpenShift client tools by release (openshift-install, oc)',
    url: 'https://mirror.openshift.com/pub/openshift-v4/x86_64/clients/ocp/',
    kind: 'red-hat-mirror',
    retrieved: '2026-12-07'
  },
  'upstream-installer-6235': {
    title: 'openshift/installer pull request 6235: add imageDigestSources, deprecate imageContentSources',
    url: 'https://github.com/openshift/installer/pull/6235',
    kind: 'upstream-source'
  },
  'upstream-ocmirror-types': {
    title: 'openshift/oc-mirror internal/pkg/api/v2alpha1 (the types that decode ImageSetConfiguration)',
    url: 'https://github.com/openshift/oc-mirror/tree/main/internal/pkg/api/v2alpha1',
    kind: 'upstream-source'
  }
});

/** CPU architectures the install-config `architecture` field accepts (4.18 to 5.0 docs). */
export const ARCHITECTURES = Object.freeze(['amd64', 'arm64', 'ppc64le', 's390x']);
export const DEFAULT_ARCHITECTURE = 'amd64';

/**
 * What Preflight claims, and what each claim rests on. Shown in the design contract and
 * written into the artifact manifest. `unverified` rules are choices, not facts.
 */
export const COMPATIBILITY_RULES = Object.freeze([
  {
    id: 'sno-platform-none',
    status: 'verified',
    statement: 'A single-node cluster sets platform to none. A multi-node cluster may use baremetal, vsphere or none.',
    evidence: ['rh-418-abi-install', 'rh-418-abi-prepare', 'rh-420-abi-install', 'rh-422-abi-install', 'rh-50-abi-install', 'rh-50-abi-prepare']
  },
  {
    id: 'vips-plural-baremetal',
    status: 'verified',
    statement: 'The baremetal platform takes apiVIPs and ingressVIPs (lists). Both must be set for bare metal and vSphere.',
    evidence: ['rh-418-abi-install', 'rh-418-abi-prepare', 'rh-419-abi-install', 'rh-420-abi-install', 'rh-421-abi-install', 'rh-422-abi-install', 'rh-50-abi-install']
  },
  {
    id: 'vips-not-for-none',
    status: 'verified',
    statement: 'The installer validation list requires apiVIPs and ingressVIPs for bare metal and vSphere only. Single-node (platform none) needs none.',
    evidence: ['rh-418-abi-prepare']
  },
  {
    id: 'architecture-values',
    status: 'verified',
    statement: 'compute and controlPlane architecture accept amd64, arm64, ppc64le and s390x. All pools use the same value. Connected and disconnected installs are listed for all four.',
    evidence: ['rh-418-abi-params', 'rh-418-abi-prepare', 'rh-420-abi-params', 'rh-421-abi-params', 'rh-422-abi-params', 'rh-50-abi-params']
  },
  {
    id: 'architecture-single-payload',
    status: 'verified',
    statement: 'A release with a single-architecture payload installs only on its own architecture. Only a multi payload installs on others.',
    evidence: ['rh-418-abi-install', 'rh-420-abi-install']
  },
  {
    id: 'architecture-payload-check',
    status: 'unverified',
    statement: 'Preflight cannot tell whether the release payload is single or multi. That needs oc adm release info against the registry, which Preflight does not run. The architecture you choose is recorded, not proven.',
    evidence: []
  },
  {
    id: 'mirror-key-imagecontentsources',
    status: 'verified',
    statement: 'The Agent-based Installer documentation for 4.18, 4.19, 4.20, 4.21, 4.22 and 5.0 writes the mirror configuration as install-config imageContentSources.',
    evidence: ['rh-418-abi-install', 'rh-419-abi-install', 'rh-420-abi-install', 'rh-418-abi-params', 'rh-420-abi-params', 'rh-421-abi-install', 'rh-421-abi-params', 'rh-422-abi-install', 'rh-422-abi-params', 'rh-50-abi-install', 'rh-50-abi-params']
  },
  {
    id: 'mirror-key-imagedigestsources',
    status: 'unverified',
    statement: 'The installer also accepts imageDigestSources and deprecates imageContentSources, and refuses both together (upstream pull request). The Red Hat Agent-based Installer pages read for this phase (4.18 to 5.0) do not list imageDigestSources, so it is offered as an option and not made the default.',
    evidence: ['upstream-installer-6235']
  },
  {
    id: 'trust-policy-configurable-418',
    status: 'verified',
    statement: 'From 4.18 the Agent-based Installer reads additionalTrustBundlePolicy (default Proxyonly; Always is allowed). Before 4.18 it was always Proxyonly.',
    evidence: ['rh-418-relnotes-installer', 'rh-418-custom-pki']
  },
  {
    id: 'trust-policy-default-always',
    status: 'unverified',
    statement: 'Whether a disconnected install with a trust bundle needs additionalTrustBundlePolicy Always depends on whether the cluster uses a proxy and on what must trust the mirror CA after installation. Nothing Preflight has read decides it, so Preflight does not choose Always for you: it leaves the field out (installer default Proxyonly) until you choose a value, and the readiness result says a decision is needed. Earlier Preflight versions wrote Always automatically.',
    evidence: ['rh-418-custom-pki']
  },
  {
    id: 'trust-policy-spelling',
    status: 'unverified',
    statement: 'The values are written Proxyonly and Always, the spelling the installer type uses. The documentation read for this phase names the parameter but spells the first value in prose only.',
    evidence: ['rh-418-relnotes-installer']
  },
  {
    id: 'ocmirror-v2alpha1-fields',
    status: 'verified',
    statement: 'ImageSetConfiguration v2alpha1 defines apiVersion, kind, archiveSize and mirror (platform, operators, additionalImages, helm, blockedImages). It defines no metadata and no storageConfig. The destination is given on the command line.',
    evidence: ['rh-418-ocmirror-v2', 'upstream-ocmirror-types']
  },
  {
    id: 'ocmirror-architectures',
    status: 'verified',
    statement: 'mirror.platform.architectures lists amd64, arm64, ppc64le, s390x or multi. The default is amd64. A release range is minVersion and maxVersion on a channel.',
    evidence: ['rh-418-ocmirror-v2']
  },
  {
    id: 'ocmirror-non-amd64-minimum',
    status: 'verified',
    statement: 'oc-mirror plugin v2 is supported on aarch64, ppc64le and s390x for OpenShift 4.14 and later. Use the latest oc-mirror v2 whatever release you mirror.',
    evidence: ['rh-418-ocmirror-v2']
  },
  {
    id: 'ocmirror-generated-resources',
    status: 'verified',
    statement: 'oc-mirror v2 generates the ImageDigestMirrorSet, ImageTagMirrorSet and CatalogSource resources after mirroring, and Red Hat says their spec fields must not be changed. Files Preflight writes before mirroring are previews, not replacements.',
    evidence: ['rh-418-ocmirror-v2']
  },
  {
    id: 'idms-itms-fields',
    status: 'verified',
    statement: 'ImageDigestMirrorSet carries spec.imageDigestMirrors and ImageTagMirrorSet carries spec.imageTagMirrors.',
    evidence: ['rh-418-ocmirror-v2']
  },
  {
    id: 'idms-itms-apiversion',
    status: 'unverified',
    statement: 'The apiVersion config.openshift.io/v1 for those two kinds is the OpenShift API group. It was not read from a page fetched for this phase.',
    evidence: []
  },
  {
    id: 'mirror-layout',
    status: 'unverified',
    statement: 'oc-mirror v2 normally places ocp-release under .../openshift/release-images and ocp-v4.0-art-dev under .../openshift/release. Only a community write-up shows this, so Preflight does not enforce a layout. Compare your lines with the idms-oc-mirror.yaml oc-mirror writes.',
    evidence: []
  },
  {
    id: 'abi-field-set-421-to-50',
    status: 'verified',
    statement: 'The install-config and agent-config parameters Preflight writes (platform, apiVIPs, ingressVIPs, networking, imageContentSources, architecture, rendezvousIP, hosts, interfaces, rootDeviceHints, bonds) are listed the same way in the 4.20, 4.21, 4.22 and 5.0 Agent-based Installer pages. Compared page text on 2026-12-07: the differences were unrelated parameters (cloud platforms, vSphere zones, osImageStream, network observability, two-node fencing).',
    evidence: ['rh-420-abi-params', 'rh-421-abi-params', 'rh-422-abi-params', 'rh-50-abi-params', 'rh-420-abi-install', 'rh-421-abi-install', 'rh-422-abi-install', 'rh-50-abi-install']
  },
  {
    id: 'ocmirror-v2alpha1-421-50',
    status: 'verified',
    statement: 'The 4.21, 4.22 and 5.0 oc-mirror plugin v2 pages still describe ImageSetConfiguration v2alpha1 with mirror.platform.channels (minVersion, maxVersion), operators, additionalImages and helm, and still run as oc mirror --v2. storageConfig appears on the 5.0 page only in the v1-to-v2 migration section, where it must be removed.',
    evidence: ['rh-422-ocmirror-v2', 'rh-50-ocmirror']
  },
  {
    id: 'ocmirror-platforms-50',
    status: 'verified',
    statement: 'oc-mirror v2 2.0.0 (OpenShift 5.0) adds mirror.platform.platforms (os and architecture entries, sparse manifests). It replaces mirror.platform.architectures, which is deprecated but still accepted; the two are mutually exclusive, and platforms does not take the value multi. Sparse manifests need a target registry that supports them. Preflight keeps writing architectures (omitted for amd64) because it cannot tell whether your registry supports sparse manifests.',
    evidence: ['rh-50-ocmirror']
  },
  {
    id: 'ocmirror-download-console',
    status: 'verified',
    statement: 'The 4.22 and 5.0 documentation download the oc-mirror plugin from the Downloads page of the Red Hat Hybrid Cloud Console (OpenShift disconnected installation tools), and verify it with oc mirror --v2 --help. Preflight gives no direct oc-mirror archive link for 5.0 because the Red Hat mirror directory for 5.0 holds no oc-mirror archive.',
    evidence: ['rh-422-ocmirror-v2', 'rh-50-ocmirror', 'rh-mirror-clients']
  },
  {
    id: 'installer-download-mirror',
    status: 'verified',
    statement: 'Red Hat publishes openshift-install and oc per exact release at https://mirror.openshift.com/pub/openshift-v4/<arch>/clients/ocp/<release>/ (listing read 2026-12-07 for 5.0.3, the stable-4.22, stable-4.21 and stable-4.18 directories). A minor version resolves only through the stable-<minor> directory, which names whatever release is newest on the day of download.',
    evidence: ['rh-mirror-clients']
  },
  {
    id: 'release-catalog-source',
    status: 'verified',
    statement: 'General availability and support dates come from the Red Hat product life cycle API; the releases in a minor come from the stable channel of the OpenShift update graph. Both were read on 2026-12-07 for the bundled catalog. A refreshed catalog can add releases and a newer minor. It does not make a release validated.',
    evidence: ['rh-lifecycle-api', 'rh-update-graph']
  },
  {
    id: 'ibmz-kvm-50',
    status: 'verified',
    statement: 'OpenShift 5.0.0 has a known issue that affects Agent-based Installer deployments for IBM Z (s390x) clusters on RHEL KVM. It is resolved in 5.0.1; use 5.0.1 or later. On IBM Z the minimum memory is 24 GB RAM per host instead of 16 GB.',
    evidence: ['rh-50-abi-install', 'rh-50-abi-prepare']
  },
  {
    id: 'installer-release-pairing',
    status: 'unverified',
    statement: 'The installer and the release are expected to be the same minor version. Preflight compares the installer version you declare. It does not run openshift-install to read it.',
    evidence: []
  }
]);

/**
 * Field set per release. Every supported release shares one schema today. The list is data so
 * a release that changes a field gets its own entry instead of an if inside the generator.
 */
const SHARED_INSTALL_CONFIG = Object.freeze({
  singleNodePlatform: 'none',
  multiNodePlatform: 'baremetal',
  apiVipsKey: 'apiVIPs',
  ingressVipsKey: 'ingressVIPs',
  singleNodeNeedsVips: false,
  mirrorKeyDefault: 'imageContentSources',
  mirrorKeysAccepted: Object.freeze(['imageContentSources', 'imageDigestSources']),
  trustPolicyConfigurable: true,
  trustPolicyKey: 'additionalTrustBundlePolicy',
  trustPolicyDefault: 'Proxyonly'
});

/**
 * `support: 'supported'` means Preflight validated artifact generation for the release against
 * Red Hat documentation (see the header). `cautions` are facts about a release that change what
 * a person should do; they are shown as warnings when they apply. `notes` are for the contract
 * page only.
 */
export const RELEASE_PROFILES = Object.freeze([
  {
    minor: '4.18',
    support: 'supported',
    evidence: ['rh-418-abi-install', 'rh-418-abi-prepare', 'rh-418-abi-params', 'rh-418-ocmirror-v2', 'rh-418-relnotes-installer'],
    note: 'The release the lab ran first. Every rule above was read in the 4.18 documentation.',
    installConfig: SHARED_INSTALL_CONFIG
  },
  {
    minor: '4.19',
    support: 'supported',
    evidence: ['rh-419-abi-install', 'rh-418-ocmirror-v2'],
    note: 'Agent-based Installer page read for 4.19. The oc-mirror v2 and trust pages were read for 4.18 and applied to 4.19.',
    installConfig: SHARED_INSTALL_CONFIG
  },
  {
    minor: '4.20',
    support: 'supported',
    evidence: ['rh-420-abi-install', 'rh-420-abi-params', 'rh-418-ocmirror-v2'],
    note: 'Agent-based Installer pages read for 4.20. The oc-mirror v2 and trust pages were read for 4.18 and applied to 4.20.',
    installConfig: SHARED_INSTALL_CONFIG
  },
  {
    minor: '4.21',
    support: 'supported',
    evidence: ['rh-421-abi-install', 'rh-421-abi-params', 'rh-422-ocmirror-v2', 'rh-418-relnotes-installer'],
    note: 'Agent-based Installer pages read for 4.21 on 2026-12-07 and compared with 4.20: no parameter Preflight writes changed. oc-mirror v2 read for 4.21 through the 4.22 page (same text).',
    installConfig: SHARED_INSTALL_CONFIG
  },
  {
    minor: '4.22',
    support: 'supported',
    evidence: ['rh-422-abi-install', 'rh-422-abi-params', 'rh-422-ocmirror-v2', 'rh-418-relnotes-installer'],
    note: 'Agent-based Installer pages and oc-mirror v2 read for 4.22 on 2026-12-07. New in the pages: osImageStream (Technology Preview) and two-node clusters with fencing. Preflight writes neither.',
    installConfig: SHARED_INSTALL_CONFIG
  },
  {
    minor: '5.0',
    support: 'supported',
    evidence: ['rh-50-abi-install', 'rh-50-abi-prepare', 'rh-50-abi-params', 'rh-50-ocmirror', 'rh-418-relnotes-installer'],
    note: 'Agent-based Installer pages and oc-mirror v2 read for 5.0 on 2026-12-07 and compared with 4.22: no parameter Preflight writes changed. RHEL CoreOS is 10.x; the node operating system stream is not a field Preflight writes.',
    installConfig: SHARED_INSTALL_CONFIG,
    cautions: Object.freeze([
      {
        id: 'ibmz-kvm-50',
        appliesTo: { architecture: 's390x', versionMatches: /^5\.0(?:\.0)?$/ },
        severity: 'warn',
        text: 'OpenShift 5.0.0 has a known Agent-based Installer issue on IBM Z (s390x) clusters on RHEL KVM, resolved in 5.0.1. Use 5.0.1 or later. IBM Z hosts need at least 24 GB RAM.',
        evidence: ['rh-50-abi-install', 'rh-50-abi-prepare']
      },
      {
        id: 'ocmirror-architectures-deprecated-50',
        appliesTo: { architectureNot: 'amd64' },
        severity: 'info',
        text: 'oc-mirror v2 for 5.0 deprecates mirror.platform.architectures in favour of platforms (sparse manifests, which need a target registry that supports them). Preflight still writes architectures; it is accepted.',
        evidence: ['rh-50-ocmirror']
      }
    ])
  }
]);

/** Minor versions Preflight has validated, oldest first. */
export const VALIDATED_MINORS = Object.freeze(RELEASE_PROFILES.filter((p) => p.support === 'supported').map((p) => p.minor));

/** { first, last } of the validated minors. Kept for callers that print a range. */
export const SUPPORTED_RELEASE_RANGE = Object.freeze({
  first: RELEASE_PROFILES[0].minor,
  last: RELEASE_PROFILES[RELEASE_PROFILES.length - 1].minor
});

/** "4.18, 4.19, 4.20, 4.21, 4.22 and 5.0" for messages. Derived, never typed. */
export function validatedReleaseList() {
  const list = [...VALIDATED_MINORS];
  return list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list.join('');
}

const VERSION = /^(\d+)\.(\d+)(?:\.(\d+)(?:-([0-9A-Za-z.]+))?)?$/;

const text = (value) => String(value ?? '').trim();

/**
 * @returns {{ raw, major, minor, patch, minorKey, exact }|null}
 *   `4.18` is a minor (exact false). `4.18.5` and `4.18.5-rc.1` are exact.
 */
export function parseRelease(version) {
  const match = text(version).match(VERSION);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return {
    raw: text(version),
    major,
    minor,
    patch: match[3] === undefined ? null : Number(match[3]),
    prerelease: match[4] || '',
    minorKey: `${major}.${minor}`,
    exact: match[3] !== undefined
  };
}

function compareMinor(a, b) {
  return a.major !== b.major ? a.major - b.major : a.minor - b.minor;
}

/**
 * The profile that applies to a release.
 *
 *   supported    the minor has its own validated profile.
 *   unverified   newer than a validated profile, or a minor with no profile between two that
 *                have one (a minor Red Hat has not released, or one Preflight has not read). The
 *                nearest earlier profile's fields are used and the message says so.
 *   unsupported  older than the first validated minor.
 *   invalid      not a version.
 *
 * @returns {{ status: 'supported'|'unverified'|'unsupported'|'invalid', profile: object|null, release: object|null, message: string }}
 */
export function selectReleaseProfile(version) {
  const release = parseRelease(version);
  const example = `a minor version such as ${SUPPORTED_RELEASE_RANGE.last} or an exact release of it`;
  if (!release) {
    return {
      status: 'invalid',
      profile: null,
      release: null,
      message: text(version)
        ? `OpenShift version "${text(version)}" is not a release. Use ${example}.`
        : `OpenShift version is required. Use ${example}.`
    };
  }
  const first = parseRelease(SUPPORTED_RELEASE_RANGE.first);
  if (compareMinor(release, first) < 0) {
    return {
      status: 'unsupported',
      profile: null,
      release,
      message: `OpenShift ${release.minorKey} is older than the releases Preflight generates installation files for (${validatedReleaseList()}). The field rules were read for those releases only.`
    };
  }
  const exact = RELEASE_PROFILES.find((entry) => entry.minor === release.minorKey);
  if (exact) return { status: 'supported', profile: exact, release, message: '' };
  // The newest profile that is not newer than this release.
  const earlier = RELEASE_PROFILES
    .filter((entry) => compareMinor(parseRelease(entry.minor), release) < 0)
    .pop();
  return {
    status: 'unverified',
    profile: earlier,
    release,
    message: `OpenShift ${release.minorKey} is not one of the releases Preflight has validated (${validatedReleaseList()}). The ${earlier.minor} field set is used. Check the ${release.minorKey} install-config parameters before you install.`
  };
}

/** Cautions of a profile that apply to this release and architecture. */
export function applicableCautions(profile, { release, architecture } = {}) {
  return (profile?.cautions || []).filter((caution) => {
    const rule = caution.appliesTo || {};
    if (rule.architecture && rule.architecture !== architecture) return false;
    if (rule.architectureNot && rule.architectureNot === architecture) return false;
    if (rule.versionMatches && !rule.versionMatches.test(release?.raw || '')) return false;
    return true;
  });
}

/**
 * Validate the release, architecture and (optionally declared) installer version together.
 *
 * `installerVersion` is what the person says their openshift-install is. Preflight does not run
 * the binary, so an empty value is "not checked", never "matches".
 *
 * @returns {{
 *   errors: string[], warnings: string[],
 *   status: string, release: object|null, profile: object|null,
 *   architecture: string,
 *   installer: { status: 'pass'|'fail'|'not_checked', detail: string },
 *   checks: Array<{id: string, label: string, status: string, detail: string}>
 * }}
 */
export function validateReleaseSelection({ version, architecture, installerVersion } = {}) {
  const errors = [];
  const warnings = [];
  const checks = [];
  const selected = selectReleaseProfile(version);
  const arch = text(architecture) || DEFAULT_ARCHITECTURE;

  if (selected.status === 'invalid' || selected.status === 'unsupported') {
    errors.push(selected.message);
    checks.push({ id: 'release-supported', label: 'OpenShift release is a validated release', status: 'fail', detail: selected.message });
  } else if (selected.status === 'unverified') {
    warnings.push(selected.message);
    checks.push({ id: 'release-supported', label: 'OpenShift release is a validated release', status: 'warn', detail: selected.message });
  } else {
    checks.push({
      id: 'release-supported',
      label: 'OpenShift release is a validated release',
      status: 'pass',
      detail: `${selected.release.minorKey}: validated against Red Hat documentation (${selected.profile.evidence.length} sources). openshift-install was not run.`
    });
  }

  if (!ARCHITECTURES.includes(arch)) {
    const message = `CPU architecture "${arch}" is not one the installer accepts. Use ${ARCHITECTURES.join(', ')}.`;
    errors.push(message);
    checks.push({ id: 'architecture', label: 'CPU architecture', status: 'fail', detail: message });
  } else if (arch !== DEFAULT_ARCHITECTURE) {
    const message = `Architecture ${arch}: Preflight writes the matching install-config and imageset. Only amd64 has been run end to end in this lab, and Preflight cannot tell whether the release payload supports ${arch}. Use a release whose payload does (a ${arch} release or a multi payload).`;
    warnings.push(message);
    checks.push({ id: 'architecture', label: 'CPU architecture', status: 'warn', detail: message });
  } else {
    checks.push({ id: 'architecture', label: 'CPU architecture', status: 'pass', detail: `${arch}. Whether the release payload supports it is not checked.` });
  }

  const cautions = applicableCautions(selected.profile && selected.status !== 'unverified' ? selected.profile : null, { release: selected.release, architecture: arch });
  cautions.forEach((caution) => {
    if (caution.severity === 'warn') warnings.push(caution.text);
    checks.push({
      id: `release-caution-${caution.id}`,
      label: 'OpenShift release note',
      status: caution.severity === 'warn' ? 'warn' : 'info',
      detail: caution.text
    });
  });

  const installer = { status: 'not_checked', detail: 'The installer version was not declared. Preflight does not run openshift-install to read it.' };
  const declared = text(installerVersion);
  if (declared) {
    const installerRelease = parseRelease(declared);
    if (!installerRelease) {
      installer.status = 'fail';
      installer.detail = `Installer version "${declared}" is not a version. Use the release number of the installer you downloaded, for example ${SUPPORTED_RELEASE_RANGE.last}.1.`;
      errors.push(installer.detail);
    } else if (selected.release && installerRelease.minorKey !== selected.release.minorKey) {
      installer.status = 'fail';
      installer.detail = `openshift-install ${installerRelease.raw} does not match OpenShift ${selected.release.raw}. The installer and the release must be the same minor version (${selected.release.minorKey}).`;
      errors.push(installer.detail);
    } else if (selected.release && selected.release.exact && installerRelease.exact && installerRelease.raw !== selected.release.raw) {
      installer.status = 'warn';
      installer.detail = `openshift-install ${installerRelease.raw} is the same minor as release ${selected.release.raw} but a different patch. Use the installer that matches the release you mirrored. Preflight cannot confirm which release it would install.`;
      warnings.push(installer.detail);
    } else {
      installer.status = 'pass';
      installer.detail = `You declared openshift-install ${installerRelease.raw}. Preflight did not run it, so this is your statement, not a check.`;
    }
  }
  checks.push({
    id: 'installer-pairing',
    label: 'openshift-install matches the release',
    status: installer.status,
    detail: installer.detail
  });

  return {
    errors,
    warnings,
    status: selected.status,
    release: selected.release,
    profile: selected.profile,
    architecture: arch,
    installer,
    checks
  };
}

/** The platform block shape for a topology under a profile. */
export function platformFor(profile, topology) {
  const rules = (profile || RELEASE_PROFILES[RELEASE_PROFILES.length - 1]).installConfig;
  return topology === 'sno' ? rules.singleNodePlatform : rules.multiNodePlatform;
}

/** Rules a profile applies, for tests and the manifest. */
export function installConfigRules(profile) {
  return (profile || RELEASE_PROFILES[RELEASE_PROFILES.length - 1]).installConfig;
}

/** Compact record of the matrix verdict for the artifact manifest. */
export function describeSelection(selection) {
  return {
    version: selection.release?.raw || '',
    minor: selection.release?.minorKey || '',
    exact: selection.release?.exact === true,
    architecture: selection.architecture,
    support: selection.status,
    profile: selection.profile?.minor || '',
    installerVersion: selection.installer.status === 'pass' || selection.installer.status === 'warn'
      ? 'declared'
      : 'not declared',
    evidence: (selection.profile?.evidence || []).map((id) => ({ id, url: EVIDENCE[id]?.url || '' }))
  };
}
