/**
 * Airgap mapping for the AutoShift installation methods.
 *
 * AutoShift ships its own generator, `scripts/generate-imageset-config.sh`, which reads
 * AutoShift values files and asks live operator catalogs for channels and dependencies.
 * Preflight cannot run it: it needs `oc`, `jq`, `yq` and registry access. So this module
 * reproduces only what can be decided from the form and from conventions that script
 * documents, and says plainly what it cannot decide.
 *
 * It does not introduce a second mirroring engine. The ImageSetConfiguration is always
 * written by Preflight's builder (src/imagesetBuilder.mjs). The Airgap Architect companion
 * can only propose additions (src/companionImageset.mjs); it never writes the file.
 * This module never runs oc-mirror.
 *
 * Three states are kept apart on purpose:
 *   Generated  the configuration and instructions exist as text   (this module)
 *   Mirrored   the content was actually copied into a registry     (never claimed here)
 *   Ready      registry, artifacts, credentials verified          (never claimed here)
 *
 * Pure. No I/O.
 */

import {
  INSTALL_METHOD_AGENT,
  disconnectedState,
  installMethodOf,
  normalizeAutoshift,
  resolveChartSource,
  urlHasCredentials
} from './openshiftInstallMethods.mjs';
import { parseLabelLines } from './autoshiftValues.mjs';
import { resolveTargetRelease } from './targetRelease.mjs';
import {
  parseImageContentSources,
  splitRegistryReference,
  usableImageContentSources
} from './imageContentSources.mjs';
import { AUTOSHIFT_SCHEMA_REVISION } from './autoshiftSchema.mjs';
import { validateImageSetConfiguration } from './imagesetSchema.mjs';
import { scanForSecrets, scrubItems, scrubMessages } from './secretGuard.mjs';
import { toYamlText } from './yamlEmit.mjs';
import {
  AIRGAP_STATEMENT,
  buildImageSetDocument as buildImageSetDocumentFromRelease,
  imageSetHeader,
  releaseRange,
  resolveMirrorRelease
} from './imagesetBuilder.mjs';
import { ARCHITECTURES, DEFAULT_ARCHITECTURE, parseRelease } from './openshiftReleaseMatrix.mjs';

// One builder writes every ImageSetConfiguration (src/imagesetBuilder.mjs). These two names
// stay exported from here because callers and tests import them from this module.
export { AIRGAP_STATEMENT, releaseRange };

const text = (value) => String(value ?? '').trim();

// Names that end up in the imageset. A name has a fixed shape, so anything else is refused.
const PACKAGE_NAME = /^[a-z0-9][a-z0-9._-]*$/;
const CHANNEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const CATALOG_SOURCE = /^[a-z0-9][a-z0-9-]*$/;

/**
 * How much to trust each piece of the mapping. Shown beside every item.
 *   confirmed   typed by the person, or listed verbatim in a pinned upstream data file
 *   inferred    computed by Preflight with a rule the upstream script uses, and not checked
 *               against a live catalog, a registry or the hub
 *   incomplete  needed, and Preflight cannot determine it. Nothing is invented to fill it.
 */
export const CONTENT_STATUSES = [
  { id: 'confirmed', label: 'Confirmed', meaning: 'Typed by you, or listed verbatim in a pinned upstream data file.' },
  { id: 'inferred', label: 'Inferred', meaning: 'Computed with a rule the upstream generator uses. Not checked against a catalog, a registry or the hub.' },
  { id: 'incomplete', label: 'Incomplete', meaning: 'Needed, but Preflight cannot determine it. Run the upstream generator or add it by hand.' }
];

/**
 * The ACM release recorded in the pinned AutoShift revision (`versions.yaml`, `acm: '2.17'`,
 * and `acm-channel: release-2.17` in its hub clusterset files). Used ONLY to warn when the
 * ACM channel you entered differs. It is never written into the imageset: the hub's own ACM
 * version decides which channel to mirror, and Preflight has not read the hub.
 */
export const AUTOSHIFT_PINNED_ACM = '2.17';

/**
 * multicluster-engine channel for an ACM channel, the rule in the upstream
 * `get_acm_mce_channels` (scripts/generate-imageset-config.sh):
 *   release-2.M -> stable-2.(M-5) when M < 17, else stable-2.M
 * Returns '' when the channel does not look like release-<major>.<minor>.
 */
export function deriveMceChannel(acmChannel) {
  const match = text(acmChannel).match(/^release-(\d+)\.(\d+)$/);
  if (!match) return '';
  const major = Number(match[1]);
  let minor = Number(match[2]);
  if (major === 2 && minor < 17) minor -= 5;
  if (minor < 0) return '';
  return `stable-${major}.${minor}`;
}

/** Catalog source name -> index image, as generate-imageset-config.sh writes them. */
export const CATALOG_INDEX_IMAGES = {
  'redhat-operators': 'registry.redhat.io/redhat/redhat-operator-index',
  'community-operators': 'registry.redhat.io/redhat/community-operator-index',
  'certified-operators': 'registry.redhat.io/redhat/certified-operator-index'
};

/** scripts/known-dependencies.json at the pinned revision. */
export const KNOWN_DEPENDENCIES = {
  'odf-operator': ['odf-dependencies'],
  'advanced-cluster-management': ['multicluster-engine']
};

/** scripts/known-additional-images.json at the pinned revision. */
export const KNOWN_ADDITIONAL_IMAGES = {
  'cloudnative-pg': [
    'ghcr.io/cloudnative-pg/postgresql:14-system-trixie',
    'ghcr.io/cloudnative-pg/postgresql:15-system-trixie',
    'ghcr.io/cloudnative-pg/postgresql:16-system-trixie',
    'ghcr.io/cloudnative-pg/postgresql:17-system-trixie',
    'ghcr.io/cloudnative-pg/postgresql:18-system-trixie'
  ],
  'openshiftartifactoryha-operator': [
    'registry.connect.redhat.com/jfrog/init:7.104.10',
    'releases-docker.jfrog.io/jfrog/router:7.149.1'
  ],
  vault: [
    'docker.io/hashicorp/vault:1.17.2',
    'docker.io/hashicorp/vault-k8s:1.4.2'
  ]
};

/**
 * What the existing Airgap Architect companion (ado-airgap-architect, lib/generate.js)
 * cannot represent today. Reported with every mapping so nothing is dropped silently.
 */
export const COMPANION_GAPS = [
  {
    id: 'additional-images',
    label: 'additionalImages',
    detail: 'The companion always writes additionalImages: []. AutoShift OCI charts, the console plugin and operator extra images are written by Preflight; the companion imageset is never used as the file.'
  },
  {
    id: 'operator-channels',
    label: 'Operator channels',
    detail: 'A bare operator name becomes a package with no channel. Preflight sends full catalog objects so channels are kept.'
  },
  {
    id: 'operator-dependencies',
    label: 'Operator dependencies',
    detail: 'The companion does not add dependencies such as multicluster-engine. Preflight adds the two AutoShift lists manually (known-dependencies.json).'
  },
  {
    id: 'tag-mirrors',
    label: 'Tag-based mirrors (ITMS)',
    detail: 'The companion writes imageDigestSources only. AutoShift also uses tagMirrors for certified and community content. Not representable.'
  },
  {
    id: 'sources-without-mirror',
    label: 'Sources with no mirror',
    detail: 'The companion drops a source that has no mirror. AutoShift treats that as "same path on the mirror host".'
  }
];

const upstreamGeneratorCommand = (profile, version) => (
  `./scripts/generate-imageset-config.sh autoshift/values/clustersets/${profile}.yaml --openshift-version ${version}`
);

function majorMinor(version) {
  const match = text(version).match(/^(\d+)\.(\d+)/);
  return match ? `${match[1]}.${match[2]}` : '';
}

/**
 * Operators the person enabled through labels, using AutoShift's own convention:
 * `<name>: 'true'` plus `<name>-subscription-name`, `-channel`, `-source`.
 */
export function autoshiftOperatorsFromLabels(labelText) {
  const { labels } = parseLabelLines(labelText);
  const operators = [];
  for (const [key, value] of Object.entries(labels)) {
    const match = key.match(/^(.+)-subscription-name$/);
    if (!match) continue;
    const name = match[1];
    if (text(labels[name]).toLowerCase() === 'false') continue;
    operators.push({
      label: name,
      package: text(value),
      channel: text(labels[`${name}-channel`]),
      source: text(labels[`${name}-source`]) || 'redhat-operators'
    });
  }
  return operators;
}

function ociRegistry(url) {
  const bare = text(url).replace(/^oci:\/\//, '').replace(/\/+$/, '');
  return bare.endsWith('/policies') ? bare.slice(0, -'/policies'.length) : bare;
}

/**
 * @returns the airgap mapping for the current form. Never touches a registry.
 *
 * Every artifact, operator package and additional image carries a `status`
 * (confirmed | inferred | incomplete, see CONTENT_STATUSES) and a `statusReason`, so the
 * output never reads as more complete than it is.
 */
export function buildAutoshiftAirgapMap(source) {
  const agent = source?.openshift?.agent_installer || {};
  const method = installMethodOf(agent);
  const state = disconnectedState(source);
  const cfg = normalizeAutoshift(agent.autoshift);
  const autoshift = method === 'agent_autoshift' || method === 'autoshift';

  // The one release selector, with an earlier Option C patch honoured (src/targetRelease.mjs).
  // A conflict or a minor-only selection gives no exact release, and the selector value is used.
  const patch = resolveTargetRelease(agent).exact;
  // Only a release is carried into the plan. Anything else typed into the field, a secret pasted
  // by mistake for one, is left out and the plan says no release is selected.
  const formVersion = parseRelease(agent.openshift_version) ? text(agent.openshift_version) : '';
  // AutoShift-managed provisioning pins a patch release. Otherwise X.Y.Z is exact and X.Y is a range.
  const requested = method === 'autoshift' && patch ? patch : formVersion;
  // The same resolver the Install OpenShift preview uses. A minor is NOT a range: it has no
  // executable mirror plan until a release (or a bounded range) is supplied (O2.1).
  const resolved = resolveMirrorRelease({
    version: requested,
    versionMax: method === 'autoshift' && patch ? '' : agent.openshift_version_max,
    architecture: text(agent.architecture)
  });
  const version = requested;
  const minor = majorMinor(version);

  const result = {
    applicable: autoshift || state.value,
    method,
    disconnected: state.value,
    autoshift,
    statuses: {
      generated: true,
      mirrored: false,
      ready: false,
      statement: AIRGAP_STATEMENT
    },
    upstream: {
      repository: AUTOSHIFT_SCHEMA_REVISION.repository,
      commit: AUTOSHIFT_SCHEMA_REVISION.commit,
      generator: 'scripts/generate-imageset-config.sh'
    },
    openshift: {
      version,
      channel: minor ? `stable-${minor}` : '',
      minVersion: resolved.minVersion,
      maxVersion: resolved.maxVersion,
      rangeKind: resolved.rangeKind,
      executable: resolved.executable,
      notExecutable: resolved.notExecutable,
      architecture: ARCHITECTURES.includes(text(agent.architecture)) ? text(agent.architecture) : DEFAULT_ARCHITECTURE
    },
    operators: [],
    additionalImages: [],
    artifacts: [],
    registry: { host: '', mappings: [], problems: [], warnings: [] },
    unsupported: [],
    warnings: [],
    companionGaps: COMPANION_GAPS,
    notes: [],
    errors: []
  };
  const incomplete = (item) => result.unsupported.push({ ...item, status: 'incomplete' });

  // Registry mappings, through the one shared parser.
  const parsed = parseImageContentSources(agent.disconnected_registry);
  result.registry.problems = parsed.errors;
  result.registry.warnings = parsed.warnings;
  const usable = usableImageContentSources(parsed);
  result.registry.mappings = usable.map((entry) => ({ source: entry.source, mirrors: entry.mirrors }));
  if (usable.length) result.registry.host = splitRegistryReference(usable[0].mirrors[0]).host;
  if (state.value && !usable.length) {
    result.errors.push('Disconnected is on but no usable mirror registry mappings were found, so the mapping would omit the registry.');
  }
  parsed.errors.forEach((message) => result.errors.push(message));

  resolved.errors.forEach((message) => result.errors.push(message));
  if (!minor) {
    if (!resolved.errors.length) result.errors.push('OpenShift version is missing, so the release channel cannot be mapped.');
  } else if (resolved.executable) {
    const exact = result.openshift.rangeKind === 'exact';
    result.artifacts.push({
      kind: 'platform',
      name: exact
        ? `OpenShift ${version} (${result.openshift.channel})`
        : `OpenShift ${result.openshift.minVersion} to ${result.openshift.maxVersion} (${result.openshift.channel})`,
      origin: 'form',
      representedBy: 'preflight',
      status: 'confirmed',
      statusReason: exact
        ? 'The release you entered, mirrored exactly.'
        : 'The bounded range you entered, mirrored as written.'
    });
    resolved.warnings.forEach((message) => result.warnings.push(message));
  } else if (resolved.notExecutable) {
    result.artifacts.push({
      kind: 'platform',
      name: `OpenShift ${minor} (${result.openshift.channel})`,
      origin: 'form',
      representedBy: 'none',
      status: 'incomplete',
      statusReason: resolved.notExecutable.message
    });
    result.warnings.push(resolved.notExecutable.message);
    if (state.value) result.errors.push(resolved.notExecutable.message);
  }

  if (!autoshift) {
    if (state.value) {
      result.notes.push('Agent-Based Installer, Disconnected. No AutoShift content is added.');
    }
    return finishMap(result);
  }

  // Operators the person enabled by label.
  const grouped = new Map();
  const addOperator = (catalog, name, channels, origin, extra = {}) => {
    if (!grouped.has(catalog)) grouped.set(catalog, new Map());
    const packages = grouped.get(catalog);
    const entry = packages.get(name) || { name, channels: [], origin, ...extra };
    channels.filter(Boolean).forEach((channel) => {
      if (!entry.channels.includes(channel)) entry.channels.push(channel);
    });
    packages.set(name, entry);
  };
  const catalogImage = (sourceName) => {
    const image = CATALOG_INDEX_IMAGES[sourceName];
    return image && minor ? `${image}:v${minor}` : '';
  };

  const fromLabels = autoshiftOperatorsFromLabels(cfg.labels);
  const labelMap = parseLabelLines(cfg.labels).labels;
  let badOperatorNames = 0;
  for (const operator of fromLabels) {
    if (!operator.package) continue;
    if (!PACKAGE_NAME.test(operator.package)
      || (operator.channel && !CHANNEL_NAME.test(operator.channel))
      || !CATALOG_SOURCE.test(operator.source)) {
      badOperatorNames += 1;
      continue;
    }
    const catalog = catalogImage(operator.source);
    if (!catalog) {
      incomplete({
        id: `catalog-${operator.source}`,
        label: `Catalog source ${operator.source}`,
        detail: `${operator.package} comes from ${operator.source}. The upstream generator writes no index image for that source, so it is not mapped.`
      });
      continue;
    }
    addOperator(catalog, operator.package, [operator.channel], 'labels');
    (KNOWN_DEPENDENCIES[operator.package] || []).forEach((dependency) => {
      const derived = operator.package === 'advanced-cluster-management' && dependency === 'multicluster-engine'
        ? deriveMceChannel(operator.channel)
        : '';
      addOperator(catalog, dependency, derived ? [derived] : [], 'dependency', {
        derivedFrom: operator.package,
        channelDerived: Boolean(derived)
      });
    });
    (KNOWN_ADDITIONAL_IMAGES[operator.package] || []).forEach((image) => {
      result.additionalImages.push({
        name: image,
        origin: `operator ${operator.package}`,
        status: 'confirmed',
        statusReason: `Listed in scripts/known-additional-images.json at ${AUTOSHIFT_SCHEMA_REVISION.commit.slice(0, 8)}.`
      });
    });
    if (operator.package === 'cloudnative-pg') {
      incomplete({
        id: 'cnpg-default-images',
        label: 'CloudNativePG default images',
        detail: 'The upstream generator also reads the operator\'s default PostgreSQL and PgBouncer images from the live catalog and from GitHub. Preflight cannot, so only the five PostgreSQL images in known-additional-images.json are listed. Run the upstream generator on the same revision and merge its additionalImages.'
      });
    }
    if (operator.package === 'advanced-cluster-management') {
      const channel = text(operator.channel);
      if (!channel) {
        incomplete({
          id: 'acm-channel',
          label: 'ACM channel',
          detail: 'No acm-channel label is set, so no ACM channel is written and the multicluster-engine channel cannot be derived. Set acm-channel to the release your hub runs (release-2.M).'
        });
      } else {
        result.warnings.push(`ACM channel ${channel} must match the ACM version running on your hub. Preflight has not read the hub, so this was not checked.`);
        if (channel !== `release-${AUTOSHIFT_PINNED_ACM}`) {
          result.warnings.push(`The pinned AutoShift revision (${AUTOSHIFT_SCHEMA_REVISION.commit.slice(0, 8)}) records ACM ${AUTOSHIFT_PINNED_ACM} in versions.yaml. ${channel} is different. Confirm that revision supports the ACM version your hub runs, or pin another revision.`);
        }
        if (!deriveMceChannel(channel)) {
          result.warnings.push(`ACM channel ${channel} is not release-<major>.<minor>, so the multicluster-engine channel could not be derived.`);
        }
      }
    }
  }

  // Non-operator chart components. The upstream generator mirrors their images when the
  // component is enabled with `<name>: 'true'` in a values file.
  if (badOperatorNames) {
    result.errors.push(`${badOperatorNames} operator${badOperatorNames === 1 ? '' : 's'} enabled in Labels ${badOperatorNames === 1 ? 'has' : 'have'} a package, channel or catalog source name with characters those names cannot have. The value is not shown.`);
  }
  const vaultEnabled = text(labelMap.vault).toLowerCase() === 'true';
  if (vaultEnabled) {
    (KNOWN_ADDITIONAL_IMAGES.vault || []).forEach((image) => {
      result.additionalImages.push({
        name: image,
        origin: 'component vault',
        status: 'confirmed',
        statusReason: `Listed in scripts/known-additional-images.json at ${AUTOSHIFT_SCHEMA_REVISION.commit.slice(0, 8)}.`
      });
    });
  }

  for (const [catalog, packages] of grouped) {
    const list = [...packages.values()].map((entry) => {
      let status = 'confirmed';
      let statusReason = 'Package and channel typed in your labels.';
      if (entry.origin === 'dependency') {
        if (entry.channelDerived) {
          status = 'inferred';
          statusReason = `Listed in known-dependencies.json as required by ${entry.derivedFrom}. Channel derived from the ACM channel with the upstream rule (release-2.M gives stable-2.M-5 below 2.17, stable-2.M from 2.17).`;
        } else {
          status = 'incomplete';
          statusReason = `Listed in known-dependencies.json as required by ${entry.derivedFrom}. Its channel is the catalog default, which Preflight cannot read, so no channel is written.`;
        }
      } else if (!entry.channels.length) {
        status = 'incomplete';
        statusReason = 'No channel label is set. oc-mirror uses the catalog default channel, which Preflight cannot read.';
      }
      return { ...entry, status, statusReason };
    });
    result.operators.push({
      catalog,
      packages: list.map((entry) => ({
        name: entry.name,
        channels: entry.channels,
        status: entry.status,
        statusReason: entry.statusReason
      })),
      origin: list.some((entry) => entry.origin === 'labels') ? 'labels' : 'dependency'
    });
    result.artifacts.push({
      kind: 'catalog',
      name: catalog,
      origin: 'upstream generator convention',
      representedBy: 'preflight',
      status: 'inferred',
      statusReason: `Index tag follows the OpenShift minor (v${minor}), as the upstream generator writes it. It is not read from your mirror source.`
    });
    list.forEach((entry) => result.artifacts.push({
      kind: 'operator',
      name: `${entry.name}${entry.channels.length ? ` (${entry.channels.join(', ')})` : ''}`,
      origin: entry.origin === 'dependency' ? 'AutoShift known dependency' : 'labels you entered',
      representedBy: 'preflight',
      status: entry.status,
      statusReason: entry.statusReason
    }));
  }
  if (result.operators.length) {
    incomplete({
      id: 'catalog-not-verified',
      label: 'Operator names and channels are not checked against the catalogs',
      detail: 'The upstream generator validates every package and channel against the live catalog and stops on a mismatch. Preflight cannot, so a wrong name or channel is only found when oc-mirror runs.'
    });
  }

  // AutoShift's own charts.
  const chart = resolveChartSource(agent, state.value);
  const chartUrlHasCredentials = urlHasCredentials(chart.url);
  if (chartUrlHasCredentials) {
    result.errors.push('The AutoShift repository URL contains a username and password. Remove them from the URL; the mapping does not use or print it.');
  }
  if (chart.mode === 'oci') {
    const registry = chartUrlHasCredentials ? '' : ociRegistry(chart.url);
    const tag = text(chart.version);
    if (registry && tag) {
      const core = [
        `${registry}/autoshift:${tag}`,
        `${registry}/bootstrap/openshift-gitops:${tag}`,
        `${registry}/bootstrap/advanced-cluster-management:${tag}`,
        ...(minor ? [`${registry}/autoshift-console-plugin:ocp${minor}`] : [])
      ];
      core.forEach((name) => {
        const reason = 'Name and tag follow the upstream generator. Not checked in your registry.';
        result.additionalImages.push({ name, origin: 'AutoShift OCI chart', status: 'inferred', statusReason: reason });
        result.artifacts.push({
          kind: 'chart', name, origin: 'AutoShift OCI chart', representedBy: 'preflight-merge',
          status: 'inferred', statusReason: reason
        });
      });
      incomplete({
        id: 'autoshift-policy-charts',
        label: 'AutoShift policy charts',
        detail: `AutoShift publishes one OCI chart per policy (${registry}/policies/<name>:${tag}). The list depends on the AutoShift release and is read from its repository, so it is not enumerated here. Run the upstream generator with --autoshift-version ${tag} and merge its additionalImages.`
      });
    }
  } else {
    result.artifacts.push({
      kind: 'git',
      name: (chartUrlHasCredentials ? '' : chart.url) || '(AutoShift Git repository)',
      origin: 'AutoShift Git source',
      representedBy: 'not an image',
      status: 'confirmed',
      statusReason: 'The Git URL you entered. It is not an image and oc-mirror cannot mirror it.'
    });
    incomplete({
      id: 'autoshift-git-source',
      label: 'AutoShift Git repository',
      detail: 'Git mode is not an image. Clusters need a Git server that holds the AutoShift repository. oc-mirror cannot mirror it.'
    });
  }

  if (cfg.profile !== 'custom') {
    incomplete({
      id: 'profile-operators',
      label: `Operators enabled by the "${cfg.profile}" profile`,
      detail: 'The profile is an upstream values file that Preflight does not read, so the operators it turns on are not enumerated. Run the upstream generator on the same revision you deploy and merge the result.',
      command: upstreamGeneratorCommand(cfg.profile, minor || '<major.minor>')
    });
  } else {
    incomplete({
      id: 'custom-profile-operators',
      label: 'Operators enabled by your own values file',
      detail: 'Only operators you list under Labels are mapped. Anything else in your values file is not read.',
      command: upstreamGeneratorCommand('<your-clusterset>', minor || '<major.minor>')
    });
  }
  incomplete({
    id: 'catalog-dependencies',
    label: 'Dependencies declared inside operator catalogs',
    detail: 'Only the two dependencies AutoShift lists by hand are added. Others live in the live catalog, which Preflight does not read. The upstream generator resolves them.'
  });
  if (state.value) {
    incomplete({
      id: 'tag-mirrors',
      label: 'Tag-based mirrors (ITMS)',
      detail: 'AutoShift uses tagMirrors for certified and community content. The existing companion writes digest mirrors only, so they are not mapped.'
    });
  }
  result.notes.push('The ACM hub is assumed to be mirrored already. This mapping covers the new cluster.');
  result.notes.push(AIRGAP_STATEMENT);
  return finishMap(result);
}

/** Counts by status, over everything the mapping lists and everything it could not. */
function assess(map) {
  const counts = { confirmed: 0, inferred: 0, incomplete: 0 };
  const items = [
    ...map.artifacts.map((item) => item.status),
    ...map.additionalImages.map((item) => item.status),
    ...map.unsupported.map((item) => item.status || 'incomplete')
  ];
  items.forEach((status) => {
    if (counts[status] !== undefined) counts[status] += 1;
  });
  return counts;
}

/** Scrub what a person typed out of every message, build the document and check its structure. */
function finishMap(map) {
  const finished = {
    ...map,
    errors: scrubMessages(map.errors),
    warnings: scrubMessages(map.warnings),
    notes: scrubMessages(map.notes),
    unsupported: scrubItems(map.unsupported),
    registry: {
      ...map.registry,
      problems: scrubMessages(map.registry.problems),
      warnings: scrubMessages(map.registry.warnings)
    }
  };
  // Last line of defence: the content that goes into the imageset must hold no secret.
  const found = scanForSecrets(JSON.stringify([
    finished.openshift, finished.operators, finished.additionalImages, finished.artifacts,
    finished.registry.mappings, finished.registry.host
  ]));
  if (found.length) {
    finished.errors = [...finished.errors, `Airgap mapping refused: secret-looking content found (${found.join(', ')}). Nothing was returned. Remove it from the form.`];
    finished.operators = [];
    finished.additionalImages = [];
    finished.artifacts = [];
    finished.registry = { ...finished.registry, host: '', mappings: [] };
  }
  finished.assessment = assess(finished);
  finished.imagesetValidation = finished.autoshift && !finished.errors.length && finished.openshift.executable
    ? validateImageSetConfiguration(buildImageSetDocument(finished))
    : null;
  return finished;
}

/**
 * The ImageSetConfiguration as data. Same shape the upstream generator writes
 * (apiVersion, kind, archiveSize, mirror.{platform,operators,additionalImages,helm}).
 * No `metadata`: oc-mirror v2alpha1 does not define one.
 */
export function buildImageSetDocument(map) {
  // The map keeps the release as the form gave it. A minor stays a range; it is never X.Y.0.
  const architecture = map.openshift.architecture || DEFAULT_ARCHITECTURE;
  return buildImageSetDocumentFromRelease({
    release: {
      channel: map.openshift.channel,
      minVersion: map.openshift.minVersion,
      maxVersion: map.openshift.maxVersion,
      architectures: architecture === DEFAULT_ARCHITECTURE ? null : [architecture]
    },
    operators: map.operators || [],
    additionalImages: map.additionalImages || [],
    graph: true,
    archiveSize: 4
  });
}

/**
 * oc-mirror v2 ImageSetConfiguration text built from the mapping.
 * `label` is the name in the first comment line (default ado-preflight-autoshift).
 */
export function renderAutoshiftImageSet(map, { name = 'ado-preflight-autoshift' } = {}) {
  return toYamlText(buildImageSetDocument(map), imageSetHeader({
    label: name,
    variant: 'autoshift',
    autoshiftCommit: AUTOSHIFT_SCHEMA_REVISION.commit
  }));
}

/**
 * Operators in the companion's own contract: `state.operators.selected` takes either a
 * name or a catalog object. Objects keep channels, so send objects.
 */
export function companionOperatorSelection(map) {
  return (map.operators || []).map((entry) => ({
    catalog: entry.catalog,
    packages: entry.packages.map((pkg) => (pkg.channels.length
      ? { name: pkg.name, channels: pkg.channels.map((channel) => ({ name: channel })) }
      : { name: pkg.name }))
  }));
}
