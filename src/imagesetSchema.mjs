/**
 * Structure check for an oc-mirror v2 ImageSetConfiguration.
 *
 * The field names below are copied from the oc-mirror Go types that decode this file:
 *
 *   github.com/openshift/oc-mirror  internal/pkg/api/v2alpha1/
 *     type_config.go          ImageSetConfiguration, Mirror, Platform, ReleaseChannel,
 *                             Operator, Helm, Repository, Chart, AdditionalImage,
 *                             BlockedImage, SampleImage
 *     type_config_include.go  IncludeConfig, IncludePackage, IncludeChannel, IncludeBundle
 *     type_platform.go        PlatformType: "ocp" | "okd"
 *     register.go             group mirror.openshift.io, version v2alpha1
 *
 * Read from the `main` branch commit recorded in IMAGESET_SCHEMA_REVISION. oc-mirror
 * itself was NOT run and no image was fetched. This is a structure check: it proves the
 * file uses fields oc-mirror defines and values of the right type. It does not prove that
 * a package, channel or image exists.
 *
 * Findings about `metadata`: ImageSetConfiguration embeds only `metav1.TypeMeta`
 * (apiVersion, kind). It defines no `metadata`. The upstream AutoShift generator does not
 * write one either, so this validator reports `metadata` as an unknown field.
 *
 * Pure. No I/O.
 */

export const IMAGESET_SCHEMA_REVISION = {
  repository: 'https://github.com/openshift/oc-mirror',
  branch: 'main',
  commit: '8e70d5e7a064c6da25fdc0d8194f56ee24e71a08',
  path: 'internal/pkg/api/v2alpha1',
  files: ['type_config.go', 'type_config_include.go', 'type_platform.go', 'register.go'],
  apiVersion: 'mirror.openshift.io/v2alpha1',
  kind: 'ImageSetConfiguration'
};

const FIELDS = {
  top: ['apiVersion', 'kind', 'archiveSize', 'mirror'],
  mirror: ['platform', 'operators', 'additionalImages', 'helm', 'blockedImages', 'samples'],
  platform: [
    'targetImageRepo', 'targetComponentRepo', 'graph', 'channels', 'architectures',
    'platforms', 'release', 'kubeVirtContainer'
  ],
  channel: ['name', 'type', 'minVersion', 'maxVersion', 'shortestPath', 'full'],
  operator: [
    'catalog', 'packages', 'targetCatalog', 'targetTag', 'full', 'skipDependencies',
    'targetCatalogSourceTemplate', 'platforms'
  ],
  package: ['name', 'channels', 'defaultChannel', 'minVersion', 'maxVersion'],
  packageChannel: ['name', 'minVersion', 'maxVersion'],
  additionalImage: ['name', 'targetRepo', 'targetTag', 'platforms'],
  helm: ['repositories', 'local'],
  platformFilter: ['os', 'architecture']
};

const PLATFORM_TYPES = ['ocp', 'okd'];
// mirror.platform.architectures values, from the oc-mirror v2 documentation (4.18 to 5.0).
// 5.0 deprecates `architectures` in favour of `platforms` but still accepts it.
const PLATFORM_ARCHITECTURES = ['amd64', 'arm64', 'ppc64le', 's390x', 'multi'];
const SEMVER = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
// An image reference as oc-mirror accepts it: no URL scheme, no whitespace, no credentials.
const IMAGE_REF = /^(?:oci:\/\/)?[A-Za-z0-9][A-Za-z0-9.-]*(?::\d{1,5})?(?:\/[A-Za-z0-9._-]+)+(?::[A-Za-z0-9_][A-Za-z0-9._-]{0,127})?(?:@sha256:[a-f0-9]{64})?$/;
const PACKAGE_NAME = /^[a-z0-9][a-z0-9._-]*$/;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isString = (value) => typeof value === 'string';

function compareSemver(a, b) {
  const pa = a.split(/[-+]/)[0].split('.').map(Number);
  const pb = b.split(/[-+]/)[0].split('.').map(Number);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

function unknownFields(value, allowed, path, issues) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      issues.push({ path: `${path}${path ? '.' : ''}${key}`, message: `${path ? `${path}.` : ''}${key} is not a field oc-mirror v2alpha1 defines here.` });
    }
  }
}

function expectArray(value, path, issues) {
  if (!Array.isArray(value)) {
    issues.push({ path, message: `${path} must be a list.` });
    return false;
  }
  return true;
}

function checkImageRef(name, path, issues) {
  // The value is never echoed: a reference can carry credentials.
  if (!isString(name) || !name.trim()) {
    issues.push({ path, message: `${path} must be a non-empty image reference.` });
  } else if (!IMAGE_REF.test(name)) {
    issues.push({ path, message: `${path} is not a valid image reference (no scheme other than oci://, no spaces, no credentials).` });
  }
}

function checkVersionRange(node, path, issues) {
  for (const key of ['minVersion', 'maxVersion']) {
    if (node[key] !== undefined && (!isString(node[key]) || !SEMVER.test(node[key]))) {
      issues.push({ path: `${path}.${key}`, message: `${path}.${key} must be a version (major.minor.patch).` });
    }
  }
  if (isString(node.minVersion) && isString(node.maxVersion)
    && SEMVER.test(node.minVersion) && SEMVER.test(node.maxVersion)
    && compareSemver(node.minVersion, node.maxVersion) > 0) {
    issues.push({ path, message: `${path}.minVersion is higher than maxVersion.` });
  }
}

function checkPlatform(platform, issues) {
  const base = 'mirror.platform';
  if (!isObject(platform)) {
    issues.push({ path: base, message: `${base} must be a mapping.` });
    return;
  }
  unknownFields(platform, FIELDS.platform, base, issues);
  if (platform.graph !== undefined && typeof platform.graph !== 'boolean') {
    issues.push({ path: `${base}.graph`, message: `${base}.graph must be true or false.` });
  }
  if (platform.architectures !== undefined && expectArray(platform.architectures, `${base}.architectures`, issues)) {
    platform.architectures.forEach((arch, index) => {
      if (!PLATFORM_ARCHITECTURES.includes(arch)) {
        issues.push({ path: `${base}.architectures[${index}]`, message: `${base}.architectures[${index}] must be one of ${PLATFORM_ARCHITECTURES.join(', ')}.` });
      }
    });
  }
  if (platform.channels === undefined) return;
  if (!expectArray(platform.channels, `${base}.channels`, issues)) return;
  platform.channels.forEach((channel, index) => {
    const path = `${base}.channels[${index}]`;
    if (!isObject(channel)) {
      issues.push({ path, message: `${path} must be a mapping.` });
      return;
    }
    unknownFields(channel, FIELDS.channel, path, issues);
    if (!isString(channel.name) || !channel.name.trim()) {
      issues.push({ path: `${path}.name`, message: `${path}.name is required.` });
    }
    if (channel.type !== undefined && !PLATFORM_TYPES.includes(channel.type)) {
      issues.push({ path: `${path}.type`, message: `${path}.type must be ocp or okd.` });
    }
    checkVersionRange(channel, path, issues);
  });
}

function checkOperators(operators, issues) {
  const base = 'mirror.operators';
  if (!expectArray(operators, base, issues)) return;
  operators.forEach((operator, index) => {
    const path = `${base}[${index}]`;
    if (!isObject(operator)) {
      issues.push({ path, message: `${path} must be a mapping.` });
      return;
    }
    unknownFields(operator, FIELDS.operator, path, issues);
    checkImageRef(operator.catalog, `${path}.catalog`, issues);
    if (operator.packages === undefined) return;
    if (!expectArray(operator.packages, `${path}.packages`, issues)) return;
    const seen = new Set();
    operator.packages.forEach((pkg, packageIndex) => {
      const where = `${path}.packages[${packageIndex}]`;
      if (!isObject(pkg)) {
        issues.push({ path: where, message: `${where} must be a mapping.` });
        return;
      }
      unknownFields(pkg, FIELDS.package, where, issues);
      if (!isString(pkg.name) || !PACKAGE_NAME.test(pkg.name)) {
        issues.push({ path: `${where}.name`, message: `${where}.name must be a package name (lowercase letters, numbers, dots, dashes).` });
      } else if (seen.has(pkg.name)) {
        issues.push({ path: `${where}.name`, message: `${where}.name appears twice in the same catalog.` });
      } else {
        seen.add(pkg.name);
      }
      checkVersionRange(pkg, where, issues);
      const channelNames = [];
      if (pkg.channels !== undefined && expectArray(pkg.channels, `${where}.channels`, issues)) {
        pkg.channels.forEach((channel, channelIndex) => {
          const channelPath = `${where}.channels[${channelIndex}]`;
          if (!isObject(channel)) {
            issues.push({ path: channelPath, message: `${channelPath} must be a mapping.` });
            return;
          }
          unknownFields(channel, FIELDS.packageChannel, channelPath, issues);
          if (!isString(channel.name) || !channel.name.trim()) {
            issues.push({ path: `${channelPath}.name`, message: `${channelPath}.name is required.` });
          } else {
            channelNames.push(channel.name);
          }
          checkVersionRange(channel, channelPath, issues);
        });
      }
      if (pkg.defaultChannel !== undefined) {
        if (!isString(pkg.defaultChannel) || !pkg.defaultChannel.trim()) {
          issues.push({ path: `${where}.defaultChannel`, message: `${where}.defaultChannel must be a channel name.` });
        } else if (channelNames.length && !channelNames.includes(pkg.defaultChannel)) {
          issues.push({ path: `${where}.defaultChannel`, message: `${where}.defaultChannel is not one of the channels listed for the package.` });
        }
      }
    });
  });
}

function checkAdditionalImages(images, issues) {
  const base = 'mirror.additionalImages';
  if (!expectArray(images, base, issues)) return;
  const seen = new Set();
  images.forEach((image, index) => {
    const path = `${base}[${index}]`;
    if (!isObject(image)) {
      issues.push({ path, message: `${path} must be a mapping.` });
      return;
    }
    unknownFields(image, FIELDS.additionalImage, path, issues);
    checkImageRef(image.name, `${path}.name`, issues);
    if (isString(image.name)) {
      if (seen.has(image.name)) issues.push({ path: `${path}.name`, message: `${path}.name is listed twice.` });
      seen.add(image.name);
    }
  });
}

function checkHelm(helm, issues) {
  const base = 'mirror.helm';
  if (!isObject(helm)) {
    issues.push({ path: base, message: `${base} must be a mapping.` });
    return;
  }
  unknownFields(helm, FIELDS.helm, base, issues);
}

/**
 * @param {object} doc  a parsed ImageSetConfiguration
 * @returns {{ ok: boolean, issues: {path: string, message: string}[], revision: object }}
 */
export function validateImageSetConfiguration(doc) {
  const issues = [];
  if (!isObject(doc)) {
    return { ok: false, issues: [{ path: '', message: 'The ImageSetConfiguration must be a mapping.' }], revision: IMAGESET_SCHEMA_REVISION };
  }
  unknownFields(doc, FIELDS.top, '', issues);
  if (doc.apiVersion !== IMAGESET_SCHEMA_REVISION.apiVersion) {
    issues.push({ path: 'apiVersion', message: `apiVersion must be ${IMAGESET_SCHEMA_REVISION.apiVersion}.` });
  }
  if (doc.kind !== IMAGESET_SCHEMA_REVISION.kind) {
    issues.push({ path: 'kind', message: `kind must be ${IMAGESET_SCHEMA_REVISION.kind}.` });
  }
  if (doc.archiveSize !== undefined && !(Number.isInteger(doc.archiveSize) && doc.archiveSize > 0)) {
    issues.push({ path: 'archiveSize', message: 'archiveSize must be a whole number of gigabytes.' });
  }
  if (!isObject(doc.mirror)) {
    issues.push({ path: 'mirror', message: 'mirror is required and must be a mapping.' });
  } else {
    unknownFields(doc.mirror, FIELDS.mirror, 'mirror', issues);
    if (doc.mirror.platform !== undefined) checkPlatform(doc.mirror.platform, issues);
    if (doc.mirror.operators !== undefined) checkOperators(doc.mirror.operators, issues);
    if (doc.mirror.additionalImages !== undefined) checkAdditionalImages(doc.mirror.additionalImages, issues);
    if (doc.mirror.helm !== undefined) checkHelm(doc.mirror.helm, issues);
    const hasContent = ['platform', 'operators', 'additionalImages', 'helm']
      .some((key) => {
        const value = doc.mirror[key];
        return Array.isArray(value) ? value.length > 0 : isObject(value) && Object.keys(value).length > 0;
      });
    if (!hasContent) {
      issues.push({ path: 'mirror', message: 'mirror lists nothing to mirror (no platform, operators, additionalImages or helm).' });
    }
  }
  return { ok: issues.length === 0, issues, revision: IMAGESET_SCHEMA_REVISION };
}

/**
 * Remove the `metadata` block from a v2alpha1 ImageSetConfiguration given as text.
 *
 * oc-mirror v2alpha1 embeds only TypeMeta (apiVersion, kind), so `metadata` is not a field
 * it defines. Older Preflight output and the Airgap Architect companion write one. Only
 * the top-level block is removed, only from a v2alpha1 document, and every other line is
 * kept as written. Other top-level keys the schema does not define (the companion writes
 * `storageConfig`, which is an oc-mirror v1 field) are reported, not removed, so the
 * person sees them.
 *
 * Text in, text out: Preflight has no YAML parser at runtime.
 */
export function stripUnsupportedImageSetMetadata(yamlText) {
  const text = String(yamlText ?? '');
  const lines = text.split('\n');
  const isV2alpha1 = lines.some((line) => /^apiVersion:\s*['"]?mirror\.openshift\.io\/v2alpha1['"]?\s*(?:#.*)?$/.test(line));
  if (!isV2alpha1) return { yaml: text, removedMetadata: false, unsupportedTopLevel: [] };

  const kept = [];
  let removedMetadata = false;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^metadata:/.test(line)) {
      removedMetadata = true;
      // Skip the block: the indented lines under it (and blank lines inside it).
      while (index + 1 < lines.length && /^(?:[ \t]+\S|\s*$)/.test(lines[index + 1]) && !(lines[index + 1] === '' && index + 2 >= lines.length)) {
        index += 1;
      }
      continue;
    }
    kept.push(line);
  }
  const unsupportedTopLevel = [...new Set(
    kept.map((line) => line.match(/^([A-Za-z][A-Za-z0-9]*):/)?.[1]).filter((key) => key && !FIELDS.top.includes(key))
  )];
  return { yaml: kept.join('\n'), removedMetadata, unsupportedTopLevel };
}
