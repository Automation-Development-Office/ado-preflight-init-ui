/**
 * The one ImageSetConfiguration builder (O2).
 *
 * Before O2 three places wrote this file: the installation bundle (`exactRelease` turned
 * 4.18 into 4.18.0 and added `metadata` and `storageConfig`), the Agent default hint in the
 * airgap handoff (same `.0` rule) and the AutoShift mapping (a release range). They disagreed
 * about the same form. Every consumer now calls this module:
 *
 *   - Install OpenShift preview (/api/openshift-agent/generate)
 *   - the installation bundle (/api/openshift-agent/export-bundle)
 *   - the airgap handoff (/api/airgap-architect/map), for Agent and AutoShift methods
 *
 * What it writes follows oc-mirror v2alpha1: apiVersion, kind, archiveSize and mirror
 * (platform, operators, additionalImages, helm). It never writes `metadata` or `storageConfig`
 * (not v2alpha1 fields) and never writes a TLS switch. oc-mirror takes the destination on its
 * command line.
 *
 * What a mirror plan may ask for (O2.1):
 *   X.Y.Z             exactly that release            minVersion = maxVersion = X.Y.Z
 *   X.Y.Z .. X.Y.W    a bounded range of one minor    minVersion = X.Y.Z, maxVersion = X.Y.W
 *   X.Y               a PLANNING value only. Preflight does not invent X.Y.0 to X.Y.999: that
 *                     asks oc-mirror for hundreds of releases, most of which do not exist, and
 *                     looks like a runnable file. A minor-only form gets no executable
 *                     imageset, a planning file that says so, and a message that names what is
 *                     missing and how to supply it (`executable: false`).
 *
 * Every document is checked against src/imagesetSchema.mjs before it is returned. This module
 * does not run oc-mirror and does not read a registry: "valid" means the structure matches
 * the schema, not that a release, catalog or package exists.
 *
 * Pure. No I/O.
 */

import { IMAGESET_SCHEMA_REVISION, validateImageSetConfiguration } from './imagesetSchema.mjs';
import { toYamlText } from './yamlEmit.mjs';
import { scrubMessages } from './secretGuard.mjs';
import { ARCHITECTURES, DEFAULT_ARCHITECTURE } from './openshiftReleaseMatrix.mjs';

export const IMAGESET_BUILDER_FORMAT = 1;

/** oc-mirror this builder writes for: the plugin v2 and the v2alpha1 file format. */
export const OC_MIRROR_SUPPORT = Object.freeze({
  command: 'oc mirror --v2',
  plugin: 'oc-mirror plugin v2',
  apiVersion: IMAGESET_SCHEMA_REVISION.apiVersion,
  kind: IMAGESET_SCHEMA_REVISION.kind,
  schemaCommit: IMAGESET_SCHEMA_REVISION.commit,
  documented: 'oc-mirror v2 documentation for OpenShift 4.18 to 5.0. OpenShift 5.0 deprecates mirror.platform.architectures in favour of mirror.platform.platforms and still accepts it. Use the latest oc-mirror v2 whatever release you mirror.'
});

export const AIRGAP_STATEMENT = 'Generated only. Nothing was mirrored and nothing was verified, so this is not Mirrored and not Ready.';

const text = (value) => String(value ?? '').trim();

/** Most patch releases a bounded range may name before the plan is called very large. */
export const LARGE_RANGE_PATCHES = 10;

/**
 * Read one release string.
 *   X.Y.Z  -> exact. X.Y -> minor (planning only: no bounds are made up). Anything else null.
 * `min` and `max` are empty for a minor.
 */
export function releaseRange(version) {
  const raw = text(version);
  const exact = raw.match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (exact) return { min: raw, max: raw, kind: 'exact' };
  const minor = raw.match(/^(\d+)\.(\d+)$/);
  if (minor) return { min: '', max: '', kind: 'minor' };
  return null;
}

/** What is missing from a minor-only selection, and how to supply it. */
export function minorOnlyGuidance(version) {
  const minor = text(version);
  return {
    missing: [`a full release (${minor}.Z)`],
    howToSupply: `Enter a full release such as ${minor}.5 in OpenShift version to mirror that release. To mirror several, also set Highest release to mirror (for example ${minor}.8) to bound the range. Preflight does not guess a range for you.`,
    message: `OpenShift ${minor} is a minor version. It is enough to plan with, but it names no release, so Preflight did not write an executable imageset: ${minor}.0 to ${minor}.999 would ask oc-mirror for hundreds of releases, most of which do not exist. Enter a full release such as ${minor}.5, or set Highest release to mirror to bound a range.`
  };
}

/**
 * The release block of an imageset for the form values.
 *
 * @returns {{
 *   version: string, versionMax: string, channel: string, minVersion: string, maxVersion: string,
 *   rangeKind: 'exact'|'bounded'|'minor'|'unknown', executable: boolean,
 *   architecture: string, architectures: string[]|null,
 *   notExecutable: { message: string, missing: string[], howToSupply: string }|null,
 *   warnings: string[], errors: string[]
 * }}
 * `executable` is true only for an exact release or a bounded range. A minor-only selection
 * (and a bad range) is not executable, and minVersion and maxVersion are empty so nothing
 * can render them. `architectures` is null for the oc-mirror default (amd64), so an amd64
 * imageset has the same shape it always had. Any other architecture is written out.
 */
export function resolveMirrorRelease({ version, versionMax, architecture } = {}) {
  const raw = text(version);
  const rawMax = text(versionMax);
  const arch = text(architecture) || DEFAULT_ARCHITECTURE;
  const warnings = [];
  const errors = [];
  // A prerelease suffix (4.19.0-rc.1) is an exact release oc-mirror v2 can name.
  const prerelease = /^\d+\.\d+\.\d+-[0-9A-Za-z.]+$/.test(raw);
  const range = prerelease ? { min: raw, max: raw, kind: 'exact' } : releaseRange(raw);
  const minorMatch = raw.match(/^(\d+)\.(\d+)/);
  const minor = minorMatch ? `${minorMatch[1]}.${minorMatch[2]}` : '';
  if (!range || !minor) {
    errors.push('OpenShift version is missing or not a release, so the release channel cannot be written.');
  }
  if (!ARCHITECTURES.includes(arch)) {
    errors.push(`CPU architecture "${arch}" is not one oc-mirror mirrors (${ARCHITECTURES.join(', ')}).`);
  }

  let kind = range ? range.kind : 'unknown';
  let minVersion = range ? range.min : '';
  let maxVersion = range ? range.max : '';
  let notExecutable = null;

  if (range && rawMax) {
    const low = raw.match(/^(\d+)\.(\d+)\.(\d+)$/);
    const high = rawMax.match(/^(\d+)\.(\d+)\.(\d+)$/);
    if (!low) {
      errors.push(`Highest release to mirror (${rawMax}) needs a full OpenShift version as the lowest release, for example ${minor || 'X.Y'}.5. "${raw}" is ${prerelease ? 'a prerelease' : 'a minor version'}.`);
    } else if (!high) {
      errors.push(`Highest release to mirror "${rawMax}" is not a full release such as ${minor}.8.`);
    } else if (`${low[1]}.${low[2]}` !== `${high[1]}.${high[2]}`) {
      errors.push(`Highest release to mirror (${rawMax}) is in a different minor version than the lowest (${raw}). A range stays inside one channel (stable-${minor}).`);
    } else if (Number(high[3]) < Number(low[3])) {
      errors.push(`Highest release to mirror (${rawMax}) is lower than the lowest (${raw}).`);
    } else if (rawMax !== raw) {
      kind = 'bounded';
      maxVersion = rawMax;
      const count = Number(high[3]) - Number(low[3]) + 1;
      if (count > LARGE_RANGE_PATCHES) {
        warnings.push(`The range ${raw} to ${rawMax} names ${count} releases. That is a large mirror. Narrow it if you do not need every patch release.`);
      }
    }
  }

  if (kind === 'minor') {
    const guidance = minorOnlyGuidance(raw);
    notExecutable = { message: guidance.message, missing: guidance.missing, howToSupply: guidance.howToSupply };
    minVersion = '';
    maxVersion = '';
    warnings.push(guidance.message);
  }
  const executable = !errors.length && (kind === 'exact' || kind === 'bounded');
  if (errors.length) {
    minVersion = kind === 'minor' ? '' : minVersion;
  }
  return {
    version: raw,
    versionMax: rawMax,
    channel: minor ? `stable-${minor}` : '',
    minVersion,
    maxVersion,
    rangeKind: kind,
    executable,
    architecture: arch,
    architectures: arch === DEFAULT_ARCHITECTURE ? null : [arch],
    notExecutable,
    warnings,
    errors
  };
}

/**
 * The ImageSetConfiguration as data.
 *
 * @param {object} spec
 * @param {object} spec.release         from resolveMirrorRelease (or the same fields)
 * @param {Array}  [spec.operators]     [{ catalog, packages: [{ name, channels: [name] }] }]
 * @param {Array}  [spec.additionalImages] [{ name }]
 * @param {boolean} [spec.graph]        add the OpenShift update graph image (default true)
 * @param {number} [spec.archiveSize]   GiB per archive file (default 4)
 */
export function buildImageSetDocument({ release, operators = [], additionalImages = [], graph = true, archiveSize = 4 }) {
  const catalogs = (operators || []).map((entry) => ({
    catalog: entry.catalog,
    packages: (entry.packages || []).map((pkg) => {
      const item = { name: pkg.name };
      if (pkg.channels && pkg.channels.length) {
        item.defaultChannel = pkg.channels[0];
        item.channels = pkg.channels.map((channel) => ({ name: channel }));
      }
      return item;
    })
  }));
  const platform = {};
  if (release.architectures && release.architectures.length) platform.architectures = [...release.architectures];
  // A channel with no release range is the planning draft. It is never written for oc-mirror.
  const channel = { name: release.channel, type: 'ocp' };
  if (release.minVersion) channel.minVersion = release.minVersion;
  if (release.maxVersion) channel.maxVersion = release.maxVersion;
  platform.channels = [channel];
  platform.graph = graph === true;
  const mirror = { platform };
  if (catalogs.length) mirror.operators = catalogs;
  mirror.additionalImages = (additionalImages || []).map((image) => ({ name: image.name }));
  mirror.helm = {};
  return {
    apiVersion: IMAGESET_SCHEMA_REVISION.apiVersion,
    kind: IMAGESET_SCHEMA_REVISION.kind,
    archiveSize,
    mirror
  };
}

/** Comment lines at the top of the file. `variant` is 'agent' or 'autoshift'. */
export function imageSetHeader({ clusterName = 'cluster', label = '', variant = 'agent', autoshiftCommit = '' } = {}) {
  const name = scrubMessages([text(label) || `ado-preflight-${text(clusterName) || 'cluster'}`])[0];
  const structure = variant === 'autoshift'
    ? `Structure follows oc-mirror v2alpha1 and the AutoShift ${text(autoshiftCommit).slice(0, 8)} generator. Items marked inferred or incomplete in the Preflight mapping are not verified.`
    : 'Structure follows oc-mirror v2alpha1. Run it with oc mirror --v2. Preflight did not run it and did not read any registry.';
  return [
    `Generated by ADO Preflight Init from the Install OpenShift form (${name}).`,
    structure,
    AIRGAP_STATEMENT
  ];
}

/**
 * The planning file for a minor-only selection. It carries everything the form chose except a
 * release, and says in its header that it cannot be run. oc-mirror requires minVersion and
 * maxVersion, and they are left out on purpose.
 */
function buildPlanningYaml({ release, operators, additionalImages, graph, archiveSize, clusterName }) {
  const document = buildImageSetDocument({ release, operators, additionalImages, graph, archiveSize });
  const name = scrubMessages([`ado-preflight-${text(clusterName) || 'cluster'}`])[0];
  return toYamlText(document, [
    `PLANNING ONLY, NOT EXECUTABLE. Generated by ADO Preflight Init (${name}).`,
    'The release range is missing on purpose: the form names only a minor version.',
    release.notExecutable?.howToSupply || '',
    'Do not run this file with oc-mirror. Preflight did not run it and did not read any registry.'
  ].filter(Boolean));
}

/**
 * Build, check and render. Never throws for a bad form: the problem is in `errors`.
 *
 * @returns {{
 *   ok: boolean, executable: boolean, yaml: string, planningYaml: string, document: object|null,
 *   validation: object|null, errors: string[], warnings: string[], release: object,
 *   notExecutable: object|null
 * }}
 * `ok` is true only when the release is executable (exact or bounded) and the document passed
 * the schema check. `yaml` is empty otherwise, so a broken or planning-only file is never
 * offered as the imageset. A minor-only form is not an error: `ok` is false, `errors` is
 * empty, `notExecutable` says what is missing, and `planningYaml` holds a labelled draft.
 */
export function buildImageSet({
  version, versionMax, architecture, operators = [], additionalImages = [], graph = true, archiveSize = 4,
  clusterName = 'cluster', variant = 'agent', autoshiftCommit = ''
} = {}) {
  const release = resolveMirrorRelease({ version, versionMax, architecture });
  const warnings = [...release.warnings];
  const errors = [...release.errors];
  const base = { executable: false, planningYaml: '', notExecutable: release.notExecutable };
  if (errors.length) {
    return { ok: false, ...base, yaml: '', document: null, validation: null, errors, warnings, release };
  }
  if (!release.executable) {
    const planningYaml = buildPlanningYaml({ release, operators, additionalImages, graph, archiveSize, clusterName });
    return { ok: false, ...base, planningYaml, yaml: '', document: null, validation: null, errors, warnings, release };
  }
  const document = buildImageSetDocument({ release, operators, additionalImages, graph, archiveSize });
  const validation = validateImageSetConfiguration(document);
  if (!validation.ok) {
    validation.issues.forEach((issue) => errors.push(`imageset: ${issue.message}`));
    return { ok: false, ...base, yaml: '', document, validation, errors, warnings, release };
  }
  const yaml = toYamlText(document, imageSetHeader({ clusterName, variant, autoshiftCommit }));
  return { ok: true, ...base, executable: true, yaml, document, validation, errors, warnings, release };
}
