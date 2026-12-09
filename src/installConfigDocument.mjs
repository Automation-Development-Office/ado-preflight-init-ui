/**
 * The install-config.yaml document for the Agent-Based Installer (O2).
 *
 * Pure: it turns the normalized installer form plus three decisions made elsewhere into one
 * object. The server renders it as YAML and, for a preview, withholds the secrets.
 *
 *   profile  which release field set applies   src/openshiftReleaseMatrix.mjs
 *   mirror   the mirror configuration          src/registryMirrorConfig.mjs
 *   trust    the additionalTrustBundlePolicy   src/registryTrust.mjs
 *
 * Fields follow the Red Hat Agent-based Installer documentation for every validated release, 4.18 to 5.0 (see
 * COMPATIBILITY_RULES in openshiftReleaseMatrix.mjs for what each rests on):
 *
 *   single node     platform: none: {}              no VIPs
 *   several nodes   platform: baremetal: apiVIPs, ingressVIPs   (lists, not apiVIP)
 *   architecture    from the form (default amd64), the same for both pools
 *
 * It never writes a TLS switch. It does not read a registry or run the installer.
 */

import { installConfigRules, platformFor, DEFAULT_ARCHITECTURE } from './openshiftReleaseMatrix.mjs';

/**
 * @param {object} config  normalized installer form (normalizeAgentInstaller)
 * @param {object} context
 * @param {object} context.profile      release profile
 * @param {object} [context.mirror]     buildMirrorConfig result
 * @param {{value: string|null}} [context.trust]  resolveTrustPolicy result
 * @returns {object} the install-config document
 */
export function buildInstallConfigDocument(config, { profile, mirror = null, trust = null } = {}) {
  const rules = installConfigRules(profile);
  const nodes = Array.isArray(config.nodes) ? config.nodes : [];
  const masters = nodes.filter((node) => node.role === 'master').length;
  const workers = nodes.filter((node) => node.role === 'worker').length;
  const single = config.topology === 'sno';
  const architecture = String(config.architecture || '').trim() || DEFAULT_ARCHITECTURE;

  const platformKind = platformFor(profile, config.topology);
  const platform = platformKind === 'none'
    ? { none: {} }
    : {
        [platformKind]: {
          [rules.apiVipsKey]: [config.api_vip],
          [rules.ingressVipsKey]: [config.ingress_vip]
        }
      };

  const doc = {
    apiVersion: 'v1',
    baseDomain: config.base_domain,
    metadata: { name: config.cluster_name },
    compute: [
      {
        name: 'worker',
        replicas: single ? 0 : workers,
        architecture,
        hyperthreading: 'Enabled',
        platform: {}
      }
    ],
    controlPlane: {
      name: 'master',
      replicas: masters,
      architecture,
      hyperthreading: 'Enabled',
      platform: {}
    },
    networking: {
      networkType: config.network_type,
      clusterNetwork: [
        {
          cidr: config.cluster_network_cidr,
          hostPrefix: Number(config.cluster_network_host_prefix || 24)
        }
      ],
      machineNetwork: [{ cidr: config.machine_network_cidr }],
      serviceNetwork: [config.service_network_cidr]
    },
    platform,
    publish: config.publish || 'External',
    pullSecret: config.pull_secret,
    sshKey: config.ssh_public_key
  };

  if (config.proxy_http || config.proxy_https || config.proxy_no_proxy) {
    doc.proxy = {};
    if (config.proxy_http) doc.proxy.httpProxy = config.proxy_http;
    if (config.proxy_https) doc.proxy.httpsProxy = config.proxy_https;
    if (config.proxy_no_proxy) doc.proxy.noProxy = config.proxy_no_proxy;
  }
  if (config.additional_trust_bundle) {
    if (trust?.value) doc[rules.trustPolicyKey] = trust.value;
    doc.additionalTrustBundle = config.additional_trust_bundle;
  }
  // imageContentSources or imageDigestSources, never both: the installer refuses both.
  if (mirror && mirror.installConfigEntries.length > 0) {
    doc[mirror.key] = mirror.installConfigEntries.map((entry) => ({ source: entry.source, mirrors: entry.mirrors }));
  }
  return doc;
}

/** Withhold what a browser preview must not show. Mutates and returns `doc`. */
export function maskInstallConfigDocument(doc) {
  doc.pullSecret = '<pull secret withheld from the preview>';
  doc.sshKey = '<ssh public key withheld from the preview>';
  if (doc.additionalTrustBundle) doc.additionalTrustBundle = '<trust bundle withheld from the preview>';
  if (doc.proxy) {
    ['httpProxy', 'httpsProxy'].forEach((key) => {
      if (doc.proxy[key]) doc.proxy[key] = String(doc.proxy[key]).replace(/\/\/[^/@\s]*@/, '//<credentials withheld>@');
    });
  }
  return doc;
}
