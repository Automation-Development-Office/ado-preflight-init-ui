/**
 * Install artifacts for one validated installer configuration (O2).
 *
 * One function assembles everything the Install OpenShift workspace shows and everything the
 * installation bundle writes, from the same inputs:
 *
 *   imageset-config.yaml          src/imagesetBuilder.mjs (the one builder, schema-checked)
 *   post-install/*.yaml           IDMS and ITMS PREVIEWS, never applied (src/registryMirrorConfig.mjs)
 *   TRANSFER.md                   what to carry, the oc-mirror commands, and the checksums
 *   manifest.yaml                 release, architecture, mirror and trust summary, format versions
 *
 * so the preview, the bundle and the airgap handoff cannot disagree. The server adds
 * install-config.yaml and agent-config.yaml (it owns the node and network rendering) and passes
 * their text in so the manifest can carry their checksums.
 *
 * Two stages are kept apart, because they run in different places:
 *
 *   staging      the CONNECTED host. Prepares the mirror: the imageset, a content inventory,
 *                transfer instructions and checksums. Preflight runs none of it.
 *   destination  the DISCONNECTED side. Consumes the mirrored content: install-config,
 *                agent-config, and a list of what must already be there (content, trust,
 *                a pull-secret entry). Missing items are named, not assumed.
 *
 * Nothing here makes a network call, copies an image, runs oc-mirror or runs openshift-install.
 * No credential is read into any output: the manifest holds names, hosts, counts, dates and
 * SHA-256 fingerprints of public certificates. The pull secret and SSH key stay in the real
 * install-config.yaml and credentials/ only.
 *
 * The manifest keeps `kind: OpenShiftDisconnectedInstallBundle` and `schema_version: 1`. The
 * ADO bundle validator in infra.ado requires both, so new information is ADDED under new keys
 * and `preflight_artifact_format` carries this phase's own version.
 */

import crypto from 'node:crypto';
import { buildImageSet, OC_MIRROR_SUPPORT, IMAGESET_BUILDER_FORMAT } from './imagesetBuilder.mjs';
import { describeSelection, COMPATIBILITY_RULES, RELEASE_MATRIX_FORMAT } from './openshiftReleaseMatrix.mjs';
import { checkPullSecretCoverage } from './agentInstallChecks.mjs';
import { toYamlText } from './yamlEmit.mjs';

export const ARTIFACT_FORMATS = Object.freeze({
  preflightManifest: 2,
  bundleSchema: 1,
  imageset: IMAGESET_BUILDER_FORMAT,
  releaseMatrix: RELEASE_MATRIX_FORMAT,
  mirrorConfig: 1,
  trust: 1,
  installConfig: 'v1',
  agentConfig: 'v1alpha1'
});

export const POST_INSTALL_FILES = Object.freeze({
  idms: 'post-install/idms-preflight-preview.yaml',
  itms: 'post-install/itms-preflight-preview.yaml'
});

const text = (value) => String(value ?? '').trim();
export const sha256Text = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

/** What the imageset mirrors, as a list a person can read before transferring anything. */
export function buildContentInventory(imageset) {
  const document = imageset?.document;
  if (!document) return null;
  const platform = document.mirror?.platform || {};
  const channel = platform.channels?.[0] || {};
  return {
    release: {
      channel: channel.name || '',
      minVersion: channel.minVersion || '',
      maxVersion: channel.maxVersion || '',
      range: imageset.release?.rangeKind || 'unknown',
      architectures: platform.architectures || [imageset.release?.architecture || 'amd64'],
      graph: platform.graph === true
    },
    operators: (document.mirror?.operators || []).map((entry) => ({
      catalog: entry.catalog,
      packages: (entry.packages || []).map((pkg) => pkg.name)
    })),
    additionalImages: (document.mirror?.additionalImages || []).map((image) => image.name)
  };
}

function destinationRequirements({ config, mirror, trustAnalysis, disconnected }) {
  const rows = [];
  const add = (id, label, status, detail) => rows.push({ id, label, status, detail });
  const host = mirror.registries[0]?.host || '';

  add('mirror-content', 'The release and operators are in the mirror registry', 'not_checked',
    host
      ? `Must already be in ${host}. Preflight did not read the registry or run oc-mirror.`
      : 'No mirror registry is configured.');

  if (mirror.release.missing.length) {
    add('release-mappings', 'Release repositories are mapped to the mirror', 'missing',
      `Missing: ${mirror.release.missing.join(', ')}.`);
  } else if (mirror.entries.length) {
    add('release-mappings', 'Release repositories are mapped to the mirror', 'configured', mirror.release.mapped.join(', '));
  } else {
    add('release-mappings', 'Release repositories are mapped to the mirror', disconnected ? 'missing' : 'not_checked',
      disconnected ? 'No mirror mappings are configured.' : 'Not used: this installation is connected.');
  }

  if (text(config.additional_trust_bundle)) {
    add('registry-trust', 'The nodes trust the mirror registry certificate',
      trustAnalysis.errors.length ? 'missing' : 'configured',
      trustAnalysis.errors.length
        ? 'The trust bundle has problems. See the validation errors.'
        : `${trustAnalysis.certificates.length} certificate(s) in the bundle. Acceptance by the registry was not checked.`);
  } else if (config.registry_trust_not_required === true) {
    add('registry-trust', 'The nodes trust the mirror registry certificate', 'not_checked',
      'You stated the certificate is publicly trusted. That is your statement, not a check.');
  } else {
    add('registry-trust', 'The nodes trust the mirror registry certificate', disconnected ? 'missing' : 'not_checked',
      disconnected ? 'No trust bundle and no public-trust statement.' : 'Not used: this installation is connected.');
  }

  if (mirror.references.length) {
    const coverage = checkPullSecretCoverage(config.pull_secret, mirror.references);
    add('pull-secret', 'The pull secret has an entry for the mirror registry',
      coverage.unreadable || coverage.missing.length ? 'missing' : 'configured',
      coverage.unreadable
        ? 'The pull secret is not valid JSON.'
        : (coverage.missing.length
          ? `No credential for: ${coverage.missing.join(', ')}.`
          : `Entries found for: ${coverage.covered.join(', ')}. Credentials were not decoded or tested.`));
  } else {
    add('pull-secret', 'The pull secret has an entry for the mirror registry', disconnected ? 'missing' : 'not_checked',
      disconnected ? 'No mirror registry to cover.' : 'Not used: this installation is connected.');
  }

  add('post-install-resources', 'oc-mirror ImageDigestMirrorSet and ImageTagMirrorSet applied after install', 'pending',
    'Apply the files oc-mirror wrote into working-dir/cluster-resources after the cluster is up. The previews in post-install/ are not those files.');
  return rows;
}

function buildTransferText({ config, release, mirror, inventory, checksums, registryUrl, disconnected }) {
  const host = registryUrl || mirror.registries[0]?.host || '<mirror registry host:port>';
  const where = disconnected ? 'disconnected' : 'connected';
  const files = Object.keys(checksums).filter((name) => name !== 'TRANSFER.md');
  return [
    `# Staging and destination — ${config.cluster_name}.${config.base_domain}`,
    '',
    `Installation mode: ${where}. Release: ${release.version} (${release.channel}), architecture ${release.architecture}.`,
    'Preflight generated this file. It did not run oc-mirror, copy an image, contact a registry or start the installer.',
    '',
    '## Stage 1 — connected staging host',
    '',
    'Prepares the mirror. Run on a host that can reach Red Hat registries, with `oc` and the oc-mirror v2 plugin.',
    '',
    '```bash',
    '# Mirror to disk (the archive is the thing you carry across).',
    'oc mirror -c imageset-config.yaml file://<workspace-directory> --v2',
    '```',
    '',
    'Content in this imageset:',
    `- OpenShift ${inventory?.release.minVersion || '?'} to ${inventory?.release.maxVersion || '?'} on ${inventory?.release.channel || '?'} (${inventory?.release.architectures.join(', ') || 'amd64'}).`,
    ...(inventory?.operators.length
      ? inventory.operators.map((entry) => `- Operators from ${entry.catalog}: ${entry.packages.join(', ') || 'whole catalog'}.`)
      : ['- No operator catalogs.']),
    ...(inventory?.additionalImages.length ? [`- ${inventory.additionalImages.length} additional image(s).`] : []),
    ...(inventory?.release.range === 'minor'
      ? ['', `This imageset mirrors every patch release of the minor version (${inventory.release.minVersion} to ${inventory.release.maxVersion}). That is very large. Set a full release such as ${inventory.release.minVersion.replace(/\.0$/, '.5')} to mirror one.`]
      : []),
    '',
    '## Carry across the gap',
    '',
    '- the archive and workspace directory oc-mirror wrote',
    '- imageset-config.yaml',
    '- this file, with the checksums below',
    '',
    '```text',
    ...files.map((name) => `${checksums[name]}  ${name}`),
    '```',
    '',
    '## Stage 2 — disconnected destination',
    '',
    'Consumes the mirrored content. Run on a host that can reach your mirror registry.',
    '',
    '```bash',
    `oc mirror -c imageset-config.yaml --from file://<workspace-directory> docker://${host} --v2`,
    '```',
    '',
    'Then, in the same workspace, oc-mirror writes working-dir/cluster-resources with the ImageDigestMirrorSet,',
    'ImageTagMirrorSet and CatalogSource files for the content it mirrored. Red Hat says not to edit their spec fields.',
    'Apply those files after the cluster is installed. The files under post-install/ in this bundle are previews.',
    '',
    'Install inputs that stay on the destination side: install-config.yaml, agent-config.yaml and the manifests folder.',
    'install-config.yaml holds the pull secret. Keep it and the credentials folder out of any archive you share.',
    '',
    '## TLS',
    '',
    'Leave certificate verification on. If the mirror registry uses a private CA, add that CA to the trust of the',
    'host that runs oc-mirror and to the additional trust bundle in install-config.yaml.',
    ''
  ].join('\n');
}

/**
 * @param {object} args
 * @param {object} args.config            normalized installer form (read only; never copied into output)
 * @param {boolean} args.disconnected
 * @param {object} args.selection         validateReleaseSelection result
 * @param {object} args.mirror            buildMirrorConfig result
 * @param {object} args.trustAnalysis     analyzeTrustBundle result
 * @param {{value: string|null, source: string}} args.trustPolicy  resolveTrustPolicy result
 * @param {string} args.installConfigYaml the REAL install-config.yaml text (only its checksum is used)
 * @param {string} args.agentConfigYaml
 * @param {object} [args.additionalManifests]
 * @param {string} [args.registryUrl]
 * @param {string} [args.registryMode]    existing | direct | offline
 * @param {string} [args.media]           iso | pxe
 */
export function assembleInstallArtifacts({
  config, disconnected, selection, mirror, trustAnalysis, trustPolicy,
  installConfigYaml, agentConfigYaml, additionalManifests = {},
  registryUrl = '', registryMode = 'existing', media = 'iso'
}) {
  const errors = [];
  const warnings = [];
  const imageset = buildImageSet({
    version: config.openshift_version,
    architecture: selection.architecture,
    clusterName: config.cluster_name,
    variant: 'agent'
  });
  errors.push(...imageset.errors);
  warnings.push(...imageset.warnings);

  const files = {};
  if (imageset.ok) files['imageset-config.yaml'] = imageset.yaml;
  if (mirror.postInstall.idmsYaml) files[POST_INSTALL_FILES.idms] = mirror.postInstall.idmsYaml;
  if (mirror.postInstall.itmsYaml) files[POST_INSTALL_FILES.itms] = mirror.postInstall.itmsYaml;

  const checksums = {
    'install-config.yaml': sha256Text(installConfigYaml),
    'agent-config.yaml': sha256Text(agentConfigYaml)
  };
  Object.entries(files).forEach(([name, content]) => { checksums[name] = sha256Text(content); });

  const inventory = buildContentInventory(imageset);
  const release = {
    version: text(config.openshift_version),
    channel: imageset.release.channel,
    architecture: selection.architecture
  };
  const registry = registryUrl || mirror.registries[0]?.host || '';

  if (imageset.ok) {
    files['TRANSFER.md'] = buildTransferText({
      config, release, mirror, inventory, checksums, registryUrl: registry, disconnected
    });
    checksums['TRANSFER.md'] = sha256Text(files['TRANSFER.md']);
  }

  const requirements = destinationRequirements({ config, mirror, trustAnalysis, disconnected });
  const verifiedRules = COMPATIBILITY_RULES.filter((rule) => rule.status === 'verified').map((rule) => rule.id);
  const unverifiedRules = COMPATIBILITY_RULES.filter((rule) => rule.status === 'unverified').map((rule) => rule.id);

  const manifest = {
    apiVersion: 'ado.infra/v1',
    kind: 'OpenShiftDisconnectedInstallBundle',
    schema_version: ARTIFACT_FORMATS.bundleSchema,
    preflight_artifact_format: ARTIFACT_FORMATS.preflightManifest,
    formats: {
      manifest: ARTIFACT_FORMATS.preflightManifest,
      imageset_builder: ARTIFACT_FORMATS.imageset,
      release_matrix: ARTIFACT_FORMATS.releaseMatrix,
      mirror_config: ARTIFACT_FORMATS.mirrorConfig,
      trust: ARTIFACT_FORMATS.trust,
      install_config: ARTIFACT_FORMATS.installConfig,
      agent_config: ARTIFACT_FORMATS.agentConfig,
      oc_mirror: `${OC_MIRROR_SUPPORT.apiVersion} (${OC_MIRROR_SUPPORT.command})`
    },
    mode: disconnected ? 'disconnected' : 'connected',
    cluster: {
      name: text(config.cluster_name),
      base_domain: text(config.base_domain),
      topology: config.topology === 'sno' ? 'sno' : 'ha'
    },
    release: {
      version: release.version,
      channel: release.channel,
      min_version: imageset.release.minVersion,
      max_version: imageset.release.maxVersion,
      range: imageset.release.rangeKind,
      architecture: release.architecture,
      support: selection.status,
      profile: selection.profile?.minor || '',
      installer_version: describeSelection(selection).installerVersion
    },
    install: {
      method: 'agent',
      media: media === 'pxe' ? 'pxe' : 'iso',
      platform: config.topology === 'sno' ? 'none' : 'baremetal'
    },
    registry: {
      mode: registryMode,
      url: registry,
      credential_file: 'credentials/pull-secret.json'
    },
    mirror: {
      install_config_key: mirror.key,
      sources: mirror.entries.map((entry) => ({ source: entry.source, mirrors: entry.mirrors, kind: entry.kind })),
      registries: mirror.registries.map((row) => ({ host: row.host, port: row.port })),
      release_sources_mapped: mirror.release.mapped,
      release_sources_missing: mirror.release.missing,
      post_install: {
        status: 'preview',
        image_digest_mirror_set: mirror.postInstall.idms ? mirror.postInstall.idms.spec.imageDigestMirrors.length : 0,
        image_tag_mirror_set: mirror.postInstall.itms ? mirror.postInstall.itms.spec.imageTagMirrors.length : 0,
        note: 'oc-mirror writes the ones to apply. These are previews.'
      }
    },
    trust: {
      tls_verification: 'never disabled',
      additional_trust_bundle_certificates: trustAnalysis.certificates.length,
      public_ca_declared: config.registry_trust_not_required === true && !text(config.additional_trust_bundle),
      policy: trustPolicy.value || 'installer default',
      policy_source: trustPolicy.source,
      certificates: trustAnalysis.certificates.map((entry) => ({
        role: entry.role,
        not_after: entry.notAfter,
        sha256: entry.sha256
      }))
    },
    staging: {
      where: 'connected host',
      required: disconnected,
      preflight_runs: false,
      files: ['imageset-config.yaml', 'TRANSFER.md'],
      content: inventory,
      commands: {
        mirror_to_disk: 'oc mirror -c imageset-config.yaml file://<workspace-directory> --v2'
      }
    },
    destination: {
      where: 'disconnected side',
      preflight_runs: false,
      files: ['install-config.yaml', 'agent-config.yaml', 'manifests'],
      commands: {
        disk_to_mirror: `oc mirror -c imageset-config.yaml --from file://<workspace-directory> docker://${registry || '<mirror registry>'} --v2`
      },
      requires: requirements.map((row) => ({ id: row.id, status: row.status, detail: row.detail }))
    },
    artifacts: {
      install_config: 'install-config.yaml',
      agent_config: 'agent-config.yaml',
      imageset_config: 'imageset-config.yaml',
      manifests_dir: 'manifests',
      field_manual: 'FIELD_MANUAL.md',
      transfer_instructions: 'TRANSFER.md',
      post_install_dir: Object.keys(files).some((name) => name.startsWith('post-install/')) ? 'post-install' : ''
    },
    checksums,
    compatibility: {
      verified_rules: verifiedRules,
      unverified_rules: unverifiedRules,
      note: 'Verified rules were read in Red Hat documentation or upstream source. Unverified rules are Preflight choices. See docs/design/openshift-install-contract.md.'
    },
    generated_by: {
      component: 'ado-preflight-ui',
      generator: 'openshift-agent'
    }
  };

  const manifestYaml = toYamlText(manifest, [
    'Preflight install artifact manifest. Names, hosts, counts, dates and public-certificate fingerprints only.',
    'It holds no pull secret, SSH key, token or certificate text.'
  ]);

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    imageset,
    inventory,
    files,
    checksums,
    requirements,
    manifest,
    manifestYaml,
    additionalManifestFiles: Object.keys(additionalManifests || {}).sort()
  };
}
