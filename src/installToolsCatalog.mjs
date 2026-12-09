/**
 * OpenShift installation tools (openshift-install, oc, oc-mirror): what they are, where Red Hat
 * publishes them, which version each needs, how big they are and which states they can be in.
 *
 * Pure. No file, no network, no process. The server (installToolsService.mjs) and the form
 * (installToolsView.mjs) both read this one module, so the browser and the server cannot
 * disagree about a file name or a limit.
 *
 * Where the facts come from (read 2026-12-08, listings of
 * https://mirror.openshift.com/pub/openshift-v4/<arch>/clients/ocp/<release>/ for 4.18.10,
 * 4.21.1, 4.22.24 and 5.0.3; the 4.22.24 archives were opened to read their entries):
 *   openshift-install   openshift-install-linux-<release>.tar.gz   README.md + openshift-install
 *                       (473 MB packed, 758 MB unpacked for x86_64 4.22.24)
 *   oc                  openshift-client-linux-<release>.tar.gz     README.md + oc + kubectl
 *                       (kubectl is a HARD LINK to oc inside the archive, 44 MB packed, 137 MB unpacked)
 *   oc-mirror           oc-mirror.tar.gz                            oc-mirror, NOT versioned in its name,
 *                       and published in the release directory of some releases only (4.18.10 and 4.22.24
 *                       have it, 5.0.3 does not). 133 MB packed, 321 MB unpacked.
 *   checksums           sha256sum.txt        every file of the directory
 *                       sha256sum.txt.gpg    the SAME text inside an OpenPGP signed message, signed by
 *                                            Red Hat release key 2 (the key is in redhatReleaseKey.mjs)
 * Native files: the x86_64 directory holds the amd64 build under the plain name, the aarch64
 * directory holds the arm64 build under the plain name. macOS builds are in the x86_64 directory.
 *
 * Version rules (how the tools relate to the release you selected):
 *   openshift-install  the exact release. Red Hat documents that an installer installs only its own
 *                      release, and that it installs only the release architecture it prints.
 *   oc                 the same minor. A newer major or minor (for example oc 5.0 against OpenShift
 *                      4.22) is not assumed compatible for installation work. Match the release's
 *                      client from the same clients/ocp/<release>/ directory.
 *   oc-mirror          the same minor. The archive has no version in its name; it is the file of the
 *                      release directory it was taken from. Red Hat does not publish a skew rule for
 *                      it, so this is Preflight's conservative choice and the page says so.
 */
import { MIRROR_BASE, ARCH_DIRECTORY, OC_MIRROR_DOWNLOAD_PAGE } from './openshiftReleaseCatalog.mjs';
import { VALIDATED_MINORS } from './openshiftReleaseMatrix.mjs';

export const INSTALL_TOOLS_CONTRACT_VERSION = 1;
export { OC_MIRROR_DOWNLOAD_PAGE, MIRROR_BASE, ARCH_DIRECTORY };

const GiB = 1024 * 1024 * 1024;
const MiB = 1024 * 1024;

export const TOOL_IDS = Object.freeze(['openshift-install', 'oc', 'oc-mirror']);

/** An exact GA release. Nothing else ever reaches a URL or a directory name. */
export const EXACT_GA_RELEASE = /^\d+\.\d+\.\d+$/;
export const MINOR_RELEASE = /^\d+\.\d+$/;

export const ARCHITECTURES = Object.freeze(['amd64', 'arm64', 'ppc64le', 's390x']);

export const TOOLS = Object.freeze({
  'openshift-install': Object.freeze({
    id: 'openshift-install',
    label: 'OpenShift Installer',
    binary: 'openshift-install',
    versionRule: 'exact',
    requirement: Object.freeze({ connected: 'required', disconnected: 'required' }),
    requirementText: Object.freeze({
      connected: 'Required. Creates the installation image.',
      disconnected: 'Required. Creates the installation image.'
    }),
    archive: Object.freeze({
      /** The only entries a real archive holds. Anything else is refused. */
      binary: 'openshift-install',
      skip: Object.freeze(['README.md']),
      ignoredLinks: Object.freeze([]),
      maxArchiveBytes: Math.round(1.25 * GiB),
      maxBinaryBytes: Math.round(1.75 * GiB),
      maxExtractedBytes: 2 * GiB,
      /** Packed to unpacked, for the early space check only (4.22.24: 1.6). The exact size is read from the archive. */
      extractionFactor: 1.8
    })
  }),
  oc: Object.freeze({
    id: 'oc',
    label: 'OpenShift CLI (oc)',
    binary: 'oc',
    versionRule: 'same-minor',
    requirement: Object.freeze({ connected: 'required', disconnected: 'required' }),
    requirementText: Object.freeze({
      connected: 'Required. Reads the release and the cluster.',
      disconnected: 'Required. Reads the release and the cluster.'
    }),
    archive: Object.freeze({
      binary: 'oc',
      skip: Object.freeze(['README.md']),
      // `kubectl` is a hard link to `oc` in Red Hat's archive. It is never created here.
      ignoredLinks: Object.freeze([Object.freeze({ name: 'kubectl', target: 'oc' })]),
      maxArchiveBytes: 256 * MiB,
      maxBinaryBytes: 640 * MiB,
      maxExtractedBytes: 1 * GiB,
      extractionFactor: 3.6
    })
  }),
  'oc-mirror': Object.freeze({
    id: 'oc-mirror',
    label: 'OC Mirror',
    binary: 'oc-mirror',
    versionRule: 'same-minor',
    requirement: Object.freeze({ connected: 'optional', disconnected: 'conditional' }),
    requirementText: Object.freeze({
      connected: 'Optional. Not needed for a connected installation.',
      disconnected: 'Required when mirroring images.'
    }),
    archive: Object.freeze({
      binary: 'oc-mirror',
      skip: Object.freeze([]),
      ignoredLinks: Object.freeze([]),
      maxArchiveBytes: 512 * MiB,
      maxBinaryBytes: Math.round(1.25 * GiB),
      maxExtractedBytes: Math.round(1.5 * GiB),
      extractionFactor: 3
    })
  })
});

export const isToolId = (value) => TOOL_IDS.includes(value);

// ------------------------------------------------------------------ storage and transfer limits

export const STORAGE_LIMITS = Object.freeze({
  /** Free space that must remain after any download, upload or extraction. */
  reserveBytes: 2 * GiB,
  /** All Preflight-managed tools together. */
  maxManagedBytes: 6 * GiB,
  /** Received archives that wait for verification files. */
  maxQuarantine: 2,
  /** Checksum manifest, signature or other small verification file. */
  maxVerificationFileBytes: 1 * MiB,
  /** A manifest downloaded from Red Hat. */
  maxDownloadedManifestBytes: 256 * 1024,
  /** Verification files held at once, and how long. */
  maxVerificationFiles: 8,
  verificationFileTtlMs: 24 * 3600 * 1000,
  /** Operations running at once, and how long a finished one is remembered. */
  maxConcurrentOperations: 2,
  finishedOperationTtlMs: 15 * 60 * 1000,
  /** Archive structure. */
  maxArchiveEntries: 16,
  maxPaxHeaderBytes: 64 * 1024,
  /** Network. */
  idleTimeoutMs: 30 * 1000,
  downloadDeadlineMs: 45 * 60 * 1000,
  maxRedirects: 3,
  /** Running a tool to read its version. */
  versionTimeoutMs: 15 * 1000,
  versionMaxOutputBytes: 64 * 1024
});

/** Smallest and largest value an administrator may set for the two sizes they can change. */
export const STORAGE_OVERRIDE_BOUNDS = Object.freeze({
  reserveBytes: { min: 512 * MiB, max: 64 * GiB },
  maxManagedBytes: { min: 1 * GiB, max: 64 * GiB }
});

// ------------------------------------------------------------------ architecture

const NODE_ARCH = Object.freeze({ x64: 'amd64', arm64: 'arm64', s390x: 's390x' });

/** The architecture Preflight itself runs on, in OpenShift's names. Anything else is 'unsupported'. */
export function runtimeArchitecture({ arch = process.arch, endianness = 'LE' } = {}) {
  if (arch === 'ppc64') return endianness === 'LE' ? 'ppc64le' : 'unsupported';
  return NODE_ARCH[arch] || 'unsupported';
}

export const architectureDirectory = (architecture) => ARCH_DIRECTORY[architecture] || null;

const ARCH_LABEL = Object.freeze({ amd64: 'x86_64', arm64: 'aarch64', ppc64le: 'ppc64le', s390x: 's390x' });
export const architectureLabel = (architecture) => ARCH_LABEL[architecture] || String(architecture || 'unknown');

// ------------------------------------------------------------------ release helpers

/** 'exact' for 4.22.24, 'minor' for 4.22, 'invalid' for anything else. */
export function releaseKind(value) {
  const raw = String(value ?? '').trim();
  if (EXACT_GA_RELEASE.test(raw)) return 'exact';
  if (MINOR_RELEASE.test(raw)) return 'minor';
  return 'invalid';
}

export const minorOf = (value) => {
  const match = /^(\d+)\.(\d+)/.exec(String(value ?? '').trim());
  return match ? `${Number(match[1])}.${Number(match[2])}` : '';
};

/**
 * Distance between two minors in the order OpenShift ships them. 4.22 is followed by 5.0, so the
 * validated list gives the order; two minors it does not hold fall back to the plain order within
 * one major, and across majors they are unknown (null).
 */
export function minorDistance(from, to, { known = VALIDATED_MINORS } = {}) {
  const a = minorOf(from);
  const b = minorOf(to);
  if (!a || !b) return null;
  const order = [...known];
  const i = order.indexOf(a);
  const j = order.indexOf(b);
  if (i !== -1 && j !== -1) return j - i;
  const [am, an] = a.split('.').map(Number);
  const [bm, bn] = b.split('.').map(Number);
  return am === bm ? bn - an : null;
}

// ------------------------------------------------------------------ version policy

/** One line each, shown in the form and in the documentation. */
export function versionPolicyText(tool, release) {
  const raw = String(release ?? '').trim();
  const kind = releaseKind(raw);
  const minor = minorOf(raw);
  if (tool === 'openshift-install') {
    return kind === 'exact' ? `Exactly ${raw}` : 'The exact release you selected (choose a full release such as 4.22.24)';
  }
  if (tool === 'oc') return minor ? `Release ${minor}` : 'The selected minor version';
  if (tool === 'oc-mirror') return minor ? `Release ${minor}` : 'The selected minor version';
  return '';
}

/**
 * Does a detected version satisfy the tool's rule for the selected release?
 * @returns {{ status: 'match'|'compatible'|'mismatch'|'unknown', reason: string }}
 */
export function evaluateVersion(tool, detected, release, options = {}) {
  const have = String(detected ?? '').trim();
  const want = String(release ?? '').trim();
  if (!have) return { status: 'unknown', reason: 'The version could not be read.' };
  if (releaseKind(want) === 'invalid') return { status: 'unknown', reason: 'No release is selected.' };
  const rule = TOOLS[tool]?.versionRule;
  if (rule === 'exact') {
    if (releaseKind(want) !== 'exact') return { status: 'unknown', reason: 'Choose a full release first.' };
    return have === want
      ? { status: 'match', reason: `Version ${have} is the selected release.` }
      : { status: 'mismatch', reason: `This is ${have}. The selected release is ${want}. An installer installs only its own release.` };
  }
  const distance = minorDistance(have, want, options); // positive: the tool is older than the release
  if (distance === null) return { status: 'unknown', reason: `Version ${have} cannot be compared with ${minorOf(want) || want}.` };
  if (rule === 'minor-or-newer') {
    if (distance > 0) return { status: 'mismatch', reason: `${have} is older than ${minorOf(want)}. Red Hat documents that an earlier oc cannot run every command of a later OpenShift.` };
    return distance === 0
      ? { status: 'match', reason: `${have} is the same minor version as the release.` }
      : { status: 'compatible', reason: `${have} is newer than ${minorOf(want)}, which is accepted.` };
  }
  if (rule === 'same-minor') {
    const label = tool === 'oc' ? 'oc' : tool === 'oc-mirror' ? 'oc-mirror' : 'This tool';
    return distance === 0
      ? { status: 'match', reason: `${have} is the same minor version as the release.` }
      : { status: 'mismatch', reason: `${have} is not release ${minorOf(want)}. ${label} should match the selected minor; a newer major or minor is not assumed compatible.` };
  }
  return { status: 'unknown', reason: 'No rule is defined for this tool.' };
}

// ------------------------------------------------------------------ official downloads

/** Where a person or Preflight takes a tool from. The workstation list is what the page offers. */
export const WORKSTATION_PLATFORMS = Object.freeze([
  Object.freeze({ id: 'linux-amd64', label: 'Linux x86_64', os: 'linux', architecture: 'amd64' }),
  Object.freeze({ id: 'linux-arm64', label: 'Linux aarch64', os: 'linux', architecture: 'arm64' }),
  Object.freeze({ id: 'mac-amd64', label: 'macOS (Intel)', os: 'mac', architecture: 'amd64' }),
  Object.freeze({ id: 'mac-arm64', label: 'macOS (Apple silicon)', os: 'mac', architecture: 'arm64' })
]);
export const platformById = (id) => WORKSTATION_PLATFORMS.find((platform) => platform.id === id) || null;

export const MANIFEST_FILE = 'sha256sum.txt';
export const SIGNATURE_FILE = 'sha256sum.txt.gpg';

/**
 * The directory and file Red Hat publishes for a tool, release and platform. Pure text. Returns
 * null for a tool or platform Red Hat does not publish (oc-mirror for macOS) and for a release
 * that is not an exact GA release, because a minor names no file.
 */
export function officialFile({ tool, release, os = 'linux', architecture = 'amd64', mirrorBase = MIRROR_BASE } = {}) {
  const rel = String(release ?? '').trim();
  if (!isToolId(tool) || !EXACT_GA_RELEASE.test(rel)) return null;
  const dir = architectureDirectory(architecture);
  if (!dir) return null;
  const base = String(mirrorBase).replace(/\/+$/, '');
  let file;
  let directoryArch = dir;
  if (tool === 'openshift-install') {
    if (os === 'linux') file = `openshift-install-linux-${rel}.tar.gz`;
    else if (os === 'mac') { file = architecture === 'arm64' ? `openshift-install-mac-arm64-${rel}.tar.gz` : `openshift-install-mac-${rel}.tar.gz`; directoryArch = ARCH_DIRECTORY.amd64; }
  } else if (tool === 'oc') {
    if (os === 'linux') file = `openshift-client-linux-${rel}.tar.gz`;
    else if (os === 'mac') { file = architecture === 'arm64' ? `openshift-client-mac-arm64-${rel}.tar.gz` : `openshift-client-mac-${rel}.tar.gz`; directoryArch = ARCH_DIRECTORY.amd64; }
  } else if (tool === 'oc-mirror') {
    if (os === 'linux') file = 'oc-mirror.tar.gz';
  }
  if (!file) return null;
  const directoryUrl = `${base}/${directoryArch}/clients/ocp/${rel}/`;
  return {
    tool,
    release: rel,
    os,
    architecture,
    file,
    directoryUrl,
    url: `${directoryUrl}${file}`,
    manifestUrl: `${directoryUrl}${MANIFEST_FILE}`,
    signatureUrl: `${directoryUrl}${SIGNATURE_FILE}`
  };
}

/** Everything the "Download to workstation" action needs for one platform. */
export function workstationDownloads({ release, platform = 'linux-amd64', mirrorBase = MIRROR_BASE } = {}) {
  const chosen = platformById(platform) || platformById('linux-amd64');
  const exact = EXACT_GA_RELEASE.test(String(release ?? '').trim());
  const tools = TOOL_IDS.map((tool) => {
    const file = officialFile({ tool, release, os: chosen.os, architecture: chosen.architecture, mirrorBase });
    const note = tool === 'oc-mirror'
      ? (chosen.os === 'mac'
        ? 'Red Hat publishes oc-mirror for Linux only. Take it from the Hybrid Cloud Console downloads page.'
        : 'Red Hat puts oc-mirror in the release directory of some releases only (5.0.3 does not have it). If the link does not work, take it from the Hybrid Cloud Console downloads page.')
      : '';
    return {
      tool,
      available: Boolean(file),
      reason: file ? '' : (exact ? 'Red Hat does not publish this tool for the chosen platform.' : 'Choose a full release such as 4.22.24 first.'),
      file: file?.file || '',
      url: file?.url || '',
      directoryUrl: file?.directoryUrl || '',
      manifestUrl: file?.manifestUrl || '',
      signatureUrl: file?.signatureUrl || '',
      note
    };
  });
  return {
    release: String(release ?? '').trim(),
    exact,
    platform: chosen.id,
    platformLabel: chosen.label,
    platforms: WORKSTATION_PLATFORMS.map(({ id, label }) => ({ id, label })),
    consolePage: OC_MIRROR_DOWNLOAD_PAGE,
    tools
  };
}

// ------------------------------------------------------------------ states

export const TOOL_STATES = Object.freeze({
  not_available: { label: 'Not available', tone: 'neutral' },
  downloading: { label: 'Downloading', tone: 'progress' },
  uploading: { label: 'Uploading', tone: 'progress' },
  verifying: { label: 'Verifying', tone: 'progress' },
  needs_verification_files: { label: 'Needs verification files', tone: 'warning' },
  available_verified: { label: 'Available and verified', tone: 'success' },
  available_image: { label: 'Available (from the image)', tone: 'success' },
  version_mismatch: { label: 'Version mismatch', tone: 'danger' },
  architecture_mismatch: { label: 'Architecture mismatch', tone: 'danger' },
  verification_failed: { label: 'Verification failed', tone: 'danger' },
  insufficient_storage: { label: 'Insufficient storage', tone: 'danger' },
  removed: { label: 'Removed', tone: 'neutral' }
});

/** How a person reads the trust level of a tool. `executable` is the only thing that lets Preflight run it. */
export const TRUST_LEVELS = Object.freeze({
  'publisher-signed': {
    label: 'Signed by Red Hat',
    executable: true,
    detail: 'The checksum file carries a Red Hat signature that Preflight checked against a Red Hat key it already holds, and the archive matched it.'
  },
  'origin-https': {
    label: 'Checked against Red Hat over HTTPS',
    executable: true,
    detail: 'The checksum came from Red Hat\'s download site over a verified HTTPS connection and the archive matched it. The signature file was not available to check.'
  },
  'administrator-trusted': {
    label: 'Trusted by your administrator',
    executable: true,
    detail: 'The archive came from the tools directory your administrator mounted and declared trusted, and it matched its checksum.'
  },
  'integrity-only': {
    label: 'Checksum matches, publisher not established',
    executable: false,
    detail: 'The archive matches the checksum file you gave. Nothing shows who made that file, so Preflight will not run the tool. Add the Red Hat signed file (sha256sum.txt.gpg).'
  },
  'image-provided': {
    label: 'Provided by the container image',
    executable: true,
    detail: 'The file came with the container image. Preflight did not verify it.'
  }
});

export const OPERATION_PHASES = Object.freeze(['queued', 'downloading', 'uploading', 'verifying', 'extracting', 'checking', 'done', 'failed']);

// ------------------------------------------------------------------ errors

/**
 * Every refusal has a stable code. `state` says how the form shows it, `status` is the HTTP status
 * an endpoint answers with. The message is what a person sees: no path, no raw exception.
 */
export const ERRORS = Object.freeze({
  'invalid-request': { status: 400, state: null, message: 'The request is not valid.' },
  'unknown-tool': { status: 400, state: null, message: 'That is not a tool Preflight manages.' },
  'release-not-exact': { status: 400, state: null, message: 'Choose a full release such as 4.22.24. Preflight does not choose a patch release for you.' },
  'unsupported-architecture': { status: 409, state: 'architecture_mismatch', message: 'Preflight runs on an architecture Red Hat does not publish tools for.' },
  'disconnected-mode': { status: 409, state: null, message: 'This installation is Disconnected, so Preflight makes no outside request. Upload the archive instead.' },
  'downloads-disabled': { status: 409, state: null, message: 'Your administrator turned off downloads from Preflight. Upload the archive instead.' },
  'operation-in-progress': { status: 409, state: null, message: 'That tool is already being prepared. Wait for it to finish.' },
  'too-many-operations': { status: 429, state: null, message: 'Preflight is already preparing other tools. Try again when one finishes.' },
  'not-published': { status: 404, state: 'not_available', message: 'Red Hat does not publish this file for this release. If it is oc-mirror, take it from the Hybrid Cloud Console downloads page and upload it.' },
  'network-error': { status: 502, state: 'not_available', message: 'Preflight could not reach Red Hat\'s download site. Nothing was kept.' },
  'network-timeout': { status: 504, state: 'not_available', message: 'The download stalled or took too long. Nothing was kept.' },
  'redirect-refused': { status: 502, state: 'not_available', message: 'The download site sent Preflight somewhere it does not trust. Nothing was kept.' },
  'manifest-invalid': { status: 422, state: 'verification_failed', message: 'The checksum file is not in the format Red Hat publishes, or it names more than one release.' },
  'signature-invalid': { status: 422, state: 'verification_failed', message: 'The signature on the checksum file is not valid. Do not use these files.' },
  'signature-format-unsupported': { status: 422, state: 'verification_failed', message: 'The checksum signature uses a format Preflight cannot verify.' },
  'signature-key-untrusted': { status: 422, state: 'verification_failed', message: 'The checksum file is signed by a key Preflight does not trust.' },
  'checksum-not-listed': { status: 422, state: 'verification_failed', message: 'The archive is not listed in the checksum file you gave. The files do not belong together.' },
  'checksum-mismatch': { status: 422, state: 'verification_failed', message: 'The archive does not match its checksum. It was damaged or changed. Nothing was kept.' },
  'verification-files-missing': { status: 202, state: 'needs_verification_files', message: 'The archive was received but cannot be trusted yet. Add the checksum file sha256sum.txt.gpg from the same Red Hat directory.' },
  'verification-files-unsigned': { status: 202, state: 'needs_verification_files', message: 'The checksum file matches the archive, but nothing shows who made it. Add the Red Hat signed file sha256sum.txt.gpg. The tool cannot be trusted for execution yet.' },
  'unsupported-archive': { status: 422, state: 'verification_failed', message: 'This is not a Linux tool archive Preflight can use.' },
  'archive-invalid': { status: 422, state: 'verification_failed', message: 'The archive is not a valid tool archive.' },
  'archive-unsafe': { status: 422, state: 'verification_failed', message: 'The archive holds something Preflight refuses to unpack (a path outside the tool, a link, a device or an unexpected file). Nothing was kept.' },
  'archive-too-large': { status: 413, state: 'insufficient_storage', message: 'The archive is larger than Preflight allows for this tool.' },
  'payload-too-large': { status: 413, state: 'insufficient_storage', message: 'The upload is larger than Preflight allows for this tool.' },
  'length-required': { status: 411, state: null, message: 'The upload must say how large it is.' },
  'insufficient-storage': { status: 507, state: 'insufficient_storage', message: 'There is not enough free space. Free some space or remove a prepared tool, then try again.' },
  'managed-limit': { status: 507, state: 'insufficient_storage', message: 'Preflight already holds as many tools as it is allowed to. Remove one you no longer need first.' },
  'architecture-mismatch': { status: 422, state: 'architecture_mismatch', message: 'This tool was built for a different architecture than the one Preflight runs on, so Preflight cannot run it.' },
  'platform-mismatch': { status: 422, state: 'architecture_mismatch', message: 'This is not a Linux tool, so Preflight cannot run it.' },
  'release-mismatch': { status: 422, state: 'version_mismatch', message: 'This archive is for a different release than the one selected.' },
  'version-mismatch': { status: 422, state: 'version_mismatch', message: 'The version of this tool does not match the selected release.' },
  'binary-not-runnable': { status: 422, state: 'verification_failed', message: 'The tool was verified but would not run here. The storage may forbid running programs, or the tool needs libraries this image does not have.' },
  'mounted-not-found': { status: 404, state: 'not_available', message: 'The mounted tools directory has no archive for this tool and release.' },
  'mounted-not-configured': { status: 409, state: null, message: 'No tools directory is mounted for Preflight.' },
  'not-found': { status: 404, state: null, message: 'Preflight holds no such prepared tool.' },
  'storage-unavailable': { status: 503, state: 'not_available', message: 'Preflight cannot use its tools storage. Ask your administrator to check it.' },
  'interrupted': { status: 499, state: 'not_available', message: 'The transfer was interrupted. Nothing was kept.' },
  'internal-error': { status: 500, state: 'not_available', message: 'The operation failed unexpectedly. Nothing was kept.' }
});

export function describeError(code) {
  return ERRORS[code] || ERRORS['internal-error'];
}

export function toolsContract() {
  return {
    version: INSTALL_TOOLS_CONTRACT_VERSION,
    tools: TOOL_IDS.map((id) => ({
      id,
      label: TOOLS[id].label,
      versionRule: TOOLS[id].versionRule,
      requirement: TOOLS[id].requirement,
      archive: {
        binary: TOOLS[id].archive.binary,
        skip: [...TOOLS[id].archive.skip],
        ignoredLinks: TOOLS[id].archive.ignoredLinks.map((link) => ({ ...link })),
        maxArchiveBytes: TOOLS[id].archive.maxArchiveBytes,
        maxBinaryBytes: TOOLS[id].archive.maxBinaryBytes,
        maxExtractedBytes: TOOLS[id].archive.maxExtractedBytes
      }
    })),
    states: Object.keys(TOOL_STATES),
    trustLevels: Object.entries(TRUST_LEVELS).map(([id, level]) => ({ id, label: level.label, executable: level.executable })),
    phases: [...OPERATION_PHASES],
    limits: { ...STORAGE_LIMITS },
    errors: Object.entries(ERRORS).map(([code, value]) => ({ code, status: value.status, state: value.state }))
  };
}
