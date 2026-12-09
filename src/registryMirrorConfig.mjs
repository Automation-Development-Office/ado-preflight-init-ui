/**
 * Mirror registry configuration for a disconnected install (O2).
 *
 * One reader for the "Disconnected registry image content sources" lines, one place that
 * decides what each line is for. The lines themselves are parsed by
 * src/imageContentSources.mjs, the single parser every consumer uses.
 *
 * Two different things carry mirror rules. They are kept apart here and in the manifest:
 *
 *   Installation time   the install-config mirror section (imageContentSources by default,
 *                       imageDigestSources when asked). The installer reads it to pull the
 *                       release, and writes the cluster's mirror rules from it.
 *   After installation  ImageDigestMirrorSet and ImageTagMirrorSet. oc-mirror v2 writes the
 *                       real ones into working-dir/cluster-resources once it has mirrored,
 *                       and Red Hat says their spec fields must not be edited. What this
 *                       module writes before mirroring is a PREVIEW of what those files
 *                       should cover. It is not a replacement and is never applied.
 *
 * A release repository mapping is installation time only: the installer owns it. Operator
 * catalog index repositories are pulled by tag, so they go in the tag set. Everything else is
 * pulled by digest, so it goes in the digest set. imageContentSources is not replaced by an
 * ImageDigestMirrorSet: they are different objects with different jobs.
 *
 * Pure. No I/O. No network. It does not contact any registry.
 */

import {
  hostnameOf,
  parseImageContentSources,
  usableImageContentSources,
  splitRegistryReference
} from './imageContentSources.mjs';
import { toYamlText } from './yamlEmit.mjs';

/**
 * The two Red Hat release repositories an install-config mirror must cover so the installer
 * can pull the release image and its component images from the mirror.
 */
export const RELEASE_SOURCES = Object.freeze([
  'quay.io/openshift-release-dev/ocp-release',
  'quay.io/openshift-release-dev/ocp-v4.0-art-dev'
]);

/** Operator catalog index repositories. A catalog is referenced by tag (for example :v4.18). */
export const CATALOG_INDEX_REPOS = Object.freeze([
  'registry.redhat.io/redhat/redhat-operator-index',
  'registry.redhat.io/redhat/certified-operator-index',
  'registry.redhat.io/redhat/community-operator-index',
  'registry.redhat.io/redhat/redhat-marketplace-index'
]);

/** Registries a disconnected mirror must not be. A mirror here is not a mirror. */
const PUBLIC_REGISTRIES = Object.freeze([
  'quay.io', 'registry.redhat.io', 'registry.access.redhat.com', 'docker.io', 'registry-1.docker.io', 'ghcr.io', 'gcr.io'
]);

export const MIRROR_KEYS = Object.freeze(['imageContentSources', 'imageDigestSources']);
export const DEFAULT_MIRROR_KEY = 'imageContentSources';

export const IDMS_NAME = 'ado-preflight-digest-mirrors';
export const ITMS_NAME = 'ado-preflight-tag-mirrors';

export const POST_INSTALL_STATEMENT = 'PREVIEW, NOT VALIDATED. oc-mirror v2 writes the ImageDigestMirrorSet and ImageTagMirrorSet for your mirrored content into working-dir/cluster-resources, and those files are the ones to apply. Do not edit their spec fields. Preflight does not apply this file, did not check its apiVersion against a cluster, and did not read your registry, so locally valid YAML here does not show that a registry path or release payload is usable.';

/**
 * What a mirror configuration assumes and Preflight has not verified. Named in the manifest and
 * in the readiness rows so a generated file is never read as proof.
 */
export const MIRROR_UNVERIFIED = Object.freeze([
  {
    id: 'mirror-layout',
    detail: 'The repository paths under your registry (where oc-mirror places ocp-release and ocp-v4.0-art-dev) are the ones you typed. Preflight does not enforce or check a layout. Compare your lines with the idms-oc-mirror.yaml that oc-mirror writes after mirroring.'
  },
  {
    id: 'idms-itms-apiversion',
    detail: 'The post-install ImageDigestMirrorSet and ImageTagMirrorSet files are previews. Their apiVersion (config.openshift.io/v1) was not read from a page fetched for this phase and was not checked against a cluster.'
  }
]);

const text = (value) => String(value ?? '').trim();

/** What a mapping line is for: 'release' (installer owns it), 'catalog' (by tag), 'content' (by digest). */
export function classifySource(source) {
  const value = text(source);
  if (RELEASE_SOURCES.includes(value)) return 'release';
  if (CATALOG_INDEX_REPOS.includes(value)) return 'catalog';
  return 'content';
}

function registryRow(hostWithPort) {
  const host = text(hostWithPort);
  const port = host.match(/:(\d{1,5})$/);
  return { host, hostname: hostnameOf(host), port: port ? Number(port[1]) : null };
}

function postInstallDocument(kind, name, field, entries, extra) {
  return {
    apiVersion: 'config.openshift.io/v1',
    kind,
    metadata: { name },
    spec: { [field]: entries.map((entry) => ({ source: entry.source, mirrors: entry.mirrors })) },
    ...extra
  };
}

/**
 * @param {object} args
 * @param {string|Array} args.disconnectedRegistry  the form text (or parsed list)
 * @param {string} [args.mirrorKey]  imageContentSources (default) or imageDigestSources
 * @returns {{
 *   key: string,
 *   entries: Array<{ source: string, mirrors: string[], kind: string }>,
 *   installConfigEntries: Array<{ source: string, mirrors: string[] }>,
 *   registries: Array<{ host: string, hostname: string, port: number|null }>,
 *   references: string[],
 *   release: { mapped: string[], missing: string[] },
 *   unverified: Array<{ id: string, detail: string }>,
 *   postInstall: { idms: object|null, itms: object|null, idmsYaml: string, itmsYaml: string },
 *   errors: string[], warnings: string[], format: string
 * }}
 */
export function buildMirrorConfig({ disconnectedRegistry, mirrorKey = '' } = {}) {
  const errors = [];
  const warnings = [];
  const asked = text(mirrorKey);
  let key = DEFAULT_MIRROR_KEY;
  if (asked) {
    if (MIRROR_KEYS.includes(asked)) key = asked;
    else errors.push(`Mirror configuration key "${asked}" is not one the installer reads. Use ${MIRROR_KEYS.join(' or ')}, or leave it automatic.`);
  }
  if (key === 'imageDigestSources') {
    warnings.push('imageDigestSources is accepted by the installer (and replaces imageContentSources) but the Red Hat Agent-based Installer pages for the releases Preflight has validated still show imageContentSources. Preflight has not verified it for the Agent-based Installer. Use the default unless you need it.');
  }

  const parsed = parseImageContentSources(disconnectedRegistry);
  const usable = usableImageContentSources(parsed);
  const entries = usable.map((entry) => ({ source: entry.source, mirrors: entry.mirrors, kind: classifySource(entry.source) }));

  const rows = new Map();
  const references = [];
  entries.forEach((entry) => {
    entry.mirrors.forEach((mirror) => {
      if (mirror === entry.source) {
        errors.push(`The mirror for "${entry.source}" is the source itself. A mirror must be a different repository, in your registry.`);
      }
      const { host } = splitRegistryReference(mirror);
      if (!rows.has(host)) rows.set(host, registryRow(host));
      if (!references.includes(mirror)) references.push(mirror);
      if (PUBLIC_REGISTRIES.includes(hostnameOf(host))) {
        warnings.push(`The mirror "${mirror}" is on a public registry (${hostnameOf(host)}). A disconnected mirror is a registry inside your network.`);
      }
    });
  });

  const mapped = RELEASE_SOURCES.filter((source) => entries.some((entry) => entry.source === source));
  const missing = RELEASE_SOURCES.filter((source) => !mapped.includes(source));

  const releaseHosts = new Set();
  entries.filter((entry) => entry.kind === 'release').forEach((entry) => {
    entry.mirrors.forEach((mirror) => releaseHosts.add(splitRegistryReference(mirror).host));
  });
  if (releaseHosts.size > 1) {
    warnings.push(`The release repositories are mirrored to more than one registry (${[...releaseHosts].join(', ')}). That is unusual: oc-mirror writes a release to one registry.`);
  }

  const digestEntries = entries.filter((entry) => entry.kind === 'content');
  const tagEntries = entries.filter((entry) => entry.kind === 'catalog');
  const idms = digestEntries.length
    ? postInstallDocument('ImageDigestMirrorSet', IDMS_NAME, 'imageDigestMirrors', digestEntries)
    : null;
  const itms = tagEntries.length
    ? postInstallDocument('ImageTagMirrorSet', ITMS_NAME, 'imageTagMirrors', tagEntries)
    : null;
  const header = [POST_INSTALL_STATEMENT];

  return {
    key,
    entries,
    installConfigEntries: entries.map((entry) => ({ source: entry.source, mirrors: entry.mirrors })),
    registries: [...rows.values()],
    references,
    release: { mapped, missing },
    unverified: [
      ...(entries.length ? [MIRROR_UNVERIFIED[0]] : []),
      ...(idms || itms ? [MIRROR_UNVERIFIED[1]] : []),
      ...(key === 'imageDigestSources'
        ? [{ id: 'mirror-key-imagedigestsources', detail: 'imageDigestSources was chosen explicitly. The installer accepts it, but the Red Hat Agent-based Installer pages for the releases Preflight has validated still show imageContentSources, so it is not verified for the Agent-based Installer.' }]
        : [])
    ],
    postInstall: {
      idms,
      itms,
      idmsYaml: idms ? toYamlText(idms, header) : '',
      itmsYaml: itms ? toYamlText(itms, header) : ''
    },
    errors,
    warnings: [...warnings, ...parsed.warnings],
    format: parsed.format
  };
}
