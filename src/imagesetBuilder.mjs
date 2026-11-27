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
 * Release ranges are kept, never collapsed:
 *   X.Y.Z   exactly that release           minVersion = maxVersion = X.Y.Z
 *   X.Y     every patch of that minor      X.Y.0 to X.Y.999 (the upstream AutoShift rule)
 * A minor is a large mirror, so the caller is told (`rangeKind: 'minor'`).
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
  documented: 'OpenShift 4.18 (oc-mirror plugin v2 documentation). Use the latest oc-mirror v2 whatever release you mirror.'
});

export const AIRGAP_STATEMENT = 'Generated only. Nothing was mirrored and nothing was verified, so this is not Mirrored and not Ready.';

const text = (value) => String(value ?? '').trim();

/**
 * OpenShift release range, the rule in the upstream `parse_openshift_version`:
 *   X.Y    -> every patch of that minor: X.Y.0 to X.Y.999
 *   X.Y.Z  -> exactly that release
 * Returns null for anything else.
 */
export function releaseRange(version) {
  const raw = text(version);
  const exact = raw.match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (exact) return { min: raw, max: raw, kind: 'exact' };
  const minor = raw.match(/^(\d+)\.(\d+)$/);
  if (minor) return { min: `${raw}.0`, max: `${raw}.999`, kind: 'minor' };
  return null;
}

/**
 * The release block of an imageset for a form value.
 *
 * @returns {{
 *   version: string, channel: string, minVersion: string, maxVersion: string,
 *   rangeKind: 'exact'|'minor'|'unknown', architecture: string, architectures: string[]|null,
 *   warnings: string[], errors: string[]
 * }}
 * `architectures` is null for the oc-mirror default (amd64), so an amd64 imageset has the same
 * shape it always had. Any other architecture is written out.
 */
export function resolveMirrorRelease({ version, architecture } = {}) {
  const raw = text(version);
  const arch = text(architecture) || DEFAULT_ARCHITECTURE;
  const warnings = [];
  const errors = [];
  // A prerelease suffix (4.19.0-rc.1) is an exact release oc-mirror v2 can name.
  const range = /^\d+\.\d+\.\d+-[0-9A-Za-z.]+$/.test(raw)
    ? { min: raw, max: raw, kind: 'exact' }
    : releaseRange(raw);
  const minorMatch = raw.match(/^(\d+)\.(\d+)/);
  const minor = minorMatch ? `${minorMatch[1]}.${minorMatch[2]}` : '';
  if (!range || !minor) {
    errors.push('OpenShift version is missing or not a release, so the release channel cannot be written.');
  }
  if (!ARCHITECTURES.includes(arch)) {
    errors.push(`CPU architecture "${arch}" is not one oc-mirror mirrors (${ARCHITECTURES.join(', ')}).`);
  }
  if (range?.kind === 'minor') {
    warnings.push(`OpenShift ${raw} is a minor version, so the imageset mirrors every patch release (${range.min} to ${range.max}). That is a very large mirror. Enter a full release such as ${raw}.5 to mirror one.`);
  }
  return {
    version: raw,
    channel: minor ? `stable-${minor}` : '',
    minVersion: range ? range.min : raw,
    maxVersion: range ? range.max : raw,
    rangeKind: range ? range.kind : 'unknown',
    architecture: arch,
    architectures: arch === DEFAULT_ARCHITECTURE ? null : [arch],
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
  platform.channels = [{
    name: release.channel,
    type: 'ocp',
    minVersion: release.minVersion,
    maxVersion: release.maxVersion
  }];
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
 * Build, check and render. Never throws for a bad form: the problem is in `errors`.
 *
 * @returns {{
 *   ok: boolean, yaml: string, document: object|null, validation: object|null,
 *   errors: string[], warnings: string[], release: object
 * }}
 * `ok` is true only when the release resolved and the document passed the schema check.
 * `yaml` is empty when `ok` is false, so a broken file is never offered for download.
 */
export function buildImageSet({
  version, architecture, operators = [], additionalImages = [], graph = true, archiveSize = 4,
  clusterName = 'cluster', variant = 'agent', autoshiftCommit = ''
} = {}) {
  const release = resolveMirrorRelease({ version, architecture });
  const warnings = [...release.warnings];
  const errors = [...release.errors];
  if (errors.length) {
    return { ok: false, yaml: '', document: null, validation: null, errors, warnings, release };
  }
  const document = buildImageSetDocument({ release, operators, additionalImages, graph, archiveSize });
  const validation = validateImageSetConfiguration(document);
  if (!validation.ok) {
    validation.issues.forEach((issue) => errors.push(`imageset: ${issue.message}`));
    return { ok: false, yaml: '', document, validation, errors, warnings, release };
  }
  const yaml = toYamlText(document, imageSetHeader({ clusterName, variant, autoshiftCommit }));
  return { ok: true, yaml, document, validation, errors, warnings, release };
}
