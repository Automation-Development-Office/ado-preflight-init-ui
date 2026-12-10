/**
 * Checks for the existing Agent-Based Installer path (O1).
 *
 * Pure, server-side. It never reads a file, never opens a socket and never starts a
 * process. It only looks at the values it is given. Node only: it uses node:crypto to
 * parse certificates, so the browser bundle does not import it.
 *
 * Two jobs:
 *
 *   checkDisconnectedInstall(config)  what a disconnected install needs in the CONFIGURATION:
 *                                     mirror mappings, the release the mirror must hold,
 *                                     a trusted registry certificate, and pull-secret coverage
 *                                     of the mirror registry.
 *   buildInstallReadiness(...)        a tiered readiness report that says, for every tier,
 *                                     whether it passed, failed, was NOT CHECKED (needs network
 *                                     access or a later phase) or is unavailable.
 *
 * Nothing here proves a registry holds a release, that a certificate is accepted by a
 * registry, or that DNS resolves. Those need network access and are reported "not checked".
 * `registryContentVerified` is always false in this phase, and `installationReady` is too.
 */

import {
  parseImageContentSources,
  usableImageContentSources,
  splitRegistryReference
} from './imageContentSources.mjs';
import { RELEASE_SOURCES } from './registryMirrorConfig.mjs';
import { analyzeTrustBundle } from './registryTrust.mjs';
import { buildExecutionReadinessRows } from './installToolsPrerequisites.mjs';

// The two Red Hat release repositories an install-config mirror must cover. Defined with the
// mirror configuration (src/registryMirrorConfig.mjs) and exported from here for existing callers.
export { RELEASE_SOURCES };

/**
 * Generic POST /api/openshift-agent/run stays closed. Agent ISO generation, monitoring and
 * verification use dedicated /api/openshift-agent/iso/* endpoints instead. This constant is
 * the one place the legacy run gate lives; it is not read from the environment or a client flag.
 */
export const AGENT_INSTALL_EXECUTION = Object.freeze({
  enabled: false,
  reason: 'POST /api/openshift-agent/run stays closed. Use Installation Tools to prepare openshift-install, then '
    + 'Generate ISO, Download ISO, Start monitoring and Verify on the Installation Console.'
});

const text = (value) => String(value ?? '').trim();
const EXACT_RELEASE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/;

/** Unique mirror references (host[:port]/path) from the usable mappings. */
export function mirrorReferences(config) {
  const seen = new Set();
  usableImageContentSources(parseImageContentSources(config?.disconnected_registry)).forEach((entry) => {
    entry.mirrors.forEach((mirror) => seen.add(mirror));
  });
  return [...seen];
}

/** Unique mirror registry hosts (host[:port]). */
export function mirrorHosts(config) {
  const hosts = new Set();
  mirrorReferences(config).forEach((mirror) => hosts.add(splitRegistryReference(mirror).host));
  return [...hosts];
}

function normalizeAuthKey(key) {
  return text(key).replace(/^[a-z]+:\/\//i, '').replace(/\/+$/, '');
}

/** Does a pull-secret `auths` key apply to this mirror reference? Host, host with a path prefix, or the whole reference. */
function authKeyCovers(key, reference) {
  const k = normalizeAuthKey(key);
  if (!k) return false;
  return reference === k || reference.startsWith(`${k}/`);
}

/**
 * Pull-secret coverage of the mirror registries. Looks only at the key names and whether an
 * entry carries a credential. It never decodes, copies or returns a credential.
 */
export function checkPullSecretCoverage(pullSecretText, references) {
  const errors = [];
  let parsed;
  try {
    parsed = JSON.parse(text(pullSecretText) || '{}');
  } catch {
    // The base validator already reports "Pull secret must be valid JSON."
    return { errors, covered: [], missing: [], unreadable: true };
  }
  const auths = parsed && typeof parsed === 'object' ? parsed.auths : null;
  if (!auths || typeof auths !== 'object' || Array.isArray(auths)) {
    errors.push('The pull secret has no "auths" section. A disconnected install needs the mirror registry credential in it.');
    return { errors, covered: [], missing: references.map((ref) => splitRegistryReference(ref).host), unreadable: false };
  }
  const covered = [];
  const missing = [];
  const hosts = new Map();
  references.forEach((reference) => {
    const { host } = splitRegistryReference(reference);
    if (!hosts.has(host)) hosts.set(host, []);
    hosts.get(host).push(reference);
  });
  hosts.forEach((refs, host) => {
    const matching = Object.keys(auths).filter((key) => refs.some((ref) => authKeyCovers(key, ref)));
    const usable = matching.filter((key) => {
      const entry = auths[key];
      return entry && typeof entry === 'object' && (text(entry.auth) || (text(entry.username) && text(entry.password)));
    });
    if (usable.length) {
      covered.push(host);
    } else if (matching.length) {
      missing.push(host);
      errors.push(`The pull secret has an entry for the mirror registry "${host}" but it holds no credential.`);
    } else {
      missing.push(host);
      errors.push(`The pull secret has no entry for the mirror registry "${host}". Add one whose name is that host and port.`);
    }
  });
  return { errors, covered, missing, unreadable: false };
}

/**
 * Parse every certificate in a PEM bundle without printing any of it.
 * The checks live in src/registryTrust.mjs. This keeps the O1 signature: counts and messages.
 */
export function checkTrustBundle(bundleText, now = new Date()) {
  const analysis = analyzeTrustBundle(bundleText, { now });
  return { errors: analysis.errors, warnings: analysis.warnings, certificates: analysis.count };
}

/**
 * What a disconnected install needs in the configuration. Returns plain errors and warnings
 * plus per-check rows for the readiness report. No network access.
 */
export function checkDisconnectedInstall(config, { now = new Date() } = {}) {
  const errors = [];
  const warnings = [];
  const checks = [];
  const row = (id, label, status, detail = '') => checks.push({ id, label, status, detail });

  // 1. Mirror mappings.
  const parsed = parseImageContentSources(config?.disconnected_registry);
  const usable = usableImageContentSources(parsed);
  if (!parsed.entries.length) {
    const message = 'A disconnected install needs the mirror registry mappings (Disconnected registry image content sources).';
    errors.push(message);
    row('mirror-mappings', 'Mirror registry mappings', 'fail', message);
  } else if (!usable.length || parsed.errors.length) {
    // The base validator already reports each malformed line. Do not repeat it.
    row('mirror-mappings', 'Mirror registry mappings', 'fail', 'A mapping line is malformed. See the errors above.');
  } else {
    row('mirror-mappings', 'Mirror registry mappings', 'pass', `${usable.length} source${usable.length === 1 ? '' : 's'} mapped.`);
  }

  // 2. The release repositories the installer pulls from.
  if (usable.length) {
    const mapped = new Set(usable.map((entry) => entry.source));
    const absent = RELEASE_SOURCES.filter((source) => !mapped.has(source));
    absent.forEach((source) => {
      errors.push(`The mirror mappings do not include "${source}". The installer cannot pull the OpenShift release from the mirror without it.`);
    });
    row('release-sources', 'Release repositories mapped', absent.length ? 'fail' : 'pass',
      absent.length ? `Missing: ${absent.join(', ')}.` : RELEASE_SOURCES.join(', '));
  } else {
    row('release-sources', 'Release repositories mapped', 'fail', 'Needs the mirror mappings first.');
  }

  // 3. Exact release.
  const version = text(config?.openshift_version);
  if (!EXACT_RELEASE.test(version)) {
    const message = version
      ? `A disconnected install needs the exact release that was mirrored (major.minor.patch). "${version}" names only a minor version.`
      : 'A disconnected install needs the exact release that was mirrored (major.minor.patch).';
    errors.push(message);
    row('release-version', 'Exact OpenShift release', 'fail', message);
  } else {
    row('release-version', 'Exact OpenShift release', 'pass', version);
  }

  // 4. Registry trust.
  const bundle = text(config?.additional_trust_bundle);
  if (bundle) {
    const trust = analyzeTrustBundle(bundle, { hosts: mirrorHosts(config), now });
    errors.push(...trust.errors);
    warnings.push(...trust.warnings);
    row('registry-trust', 'Mirror registry certificate (additional trust bundle)',
      trust.errors.length ? 'fail' : (trust.warnings.length ? 'warn' : 'pass'),
      trust.count
        ? `${trust.count} certificate${trust.count === 1 ? '' : 's'} read locally (${trust.certificates.filter((c) => c.role === 'ca').length} CA, ${trust.certificates.filter((c) => c.role === 'server').length} server). Preflight did not contact the registry, so acceptance is not checked.`
        : '');
    trust.hostChecks.forEach((hostCheck, index) => {
      row(`registry-host-name-${index}`, `Certificate names the registry host ${hostCheck.host}`, hostCheck.status, hostCheck.detail);
    });
  } else if (config?.registry_trust_not_required === true) {
    warnings.push('You stated that the mirror registry certificate is publicly trusted, so no additional trust bundle is set. Preflight cannot check that.');
    row('registry-trust', 'Mirror registry certificate (additional trust bundle)', 'warn',
      'Not set. You stated the certificate is publicly trusted. This is your statement, not a check.');
  } else {
    const message = 'A disconnected install needs the mirror registry CA in the additional trust bundle, or a statement that the registry certificate is publicly trusted.';
    errors.push(message);
    row('registry-trust', 'Mirror registry certificate (additional trust bundle)', 'fail', message);
  }

  // 5. Pull-secret coverage of the mirror registry.
  const references = mirrorReferences(config);
  if (references.length) {
    const coverage = checkPullSecretCoverage(config?.pull_secret, references);
    errors.push(...coverage.errors);
    row('pull-secret-coverage', 'Pull secret covers the mirror registry',
      coverage.unreadable ? 'fail' : (coverage.missing.length ? 'fail' : 'pass'),
      coverage.unreadable
        ? 'The pull secret is not valid JSON.'
        : (coverage.missing.length
          ? `No credential for: ${coverage.missing.join(', ')}.`
          : `Entries found for: ${coverage.covered.join(', ')}. Credentials were not decoded or tested.`));
  } else {
    row('pull-secret-coverage', 'Pull secret covers the mirror registry', 'fail', 'Needs the mirror mappings first.');
  }

  return { errors, warnings, checks };
}

const NETWORK_NOT_CHECKED = [
  ['mirror-reachable', 'Mirror registry reachable from the nodes', 'Needs network access to the registry.'],
  ['mirror-tls', 'Registry certificate accepted by the registry', 'Needs a TLS connection to the registry.'],
  ['mirror-content', 'The release and operators are present in the mirror', 'Needs registry access. Preflight does not run oc-mirror and does not read the registry.']
];
const INFRASTRUCTURE_NOT_CHECKED = [
  ['dns', 'DNS for api, api-int and *.apps', 'Needs network access to your DNS servers.'],
  ['ntp', 'NTP sources reachable', 'Needs network access to the time servers.'],
  ['nodes', 'Nodes reachable and bootable', 'Needs access to the machines. Preflight never boots them.']
];

function tierStatus(rows) {
  if (rows.some((r) => r.status === 'fail')) return 'fail';
  if (rows.some((r) => r.status === 'not_checked')) return 'not_checked';
  if (rows.some((r) => r.status === 'warn')) return 'warn';
  return 'pass';
}

/**
 * Legacy PATH / OPENSHIFT_INSTALL_BIN probe (tests and emergency fallback only).
 * Production readiness must use buildInstallerPrerequisitesFromInventory so managed
 * PREFLIGHT_TOOLS_DIR binaries are recognized the same way as Installation Tools.
 */
export function buildInstallerPrerequisites({
  installerPath = '',
  ocPath = '',
  installDirWritable = null,
  releaseVersion = ''
} = {}) {
  const rows = [
    {
      id: 'openshift-install',
      label: 'openshift-install for the selected release',
      status: installerPath ? 'pass' : 'fail',
      detail: installerPath
        ? `Found at ${installerPath}. Prefer a managed copy from Installation Tools when one is prepared for the release.`
        : 'Not prepared. Use Installation Tools → Download & Prepare (or Upload & Prepare when disconnected). Managed binaries live under PREFLIGHT_TOOLS_DIR.'
    },
    {
      id: 'installer-version',
      label: 'openshift-install version matches the release',
      status: installerPath && releaseVersion ? 'not_checked' : (releaseVersion ? 'fail' : 'not_checked'),
      detail: installerPath && releaseVersion
        ? `A binary was found, but version matching requires the managed tools inventory for release ${releaseVersion}.`
        : (releaseVersion
          ? `No installer prepared for ${releaseVersion}. Prepare it in Installation Tools.`
          : 'Select an exact release, then prepare openshift-install in Installation Tools.')
    },
    {
      id: 'oc',
      label: 'oc client for the selected release',
      status: ocPath ? 'warn' : 'fail',
      detail: ocPath
        ? `Found at ${ocPath}. Confirm it matches the selected release in Installation Tools; prefer a prepared managed CLI when available.`
        : 'Not found. Prepare oc in Installation Tools for the selected release.'
    },
    {
      id: 'install-dir',
      label: 'Install directory writable',
      status: installDirWritable === null ? 'not_checked' : (installDirWritable ? 'pass' : 'fail'),
      detail: installDirWritable === null
        ? 'Not checked.'
        : (installDirWritable ? 'The pod can write installation files.' : 'The pod cannot write the install directory.')
    }
  ];
  return { checks: rows, status: tierStatus(rows), source: 'legacy-path-probe' };
}

/**
 * The tiered readiness report. Network tiers stay not_checked. Generic /run stays closed
 * (executionEnabled false); ISO / monitor / verify rows reflect current O5 capabilities.
 */
export function buildInstallReadiness({
  disconnected = false,
  errors = [],
  warnings = [],
  disconnectedChecks = [],
  releaseChecks = [],
  localArtifacts = null,
  prerequisites = null
} = {}) {
  const configRows = [
    {
      id: 'form',
      label: 'Cluster, network and node settings',
      status: errors.length ? 'fail' : 'pass',
      detail: errors.length
        ? `${errors.length} problem${errors.length === 1 ? '' : 's'} found. See the list above.`
        : (warnings.length ? `Valid, with ${warnings.length} warning${warnings.length === 1 ? '' : 's'}.` : 'No problems found.')
    },
    ...releaseChecks,
    ...disconnectedChecks
  ];
  const artifactRows = [{
    id: 'generated-files',
    label: 'install-config.yaml and agent-config.yaml generated',
    status: localArtifacts === true ? 'pass' : (localArtifacts === false ? 'fail' : 'not_checked'),
    detail: localArtifacts === true
      ? 'Generated in memory. Generating files does not prove the installer will accept them.'
      : (localArtifacts === false ? 'Generation failed. Fix the configuration first.' : 'Not checked. Use Generate and preview.')
  }];
  const registryRows = disconnected
    ? NETWORK_NOT_CHECKED.map(([id, label, detail]) => ({ id, label, status: 'not_checked', detail }))
    : [{ id: 'connected', label: 'Mirror registry', status: 'info', detail: 'Not used: this installation is connected.' }];
  const infraRows = INFRASTRUCTURE_NOT_CHECKED.map(([id, label, detail]) => ({ id, label, status: 'not_checked', detail }));
  const installerRows = prerequisites?.checks || [];
  const executionRows = buildExecutionReadinessRows({ prerequisites });
  const executionActionable = executionRows.filter((row) => row.id !== 'start');
  const executionStatus = executionActionable.some((row) => row.status === 'fail')
    ? 'fail'
    : (executionActionable.every((row) => row.status === 'pass') ? 'pass' : tierStatus(executionActionable));
  const tiers = [
    { id: 'configuration', label: '1. Form and configuration', rows: configRows },
    { id: 'artifacts', label: '2. Local artifacts', rows: artifactRows },
    { id: 'registry', label: '3. Registry and content', rows: registryRows },
    { id: 'infrastructure', label: '4. Network and infrastructure', rows: infraRows },
    { id: 'installer', label: '5. Installer prerequisites', rows: installerRows },
    { id: 'execution', label: '6. Execution readiness', rows: executionRows }
  ].map((tier) => ({
    ...tier,
    status: tier.id === 'execution' ? executionStatus : tierStatus(tier.rows)
  }));
  return {
    mode: disconnected ? 'disconnected' : 'connected',
    tiers,
    registryContentVerified: false,
    // Cluster install is not "ready" until nodes boot; ISO path readiness is in the execution tier.
    installationReady: false,
    executionEnabled: AGENT_INSTALL_EXECUTION.enabled
  };
}
