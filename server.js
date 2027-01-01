const crypto = require('crypto');
const express = require('express');
const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const { URL } = require('url');
const {
  resolveGitUsername,
  cleanGitRemoteUrl,
  adoGitCredentialPaths,
  writeAdoGitCredentials,
  clearAdoGitCredentials,
  redactSecretsForLog
} = require('./git-username');
const {
  redactSecrets,
  formatPreflightJsonForLog
} = require('./log-redact');
const {
  GIT_FORM_DEFAULTS,
  resolveGitSkipTls,
  gitHttpSslVerifyValue,
  gitCloneConfigArgs,
  buildProcessTlsEnv,
  ansibleTlsShellLines
} = require('./git-tls');
const { chooseArchive } = require('./collection-archive');
const { checkOpenShiftVerifySsl } = require('./verify-ssl');
const { safeAdoDocRelative, safePreflightDoc } = require('./doc-paths');
const {
  createSimulationWorkspace,
  pruneSimulationWorkspaces
} = require('./simulation-workspace');
const {
  pruneInactiveComponentApps: pruneInactiveComponentAppsShared,
  defaultIngressRequested,
  ensureDefaultIngressConfig
} = require('./component-selection');
const {
  idleRestoreAllowed,
  admissionPollBody,
  liveBuffersOwnedByCurrentOperation,
  localDispatchBlockedReason
} = require('./src/bootstrapAdmissionOwnership.mjs');
const {
  buildPublicationCandidate,
  validatePublishRequest,
  assessControllerPlaybookReadiness,
  compareControllerScm,
  isHardBlockedSecretPath,
  runGit: runGitPublish
} = require('./git-publish-review');
const {
  selectHubS3DetectCandidates,
  hubS3DetectNamespaces,
  hubS3DetectEventSummary,
  buildHubS3DestinationStringData,
  validateHubS3CopyRequest,
  assessHubS3SecretKeys,
  buildHubS3DiscoveryPlan,
  DEFAULT_HUB_S3_DEST_SECRET,
  DEFAULT_MINIO_NAMESPACE,
  DEFAULT_MINIO_SECRET_NAME
} = require('./src/hubS3SecretDetect.mjs');
const {
  listS3Buckets,
  headS3Bucket,
  preferDiscoveredBucket
} = require('./src/hubS3ListBuckets.mjs');
const {
  buildAapInstallDiscoveryInventory,
  buildAapCleanReinstallPlan,
  revalidateAapCleanReinstallPlan,
  recommendAapInstallMode
} = require('./src/aapInstallDiscovery.mjs');
const {
  assessAapInstallReadiness,
  formatAapInstallReadinessFailure
} = require('./src/aapInstallReadiness.mjs');
const {
  applyEffectiveGalaxyAuthForExecution,
  applyRegistryCredentialFallbacksForExecution,
  evaluateRegistryCredentialAdmission,
  resolveEffectiveGalaxyToken,
  stripUnusedRegistryCredentialForExecution
} = require('./src/aapSharedToken.mjs');
const { ACTION_IDS, resolveRunPlan } = require('./src/runPlan.mjs');
const {
  grafanaOidcNeedsSupportingRhbk,
  grafanaOidcRequested
} = require('./src/grafanaOidc.mjs');
const {
  shouldRefreshControllerDependencies,
  refreshDecisionReason,
  stampRequirementsYaml,
  applyGeneratedRequirementsStamp,
  extractRequirementsStamp,
  interpretProjectUpdateStdout,
  formatDependencyRefreshRecap,
  formatDependencyVerificationRecap,
  hubArtifactContentChanged,
  dependencyFreshnessWarning,
  inspectProjectUpdateStdoutResponse,
  verifyDependencyInstallation,
  REFRESH_VERIFICATION
} = require('./src/controllerDependencyRefresh.mjs');
const {
  discoverHubAdoCollectionIdentity,
  formatHubContentStatus,
  parseGalaxyDownloadFromStdout,
  verifyHubCollectionContent,
  compareLocalAndHubCollection,
  controllerCollectionContentStatus,
  CONTENT_VERIFICATION
} = require('./src/collectionContentVerification.mjs');
const { hubRequirementsRecapLine } = require('./src/hubRequirementsRecap.mjs');
const {
  AAP_AUTH_WORKFLOW,
  aapControllerAuthConfigured,
  resolveAapAuthWorkflow
} = require('./src/aapControllerAuth.mjs');
const {
  EE_CHECK_CODE,
  classifyExecutionEnvironmentTransportError,
  evaluateExecutionEnvironmentAdmission,
  evaluateExecutionEnvironmentMatch,
  executionEnvironmentCheckFingerprint,
  planRequiresExistingExecutionEnvironment
} = require('./src/aapExecutionEnvironmentCheck.mjs');
const {
  PREFLIGHT_HUB_COLLECTION_OPTIONS,
  ensureHubPublishRequiredNames
} = require('./src/hubPreflightCollections.mjs');
const {
  acquireAapOauthToken,
  verifyGalaxyOauthCompatibility
} = require('./src/aapOauthAcquire.mjs');
const {
  isOpenShiftInstallAapPayload,
  assessInstallAapBootstrapAdmission,
  installAapAdmissionBlockedBody
} = require('./src/aapInstallAdmission.mjs');
const { createOpenshiftTransport, safeApiHost } = require('./src/ocpApiTransport.mjs');
const { runConsolePluginDiscovery } = require('./src/consolePluginDiscovery.mjs');
const { discoverGitlabChartVersions, discoverGitlabOperators, normalizeGitlabOperator, combineGitlabDiscovery } = require('./src/gitlabChartDiscovery.mjs');
const { discoverGitlabTlsResources } = require('./src/gitlabInstallDiscovery.mjs');
const { normalizeGitlabObjectStorage } = require('./src/gitlabObjectStorage.mjs');
const { testGitlabS3Connection } = require('./src/gitlabS3ConnectionTest.mjs');
const { discoverGitlabStorage } = require('./src/gitlabExistingStorage.mjs');
const { discoverGitalyStorage } = require('./src/gitlabGitalyStorage.mjs');
const { runVirtDiscovery, runVirtualizationCheck } = require('./src/ocpVirtApi.mjs');
const { detectIngressDomain } = require('./src/ocpIngressDomain.mjs');
const { runOpenShiftConnectionTest } = require('./src/openshiftConnectionTest.mjs');
const { inspectKubeconfig } = require('./src/openshiftKubeconfigParse.mjs');
const {
  generateOpenShiftSaToken,
  previewOpenShiftSaTokenPlan
} = require('./src/openshiftSaTokenGenerate.mjs');
const { runPermissionVerification, MAX_PERMISSION_NAMESPACES } = require('./src/ocpVirtPermissions.mjs');
const { cleanNamespaceList } = require('./src/ocpVirtResourceStates.mjs');
const { syncSelfServiceDefaults } = require('./src/openshiftVirtSelfService.mjs');
const {
  parseImageContentSources,
  usableImageContentSources
} = require('./src/imageContentSources.mjs');
const {
  AGENT_INSTALL_EXECUTION,
  checkDisconnectedInstall,
  buildInstallReadiness,
  buildInstallerPrerequisites
} = require('./src/agentInstallChecks.mjs');
const { buildInstallerPrerequisitesFromInventory } = require('./src/installToolsPrerequisites.mjs');
const { errorsForNode } = require('./src/openshiftInstallerFlow.mjs');
const {
  buildAutoshiftAirgapMap,
  renderAutoshiftImageSet,
  companionOperatorSelection
} = require('./src/airgapAutoshift.mjs');
const {
  buildAirgapMapResponse,
  airgapMapFailureResponse,
  collectSensitiveValues,
  companionOrigin,
  credentialFreeArchitectState,
  safeErrorText
} = require('./src/airgapMapResponse.mjs');
const {
  architectConfigResponse,
  discoverAirgapArchitect,
  AIRGAP_DISCOVER_STATUS
} = require('./src/airgapArchitectDiscover.mjs');
const { stripUnsupportedImageSetMetadata } = require('./src/imagesetSchema.mjs');
const { validateReleaseSelection, selectReleaseProfile, VALIDATED_MINORS } = require('./src/openshiftReleaseMatrix.mjs');
const { getBundledCatalog, defaultMinor: defaultReleaseMinor, releaseChoices } = require('./src/openshiftReleaseCatalog.mjs');
const { assessMethodCompatibility, COMPATIBILITY_CONTRACT } = require('./src/methodCompatibility.mjs');
const { refreshReleaseCatalog } = require('./src/openshiftReleaseRefresh.mjs');
const { buildImageSet } = require('./src/imagesetBuilder.mjs');
const { reviewCompanionImageSet, mergeAdditions, describeAdditions } = require('./src/companionImageset.mjs');
const { checkBondSettings, bondModeWarnings, verifyBondNetworkConfig, normalizeBondMode } = require('./src/nodeBond.mjs');
const { buildMirrorConfig } = require('./src/registryMirrorConfig.mjs');
const { analyzeTrustBundle, resolveTrustPolicy } = require('./src/registryTrust.mjs');
const { buildInstallConfigDocument, maskInstallConfigDocument } = require('./src/installConfigDocument.mjs');
const { assembleInstallArtifacts } = require('./src/installArtifacts.mjs');
const { buildInstallHandoff, buildHandoffBundle } = require('./src/installHandoff.mjs');
const { createHubEvidenceStore, HUB_EVIDENCE_CONTRACT } = require('./src/hubEvidence.mjs');
const {
  createAuthService,
  createAuthRouter,
  createAttachAuth,
  createCredentialProtectionService,
  createCredentialProtectionRouter
} = require('./src/auth/index.mjs');
const { buildAcmReadiness, ACM_READINESS_CONTRACT, ACM_ISSUE_CODES } = require('./src/acmReadiness.mjs');
const { pickAcmReadinessRequest, acmGitopsNamespace } = require('./src/acmReadinessRequest.mjs');
const { resolveHubConnection } = require('./src/hubDiscovery.mjs');
const { createInstallToolsService } = require('./src/installToolsService.mjs');
const { createInstallIsoService, configurationFingerprint } = require('./src/installIsoService.mjs');
const { createAuthBundleService } = require('./src/authBundleService.mjs');
const { createNodeConnectivityService } = require('./src/nodeConnectivityService.mjs');
const { readToolsMultipart } = require('./src/installToolsMultipart.mjs');
const { TOOLS, isToolId, releaseKind } = require('./src/installToolsCatalog.mjs');
const {
  hubDiscoveryPaths,
  hubFollowUpPaths,
  okProbe,
  failedProbe,
  buildHubDiscovery
} = require('./src/hubDiscovery.mjs');
const { normalizeKeycloakTarget, discoverKeycloak, withholdCredentials } = require('./src/keycloakDiscovery.mjs');
const { assertInheritedCredentialIsolation } = require('./src/keycloakDiscoveryCredentials.mjs');
const { createKeycloakTransport, destinationPolicyFromEnv } = require('./src/keycloakTransport.mjs');
const { discoverLdapGroups } = require('./src/ldapGroupDiscovery.mjs');
const { runLdapConnectionTest } = require('./src/ldapConnectionTest.mjs');
const { runKeycloakConnectionTest } = require('./src/keycloakConnectionTest.mjs');
const { ldapDestinationPolicyFromEnv } = require('./src/ldapClient.mjs');
const {
  discoverKeycloakLdapProviders,
  rhbkKeycloakOrigin,
  withholdLdapSecrets
} = require('./src/keycloakLdapProviders.mjs');
const { gatewayAuthenticatorPath, compareAuthenticator } = require('./src/keycloakAuthStatus.mjs');
const { previewRunScope, verifyRunScopeReview, guardExecutionRunScope } = require('./src/runScopeContract.mjs');
const { acceptAtBoundary, prepareExecution, serializePersistedPayload } = require('./src/executionAcceptance.mjs');

/**
 * Focused (scoped) execution, server side only (C3B-2). A fixed constant, deliberately not read
 * from the environment or a request. A focused scope also needs a server-issued review token
 * (src/executionAcceptance.mjs) and is accepted only by the endpoints listed below.
 */
const FOCUSED_EXECUTION_ENABLED = true;
/**
 * The only endpoint label that may run a focused scope: Bootstrap (POST /api/bootstrap). Generate
 * Only, Simulation, Apply AAP Configuration, Component Run and Controller Apply are different
 * operations and keep answering 409 `scoped-execution-not-enabled`. Not configurable.
 */
const FOCUSED_EXECUTION_ENDPOINTS = ['bootstrap'];
const { createReviewTokenService } = require('./src/reviewToken.mjs');
const { createExecutionIdentityService, isValidGenerationIdentity } = require('./src/executionIdentity.mjs');
const {
  publicFingerprintDigestFromRecord
} = require('./src/bootstrapConfigIdentity.mjs');
// Generation identity for Without AAP playbook artifacts. The HMAC key is random
// per process and lives only in memory. A restart cannot re-authorize execution.
const executionIdentity = createExecutionIdentityService();
const {
  deriveTargetApi,
  enrollmentProbePaths,
  buildEnrollmentFacts
} = require('./src/acmEnrollment.mjs');
const {
  AapCleanupOperationStore,
  buildCleanupOperationKey,
  classifyCleanupDeleteStatus,
  formatCleanupOperationHistoryLine,
  summarizeCleanupResourceResults
} = require('./src/aapInstallCleanupLock.mjs');
const {
  AapInstallOperationStore,
  resolveInstallAapScope
} = require('./src/aapInstallDuplicateGuard.mjs');

/** Process-local Clean Reinstall cleanup locks (cluster+namespace+plan digest). */
const aapCleanupOperations = new AapCleanupOperationStore();
/** Process-local Install AAP locks (cluster+namespace) — blocks overlapping installs. */
const aapInstallOperations = new AapInstallOperationStore();

process.env.NODE_OPTIONS = '--max-old-space-size=256';

const app = express();
const port = Number(process.env.PORT) || 8080;

const workRoot = String(process.env.ADO_PREFLIGHT_WORK_ROOT || '/workspace').trim() || '/workspace';
const collectionDir = '/opt/ado-collections';

/** Last Review & Publish candidate built from Preflight-generated output (not Cursor staging). */
let publicationCandidate = null;

/**
 * Continuity record across Generate Only → Review → Publish → Sync → Apply.
 * Fingerprint detects silent content drift; Contoller apply refuses stale artifacts.
 * Persisted under /workspace so a flagged container restart can resume Apply.
 */
let generationArtifact = null;
const GENERATION_ARTIFACT_PATH = path.join(workRoot, '.ado-generation-artifact.json');

function persistGenerationArtifact() {
  try {
    if (!generationArtifact) {
      if (fs.existsSync(GENERATION_ARTIFACT_PATH)) fs.unlinkSync(GENERATION_ARTIFACT_PATH);
      return;
    }
    fs.writeFileSync(
      GENERATION_ARTIFACT_PATH,
      `${JSON.stringify(generationArtifact, null, 2)}\n`,
      { mode: 0o600 }
    );
  } catch (err) {
    event(`Warning: could not persist generation artifact: ${err.message}`);
  }
}

function loadGenerationArtifactFromDisk() {
  try {
    if (!fs.existsSync(GENERATION_ARTIFACT_PATH)) return;
    const parsed = JSON.parse(fs.readFileSync(GENERATION_ARTIFACT_PATH, 'utf8'));
    if (parsed && parsed.id && parsed.fingerprint) {
      generationArtifact = parsed;
      event(
        `Restored generation artifact id=${generationArtifact.id} `
        + `fingerprint=${String(generationArtifact.fingerprint).slice(0, 12)}…`
      );
    }
  } catch (err) {
    event(`Warning: could not restore generation artifact: ${err.message}`);
  }
}

function setGenerationArtifact(next) {
  generationArtifact = next;
  persistGenerationArtifact();
}

/**
 * Browser interactive shell removed (Phase 1 security hardening).
 * No environment-variable override restores unrestricted browser shell access.
 * Operators use podman exec / oc exec under their own infrastructure permissions.
 */
function terminalFallbackHelp(repoDir) {
  const podName = process.env.HOSTNAME || '<pod-or-container-name>';
  return [
    'Browser Pod Terminal is not available in Preflight.',
    'Use your infrastructure shell instead:',
    '',
    'Podman/local container:',
    `  podman exec -it ${podName} /bin/bash`,
    '',
    'OpenShift/Kubernetes pod:',
    `  oc rsh pod/${podName}`,
    `  oc exec -it pod/${podName} -- /bin/bash`,
    '',
    'Useful paths:',
    `  ${repoDir}`,
    '  /workspace/collections',
    '  /opt/ado-collections'
  ];
}

function getTerminalStatus(repoDir = path.join(workRoot, 'bootstrap-sample')) {
  return {
    available: false,
    reason: 'Browser interactive shell was removed. Use podman exec or oc exec for administrative shell access.',
    cwd: workRoot,
    podName: process.env.HOSTNAME || 'unknown',
    fallback: terminalFallbackHelp(repoDir)
  };
}

function attachTerminalWebSocket(ws) {
  try {
    ws.close(4403, 'Terminal disabled');
  } catch {
    // ignore
  }
  return null;
}

function hasAnsiblePlatformCollection() {
  try {
    return fs.readdirSync(collectionDir).some(f => /^ansible-platform-.*\.tar\.gz$/.test(f));
  } catch {
    return false;
  }
}
const uiDir = path.join(__dirname, 'dist');
const packageJson = require('./package.json');

const openshiftApps = [
  'aap', 'acs', 'acm', 'bookstack', 'cert_manager', 'console', 'devspaces', 'dev_hub',
  'dirsrv', 'eck', 'gitops', 'gitlab', 'grafana', 'kafka', 'minio', 'mtv', 'netbox',
  'oadp', 'ocp_compliance', 'ocp_virtualization', 'openshift', 'pega', 'quay', 'rhbk',
  'zabbix'
];
const orphanOpenShiftPlaybookApps = [
  'gitlab_runner',
  'web_terminal',
  'ocp_descheduler'
];
const rhelApps = ['rhel', 'satellite', 'idm', 'aap', 'dirsrv', 'eck', 'gitlab', 'grafana', 'kafka', 'rhbk', 'compliance', 'stig', 'rhel_system_roles'];
const patchingApps = ['patching', 'satellite', 'idm'];
const awsApps = ['ec2_ami_copy'];
const provisionApps = ['aws_instance', 'openshift_virt'];
const satelliteApps = ['satellite'];
const APP_ROUTE_PREFIXES = {
  aap: 'aap-aap',
  grafana: 'grafana',
  zabbix: 'zabbix',
  rhbk: 'keycloak',
  gitlab: 'gitlab',
  bookstack: 'bookstack',
  netbox: 'netbox-netbox',
  quay: 'quay',
  minio: 'minio',
  devspaces: 'devspaces',
  eck: 'kibana',
  elastic: 'kibana',
  kafka: 'kafka',
  gitops: 'openshift-gitops-server-openshift-gitops',
  acs: 'central'
};

function deriveAppsDomainFromInfrastructure(domain) {
  const d = String(domain || '').trim().replace(/^\.+|\.+$/g, '');
  if (!d) return '';
  if (d.startsWith('apps.')) return d;
  return `apps.${d}`;
}

function applyDerivedAppsDomain(data) {
  if (!data.openshift) data.openshift = {};
  if (data.openshift.apps_domain_manual === true) return data;
  const derived = deriveAppsDomainFromInfrastructure(data.domain);
  if (derived) data.openshift.apps_domain = derived;
  return data;
}

function resolveAppsDomain(data) {
  applyDerivedAppsDomain(data);
  const apps = String(data?.openshift?.apps_domain || '').trim().replace(/^\.+|\.+$/g, '');
  if (apps) return apps;
  return deriveAppsDomainFromInfrastructure(data?.domain);
}

function applyDerivedRouteHostnames(data) {
  const apps = resolveAppsDomain(data);
  if (!apps || !data.component_config) return data;
  for (const [component, prefix] of Object.entries(APP_ROUTE_PREFIXES)) {
    const row = data.component_config[component];
    if (!row || row.hostname_manual === true) continue;
    const derived = `${prefix}.${apps}`;
    row.hostname = derived;
    if (component === 'bookstack') row.route_host = derived;
    if (component === 'minio') {
      const ns = String(row.namespace || row.name_space || 'minio').trim() || 'minio';
      row.console_hostname = `minio-console-${ns}.${apps}`;
      row.api_hostname = `minio-api-${ns}.${apps}`;
    }
  }
  return data;
}

function derivedHostsForComponent(data, component, apps) {
  const out = {};
  const domain = String(apps || '').trim().replace(/^\.+|\.+$/g, '');
  if (!domain) return out;
  if (component === 'dev_hub') {
    const instance = String(data?.component_config?.dev_hub?.instance_name || 'devhub').trim() || 'devhub';
    out.hostname = `backstage-${instance}-rhdh.${domain}`;
    return out;
  }
  const prefix = APP_ROUTE_PREFIXES[component];
  if (prefix) out.hostname = `${prefix}.${domain}`;
  if (component === 'bookstack' && out.hostname) out.route_host = out.hostname;
  if (component === 'minio') {
    const row = data?.component_config?.minio || {};
    const ns = String(row.namespace || row.name_space || 'minio').trim() || 'minio';
    out.console_hostname = `minio-console-${ns}.${domain}`;
    out.api_hostname = `minio-api-${ns}.${domain}`;
  }
  return out;
}

function stampDerivedManualFlags(data) {
  if (!data.openshift) data.openshift = {};
  const derivedApps = deriveAppsDomainFromInfrastructure(data.domain);
  const currentApps = String(data.openshift.apps_domain || '').trim().replace(/^\.+|\.+$/g, '');
  if (
    data.openshift.apps_domain_manual !== true
    && derivedApps
    && currentApps
    && currentApps !== derivedApps
  ) {
    data.openshift.apps_domain_manual = true;
  }
  if (!data.component_config) return data;
  const apps = currentApps || derivedApps;
  Object.keys(data.component_config).forEach(component => {
    const row = data.component_config[component];
    if (!row || typeof row !== 'object' || row.hostname_manual === true) return;
    const derived = derivedHostsForComponent(data, component, apps);
    const custom = Object.entries(derived).some(([key, value]) => {
      const have = String(row[key] || '').trim();
      return have && have !== value;
    });
    if (custom) row.hostname_manual = true;
  });
  return data;
}
const AAP_VERSION_NUMBER = {
  '2.4': '24',
  '2.5': '25',
  '2.6': '26',
  '2.7': '27',
  '24': '24',
  '25': '25',
  '26': '26',
  '27': '27'
};
const AAP_VERSION_DOTTED = {
  '24': '2.4',
  '25': '2.5',
  '26': '2.6',
  '27': '2.7',
  '2.4': '2.4',
  '2.5': '2.5',
  '2.6': '2.6',
  '2.7': '2.7'
};

function aapVersionNumber(raw, fallback = '27') {
  return AAP_VERSION_NUMBER[String(raw || '').trim()] || fallback;
}

function aapDottedVersion(raw, fallback = '2.7') {
  return AAP_VERSION_DOTTED[String(raw || '').trim()] || fallback;
}

function attachAapLicenseRequested(data) {
  if (data?.pre_installs?.install_aap === true) return false;
  return data?.pre_installs?.attach_aap_license === true
    || data?.pre_installs?.aap?.license_only === true
    || data?.component_config?.aap?.license_only === true;
}

function installAapFullRequested(data) {
  return data?.pre_installs?.install_aap === true;
}

function dedicatedHubPostgresRequested(data) {
  return (data?.component_options?.aap || []).includes('dedicated_hub_postgres');
}

function installAapTarget(data) {
  const raw = String(
    data?.pre_installs?.aap?.install_target
    || data?.component_config?.aap?.install_target
    || 'openshift'
  ).trim().toLowerCase();
  return raw === 'rhel' ? 'rhel' : 'openshift';
}

/** Operator Install AAP or license attach — both keep AAP component_config. */
function installAapOrLicenseRequested(data) {
  return installAapFullRequested(data) || attachAapLicenseRequested(data);
}

/** Operator Install AAP only — never license-only or sticky install_during_bootstrap. */
function installAapRequested(data) {
  return installAapFullRequested(data);
}

function aapAppExplicitlySelected(data) {
  const apps = data?.component_apps || {};
  return ['openshift', 'rhel'].some(
    group => Array.isArray(apps[group]) && apps[group].includes('aap')
  );
}

function stripAutoSelectedAapComponent(data) {
  if (aapAppExplicitlySelected(data)) return data;
  if (Array.isArray(data.components)) {
    data.components = data.components.filter(component => component !== 'aap');
  }
  if (Array.isArray(data.selected_component_apps)) {
    data.selected_component_apps = data.selected_component_apps.filter(component => component !== 'aap');
  }
  if (data.component === 'aap') {
    if (Array.isArray(data.components) && data.components.length > 0) {
      data.component = data.components.includes('all') ? 'all' : data.components[0];
    } else {
      delete data.component;
    }
  }
  if (!Array.isArray(data.components) || data.components.length === 0) {
    data.platform = [];
  }
  return data;
}

function normalizeOpenShiftApiHost(raw) {
  let host = String(raw || '').trim();
  if (!host) return '';
  if (!/^https?:\/\//i.test(host)) host = `https://${host}`;
  return host.replace(/\/+$/, '');
}

function parseOpenShiftStorageClasses(body) {
  const items = Array.isArray(body?.items) ? body.items : [];
  return items
    .map(item => {
      const name = String(item?.metadata?.name || '').trim();
      const annotations = item?.metadata?.annotations || {};
      const isDefault = String(
        annotations['storageclass.kubernetes.io/is-default-class'] || ''
      ).toLowerCase() === 'true';
      const mountOptions = Array.isArray(item?.mountOptions)
        ? item.mountOptions.map((entry) => String(entry || '').trim()).filter(Boolean)
        : [];
      return {
        name,
        default: isDefault,
        provisioner: String(item?.provisioner || ''),
        reclaimPolicy: String(item?.reclaimPolicy || ''),
        volumeBindingMode: String(item?.volumeBindingMode || ''),
        mountOptions
      };
    })
    .filter(item => item.name)
    .sort((left, right) => {
      if (left.default !== right.default) return left.default ? -1 : 1;
      return left.name.localeCompare(right.name);
    });
}

/**
 * Nondestructive RWX evidence from already-Bound PVCs (no provisioning).
 * Used by Install AAP Hub file-storage verification.
 */
function parseBoundRwxPvcEvidence(body) {
  const items = Array.isArray(body?.items) ? body.items : [];
  return items
    .map((item) => {
      const storageClassName = String(
        item?.spec?.storageClassName || item?.spec?.storageClass || ''
      ).trim();
      const phase = String(item?.status?.phase || '').trim();
      const accessModes = Array.isArray(item?.status?.accessModes)
        ? item.status.accessModes.map((m) => String(m || '').trim()).filter(Boolean)
        : (Array.isArray(item?.spec?.accessModes)
          ? item.spec.accessModes.map((m) => String(m || '').trim()).filter(Boolean)
          : []);
      return { storageClassName, phase, accessModes };
    })
    .filter((item) => (
      item.storageClassName
      && item.phase === 'Bound'
      && item.accessModes.includes('ReadWriteMany')
    ));
}

/** Package names already covered by full ADO OpenShift Applications components. */
const ADO_OWNED_OPERATOR_PACKAGES = new Set([
  'ansible-automation-platform-operator',
  'rhacs-operator',
  'advanced-cluster-management',
  'openshift-cert-manager-operator',
  'devspaces',
  'gitlab-operator-kubernetes',
  'openshift-gitops-operator',
  'grafana-operator',
  'confluent-for-kubernetes',
  'elasticsearch-eck-operator-certified',
  'redhat-oadp-operator',
  'quay-operator',
  'rhdh',
  'rhbk-operator',
  'compliance-operator',
  'web-terminal',
  'kubevirt-hyperconverged',
  'cluster-kube-descheduler-operator'
]);

function parseOpenShiftPackageManifests(body) {
  const items = Array.isArray(body?.items) ? body.items : [];
  const byName = new Map();
  for (const item of items) {
    const name = String(item?.metadata?.name || item?.status?.packageName || '').trim();
    if (!name) continue;
    if (ADO_OWNED_OPERATOR_PACKAGES.has(name)) continue;
    const status = item?.status || {};
    const channel = String(status.defaultChannel || '').trim();
    const source = String(status.catalogSource || '').trim();
    const sourceNamespace = String(status.catalogSourceNamespace || '').trim();
    const displayName = String(
      status.channels?.find?.(ch => ch?.name === channel)?.currentCSVDesc?.displayName
      || status.provider?.name
      || name
    ).trim();
    const existing = byName.get(name);
    // Prefer redhat-operators / certified-operators when duplicates exist across catalogs.
    const preferSource = /^(redhat-operators|certified-operators|community-operators|redhat-marketplace)$/i;
    if (
      !existing
      || (preferSource.test(source) && !preferSource.test(existing.source))
    ) {
      byName.set(name, {
        name,
        displayName: displayName || name,
        channel,
        source,
        sourceNamespace,
        adoOwned: false
      });
    }
  }
  return [...byName.values()].sort((left, right) => left.name.localeCompare(right.name));
}

function isKubernetesName(value) {
  return /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(String(value || ''))
    && String(value).length <= 253;
}

function decodeSecretData(data, key) {
  const raw = data && data[key];
  if (!raw || typeof raw !== 'string') return '';
  return Buffer.from(raw, 'base64').toString('utf8').replace(/^Bearer\s+/i, '').trim();
}

function prometheusUrlFromRoute(route) {
  const host = String(route?.spec?.host || '').trim();
  if (!host) return '';
  return `https://${host}`;
}

/** True when a TokenRequest is usable in generated vault vars, not a short-lived mint. */
function tokenIsLongLived(expirationTimestamp) {
  if (!expirationTimestamp) return true;
  const expires = Date.parse(expirationTimestamp);
  if (!Number.isFinite(expires)) return true;
  return expires - Date.now() > 30 * 24 * 60 * 60 * 1000;
}

function openshiftApiGetJson(apiHost, token, apiPath, skipTls, options = {}) {
  const base = normalizeOpenShiftApiHost(apiHost);
  if (!base) {
    return Promise.reject(new Error('OpenShift API host is required'));
  }
  const maxBytes = Number(options.maxBytes) > 0 ? Number(options.maxBytes) : 2000000;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 15000;
  const url = new URL(apiPath, `${base}/`);
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || (url.protocol === 'http:' ? 80 : 443),
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json'
        },
        rejectUnauthorized: !skipTls,
        timeout: timeoutMs
      },
      res => {
        let payload = '';
        res.on('data', chunk => {
          payload += chunk;
          if (payload.length > maxBytes) {
            req.destroy();
            reject(new Error('OpenShift response too large'));
          }
        });
        res.on('end', () => {
          if (res.statusCode === 401 || res.statusCode === 403) {
            reject(new Error('OpenShift token was rejected. Check the token and RBAC.'));
            return;
          }
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`OpenShift API returned HTTP ${res.statusCode}`));
            return;
          }
          try {
            resolve(JSON.parse(payload));
          } catch {
            reject(new Error('OpenShift API returned non-JSON'));
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('OpenShift API timed out'));
    });
    req.on('error', err => {
      reject(new Error(`OpenShift API request failed: ${err.message}`));
    });
    req.end();
  });
}

function openshiftApiSendJson(apiHost, token, apiPath, skipTls, options = {}) {
  const base = normalizeOpenShiftApiHost(apiHost);
  if (!base) {
    return Promise.reject(new Error('OpenShift API host is required'));
  }
  const method = options.method || 'GET';
  const payload = options.body == null ? null : JSON.stringify(options.body);
  const maxBytes = Number(options.maxBytes) > 0 ? Number(options.maxBytes) : 2000000;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 15000;
  const url = new URL(apiPath, `${base}/`);
  return new Promise((resolve, reject) => {
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json'
    };
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = https.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || (url.protocol === 'http:' ? 80 : 443),
        path: `${url.pathname}${url.search}`,
        method,
        headers,
        rejectUnauthorized: !skipTls,
        timeout: timeoutMs
      },
      res => {
        let raw = '';
        res.on('data', chunk => {
          raw += chunk;
          if (raw.length > maxBytes) {
            req.destroy();
            reject(new Error('OpenShift response too large'));
          }
        });
        res.on('end', () => {
          let body = null;
          if (raw) {
            try {
              body = JSON.parse(raw);
            } catch {
              body = null;
            }
          }
          resolve({ statusCode: res.statusCode, body });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('OpenShift API timed out'));
    });
    req.on('error', err => {
      reject(new Error(`OpenShift API request failed: ${err.message}`));
    });
    if (payload) req.write(payload);
    req.end();
  });
}

async function lookupPrometheusBearerToken(apiHost, token, skipTls, namespace) {
  const secretPath = `/api/v1/namespaces/${namespace}/secrets/grafana-prometheus-sa-token`;
  const existing = await openshiftApiSendJson(apiHost, token, secretPath, skipTls);
  if (existing.statusCode === 401 || existing.statusCode === 403) {
    throw new Error('OpenShift token was rejected. Check the token and RBAC.');
  }
  if (existing.statusCode >= 200 && existing.statusCode < 300) {
    const decoded = decodeSecretData(existing.body?.data, 'token');
    if (decoded) {
      return {
        bearerToken: decoded,
        bearerSource: 'grafana-prometheus-sa-token',
        tokenNote: ''
      };
    }
  }

  const candidates = ['grafana-prometheus-sa', 'prometheus-k8s'];
  for (const serviceAccount of candidates) {
    const minted = await openshiftApiSendJson(
      apiHost,
      token,
      `/api/v1/namespaces/${namespace}/serviceaccounts/${serviceAccount}/token`,
      skipTls,
      {
        method: 'POST',
        body: {
          apiVersion: 'authentication.k8s.io/v1',
          kind: 'TokenRequest',
          spec: { expirationSeconds: 31536000 }
        }
      }
    );
    if (minted.statusCode === 401 || minted.statusCode === 403) {
      throw new Error('OpenShift token was rejected. Check the token and RBAC.');
    }
    if (minted.statusCode === 404 || minted.statusCode === 400) continue;
    if (minted.statusCode < 200 || minted.statusCode >= 300) continue;
    const mintedToken = String(minted.body?.status?.token || '').trim();
    if (!mintedToken) continue;
    if (!tokenIsLongLived(minted.body?.status?.expirationTimestamp)) {
      return {
        bearerToken: '',
        bearerSource: '',
        tokenNote: `Cluster issued a short-lived token for ${serviceAccount}. Leave Bearer token empty so the datasource job creates grafana-prometheus-sa-token.`
      };
    }
    return {
      bearerToken: mintedToken,
      bearerSource: serviceAccount,
      tokenNote: ''
    };
  }

  return {
    bearerToken: '',
    bearerSource: '',
    tokenNote: `No Prometheus bearer token found in ${namespace}. Leave Bearer token empty so the datasource job creates grafana-prometheus-sa-token.`
  };
}

const openshiftOptionApps = {
  admin_htpasswd: 'admin_htpasswd',
  console_banner: 'console_banner',
  ldap_auth: 'openshift_ldap_auth',
  oauth_rhbk: 'openshift_oauth_rhbk',
  discover_routes_print: 'openshift_discover_routes_print',
  update_pull_secret: 'openshift_update_pull_secret',
  integrated_image_registry: 'integrated_image_registry'
};

function pushAlternateRouteApps(data, out) {
  const options = data.component_options?.openshift || [];
  if (!options.includes('alternate_routes') && !options.includes('discover_routes_alt')) {
    return;
  }
  const alt = data.openshift?.alternate_routes || {};
  const legacy = options.includes('discover_routes_alt') && !options.includes('alternate_routes');
  if (legacy || alt.print_alt_routes !== false) {
    out.push('openshift_print_alt_routes');
  }
  if (legacy || alt.add_alt_routes) {
    out.push('openshift_add_alt_routes');
  }
  if (alt.add_ingress_with_route) {
    out.push('openshift_add_ingress_with_route');
  }
}
const rhbkOptionApps = {
  standalone: 'rhbk_standalone',
  realm: 'rhbk_realm',
  client: 'rhbk_client',
  idp: 'rhbk_idp',
  federation: 'rhbk_federation',
  group_mapper: 'rhbk_mapper',
  client_scopes: 'rhbk_client_scopes',
  client_mappers: 'rhbk_client_mappers'
};
const gitlabOptionApps = {
  standalone: 'gitlab_standalone'
};
const grafanaOptionApps = {
  install: 'grafana',
  standalone: 'grafana_standalone',
  oidc: 'grafana_oidc',
  email: 'grafana_email',
  datasources: 'grafana_datasources',
  folders: 'grafana_folders',
  dashboards: 'grafana_dashboards',
  alerts: 'grafana_alerts',
  alternate_route: 'grafana_alternate_route'
};
const quayOptionApps = { oidc: 'quay_oidc' };
const minioOptionApps = { oidc: 'minio_oidc' };
const devHubOptionApps = { oidc: 'dev_hub_oidc' };
const bookstackOptionApps = { oidc: 'bookstack_oidc' };
const netboxOptionApps = { oidc: 'netbox_oidc' };
const zabbixOptionApps = { saml: 'zabbix_saml' };
const DEFAULT_HUB_EE_IMAGE_NAME = 'ado-ee';

app.use(express.json({ limit: '100mb' }));
// A request body that is not valid JSON. The default handler answers with an HTML page
// that quotes the text around the syntax error and a stack trace. That text is whatever
// the caller sent, which can be a pull secret or token. Say only what is wrong.
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') {
    event(`Rejected a request to ${String(req.path || '').slice(0, 80)}: the body is not valid JSON.`);
    res.status(400).json({ valid: false, errors: ['The request body is not valid JSON.'], warnings: [] });
    return;
  }
  next(err);
});

// S3a authentication foundation — APIs + session attach only.
// Default-deny for all other routes is S3b (cancelled; not enabled).
const preflightAuthService = createAuthService({
  env: process.env,
  workRoot
});
app.use(createAttachAuth(preflightAuthService));
app.use('/api/auth', createAuthRouter(preflightAuthService));
// C2 scoped credential protection — bind/verify/change; no general UI login.
const credentialProtectionService = createCredentialProtectionService({
  env: process.env,
  workRoot,
  authRoot: preflightAuthService.store.root
});
app.use('/api/credential-protection', createCredentialProtectionRouter(credentialProtectionService));
// Do not log setup tokens or password hashes. Path only for operator diagnostics.
process.stdout.write(
  '[auth] S3a /api/auth (dormant login) + C2 /api/credential-protection mounted; no application default-deny\n'
);

app.use(express.static(uiDir));
app.use('/examples', express.static(path.join(__dirname, 'examples')));
// Small Dev Spaces sample icon (bundled; not the full marketing PNG)
app.get('/ado-sample-icon.png', (req, res) => {
  const candidates = [
    path.join(__dirname, 'ado-sample-icon.png'),
    path.join(__dirname, 'public', 'ado-sample-icon.png'),
    path.join(uiDir, 'ado-sample-icon.png')
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return res.sendFile(p);
  }
  return res.status(404).type('text/plain').send('ado-sample-icon.png not found');
});

let latestLog = '';
let latestEvents = '';
let bootstrapRunning = false;
let bootstrapEpoch = 0;
let localComponentContext = null;
/** Authoritative execution mode from the last accepted Bootstrap or an explicit mode switch. */
let authoritativeAapEnabled = null;
/** Latest accepted execution-mode notify sequence from this browser session's client. */
let executionModeNotifySeq = 0;
/** Idle console snapshot taken when a new admission starts. Restored only if admission is rejected. */
let admissionIdleSnapshot = null;
let admissionAccepted = false;
let bootstrapStartedAt = null;
let deployOpenshiftRunning = false;
let latestDeployLog = '';
let latestDeployEvents = '';
let latestDeployResult = null;
let activeRunChild = null;
let latestDebug = {
  repoDir: '',
  preflightPath: '',
  extraVarsPath: '',
  normalizedPayload: null,
  selectedComponents: '',
  selectedComponentApps: [],
  result: null,
  runSnapshot: null,
  generationIdentity: null
};

function capText(value, maxLength) {
  if (value.length > maxLength) {
    return value.slice(-maxLength);
  }
  return value;
}

/** Attach non-secret run correlation fields to a Bootstrap result object. */
function withRunCorrelation(result) {
  const snap = latestDebug.runSnapshot || {};
  const fingerprint = result.fingerprint || snap.fingerprint || null;
  return {
    ...result,
    runId: result.runId || snap.runId || null,
    fingerprintDigest: publicFingerprintDigestFromRecord({
      fingerprint,
      fingerprintDigest: result.fingerprintDigest || snap.fingerprintDigest || null
    }),
    fingerprint
  };
}

function sanitizePublicRunRecord(record) {
  if (!record || typeof record !== 'object') return record;
  const next = { ...record };
  delete next.generationIdentity;
  next.fingerprintDigest = publicFingerprintDigestFromRecord(next);
  return next;
}

let historyRoot = null;
let historyStorePromise = null;
/** Last finished Bootstrap runId — playbook executions nest under it when possible. */
let lastBootstrapHistoryRunId = null;

function getHistoryStore() {
  if (!historyStorePromise) {
    historyStorePromise = import('./src/runHistoryStore.mjs');
  }
  return historyStorePromise;
}

function ensureHistoryRoot() {
  if (historyRoot) return Promise.resolve(historyRoot);
  return getHistoryStore().then((m) => {
    historyRoot = m.resolveHistoryRoot({ workRoot });
    return historyRoot;
  });
}

/** Persist latest result + buffers to /workspace/runs and Run History (best-effort). */
function persistLatestResultToDisk() {
  const runId = latestDebug.runSnapshot?.runId || latestDebug.result?.runId;
  if (!runId || !latestDebug.result) return;
  Promise.all([getRunStore(), getHistoryStore()]).then(([m, h]) => {
    m.persistRunBuffers(workRoot, runId, { logs: latestLog, events: latestEvents });
    m.persistRunResult(workRoot, runId, h.redactResultStrings(latestDebug.result, redactLogText));
  }).catch(() => { /* best-effort */ });
  ensureHistoryRoot().then((root) => getHistoryStore().then((h) => {
    // No default: a result without a status is not evidence of success. The store maps it to
    // "interrupted" unless the exit code proves otherwise.
    const status = latestDebug.result.status || null;
    // Durable copy: string fields (error text, recaps) get the same redaction as the run log.
    const persistedResult = h.redactResultStrings(latestDebug.result, redactLogText);
    const snap = latestDebug.runSnapshot || {};
    const isPlaybook = snap.mode === 'playbooks' || snap.mode === 'components'
      || latestDebug.result.phase === 'components';
    if (isPlaybook && lastBootstrapHistoryRunId && lastBootstrapHistoryRunId !== runId) {
      h.historyFinishExecution(root, lastBootstrapHistoryRunId, runId, {
        status,
        result: persistedResult,
        logs: latestLog,
        events: latestEvents
      });
    } else {
      h.historyFinishRun(root, runId, {
        status,
        result: persistedResult,
        logs: latestLog,
        events: latestEvents,
        config: latestDebug.normalizedPayload || null,
        generatedPlaybooks: latestDebug.result.selectedComponentApps
          ? { selectedComponentApps: latestDebug.result.selectedComponentApps }
          : null
      });
      if (!isPlaybook) lastBootstrapHistoryRunId = runId;
    }
  })).catch(() => { /* best-effort */ });
}

function persistRunStartToDisk(snapshot) {
  if (!snapshot?.runId) return;
  getRunStore().then((m) => {
    m.persistRunStart(workRoot, snapshot);
    m.persistRunBuffers(workRoot, snapshot.runId, { logs: latestLog, events: latestEvents });
  }).catch(() => { /* best-effort */ });
  ensureHistoryRoot().then((root) => getHistoryStore().then((h) => {
    const isPlaybook = snapshot.mode === 'playbooks' || snapshot.mode === 'components';
    if (isPlaybook && lastBootstrapHistoryRunId) {
      h.historyStartExecution(root, lastBootstrapHistoryRunId, {
        executionId: snapshot.runId,
        runId: snapshot.runId,
        title: snapshot.title,
        steps: snapshot.selectedComponentApps || [],
        startedAt: snapshot.startedAt
      });
    } else {
      h.historyStartRun(root, {
        ...snapshot,
        kind: isPlaybook ? 'playbook' : 'bootstrap',
        config: latestDebug.normalizedPayload || null,
        data: latestDebug.normalizedPayload || null
      });
    }
  })).catch(() => { /* best-effort */ });
}

function redactLogText(text) {
  if (text == null) return text;
  return redactSecretsForLog(String(text))
    .replace(/("pullSecret"\s*:\s*")[^"]*(")/g, '$1[redacted]$2')
    .replace(/("sshKey"\s*:\s*")[^"]*(")/g, '$1[redacted]$2');
}

let runPersistTimer = null;
let runStoreModulePromise = null;

function getRunStore() {
  if (!runStoreModulePromise) {
    runStoreModulePromise = import('./src/bootstrapRunStore.mjs');
  }
  return runStoreModulePromise;
}

function scheduleRunPersist() {
  if (!liveBuffersOwnedByCurrentOperation({
    admissionHeld: bootstrapAdmissionHeld,
    bootstrapRunning
  })) {
    return;
  }
  const runId = latestDebug.runSnapshot?.runId;
  if (!runId) return;
  if (runPersistTimer) return;
  runPersistTimer = setTimeout(() => {
    runPersistTimer = null;
    const id = latestDebug.runSnapshot?.runId;
    if (!id) return;
    getRunStore().then((m) => {
      m.persistRunBuffers(workRoot, id, { logs: latestLog, events: latestEvents });
    }).catch(() => { /* disk persist is best-effort */ });
    ensureHistoryRoot().then((root) => getHistoryStore().then((h) => {
      h.historyAppendBuffers(root, id, { logs: latestLog, events: latestEvents });
    })).catch(() => { /* best-effort */ });
  }, 1500);
}

function event(msg) {
  const line = redactLogText(`[${new Date().toISOString()}] ${msg}\n`);
  latestEvents += line;
  latestEvents = capText(latestEvents, 200000);
  process.stdout.write(line);
  scheduleRunPersist();
}

function append(msg) {
  const safe = redactLogText(msg);
  latestLog += safe;
  latestLog = capText(latestLog, 500000);
  process.stdout.write(safe);
  scheduleRunPersist();
}

function deployEvent(msg) {
  const line = redactLogText(`[${new Date().toISOString()}] ${msg}\n`);
  latestDeployEvents += line;
  latestDeployEvents = capText(latestDeployEvents, 200000);
  process.stdout.write(`[deploy] ${line}`);
}

function appendDeploy(msg) {
  const safe = redactLogText(msg);
  latestDeployLog += safe;
  latestDeployLog = capText(latestDeployLog, 500000);
  process.stdout.write(safe);
}

function deployOpenshiftEnabled() {
  return process.env.ADO_PREFLIGHT_DEPLOY_OPENSHIFT_ENABLED !== 'false';
}

function resolveOpenshiftDeployEnv(data) {
  const openshift = data?.openshift || {};
  const apiHost = String(openshift.api_host || openshift.apiHost || '').trim();
  const token = String(openshift.token || '').trim();
  const appsDomain = String(openshift.apps_domain || openshift.appsDomain || '').trim();
  const namespace = String(
    openshift.preflight_namespace
    || openshift.deploy_namespace
    || process.env.ADO_PREFLIGHT_DEPLOY_NAMESPACE
    || 'ado-portal'
  ).trim();
  const routeHost = String(openshift.preflight_route_host || openshift.route_host || '').trim();
  const skipBuild = data?.deploy?.skip_build === true
    || process.env.ADO_PREFLIGHT_DEPLOY_SKIP_BUILD === 'true';
  const image = String(data?.deploy?.image || process.env.ADO_PREFLIGHT_DEPLOY_IMAGE || '').trim();
  const terminalEnabled = data?.deploy?.terminal_enabled !== false;

  if (!apiHost || !token) {
    throw new Error('OpenShift API host and token are required (OpenShift section of the form).');
  }

  return {
    OPENSHIFT_API: apiHost,
    OPENSHIFT_TOKEN: token,
    OPENSHIFT_APPS_DOMAIN: appsDomain,
    NAMESPACE: namespace,
    ROUTE_HOST: routeHost,
    SKIP_BUILD: skipBuild ? '1' : '0',
    IMAGE: image,
    ADO_PREFLIGHT_TERMINAL_ENABLED: terminalEnabled ? 'true' : 'false',
    ADO_PREFLIGHT_DEPLOY_OPENSHIFT_ENABLED: 'true'
  };
}

async function runOpenshiftDeploy(data) {
  const deployEnv = resolveOpenshiftDeployEnv(data);
  const deployScript = path.join(__dirname, 'deploy', 'deploy.sh');

  if (!fs.existsSync(deployScript)) {
    throw new Error(`Deploy script missing: ${deployScript}`);
  }

  deployEvent('OpenShift deploy started');
  appendDeploy('=== ADO Preflight — Deploy to OpenShift ===\n\n');

  await new Promise((resolve, reject) => {
    const child = spawn('bash', [deployScript], {
      cwd: __dirname,
      env: { ...process.env, ...deployEnv },
      stdio: ['ignore', 'pipe', 'pipe']
    });

    child.stdout.on('data', chunk => appendDeploy(chunk.toString()));
    child.stderr.on('data', chunk => appendDeploy(chunk.toString()));

    child.on('error', err => reject(err));
    child.on('close', code => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`deploy.sh exited ${code}`));
      }
    });
  });
}

function readTextFile(filePath, fallback = '') {
  try {
    if (filePath && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      return fs.readFileSync(filePath, 'utf8');
    }
  } catch (err) {
    return `Unable to read ${filePath}: ${err.message}\n`;
  }

  return fallback;
}

function walkFiles(root, options = {}) {
  const maxEntries = options.maxEntries || 500;
  const maxDepth = options.maxDepth || 5;
  const ignored = new Set(options.ignored || ['.git', 'node_modules', 'collections']);
  const rows = [];

  function walk(current, depth) {
    if (rows.length >= maxEntries || depth > maxDepth || !fs.existsSync(current)) return;

    let entries = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true })
        .filter(entry => !ignored.has(entry.name))
        .sort((a, b) => a.name.localeCompare(b.name));
    } catch (err) {
      rows.push(`${'  '.repeat(depth)}[unreadable] ${current}: ${err.message}`);
      return;
    }

    for (const entry of entries) {
      if (rows.length >= maxEntries) break;
      const fullPath = path.join(current, entry.name);
      const relativePath = path.relative(root, fullPath) || entry.name;
      rows.push(`${entry.isDirectory() ? 'd' : '-'} ${relativePath}`);

      if (entry.isDirectory()) {
        walk(fullPath, depth + 1);
      }
    }
  }

  walk(root, 0);

  if (rows.length >= maxEntries) {
    rows.push(`... truncated at ${maxEntries} entries`);
  }

  return rows;
}

function listGeneratedConfigFiles(repoDir) {
  const roots = [
    path.join(repoDir, 'configs'),
    path.join(repoDir, 'playbooks'),
    path.join(repoDir, 'group_vars')
  ];
  const files = [];

  for (const root of roots) {
    for (const row of walkFiles(root, { maxEntries: 300, maxDepth: 8, ignored: ['.git'] })) {
      if (row.startsWith('- ')) {
        const relativeToRoot = row.slice(2);
        files.push(path.join(root, relativeToRoot));
      }
    }
  }

  return files.filter(filePath => /\.(yml|yaml|json|cfg|ini)$/.test(filePath));
}

function buildDebugPayload(kind) {
  const repoDir = latestDebug.repoDir || path.join(workRoot, 'bootstrap-sample');
  const tabGuide = [
    '=== ADO Bootstrap Console — debug tabs ===',
    '',
    'Events        Bootstrap server timeline for this run (not K8s pod events).',
    'Summary       Paths, selected components, result object, log sizes.',
    'Preflight JSON  Normalized JSON on disk (ado-preflight-<env>.json) → -e preflight_json=…',
    'Extra Vars    Debug snapshot (ado-extra-vars.json); not full ansible -e list.',
    'Repo Tree     Local git clone on the pod (/workspace/bootstrap-sample), not GitLab remote.',
    'Generated Configs  configs/, playbooks/, group_vars/ contents from this run.',
    'Runtime       Preflight container/image info (not bootstrap duration).',
    'Terminal Help Browser shell in pod (or oc/podman fallback when disabled).',
    ''
  ].join('\n');

  if (kind === 'summary') {
    return `${tabGuide}${JSON.stringify({
      repoDir,
      preflightPath: latestDebug.preflightPath,
      extraVarsPath: latestDebug.extraVarsPath,
      selectedComponents: latestDebug.selectedComponents,
      selectedComponentApps: latestDebug.selectedComponentApps,
      result: latestDebug.result,
      logBytes: latestLog.length,
      eventBytes: latestEvents.length
    }, null, 2)}`;
  }

  if (kind === 'preflight') {
    const header = [
      '# Preflight JSON — written to the bootstrap clone; passed to Ansible as preflight_json.',
      `# Path: ${latestDebug.preflightPath || path.join(repoDir, 'ado-preflight-<env>.json')}`,
      '# Display is redacted; on-disk file retains secrets needed for vault encrypt.',
      latestDebug.runSnapshot?.runId
        ? `# Run ID: ${latestDebug.runSnapshot.runId}`
        : '# Run ID: (none)',
      latestDebug.runSnapshot?.fingerprintDigest
        ? `# Config fingerprint: ${latestDebug.runSnapshot.fingerprintDigest}`
        : '# Config fingerprint: (none)',
      ''
    ].join('\n');
    const text = readTextFile(latestDebug.preflightPath);
    if (text) {
      try {
        return `${header}${JSON.stringify(redactSecrets(JSON.parse(text)), null, 2)}`;
      } catch (err) {
        return `${header}# ERROR parsing on-disk preflight JSON: ${err.message}\n`;
      }
    }
    if (latestDebug.normalizedPayload && typeof latestDebug.normalizedPayload === 'object') {
      return `${header}${JSON.stringify(redactSecrets(latestDebug.normalizedPayload), null, 2)}`;
    }
    return [
      header,
      'No preflight JSON is available for this server session.',
      'This is not evidence that Ansible received {}.',
      'Typical causes: Bootstrap has not been accepted yet, the preflight file was not written,',
      'or the Preflight Init server restarted and cleared in-memory run state.',
      latestDebug.runSnapshot?.runId
        ? `Last known run ID: ${latestDebug.runSnapshot.runId}`
        : 'No active run ID on this server.',
      'Re-run Bootstrap after fixing configuration; correlate with run ID and fingerprintDigest.',
      ''
    ].join('\n');
  }

  if (kind === 'extra-vars') {
    const header = [
      '# Extra Vars — debug snapshot only (ado-extra-vars.json).',
      '# Derived flags for troubleshooting; see Logs for full ansible-playbook -e extras.',
      `# Path: ${latestDebug.extraVarsPath || path.join(repoDir, 'ado-extra-vars.json')}`,
      ''
    ].join('\n');
    const text = readTextFile(latestDebug.extraVarsPath, 'ado-extra-vars.json has not been written yet.\n');
    try {
      return `${header}${JSON.stringify(redactSecrets(JSON.parse(text)), null, 2)}`;
    } catch (err) {
      return `${header}${text}`;
    }
  }

  if (kind === 'tree') {
    if (!fs.existsSync(repoDir)) {
      return `${tabGuide}Generated repository does not exist yet: ${repoDir}\n`;
    }

    return `${tabGuide}# Local clone on pod (not GitLab remote until git push)\nRepository: ${repoDir}\n\n${walkFiles(repoDir, { maxEntries: 700, maxDepth: 8 }).join('\n')}`;
  }

  if (kind === 'configs') {
    if (!fs.existsSync(repoDir)) {
      return `${tabGuide}Generated repository does not exist yet: ${repoDir}\n`;
    }

    const files = listGeneratedConfigFiles(repoDir).slice(0, 80);
    if (files.length === 0) {
      return `${tabGuide}No generated config files found under ${repoDir}/configs, playbooks, or group_vars yet.\n`;
    }

    return `${tabGuide}${files.map(filePath => {
      const rel = path.relative(repoDir, filePath);
      const body = readTextFile(filePath).slice(0, 12000);
      return `===== ${rel} =====\n${body}`;
    }).join('\n\n')}`;
  }

  if (kind === 'runtime') {
    const header = [
      '# Runtime — preflight container/pod environment (image, paths, collections).',
      '# Bootstrap duration and pass/fail: status banner above and Logs recap (Runtime: …).',
      ''
    ].join('\n');
    return `${header}${JSON.stringify({
      uiVersion: process.env.ADO_PREFLIGHT_UI_VERSION || packageJson.version || 'unknown',
      image: process.env.ADO_PREFLIGHT_UI_IMAGE || process.env.IMAGE_NAME || 'ado-preflight-ui',
      imageTag: process.env.ADO_PREFLIGHT_UI_IMAGE_TAG || process.env.IMAGE_TAG || packageJson.version || 'latest',
      podName: process.env.HOSTNAME || 'unknown',
      nodeVersion: process.version,
      cwd: process.cwd(),
      appRoot: __dirname,
      workRoot,
      collectionDir,
      ansibleCollectionsPath: '/workspace/collections:/usr/share/ansible/collections',
      environment: {
        ADO_COLLECTION_ROOT: process.env.ADO_COLLECTION_ROOT || '',
        ADO_COLLECTION_ARCHIVE: process.env.ADO_COLLECTION_ARCHIVE || '',
        ADO_PREFLIGHT_UI_README: process.env.ADO_PREFLIGHT_UI_README || '',
        ADO_COLLECTION_README: process.env.ADO_COLLECTION_README || ''
      }
    }, null, 2)}`;
  }

  if (kind === 'terminal') {
    const status = getTerminalStatus(repoDir);
    const lines = [
      tabGuide,
      'Browser interactive Pod Terminal was removed from Preflight.',
      status.reason || '',
      '',
      `Working directory reference: ${status.cwd || workRoot}`,
      `Pod/container: ${status.podName || process.env.HOSTNAME || 'unknown'}`,
      '',
      'Administrative shell access (outside the browser):',
      '',
      ...terminalFallbackHelp(repoDir),
      ''
    ];
    return `${lines.join('\n')}\n`;
  }

  return `Unknown debug tab: ${kind}\n`;
}

function normalizeVerbosity(value) {
  const parsed = Number.parseInt(value, 10);

  if (Number.isNaN(parsed)) {
    return 0;
  }

  if (parsed < 0) {
    return 0;
  }

  if (parsed > 5) {
    return 5;
  }

  return parsed;
}

function normalizeNonNegativeInt(value, fallback = 0) {
  const parsed = Number.parseInt(value, 10);

  if (Number.isNaN(parsed) || parsed < 0) {
    return fallback;
  }

  return parsed;
}

function normalizeOrgScopedName(value, org, fallbackSuffix) {
  const prefix = String(org || 'ADO').trim() || 'ADO';
  const fallback = `${prefix}-${fallbackSuffix}`;
  const raw = String(value || fallback).trim() || fallback;
  const cleaned = raw.replace(/\s+/g, '-');

  return cleaned.startsWith(`${prefix}-`) ? cleaned : `${prefix}-${cleaned}`;
}

/** Container registry image names must be lowercase (Hub rejects ADO-ee). */
function normalizeHubImageName(value) {
  const raw = String(value || '').trim();
  if (!raw || raw === 'ADO-ee' || raw === 'ee') return DEFAULT_HUB_EE_IMAGE_NAME;
  return raw.toLowerCase().replace(/[^a-z0-9._-]/g, '-').replace(/^-+|-+$/g, '')
    || DEFAULT_HUB_EE_IMAGE_NAME;
}

function verbosityFlag(level) {
  const normalized = normalizeVerbosity(level);

  if (normalized <= 0) {
    return '';
  }

  return `-${'v'.repeat(normalized)}`;
}

function shellSingleQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

// Split freeform ansible-playbook options into argv tokens (supports simple quotes).
function tokenizeAnsibleExtraArgs(input) {
  const tokens = [];
  const re = /"([^"\\]|\\.)*"|'([^'\\]|\\.)*'|[^\s]+/g;
  let match;
  while ((match = re.exec(String(input || ''))) !== null) {
    let token = match[0];
    if (
      (token.startsWith('"') && token.endsWith('"'))
      || (token.startsWith("'") && token.endsWith("'"))
    ) {
      token = token.slice(1, -1);
    }
    if (token) tokens.push(token);
  }
  return tokens;
}

function formatAnsibleExtraArgsForShell(input) {
  return tokenizeAnsibleExtraArgs(input).map(shellSingleQuote).join(' ');
}

/** Strip -e/--extra-vars state=… tokens from freeform extra args. */
function withoutStateExtraVar(raw) {
  return String(raw || '')
    .replace(/(?:^|\s)(?:-e|--extra-vars)(?:=|\s+)state=\S+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Not using AAP: merge ansible.state (present|absent) into extra args.
 * Common control wins over a freeform -e state= in ansible.extra_args.
 */
function resolveAnsibleExtraArgs(data) {
  const raw = String(data?.ansible?.extra_args || '').trim();
  if (data?.aap?.enabled !== false) return raw;
  const state = data?.ansible?.state === 'absent' ? 'absent' : 'present';
  const base = withoutStateExtraVar(raw);
  const stateFlag = `-e state=${state}`;
  return base ? `${base} ${stateFlag}` : stateFlag;
}

function buildAnsibleEnv(skipTlsVerify = false, gitSkipTlsVerify = false) {
  const ansibleEnv = buildProcessTlsEnv(process.env, {
    controllerSkipTls: skipTlsVerify === true,
    gitSkipTls: gitSkipTlsVerify === true
  });
  ansibleEnv.ANSIBLE_FORCE_COLOR = 'false';
  ansibleEnv.ANSIBLE_HOST_KEY_CHECKING = 'false';
  ansibleEnv.ANSIBLE_COLLECTIONS_PATH = '/workspace/collections:/usr/share/ansible/collections';
  ansibleEnv.ANSIBLE_COLLECTIONS_PATHS = '/workspace/collections:/usr/share/ansible/collections';
  ansibleEnv.GIT_TERMINAL_PROMPT = '0';
  return ansibleEnv;
}

/** kubernetes.core AAP post-install verification result written by install_aap. */
function resolveAapInstallVerifyResultPath(repoDir = path.join(workRoot, 'bootstrap-sample')) {
  return path.join(repoDir, 'aap-install-verify-result.json');
}

function readAapInstallVerifyResult(repoDir) {
  const resultPath = resolveAapInstallVerifyResultPath(repoDir);
  try {
    if (!fs.existsSync(resultPath)) {
      return { ok: false, path: resultPath, result: null, error: 'Verification result not written yet.' };
    }
    const raw = JSON.parse(fs.readFileSync(resultPath, 'utf8'));
    return { ok: true, path: resultPath, result: raw, error: null };
  } catch (err) {
    return {
      ok: false,
      path: resultPath,
      result: null,
      error: err.message || String(err)
    };
  }
}

function aapVerifyEnvForRepo(repoDir) {
  return {
    ADO_AAP_VERIFY_RESULT: resolveAapInstallVerifyResultPath(repoDir),
    ADO_AAP_VERIFY_WORKDIR: path.join(workRoot, 'aap-verify-work')
  };
}

function usesBearerGitAuth(scmTool) {
  return String(scmTool || '').trim().toLowerCase() === 'bitbucket';
}

let gitAuthIncludePath = '';

function gitBashAuthSetup(repoUrl) {
  const remote = JSON.stringify(cleanGitRemoteUrl(repoUrl));
  if (gitAuthIncludePath) {
    const include = JSON.stringify(gitAuthIncludePath);
    return `git config --local --unset-all http.extraHeader || true
git config --local include.path ${include} || true
git remote set-url origin ${remote}`;
  }
  const helper = JSON.stringify(`store --file ${adoGitCredentialPaths().credentials}`);
  return `git config --local credential.helper ${helper} || true
git remote set-url origin ${remote}`;
}

/**
 * The Vault password file for the run in progress (one run at a time). Lives outside every Git
 * checkout in the vault runtime directory and is removed when the run ends or is cancelled.
 */
const loadVaultRuntime = () => import('./src/vaultRuntime.mjs');
let runVaultHandle = null;
function releaseRunVaultFile() {
  if (!runVaultHandle) return;
  try { runVaultHandle.cleanup(); } catch (err) { event(`Warning: could not remove the temporary Vault password file: ${err.message}`); }
  runVaultHandle = null;
}

/** Lines every working tree ignores. Defense in depth: the credential gate is the real control. */
const PREFLIGHT_SECRET_IGNORE_LINES = [
  'ado-preflight-*.json',
  '!ado-preflight-*.json.vault.yml',
  'tmp-ado-preflight-*.json',
  'ado-extra-vars.json',
  '.vault_pass',
  '.vault_pass.*',
  '.vault-pass',
  '.vault-pass.*'
];

/** Ensure plaintext preflight JSON / vault pass never enter git commits. */
function ensurePreflightSecretsGitignore(repoDir) {
  const gitignorePath = path.join(repoDir, '.gitignore');
  let existing = '';
  try {
    existing = fs.readFileSync(gitignorePath, 'utf8');
  } catch {
    existing = '';
  }
  const present = new Set(existing.split('\n').map(line => line.trim()));
  const missing = PREFLIGHT_SECRET_IGNORE_LINES.filter(line => !present.has(line));
  if (!missing.length) return;
  const header = present.has('# ADO preflight secrets — never commit plaintext JSON or vault pass')
    ? []
    : ['# ADO preflight secrets — never commit plaintext JSON or vault pass'];
  const addition = [...header, ...missing, ''].join('\n');
  fs.writeFileSync(
    gitignorePath,
    existing ? `${existing.trimEnd()}\n\n${addition}` : addition
  );
}

async function prepareGitAuthAndClone({
  repoUrl,
  branch,
  repoDir,
  token,
  scmTool,
  gitUsername: gitUsernameOpt = '',
  gitSkipTlsVerify = false,
  gitName = 'ADO Preflight UI',
  gitEmail = 'ado-preflight@localhost',
  cleanRepoDir = true
}) {
  const tool = String(scmTool || 'gitlab').trim().toLowerCase();
  const gitUsesBearerAuth = usesBearerGitAuth(tool);
  const gitUsername = resolveGitUsername(tool, gitUsernameOpt);
  const gitEnv = buildAnsibleEnv(false, gitSkipTlsVerify);

  configureGitCredentials(repoUrl, token, tool, gitUsername);

  if (cleanRepoDir) {
    event(`Cleaning repo directory ${repoDir}`);
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
  fs.mkdirSync(path.dirname(repoDir), { recursive: true });
  fs.mkdirSync(workRoot, { recursive: true });

  await runStream(
    'git',
    ['config', '--global', 'user.email', gitEmail],
    workRoot,
    'Configuring Git user email'
  );
  await runStream(
    'git',
    ['config', '--global', 'user.name', gitName],
    workRoot,
    'Configuring Git user name'
  );

  if (!gitUsesBearerAuth) {
    await runStream(
      'git',
      ['config', '--global', 'credential.helper', `store --file ${adoGitCredentialPaths().credentials}`],
      workRoot,
      'Configuring Git credential helper'
    );
    await runStream(
      'git',
      ['config', '--global', 'credential.useHttpPath', 'false'],
      workRoot,
      'Configuring Git credential scope'
    );
  }

  const cloneUrl = cleanGitRemoteUrl(repoUrl);

  const cloneArgs = buildGitCloneArgs({
    repoUrl: cloneUrl,
    branch,
    repoDir,
    gitSkipTlsVerify
  });

  const cloneCode = await runStream(
    'git',
    cloneArgs,
    workRoot,
    gitUsesBearerAuth
      ? 'Cloning Git repository with Authorization Bearer header'
      : 'Cloning Git repository',
    gitEnv
  );

  if (cloneCode !== 0 || !fs.existsSync(repoDir)) {
    return {
      ok: false,
      code: cloneCode || 128,
      error: 'Git clone failed. Check logs.'
    };
  }

  event('Git repository cloned');

  await runStream(
    'git',
    ['config', '--local', 'http.sslVerify', gitHttpSslVerifyValue(gitSkipTlsVerify)],
    repoDir,
    gitSkipTlsVerify ? 'Disabling git SSL verify' : 'Enabling git SSL verify'
  );

  if (token) {
    await runStream(
      'git',
      ['config', '--local', '--unset-all', 'http.extraHeader'],
      repoDir,
      'Clearing previous Bearer headers'
    );
    if (gitAuthIncludePath) {
      await runStream(
        'git',
        ['config', '--local', 'include.path', gitAuthIncludePath],
        repoDir,
        'Configuring local Bitbucket Bearer include file'
      );
    } else {
      await runStream(
        'git',
        ['config', '--local', 'credential.helper', `store --file ${adoGitCredentialPaths().credentials}`],
        repoDir,
        'Configuring local Git credential helper'
      );
    }
    await runStream(
      'git',
      ['remote', 'set-url', 'origin', cleanGitRemoteUrl(repoUrl)],
      repoDir,
      `Setting origin remote URL (user=${gitUsername})`
    );
  }

  return { ok: true, code: 0, error: null };
}

async function gitCommitAndPush({
  repoDir,
  repoUrl,
  branch,
  pathsToAdd,
  commitMessage,
  token,
  scmTool,
  gitUsername: gitUsernameOpt = '',
  gitSkipTlsVerify = false
}) {
  const tool = String(scmTool || 'gitlab').trim().toLowerCase();
  const gitUsername = resolveGitUsername(tool, gitUsernameOpt);
  configureGitCredentials(repoUrl, token, tool, gitUsername);
  const files = (Array.isArray(pathsToAdd) ? pathsToAdd : [pathsToAdd])
    .filter(Boolean)
    .map(file => JSON.stringify(file))
    .join(' ');

  const pushCode = await runStream('bash', ['-lc', `
set -euo pipefail
cd ${JSON.stringify(repoDir)}
export GIT_TERMINAL_PROMPT=0
export GIT_ASKPASS=true
git config --local http.sslVerify ${gitHttpSslVerifyValue(gitSkipTlsVerify)} || true
${gitBashAuthSetup(repoUrl)}

# Drop any previously tracked plaintext preflight JSON / vault pass from the index.
git ls-files -z -- 'ado-preflight-*.json' 'tmp-ado-preflight-*.json' 'ado-extra-vars.json' '.vault_pass' '.vault_pass.*' '.vault-pass' '.vault-pass.*' 2>/dev/null \
  | while IFS= read -r -d '' f; do
      case "$f" in
        *.json.vault.yml) continue ;;
      esac
      git rm -f --cached -- "$f" || true
    done

git add -f -- ${files}

echo "=== Credential gate: tracked and staged files ==="
${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(__dirname, 'src', 'credentialGateCli.mjs'))} --repo . --profile repo \
  || { echo "Push blocked by the credential gate. Nothing was committed or pushed."; exit 3; }

if git diff --cached --quiet; then
  echo "No changes to commit (already up to date)."
else
  git -c user.email="ado-preflight@localhost" -c user.name="ADO Preflight UI" commit -m ${JSON.stringify(commitMessage)}
fi

git -c http.sslVerify=${gitHttpSslVerifyValue(gitSkipTlsVerify)} push origin ${JSON.stringify(`HEAD:${branch}`)}
echo "Pushed to origin/${branch}"

git remote set-url origin ${JSON.stringify(cleanGitRemoteUrl(repoUrl))} || true
`], repoDir, 'Committing and pushing to Git', buildAnsibleEnv(false, gitSkipTlsVerify));

  return {
    ok: pushCode === 0,
    code: pushCode,
    error: pushCode === 0 ? null : 'Git commit/push failed. Check logs.'
  };
}

function redactGitArgsForLog(args) {
  return args.map(arg => (typeof arg === 'string' ? redactSecretsForLog(arg) : arg));
}

function buildGitCloneArgs({
  repoUrl,
  branch,
  repoDir,
  gitSkipTlsVerify
}) {
  const args = [];

  args.push(...gitCloneConfigArgs(gitSkipTlsVerify));

  if (gitAuthIncludePath) {
    args.push('-c', `include.path=${gitAuthIncludePath}`);
  }

  args.push('clone', '--branch', branch, '--single-branch', cleanGitRemoteUrl(repoUrl), repoDir);
  return args;
}

function bootstrapRepoExists(repoDir) {
  return fs.existsSync(path.join(repoDir, '.git'));
}

const GIT_OVERRIDE_DEFAULTS = {
  group_vars_current_env: false,
  job_and_workflow_templates: false,
  all: false
};

function normalizeGitOverrides(git) {
  if (!git || typeof git !== 'object') {
    return { ...GIT_OVERRIDE_DEFAULTS };
  }
  if (!git.overrides || typeof git.overrides !== 'object') {
    git.overrides = { ...GIT_OVERRIDE_DEFAULTS };
    if (git.overwrite_generated === true) {
      git.overrides.all = true;
      git.overrides.group_vars_current_env = true;
      git.overrides.job_and_workflow_templates = true;
    }
  } else {
    git.overrides = {
      group_vars_current_env: git.overrides.group_vars_current_env === true,
      job_and_workflow_templates: git.overrides.job_and_workflow_templates === true,
      all: git.overrides.all === true
    };
  }
  git.overwrite_generated = git.overrides.all;
  return git.overrides;
}

function resolveGitOverrideFlags(git, varsOnly) {
  const overrides = normalizeGitOverrides(git || {});
  if (varsOnly) {
    return {
      overrides,
      overrideAll: false,
      overrideGroupVarsEnv: true,
      overrideJtWf: false
    };
  }
  const overrideAll = overrides.all === true;
  const overrideGroupVarsEnv = overrideAll || overrides.group_vars_current_env === true;
  const overrideJtWf = overrideAll || overrides.job_and_workflow_templates === true;
  return { overrides, overrideAll, overrideGroupVarsEnv, overrideJtWf };
}

async function prepareBootstrapGitRepo({
  repoDir,
  workRoot,
  recloneRepo,
  repoUrl,
  branch,
  token,
  scmTool,
  gitUsername: gitUsernameOpt = '',
  gitSkipTlsVerify,
  skipTlsVerify
}) {
  const tool = String(scmTool || 'gitlab').trim().toLowerCase();
  const gitUsesBearerAuth = usesBearerGitAuth(tool);
  const gitUsername = resolveGitUsername(tool, gitUsernameOpt);
  const cloneUrl = cleanGitRemoteUrl(repoUrl);

  if (!recloneRepo && bootstrapRepoExists(repoDir)) {
    event(
      `Reusing existing bootstrap clone at ${repoDir} `
      + '(incremental git update; uncommitted pod edits preserved)'
    );
    await runStream(
      'git',
      ['config', '--local', 'http.sslVerify', gitHttpSslVerifyValue(gitSkipTlsVerify)],
      repoDir,
      gitSkipTlsVerify
        ? 'Disabling git SSL verify on existing clone'
        : 'Enabling git SSL verify on existing clone'
    );
    if (token) {
      await runStream(
        'git',
        ['remote', 'set-url', 'origin', cloneUrl],
        repoDir,
        `Refreshing origin (user=${gitUsername})`
      );
      if (gitAuthIncludePath) {
        await runStream(
          'git',
          ['config', '--local', '--unset-all', 'http.extraHeader'],
          repoDir,
          'Clearing previous Bearer headers'
        );
        await runStream(
          'git',
          ['config', '--local', 'include.path', gitAuthIncludePath],
          repoDir,
          'Refreshing Bitbucket Bearer include file'
        );
      } else {
        await runStream(
          'git',
          ['config', '--local', 'credential.helper', `store --file ${adoGitCredentialPaths().credentials}`],
          repoDir,
          'Refreshing Git credential helper'
        );
      }
    }
    return 0;
  }

  event(`Cleaning repo directory ${repoDir}`);
  fs.rmSync(repoDir, { recursive: true, force: true });
  fs.mkdirSync(workRoot, { recursive: true });

  const cloneArgs = buildGitCloneArgs({
    repoUrl: cloneUrl,
    branch,
    repoDir,
    token,
    scmTool: tool,
    gitSkipTlsVerify
  });

  return runStream(
    'git',
    cloneArgs,
    workRoot,
    gitUsesBearerAuth
      ? 'Cloning Git repository with Authorization Bearer header'
      : `Cloning Git repository (user=${gitUsername})`,
    buildAnsibleEnv(skipTlsVerify, gitSkipTlsVerify)
  );
}

function selectedComponentAppsFrom(data) {
  if (Array.isArray(data.components) && data.components.includes('all')) {
    return [...new Set([
      ...openshiftApps, ...rhelApps, ...patchingApps, ...awsApps, ...provisionApps, ...satelliteApps, 'jira'
    ])].filter(app => app !== 'openshift' && app !== 'aws' && app !== 'provision');
  }

  const out = [];
  const groups = ['openshift', 'rhel', 'patching', 'aws', 'provision', 'satellite'];
  const components = Array.isArray(data.components) ? data.components : [];

  for (const component of components) {
    if (groups.includes(component)) {
      const selected = (data.component_apps?.[component] || [])
        .filter(app => app && app !== component);
      if (selected.length > 0) {
        out.push(...selected);
      } else if (component === 'rhel' || component === 'satellite' || component === 'patching') {
        out.push(component);
      }
      // OpenShift / aws / provision with only options: do not invent a platform app id.
    } else if (!orphanOpenShiftPlaybookApps.includes(component)) {
      out.push(component);
    }
  }

  if (components.includes('openshift')) {
    for (const option of data.component_options?.openshift || []) {
      if (option === 'alternate_routes' || option === 'discover_routes_alt') {
        continue;
      }
      if (openshiftOptionApps[option]) {
        out.push(openshiftOptionApps[option]);
      }
    }
    pushAlternateRouteApps(data, out);
  }

  if (components.includes('rhbk') || (data.component_apps?.openshift || []).includes('rhbk')) {
    for (const option of data.component_options?.rhbk || []) {
      if (rhbkOptionApps[option]) {
        out.push(rhbkOptionApps[option]);
      }
    }
  }

  const gitlabSelected = components.includes('gitlab')
    || (data.component_apps?.openshift || []).includes('gitlab')
    || (data.component_apps?.rhel || []).includes('gitlab');
  if (gitlabSelected) {
    for (const option of data.component_options?.gitlab || []) {
      if (gitlabOptionApps[option]) out.push(gitlabOptionApps[option]);
    }
  }

  const grafanaSelected = components.includes('grafana')
    || (data.component_apps?.openshift || []).includes('grafana')
    || (data.component_apps?.rhel || []).includes('grafana');
  if (grafanaSelected) {
    const grafanaOpts = (data.component_options?.grafana || []).map(o => String(o).toLowerCase());
    for (const option of grafanaOpts) {
      if (grafanaOptionApps[option]) out.push(grafanaOptionApps[option]);
    }
    // OpenShift install runs only when Install Grafana is selected.
    const wantInstall = grafanaOpts.includes('install');
    const wantStandalone = grafanaOpts.includes('standalone');
    if (!wantInstall || wantStandalone) {
      for (let i = out.length - 1; i >= 0; i -= 1) {
        if (out[i] === 'grafana') out.splice(i, 1);
      }
    }
    if (wantInstall && !wantStandalone && !out.includes('grafana')) {
      out.push('grafana');
    }
  }

  const pushAppOptions = (appName, optionMap) => {
    const selected = components.includes(appName)
      || (data.component_apps?.openshift || []).includes(appName);
    if (!selected) return;
    for (const option of data.component_options?.[appName] || []) {
      if (optionMap[option]) out.push(optionMap[option]);
    }
  };
  pushAppOptions('quay', quayOptionApps);
  pushAppOptions('minio', minioOptionApps);
  pushAppOptions('dev_hub', devHubOptionApps);
  pushAppOptions('bookstack', bookstackOptionApps);
  pushAppOptions('netbox', netboxOptionApps);
  pushAppOptions('zabbix', zabbixOptionApps);

  const derived = [...new Set(out.filter(Boolean))];

  if (derived.length > 0) {
    return derived;
  }

  if (Array.isArray(data.selected_component_apps) && data.selected_component_apps.length > 0) {
    return [...new Set(data.selected_component_apps)];
  }

  return [];
}

function pruneInactiveComponentApps(data, { stepFourAuthoritative = false } = {}) {
  return pruneInactiveComponentAppsShared(data, {
    stepFourAuthoritative,
    catalogs: {
      openshift: openshiftApps,
      rhel: rhelApps,
      patching: patchingApps,
      aws: awsApps,
      provision: provisionApps,
      satellite: satelliteApps
    },
    orphanApps: orphanOpenShiftPlaybookApps
  });
}

function defaultComponentConfig(component) {
  if (component === 'aws') {
    return {
      profile: '',
      default_region: 'us-east-1',
      access_key_id: '',
      secret_access_key: '',
      session_token: ''
    };
  }

  const config = ['rhel', 'satellite', 'idm', 'compliance', 'stig'].includes(component)
    ? { hostname: '' }
    : { hostname: '', storage: '' };

  if (component === 'satellite') {
    Object.assign(config, {
      organization: '',
      activation_key: '',
      service_account_username: '',
      service_account_password: '',
      admin_password: '',
      validate_certs: false,
      dynamic_inventory_enabled: false,
      credential_name: 'ADO Satellite Service Account',
      inventory_source_name: 'ADO Satellite Dynamic Inventory',
      inventory_overwrite: true,
      inventory_overwrite_vars: true,
      inventory_update_on_launch: true,
      inventory_update_cache_timeout: 0,
      inventory_verbosity: 0,
      inventory_host_filter: '',
      manifest_file: '',
      manifest_content_base64: '',
      manifest_encoding: 'base64',
      manifest_organization: ''
    });
  }

  if (component === 'idm') {
    Object.assign(config, {
      domain: '',
      realm: '',
      replica_hostname: '',
      replica_install_dns: true,
      replica_install_ca: true,
      auto_forwarders: true,
      custom_cert_file: '',
      custom_cert_key_file: '',
      custom_cert_chain_file: '',
      admin_password: '',
      directory_manager_password: '',
      ad_domain: '',
      ad_dc_hostname: '',
      ad_dc_ip: '',
      ad_admin: 'Administrator',
      ad_admin_password: '',
      ad_two_way: true,
      ad_configure_groups: true,
      ad_map_group: '',
      ad_map_admins_group: ''
    });
  }

  if (component === 'grafana') {
    Object.assign(config, {
      hostname: '',
      storage: '',
      replicas: 1,
      database_type: 'sqlite',
      database_provision: true,
      postgres_storage: '',
      postgres_storage_size: '5Gi',
      postgres_image: '',
      postgres_database: 'grafana',
      postgres_user: 'grafana',
      postgres_password: '',
      postgres_host: '',
      folders: [
        { name: 'Applications', source_type: 'path', source: '.', dashboards_path: 'dashboards/Applications', datasource_mode: 'multi' },
        { name: 'Security', source_type: 'path', source: '.', dashboards_path: 'dashboards/Security', datasource_mode: 'none' },
        { name: 'Infrastucture', source_type: 'path', source: '.', dashboards_path: 'dashboards/Infrastucture', datasource_mode: 'multi' }
      ],
      include_builtin_dashboards: true,
      extra_dashboards: [],
      alert_folders: [
        { name: 'Alerts', source_type: 'path', source: '.', alerts_path: 'alerts/Alerts' }
      ],
      email: {
        enabled: false,
        host: '',
        port: '587',
        user: '',
        password: '',
        from_address: '',
        from_name: 'Grafana'
      },
      oidc: {
        enabled: false,
        client_id: 'grafana-client',
        client_secret: '',
        issuer: ''
      },
      alerts_enabled: false,
      standalone_hostname: '',
      standalone_admin_user: 'admin',
      standalone_admin_password: '',
      standalone_http_port: 3000,
      standalone_ip_note: '',
      standalone_rpm_path: '',
      standalone_rpm_url: '',
      standalone_tls_crt: '',
      standalone_tls_key: '',
      standalone_rhn_org_id: '',
      standalone_rhn_activation_key: ''
    });
  }

  if (component === 'gitlab') {
    Object.assign(config, {
      hostname: '',
      root_password: '',
      allow_unsupported_nfs: false,
      database_provision: true,
      postgres_storage: '',
      postgres_storage_size: '10Gi',
      postgres_image: '',
      postgres_host: '',
      postgres_password: '',
      redis_storage_class: '',
      standalone_hostname: '',
      standalone_external_url: '',
      standalone_root_password: '',
      standalone_edition: 'ce',
      standalone_http_port: 80,
      standalone_https_port: 443,
      standalone_ip_note: '',
      standalone_rpm_path: '',
      standalone_rpm_url: '',
      standalone_tls_crt: '',
      standalone_tls_key: '',
      standalone_rhn_org_id: '',
      standalone_rhn_activation_key: ''
    });
  }

  if (component === 'zabbix') {
    Object.assign(config, {
      replicas: 1,
      saml_enabled: true,
      database_type: 'postgres',
      database_provision: true,
      postgres_storage: '',
      postgres_storage_size: '10Gi',
      postgres_image: '',
      postgres_host: '',
      postgres_password: ''
    });
  }

  if (component === 'acm') {
    Object.assign(config, {
      policy_enabled: false, policy_name: 'namespace-label', policy_namespace: 'policies', policy_target_namespace: '', policy_label_key: '', policy_label_value: '', policy_cluster_set: '', policy_selector_key: '', policy_selector_value: '', policy_remediation: 'inform',
      channel: 'release-2.17'
    });
  }

  if (component === 'acs') {
    Object.assign(config, {
      admin_password: '',
      namespace: 'stackrox',
      policies_source_type: 'git',
      policies_source: '',
      reports_source_type: 'git',
      reports_source: ''
    });
  }

  if (component === 'aap') {
    Object.assign(config, {
      license_mode: 'none',
      subscription_manifest_file: '',
      subscription_manifest_content_base64: '',
      rhn_username: '',
      rhn_password: '',
      install_target: 'openshift',
      standalone_hostname: '',
      standalone_database_hostname: '',
      aap_setup_containerized: true,
      aap_setup_bundle_dir: '',
      aap_setup_bundle_file: '',
      aap_setup_ssh_user: '',
      aap_setup_ssh_password: '',
      aap_setup_ssh_private_key_secret: '',
      aap_gateway_cert_path: '',
      aap_gateway_key_path: ''
    });
  }

  if (component === 'aap_hub_harden') {
    return {
      namespace: '',
      storage_class: '',
      aap_name: '',
      hub_name: ''
    };
  }

  if (component === 'pega') {
    Object.assign(config, {"database_mode": "new", "database_chart_path": "", "database_values_file": "", "namespace": "pega", "release_name": "pega", "chart_path": "", "values_file": "", "allowed_registries": "", "helm_binary": "helm", "timeout": "20m0s", "opensearch_chart_path": "", "opensearch_values_file": "", "backingservices_chart_path": "", "backingservices_values_file": ""});
  }

  if (component === 'devspaces') {
    Object.assign(config, {
      delivery_mode: 'direct', gitops_repo_url: '', gitops_revision: 'main', gitops_path: '', gitops_namespace: 'openshift-gitops', gitops_project: 'default', gitops_destination: 'https://kubernetes.default.svc',
      namespace: 'openshift-devspaces',
      disable_default_samples: true,
      customize_workspace: false,
      default_devfile_url: '',
      default_workspace_image: '',
      che_image_tag: '',
      dashboard_image: '',
      custom_sample_enabled: false,
      custom_sample_display_name: 'ADO',
      custom_sample_description: 'ADO default Dev Spaces workspace',
      custom_sample_tags: 'ado',
      custom_sample_url: '',
      custom_sample_icon_source: 'bundled',
      custom_sample_icon_filename: '',
      custom_sample_icon_base64: '',
      custom_sample_icon_mediatype: 'image/png',
      status_exporter_enabled: true
    });
  }

  if (component === 'rhbk') {
    Object.assign(config, {
      clients: [{ id: '', name: '', redirect_uris: '', web_origins: '' }],
      group_mapper_name: '',
      group_mapper_claim: 'groups',
      group_mapper_group_path: '',
      group_mapper_sync_mode: 'READ_ONLY',
      group_mapper_membership_attribute_type: 'DN',
      group_mapper_preserve_inheritance: 'false',
      group_mapper_ignore_missing_groups: 'false',
      group_mapper_groups_dn: '',
      group_mapper_membership_attribute: 'member',
      group_mapper_group_name_attribute: 'cn',
      group_mapper_group_object_classes: 'groupOfNames',
      client_scope_mapper_name: 'groups',
      client_scope_mapper_claim: 'groups',
      client_scope_mapper_claim_type: 'String',
      application_token_mappers: [],
      standalone_hostname: '',
      standalone_zip: '',
      standalone_zip_file: '',
      standalone_zip_upload_path: '',
      standalone_zip_source: 'url',
      standalone_zip_url: '',
      standalone_zip_git_repo: '',
      standalone_zip_git_path: '',
      standalone_zip_git_branch: '',
      standalone_admin_user: 'admin',
      standalone_admin_password: '',
      standalone_tls_crt: '',
      standalone_tls_key: '',
      standalone_rhn_org_id: '',
      standalone_rhn_activation_key: '',
      // Quay-style: blank db_password → role reuses Secret or generates once.
      db_user: 'keycloak',
      db_password: '',
      postgres_storage_size: ''
    });
  }

  return config;
}

function hostnameFromUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
    return new URL(withScheme).host || '';
  } catch {
    return raw.replace(/^https?:\/\//i, '').split('/')[0].trim();
  }
}

/** Hub Galaxy credential URLs must use Hub hostname, not Contoller hostname. */
/** Hub API host defaults from Contoller AAP Hostname unless hub_hostname_manual. */
function resolveHubHostnameFromAap(aap = {}, { honorManual = true } = {}) {
  const controllerHost = hostnameFromUrl(aap?.hostname);
  if (honorManual && aap?.hub_hostname_manual === true) {
    const manual = hostnameFromUrl(aap?.hub_hostname) || String(aap?.hub_hostname || '').trim();
    return manual || controllerHost;
  }
  return controllerHost;
}


function galaxyHubHostnameForCredentials(aap = {}) {
  const hub = hostnameFromUrl(aap.hub_hostname);
  if (hub) return hub;
  return hostnameFromUrl(aap.hostname);
}

function buildDefaultGalaxyCredentials(org = 'ADO', hubHostname = '') {
  const prefix = (org || 'ADO').trim() || 'ADO';
  const host = String(hubHostname || '').trim();
  const hubContent = host ? `https://${host.replace(/^https?:\/\//, '')}/api/galaxy/content` : '';

  return [
    {
      id: 'validated',
      name: `${prefix}-validated`,
      credential_type: 'Ansible Galaxy/Automation Hub API Token',
      url: hubContent ? `${hubContent}/validated/` : '',
      auth_url: '',
      token: '',
      enabled: true,
      attach_to_org: true,
      order: 1
    },
    {
      id: 'published',
      name: `${prefix}-published`,
      credential_type: 'Ansible Galaxy/Automation Hub API Token',
      url: hubContent ? `${hubContent}/published/` : '',
      auth_url: '',
      token: '',
      enabled: true,
      attach_to_org: true,
      order: 2
    },
    {
      id: 'community',
      name: `${prefix}-community`,
      credential_type: 'Ansible Galaxy/Automation Hub API Token',
      url: hubContent ? `${hubContent}/community/` : '',
      auth_url: '',
      token: '',
      enabled: true,
      attach_to_org: true,
      order: 3
    },
    {
      id: 'certified',
      name: `${prefix}-certified`,
      credential_type: 'Ansible Galaxy/Automation Hub API Token',
      url: hubContent ? `${hubContent}/rh-certified/` : '',
      auth_url: '',
      token: '',
      enabled: true,
      attach_to_org: true,
      order: 4
    },
    {
      id: 'galaxy',
      name: 'Ansible Galaxy',
      credential_type: 'Ansible Galaxy/Automation Hub API Token',
      url: 'https://galaxy.ansible.com/',
      auth_url: '',
      token: '',
      enabled: false,
      attach_to_org: false,
      order: 5
    }
  ];
}

function aapControllerBase(hostname) {
  const raw = String(hostname || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw.replace(/\/+$/, '');
  return `https://${raw.replace(/\/+$/, '')}`;
}

function aapGetJson(urlString, { token, username, password, skipTls }, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(urlString);
    } catch (err) {
      reject(err);
      return;
    }
    const lib = parsed.protocol === 'http:' ? http : https;
    const headers = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const req = lib.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'http:' ? 80 : 443),
        path: `${parsed.pathname}${parsed.search}`,
        method: 'GET',
        headers,
        rejectUnauthorized: !skipTls,
        timeout: timeoutMs,
        auth: (!token && username) ? `${username}:${password || ''}` : undefined
      },
      res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            json = { raw: text };
          }
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve({ status: res.statusCode, json });
            return;
          }
          reject(new Error(`HTTP ${res.statusCode}`));
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('AAP ping timed out'));
    });
    req.on('error', reject);
    req.end();
  });
}

async function pingAapController(data) {
  const base = aapControllerBase(data?.aap?.hostname);
  if (!base) {
    throw new Error('AAP Hostname URL is required');
  }
  const requireOauth = data?.aap?.require_oauth === true;
  const token = String(data?.aap?.oauth_token || '').trim();
  const username = requireOauth ? '' : String(data?.aap?.admin_username || '').trim();
  const password = requireOauth ? '' : String(data?.aap?.admin_password || '').trim();
  if (requireOauth) {
    if (!token) {
      throw new Error('AAP OAuth token is required');
    }
  } else if (!token && !(username && password)) {
    throw new Error('AAP OAuth token or admin username/password is required');
  }
  const skipTls = data?.aap?.skip_tls_verify === true;
  const paths = ['/api/controller/v2/ping/', '/api/v2/ping/'];
  let lastErr;
  for (const pingPath of paths) {
    try {
      const result = await aapGetJson(`${base}${pingPath}`, {
        token,
        username,
        password,
        skipTls
      });
      return { ok: true, url: `${base}${pingPath}`, ping: result.json };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('AAP ping failed');
}

/**
 * Read-only Contoller EE lookup. Never creates EEs or touches Hub.
 * Distinguishes auth / connectivity / permission / not-found.
 */
async function checkAapExecutionEnvironment(aap = {}) {
  const base = aapControllerBase(aap?.hostname);
  const eeName = String(aap?.execution_environment || '').trim();
  const organization = String(aap?.organization || '').trim();
  const fingerprint = executionEnvironmentCheckFingerprint(aap);
  if (!base) {
    return {
      ok: false,
      code: EE_CHECK_CODE.missing_config,
      message: 'AAP Hostname URL is required.',
      fingerprint,
      available: []
    };
  }
  if (!eeName) {
    return {
      ok: false,
      code: EE_CHECK_CODE.missing_config,
      message: 'Execution Environment name is required.',
      fingerprint,
      available: []
    };
  }
  const token = String(aap?.oauth_token || '').trim();
  const username = String(aap?.admin_username || '').trim();
  const password = String(aap?.admin_password || '').trim();
  if (!token && !(username && password)) {
    return {
      ok: false,
      code: EE_CHECK_CODE.missing_config,
      message: 'AAP OAuth token or admin username/password is required to check execution environments.',
      fingerprint,
      available: []
    };
  }
  const skipTls = aap?.skip_tls_verify === true;
  const auth = { token, username, password, skipTls };
  const apiRoots = ['/api/controller/v2', '/api/v2'];
  let lastErr = null;
  for (const root of apiRoots) {
    try {
      const exactUrl = `${base}${root}/execution_environments/`
        + `?name=${encodeURIComponent(eeName)}&page_size=50`;
      const exact = await aapGetJson(exactUrl, auth);
      const matches = Array.isArray(exact?.json?.results) ? exact.json.results : [];
      const listUrl = `${base}${root}/execution_environments/?page_size=100&order_by=name`;
      const listed = await aapGetJson(listUrl, auth);
      const available = Array.isArray(listed?.json?.results) ? listed.json.results : matches;
      const evaluated = evaluateExecutionEnvironmentMatch({
        name: eeName,
        organization,
        matches,
        available
      });
      return { ...evaluated, fingerprint };
    } catch (err) {
      lastErr = err;
      const statusMatch = String(err?.message || '').match(/HTTP\s+(\d+)/i);
      if (statusMatch) err.status = Number(statusMatch[1]);
      const classified = classifyExecutionEnvironmentTransportError(err);
      if (classified.code === EE_CHECK_CODE.authentication
        || classified.code === EE_CHECK_CODE.permission) {
        return { ...classified, fingerprint, available: [], name: eeName, found: false, image: '' };
      }
    }
  }
  const classified = classifyExecutionEnvironmentTransportError(lastErr || {});
  return { ...classified, fingerprint, available: [], name: eeName, found: false, image: '' };
}

function openshiftOauthRhbkRequested(data) {
  return Array.isArray(data?.component_options?.openshift)
    && data.component_options.openshift.includes('oauth_rhbk');
}

function rhbkSelectedForExecution(data) {
  const apps = Array.isArray(data?.component_apps?.openshift) ? data.component_apps.openshift : [];
  const components = Array.isArray(data?.components) ? data.components : [];
  return apps.includes('rhbk') || components.includes('rhbk');
}

function certManagerSelectedForExecution(data) {
  const apps = Array.isArray(data?.component_apps?.openshift) ? data.component_apps.openshift : [];
  const components = Array.isArray(data?.components) ? data.components : [];
  return apps.includes('cert_manager') || components.includes('cert_manager');
}

/**
 * Configure OpenShift OAuth may consume saved RHBK / cert-manager settings
 * without selecting those apps for execution. Keep existing config; do not hydrate
 * defaults and do not add the apps to the selected execution list.
 */
function keepOauthRhbkSupportingConfiguration(data, allowedConfig) {
  const oauth = openshiftOauthRhbkRequested(data);
  const grafanaOidc = grafanaOidcRequested(data) && grafanaOidcNeedsSupportingRhbk(data);
  if (!oauth && !grafanaOidc) return;
  if (data.component_config?.rhbk && typeof data.component_config.rhbk === 'object') {
    allowedConfig.add('rhbk');
  }
  if (oauth && data.component_config?.cert_manager && typeof data.component_config.cert_manager === 'object') {
    allowedConfig.add('cert_manager');
  }
}

function stripOauthSupportingExecutionOptions(data) {
  if (!data || typeof data !== 'object') return;
  if (!data.component_options || typeof data.component_options !== 'object') {
    data.component_options = {};
  }
  if (!rhbkSelectedForExecution(data)) {
    delete data.component_options.rhbk;
  }
  const ingressOption = Array.isArray(data.component_options.openshift)
    && data.component_options.openshift.includes('update_default_ingress');
  if (
    openshiftOauthRhbkRequested(data)
    && !certManagerSelectedForExecution(data)
    && !ingressOption
    && data.component_config?.cert_manager
    && typeof data.component_config.cert_manager === 'object'
    && data.component_config.cert_manager.update_default_ingress === true
  ) {
    data.component_config.cert_manager.update_default_ingress = false;
  }
}

function hydrateSelectedComponentConfigs(data) {
  const selectedComponentApps = selectedComponentAppsFrom(data);
  const allowedConfig = new Set([
    ...selectedComponentApps,
    ...(Array.isArray(data.components) ? data.components : [])
  ]);
  if (installAapOrLicenseRequested(data)) allowedConfig.add('aap');
  if (dedicatedHubPostgresRequested(data)) allowedConfig.add('aap_hub_harden');
  // Ingress option needs cert_manager config for collection scaffolding — not deploy.
  if (defaultIngressRequested(data)) allowedConfig.add('cert_manager');
  keepOauthRhbkSupportingConfiguration(data, allowedConfig);

  if (!data.component_config) data.component_config = {};

  const hydrateList = new Set(selectedComponentApps);
  if (installAapOrLicenseRequested(data)) hydrateList.add('aap');
  if (dedicatedHubPostgresRequested(data)) hydrateList.add('aap_hub_harden');
  if (Array.isArray(data.components) && data.components.includes('aws')) {
    hydrateList.add('aws');
  }
  if (defaultIngressRequested(data)) hydrateList.add('cert_manager');

  for (const component of hydrateList) {
    data.component_config[component] = {
      ...defaultComponentConfig(component),
      ...(data.component_config[component] || {})
    };

    if (component === 'satellite' && data.component_config[component].dynamic_inventory_enabled === undefined) {
      data.component_config[component].dynamic_inventory_enabled = true;
    }

    if (component === 'idm') {
      delete data.component_config[component].storage;
    }
  }

  data.component_config = Object.fromEntries(
    Object.entries(data.component_config).filter(([component]) => allowedConfig.has(component))
  );
  stripOauthSupportingExecutionOptions(data);

  // Self Service approved defaults mirror the VM form; no-op when it is not configured.
  syncSelfServiceDefaults(data);

  ensureDefaultIngressConfig(data);

  stampDerivedManualFlags(data);
  return applyDerivedRouteHostnames(data);
}

function normalizeAdditionalEnvironments(value) {
  const noneTokens = new Set(['none', 'non', 'n/a', '-', 'null', 'undefined']);
  const raw = Array.isArray(value)
    ? value.join(' ')
    : String(value || '');
  return raw
    .split(/[\s,]+/)
    .map(item => item.trim())
    .filter(Boolean)
    .filter(item => !noneTokens.has(item.toLowerCase()));
}


function aapAuthDownloadTags(data) {
  const auth = data?.aap?.auth || {};
  const tags = [
    { key: 'keycloak_oidc', tag: 'add-auth-keycloak' },
    { key: 'ldap', tag: 'add-auth-ldap' },
    { key: 'keycloak_saml', tag: 'add-auth-keycloak-saml' }
  ];
  return tags.filter(({ key }) => auth[key]?.enabled === true).map(({ tag }) => tag);
}

function activeOnboardTenants(aap) {
  const tenants = aap?.onboard?.tenants;
  if (!Array.isArray(tenants)) return [];
  return tenants.filter(
    tenant => tenant && tenant.enabled !== false && String(tenant.organization || '').trim()
  );
}

function aapOnboardRequested(data) {
  const onboard = data?.aap?.onboard || {};
  if (onboard.enabled !== true) return false;
  return activeOnboardTenants(data?.aap).length > 0;
}

function onboardKeycloakGroupsRequested(aap) {
  const onboard = aap?.onboard || {};
  if (onboard.enabled !== true) return false;
  const kc = onboard.keycloak || {};
  if (kc.create_groups === false) return false;
  return activeOnboardTenants(aap).some(
    tenant => tenant.create_keycloak_groups !== false
      && (
        String(tenant.admin_groups || '').trim()
        || String(tenant.developer_groups || '').trim()
      )
  );
}

function aapAuthConfigRequested(data) {
  return aapAuthDownloadTags(data).length > 0;
}

function aapStandaloneConfigRequested(data) {
  return aapAuthConfigRequested(data);
}

function aapStandaloneRun(data) {
  return data?.aap?.standalone_run === true
    || data?.aap?.hub_update_collection_only === true;
}

function syncAapStandaloneFields(aap) {
  if (!aap || typeof aap !== 'object') return;
  if (aap.standalone_run === undefined) {
    aap.standalone_run = aap.hub_update_collection_only === true;
  }
  aap.hub_update_collection_only = aap.standalone_run === true;
}

function galaxySetupRequested(data) {
  if (data?.aap?.galaxy_setup_enabled === true) return true;
  const creds = data?.aap?.galaxy_credentials;
  return Array.isArray(creds) && creds.some(cred => (
    cred
    && cred.enabled !== false
    && (cred.id || cred.name || cred.url)
  ));
}

function aapStandaloneWorkSelected(data) {
  return (
    data?.aap?.hub_publish_ado_collection === true
    || data?.aap?.hub_publish_preflight_collections === true
    || data?.aap?.hub_push_ee === true
    || galaxySetupRequested(data)
    || aapAuthConfigRequested(data)
    || attachAapLicenseRequested(data)
    || installAapFullRequested(data)
    || dedicatedHubPostgresRequested(data)
  );
}

function stripInactiveAapSections(data) {
  if (!data?.aap || typeof data.aap !== 'object') return data;

  if (data.aap.auth && typeof data.aap.auth === 'object') {
    Object.entries(data.aap.auth).forEach(([key, value]) => {
      if (!value || value.enabled !== true) {
        delete data.aap.auth[key];
      }
    });
    if (Object.keys(data.aap.auth).length === 0) {
      delete data.aap.auth;
    }
  }

  if (!aapOnboardRequested(data)) {
    delete data.aap.onboard;
  }

  return data;
}

function normalizePreflightPayload(input) {
  const data = JSON.parse(JSON.stringify(input || {}));
  // Saved Configure OpenShift / Configure AAP settings stay independent of
  // whether those workspaces are selected for the next execution.
  if (data.execution_selection !== undefined) {
    if (!data.execution_selection || typeof data.execution_selection !== 'object' || Array.isArray(data.execution_selection)) {
      delete data.execution_selection;
    } else {
      const next = {};
      if (data.execution_selection.configure_openshift === false) next.configure_openshift = false;
      else if (data.execution_selection.configure_openshift === true) next.configure_openshift = true;
      if (data.execution_selection.configure_aap === false) next.configure_aap = false;
      else if (data.execution_selection.configure_aap === true) next.configure_aap = true;
      if (Object.keys(next).length === 0) delete data.execution_selection;
      else data.execution_selection = next;
    }
  }

  if (!data.aap) data.aap = {};
  // Sync top-level hub → aap early so Hub-only / publish flags are consistent.
  if (data.hub && typeof data.hub === 'object') {
    if (data.hub.update_only !== undefined) {
      data.aap.hub_update_collection_only = data.hub.update_only === true;
    }
    if (data.hub.publish_ado_collection !== undefined) {
      data.aap.hub_publish_ado_collection = data.hub.publish_ado_collection === true;
    }
    if (data.hub.push_ee !== undefined) {
      data.aap.hub_push_ee = data.hub.push_ee === true;
    }
    if (data.hub.hostname && !String(data.aap.hub_hostname || '').trim()) {
      data.aap.hub_hostname = data.hub.hostname;
    }
  }
  if (data.aap.hub_update_collection_only === undefined) data.aap.hub_update_collection_only = false;
  if (data.aap.standalone_run === undefined) {
    data.aap.standalone_run = data.aap.hub_update_collection_only === true;
  }
  syncAapStandaloneFields(data.aap);
  const standaloneRun = aapStandaloneRun(data);
  const hubUpdateCollectionOnly = standaloneRun;

  if (hubUpdateCollectionOnly) {
    // Standalone AAP run: skip component playbooks; apply enabled AAP tabs only.
    const keepHubHarden = dedicatedHubPostgresRequested(data);
    const hubHardenCfg = data.component_config?.aap_hub_harden;
    data.components = [];
    delete data.component;
    data.platform = [];
    data.component_apps = { openshift: [], rhel: [], patching: [], aws: [], provision: [], satellite: [] };
    data.component_config = {};
    data.component_options = {};
    if (keepHubHarden) {
      data.component_options = { aap: ['dedicated_hub_postgres'] };
      if (hubHardenCfg) data.component_config.aap_hub_harden = hubHardenCfg;
    }
    if (!data.git) data.git = {};
    data.git.vars_only = false;
    // Hub/AAP-tabs-only never git-pushes — JSON may still say auto_push: true.
    data.git.auto_push = false;
  } else if (!Array.isArray(data.components) || data.components.length === 0) {
    if (Array.isArray(data.platform) && data.platform.length > 0) {
      data.components = data.platform.includes('all') ? ['all'] : data.platform;
    } else if (data.component) {
      data.components = [data.component];
    } else {
      data.components = [];
    }
  }

  // Do not set component=all.
  // infra.automation_development_office.bootstrap_generate_env_vars treats preflight.component as an exact component list
  // and will generate vars_all.yml instead of expanding platform=all.
  if (data.components.includes('all')) {
    delete data.component;
    data.platform = ['all'];
  } else if (data.components.length > 0) {
    data.component = data.components[0];
    data.platform = data.components;
  } else {
    delete data.component;
    data.platform = [];
  }
  pruneInactiveComponentApps(data);

  if (!data.git) data.git = {};
  if (!hubUpdateCollectionOnly && data.git.auto_push === undefined) {
    // Matches blank-form GIT_FORM_DEFAULTS. Explicit true/false from UI or JSON win.
    data.git.auto_push = GIT_FORM_DEFAULTS.auto_push;
  }
  // Missing key keeps the historical skip. Explicit true or false is kept.
  data.git.skip_tls_verify = resolveGitSkipTls(data.git.skip_tls_verify, { omittedSkips: true });
  // Controller Git TLS bypass is never inherited from Preflight Git skip TLS.
  // Legacy / omitted keys → false. Only explicit true authorizes Contoller-wide AWX_TASK_ENV.
  data.git.controller_skip_tls_verify = data.git.controller_skip_tls_verify === true;
  if (data.git.overwrite_generated === undefined) data.git.overwrite_generated = false;
  if (data.git.vars_only === undefined) data.git.vars_only = false;
  data.git.refresh_controller_dependencies = data.git.refresh_controller_dependencies === true
    || data?.aap?.force_controller_collection_refresh === true;
  if (!data.aap) data.aap = {};
  data.aap.force_controller_collection_refresh = data.aap.force_controller_collection_refresh === true
    || data.git.refresh_controller_dependencies === true;
  data.git.refresh_controller_dependencies = data.aap.force_controller_collection_refresh === true;
  normalizeGitOverrides(data.git);
  if (data.git.token === undefined) data.git.token = '';
  if (data.git.username === undefined) data.git.username = '';

  // Survey choices for job templates. group_vars copies are opt-in.
  data.additional_environments = normalizeAdditionalEnvironments(data.additional_environments);
  data.additional_environments_create_group_vars = data.additional_environments_create_group_vars === true
    || data.additional_environments_create_group_vars === 'true';

  if (!data.vault) data.vault = {};
  if (data.vault.encrypt === undefined) data.vault.encrypt = true;

  if (data.aap.enabled === undefined) data.aap.enabled = true;
  if (data.aap.skip_tls_verify === undefined) data.aap.skip_tls_verify = false;
  if (!data.aap.organization) data.aap.organization = 'ADO';
  data.aap.inventory = normalizeOrgScopedName(data.aap.inventory, data.aap.organization, 'inventory');
  data.aap.project = normalizeOrgScopedName(data.aap.project, data.aap.organization, 'project');
  data.aap.vault_credential_name = normalizeOrgScopedName(data.aap.vault_credential_name, data.aap.organization, 'vault');
  if (data.aap.hub_publish_ado_collection === undefined) data.aap.hub_publish_ado_collection = false;
  if (data.aap.hub_publish_preflight_collections === undefined) {
    data.aap.hub_publish_preflight_collections = false;
  }
  if (!Array.isArray(data.aap.hub_publish_preflight_collection_names)) {
    data.aap.hub_publish_preflight_collection_names = data.aap.hub_publish_preflight_collections
      ? [...PREFLIGHT_HUB_COLLECTION_OPTIONS]
      : [];
  }
  if (data.aap.hub_mark_ado_validated === undefined) data.aap.hub_mark_ado_validated = false;
  if (data.aap.hub_force_ado_collection_update === undefined) data.aap.hub_force_ado_collection_update = false;
  if (data.aap.force_controller_collection_refresh === undefined) {
    data.aap.force_controller_collection_refresh = data.git?.refresh_controller_dependencies === true;
  }
  data.aap.force_controller_collection_refresh = data.aap.force_controller_collection_refresh === true;
  data.aap.hub_mark_ado_validated = data.aap.hub_publish_ado_collection === true;
  // Optional Hub EE push — local image by default; hub_ee_pull enables remote ghcr pull first
  if (data.aap.hub_push_ee === undefined) data.aap.hub_push_ee = false;
  // Prefer explicit hub block when present (Download JSON / import shape).
  if (data.hub && typeof data.hub === 'object') {
    if (data.hub.hostname && !String(data.aap.hub_hostname || '').trim()) {
      data.aap.hub_hostname = data.hub.hostname;
    }
    if (data.hub.registry && !String(data.aap.hub_ee_registry || '').trim()) {
      data.aap.hub_ee_registry = data.hub.registry;
    }
    if (data.hub.publish_ado_collection === true) {
      data.aap.hub_publish_ado_collection = true;
      data.aap.hub_mark_ado_validated = true;
    }
    if (data.hub.publish_preflight_collections !== undefined) {
      data.aap.hub_publish_preflight_collections = data.hub.publish_preflight_collections === true;
    }
    if (Array.isArray(data.hub.publish_preflight_collection_names)) {
      data.aap.hub_publish_preflight_collection_names = data.hub.publish_preflight_collection_names;
    }
    if (Array.isArray(data.aap.hub_publish_preflight_collection_names)) {
      data.aap.hub_publish_preflight_collection_names = ensureHubPublishRequiredNames(
        data.aap.hub_publish_preflight_collection_names
      );
    }
    if (data.hub.force_ado_collection_update !== undefined) {
      data.aap.hub_force_ado_collection_update = data.hub.force_ado_collection_update === true;
    }
    if (data.hub.update_only !== undefined) {
      data.aap.hub_update_collection_only = data.hub.update_only === true;
    }
    if (data.hub.push_ee !== undefined) {
      data.aap.hub_push_ee = data.hub.push_ee === true;
    }
    if (data.hub.ee && typeof data.hub.ee === 'object') {
      const ee = data.hub.ee;
      if (ee.source_image) data.aap.hub_ee_source_image = ee.source_image;
      if (ee.name) data.aap.hub_ee_name = ee.name;
      if (ee.tag) data.aap.hub_ee_tag = ee.tag;
      if (ee.pull !== undefined) data.aap.hub_ee_pull = ee.pull === true;
      if (ee.create_execution_environment !== undefined) {
        data.aap.hub_ee_create_execution_environment = ee.create_execution_environment !== false;
      }
      if (ee.execution_environment_name) {
        data.aap.hub_ee_execution_environment_name = ee.execution_environment_name;
      }
      if (ee.description) data.aap.hub_ee_description = ee.description;
    }
  }
  const HUB_EE_BAKED_SOURCE = 'docker-archive:/opt/ado-ee/ado-ee.docker.tar';
  const HUB_EE_REGISTRY_SOURCE = 'ghcr.io/automation-development-office/ado-ee:latest';
  const hubOrg = data.aap.organization || 'ADO';
  // Registry image name must be lowercase (ado-ee). Contoller EE object may stay ORG-ee.
  const defaultHubEeName = DEFAULT_HUB_EE_IMAGE_NAME;
  const defaultControllerEeName = `${String(hubOrg).trim() || 'ADO'}-ee`;
  const defaultHubEeDescription =
    'ADO Contoller execution environment based on the supported RHEL 9 AAP EE. '
    + 'Preloads Ansible collections used by infra.automation_development_office bootstrap and lab jobs '
    + '(ansible.controller, ansible.posix, kubernetes.k8s, redhat.openshift, community.general, '
    + 'amazon.aws, and related dependencies) so Contoller can run disconnected without Galaxy pulls.';
  if (
    data.aap.hub_ee_name === undefined
    || !String(data.aap.hub_ee_name || '').trim()
    || data.aap.hub_ee_name === 'ADO-ee'
  ) {
    data.aap.hub_ee_name = defaultHubEeName;
  } else {
    data.aap.hub_ee_name = normalizeHubImageName(data.aap.hub_ee_name);
  }
  if (data.aap.hub_ee_tag === undefined) data.aap.hub_ee_tag = 'latest';
  if (data.aap.hub_ee_registry === undefined) data.aap.hub_ee_registry = '';
  if (data.aap.hub_hostname === undefined) data.aap.hub_hostname = '';
  if (data.aap.hub_hostname_manual === undefined) data.aap.hub_hostname_manual = false;
  data.aap.hub_hostname_manual = data.aap.hub_hostname_manual === true;
  // Hub hostname auto-discovers from Contoller AAP Hostname unless operator set Hub manually.
  data.aap.hub_hostname = resolveHubHostnameFromAap(data.aap);
  if (
    data.aap.hub_hostname_manual !== true
    || !String(data.aap.hub_ee_registry || '').trim()
  ) {
    data.aap.hub_ee_registry = data.aap.hub_hostname;
  } else {
    data.aap.hub_ee_registry = hostnameFromUrl(data.aap.hub_ee_registry)
      || String(data.aap.hub_ee_registry).trim();
  }
  if (data.aap.hub_ee_pull === undefined) data.aap.hub_ee_pull = false;
  data.aap.hub_ee_pull = data.aap.hub_ee_pull === true;
  // Disconnected default: baked archive. Pull checkbox → ghcr (or keep a custom registry ref).
  {
    const src = String(data.aap.hub_ee_source_image || '').trim();
    if (data.aap.hub_ee_pull) {
      if (!src || src.startsWith('docker-archive:')) {
        data.aap.hub_ee_source_image = HUB_EE_REGISTRY_SOURCE;
      }
    } else if (!src || /^ghcr\.io\//i.test(src)) {
      data.aap.hub_ee_source_image = HUB_EE_BAKED_SOURCE;
    }
  }
  if (data.aap.hub_ee_create_execution_environment === undefined) {
    data.aap.hub_ee_create_execution_environment = true;
  }
  if (
    data.aap.hub_ee_execution_environment_name === undefined
    || !String(data.aap.hub_ee_execution_environment_name || '').trim()
    || data.aap.hub_ee_execution_environment_name === 'ado-ee'
  ) {
    data.aap.hub_ee_execution_environment_name = defaultControllerEeName;
  } else {
    data.aap.hub_ee_execution_environment_name = normalizeOrgScopedName(
      data.aap.hub_ee_execution_environment_name,
      hubOrg,
      'ee'
    );
  }
  if (data.aap.hub_ee_description === undefined || !String(data.aap.hub_ee_description || '').trim()) {
    data.aap.hub_ee_description = defaultHubEeDescription;
  }
  data.hub = {
    name: `${hubOrg}-hub`,
    hostname: data.aap.hub_hostname,
    registry: data.aap.hub_ee_registry,
    publish_ado_collection: data.aap.hub_publish_ado_collection === true,
    publish_preflight_collections: data.aap.hub_publish_preflight_collections === true,
    publish_preflight_collection_names: data.aap.hub_publish_preflight_collections === true
      && Array.isArray(data.aap.hub_publish_preflight_collection_names)
      ? data.aap.hub_publish_preflight_collection_names
      : [],
    force_ado_collection_update: data.aap.hub_force_ado_collection_update === true,
    mark_ado_validated: data.aap.hub_mark_ado_validated === true,
    update_only: data.aap.hub_update_collection_only === true,
    push_ee: data.aap.hub_push_ee === true
  };
  if (data.aap.hub_push_ee === true) {
    data.hub.ee = {
      source_image: data.aap.hub_ee_source_image,
      name: data.aap.hub_ee_name,
      tag: data.aap.hub_ee_tag,
      pull: data.aap.hub_ee_pull === true,
      create_execution_environment: data.aap.hub_ee_create_execution_environment !== false,
      execution_environment_name: data.aap.hub_ee_execution_environment_name,
      description: data.aap.hub_ee_description
    };
  }
  if (data.aap.galaxy_setup_enabled === undefined) data.aap.galaxy_setup_enabled = false;
  if (data.aap.ignore_galaxy_cert === undefined) data.aap.ignore_galaxy_cert = false;
  if (data.aap.galaxy_hub_token === undefined) data.aap.galaxy_hub_token = '';
  if (!data.aap.galaxy_user_account || typeof data.aap.galaxy_user_account !== 'object') {
    data.aap.galaxy_user_account = {
      enabled: false,
      username: '',
      password: '',
      email: '',
      is_superuser: false
    };
  }
  if (data.aap.galaxy_user_account.enabled === undefined) data.aap.galaxy_user_account.enabled = false;
  if (
    data.aap.galaxy_setup_enabled === true
    && (!Array.isArray(data.aap.galaxy_credentials) || data.aap.galaxy_credentials.length === 0)
  ) {
    data.aap.galaxy_credentials = buildDefaultGalaxyCredentials(
      data.aap.organization || 'ADO',
      galaxyHubHostnameForCredentials(data.aap)
    );
  }
  if (!data.aap.container_registry_credential || typeof data.aap.container_registry_credential !== 'object') {
    const org = data.aap.organization || 'ADO';
    data.aap.container_registry_credential = {
      enabled: true,
      name: `${org}-EE`,
      credential_type: 'Container Registry',
      host: String(data.aap.hostname || '').replace(/\/+$/, ''),
      username: '',
      password: '',
      verify_ssl: !data.aap.skip_tls_verify
    };
  }
  // If skip_tls_verify is set globally and the registry credential still has verify_ssl=true
  // (e.g. loaded from an old saved JSON), flip it to false so EE pulls work on self-signed clusters.
  if (data.aap.skip_tls_verify === true && data.aap.container_registry_credential.verify_ssl === true) {
    data.aap.container_registry_credential.verify_ssl = false;
  }
  // Effective Galaxy token: explicit override, else inherited General OAuth for same-instance Hub.
  // Server re-resolves eligibility from hostnames — never trusts a client compatibility flag alone.
  // Registry password falls back to administrator password only (never OAuth / Hub token).
  if (data.aap.galaxy_setup_enabled === true) {
    applyEffectiveGalaxyAuthForExecution(data);
    const sharedHubToken = String(data.aap.galaxy_hub_token || '').trim()
      || resolveEffectiveGalaxyToken(data.aap).token;
    const generalUser = String(data.aap.admin_username || 'admin').trim() || 'admin';
    const hubHost = galaxyHubHostnameForCredentials(data.aap);
    if (Array.isArray(data.aap.galaxy_credentials)) {
      data.aap.galaxy_credentials = data.aap.galaxy_credentials.map((credential) => {
        if (!credential || typeof credential !== 'object') return credential;
        const next = { ...credential };
        if (!String(next.token || '').trim() && sharedHubToken) {
          next.token = sharedHubToken;
        }
        if (hubHost && next.id && next.id !== 'galaxy' && next.name !== 'Ansible Galaxy') {
          const contentPath = {
            validated: 'validated',
            published: 'published',
            community: 'community',
            certified: 'rh-certified'
          }[next.id];
          if (contentPath) {
            next.url = `https://${hubHost}/api/galaxy/content/${contentPath}/`;
          }
        }
        return next;
      });
    }
    // Registry username/host defaults only — password never inherits OAuth/Galaxy tokens.
    const registry = data.aap.container_registry_credential;
    if (registry && typeof registry === 'object' && registry.enabled !== false) {
      if (!String(registry.username || '').trim()) registry.username = generalUser;
      if (!String(registry.host || '').trim()) {
        registry.host = hubHost || hostnameFromUrl(data.aap.hostname);
      }
    }
  } else {
    data.aap.galaxy_credentials = [];
  }
  // Hub EE (and Galaxy setup) may use admin password when registry password is empty.
  // Never copies OAuth / Galaxy tokens into registry credentials.
  applyRegistryCredentialFallbacksForExecution(data);
  if (!Array.isArray(data.aap.additional_credentials)) data.aap.additional_credentials = [];
  data.aap.additional_credentials = data.aap.additional_credentials.map(({ id, ...credential }) => credential);
  if (!data.aap.machine_credential) data.aap.machine_credential = {};
  data.aap.machine_credential.name = normalizeOrgScopedName(data.aap.machine_credential.name, data.aap.organization, 'machine');
  if (!data.aap.machine_credential.username) data.aap.machine_credential.username = 'cloud-user';
  if (data.aap.machine_credential.ssh_key_data === undefined) data.aap.machine_credential.ssh_key_data = '';
  if (data.aap.machine_credential.ssh_key_unlock === undefined) data.aap.machine_credential.ssh_key_unlock = '';
  if (data.aap.machine_credential.become_method === undefined) data.aap.machine_credential.become_method = 'sudo';
  if (!data.aap.machine_credential.become_username) data.aap.machine_credential.become_username = 'root';
  if (data.aap.machine_credential.become_password === undefined) data.aap.machine_credential.become_password = '';
  if (!data.aap.git_branch) data.aap.git_branch = 'main';

  if (!data.component_config) data.component_config = {};
  hydrateSelectedComponentConfigs(data);
  if (installAapRequested(data)) stripAutoSelectedAapComponent(data);
  const selectedComponentApps = selectedComponentAppsFrom(data);

  if (selectedComponentApps.includes('satellite')) {
    if (!data.component_config.satellite) data.component_config.satellite = {};
    if (data.component_config.satellite.service_account_username === undefined) {
      data.component_config.satellite.service_account_username = '';
    }
    if (data.component_config.satellite.service_account_password === undefined) {
      data.component_config.satellite.service_account_password = '';
    }
    if (data.component_config.satellite.admin_password === undefined) {
      data.component_config.satellite.admin_password = '';
    }
    if (data.component_config.satellite.validate_certs === undefined) {
      data.component_config.satellite.validate_certs = false;
    }
    if (data.component_config.satellite.dynamic_inventory_enabled === undefined) {
      data.component_config.satellite.dynamic_inventory_enabled = false;
    }
    if (!data.component_config.satellite.credential_name) {
      data.component_config.satellite.credential_name = 'ADO Satellite Service Account';
    }
    if (!data.component_config.satellite.inventory_source_name) {
      data.component_config.satellite.inventory_source_name = 'ADO Satellite Dynamic Inventory';
    }
    if (data.component_config.satellite.inventory_overwrite === undefined) {
      data.component_config.satellite.inventory_overwrite = true;
    }
    if (data.component_config.satellite.inventory_overwrite_vars === undefined) {
      data.component_config.satellite.inventory_overwrite_vars = true;
    }
    if (data.component_config.satellite.inventory_update_on_launch === undefined) {
      data.component_config.satellite.inventory_update_on_launch = true;
    }
    data.component_config.satellite.inventory_update_cache_timeout = normalizeNonNegativeInt(
      data.component_config.satellite.inventory_update_cache_timeout,
      0
    );
    data.component_config.satellite.inventory_verbosity = normalizeVerbosity(
      data.component_config.satellite.inventory_verbosity
    );
    if (data.component_config.satellite.inventory_host_filter === undefined) {
      data.component_config.satellite.inventory_host_filter = '';
    }
    if (!data.component_config.satellite.oidc) {
      data.component_config.satellite.oidc = {};
    }
    if (!data.component_config.satellite.oidc.client_id) {
      data.component_config.satellite.oidc.client_id = 'ado-satellite';
    }
    if (!data.component_config.satellite.oidc.realm) {
      data.component_config.satellite.oidc.realm = data.component_config.satellite.oidc.realm || '';
    }
    if (data.component_config.satellite.oidc.keycloak_url === undefined) {
      data.component_config.satellite.oidc.keycloak_url = '';
    }
    if (data.component_config.satellite.oidc.issuer === undefined) {
      data.component_config.satellite.oidc.issuer = '';
    }
    if (data.component_config.satellite.oidc.client_secret === undefined) {
      data.component_config.satellite.oidc.client_secret = '';
    }
    if (!data.component_config.satellite.oidc.admin_user) {
      data.component_config.satellite.oidc.admin_user = 'admin';
    }
    if (data.component_config.satellite.oidc.admin_password === undefined) {
      data.component_config.satellite.oidc.admin_password = '';
    }
    if (data.component_config.satellite.oidc.create_client === undefined) {
      data.component_config.satellite.oidc.create_client = true;
    }
    if (data.component_config.satellite.oidc.validate_certs === undefined) {
      data.component_config.satellite.oidc.validate_certs = false;
    }
    const satOptions = data.component_options?.satellite || [];
    if (satOptions.includes('satellite_dynamic_inventory')) {
      if (data.component_config.satellite.dynamic_inventory_enabled === undefined) {
        data.component_config.satellite.dynamic_inventory_enabled = true;
      }
    } else if (data.component_config.satellite.dynamic_inventory_enabled === undefined) {
      data.component_config.satellite.dynamic_inventory_enabled = false;
    }
  }

  if (selectedComponentApps.includes('idm')) {
    if (!data.component_config.idm) data.component_config.idm = {};
    delete data.component_config.idm.storage;
    if (data.component_config.idm.replica_hostname === undefined) data.component_config.idm.replica_hostname = '';
    if (data.component_config.idm.replica_install_dns === undefined) data.component_config.idm.replica_install_dns = true;
    if (data.component_config.idm.replica_install_ca === undefined) data.component_config.idm.replica_install_ca = true;
    if (data.component_config.idm.auto_forwarders === undefined) data.component_config.idm.auto_forwarders = true;
    if (data.component_config.idm.custom_cert_file === undefined) data.component_config.idm.custom_cert_file = '';
    if (data.component_config.idm.custom_cert_key_file === undefined) data.component_config.idm.custom_cert_key_file = '';
    if (data.component_config.idm.custom_cert_chain_file === undefined) data.component_config.idm.custom_cert_chain_file = '';
    if (data.component_config.idm.ad_domain === undefined) data.component_config.idm.ad_domain = '';
    if (data.component_config.idm.ad_dc_hostname === undefined) data.component_config.idm.ad_dc_hostname = '';
    if (data.component_config.idm.ad_dc_ip === undefined) data.component_config.idm.ad_dc_ip = '';
    if (data.component_config.idm.ad_admin === undefined) data.component_config.idm.ad_admin = 'Administrator';
    if (data.component_config.idm.ad_admin_password === undefined) data.component_config.idm.ad_admin_password = '';
    if (data.component_config.idm.ad_two_way === undefined) data.component_config.idm.ad_two_way = true;
    if (data.component_config.idm.ad_configure_groups === undefined) data.component_config.idm.ad_configure_groups = true;
    if (data.component_config.idm.ad_map_group === undefined) data.component_config.idm.ad_map_group = '';
    if (data.component_config.idm.ad_map_admins_group === undefined) data.component_config.idm.ad_map_admins_group = '';
    if (data.component_config.idm.skip_tls_verify === undefined) data.component_config.idm.skip_tls_verify = false;
  }

  if (!data.openshift) data.openshift = {};
  if (data.openshift.skip_tls_verify === undefined) data.openshift.skip_tls_verify = true;
  if (data.openshift.token === undefined) data.openshift.token = '';
  if (data.openshift.admin_username === undefined) data.openshift.admin_username = 'admin';
  if (data.openshift.admin_password === undefined) data.openshift.admin_password = '';
  if (data.openshift.admin_role === undefined) data.openshift.admin_role = 'cluster-admin';
  if (data.openshift.banner_text === undefined) data.openshift.banner_text = 'Hello! ADO OpenShift';
  if (data.openshift.banner_location === undefined) data.openshift.banner_location = 'BannerTop';
  if (data.openshift.banner_background_color === undefined) data.openshift.banner_background_color = '#1f7a1f';
  if (data.openshift.banner_text_color === undefined) data.openshift.banner_text_color = '#ffffff';
  if (data.openshift.banner_state === undefined) data.openshift.banner_state = 'add';
  if (!data.openshift.oauth_rhbk || typeof data.openshift.oauth_rhbk !== 'object') {
    data.openshift.oauth_rhbk = { idp_name: 'Keycloak' };
  }
  if (!String(data.openshift.oauth_rhbk.idp_name || '').trim()) {
    data.openshift.oauth_rhbk.idp_name = 'Keycloak';
  }
  if (data.openshift.oauth_rhbk.client_id === undefined) data.openshift.oauth_rhbk.client_id = '';
  if (data.openshift.oauth_rhbk.keycloak_hostname === undefined) data.openshift.oauth_rhbk.keycloak_hostname = '';
  // No lab realm default: empty inherits the RHBK realm, or must be set for an existing Keycloak.
  if (data.openshift.oauth_rhbk.realm === undefined) data.openshift.oauth_rhbk.realm = '';
  if (data.openshift.oauth_rhbk.admin_user === undefined) data.openshift.oauth_rhbk.admin_user = '';
  if (data.openshift.oauth_rhbk.admin_password === undefined) data.openshift.oauth_rhbk.admin_password = '';
  // verify_ssl is left as sent: absent/blank means "verify" (the role default), and an
  // existing explicit value in the bootstrap repo is not overwritten by a default.
  if (data.openshift.oauth_rhbk.extra_scopes === undefined) data.openshift.oauth_rhbk.extra_scopes = 'groups';
  if (data.openshift.oauth_rhbk.mapping_method === undefined) data.openshift.oauth_rhbk.mapping_method = 'claim';
  if (data.openshift.oauth_rhbk.fetch_client_secret === undefined) {
    data.openshift.oauth_rhbk.fetch_client_secret = true;
  }
  if (!data.openshift.ldap_auth || typeof data.openshift.ldap_auth !== 'object') {
    data.openshift.ldap_auth = { idp_name: 'LDAP_IDM' };
  }
  if (!String(data.openshift.ldap_auth.idp_name || '').trim()) {
    data.openshift.ldap_auth.idp_name = 'LDAP_IDM';
  }
  if (data.openshift.ldap_auth.connection_url === undefined) {
    data.openshift.ldap_auth.connection_url = data.openshift.ldap_auth.connection_url || '';
  }
  if (data.openshift.ldap_auth.bind_dn === undefined) {
    data.openshift.ldap_auth.bind_dn = 'cn=Directory Manager';
  }
  if (data.openshift.ldap_auth.bind_credential === undefined) {
    data.openshift.ldap_auth.bind_credential = '';
  }
  if (data.openshift.ldap_auth.users_dn === undefined) {
    data.openshift.ldap_auth.users_dn = '';
  }
  if (data.openshift.ldap_auth.username_ldap_attribute === undefined) {
    data.openshift.ldap_auth.username_ldap_attribute = 'uid';
  }
  if (data.openshift.ldap_auth.mapping_method === undefined) {
    data.openshift.ldap_auth.mapping_method = 'claim';
  }
  if (data.openshift.ldap_auth.insecure === undefined) data.openshift.ldap_auth.insecure = false;
  data.openshift.agent_installer = normalizeAgentInstaller(data.openshift.agent_installer || {});

  if (!data.component_config.cert_manager) data.component_config.cert_manager = {};
  if (data.component_config.cert_manager.mode === undefined) data.component_config.cert_manager.mode = 'cert';
  if (data.component_config.cert_manager.tls_crt === undefined) data.component_config.cert_manager.tls_crt = '';
  if (data.component_config.cert_manager.tls_key === undefined) data.component_config.cert_manager.tls_key = '';
  if (data.component_config.cert_manager.idm_acme_directory_url === undefined) data.component_config.cert_manager.idm_acme_directory_url = '';
  if (data.component_config.cert_manager.idm_ca_bundle_file === undefined) data.component_config.cert_manager.idm_ca_bundle_file = '';
  if (data.component_config.cert_manager.awspca_namespace === undefined) data.component_config.cert_manager.awspca_namespace = 'cert-manager';
  if (data.component_config.cert_manager.awspca_secret_name === undefined) data.component_config.cert_manager.awspca_secret_name = 'awspca-creds';
  if (data.component_config.cert_manager.awspca_issuer_name === undefined) data.component_config.cert_manager.awspca_issuer_name = 'awspca-clusterissuer';
  if (data.component_config.cert_manager.awspca_region === undefined) data.component_config.cert_manager.awspca_region = 'us-gov-west-1';
  if (data.component_config.cert_manager.awspca_pca_arn === undefined) data.component_config.cert_manager.awspca_pca_arn = '';
  if (data.component_config.cert_manager.awspca_access_key_id === undefined) data.component_config.cert_manager.awspca_access_key_id = '';
  if (data.component_config.cert_manager.awspca_secret_access_key === undefined) data.component_config.cert_manager.awspca_secret_access_key = '';
  if (data.component_config.cert_manager.idm_ca_bundle_filename === undefined) data.component_config.cert_manager.idm_ca_bundle_filename = '';
  if (data.component_config.cert_manager.idm_ca_bundle_content_base64 === undefined) {
    data.component_config.cert_manager.idm_ca_bundle_content_base64 = '';
  }
  if (data.component_config.cert_manager.update_default_ingress === undefined) {
    data.component_config.cert_manager.update_default_ingress = false;
  }
  if (data.component_config.cert_manager.trust_ca_clusterwide === undefined) {
    data.component_config.cert_manager.trust_ca_clusterwide = true;
  }
  if (data.component_config.cert_manager.ingress_tls_crt === undefined) data.component_config.cert_manager.ingress_tls_crt = '';
  if (data.component_config.cert_manager.ingress_tls_key === undefined) data.component_config.cert_manager.ingress_tls_key = '';
  if (data.component_config.cert_manager.ingress_ca_crt === undefined) data.component_config.cert_manager.ingress_ca_crt = '';

  // UI option for Default Ingress Cert tab when only the config flag is set.
  // Do not auto-select Certificate Manager — ingress alone must not map to deploy.
  if (data.component_config.cert_manager.update_default_ingress === true) {
    if (!Array.isArray(data.component_options?.openshift)) {
      data.component_options = data.component_options || {};
      data.component_options.openshift = [];
    }
    if (!data.component_options.openshift.includes('update_default_ingress')) {
      data.component_options.openshift.push('update_default_ingress');
    }
  }

  if (!data.pre_installs) data.pre_installs = {};
  if (data.pre_installs.install_aap === undefined) data.pre_installs.install_aap = false;
  // Support legacy boolean openshift_agent + new object shape
  if (typeof data.pre_installs.openshift_agent === 'boolean') {
    data.pre_installs.openshift_agent_enabled = data.pre_installs.openshift_agent;
    data.pre_installs.openshift_agent = {
      api_host: '',
      pull_secret: '',
      ssh_public_key: ''
    };
  }
  if (data.pre_installs.openshift_agent_enabled === undefined) {
    data.pre_installs.openshift_agent_enabled = false;
  }
  if (!data.pre_installs.aap || typeof data.pre_installs.aap !== 'object') {
    data.pre_installs.aap = {
      license_mode: 'none',
      subscription_manifest_file: '',
      subscription_manifest_content_base64: '',
      subscription_manifest_encoding: 'base64',
      rhn_username: '',
      rhn_password: ''
    };
  }
  if (!data.pre_installs.openshift_agent || typeof data.pre_installs.openshift_agent !== 'object') {
    data.pre_installs.openshift_agent = {
      api_host: '',
      pull_secret: '',
      ssh_public_key: ''
    };
  }
  if (!data.component_config.aap) data.component_config.aap = {};
  if (data.component_config.aap.replicas === undefined || data.component_config.aap.replicas === null || data.component_config.aap.replicas === '') {
    data.component_config.aap.replicas = 1;
  }
  if (!data.component_config.aap.operator_scope) {
    data.component_config.aap.operator_scope = 'all_namespaces';
  }
  const preAap = data.pre_installs.aap;
  // Contoller/patching against an existing AAP must not inherit a sticky
  // install_during_bootstrap from older payloads. Only Install AAP opts in.
  data.component_config.aap.install_during_bootstrap = data.pre_installs.install_aap === true;
  if (preAap.license_mode && preAap.license_mode !== 'none') {
    data.component_config.aap.license_mode = preAap.license_mode;
  }
  if (preAap.subscription_manifest_file) {
    data.component_config.aap.subscription_manifest_file = preAap.subscription_manifest_file;
  }
  if (preAap.subscription_manifest_content_base64) {
    data.component_config.aap.subscription_manifest_content_base64 = preAap.subscription_manifest_content_base64;
  }
  if (preAap.subscription_manifest_encoding) {
    data.component_config.aap.subscription_manifest_encoding = preAap.subscription_manifest_encoding;
  }
  if (preAap.rhn_username) data.component_config.aap.rhn_username = preAap.rhn_username;
  if (preAap.rhn_password) data.component_config.aap.rhn_password = preAap.rhn_password;
  [
    'install_target',
    'standalone_hostname',
    'standalone_database_hostname',
    'aap_setup_bundle_dir',
    'aap_setup_bundle_file',
    'aap_setup_ssh_user',
    'aap_setup_ssh_password',
    'aap_setup_ssh_private_key_secret',
    'aap_gateway_cert_path',
    'aap_gateway_key_path'
  ].forEach((key) => {
    const current = data.component_config.aap[key];
    if ((current === undefined || current === '') && preAap[key]) {
      data.component_config.aap[key] = preAap[key];
    }
  });
  if (
    data.component_config.aap.aap_setup_containerized === undefined
    && preAap.aap_setup_containerized !== undefined
  ) {
    data.component_config.aap.aap_setup_containerized = preAap.aap_setup_containerized;
  }

  // Mirror agent summary into agent_installer when enabled
  if (data.pre_installs.openshift_agent_enabled) {
    if (!data.openshift) data.openshift = {};
    if (!data.openshift.agent_installer || typeof data.openshift.agent_installer !== 'object') {
      data.openshift.agent_installer = {};
    }
    const summary = data.pre_installs.openshift_agent;
    if (summary.pull_secret && !data.openshift.agent_installer.pull_secret) {
      data.openshift.agent_installer.pull_secret = summary.pull_secret;
    }
    if (summary.ssh_public_key && !data.openshift.agent_installer.ssh_public_key) {
      data.openshift.agent_installer.ssh_public_key = summary.ssh_public_key;
    }
    if (summary.api_host && !data.openshift.api_host) {
      data.openshift.api_host = summary.api_host;
    }
    // Keep summary in sync with agent installer
    data.pre_installs.openshift_agent = {
      api_host: summary.api_host || data.openshift.api_host || '',
      pull_secret: summary.pull_secret || data.openshift.agent_installer.pull_secret || '',
      ssh_public_key: summary.ssh_public_key || data.openshift.agent_installer.ssh_public_key || ''
    };
  }

  // Ensure selected component configs keep a replicas default for form/CLI builds.
  const replicaSkip = new Set(['rhel', 'satellite', 'idm', 'compliance', 'stig', 'patching']);
  Object.keys(data.component_config || {}).forEach(name => {
    if (replicaSkip.has(name)) return;
    const cfg = data.component_config[name];
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return;
    if (cfg.replicas === undefined || cfg.replicas === null || cfg.replicas === '') {
      cfg.replicas = 1;
    }
  });

  if (data.openshift.htpasswd_action === undefined) data.openshift.htpasswd_action = 'add';
  if (!String(data.openshift.htpasswd_idp_name || '').trim()) {
    data.openshift.htpasswd_idp_name = 'htpasswd-admin';
  }
  if (!String(data.openshift.htpasswd_secret || '').trim()) {
    data.openshift.htpasswd_secret = `${data.openshift.htpasswd_idp_name}-secret`;
  }
  if (!Array.isArray(data.openshift.htpasswd_users) || data.openshift.htpasswd_users.length === 0) {
    data.openshift.htpasswd_users = [{
      name: data.openshift.admin_username || 'admin',
      password: data.openshift.admin_password || '',
      role: data.openshift.admin_role || 'cluster-admin'
    }];
  } else {
    // Keep legacy single-admin fields synced from first user
    const first = data.openshift.htpasswd_users[0] || {};
    if (first.name) data.openshift.admin_username = first.name;
    if (first.password !== undefined) data.openshift.admin_password = first.password;
    if (first.role) data.openshift.admin_role = first.role;
  }

  if (data.component_config.grafana) {
    if (!Array.isArray(data.component_config.grafana.folders)) {
      data.component_config.grafana.folders = [];
    }
    // Expand first folder into legacy single-folder fields for older playbooks
    if (data.component_config.grafana.folders.length > 0) {
      const firstFolder = data.component_config.grafana.folders[0] || {};
      if (!data.component_config.grafana.folder_name && firstFolder.name) {
        data.component_config.grafana.folder_name = firstFolder.name;
      }
      if (!data.component_config.grafana.dashboards_source && firstFolder.source) {
        data.component_config.grafana.dashboards_source = firstFolder.source;
      }
    }
    const dbType = String(data.component_config.grafana.database_type || 'sqlite').toLowerCase();
    data.component_config.grafana.database_type = (dbType === 'postgres') ? 'postgres' : 'sqlite';
    if (data.component_config.grafana.database_provision === undefined) {
      data.component_config.grafana.database_provision = true;
    }
    if (!data.component_config.grafana.postgres_storage_size) {
      data.component_config.grafana.postgres_storage_size = '5Gi';
    }
    if (!data.component_config.grafana.postgres_database) {
      data.component_config.grafana.postgres_database = 'grafana';
    }
    if (!data.component_config.grafana.postgres_user) {
      data.component_config.grafana.postgres_user = 'grafana';
    }
    if (!data.component_config.grafana.email || typeof data.component_config.grafana.email !== 'object') {
      data.component_config.grafana.email = { enabled: false };
    } else {
      const email = data.component_config.grafana.email;
      // Accept either smtp_* or legacy short keys
      if (email.smtp_host === undefined && email.host !== undefined) email.smtp_host = email.host;
      if (email.smtp_port === undefined && email.port !== undefined) email.smtp_port = email.port;
      if (email.smtp_user === undefined && email.user !== undefined) email.smtp_user = email.user;
      if (email.smtp_password === undefined && email.password !== undefined) email.smtp_password = email.password;
    }
    if (!data.component_config.grafana.oidc || typeof data.component_config.grafana.oidc !== 'object') {
      data.component_config.grafana.oidc = { enabled: false };
    }
    if (data.component_config.grafana.oidc.attach_groups_scope !== true) {
      data.component_config.grafana.oidc.attach_groups_scope = false;
    }
  }

  if (data.component_config && data.component_config.gitlab && typeof data.component_config.gitlab === 'object') {
    if (data.component_config.gitlab.database_provision === undefined) {
      data.component_config.gitlab.database_provision = true;
    }
    if (!data.component_config.gitlab.postgres_storage_size) {
      data.component_config.gitlab.postgres_storage_size = '10Gi';
    }
    if (!data.component_config.gitlab.storage_size) {
      data.component_config.gitlab.storage_size = '50Gi';
    }
    if (!data.component_config.gitlab.tls_mode) {
      data.component_config.gitlab.tls_mode = 'edge';
    }
    if (data.component_config.gitlab.redis_provision === undefined) {
      data.component_config.gitlab.redis_provision = true;
    }
    if (!data.component_config.gitlab.redis_storage_size) {
      data.component_config.gitlab.redis_storage_size = '8Gi';
    }
    data.component_config.gitlab = normalizeGitlabOperator(normalizeGitlabObjectStorage(data.component_config.gitlab));
    const chartVersion = String(data.component_config.gitlab.chart_version || '').trim();
    if (!chartVersion || ['auto', 'detect', 'latest'].includes(chartVersion.toLowerCase())) {
      data.component_config.gitlab.chart_version = 'auto';
    }
  }
  if (data.component_config && data.component_config.zabbix && typeof data.component_config.zabbix === 'object') {
    const zabbixDb = String(data.component_config.zabbix.database_type || 'postgres').toLowerCase();
    data.component_config.zabbix.database_type = (zabbixDb === 'mysql' || zabbixDb === 'mariadb')
      ? 'mysql'
      : 'postgres';
    if (data.component_config.zabbix.database_provision === undefined) {
      data.component_config.zabbix.database_provision = true;
    }
    if (!data.component_config.zabbix.postgres_storage_size) {
      data.component_config.zabbix.postgres_storage_size = '10Gi';
    }
  }

  if (data.component_config.rhbk) {
    if (!Array.isArray(data.component_config.rhbk.clients)) {
      data.component_config.rhbk.clients = [];
    }
    // Sync first client into legacy single-client fields
    if (data.component_config.rhbk.skip_tls_verify === undefined) {
      data.component_config.rhbk.skip_tls_verify = false;
    }
    if (data.component_config.rhbk.federation_skip_tls_verify === undefined) {
      data.component_config.rhbk.federation_skip_tls_verify = false;
    }
    if (data.component_config.rhbk.federation_start_tls === undefined) {
      data.component_config.rhbk.federation_start_tls = false;
    }
    if (data.component_config.rhbk.clients.length > 0) {
      const firstClient = data.component_config.rhbk.clients[0] || {};
      const clientId = firstClient.id || firstClient.client_id || '';
      if (clientId && !data.component_config.rhbk.client) {
        data.component_config.rhbk.client = clientId;
      }
      if ((firstClient.name || firstClient.client_name) && !data.component_config.rhbk.client_name) {
        data.component_config.rhbk.client_name = firstClient.name || firstClient.client_name;
      }
      if (firstClient.redirect_uris && !data.component_config.rhbk.client_redirect_uris) {
        data.component_config.rhbk.client_redirect_uris = firstClient.redirect_uris;
      }
      if (firstClient.web_origins && !data.component_config.rhbk.client_web_origins) {
        data.component_config.rhbk.client_web_origins = firstClient.web_origins;
      }
    }
  }

  stripInactiveAapSections(data);

  const appsDomain = String(data.openshift?.apps_domain || '').trim();
  if (
    data.component_config?.acs
    && appsDomain
    && data.component_config.acs.hostname_manual !== true
  ) {
    data.component_config.acs.hostname = `central.${appsDomain}`;
  }

  if (!data.openshift) data.openshift = {};
  if (!data.openshift.discover_routes) {
    data.openshift.discover_routes = { scope: 'all', namespaces: '' };
  }
  if (!data.openshift.alternate_routes) {
    data.openshift.alternate_routes = {
      print_alt_routes: true,
      add_alt_routes: false,
      add_ingress_with_route: false,
      route_name_suffix: '-alt',
      route_labels: [],
      ingress_controller_name: 'default',
      force_replace: false
    };
  }
  if (Array.isArray(data.component_options?.openshift)) {
    if (data.component_options.openshift.includes('discover_routes_alt')) {
      data.component_options.openshift = [
        ...data.component_options.openshift.filter(option => option !== 'discover_routes_alt'),
        ...(data.component_options.openshift.includes('alternate_routes') ? [] : ['alternate_routes'])
      ];
      data.openshift.alternate_routes = {
        ...data.openshift.alternate_routes,
        print_alt_routes: data.openshift.alternate_routes.print_alt_routes ?? true,
        add_alt_routes: data.openshift.alternate_routes.add_alt_routes ?? true
      };
    }
  }

  return data;
}

function splitList(value) {
  if (Array.isArray(value)) return value.map(String).map(v => v.trim()).filter(Boolean);
  return String(value || '')
    .split(/[\n,]/)
    .map(v => v.trim())
    .filter(Boolean);
}

function ipToInt(ip) {
  const parts = String(ip || '').trim().split('.');
  if (parts.length !== 4) return null;
  let out = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const num = Number(part);
    if (num < 0 || num > 255) return null;
    out = ((out << 8) + num) >>> 0;
  }
  return out >>> 0;
}

function parseCidr(cidr) {
  const match = String(cidr || '').trim().match(/^([^/]+)\/(\d{1,2})$/);
  if (!match) return null;
  const base = ipToInt(match[1]);
  const prefix = Number(match[2]);
  if (base === null || prefix < 0 || prefix > 32) return null;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return { base, prefix, mask, network: base & mask };
}

function ipInCidr(ip, cidr) {
  const parsed = parseCidr(cidr);
  const value = ipToInt(ip);
  if (!parsed || value === null) return false;
  return ((value & parsed.mask) >>> 0) === (parsed.network >>> 0);
}

function normalizeMac(mac) {
  const raw = String(mac || '').trim().toLowerCase();
  if (!raw) return '';

  if (/[:|-]/.test(raw)) {
    const parts = raw.split(/[:|-]/).filter(Boolean);
    if (parts.length === 6 && parts.every(part => /^[0-9a-f]{1,2}$/i.test(part))) {
      return parts.map(part => part.padStart(2, '0')).join(':');
    }
    return raw;
  }

  const hex = raw.replace(/[^0-9a-f]/gi, '');
  if (hex.length === 12) {
    return hex.match(/.{1,2}/g).join(':');
  }
  return raw;
}

function isValidMac(mac) {
  return /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(normalizeMac(mac));
}

function parseKernelArguments(value) {
  return String(value || '')
    .split(/\n/)
    .map(line => line.replace(/^\s*-\s*/, '').trim())
    .filter(Boolean)
    .map(line => {
      const match = line.match(
        /^(?:operation:\s*)?(append|replace|delete)\s+(?:value:\s*)?(.+)$/i
      );
      if (match) {
        return {
          operation: match[1].toLowerCase(),
          value: match[2].trim()
        };
      }
      return { operation: 'append', value: line };
    })
    .filter(item => item.value);
}

function isValidSshKey(key) {
  return /^(ssh-rsa|ssh-ed25519|ecdsa-sha2-nistp(256|384|521))\s+\S+/.test(String(key || '').trim());
}

function yamlQuote(value) {
  const text = String(value ?? '');
  if (text === '') return "''";
  if (/^[A-Za-z0-9_.@/-]+$/.test(text) && !['true', 'false', 'null'].includes(text.toLowerCase())) {
    return text;
  }
  return `'${text.replace(/'/g, "''")}'`;
}

function isEmptyMapping(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0;
}

function toYaml(value, indent = 0) {
  const pad = ' '.repeat(indent);
  if (Array.isArray(value)) {
    if (value.length === 0) return `${pad}[]`;
    return value.map(item => {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const entries = Object.entries(item);
        if (entries.length === 0) return `${pad}- {}`;
        const [firstKey, firstValue] = entries[0];
        // An empty mapping is written `{}` (see below). A bare `key:` would be null.
        const first = isEmptyMapping(firstValue)
          ? `${pad}- ${firstKey}: {}`
          : typeof firstValue === 'object' && firstValue !== null
            ? `${pad}- ${firstKey}:\n${toYaml(firstValue, indent + 4)}`
            : `${pad}- ${firstKey}: ${yamlScalar(firstValue)}`;
        const rest = entries.slice(1).map(([key, child]) => (
          isEmptyMapping(child)
            ? `${pad}  ${key}: {}`
            : child && typeof child === 'object'
              ? `${pad}  ${key}:\n${toYaml(child, indent + 4)}`
              : `${pad}  ${key}: ${yamlScalar(child)}`
        ));
        return [first, ...rest].join('\n');
      }
      return `${pad}- ${yamlScalar(item)}`;
    }).join('\n');
  }

  if (value && typeof value === 'object') {
    return Object.entries(value).map(([key, child]) => (
      // An empty mapping is written `{}`. `none:` alone is null, and the installer reads a
      // null platform.none as "no platform chosen" (O2, single-node platform none).
      isEmptyMapping(child)
        ? `${pad}${key}: {}`
        : child && typeof child === 'object'
          ? `${pad}${key}:\n${toYaml(child, indent + 2)}`
          : `${pad}${key}: ${yamlScalar(child)}`
    )).join('\n');
  }

  return `${pad}${yamlScalar(value)}`;
}

function yamlScalar(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);
  const text = String(value);
  if (text.includes('\n')) {
    return `|\n${text.split('\n').map(line => `  ${line}`).join('\n')}`;
  }
  return yamlQuote(text);
}

/**
 * Disconnected registry image content sources, as install-config imageContentSources.
 * One parser (src/imageContentSources.mjs) serves install-config generation, the
 * validator and the Airgap Architect mapping. The old line splitter cut every mirror at
 * its second colon, which dropped the port and path of "registry.example.com:5000/x".
 */
function parseMaybeYamlList(value) {
  return usableImageContentSources(parseImageContentSources(value));
}

function normalizeAgentInstaller(input) {
  const data = JSON.parse(JSON.stringify(input || {}));
  data.topology = data.topology || 'ha';
  data.cluster_name = data.cluster_name || '';
  data.base_domain = data.base_domain || '';
  // A blank value is never a choice. It becomes the shared catalog default here only so the rest of
  // the validator can run, and the readiness model fails the blank on its own row
  // (defaulted-openshift_version). A value that is set is never rewritten.
  data.openshift_version = data.openshift_version || defaultReleaseMinor();
  // O2: CPU architecture (installer values), the installer version the person declares, and
  // two optional overrides. Empty means "automatic": the release profile decides.
  data.architecture = String(data.architecture || '').trim() || 'amd64';
  data.installer_version = String(data.installer_version || '').trim();
  // O2.1: the highest release of a bounded mirror range. Empty means one exact release.
  data.openshift_version_max = String(data.openshift_version_max || '').trim();
  data.additional_trust_bundle_policy = String(data.additional_trust_bundle_policy || '').trim();
  data.mirror_config_key = String(data.mirror_config_key || '').trim();
  data.platform = data.platform || 'baremetal';
  data.publish = data.publish || 'External';
  data.network_type = data.network_type || 'OVNKubernetes';
  data.machine_network_cidr = data.machine_network_cidr || '';
  data.cluster_network_cidr = data.cluster_network_cidr || '10.128.0.0/14';
  data.cluster_network_host_prefix = normalizeNonNegativeInt(data.cluster_network_host_prefix, 24);
  data.service_network_cidr = data.service_network_cidr || '172.30.0.0/16';
  data.kernel_arguments = String(data.kernel_arguments || '');
  data.nodes = (Array.isArray(data.nodes) ? data.nodes : []).map(node => {
    const next = { ...node };
    next.macAddress = normalizeMac(next.macAddress);
    next.secondaryMacAddress = normalizeMac(next.secondaryMacAddress);
    next.bondEnabled = next.bondEnabled === true;
    next.bondName = String(next.bondName || 'bond0').trim() || 'bond0';
    next.bondMode = normalizeBondMode(next.bondMode);
    next.secondaryInterfaceName = String(next.secondaryInterfaceName || 'eno2').trim() || 'eno2';
    return next;
  });
  return data;
}

/**
 * options.disconnected  run the disconnected-install configuration checks (O1). The caller
 *                       passes it explicitly: the installer form does not store the mode.
 * options.sanitized     the input is already placeholders (sanitized download), so the
 *                       content checks do not apply.
 */
/**
 * The only fields the automatic node status reads. The Nodes inventory re-checks as you type, so
 * this keeps credentials out of that request: the pull secret, SSH key, proxy URLs (which can
 * carry a password), trust bundle, registry mappings and every other cluster setting are dropped
 * here even if a client sends them. The lists are inside the function on purpose.
 */
function pickAgentNodeValidationInput(body) {
  const source = body && typeof body === 'object' ? body : {};
  const clusterFields = ['topology', 'machine_network_cidr', 'api_vip', 'ingress_vip', 'rendezvous_ip'];
  const nodeFields = [
    'id', 'hostname', 'role', 'macAddress', 'interfaceName', 'bondEnabled', 'bondName', 'bondMode',
    'secondaryInterfaceName', 'secondaryMacAddress', 'networkMode', 'ipAddress', 'prefixLength',
    'gateway', 'dnsServers', 'diskDevice', 'labels', 'taints'
  ];
  const picked = {};
  clusterFields.forEach((key) => {
    if (typeof source[key] === 'string' || typeof source[key] === 'number') picked[key] = source[key];
  });
  picked.nodes = (Array.isArray(source.nodes) ? source.nodes.slice(0, 50) : []).map((node) => {
    const out = {};
    nodeFields.forEach((key) => {
      const value = node && typeof node === 'object' ? node[key] : undefined;
      if (['string', 'number', 'boolean'].includes(typeof value)) out[key] = value;
    });
    return out;
  });
  return picked;
}

/**
 * Keep only the validator messages that belong to one of the nodes sent. Uses the same matcher
 * the page uses (errorsForNode) so a row's status cannot differ. Messages about anything else
 * (pull secret, cluster name, mirror, release, ...) are dropped here so the reply carries no
 * finding the node rows cannot use. Order and wording of what is kept are unchanged.
 */
function nodeAttributableErrors(errors, nodes) {
  const list = Array.isArray(errors) ? errors : [];
  const kept = new Set();
  (Array.isArray(nodes) ? nodes : []).forEach((node, index) => {
    errorsForNode(list, node, index).forEach((error) => kept.add(error));
  });
  return list.filter((error) => kept.has(error));
}

function validateAgentInstaller(input, options = {}) {
  const data = normalizeAgentInstaller(input);
  const errors = [];
  const warnings = [];
  let checks = [];
  const required = [
    ['cluster_name', 'Cluster name is required.'],
    ['base_domain', 'Base domain is required.'],
    ['machine_network_cidr', 'Machine network CIDR is required.'],
    ['cluster_network_cidr', 'Cluster network CIDR is required.'],
    ['service_network_cidr', 'Service network CIDR is required.'],
    ['api_vip', 'API VIP is required.'],
    ['ingress_vip', 'Ingress VIP is required.'],
    ['rendezvous_ip', 'Rendezvous IP is required.'],
    ['pull_secret', 'Pull secret is required.'],
    ['ssh_public_key', 'SSH public key is required.']
  ];
  // A single-node cluster uses platform none, which takes no VIPs (O2, verified for every validated release).
  const singleNode = data.topology === 'sno';
  const vipKeys = ['api_vip', 'ingress_vip'];

  for (const [key, message] of required) {
    if (singleNode && vipKeys.includes(key)) continue;
    if (!String(data[key] || '').trim()) errors.push(message);
  }
  if (singleNode && vipKeys.some((key) => String(data[key] || '').trim())) {
    warnings.push('Single node uses platform none, which takes no API or ingress VIP. The VIP values are not written to install-config.yaml.');
  }

  for (const [key, label] of [
    ['machine_network_cidr', 'Machine network CIDR'],
    ['cluster_network_cidr', 'Cluster network CIDR'],
    ['service_network_cidr', 'Service network CIDR']
  ]) {
    if (!parseCidr(data[key])) errors.push(`${label} is not a valid CIDR.`);
  }

  if (!singleNode && data.api_vip && !ipInCidr(data.api_vip, data.machine_network_cidr)) {
    errors.push('API VIP must be inside the machine network CIDR.');
  }
  if (!singleNode && data.ingress_vip && !ipInCidr(data.ingress_vip, data.machine_network_cidr)) {
    errors.push('Ingress VIP must be inside the machine network CIDR.');
  }
  if (data.rendezvous_ip && !ipInCidr(data.rendezvous_ip, data.machine_network_cidr)) {
    errors.push('Rendezvous IP must be inside the machine network CIDR.');
  }

  try {
    JSON.parse(data.pull_secret || '{}');
  } catch {
    errors.push('Pull secret must be valid JSON.');
  }

  // Same parser the install-config and the airgap mapping use, so a mapping that is
  // malformed is rejected here instead of being silently truncated or dropped.
  parseImageContentSources(data.disconnected_registry).errors.forEach((message) => {
    errors.push(`Disconnected registry image content sources: ${message}`);
  });

  // O2: release, architecture, mirror configuration and trust policy, decided once.
  const context = buildAgentInstallContext(data, { disconnected: options.disconnected === true, now: options.now });
  errors.push(...context.errors);
  warnings.push(...context.warnings);

  if (data.ssh_public_key && !isValidSshKey(data.ssh_public_key)) {
    errors.push('SSH public key must start with ssh-rsa, ssh-ed25519, or ecdsa-sha2-nistp*.');
  }

  const masters = data.nodes.filter(node => node.role === 'master');
  const workers = data.nodes.filter(node => node.role === 'worker');
  if (data.topology === 'sno') {
    if (masters.length !== 1) errors.push('SNO requires exactly one control plane node.');
    if (workers.length > 0) errors.push('SNO cannot include worker nodes.');
  } else if (masters.length < 3) {
    errors.push('HA clusters require at least three control plane nodes.');
  }

  const hostnames = new Set();
  const macs = new Set();
  // O3: the rendezvous IP is not seeded here. Red Hat documents it as the address of a control
  // plane host, so a node's own static IP equal to it is the normal arrangement, not a duplicate.
  // Only the VIPs are addresses no node may use.
  const ips = new Set((singleNode ? [] : [data.api_vip, data.ingress_vip]).filter(Boolean));
  if (!singleNode && data.rendezvous_ip && [data.api_vip, data.ingress_vip].includes(data.rendezvous_ip)) {
    errors.push('Rendezvous IP must not be the API or ingress VIP. It is the address of a control plane node.');
  }

  data.nodes.forEach((node, index) => {
    const label = node.hostname || `node ${index + 1}`;
    if (!node.hostname) errors.push(`Node ${index + 1} hostname is required.`);
    if (node.hostname && hostnames.has(node.hostname)) errors.push(`Duplicate hostname: ${node.hostname}.`);
    if (node.hostname) hostnames.add(node.hostname);

    if (!['master', 'worker'].includes(node.role)) errors.push(`${label} role must be master or worker.`);
    if (!node.macAddress) errors.push(`${label} MAC address is required.`);
    if (node.macAddress && !isValidMac(node.macAddress)) {
      errors.push(
        `${label} MAC address is invalid. Use 12 hex digits (112233445566) or colon-separated form (11:22:33:44:55:66).`
      );
    }
    const normalizedMac = normalizeMac(node.macAddress);
    if (normalizedMac && macs.has(normalizedMac)) errors.push(`Duplicate MAC address: ${node.macAddress}.`);
    if (normalizedMac) macs.add(normalizedMac);

    if (!node.interfaceName) errors.push(`${label} interface name is required.`);
    // Root disk hints are optional (single-disk hosts can omit them).
    if (data.require_root_device && !node.diskDevice) {
      warnings.push(`${label} has no root device hint; enable only if you want a reminder to set one.`);
    }

    if (node.bondEnabled) {
      if (!node.secondaryInterfaceName) {
        errors.push(`${label} secondary interface name is required when bonding is enabled.`);
      }
      if (node.secondaryInterfaceName && node.secondaryInterfaceName === node.interfaceName) {
        errors.push(`${label} secondary interface must differ from the primary interface.`);
      }
      if (!node.secondaryMacAddress) {
        errors.push(`${label} secondary MAC address is required when bonding is enabled.`);
      }
      if (node.secondaryMacAddress && !isValidMac(node.secondaryMacAddress)) {
        errors.push(
          `${label} secondary MAC address is invalid. Use 12 hex digits or colon-separated form.`
        );
      }
      const secondaryMac = normalizeMac(node.secondaryMacAddress);
      if (secondaryMac && macs.has(secondaryMac)) {
        errors.push(`Duplicate MAC address: ${node.secondaryMacAddress}.`);
      }
      if (secondaryMac) macs.add(secondaryMac);
      if (!node.bondName) errors.push(`${label} bond name is required when bonding is enabled.`);
      if (!node.bondMode) errors.push(`${label} bond mode is required when bonding is enabled.`);
      // Mode, bond-name and interface-name rules. Warnings (LACP, unverified modes) are
      // collected once below so the same switch note is not repeated for every node.
      const bondCheck = checkBondSettings(node, label);
      errors.push(...bondCheck.errors);
      warnings.push(...bondCheck.warnings);
    }

    if (node.networkMode === 'static') {
      if (!node.ipAddress) errors.push(`${label} static IP is required.`);
      if (node.ipAddress && !ipInCidr(node.ipAddress, data.machine_network_cidr)) {
        errors.push(`${label} static IP must be inside the machine network CIDR.`);
      }
      if (node.ipAddress && ips.has(node.ipAddress)) errors.push(`Duplicate IP address: ${node.ipAddress}.`);
      if (node.ipAddress) ips.add(node.ipAddress);
      if (!Number.isInteger(Number(node.prefixLength || 24)) || Number(node.prefixLength || 24) < 1 || Number(node.prefixLength || 24) > 32) {
        errors.push(`${label} prefix length must be a whole number from 1 to 32.`);
      }
      if (!node.gateway || ipToInt(node.gateway) === null) errors.push(`${label} gateway must be a valid IP address.`);
      for (const dns of splitList(node.dnsServers)) {
        if (ipToInt(dns) === null) errors.push(`${label} DNS server is invalid: ${dns}.`);
      }
    }

    // The generated NMState must agree with what the form shows: two distinct ports, no
    // address on a port, the route through the bond. Checked only once the fields are valid,
    // so one typo is not reported twice.
    if (node.bondEnabled && node.macAddress && node.secondaryMacAddress && node.interfaceName
        && node.secondaryInterfaceName && node.bondName && !errors.some((message) => message.startsWith(label))) {
      errors.push(...verifyBondNetworkConfig(buildHostNetworkConfig(node), label));
    }
  });
  warnings.push(...bondModeWarnings(data.nodes));

  const kernelArgs = parseKernelArguments(data.kernel_arguments);
  for (const item of kernelArgs) {
    if (!['append', 'replace', 'delete'].includes(item.operation)) {
      errors.push(`Unsupported kernel argument operation: ${item.operation}.`);
    }
  }

  if (options.disconnected === true && options.sanitized !== true) {
    const disconnected = checkDisconnectedInstall(data, { now: options.now });
    errors.push(...disconnected.errors);
    warnings.push(...disconnected.warnings);
    checks = disconnected.checks;
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    checks,
    releaseChecks: context.releaseChecks,
    config: data,
    context
  };
}

/**
 * The decisions O2 makes once per configuration, shared by validation, install-config
 * generation and the artifacts: which release profile applies, the mirror configuration, the
 * trust bundle analysis and the trust policy. Nothing here reads a registry or runs a binary.
 *
 * Holds no secret: counts, hosts, dates and public-certificate fingerprints.
 */
function buildAgentInstallContext(data, { disconnected = false, now } = {}) {
  const errors = [];
  const warnings = [];
  const selection = validateReleaseSelection({
    version: data.openshift_version,
    architecture: data.architecture,
    installerVersion: data.installer_version
  });
  errors.push(...selection.errors);
  warnings.push(...selection.warnings);

  const mirror = buildMirrorConfig({
    disconnectedRegistry: data.disconnected_registry,
    mirrorKey: data.mirror_config_key
  });
  errors.push(...mirror.errors);
  // Mapping warnings are about a disconnected mirror. A connected install that types a
  // mapping keeps working as before and is not nagged about its registry.
  if (disconnected) warnings.push(...mirror.warnings);

  const hasBundle = Boolean(String(data.additional_trust_bundle || '').trim());
  const profile = selection.profile || selectReleaseProfile(defaultReleaseMinor()).profile;
  const trustPolicy = resolveTrustPolicy({
    profile,
    disconnected,
    hasBundle,
    requested: data.additional_trust_bundle_policy
  });
  errors.push(...trustPolicy.errors);
  warnings.push(...trustPolicy.warnings);

  const trustAnalysis = analyzeTrustBundle(data.additional_trust_bundle, {
    hosts: mirror.registries.map((row) => row.host),
    now: now instanceof Date ? now : new Date()
  });

  return {
    errors,
    warnings,
    selection,
    profile,
    mirror,
    trustPolicy,
    trustAnalysis,
    releaseChecks: selection.checks
  };
}

/**
 * install-config.yaml text. The document comes from src/installConfigDocument.mjs and the
 * decisions behind it (release profile, mirror configuration, trust policy) from
 * buildAgentInstallContext, so validation, the preview and the bundle write the same file.
 *
 * options.maskSecrets  preview: withhold the pull secret, SSH key and trust bundle
 * options.disconnected the installation is disconnected (decides the trust policy default)
 * options.context      a context already built for this config (generate passes it)
 */
function buildInstallConfig(config, options = {}) {
  const context = options.context || buildAgentInstallContext(config, { disconnected: options.disconnected === true });
  const doc = buildInstallConfigDocument(config, {
    profile: context.profile,
    mirror: context.mirror,
    trust: context.trustPolicy
  });
  if (options.maskSecrets === true) {
    // Preview only: the browser shows the structure, never the credentials.
    maskInstallConfigDocument(doc);
  }
  return `---\n${toYaml(doc)}\n`;
}

function buildHostNetworkConfig(node) {
  const primaryMac = normalizeMac(node.macAddress);
  const secondaryMac = normalizeMac(node.secondaryMacAddress);
  const bondEnabled = node.bondEnabled === true;
  const bondName = String(node.bondName || 'bond0').trim() || 'bond0';
  const bondMode = String(node.bondMode || 'active-backup').trim() || 'active-backup';
  const isStatic = node.networkMode === 'static';

  if (!bondEnabled && !isStatic) {
    return null;
  }

  if (!bondEnabled) {
    return {
      interfaces: [
        {
          name: node.interfaceName,
          type: 'ethernet',
          state: 'up',
          'mac-address': primaryMac,
          ipv4: {
            enabled: true,
            dhcp: false,
            address: [
              {
                ip: node.ipAddress,
                'prefix-length': Number(node.prefixLength || 24)
              }
            ]
          }
        }
      ],
      'dns-resolver': {
        config: {
          server: splitList(node.dnsServers)
        }
      },
      routes: {
        config: [
          {
            destination: '0.0.0.0/0',
            'next-hop-address': node.gateway,
            'next-hop-interface': node.interfaceName,
            'table-id': 254
          }
        ]
      }
    };
  }

  const slaveInterfaces = [
    {
      name: node.interfaceName,
      type: 'ethernet',
      state: 'up',
      'mac-address': primaryMac,
      ipv4: { enabled: false },
      ipv6: { enabled: false }
    },
    {
      name: node.secondaryInterfaceName,
      type: 'ethernet',
      state: 'up',
      'mac-address': secondaryMac,
      ipv4: { enabled: false },
      ipv6: { enabled: false }
    }
  ];

  const bondInterface = {
    name: bondName,
    type: 'bond',
    state: 'up',
    'mac-address': primaryMac,
    'link-aggregation': {
      mode: bondMode,
      options: {
        miimon: '100'
      },
      port: [node.interfaceName, node.secondaryInterfaceName]
    },
    ipv4: isStatic
      ? {
          enabled: true,
          dhcp: false,
          address: [
            {
              ip: node.ipAddress,
              'prefix-length': Number(node.prefixLength || 24)
            }
          ]
        }
      : {
          enabled: true,
          dhcp: true
        }
  };

  const networkConfig = {
    interfaces: [...slaveInterfaces, bondInterface]
  };

  if (isStatic) {
    networkConfig['dns-resolver'] = {
      config: {
        server: splitList(node.dnsServers)
      }
    };
    networkConfig.routes = {
      config: [
        {
          destination: '0.0.0.0/0',
          'next-hop-address': node.gateway,
          'next-hop-interface': bondName,
          'table-id': 254
        }
      ]
    };
  }

  return networkConfig;
}

function buildKernelArgumentManifests(config) {
  const args = parseKernelArguments(config.kernel_arguments);
  if (args.length === 0) return {};

  const values = args.map(item => item.value);
  const assistedStyle = {
    kernelArguments: args.map(item => ({
      operation: item.operation,
      value: item.value
    }))
  };

  const files = {
    'openshift/99-assisted-kernel-arguments.yaml': `---\n${toYaml(assistedStyle)}\n`
  };

  for (const role of ['master', 'worker']) {
    const doc = {
      apiVersion: 'machineconfiguration.openshift.io/v1',
      kind: 'MachineConfig',
      metadata: {
        name: `99-${role}-kernel-arguments`,
        labels: {
          'machineconfiguration.openshift.io/role': role
        }
      },
      spec: {
        kernelArguments: values
      }
    };
    files[`openshift/99-${role}-kernel-arguments.yaml`] = `---\n${toYaml(doc)}\n`;
  }

  return files;
}

function buildAgentConfig(config) {
  const doc = {
    apiVersion: 'v1alpha1',
    kind: 'AgentConfig',
    metadata: { name: config.cluster_name },
    rendezvousIP: config.rendezvous_ip
  };

  if (config.boot_artifacts_base_url) doc.bootArtifactsBaseURL = config.boot_artifacts_base_url;
  const ntp = splitList(config.ntp_sources);
  if (ntp.length > 0) doc.additionalNTPSources = ntp;

  doc.hosts = config.nodes.map(node => {
    const primaryMac = normalizeMac(node.macAddress);
    const interfaces = [
      {
        name: node.interfaceName,
        macAddress: primaryMac
      }
    ];

    if (node.bondEnabled) {
      interfaces.push({
        name: node.secondaryInterfaceName,
        macAddress: normalizeMac(node.secondaryMacAddress)
      });
    }

    const host = {
      hostname: node.hostname,
      role: node.role,
      interfaces
    };

    if (node.diskDevice) {
      host.rootDeviceHints = { deviceName: node.diskDevice };
    }

    const networkConfig = buildHostNetworkConfig(node);
    if (networkConfig) host.networkConfig = networkConfig;

    const labels = splitList(node.labels);
    if (labels.length > 0) host.labels = Object.fromEntries(labels.map(item => {
      const [key, value = 'true'] = item.split('=');
      return [key.trim(), value.trim()];
    }));

    const taints = splitList(node.taints);
    if (taints.length > 0) host.taints = taints;

    return host;
  });

  return `---\n${toYaml(doc)}\n`;
}

function generateAgentInstallerFiles(input, options = {}) {
  const validation = validateAgentInstaller(input, options);
  if (!validation.valid) {
    // The normalized config holds the pull secret and SSH key. A failed result never returns it.
    const { config: _config, context: _context, ...failure } = validation;
    return failure;
  }
  const config = validation.config;
  const disconnected = options.disconnected === true;
  const additionalManifests = buildKernelArgumentManifests(config);
  // When maskSecrets is set (HTTP preview / credential-free export), checksums must match the
  // masked install-config bytes on disk — never the live pull-secret file.
  const installConfigReal = buildInstallConfig(config, { context: validation.context });
  const installConfigOut = options.maskSecrets === true
    ? buildInstallConfig(config, { context: validation.context, maskSecrets: true })
    : installConfigReal;
  const agentConfig = buildAgentConfig(config);
  const artifacts = assembleInstallArtifacts({
    config,
    disconnected,
    selection: validation.context.selection,
    mirror: validation.context.mirror,
    trustAnalysis: validation.context.trustAnalysis,
    trustPolicy: validation.context.trustPolicy,
    installConfigYaml: installConfigOut,
    agentConfigYaml: agentConfig,
    additionalManifests,
    // Same default the bundle used before O2: the first mirror the person typed.
    registryUrl: registryUrlFromAgentConfig(config, options.registryUrl),
    registryMode: options.registryMode,
    media: options.media,
    withholdInstallConfigChecksum: options.withholdInstallConfigChecksum === true
  });
  if (!artifacts.ok) {
    return { valid: false, errors: artifacts.errors, warnings: [...validation.warnings, ...artifacts.warnings], checks: validation.checks };
  }
  return {
    valid: true,
    errors: [],
    warnings: [...validation.warnings, ...artifacts.warnings],
    checks: validation.checks,
    releaseChecks: validation.releaseChecks,
    installConfig: installConfigOut,
    agentConfig,
    additionalManifests,
    kernelArgumentsPreview: additionalManifests['openshift/99-assisted-kernel-arguments.yaml'] || '',
    artifacts: {
      ok: artifacts.ok,
      errors: artifacts.errors,
      imageset: artifacts.files['imageset-config.yaml'] || '',
      // O2.1: set when only a minor version was entered. A planning file, never an imageset.
      planning: artifacts.planning || '',
      executable: Boolean(artifacts.files['imageset-config.yaml']),
      postInstall: {
        idms: artifacts.files['post-install/idms-preflight-preview.yaml'] || '',
        itms: artifacts.files['post-install/itms-preflight-preview.yaml'] || ''
      },
      transfer: artifacts.files['TRANSFER.md'] || '',
      manifest: artifacts.manifestYaml,
      checksums: artifacts.checksums,
      requirements: artifacts.requirements,
      inventory: artifacts.inventory,
      release: artifacts.manifest.release
    }
  };
}

/** Extract agent installer config from raw body or nested preflight JSON. */
function extractAgentInstallerInput(body) {
  if (!body || typeof body !== 'object') return {};
  if (body.openshift?.agent_installer && typeof body.openshift.agent_installer === 'object') {
    return body.openshift.agent_installer;
  }
  if (body.agent_installer && typeof body.agent_installer === 'object') {
    return body.agent_installer;
  }
  return body;
}

function buildArchitectHostNode(node, index, machineCidr) {
  const role = node.role === 'worker' ? 'worker' : 'master';
  const hostname = String(node.hostname || `${role}-${index}`).trim() || `${role}-${index}`;
  const ifaceName = String(node.interfaceName || 'eno1').trim() || 'eno1';
  const mac = String(node.macAddress || '').trim();
  const prefix = Number(node.prefixLength) > 0
    ? Number(node.prefixLength)
    : (parseCidr(machineCidr)?.prefix || 24);
  const mode = node.networkMode === 'static' ? 'static' : 'dhcp';
  const primary = {
    type: node.bondEnabled === true ? 'bond' : 'ethernet',
    mode
  };

  if (node.bondEnabled === true) {
    primary.bond = {
      name: String(node.bondName || 'bond0').trim() || 'bond0',
      mode: String(node.bondMode || 'active-backup').trim() || 'active-backup',
      slaves: [
        { name: ifaceName, macAddress: mac },
        {
          name: String(node.secondaryInterfaceName || 'eno2').trim() || 'eno2',
          macAddress: String(node.secondaryMacAddress || '').trim()
        }
      ].filter(s => s.macAddress)
    };
  } else {
    primary.ethernet = { name: ifaceName, macAddress: mac };
  }

  if (mode === 'static' && node.ipAddress) {
    primary.ipv4Cidr = `${node.ipAddress}/${prefix}`;
    if (node.gateway) primary.ipv4Gateway = String(node.gateway).trim();
  }

  const mapped = {
    hostname,
    role,
    primary
  };
  if (node.diskDevice) mapped.rootDevice = String(node.diskDevice).trim();
  return mapped;
}

/**
 * Map Preflight OpenShift agent installer JSON to OpenShift Airgap Architect
 * Bare Metal Agent-Based wizard state (thin adapter — not a UI merge).
 */
function mapPreflightAgentToArchitectState(agentInput) {
  const config = normalizeAgentInstaller(agentInput);
  const versionRaw = String(config.openshift_version || defaultReleaseMinor()).trim() || defaultReleaseMinor();
  const channel = versionRaw.includes('.')
    ? versionRaw.split('.').slice(0, 2).join('.')
    : versionRaw;
  const patchVersion = /^\d+\.\d+$/.test(versionRaw) ? `${versionRaw}.0` : versionRaw;
  const now = Date.now();

  const nodes = (config.nodes || []).map((node, index) => (
    buildArchitectHostNode(node, index, config.machine_network_cidr)
  ));

  // The documented "source: mirror" lines, plus the keyword and YAML spellings.
  const mirrorSources = parseMaybeYamlList(config.disconnected_registry);

  return {
    blueprint: {
      platform: 'Bare Metal',
      arch: ({ amd64: 'x86_64', arm64: 'aarch64', ppc64le: 'ppc64le', s390x: 's390x' })[config.architecture] || 'x86_64',
      baseDomain: config.base_domain || 'example.com',
      clusterName: config.cluster_name || 'ocp-dev',
      version: patchVersion,
      blueprintPullSecretEphemeral: config.pull_secret || '',
      confirmed: true,
      confirmationTimestamp: now
    },
    methodology: {
      method: 'Agent-Based Installer',
      fips: false,
      placeholderValuesEnabled: false
    },
    version: {
      selectedVersion: patchVersion,
      selectedChannel: channel,
      versionConfirmed: true,
      confirmationTimestamp: now,
      manualMinor: '',
      manualPatch: ''
    },
    release: {
      channel,
      patchVersion,
      confirmed: true,
      confirmationTimestamp: now
    },
    globalStrategy: {
      clusterIdentity: {
        clusterName: config.cluster_name || 'ocp-dev',
        baseDomain: config.base_domain || 'example.com'
      },
      networking: {
        machineNetworkV4: config.machine_network_cidr || '',
        clusterNetworkCidr: config.cluster_network_cidr || '10.128.0.0/14',
        clusterNetworkHostPrefix: Number(config.cluster_network_host_prefix) || 24,
        serviceNetworkCidr: config.service_network_cidr || '172.30.0.0/16'
      },
      mirroring: {
        registryFqdn: '',
        sources: mirrorSources
      },
      proxy: {
        httpProxy: config.proxy_http || '',
        httpsProxy: config.proxy_https || '',
        noProxy: config.proxy_no_proxy || ''
      }
    },
    hostInventory: {
      enableIpv6: false,
      apiVip: config.api_vip || '',
      ingressVip: config.ingress_vip || '',
      rendezvousIP: config.rendezvous_ip || '',
      nodes
    },
    credentials: {
      sshPublicKey: config.ssh_public_key || ''
    },
    trust: {
      additionalTrustBundle: config.additional_trust_bundle || ''
    },
    platformConfig: {
      controlPlaneReplicas: nodes.filter(n => n.role === 'master').length || undefined,
      computeReplicas: nodes.filter(n => n.role === 'worker').length || undefined
    },
    operators: {
      selected: []
    },
    imagesetConfig: {},
    exportOptions: {},
    ocMirrorConfig: {},
    // ADO handoff metadata (ignored by Architect generate if unknown)
    adoHandoff: {
      source: 'ado-preflight-ui',
      mappedAt: new Date().toISOString(),
      ntpSources: config.ntp_sources || '',
      bootArtifactsBaseUrl: config.boot_artifacts_base_url || '',
      topology: config.topology || 'ha'
    }
  };
}

function buildLocalAirgapFieldManual(architectState, generated) {
  const cluster = architectState?.blueprint?.clusterName || 'ocp';
  const domain = architectState?.blueprint?.baseDomain || 'example.com';
  const version = architectState?.version?.selectedVersion
    || architectState?.release?.patchVersion
    || '4.16.0';
  return [
    `# ADO Airgap installer pieces — ${cluster}.${domain}`,
    '',
    `OpenShift: ${version}`,
    'Form source: ado-preflight-ui (Agent Installer)',
    'Installer pieces: imageset-config + this manual (+ remote generate when AIRGAP_ARCHITECT_URL is set)',
    '',
    '## Split of responsibility',
    '',
    '- **Preflight UI** — cluster identity, nodes, VIPs, pull secret, SSH, networks (the form).',
    '- **Airgap companion** — disconnected installer assets: oc-mirror imageset, field steps, optional GitLab publish.',
    '',
    '## 1. Mirror (connected jump host)',
    '',
    '```bash',
    'oc mirror --v2 -c imageset-config.yaml --workspace file://./oc-mirror-workspace \\',
    '  docker://registry.example.local/ocp-mirror',
    '```',
    '',
    '## 2. Agent image',
    '',
    'Use preflight-generated `install-config.yaml` + `agent-config.yaml`:',
    '',
    '```bash',
    'openshift-install agent create image --dir .',
    '```',
    '',
    '## 3. Boot + wait',
    '',
    '```bash',
    'openshift-install agent wait-for bootstrap-complete --dir .',
    'openshift-install agent wait-for install-complete --dir .',
    '```',
    '',
    `API VIP: ${architectState?.hostInventory?.apiVip || '(from form)'}`,
    `Ingress VIP: ${architectState?.hostInventory?.ingressVip || '(from form)'}`,
    `Rendezvous: ${architectState?.hostInventory?.rendezvousIP || '(from form)'}`,
    generated?.valid === false ? '' : '',
    ''
  ].filter((line, i, arr) => !(line === '' && arr[i - 1] === '')).join('\n');
}

function summarizeArchitectRemoteDiff(localState, remoteResponse) {
  const remoteFiles = remoteResponse?.files || remoteResponse || {};
  const fileNames = remoteFiles && typeof remoteFiles === 'object'
    ? Object.keys(remoteFiles)
    : [];
  return {
    remoteFileCount: fileNames.length,
    remoteFiles: fileNames,
    localCluster: localState?.blueprint?.clusterName || '',
    localVersion: localState?.version?.selectedVersion || localState?.release?.patchVersion || '',
    notes: fileNames.length
      ? 'Airgap companion returned installer piece files (imageset / field manual / YAML).'
      : 'Remote response had no files map; see remote.raw for details.'
  };
}

function postJson(urlString, payload, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(urlString);
    } catch (err) {
      reject(new Error(`Invalid AIRGAP_ARCHITECT_URL: ${err.message}`));
      return;
    }
    const body = JSON.stringify(payload);
    const lib = parsed.protocol === 'http:' ? http : https;
    const req = lib.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'http:' ? 80 : 443),
        path: `${parsed.pathname}${parsed.search}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          Accept: 'application/json'
        },
        timeout: timeoutMs
      },
      res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            json = { raw: text };
          }
          resolve({
            ok: res.statusCode >= 200 && res.statusCode < 300,
            status: res.statusCode,
            body: json
          });
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error(`Architect request timed out after ${timeoutMs}ms`));
    });
    req.write(body);
    req.end();
  });
}

async function mapAirgapArchitectHandoff(body) {
  // Every sensitive value the caller submitted. The response is built from named fields
  // (src/airgapMapResponse.mjs) and then swept for these values, so a credential that
  // reaches a message, an imageset or a companion reply still cannot leave this endpoint.
  const submittedSecrets = collectSensitiveValues(body);
  const agentInput = extractAgentInstallerInput(body);
  const generated = generateAgentInstallerFiles(agentInput);
  const architectState = mapPreflightAgentToArchitectState(
    generated.valid ? normalizeAgentInstaller(agentInput) : agentInput
  );
  // The same builder the Install OpenShift preview and the bundle use (src/imagesetBuilder.mjs).
  // A minor stays a range; it is never turned into X.Y.0.
  const agentForImageset = normalizeAgentInstaller(agentInput);
  const agentImageset = buildImageSet({
    version: agentForImageset.openshift_version,
    versionMax: agentForImageset.openshift_version_max,
    architecture: agentForImageset.architecture,
    clusterName: agentForImageset.cluster_name,
    variant: 'agent'
  });
  const imagesetHint = agentImageset.document
    ? {
        ...agentImageset.document,
        hint: {
          platform: 'baremetal',
          installMethod: 'agent',
          ocpVersion: agentForImageset.openshift_version,
          architecture: agentForImageset.architecture,
          note: 'oc-mirror imageset for disconnected install. Preflight owns the form; airgap fills installer pieces.'
        }
      }
    : null;

  // AutoShift installation methods add content the base imageset does not carry. The
  // default Agent-Based Installer is untouched: `autoshiftAirgap.autoshift` is false and
  // nothing below changes its imageset.
  const airgapSource = body && body.openshift?.agent_installer
    ? body
    : { ...(body && typeof body === 'object' ? body : {}), openshift: { agent_installer: agentInput } };
  const autoshiftAirgap = buildAutoshiftAirgapMap(airgapSource);
  if (autoshiftAirgap.autoshift && autoshiftAirgap.operators.length) {
    architectState.operators = { selected: companionOperatorSelection(autoshiftAirgap) };
  }

  // Preflight owns the form → install/agent YAML (/api/openshift-agent/generate).
  // This endpoint returns only the disconnected pieces: imageset + field manual.
  // Preflight's own selection, built by the authoritative builder, is the imageset. The companion
  // only proposes (see src/companionImageset.mjs); its text is never returned as the file.
  const autoshiftActive = autoshiftAirgap.autoshift && !autoshiftAirgap.errors.length;
  const imagesetName = `ado-preflight-${architectState?.blueprint?.clusterName || 'cluster'}`;
  const authority = autoshiftActive
    ? { release: autoshiftAirgap.openshift, operators: autoshiftAirgap.operators, additionalImages: autoshiftAirgap.additionalImages }
    : { release: agentImageset.release, operators: [], additionalImages: [] };
  /** The final imageset text for a selection. Always written by Preflight's builders. */
  const buildFinalImageset = ({ operators, additionalImages }) => {
    if (autoshiftActive) {
      return autoshiftAirgap.openshift.executable
        ? { ok: true, yaml: renderAutoshiftImageSet({ ...autoshiftAirgap, operators, additionalImages }, { name: imagesetName }), errors: [] }
        : { ok: false, yaml: '', errors: [] };
    }
    const built = buildImageSet({
      version: agentForImageset.openshift_version,
      versionMax: agentForImageset.openshift_version_max,
      architecture: agentForImageset.architecture,
      clusterName: agentForImageset.cluster_name,
      operators,
      additionalImages,
      variant: 'agent'
    });
    return { ok: built.ok, yaml: built.yaml, errors: built.errors };
  };
  let imagesetConfigYaml = autoshiftActive
    ? buildFinalImageset(authority).yaml
    : agentImageset.yaml;
  let fieldManual = buildLocalAirgapFieldManual(architectState, generated);

  const warnings = [
    ...(generated.warnings || []),
    ...(generated.valid
      ? []
      : ['Agent validation failed; airgap installer pieces still returned for editing.'])
  ];
  autoshiftAirgap.errors.forEach((message) => warnings.push(`Airgap mapping: ${message}`));
  agentImageset.errors.forEach((message) => warnings.push(`Imageset: ${message}`));
  agentImageset.warnings.forEach((message) => { if (!warnings.includes(message)) warnings.push(message); });
  const releasePlan = {
    executable: autoshiftActive ? autoshiftAirgap.openshift.executable === true : agentImageset.ok === true,
    rangeKind: authority.release?.rangeKind || 'unknown',
    channel: authority.release?.channel || '',
    minVersion: authority.release?.minVersion || '',
    maxVersion: authority.release?.maxVersion || '',
    notExecutable: authority.release?.notExecutable || null,
    planningYaml: agentImageset.planningYaml || ''
  };

  const baseUrl = String(process.env.AIRGAP_ARCHITECT_URL || '').trim().replace(/\/+$/, '');
  const parts = {
    valid: generated.valid,
    errors: generated.errors || [],
    warnings,
    mode: 'local',
    architectState,
    imagesetHint,
    autoshiftAirgap,
    companion: { configured: Boolean(baseUrl), origin: companionOrigin(baseUrl) },
    remote: null,
    remoteDiffSummary: null,
    releasePlan,
    companionReview: null
  };
  const finish = () => {
    const stripped = stripUnsupportedImageSetMetadata(imagesetConfigYaml);
    if (stripped.removedMetadata) {
      imagesetConfigYaml = stripped.yaml;
      warnings.push('Removed `metadata` from the imageset: oc-mirror v2alpha1 does not define it.');
    }
    if (stripped.unsupportedTopLevel.length) {
      warnings.push(
        `The imageset has top-level field(s) oc-mirror v2alpha1 does not define: ${stripped.unsupportedTopLevel.join(', ')}. `
        + 'oc-mirror v2 takes the destination on the command line. Review before mirroring.'
      );
    }
    return buildAirgapMapResponse({ ...parts, imagesetConfigYaml, fieldManual, warnings }, submittedSecrets);
  };

  if (!baseUrl) {
    warnings.push(
      'AIRGAP_ARCHITECT_URL unset — using local imageset stub + field manual. '
      + 'Set AIRGAP_ARCHITECT_URL to your Architect backend API base when a companion is available. '
      + 'Legacy Map for Airgap Architect still calls POST /api/generate; that contract may not match '
      + 'current Architect install-config generate — AG1 discovery does not use this path.'
    );
    return finish();
  }

  parts.mode = 'remote';
  try {
    // The companion only copies credentials into an install-config Preflight discards, so
    // it is sent none: no pull secret, SSH public key or trust bundle.
    const remote = await postJson(`${baseUrl}/api/generate`, { state: credentialFreeArchitectState(architectState) });
    const files = remote.body?.files && typeof remote.body.files === 'object' ? remote.body.files : {};
    parts.remote = { ok: remote.ok, status: remote.status, files: Object.keys(files) };
    parts.remoteDiffSummary = summarizeArchitectRemoteDiff(architectState, remote.body);
    if (!remote.ok) {
      warnings.push(
        `Airgap companion generate returned HTTP ${remote.status}. Local installer pieces still available.`
      );
    } else {
      // The companion's imageset is a proposal. Preflight compares it with its own validated
      // selection, merges only what ADDS to it, and writes the final file itself.
      const companionText = typeof files['imageset-config.yaml'] === 'string' ? files['imageset-config.yaml'] : '';
      const review = reviewCompanionImageSet({
        release: authority.release,
        operators: authority.operators,
        additionalImages: authority.additionalImages,
        text: companionText
      });
      const addedLines = describeAdditions(review.additions);
      const review_ = {
        status: review.status,
        reason: review.reason,
        conflicts: review.conflicts,
        ignored: review.ignored,
        suggested: addedLines,
        merged: [],
        notMerged: [],
        unsupportedTopLevel: review.unsupportedTopLevel,
        authoritative: 'preflight'
      };
      if (addedLines.length) {
        if (!releasePlan.executable) {
          review_.notMerged = addedLines;
          warnings.push(`The companion suggested ${addedLines.length} addition(s), but Preflight has no executable release to add them to. None were merged.`);
        } else {
          const merged = buildFinalImageset(mergeAdditions(authority, review.additions));
          if (merged.ok && merged.yaml) {
            imagesetConfigYaml = merged.yaml;
            review_.merged = addedLines;
            warnings.push(`${addedLines.length} suggestion(s) from the companion were added to the imageset by Preflight: ${addedLines.join('; ')}. Remove one by clearing it from the form and mapping again.`);
          } else {
            review_.notMerged = addedLines;
            warnings.push('The companion suggested additions, but the imageset Preflight built with them did not pass validation. None were merged.');
          }
        }
      }
      if (review.status === 'unreadable') {
        warnings.push(`The companion imageset was not used: ${review.reason}`);
      } else if (review.status === 'none') {
        warnings.push(review.reason);
      }
      review.conflicts.forEach((conflict) => warnings.push(`Companion conflict (${conflict.kind}): ${conflict.detail}`));
      if (review.unsupportedTopLevel.length) {
        warnings.push(`The companion text has top-level field(s) oc-mirror v2alpha1 does not define (${review.unsupportedTopLevel.join(', ')}). They were not used.`);
      }
      if (!releasePlan.executable && architectState?.version?.selectedVersion) {
        warnings.push(`The companion needs a full release, so it was given ${architectState.version.selectedVersion} as a placeholder. That is not a release you chose, and nothing it wrote about the release was used.`);
      }
      parts.companionReview = review_;
      if (typeof files['FIELD_MANUAL.md'] === 'string' && files['FIELD_MANUAL.md']) {
        fieldManual = files['FIELD_MANUAL.md'];
      }
      warnings.push(
        `Airgap companion at ${parts.companion.origin || 'the configured address'} proposed an imageset and wrote the field manual. `
        + 'Preflight wrote the final imageset itself. The companion\'s other files are listed by name only.'
      );
    }
  } catch (err) {
    warnings.push(`Airgap companion generate failed: ${safeErrorText(err)}`);
    parts.remote = { ok: false, error: safeErrorText(err), files: [] };
  }

  return finish();
}

function intToIp(value) {
  return [
    (value >>> 24) & 255,
    (value >>> 16) & 255,
    (value >>> 8) & 255,
    value & 255
  ].join('.');
}

function remapIpToExample(ip, sourceCidr, exampleNetworkBase = '192.0.2.0', examplePrefix = 24) {
  const value = ipToInt(ip);
  const source = parseCidr(sourceCidr);
  if (value === null || !source) return null;
  const offset = (value - source.network) >>> 0;
  const exampleBase = ipToInt(exampleNetworkBase);
  if (exampleBase === null) return null;
  const hostBits = 32 - examplePrefix;
  const maxHosts = hostBits >= 32 ? 0xffffffff : ((1 << hostBits) >>> 0) - 1;
  const safeOffset = Math.min(offset, maxHosts);
  return intToIp((exampleBase + safeOffset) >>> 0);
}

function exampleMac(index) {
  const n = Number(index) + 1;
  const hex = n.toString(16).padStart(8, '0');
  return `02:00:${hex.slice(0, 2)}:${hex.slice(2, 4)}:${hex.slice(4, 6)}:${hex.slice(6, 8)}`;
}

function sanitizeProxyUrl(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  try {
    const url = new URL(text);
    return `${url.protocol}//proxy.example.com${url.port ? `:${url.port}` : ''}`;
  } catch {
    return 'http://proxy.example.com:8080';
  }
}

function sanitizeAgentInstallerConfig(config) {
  const source = JSON.parse(JSON.stringify(config || {}));
  const exampleMachineCidr = '192.0.2.0/24';
  const examplePrefix = 24;
  const exampleBase = '192.0.2.0';
  const roleCounts = { master: 0, worker: 0 };

  const sanitized = {
    ...source,
    cluster_name: 'example-cluster',
    base_domain: 'example.com',
    machine_network_cidr: exampleMachineCidr,
    cluster_network_cidr: source.cluster_network_cidr || '10.128.0.0/14',
    service_network_cidr: source.service_network_cidr || '172.30.0.0/16',
    boot_artifacts_base_url: source.boot_artifacts_base_url ? 'http://boot-artifacts.example.com/' : '',
    ntp_sources: source.ntp_sources ? 'ntp.example.com' : '',
    pull_secret: JSON.stringify({
      auths: {
        'cloud.openshift.com': {
          auth: 'REDACTED',
          email: 'redacted@example.com'
        },
        'registry.redhat.io': {
          auth: 'REDACTED',
          email: 'redacted@example.com'
        }
      }
    }, null, 2),
    ssh_public_key: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA redacted@example.com',
    proxy_http: sanitizeProxyUrl(source.proxy_http),
    proxy_https: sanitizeProxyUrl(source.proxy_https),
    proxy_no_proxy: source.proxy_no_proxy
      ? '.example.com,192.0.2.0/24,10.0.0.0/16'
      : '',
    additional_trust_bundle: source.additional_trust_bundle
      ? '-----BEGIN CERTIFICATE-----\nREDACTED_CUSTOMER_CA_BUNDLE\n-----END CERTIFICATE-----\n'
      : '',
    disconnected_registry: source.disconnected_registry
      ? '- source: quay.io/openshift\n  mirrors: registry.example.com/openshift'
      : '',
    kernel_arguments: source.kernel_arguments || '',
    nodes: []
  };

  const usedIps = new Set();
  let nextHostOctet = 30;
  const uniqueExampleIp = preferred => {
    if (preferred && !usedIps.has(preferred)) {
      usedIps.add(preferred);
      return preferred;
    }
    while (nextHostOctet < 250) {
      const candidate = `192.0.2.${nextHostOctet}`;
      nextHostOctet += 1;
      if (!usedIps.has(candidate)) {
        usedIps.add(candidate);
        return candidate;
      }
    }
    return '192.0.2.250';
  };

  sanitized.api_vip = uniqueExampleIp(
    remapIpToExample(source.api_vip, source.machine_network_cidr, exampleBase, examplePrefix) || '192.0.2.20'
  );
  sanitized.ingress_vip = uniqueExampleIp(
    remapIpToExample(source.ingress_vip, source.machine_network_cidr, exampleBase, examplePrefix) || '192.0.2.21'
  );
  sanitized.rendezvous_ip = uniqueExampleIp(
    remapIpToExample(source.rendezvous_ip, source.machine_network_cidr, exampleBase, examplePrefix) || '192.0.2.10'
  );

  sanitized.nodes = (source.nodes || []).map((node, index) => {
    const role = node.role === 'worker' ? 'worker' : 'master';
    roleCounts[role] += 1;
    const hostname = `${role}-${roleCounts[role]}`;
    const remappedIp = node.networkMode === 'static'
      ? uniqueExampleIp(
        remapIpToExample(node.ipAddress, source.machine_network_cidr, exampleBase, examplePrefix)
      )
      : '';

    return {
      ...node,
      hostname,
      macAddress: exampleMac(index * 2),
      secondaryMacAddress: node.bondEnabled ? exampleMac(index * 2 + 1) : '',
      ipAddress: remappedIp,
      gateway: node.networkMode === 'static' ? '192.0.2.1' : '',
      dnsServers: node.networkMode === 'static' ? '192.0.2.53' : '',
      labels: '',
      taints: '',
      interfaceName: node.interfaceName || 'eno1',
      secondaryInterfaceName: node.secondaryInterfaceName || 'eno2',
      bondName: node.bondName || 'bond0',
      bondMode: node.bondMode || 'active-backup'
    };
  });

  return sanitized;
}

function buildSanitizedAgentReadme() {
  return [
    'OpenShift agent installer configs (SANITIZED)',
    '',
    'This ZIP is safe to share for troubleshooting. Customer-identifying values were replaced:',
    '- cluster name / base domain',
    '- hostnames',
    '- MAC addresses',
    '- machine-network IPs / VIPs / gateways / DNS',
    '- pull secret, SSH public key, proxy URLs, CA trust bundle',
    '- disconnected registry mirrors / NTP / boot artifact URLs',
    '- node labels and taints',
    '',
    'Preserved (structure only): topology, roles, interface names, bond settings,',
    'network mode (dhcp/static), disk device hints, kernel arguments, and CIDR shapes',
    'for cluster/service networks when they use default OpenShift ranges.',
    '',
    'Do NOT use these files to install a real cluster. Generate configs in the',
    'Installation Console (or use a credential-free handoff) and re-enter secrets locally.',
    ''
  ].join('\n');
}

function generateSanitizedAgentInstallerFiles(input, options = {}) {
  const validation = validateAgentInstaller(input, options);
  if (!validation.valid) {
    const { config: _config, context: _context, ...failure } = validation;
    return failure;
  }
  const sanitized = sanitizeAgentInstallerConfig(validation.config);
  // Sanitized config uses placeholder secrets that still pass schema checks. The
  // disconnected content checks do not apply to placeholders; the real input passed them above.
  const sanitizedValidation = validateAgentInstaller(sanitized, { sanitized: true });
  if (!sanitizedValidation.valid) {
    return {
      valid: false,
      errors: [
        'Failed to build sanitized configs.',
        ...sanitizedValidation.errors
      ],
      warnings: validation.warnings
    };
  }
  const config = sanitizedValidation.config;
  const additionalManifests = buildKernelArgumentManifests(config);
  return {
    valid: true,
    errors: [],
    warnings: [
      ...validation.warnings,
      'Sanitized download redacts customer hostnames, IPs, MACs, secrets, certs, and tokens.'
    ],
    sanitized: true,
    installConfig: buildInstallConfig(config, { disconnected: options.disconnected === true }),
    agentConfig: buildAgentConfig(config),
    additionalManifests,
    kernelArgumentsPreview: additionalManifests['openshift/99-assisted-kernel-arguments.yaml'] || '',
    readme: buildSanitizedAgentReadme()
  };
}

const crcTable = (() => {
  const table = [];
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createZip(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const [name, content] of Object.entries(files)) {
    const nameBuffer = Buffer.from(name);
    const dataBuffer = Buffer.from(content);
    const crc = crc32(dataBuffer);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(dataBuffer.length, 18);
    local.writeUInt32LE(dataBuffer.length, 22);
    local.writeUInt16LE(nameBuffer.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuffer, dataBuffer);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(dataBuffer.length, 20);
    central.writeUInt32LE(dataBuffer.length, 24);
    central.writeUInt16LE(nameBuffer.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuffer);
    offset += local.length + nameBuffer.length + dataBuffer.length;
  }

  const centralOffset = offset;
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(centralOffset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, end]);
}

function pruneSelectedPayload(data, selectedComponentApps) {
  const allowedConfig = new Set([
    ...selectedComponentApps,
    ...(Array.isArray(data.components) ? data.components : [])
  ]);
  if (installAapOrLicenseRequested(data)) allowedConfig.add('aap');
  if (
    Array.isArray(data.components)
    && (data.components.includes('all') || data.components.includes('aws'))
  ) {
    allowedConfig.add('aws');
  }
  // Keep cert_manager config when Default Ingress Certificate is selected so
  // infra.ado can scaffold ado-update-default-ingress-cert-bootstrap.yml.
  if (defaultIngressRequested(data)) allowedConfig.add('cert_manager');
  keepOauthRhbkSupportingConfiguration(data, allowedConfig);
  const componentConfig = {};
  const componentOptions = {};

  for (const [component, config] of Object.entries(data.component_config || {})) {
    if (allowedConfig.has(component)) {
      componentConfig[component] = { ...config };
      if (component === 'idm') {
        delete componentConfig[component].storage;
      }
    }
  }

  for (const [component, options] of Object.entries(data.component_options || {})) {
    if (allowedConfig.has(component)) {
      componentOptions[component] = options;
    }
  }
  if (dedicatedHubPostgresRequested(data)) {
    componentOptions.aap = data.component_options?.aap || ['dedicated_hub_postgres'];
    if (data.component_config?.aap_hub_harden) {
      componentConfig.aap_hub_harden = { ...data.component_config.aap_hub_harden };
    }
  }

  data.component_config = componentConfig;
  data.component_options = componentOptions;
  stripOauthSupportingExecutionOptions(data);
  ensureDefaultIngressConfig(data);

  // Shared OpenShift API host/token must survive for any selected component that
  // runs against the cluster (Virt provision, Grafana, etc.). Bootstrap loads
  // group_vars/all/{{ env }}/infra_config_vars.yml + vault_openshift.yml from
  // data.openshift — not from Contoller extra_vars.
  const keepOpenShiftAuth = installAapFullRequested(data)
    || dedicatedHubPostgresRequested(data)
    || data?.pre_installs?.openshift_agent_enabled === true
    || allowedConfig.has('openshift')
    || allowedConfig.has('openshift_virt')
    || selectedComponentApps.some((name) => /^(openshift_|ocp_|grafana|quay|rhbk|acm|acs|gitlab|netbox|bookstack|minio|zabbix|cert_manager)/.test(String(name || '')));
  if (!keepOpenShiftAuth) {
    delete data.openshift;
  }

  if (!selectedComponentApps.includes('jira') && data.jira) {
    data.jira.enabled = false;
  }

  return data;
}

function configureGitCredentials(repoUrl, token, scmTool = 'gitlab', username = '') {
  gitAuthIncludePath = '';
  if (isPlaceholderGitSecret(token)) {
    event(
      String(token || '').trim()
        ? 'Git token is a redacted placeholder — not writing credentials (re-paste a real PAT)'
        : 'No Git token provided; Git push will require existing credentials or anonymous push access'
    );
    return;
  }

  const remote = cleanGitRemoteUrl(repoUrl);
  const home = process.env.HOME || '/tmp';
  const written = writeAdoGitCredentials({
    repoUrl: remote,
    token,
    username,
    scmTool,
    homeDir: home
  });
  if (written.kind === 'bearer') {
    gitAuthIncludePath = written.path;
    event(`Configured Bitbucket Bearer token auth for ${new URL(remote).host}`);
    return;
  }
  const resolvedUser = resolveGitUsername(scmTool, username);
  event(`Configured Git credentials for ${new URL(remote).host} (user=${resolvedUser})`);
}

function runStream(cmd, args, cwd, eventLabel, envOverrides = {}) {
  return new Promise((resolve) => {
    if (eventLabel) {
      event(eventLabel);
    }

    const displayArgs = redactGitArgsForLog(args).map(arg => {
      const text = String(arg || '');
      // Avoid dumping multi-hundred-line bash -lc scripts (and their ERROR! strings)
      // into the bootstrap log; keep a short preview for debugging.
      if (text.length > 240 || text.includes('\n')) {
        const preview = text.replace(/\s+/g, ' ').slice(0, 160);
        return `${preview}…[script ${text.length} chars]`;
      }
      return text;
    });
    append(`\n\n$ ${cmd} ${displayArgs.join(' ')}\n`);

    const child = spawn(cmd, args, {
      cwd,
      shell: false,
      env: {
        ...buildAnsibleEnv(),
        ...envOverrides
      }
    });
    activeRunChild = child;

    child.stdout.on('data', d => append(d.toString()));
    child.stderr.on('data', d => append(d.toString()));

    child.on('close', code => {
      if (activeRunChild === child) activeRunChild = null;
      append(`\n[exit code ${code}]\n`);

      if (eventLabel) {
        event(`${eventLabel} finished with exit code ${code}`);
      }

      resolve(code);
    });
  });
}

function stopActiveRun(signal = 'SIGTERM') {
  const child = activeRunChild;
  if (!child || child.killed) return false;
  try {
    child.kill(signal);
    releaseRunVaultFile(); // cancel: the password file goes with the process
    return true;
  } catch (err) {
    event(`Failed to stop active run: ${err.message}`);
    return false;
  }
}

function flushWorkspace({ wipeCollections = false } = {}) {
  const removed = [];
  const noted = [];
  bootstrapEpoch += 1;
  const killed = stopActiveRun('SIGTERM');
  releaseRunVaultFile();
  if (killed) noted.push('stopped active bootstrap/playbook process');
  // Best-effort: leftover ansible from a previous broken run.
  for (const pattern of [
    'ansible-playbook.*/workspace/bootstrap-sample',
    'local_components.py.*/workspace/bootstrap-sample',
    'python3.*/workspace/bootstrap-sample/local_components'
  ]) {
    try {
      execFileSync('pkill', ['-f', pattern], { stdio: 'ignore' });
      noted.push(`pkill ${pattern}`);
    } catch {
      // no matching processes
    }
  }

  bootstrapRunning = false;
  bootstrapStartedAt = null;
  localComponentContext = null;
  latestLog = '';
  latestEvents = '';
  latestDebug = {
    repoDir: '',
    preflightPath: '',
    extraVarsPath: '',
    normalizedPayload: null,
    selectedComponents: '',
    selectedComponentApps: [],
    result: null,
    runSnapshot: null
  };

  const targets = [
    path.join(workRoot, 'bootstrap-sample'),
    path.join(workRoot, 'ado-source'),
    path.join(workRoot, 'install-collections.sh'),
    path.join(workRoot, 'stage-ado-source.py'),
    path.join(workRoot, 'runs')
  ];
  if (wipeCollections) {
    targets.push(path.join(workRoot, 'collections'));
  }
  // Drop staged collection copies at /workspace root (not under collections/).
  try {
    for (const name of fs.readdirSync(workRoot)) {
      if (/^infra-automation_development_office-.*\.tar\.gz$/.test(name) || /^ado-.*\.tar\.gz$/.test(name)) {
        targets.push(path.join(workRoot, name));
      }
    }
  } catch {
    // ignore
  }

  for (const target of targets) {
    try {
      if (!fs.existsSync(target)) continue;
      fs.rmSync(target, { recursive: true, force: true });
      removed.push(target);
    } catch (err) {
      noted.push(`failed to remove ${target}: ${err.message}`);
    }
  }

  // Explicit workspace flush removes ADO credential files only.
  gitAuthIncludePath = '';
  try {
    for (const file of clearAdoGitCredentials(process.env.HOME || '/tmp')) {
      removed.push(file);
    }
  } catch (err) {
    noted.push(`failed to remove ADO git credentials: ${err.message}`);
  }

  fs.mkdirSync(workRoot, { recursive: true });
  return { removed, noted, wipeCollections: Boolean(wipeCollections) };
}

function writeIfMissing(filePath, content) {
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, content);
    append(`created: ${filePath}\n`);
    event(`Created starter file ${filePath}`);
  } else {
    append(`exists:  ${filePath}\n`);
    event(`Starter file already exists ${filePath}`);
  }
}

function writeAlways(filePath, content) {
  fs.writeFileSync(filePath, content);
  append(`wrote:   ${filePath}\n`);
  event(`Wrote starter file ${filePath}`);
}

function ensureStarterFiles(repoDir, envName) {
  event('Ensuring required starter files exist');
  append('\n=== Ensuring required starter files exist ===\n');

  writeAlways(path.join(repoDir, 'run-ado-scaffolding.yml'), `---
- name: Generate Bootstrap Repo and Configure AAP
  hosts: localhost
  connection: local
  gather_facts: false

  vars:
    env: "{{ env | default('prod') }}"

    generate_env_vars: true
    generate_env_vars_force: true
    bootstrap_generate_env_vars_force: true
    generate_env_vars_use_aap: true
    generate_env_vars_encrypt_vault_files: true
    bootstrap_generate_env_vars_encrypt_vault_files: true
    bootstrap_generate_env_vars_vault_password_file: "{{ vault_password_file | default(lookup('ansible.builtin.env', 'ANSIBLE_VAULT_PASSWORD_FILE', default='')) }}"
    bootstrap_hub_update_collection_only: "{{ bootstrap_hub_update_collection_only | default(false) | bool }}"
    bootstrap_generate_env_vars_hub_ado_collection_path: "/workspace/ado-source"

    generate_playbooks: "{{ not (bootstrap_hub_update_collection_only | default(false) | bool) }}"
    generate_aap_configs: "{{ not (bootstrap_hub_update_collection_only | default(false) | bool) }}"
    apply_aap_configs: true
    # Hub-only still applies Hub collection publish + EE push via bootstrap_controller.
    bootstrap_apply_aap_configs: "{{ not (bootstrap_hub_update_collection_only | default(false) | bool) }}"

    bootstrap_generate_playbook_repo_git_mode: "{{ bootstrap_generate_playbook_repo_git_mode | default(generate_playbook_repo_git_mode | default('manual')) }}"
    bootstrap_generate_playbook_repo_git_url: "{{ bootstrap_generate_playbook_repo_git_url | default(generate_playbook_repo_git_url | default('')) }}"
    bootstrap_generate_playbook_repo_git_branch: "{{ bootstrap_generate_playbook_repo_git_branch | default(generate_playbook_repo_git_branch | default(aap_git_branch | default('main'))) }}"
    bootstrap_generate_playbook_repo_git_message: "Generate ADO bootstrap content"
    bootstrap_generate_playbook_repo_write_galaxy_requirements: "{{ bootstrap_generate_playbook_repo_write_galaxy_requirements | default(false) | bool }}"

  pre_tasks:
    - name: Load env var files when present (optional for hub-only / vars refresh)
      ansible.builtin.include_vars:
        file: "{{ playbook_dir }}/{{ item }}"
      loop:
        - "group_vars/all/{{ env }}/aap_config_vars.yml"
        - "group_vars/all/{{ env }}/aap_vault.yml"
        - "group_vars/all/{{ env }}/vault_machine_cred.yml"
      when: (playbook_dir ~ '/' ~ item) is file

  roles:
    - role: infra.automation_development_office.bootstrap_controller
`);

  writeAlways(path.join(repoDir, '00-controller-bootstrap.yml'), `---
- name: Bootstrap Controller
  hosts: localhost
  connection: local
  gather_facts: false

  vars:
    env: "{{ env | default('prod') }}"

    generate_env_vars: "{{ generate_env_vars | default(true) }}"
    generate_playbooks: "{{ generate_playbooks | default(true) }}"
    generate_aap_configs: "{{ generate_aap_configs | default(true) }}"
    apply_aap_configs: "{{ apply_aap_configs | default(true) }}"

  roles:
    - role: infra.automation_development_office.bootstrap_controller
`);

  writeAlways(path.join(repoDir, 'inventory'), `localhost ansible_connection=local
`);

  writeAlways(path.join(repoDir, 'ansible.cfg'), `[defaults]
host_key_checking = False
retry_files_enabled = False
stdout_callback = default
interpreter_python = auto_silent
collections_paths = /workspace/collections:./collections:/usr/share/ansible/collections
`);
}

function readTextFromCandidates(candidates) {
  const checked = candidates.filter(Boolean);
  const filePath = checked.find(candidate => fs.existsSync(candidate));

  if (!filePath) {
    return { text: '', filePath: '', checked };
  }

  return {
    text: fs.readFileSync(filePath, 'utf8'),
    filePath,
    checked
  };
}

function adoCollectionRoots() {
  ensureAdoCollectionExtracted();

  return [
    process.env.ADO_COLLECTION_ROOT,
    path.join(__dirname, '..', 'ado'),
    path.join(__dirname, 'collections', 'ansible_collections', 'infra', 'ado'),
    path.join(__dirname, '..', 'collections', 'ansible_collections', 'infra', 'ado'),
    path.join(process.cwd(), 'collections', 'ansible_collections', 'infra', 'ado'),
    path.join('/workspace', 'collections', 'ansible_collections', 'infra', 'ado'),
    path.join('/usr', 'share', 'ansible', 'collections', 'ansible_collections', 'infra', 'ado'),
    path.join('/opt', 'app-root', 'src', 'collections', 'ansible_collections', 'infra', 'ado'),
    path.join('/opt', 'app-root', 'collections', 'ansible_collections', 'infra', 'ado'),
    path.join('/opt', 'ado-collections', 'extracted'),
    path.join('/opt', 'ado-collections', 'ansible_collections', 'infra', 'ado'),
    path.join('/opt', 'app-root', 'ado')
  ].filter(Boolean);
}

function adoCollectionReadmeCandidates() {
  return [
    process.env.ADO_COLLECTION_README,
    ...adoCollectionRoots().flatMap(root => [
      path.join(root, 'README.md'),
      path.join(root, 'README.me')
    ]),
    path.join('/opt', 'ado-collections', 'README.md'),
    path.join('/opt', 'app-root', 'ado', 'README.me'),
    path.join('/workspace', 'README.md'),
    path.join(process.cwd(), 'README.md')
  ];
}

function latestAdoCollectionArchive() {
  const candidates = [
    process.env.ADO_COLLECTION_ARCHIVE,
    path.join(__dirname, 'collections'),
    path.join('/opt', 'ado-collections')
  ].filter(Boolean);

  const archives = [];

  for (const candidate of candidates) {
    if (!candidate) continue;

    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      archives.push(candidate);
      continue;
    }

    if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
      for (const fileName of fs.readdirSync(candidate)) {
        if (/^infra-automation_development_office-.*\.tar\.gz$/.test(fileName)) {
          archives.push(path.join(candidate, fileName));
        }
      }
    }
  }

  return chooseArchive(archives);
}

function ensureAdoCollectionExtracted() {
  const extractRoot = path.join('/opt', 'ado-collections', 'extracted');
  const expectedReadme = path.join(extractRoot, 'README.md');
  const expectedRoles = path.join(extractRoot, 'roles');

  if (fs.existsSync(expectedReadme) && fs.existsSync(expectedRoles)) {
    return;
  }

  const archive = latestAdoCollectionArchive();
  if (!archive) {
    return;
  }

  try {
    fs.mkdirSync(extractRoot, { recursive: true });
    execFileSync('tar', ['-xzf', archive, '-C', extractRoot], {
      stdio: 'ignore'
    });
    event(`Extracted ADO collection documentation from ${archive}`);
  } catch (err) {
    event(`Failed extracting ADO collection documentation: ${err.message}`);
  }
}

function documentationFallback(title, checkedPaths) {
  return `# ${title}

Documentation was not found in the running container image.

The UI checked these paths:

${checkedPaths.map(candidate => `- \`${candidate}\``).join('\n')}

Rebuild the UI container after copying the documentation into the image, or set the matching environment variable to the README path:

- \`ADO_PREFLIGHT_UI_README\` for UI documentation
- \`ADO_COLLECTION_README\` for ADO collection documentation
`;
}

function cleanYamlName(value) {
  return String(value || '')
    .trim()
    .replace(/^['"]|['"]$/g, '')
    .trim();
}

function listYamlFiles(dirPath) {
  if (!fs.existsSync(dirPath)) return [];

  return fs.readdirSync(dirPath)
    .filter(fileName => /\.(yml|yaml)$/.test(fileName))
    .map(fileName => path.join(dirPath, fileName));
}

function addUniqueName(names, value) {
  const name = cleanYamlName(value);
  if (name && !names.includes(name)) {
    names.push(name);
  }
}

function readConfigNames(filePaths) {
  const paths = Array.isArray(filePaths) ? filePaths : [filePaths];
  const existingPaths = paths.filter(filePath => filePath && fs.existsSync(filePath));
  if (existingPaths.length === 0) return [];

  const names = [];
  const text = existingPaths
    .map(filePath => fs.readFileSync(filePath, 'utf8'))
    .join('\n');
  const namePattern = /^\s*-\s+name:\s*(.+?)\s*$/gm;
  let match = namePattern.exec(text);

  while (match) {
    addUniqueName(names, match[1]);
    match = namePattern.exec(text);
  }

  return names;
}

function readControllerConfigNames(filePaths, rootKeys) {
  const paths = Array.isArray(filePaths) ? filePaths : [filePaths];
  const keys = Array.isArray(rootKeys) ? rootKeys : [rootKeys];
  const existingPaths = paths.filter(filePath => filePath && fs.existsSync(filePath));
  if (existingPaths.length === 0) return [];

  const names = [];

  existingPaths.forEach(filePath => {
    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
    let activeRoot = false;

    lines.forEach(line => {
      const rootMatch = line.match(/^([A-Za-z0-9_]+):\s*(.*)$/);
      if (rootMatch) {
        activeRoot = keys.includes(rootMatch[1]);
        return;
      }

      if (!activeRoot) return;

      const nameMatch = line.match(/^\s*-\s+name:\s*(.+?)\s*$/);
      if (nameMatch) {
        addUniqueName(names, nameMatch[1]);
      }
    });
  });

  if (names.length > 0) return names;

  return readConfigNames(existingPaths);
}

function appendListRecap(lines, label, values) {
  lines.push(`${label}:`);

  if (!values || values.length === 0) {
    lines.push('  none');
    return;
  }

  values.forEach(value => lines.push(`  - ${value}`));
}

function mergeRecapValues(...groups) {
  const values = [];

  groups.flat().forEach(value => {
    const cleaned = cleanYamlName(String(value || ''));
    if (cleaned && !values.includes(cleaned)) {
      values.push(cleaned);
    }
  });

  return values;
}

function orgScopedName(name, org, suffix) {
  const cleaned = cleanYamlName(name || '');
  if (cleaned) return cleaned;
  return org ? `${org}-${suffix}` : '';
}

function expectedRecapObjects(data, selectedComponentApps) {
  const org = cleanYamlName(data?.aap?.organization || 'ADO');
  const aap = data?.aap || {};
  const config = data?.component_config || {};
  const selected = new Set(selectedComponentApps || []);
  const credentials = [];
  const inventories = [];
  const inventorySources = [];
  const hosts = ['localhost'];

  const add = (list, value) => {
    const cleaned = cleanYamlName(value || '');
    if (cleaned && !list.includes(cleaned)) list.push(cleaned);
  };

  add(credentials, aap.vault_credential_name || orgScopedName('', org, 'vault'));

  if (aap.machine_credential?.name && ['rhel', 'satellite', 'patching'].some(component => selected.has(component))) {
    add(credentials, aap.machine_credential.name);
  }

  add(inventories, aap.inventory || orgScopedName('', org, 'inventory'));

  const useExistingRhelInventory =
    config.patching?.inventory_mode === 'existing'
    || config.rhel?.inventory_mode === 'existing'
    || config.patching?.use_existing_inventory === true
    || config.rhel?.use_existing_inventory === true;
  const existingRhelInventoryName = cleanYamlName(
    config.patching?.inventory_name
    || config.rhel?.inventory_name
    || config.rhel?.existing_inventory_name
    || ''
  );

  if (
    selected.has('rhel')
    || selected.has('patching')
    || config.satellite?.dynamic_inventory_enabled
  ) {
    if (useExistingRhelInventory && existingRhelInventoryName) {
      add(inventories, existingRhelInventoryName);
    } else if (!useExistingRhelInventory) {
      add(inventories, `${org}-RHEL-Inventory`);
    }
  }

  if (selected.has('idm')) {
    add(inventories, `${org}-IDM-Inventory`);
  }

  if (selected.has('satellite')) {
    add(inventories, `${org}-Satellite-Server-Inventory`);
  }

  if (config.satellite?.dynamic_inventory_enabled) {
    add(credentials, config.satellite.credential_name || `${org} Satellite Service Account`);
    add(inventorySources, config.satellite.inventory_source_name || `${org} Satellite Dynamic Inventory`);
  }

  const rhelHosts = [
    config.rhel?.hostname,
    ...(Array.isArray(config.rhel?.hosts) ? config.rhel.hosts : []),
    ...((!useExistingRhelInventory && selected.has('patching'))
      ? [config.patching?.hostname, ...(Array.isArray(config.patching?.hosts) ? config.patching.hosts : [])]
      : [])
  ];
  rhelHosts.forEach(host => add(hosts, host));
  add(hosts, config.satellite?.hostname);
  add(hosts, config.idm?.hostname);
  add(hosts, config.idm?.replica_hostname);
  add(hosts, config.openshift?.api_host || config.openshift?.hostname);

  return { credentials, inventories, inventorySources, hosts };
}

function readFirstConfigName(files, fallback = 'not configured') {
  const names = readConfigNames(files);
  return names[0] || fallback;
}

function formatBootstrapRuntime(ms) {
  if (!Number.isFinite(ms) || ms < 0) {
    return 'unknown';
  }
  const totalSec = Math.round(ms / 1000);
  const hours = Math.floor(totalSec / 3600);
  const min = Math.floor((totalSec % 3600) / 60);
  const sec = totalSec % 60;
  if (hours > 0) {
    return `${hours}h ${min}m ${sec}s (${totalSec}s total)`;
  }
  if (min > 0) {
    return `${min}m ${sec}s (${totalSec}s total)`;
  }
  return `${sec}s`;
}

function listLocalPlanPlaybooks(repoDir, data = null) {
  const paths = readLocalPlanPlaybookPaths(repoDir);
  if (paths === null) {
    return ['none (re-run Bootstrap so the local playbook plan is written)'];
  }
  if (paths === false) {
    return ['none (component-run-plan.json unreadable)'];
  }
  if (!paths.length) {
    return ['none (no playbooks generated for this selection)'];
  }
  if (!data || typeof data !== 'object') {
    return paths;
  }
  // Never report leftover playbooks from a prior selection (e.g. HTPasswd plan
  // after an NFS-only run that failed before generate_playbook_repo).
  try {
    const { playbookAllowedForSelection } = require('./src/playbookRunnerMapping.mjs');
    const matched = paths.filter((playbook) => playbookAllowedForSelection(playbook, data));
    if (matched.length) return matched;
    return [
      'none (component-run-plan.json does not match current selection — '
      + 'Bootstrap may have failed before playbook generation; prior-run leftovers ignored)'
    ];
  } catch (_err) {
    return paths;
  }
}

/**
 * @returns {string[]|null|false} paths, null if missing, false if unreadable
 */
function readLocalPlanPlaybookPaths(repoDir) {
  const planPath = path.join(repoDir, 'component-run-plan.json');
  if (!fs.existsSync(planPath)) {
    return null;
  }
  try {
    const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
    return (plan.steps || [])
      .filter(step => step && step.available !== false)
      .map(step => step.playbook || step.id)
      .filter(Boolean);
  } catch (_err) {
    return false;
  }
}

async function assessGenerationCompletenessForResult(data, repoDir, ansibleExitCode = null) {
  try {
    const { assessBootstrapGenerationCompleteness } = await import(
      './src/bootstrapGenerationCompleteness.mjs'
    );
    const playbookPaths = readLocalPlanPlaybookPaths(repoDir);
    const paths = Array.isArray(playbookPaths) ? playbookPaths : [];
    return assessBootstrapGenerationCompleteness({
      data,
      playbookPaths: paths,
      ansibleExitCode
    });
  } catch (err) {
    const exitFailed = ansibleExitCode !== null
      && ansibleExitCode !== undefined
      && Number(ansibleExitCode) !== 0;
    return {
      ok: !exitFailed,
      errors: exitFailed
        ? [
          `Bootstrap Ansible exited with code ${ansibleExitCode}. `
            + 'Generation completeness cannot be reported as ok.'
        ]
        : [],
      warnings: [`generation completeness check skipped: ${err.message}`],
      expected: [],
      found: [],
      matched: [],
      missing: [],
      unexpected: [],
      ansibleExitCode
    };
  }
}

function appendGenerationCompletenessRecap(lines, completeness) {
  if (!completeness || typeof completeness !== 'object') return;
  const ok = completeness.ok !== false;
  lines.push(`Generation completeness: ${ok ? 'ok' : 'incomplete'}`);
  if (
    completeness.ansibleExitCode !== null
    && completeness.ansibleExitCode !== undefined
    && Number(completeness.ansibleExitCode) !== 0
  ) {
    lines.push(`  Bootstrap exit code: ${completeness.ansibleExitCode}`);
  }
  if (Array.isArray(completeness.errors) && completeness.errors.length) {
    completeness.errors.forEach((msg) => lines.push(`  ERROR: ${msg}`));
  }
  if (Array.isArray(completeness.warnings) && completeness.warnings.length) {
    completeness.warnings.forEach((msg) => lines.push(`  WARNING: ${msg}`));
  }
  if (Array.isArray(completeness.missing) && completeness.missing.length) {
    lines.push(`  Missing playbooks: ${completeness.missing.join(', ')}`);
  }
  if (
    !ok
    && Array.isArray(completeness.matched)
    && completeness.matched.length === 0
    && Array.isArray(completeness.expected)
    && completeness.expected.length
  ) {
    lines.push(
      '  Matched generated playbooks for this selection: none'
    );
  }
}

function buildBootstrapRecap(data, repoDir, selectedComponentApps, runtimeMs, generationCompleteness = null) {
  const controllerDir = path.join(repoDir, 'configs', 'controller');
  const jobTemplatesDir = path.join(repoDir, 'configs', 'job_templates');
  const workflowsDir = path.join(repoDir, 'configs', 'workflows');
  const projectName = readFirstConfigName(
    path.join(controllerDir, 'projects.yml'),
    data?.aap?.project || 'not configured'
  );
  const lines = [
    '',
    '=== ADO Bootstrap Recap ===',
    `Runtime: ${formatBootstrapRuntime(runtimeMs)}`,
    `AAP Server: ${data?.aap?.hostname || 'not configured'}`,
    `AAP Version: ${aapDottedVersion(
      installAapRequested(data)
        ? (data?.component_config?.aap?.deployment_version || data?.aap?.version)
        : data?.aap?.version
    )}`,
    `Install AAP during bootstrap: ${installAapFullRequested(data) ? 'yes' : 'no'}`,
    `Attach AAP license during bootstrap: ${attachAapLicenseRequested(data) ? 'yes' : 'no'}`,
    ...(installAapFullRequested(data)
      ? [
          `AAP operator scope: ${
            data?.component_config?.aap?.operator_scope === 'namespaced'
              ? 'namespaced'
              : 'all_namespaces'
          }`
        ]
      : []),
    `Configure Contoller (Using AAP): ${data?.aap?.enabled !== false && !installAapFullRequested(data) ? 'yes' : 'no'}`,
    `Organization: ${data?.aap?.organization || 'not configured'}`,
    `Project Name: ${projectName}`,
    `AAP Hub collection update: ${data?.aap?.hub_publish_ado_collection ? 'yes' : 'no'}`,
    `AAP Hub additional playbook collections: ${data?.aap?.hub_publish_preflight_collections ? 'yes' : 'no'}`,
    hubRequirementsRecapLine(data, repoDir),
    `AAP Hub force update: ${data?.aap?.hub_force_ado_collection_update ? 'yes' : 'no'}`,
    `AAP standalone run: ${aapStandaloneRun(data) ? 'yes (AAP tabs only — skip component playbooks/full Contoller scaffolding)' : 'no'}`,
    `Vars/vault only: ${data?.git?.vars_only === true ? 'yes (group_vars only — skip playbooks and Controller apply)' : 'no'}`,
    `AAP Hub hostname: ${data?.aap?.hub_hostname || data?.hub?.hostname || 'defaults to AAP hostname'}`,
    `AAP Hub repository target: ${
      data?.aap?.hub_publish_ado_collection
      || data?.aap?.hub_publish_preflight_collections
        ? 'validated'
        : 'not requested'
    }`,
    `AAP Hub EE push: ${data?.aap?.hub_push_ee ? 'yes' : 'no (optional; default off)'}`,
    ...(data?.aap?.hub_push_ee
      ? [
          `AAP Hub EE registry: ${data?.aap?.hub_ee_registry || data?.aap?.hub_hostname || 'defaults to AAP hostname'}`,
          `AAP Hub EE pull from remote: ${data?.aap?.hub_ee_pull ? 'yes (ghcr/remote)' : 'no (local image only)'}`,
          `AAP Hub EE source: ${data?.aap?.hub_ee_source_image || '(unset)'}`
        ]
      : []),
    `AAP Galaxy credentials setup: ${data?.aap?.galaxy_setup_enabled ? 'yes' : 'no (optional; default off)'}`,
    `Git SSL verify (Preflight clone/push): ${data?.git?.skip_tls_verify === false ? 'enabled' : 'disabled (default)'}`,
    `Controller Git TLS bypass (AWX_TASK_ENV): ${data?.git?.controller_skip_tls_verify === true ? 'requested' : 'off (default)'}`
  ];

  // Hub-only / standalone / Not using AAP: do not list leftover JT/WF YAML
  // from a prior full bootstrap in bootstrap-sample — those were not applied.
  if (data?.aap?.enabled === false) {
    appendListRecap(lines, 'Components', selectedComponentApps);
    appendListRecap(lines, 'Generated playbooks', listLocalPlanPlaybooks(repoDir, data));
    appendGenerationCompletenessRecap(lines, generationCompleteness);
    appendListRecap(lines, 'Job Templates', [
      'skipped (Not using AAP — run playbooks from the local runner)'
    ]);
    appendListRecap(lines, 'Workflow Templates', [
      'skipped (Not using AAP)'
    ]);
    appendListRecap(lines, 'Credentials', [
      'skipped (Not using AAP)'
    ]);
    appendListRecap(lines, 'Inventories', [
      'skipped (Not using AAP)'
    ]);
    appendListRecap(lines, 'Inventory Sources', ['none']);
    appendListRecap(lines, 'Hosts', ['none']);
    lines.push('');
    return lines.join('\n');
  }
  if (aapStandaloneRun(data) || data?.aap?.hub_update_collection_only === true) {
    appendListRecap(lines, 'Components', selectedComponentApps?.length ? selectedComponentApps : ['none (hub-only)']);
    appendListRecap(lines, 'Job Templates', [
      'skipped (hub-only — Contoller JT/WF apply not run; ignore leftover configs on disk)'
    ]);
    appendListRecap(lines, 'Workflow Templates', [
      'skipped (hub-only)'
    ]);
  } else {
    appendListRecap(lines, 'Components', selectedComponentApps);
    appendListRecap(lines, 'Job Templates', readConfigNames([
      path.join(controllerDir, 'job_templates.yml'),
      ...listYamlFiles(jobTemplatesDir)
    ]));
    appendListRecap(lines, 'Workflow Templates', readConfigNames([
      path.join(workflowsDir, 'bootstrap_workflows.yml'),
      ...listYamlFiles(workflowsDir)
    ]));
  }
  const expectedObjects = expectedRecapObjects(data, selectedComponentApps);
  appendListRecap(lines, 'Credentials', mergeRecapValues(
    readControllerConfigNames(
      path.join(controllerDir, 'credentials.yml'),
      ['controller_bootstrap_controller_credentials', 'controller_credentials']
    ),
    expectedObjects.credentials
  ));
  appendListRecap(lines, 'Inventories', mergeRecapValues(
    readControllerConfigNames(
      path.join(controllerDir, 'inventories.yml'),
      ['controller_bootstrap_controller_inventories', 'controller_inventories']
    ),
    expectedObjects.inventories
  ));
  appendListRecap(lines, 'Inventory Sources', mergeRecapValues(
    readControllerConfigNames(
      path.join(controllerDir, 'inventory_sources.yml'),
      ['controller_bootstrap_controller_inventory_sources', 'controller_inventory_sources']
    ),
    expectedObjects.inventorySources
  ));
  appendListRecap(lines, 'Hosts', mergeRecapValues(
    readControllerConfigNames(
      path.join(controllerDir, 'hosts.yml'),
      ['bootstrap_controller_controller_hosts', 'controller_hosts']
    ),
    expectedObjects.hosts
  ));
  if (
    generationCompleteness
    && Array.isArray(generationCompleteness.expected)
    && generationCompleteness.expected.length
  ) {
    appendListRecap(lines, 'Generated playbooks', listLocalPlanPlaybooks(repoDir, data));
    appendGenerationCompletenessRecap(lines, generationCompleteness);
  }
  lines.push('');

  return lines.join('\n');
}

const RHBK_ZIP_MAX_BYTES = 512 * 1024 * 1024;
const rhbkZipUploadDir = path.join(workRoot, 'uploads', 'rhbk-standalone');

function safeRhbkZipName(raw) {
  const base = path.basename(String(raw || 'rhbk.zip'))
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '');
  const name = base || 'rhbk.zip';
  return name.toLowerCase().endsWith('.zip') ? name : `${name}.zip`;
}

function isRhbkZipUploadPath(candidate) {
  const resolved = path.resolve(String(candidate || ''));
  const root = `${path.resolve(rhbkZipUploadDir)}${path.sep}`;
  return resolved.startsWith(root) && resolved.toLowerCase().endsWith('.zip');
}

app.post('/api/rhbk-standalone-zip', (req, res) => {
  const filename = safeRhbkZipName(req.get('X-Filename') || req.get('x-filename'));
  fs.mkdirSync(rhbkZipUploadDir, { recursive: true });
  const dest = path.join(rhbkZipUploadDir, filename);
  const tmp = `${dest}.partial`;
  let bytes = 0;
  let tooLarge = false;
  const out = fs.createWriteStream(tmp);
  req.on('data', chunk => {
    bytes += chunk.length;
    if (bytes > RHBK_ZIP_MAX_BYTES && !tooLarge) {
      tooLarge = true;
      req.destroy();
      out.destroy();
      fs.unlink(tmp, () => {});
      if (!res.headersSent) {
        res.status(413).json({ error: 'RHBK zip exceeds 512MB' });
      }
    }
  });
  req.pipe(out);
  out.on('error', err => {
    fs.unlink(tmp, () => {});
    if (!res.headersSent) {
      res.status(500).json({ error: err.message || 'Failed to stage RHBK zip' });
    }
  });
  out.on('finish', () => {
    if (tooLarge || res.headersSent) return;
    try {
      fs.renameSync(tmp, dest);
      res.json({
        filename,
        upload_path: dest,
        repo_path: `files/${filename}`
      });
    } catch (err) {
      fs.unlink(tmp, () => {});
      res.status(500).json({ error: err.message || 'Failed to store RHBK zip' });
    }
  });
});

app.delete('/api/rhbk-standalone-zip', (req, res) => {
  const candidate = req.body?.upload_path;
  if (!isRhbkZipUploadPath(candidate)) {
    return res.status(400).json({ error: 'Invalid upload path' });
  }
  fs.unlink(candidate, () => res.json({ ok: true }));
});

function resolveLocalComponentsRunner(repoDir) {
  // Prefer the collection copy so local/no-AAP runner fixes apply without requiring a
  // full re-bootstrap just to refresh the vendored script in the generated repo.
  const candidates = [
    path.join('/workspace/collections/ansible_collections/infra/automation_development_office/roles/bootstrap_generate_playbook_repo/files/local_components.py'),
    path.join('/opt/ado-collections/extracted/roles/bootstrap_generate_playbook_repo/files/local_components.py'),
    path.join(__dirname, 'collections', 'ansible_collections', 'infra', 'ado', 'roles', 'bootstrap_generate_playbook_repo', 'files', 'local_components.py'),
    path.join(repoDir, 'local_components.py')
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return path.join(repoDir, 'local_components.py');
}

function loadYamlFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  try {
    // Minimal YAML subset for flat htpasswd keys (js-yaml may be unavailable).
    const text = fs.readFileSync(filePath, 'utf8');
    if (text.startsWith('$ANSIBLE_VAULT')) return {};
    const out = {};
    for (const line of text.split(/\r?\n/)) {
      const match = line.match(/^([A-Za-z0-9_]+):\s*(.*)$/);
      if (!match) continue;
      let value = match[2].trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      out[match[1]] = value;
    }
    return out;
  } catch (_err) {
    return {};
  }
}

function htpasswdFormVarsFromBootstrapRepo(repoDir, environment) {
  const formVars = {};
  const envName = String(environment || 'dev').trim() || 'dev';
  const envDir = path.join(repoDir, 'group_vars', 'all', envName);
  for (const fileName of ['vars_admin_htpasswd.yml', 'vars_htpass_admin.yml', 'vars_openshift.yml']) {
    const data = loadYamlFile(path.join(envDir, fileName));
    for (const key of ['htpasswd_idp_name', 'htpasswd_idp', 'htpasswd_secret', 'htpasswd_action']) {
      if (data[key] && !formVars[key]) formVars[key] = String(data[key]).trim();
    }
  }
  let preflightPath = latestDebug.preflightPath;
  if (!preflightPath || !fs.existsSync(preflightPath)) {
    const matches = fs.readdirSync(repoDir)
      .filter((name) => name.startsWith('ado-preflight-') && name.endsWith('.json'))
      .map((name) => path.join(repoDir, name));
    matches.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    preflightPath = matches[0] || '';
  }
  if (preflightPath && fs.existsSync(preflightPath)) {
    try {
      const preflight = JSON.parse(fs.readFileSync(preflightPath, 'utf8'));
      const openshift = preflight.openshift || {};
      const idp = String(openshift.htpasswd_idp_name || '').trim();
      const secret = String(openshift.htpasswd_secret || '').trim() || (idp ? `${idp}-secret` : '');
      if (idp) {
        formVars.htpasswd_idp_name = idp;
        formVars.htpasswd_idp = idp;
      }
      if (secret) formVars.htpasswd_secret = secret;
      if (openshift.htpasswd_action) {
        formVars.htpasswd_action = openshift.htpasswd_action;
      }
    } catch (_err) {
      // ignore malformed preflight
    }
  }
  return formVars;
}

function stepsIncludeHtpasswd(steps) {
  return (Array.isArray(steps) ? steps : []).some((step) => {
    const text = String(step || '').toLowerCase();
    return text.includes('htpass') || text.includes('htpasswd') || text.includes('admin_htpasswd');
  });
}

function loadLocalComponentPlan() {
  if (!localComponentContext?.repoDir) return null;
  try {
    return JSON.parse(
      fs.readFileSync(path.join(localComponentContext.repoDir, 'component-run-plan.json'), 'utf8')
    );
  } catch {
    return null;
  }
}

function currentPlaybookGenerationIdentity(body) {
  const preflight = body?.preflight;
  if (!preflight || typeof preflight !== 'object' || Array.isArray(preflight)) return '';
  return executionIdentity.identityFor(preflight);
}

function assertGeneratedPlaybookAuthorized(body) {
  const { authorizeGeneratedPlaybookRequest } = require('./src/bootstrapConfigIdentity.mjs');
  const plan = loadLocalComponentPlan();
  const auth = authorizeGeneratedPlaybookRequest({
    body: body || {},
    localContext: localComponentContext
      ? {
        id: localComponentContext.id,
        generationIdentity: localComponentContext.generationIdentity || null,
        runId: localComponentContext.runId
          || latestDebug.runSnapshot?.runId
          || latestDebug.result?.runId
          || null
      }
      : null,
    plan: plan
      ? { ...plan, planId: localComponentContext?.id, steps: plan.steps || [] }
      : null,
    identityFor: (data) => executionIdentity.identityFor(data),
    identitiesMatch: (left, right) => executionIdentity.identitiesMatch(left, right)
  });
  if (!auth.ok) {
    const err = new Error(auth.error || 'Playbook request rejected.');
    err.statusCode = auth.status || 409;
    throw err;
  }
  return plan;
}

function componentRequestFile(body) {
  assertGeneratedPlaybookAuthorized(body);
  if (!localComponentContext || body.planId !== localComponentContext.id) {
    const err = new Error('Run bootstrap successfully with Not using AAP before selecting components.');
    err.statusCode = 409;
    throw err;
  }
  const directory = fs.mkdtempSync(path.join(require('os').tmpdir(), 'ado-components-'));
  const file = path.join(directory, 'request.json');
  const steps = Array.isArray(body.steps) ? body.steps : [];
  let form_vars = {};
  // Only attach htpasswd_* when an HTPasswd playbook is selected — never for cert-manager alone.
  if (stepsIncludeHtpasswd(steps)) {
    const fromRepo = htpasswdFormVarsFromBootstrapRepo(
      localComponentContext.repoDir,
      localComponentContext.environment || 'dev'
    );
    const fromBody = body.form_vars && typeof body.form_vars === 'object' ? body.form_vars : {};
    form_vars = { ...fromRepo, ...fromBody };
    if (form_vars.htpasswd_idp_name) {
      append(`Component form_vars htpasswd_idp_name=${form_vars.htpasswd_idp_name} secret=${form_vars.htpasswd_secret || ''}\n`);
    }
  }
  const step_options = (body.step_options && typeof body.step_options === 'object')
    ? body.step_options
    : {};
  fs.writeFileSync(file, JSON.stringify({
    steps,
    values: body.values || {},
    form_vars,
    extra_args: String(body.extra_args || ''),
    step_options
  }), { mode: 0o600 });
  return { directory, file };
}

function previewComponentCommands(file) {
  const { repoDir } = localComponentContext;
  const runner = resolveLocalComponentsRunner(repoDir);
  return JSON.parse(execFileSync('python3', [runner, '--repo', repoDir, '--request', file, '--preview'], { encoding: 'utf8', timeout: 15000, maxBuffer: 1024 * 1024 }));
}

app.get('/api/components/plan', (req, res) => {
  if (!localComponentContext) return res.status(404).json({ error: 'No successful local bootstrap is available.' });
  if (!isValidGenerationIdentity(localComponentContext.generationIdentity)) {
    return res.status(409).json({
      error: 'Generated artifacts cannot be authorized because this run has no valid generation identity. Run Bootstrap again before previewing or executing generated playbooks.'
    });
  }
  try {
    const plan = JSON.parse(fs.readFileSync(path.join(localComponentContext.repoDir, 'component-run-plan.json'), 'utf8'));
    const safePlan = { ...plan };
    delete safePlan.generationIdentity;
    res.json({
      ...safePlan,
      planId: localComponentContext.id,
      runId: localComponentContext.runId
        || latestDebug.runSnapshot?.runId
        || latestDebug.result?.runId
        || null,
      fingerprintDigest: publicFingerprintDigestFromRecord({
        fingerprint: latestDebug.runSnapshot?.fingerprint || latestDebug.result?.fingerprint || null,
        fingerprintDigest: localComponentContext.fingerprintDigest
          || latestDebug.runSnapshot?.fingerprintDigest
          || latestDebug.result?.fingerprintDigest
          || null
      })
    });
  } catch (err) { res.status(409).json({ error: 'Regenerate bootstrap to create the component execution plan.' }); }
});

/**
 * Map playbook path → component key used in vars_{component}.yml / vault_{component}.yml.
 * Falls back to hyphen→underscore of the playbook directory name.
 */
function componentKeyFromPlaybook(playbookPath) {
  const normalized = String(playbookPath || '').replace(/\\/g, '/');
  const map = {
    'cert-manager': 'cert_manager',
    'admin_htpasswd': 'admin_htpasswd',
    htpass: 'admin_htpasswd',
    openshift: 'openshift',
    console: 'console',
    rhbk: 'rhbk',
    grafana: 'grafana',
    gitlab: 'gitlab',
    quay: 'quay',
    minio: 'minio',
    netbox: 'netbox',
    bookstack: 'bookstack',
    zabbix: 'zabbix',
    acm: 'acm',
    acs: 'acs',
    gitops: 'gitops',
    oadp: 'oadp',
    pega: 'pega',
    dirsrv: 'dirsrv',
    kafka: 'kafka',
    eck: 'eck',
    'dev-hub': 'dev_hub',
    'dev_hub': 'dev_hub',
    'devspaces': 'devspaces',
    ocp_compliance: 'ocp_compliance'
  };
  const parts = normalized.split('/').filter(Boolean);
  const dir = parts.length >= 2 && parts[0] === 'playbooks' ? parts[1] : parts[0];
  if (normalized.includes('htpass')) return 'admin_htpasswd';
  if (normalized.includes('console-plugins')) return 'console';
  if (normalized.includes('console-banner')) return 'console_banner';
  return map[dir] || String(dir || '').replace(/-/g, '_');
}

function redactGroupVarsText(fileName, text) {
  const raw = String(text || '');
  if (raw.startsWith('$ANSIBLE_VAULT')) {
    return '# Ansible Vault encrypted — contents hidden in explain.\n# Decrypt with the Vault mechanism of the run (ANSIBLE_VAULT_PASSWORD_FILE or --vault-password-file) when the playbook runs.\n';
  }
  let out = raw
    .replace(/-----BEGIN [^-]+-----[\s\S]*?-----END [^-]+-----/g, '-----BEGIN …-----\n(redacted PEM)\n-----END …-----')
    .replace(/^([A-Za-z0-9_]*?(?:password|passwd|token|secret|api_key|private_key|oauth|bearer)[A-Za-z0-9_]*):\s*.+$/gim, '$1: (redacted)');
  // Long single-line base64 (e.g. idm_ca_bundle_content_base64)
  out = out.replace(/^([A-Za-z0-9_]*(?:base64|pem|crt|key)[A-Za-z0-9_]*):\s*'?[A-Za-z0-9+/=]{80,}'?\s*$/gim, '$1: (redacted)');
  if (/vault/i.test(fileName) && out.length > 4000) {
    return `# ${fileName} truncated for explain (${out.length} chars).\n${out.slice(0, 4000)}\n# …\n`;
  }
  return out;
}

function listGroupVarsForPlaybook(repoDir, playbookPath, envName) {
  const env = String(envName || 'dev').trim() || 'dev';
  const envDir = path.join(repoDir, 'group_vars', 'all', env);
  const relBase = `group_vars/all/${env}`;
  if (!fs.existsSync(envDir)) {
    return {
      env,
      dir: relBase,
      playbook: playbookPath,
      component: componentKeyFromPlaybook(playbookPath),
      files: [],
      error: `Directory ${relBase} not found. Run Bootstrap first.`
    };
  }
  const component = componentKeyFromPlaybook(playbookPath);
  const preferred = [
    'infra_config_vars.yml',
    `vars_${component}.yml`,
    `vault_${component}.yml`,
    'vars_openshift.yml',
    'vault_openshift.yml'
  ];
  if (component === 'console') {
    preferred.push('vars_console.yml', 'vault_console.yml');
  }
  if (component === 'console_banner') {
    preferred.push('vars_console_banner.yml', 'vault_console_banner.yml');
  }
  if (component === 'admin_htpasswd') {
    preferred.push('vars_admin_htpasswd.yml', 'vault_admin_htpasswd.yml');
  }
  const onDisk = fs.readdirSync(envDir)
    .filter((name) => name.endsWith('.yml') || name.endsWith('.yaml'))
    .sort();
  const ordered = [];
  const seen = new Set();
  for (const name of preferred) {
    if (onDisk.includes(name) && !seen.has(name)) {
      ordered.push(name);
      seen.add(name);
    }
  }
  for (const name of onDisk) {
    if (!seen.has(name)) {
      ordered.push(name);
      seen.add(name);
    }
  }
  const files = ordered.map((name) => {
    const full = path.join(envDir, name);
    let content = '';
    let missing = false;
    try {
      content = redactGroupVarsText(name, fs.readFileSync(full, 'utf8'));
    } catch (_err) {
      missing = true;
      content = `# Unable to read ${name}\n`;
    }
    return {
      name,
      path: `${relBase}/${name}`,
      preferred: preferred.includes(name),
      vault: /^vault_/i.test(name) || content.includes('Ansible Vault encrypted'),
      missing,
      content
    };
  });
  return {
    env,
    dir: relBase,
    playbook: playbookPath,
    component,
    defaultFile: files.find((f) => f.preferred && f.name.startsWith('vars_'))?.name
      || files.find((f) => f.preferred)?.name
      || files[0]?.name
      || '',
    files
  };
}

app.get('/api/components/group-vars', (req, res) => {
  const playbook = String(req.query.playbook || '').trim();
  const env = String(req.query.env || localComponentContext?.environment || 'dev').trim() || 'dev';
  if (!playbook || playbook.includes('..') || !playbook.startsWith('playbooks/')) {
    return res.status(400).json({ error: 'Query playbook=playbooks/.../file.yml is required.' });
  }
  const repoDir = localComponentContext?.repoDir
    || latestDebug.repoDir
    || path.join(workRoot, 'bootstrap-sample');
  if (!fs.existsSync(repoDir)) {
    return res.status(404).json({ error: 'Bootstrap repo not found. Run Bootstrap first.' });
  }
  try {
    res.json(listGroupVarsForPlaybook(repoDir, playbook, env));
  } catch (err) {
    res.status(500).json({ error: err.message || String(err) });
  }
});

app.post('/api/components/preview', (req, res) => {
  let request;
  try {
    request = componentRequestFile(req.body);
    res.json({ commands: previewComponentCommands(request.file) });
  } catch (err) {
    const status = err.statusCode || 400;
    res.status(status).json({ error: err.stderr ? String(err.stderr).trim() : err.message });
  } finally { if (request) fs.rmSync(request.directory, { recursive: true, force: true }); }
});

app.get('/api/execution-mode', (req, res) => {
  return res.json({
    aapEnabled: authoritativeAapEnabled,
    localDispatchAuthorized: Boolean(localComponentContext)
      && authoritativeAapEnabled === false
      && isValidGenerationIdentity(localComponentContext.generationIdentity)
  });
});

app.post('/api/execution-mode', (req, res) => {
  const next = req.body?.aapEnabled;
  if (next !== true && next !== false) {
    return res.status(400).json({
      error: 'aapEnabled must be true (Using AAP) or false (Not using AAP).'
    });
  }
  if (bootstrapAdmissionHeld || bootstrapRunning) {
    return res.status(409).json({
      error: 'Cannot change execution mode while Bootstrap admission or a run is in progress.'
    });
  }
  const seq = Number(req.body?.seq);
  if (Number.isFinite(seq) && seq > 0 && seq < executionModeNotifySeq) {
    return res.json({
      ok: true,
      ignored: true,
      seq: executionModeNotifySeq,
      aapEnabled: authoritativeAapEnabled,
      localDispatchAuthorized: Boolean(localComponentContext)
      && authoritativeAapEnabled === false
      && isValidGenerationIdentity(localComponentContext.generationIdentity)
    });
  }
  if (Number.isFinite(seq) && seq > 0) executionModeNotifySeq = seq;
  const previous = authoritativeAapEnabled;
  authoritativeAapEnabled = next === true;
  if (previous !== authoritativeAapEnabled) {
    localComponentContext = null;
  }
  return res.json({
    ok: true,
    seq: executionModeNotifySeq,
    aapEnabled: authoritativeAapEnabled,
    localDispatchAuthorized: Boolean(localComponentContext)
      && authoritativeAapEnabled === false
      && isValidGenerationIdentity(localComponentContext.generationIdentity)
  });
});

app.post('/api/components/run', async (req, res) => {
  // A focused run_scope is not executable yet (C1). Rejected here, never run as "everything".
  const runScopeGuard = guardExecutionRunScope(req.body);
  if (!runScopeGuard.ok) return res.status(runScopeGuard.status).json(runScopeGuard.body);
  req.body = runScopeGuard.body;
  const dispatchBlock = localDispatchBlockedReason({
    admissionHeld: bootstrapAdmissionHeld,
    bootstrapRunning,
    authoritativeAapEnabled,
    contextAapEnabled: localComponentContext?.aapEnabled === true,
    contextRunId: localComponentContext?.runId || null,
    expectedRunId: req.body?.expectedRunId || req.body?.runId || null,
    contextFingerprint: localComponentContext?.generationIdentity || null,
    formFingerprint: currentPlaybookGenerationIdentity(req.body) || null,
    requireGenerationIdentity: Boolean(localComponentContext)
  });
  if (dispatchBlock) {
    return res.status(dispatchBlock.status).json({ error: dispatchBlock.error });
  }
  if (bootstrapRunning) return res.status(409).json({ error: 'A run is already in progress.' });
  if (latestDebug?.result?.mode === 'simulation') {
    return res.status(403).json({
      error:
        'Simulation Mode does not run generated playbooks against infrastructure. '
        + 'Turn Simulation Mode off and use a live bootstrap when you are ready to execute.'
    });
  }
  let request;
  let context;
  const componentVaultPassword = String(req.body?.vault_password ?? '').trim();
  try {
    request = componentRequestFile(req.body);
    previewComponentCommands(request.file); // Validate every selected step before any mutation.
    context = { ...localComponentContext };
    const vaultRuntime = await loadVaultRuntime();
    if (!componentVaultPassword && context.repoDir && vaultRuntime.repoHasVaultEncryptedFiles(context.repoDir)) {
      const missing = new Error(
        'The Vault password is required to run selected playbooks. It is kept only for the duration of the run '
        + '(Credentials → Vault).'
      );
      missing.statusCode = 400;
      throw missing;
    }
    if (componentVaultPassword) {
      releaseRunVaultFile();
      runVaultHandle = vaultRuntime.createVaultPasswordFile(componentVaultPassword);
      context.env = { ...context.env, ...vaultRuntime.vaultFileEnv(runVaultHandle) };
    }
  } catch (err) {
    releaseRunVaultFile();
    if (request) fs.rmSync(request.directory, { recursive: true, force: true });
    const status = err.statusCode || 400;
    return res.status(status).json({ error: err.stderr ? String(err.stderr).trim() : err.message });
  }
  bootstrapRunning = true;
  bootstrapStartedAt = Date.now();
  latestLog = '';
  latestEvents = '';
  latestDebug.result = null;
  res.status(202).json({
    status: 'started',
    runId: context.runId || latestDebug.runSnapshot?.runId || null,
    fingerprintDigest: context.fingerprintDigest || latestDebug.runSnapshot?.fingerprintDigest || null
  });
  try {
    event('Refreshing infra.automation_development_office from baked /opt/ado-collections before component run');
    const refreshCode = await runStream('bash', ['-lc', [
      'set -euo pipefail',
      'COLLECTION_DIR=/opt/ado-collections',
      'mkdir -p /workspace/collections',
      'ado_archive="$(find "$COLLECTION_DIR" -maxdepth 1 -name \'infra-automation_development_office-*.tar.gz\' | sort -V | tail -n 1)"',
      'if [ -z "$ado_archive" ]; then echo "ERROR: no infra-automation_development_office-*.tar.gz in $COLLECTION_DIR"; exit 1; fi',
      'echo "Installing $ado_archive"',
      'ansible-galaxy collection install "$ado_archive" -p /workspace/collections --force --no-deps'
    ].join('\n')], context.repoDir, 'Refreshing infra.automation_development_office collection', context.env);
    if (refreshCode !== 0) {
      throw new Error(`Failed to refresh infra.automation_development_office collection (exit ${refreshCode})`);
    }
    event('Running selected generated components in the pod');
    const code = await runStream('python3', [resolveLocalComponentsRunner(context.repoDir), '--repo', context.repoDir, '--request', request.file], context.repoDir, 'Running selected components', context.env);
    const runtime = formatBootstrapRuntime(Date.now() - bootstrapStartedAt);
    latestDebug.result = withRunCorrelation({
      status: code === 0 ? 'complete' : 'failed',
      exitCode: code,
      phase: 'components',
      bootstrapRuntime: runtime,
      runId: context.runId || latestDebug.runSnapshot?.runId || null,
      fingerprintDigest: context.fingerprintDigest || latestDebug.runSnapshot?.fingerprintDigest || null
    });
    // Persist human-readable completion into latestLog so downloaded logs and Run History match.
    try {
      const { appendExecutionCompletionSummary, logHasExecutionCompletionSummary } = await import(
        './src/executionCompletionSummary.mjs'
      );
      if (!logHasExecutionCompletionSummary(latestLog)) {
        latestLog = appendExecutionCompletionSummary(latestLog, {
          logText: latestLog,
          operation: 'Run selected playbooks',
          environment: String(request?.environment || latestDebug.runSnapshot?.environment || '—'),
          mode: 'Local / No AAP',
          duration: runtime || '',
          exitCode: code,
          status: code === 0 ? 'complete' : 'failed',
          gitPush: 'skipped',
          // No disclaimer notes on success — Git status is Workflow Progress / generation-time.
          notes: []
        });
        scheduleRunPersist();
      }
    } catch {
      /* completion summary is best-effort */
    }
    event(`Bootstrap finished exitCode=${code}`);
  } catch (err) {
    latestDebug.result = withRunCorrelation({
      status: 'failed',
      exitCode: 2,
      phase: 'components',
      error: err.message,
      runId: context?.runId || latestDebug.runSnapshot?.runId || null,
      fingerprintDigest: context?.fingerprintDigest || latestDebug.runSnapshot?.fingerprintDigest || null
    });
    append(`Component execution failed: ${err.message}\n`);
    event('Bootstrap finished exitCode=2');
  } finally {
    releaseRunVaultFile(); // success, failure and exceptions
    bootstrapRunning = false;
    bootstrapStartedAt = null;
    fs.rmSync(request.directory, { recursive: true, force: true });
  }
});

app.get('/api/logs' , (req, res) => {
  res.type('text/plain').send(latestLog);
});

app.get('/api/events', (req, res) => {
  res.type('text/plain').send(latestEvents);
});

/**
 * kubernetes.core AAP post-install verification result (written during Run AAP Install).
 * Poll while Bootstrap/components run; never invents Gateway URLs.
 */
app.get('/api/bootstrap/aap-install-verify', (req, res) => {
  const repoDir = latestDebug.repoDir
    || localComponentContext?.repoDir
    || path.join(workRoot, 'bootstrap-sample');
  const read = readAapInstallVerifyResult(repoDir);
  return res.json({
    ok: read.ok,
    path: read.path,
    result: read.result,
    error: read.error,
    bootstrapRunning: Boolean(bootstrapRunning),
    runId: latestDebug.runSnapshot?.runId || latestDebug.result?.runId || null
  });
});

app.get('/api/bootstrap/result', (req, res) => {
  const repoDirForVerify = latestDebug.repoDir
    || localComponentContext?.repoDir
    || path.join(workRoot, 'bootstrap-sample');
  const aapInstallVerify = readAapInstallVerifyResult(repoDirForVerify);
  if (bootstrapAdmissionHeld && !admissionAccepted) {
    const snap = latestDebug.runSnapshot || {};
    return res.status(202).json({
      ...admissionPollBody({
        runId: snap.runId || null,
        fingerprintDigest: snap.fingerprintDigest || null,
        mode: snap.mode || null,
        startedAt: snap.startedAt || null
      }),
      aapInstallVerify: aapInstallVerify.result || null
    });
  }
  if (bootstrapRunning && !latestDebug.result) {
    const snap = latestDebug.runSnapshot || {};
    return res.status(202).json({
      status: 'running',
      message: 'Bootstrap in progress',
      runId: snap.runId || null,
      fingerprintDigest: snap.fingerprintDigest || null,
      mode: snap.mode || null,
      startedAt: snap.startedAt || bootstrapStartedAt || null,
      selectedComponents: snap.selectedComponents || [],
      selectedComponentApps: snap.selectedComponentApps || [],
      environment: snap.environment || '',
      preflightWritten: snap.preflightWritten === true,
      processActive: Boolean(activeRunChild) || bootstrapRunning,
      persisted: true,
      aapInstallVerify: aapInstallVerify.result || null
    });
  }
  if (latestDebug.result) {
    return res.json({
      ...sanitizePublicRunRecord(latestDebug.result),
      aapInstallVerify: aapInstallVerify.result
        || latestDebug.result.aapInstallVerify
        || null
    });
  }
  // Idle process but a prior run may still be on disk (after restart).
  // Never restore that history into live buffers while a new admission owns the console.
  if (!idleRestoreAllowed({
    admissionHeld: bootstrapAdmissionHeld,
    bootstrapRunning,
    liveResult: latestDebug.result
  })) {
    return res.status(202).json(admissionPollBody({
      runId: latestDebug.runSnapshot?.runId || null,
      fingerprintDigest: latestDebug.runSnapshot?.fingerprintDigest || null
    }));
  }
  return getRunStore().then((m) => {
    const loaded = m.loadPersistedRun(workRoot, { markOrphanInterrupted: false });
    if (loaded?.result) {
      latestDebug.result = sanitizePublicRunRecord(loaded.result);
      latestDebug.runSnapshot = loaded.meta;
      if (!latestLog && loaded.logs) latestLog = loaded.logs;
      if (!latestEvents && loaded.events) latestEvents = loaded.events;
      return res.json(latestDebug.result);
    }
    if (loaded?.meta?.status === 'interrupted' || loaded?.orphaned) {
      const result = sanitizePublicRunRecord(loaded.result || {
        status: 'interrupted',
        runId: loaded.runId,
        fingerprintDigest: loaded.meta?.fingerprintDigest || null,
        fingerprintKind: loaded.meta?.fingerprintKind || null,
        fingerprint: loaded.meta?.fingerprint || null,
        error: 'Interrupted — restored from disk after Preflight restart.'
      });
      latestDebug.result = result;
      return res.json(result);
    }
    return res.status(404).json({
      status: 'idle',
      message: 'Bootstrap not started',
      runId: latestDebug.runSnapshot?.runId || loaded?.runId || null,
      fingerprintDigest: publicFingerprintDigestFromRecord({
        fingerprint: latestDebug.runSnapshot?.fingerprint || loaded?.meta?.fingerprint || null,
        fingerprintKind: latestDebug.runSnapshot?.fingerprintKind || loaded?.meta?.fingerprintKind || null,
        fingerprintDigest: latestDebug.runSnapshot?.fingerprintDigest
          || loaded?.meta?.fingerprintDigest
          || null
      })
    });
  }).catch(() => res.status(404).json({
    status: 'idle',
    message: 'Bootstrap not started',
    runId: latestDebug.runSnapshot?.runId || null,
    fingerprintDigest: publicFingerprintDigestFromRecord(latestDebug.runSnapshot || {})
  }));
});

/** Persistent Run History (AAP Controller-style Jobs archive). */
app.get('/api/history/settings', async (req, res) => {
  try {
    const h = await getHistoryStore();
    const root = await ensureHistoryRoot();
    const settings = h.loadHistorySettings(root);
    res.json({
      ...settings,
      retentionChoices: h.RETENTION_CHOICES,
      historyRoot: root,
      defaultRetention: h.DEFAULT_RETENTION,
      storage: h.describeHistoryStorage(root)
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/history/settings', async (req, res) => {
  try {
    const h = await getHistoryStore();
    const root = await ensureHistoryRoot();
    const settings = h.saveHistorySettings(root, {
      retentionLimit: req.body?.retentionLimit
    });
    const pruned = h.pruneHistory(root, { retentionLimit: settings.retentionLimit });
    res.json({ ...settings, pruned });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/history/runs', async (req, res) => {
  try {
    const h = await getHistoryStore();
    const root = await ensureHistoryRoot();
    const listed = h.listHistoryRuns(root, {
      status: req.query.status,
      environment: req.query.environment,
      q: req.query.q,
      sort: req.query.sort === 'oldest' ? 'oldest' : 'latest',
      limit: req.query.limit
    });
    const runs = listed.runs.map((r) => ({
      ...r,
      duration: h.formatDurationMs(r.durationMs),
      jobLabel: `#${r.jobNumber}`
    }));
    res.json({ ...listed, runs });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/history/runs/:runId', async (req, res) => {
  try {
    const h = await getHistoryStore();
    const root = await ensureHistoryRoot();
    const detail = h.getHistoryRun(root, req.params.runId);
    if (!detail) return res.status(404).json({ error: 'Run not found in history.' });
    res.json({
      metadata: sanitizePublicRunRecord({
        ...detail.metadata,
        duration: h.formatDurationMs(detail.metadata.durationMs),
        jobLabel: detail.metadata.jobNumber != null ? `#${detail.metadata.jobNumber}` : null
      }),
      result: detail.result ? sanitizePublicRunRecord(detail.result) : detail.result,
      config: detail.config,
      generatedPlaybooks: detail.generatedPlaybooks,
      logBytes: (detail.logs || '').length,
      eventBytes: (detail.events || '').length,
      executions: detail.executions,
      hasLogs: Boolean(detail.logs),
      hasEvents: Boolean(detail.events),
      hasConfig: Boolean(detail.config)
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/history/runs/:runId/logs', async (req, res) => {
  try {
    const h = await getHistoryStore();
    const root = await ensureHistoryRoot();
    const detail = h.getHistoryRun(root, req.params.runId);
    if (!detail) return res.status(404).type('text/plain').send('Run not found.\n');
    res.type('text/plain').send(detail.logs || '');
  } catch (err) {
    res.status(500).type('text/plain').send(err.message);
  }
});

app.get('/api/history/runs/:runId/events', async (req, res) => {
  try {
    const h = await getHistoryStore();
    const root = await ensureHistoryRoot();
    const detail = h.getHistoryRun(root, req.params.runId);
    if (!detail) return res.status(404).type('text/plain').send('Run not found.\n');
    res.type('text/plain').send(detail.events || '');
  } catch (err) {
    res.status(500).type('text/plain').send(err.message);
  }
});

app.get('/api/history/runs/:runId/config', async (req, res) => {
  try {
    const h = await getHistoryStore();
    const root = await ensureHistoryRoot();
    const detail = h.getHistoryRun(root, req.params.runId);
    if (!detail) return res.status(404).json({ error: 'Run not found.' });
    res.json(detail.config || {});
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/workspace/flush', (req, res) => {
  if (deployOpenshiftRunning) {
    return res.status(409).json({
      error: 'OpenShift deploy is running. Wait for it to finish before flushing the workspace.'
    });
  }
  const wipeCollections = req.body?.wipe_collections === true
    || req.query?.wipe_collections === '1'
    || req.query?.wipe_collections === 'true';
  const wasRunning = bootstrapRunning;
  const result = flushWorkspace({ wipeCollections });
  event(`Workspace flushed (wipeCollections=${wipeCollections}, wasRunning=${wasRunning})`);
  append('\n=== Workspace flushed ===\n');
  append(`Removed:\n${result.removed.map(p => `  - ${p}`).join('\n') || '  (nothing)'}\n`);
  if (result.noted.length) {
    append(`Notes:\n${result.noted.map(p => `  - ${p}`).join('\n')}\n`);
  }
  append('Import JSON / change selections, then Run Bootstrap again for a clean plan.\n');
  res.json({
    ok: true,
    wasRunning,
    ...result,
    message: wipeCollections
      ? 'Stopped runs and cleared bootstrap clone, staged sources, and installed collections.'
      : 'Stopped runs and cleared bootstrap clone / staged sources. Collections kept for faster next bootstrap.'
  });
});

app.get('/api/deploy/openshift/status', (req, res) => {
  res.json({
    enabled: deployOpenshiftEnabled(),
    running: deployOpenshiftRunning,
    hasResult: Boolean(latestDeployResult)
  });
});

app.get('/api/deploy/openshift/logs', (req, res) => {
  res.type('text/plain').send(latestDeployLog || 'No OpenShift deploy logs yet.\n');
});

app.get('/api/deploy/openshift/events', (req, res) => {
  res.type('text/plain').send(latestDeployEvents || 'No OpenShift deploy events yet.\n');
});

app.get('/api/deploy/openshift/result', (req, res) => {
  if (deployOpenshiftRunning && !latestDeployResult) {
    return res.status(202).json({
      status: 'running',
      message: 'OpenShift deploy in progress'
    });
  }
  if (!latestDeployResult) {
    return res.status(404).json({
      status: 'idle',
      message: 'OpenShift deploy not started'
    });
  }
  res.json(latestDeployResult);
});

app.post('/api/deploy/openshift', async (req, res) => {
  if (!deployOpenshiftEnabled()) {
    return res.status(403).json({
      error: 'OpenShift deploy disabled (ADO_PREFLIGHT_DEPLOY_OPENSHIFT_ENABLED=false).'
    });
  }
  if (deployOpenshiftRunning) {
    return res.status(409).json({
      status: 'running',
      error: 'OpenShift deploy already in progress. Poll /api/deploy/openshift/logs.'
    });
  }
  if (bootstrapRunning) {
    return res.status(409).json({
      error: 'Bootstrap is running. Wait for bootstrap to finish before deploying to OpenShift.'
    });
  }

  let deployEnv;
  try {
    const data = normalizePreflightPayload(req.body || {});
    deployEnv = resolveOpenshiftDeployEnv(data);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  latestDeployLog = '';
  latestDeployEvents = '';
  latestDeployResult = null;
  deployOpenshiftRunning = true;
  const startedAt = Date.now();

  res.status(202).json({
    status: 'running',
    message: 'OpenShift deploy started. Poll /api/deploy/openshift/logs and /api/deploy/openshift/result.'
  });

  try {
    const data = normalizePreflightPayload(req.body || {});
    await runOpenshiftDeploy(data);
    latestDeployResult = {
      status: 'complete',
      exitCode: 0,
      runtimeMs: Date.now() - startedAt,
      namespace: deployEnv.NAMESPACE,
      routeHost: deployEnv.ROUTE_HOST || null
    };
    appendDeploy('\n=== OpenShift deploy complete ===\n');
    deployEvent('OpenShift deploy finished exitCode=0');
  } catch (err) {
    latestDeployResult = {
      status: 'failed',
      exitCode: 1,
      runtimeMs: Date.now() - startedAt,
      error: err.message
    };
    appendDeploy(`\n=== OpenShift deploy failed ===\n${err.message}\n`);
    deployEvent(`OpenShift deploy failed: ${err.message}`);
  } finally {
    deployOpenshiftRunning = false;
  }
});

app.get('/api/debug/:kind', (req, res) => {
  try {
    const kind = String(req.params.kind || 'summary');
    res.type('text/plain').send(buildDebugPayload(kind));
  } catch (err) {
    event(`Failed reading debug ${req.params.kind}: ${err.message}`);
    res.status(500).type('text/plain').send(`Failed reading debug data: ${err.message}\n`);
  }
});

app.get('/api/terminal/status', (req, res) => {
  res.json(getTerminalStatus(latestDebug.repoDir || path.join(workRoot, 'bootstrap-sample')));
});

app.get('/api/logs/raw', (req, res) => {
  res.setHeader('Content-Disposition', 'attachment; filename="ado-preflight-run.log"');
  res.type('text/plain').send(latestLog);
});

app.get('/api/ui-version', (req, res) => {
  res.json({
    version: process.env.ADO_PREFLIGHT_UI_VERSION || packageJson.version || 'unknown',
    image: process.env.ADO_PREFLIGHT_UI_IMAGE || process.env.IMAGE_NAME || 'ado-preflight-ui',
    imageTag: process.env.ADO_PREFLIGHT_UI_IMAGE_TAG || process.env.IMAGE_TAG || packageJson.version || 'latest',
    podName: process.env.HOSTNAME || 'unknown',
    nodeVersion: process.version
  });
});

app.get('/api/readme', (req, res) => {
  res.redirect('/api/readme/ui');
});

app.get('/api/readme/ui', (req, res) => {
  const result = readTextFromCandidates([
    process.env.ADO_PREFLIGHT_UI_README,
    path.join(__dirname, 'README.md'),
    path.join(__dirname, '..', 'README.md'),
    path.join(process.cwd(), 'README.md'),
    path.join('/opt', 'app-root', 'src', 'README.md'),
    path.join('/opt', 'app-root', 'README.md'),
    path.join('/workspace', 'ado-preflight-ui', 'README.md')
  ]);

  if (!result.text) {
    event(`UI README not found in: ${result.checked.join(', ')}`);
    res.type('text/plain').send(documentationFallback('ADO Preflight UI Documentation', result.checked));
    return;
  }

  res.type('text/plain').send(result.text);
});

app.get('/api/readme/ado', (req, res) => {
  const result = readTextFromCandidates(adoCollectionReadmeCandidates());

  if (!result.text) {
    event(`ADO collection README not found in: ${result.checked.join(', ')}`);
    res.type('text/plain').send(documentationFallback('ADO Collection Documentation', result.checked));
    return;
  }

  res.type('text/plain').send(result.text);
});

app.get('/api/readme/known-bugs', (req, res) => {
  const result = readTextFromCandidates([
    process.env.ADO_PREFLIGHT_KNOWN_BUGS,
    path.join(__dirname, 'known-bugs.md'),
    path.join(__dirname, '..', 'known-bugs.md'),
    path.join(process.cwd(), 'known-bugs.md'),
    path.join('/opt', 'app-root', 'src', 'known-bugs.md'),
    path.join('/opt', 'app-root', 'known-bugs.md'),
    path.join('/workspace', 'ado-preflight-ui', 'known-bugs.md')
  ]);

  if (!result.text) {
    event(`Known bugs markdown not found in: ${result.checked.join(', ')}`);
    res.type('text/plain').send(documentationFallback('Known Bugs', result.checked));
    return;
  }

  res.type('text/plain').send(result.text);
});

app.get('/api/readme/ado/doc', (req, res) => {
  const relative = safeAdoDocRelative(req.query.path);
  if (!relative) {
    res.status(400).type('text/plain').send('# Invalid ADO documentation path');
    return;
  }
  const checked = [];
  for (const root of adoCollectionRoots()) {
    const collectionRoot = path.resolve(root);
    const candidate = path.resolve(collectionRoot, relative);
    checked.push(candidate);
    if (!candidate.startsWith(`${collectionRoot}${path.sep}`)) continue;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      res.type('text/plain').send(fs.readFileSync(candidate, 'utf8'));
      return;
    }
  }
  event(`ADO doc not found (${relative}) in: ${checked.join(', ')}`);
  res.status(404).type('text/plain').send(documentationFallback('ADO Documentation', checked));
});

app.get('/api/readme/preflight/doc', (req, res) => {
  const relative = safePreflightDoc(req.query.path);
  if (!relative) {
    res.status(400).type('text/plain').send('# Invalid preflight documentation path');
    return;
  }
  const candidate = path.resolve(__dirname, relative);
  const root = path.resolve(__dirname);
  if (!candidate.startsWith(`${root}${path.sep}`) && candidate !== root) {
    res.status(400).type('text/plain').send('# Invalid preflight documentation path');
    return;
  }
  if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
    res.status(404).type('text/plain').send(`# Not found\n\n\`${relative}\` is not in this preflight image.`);
    return;
  }
  res.type('text/plain').send(fs.readFileSync(candidate, 'utf8'));
});

app.get('/api/assistant/knowledge', (req, res) => {
  const candidates = [
    path.join(uiDir, 'assistant-knowledge.json'),
    path.join(__dirname, 'public', 'assistant-knowledge.json'),
    path.join(__dirname, 'dist', 'assistant-knowledge.json')
  ];
  const file = candidates.find(candidate => fs.existsSync(candidate));
  if (!file) {
    res.status(404).json({
      error: 'Documentation bundle unavailable. Rebuild and restart preflight.',
      documents: []
    });
    return;
  }
  res.type('application/json').send(fs.readFileSync(file));
});

app.get('/api/readme/ado/role/:roleName', (req, res) => {
  const roleName = String(req.params.roleName || '').trim();

  if (!/^[A-Za-z0-9_.-]+$/.test(roleName)) {
    res.status(400).type('text/plain').send('# Invalid role documentation request');
    return;
  }

  const checked = [];

  for (const root of adoCollectionRoots()) {
    const collectionRoot = path.resolve(root);
    const candidate = path.resolve(collectionRoot, 'roles', roleName, 'README.md');
    checked.push(candidate);

    if (!candidate.startsWith(`${collectionRoot}${path.sep}`)) {
      continue;
    }

    if (fs.existsSync(candidate)) {
      res.type('text/plain').send(fs.readFileSync(candidate, 'utf8'));
      return;
    }
  }

  event(`ADO role README not found for ${roleName}: ${checked.join(', ')}`);
  res
    .status(404)
    .type('text/plain')
    .send(documentationFallback(`ADO Role Documentation: ${roleName}`, checked));
});

app.get('/api/collection-versions', (req, res) => {
  // Do not write into Bootstrap Events — page-load metadata must not look like run progress.
  try {
    const files = fs.readdirSync(collectionDir)
      .filter(f => f.endsWith('.tar.gz'))
      .sort();

    const collections = files.map(file => {
      const shortName = file.replace(/\.tar\.gz$/, '');
      const match = shortName.match(/^(.+)-([0-9].*)$/);

      return {
        file,
        name: match ? match[1] : shortName,
        version: match ? match[2] : 'unknown'
      };
    });

    res.json({ collections });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/nfs-csi/charts', async (req, res) => {
  try {
    const {
      findLatestAdoCollectionTar,
      listBundledNfsCsiChartsFromCollectionTar,
      NFS_CSI_DEFAULT_CHART_VERSION
    } = await import('./src/nfsCsiChartAvailability.mjs');
    const candidates = [
      path.join(__dirname, 'collections'),
      collectionDir,
      path.join('/opt', 'ado-collections')
    ];
    let listed = { ok: false, charts: [], error: 'No collection tarball found.' };
    let tarPath = null;
    for (const dir of candidates) {
      tarPath = findLatestAdoCollectionTar(dir);
      if (!tarPath) continue;
      listed = listBundledNfsCsiChartsFromCollectionTar(tarPath);
      if (listed.ok) break;
    }
    const versions = (listed.charts || []).map((c) => c.version);
    res.json({
      ok: listed.ok,
      versions: versions.length ? versions : [NFS_CSI_DEFAULT_CHART_VERSION],
      charts: listed.charts || [],
      defaultVersion: NFS_CSI_DEFAULT_CHART_VERSION,
      tarPath: tarPath ? path.basename(tarPath) : null,
      error: listed.ok ? null : listed.error
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message, versions: [] });
  }
});

app.post('/api/nfs-csi/charts/validate', async (req, res) => {
  try {
    const {
      assessNfsCsiChartAvailability,
      findLatestAdoCollectionTar,
      listBundledNfsCsiChartsFromCollectionTar,
      normalizeNfsCsiChartVersion
    } = await import('./src/nfsCsiChartAvailability.mjs');
    const requested = normalizeNfsCsiChartVersion(req.body?.version || req.query?.version);
    const candidates = [path.join(__dirname, 'collections'), collectionDir];
    let versions = [];
    for (const dir of candidates) {
      const tarPath = findLatestAdoCollectionTar(dir);
      if (!tarPath) continue;
      const listed = listBundledNfsCsiChartsFromCollectionTar(tarPath);
      if (listed.ok) {
        versions = listed.charts.map((c) => c.version);
        break;
      }
    }
    const assessment = assessNfsCsiChartAvailability({
      requestedVersion: requested,
      bundledVersions: versions,
      customChartOk: false,
      customChartConsumable: false,
      disconnected: req.body?.disconnected !== false
    });
    res.status(assessment.available ? 200 : 409).json(assessment);
  } catch (err) {
    res.status(500).json({ ok: false, available: false, error: err.message });
  }
});

app.post('/api/nfs-csi/charts/upload', express.raw({ type: () => true, limit: '40mb' }), async (req, res) => {
  try {
    const {
      validateCustomNfsCsiChart,
      normalizeNfsCsiChartVersion
    } = await import('./src/nfsCsiChartAvailability.mjs');
    const expectedVersion = normalizeNfsCsiChartVersion(
      req.query?.expectedVersion || req.headers['x-expected-version'] || ''
    );
    const filename = String(req.headers['x-filename'] || 'csi-driver-nfs.tgz')
      .split(/[/\\]/)
      .pop()
      .replace(/[^\w.\-]+/g, '_');
    if (!Buffer.isBuffer(req.body) || req.body.length < 32) {
      res.status(400).json({ ok: false, error: 'Chart archive body is missing or too small.' });
      return;
    }
    const stageDir = path.join('/tmp', 'ado-preflight-nfs-charts');
    fs.mkdirSync(stageDir, { recursive: true, mode: 0o700 });
    const stagedPath = path.join(stageDir, `${Date.now()}-${filename}`);
    fs.writeFileSync(stagedPath, req.body, { mode: 0o640 });
    const validated = validateCustomNfsCsiChart(stagedPath, {
      expectedVersion: expectedVersion || undefined
    });
    if (!validated.ok) {
      try { fs.unlinkSync(stagedPath); } catch { /* */ }
      res.status(400).json(validated);
      return;
    }
    res.json({
      ok: true,
      name: validated.meta.name,
      version: validated.meta.version,
      stagedPath,
      consumable: false,
      note:
        'Chart.yaml validation only. This upload does not clear the disconnected readiness '
        + 'blocker. Collection overlay must map openshift.nfs_chart_path to '
        + 'ocp_nfs_storage_chart_path before custom charts are execution-ready '
        + '(see docs/design/nfs-csi-custom-chart-overlay-proposal.md).'
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/openshift/storageclasses', async (req, res) => {
  const apiHost = String(req.body?.api_host || req.body?.host || '').trim();
  const token = String(req.body?.token || req.body?.api_key || '').trim();
  const skipTls = req.body?.skip_tls_verify !== false;
  if (!apiHost || !token) {
    res.status(400).json({
      error: 'OpenShift API host and token are required to list storage classes.'
    });
    return;
  }

  try {
    const body = await openshiftApiGetJson(
      apiHost,
      token,
      '/apis/storage.k8s.io/v1/storageclasses',
      skipTls
    );
    const storageClasses = parseOpenShiftStorageClasses(body);
    let rwxEvidence = [];
    try {
      // Optional: Bound RWX PVCs already on the cluster (read-only; never provision).
      const pvcBody = await openshiftApiGetJson(
        apiHost,
        token,
        '/api/v1/persistentvolumeclaims',
        skipTls
      );
      rwxEvidence = parseBoundRwxPvcEvidence(pvcBody);
    } catch (pvcErr) {
      event(`RWX PVC evidence unavailable (non-fatal): ${pvcErr.message}`);
    }
    event(
      `Listed ${storageClasses.length} OpenShift storage classes`
      + (rwxEvidence.length ? ` (${rwxEvidence.length} Bound RWX PVC evidence)` : '')
    );
    res.json({ storageClasses, rwxEvidence });
  } catch (err) {
    event(`Failed listing OpenShift storage classes: ${err.message}`);
    res.status(502).json({ error: err.message });
  }
});

app.post('/api/openshift/grafana-prometheus', async (req, res) => {
  const apiHost = String(req.body?.api_host || req.body?.host || '').trim();
  const token = String(req.body?.token || req.body?.api_key || '').trim();
  const skipTls = req.body?.skip_tls_verify !== false;
  const routeName = String(req.body?.route_name || 'thanos-querier').trim() || 'thanos-querier';
  const routeNamespace = String(req.body?.route_namespace || 'openshift-monitoring').trim()
    || 'openshift-monitoring';
  if (!apiHost || !token) {
    res.status(400).json({
      error: 'OpenShift API host and token are required to look up Thanos.'
    });
    return;
  }
  if (!isKubernetesName(routeName) || !isKubernetesName(routeNamespace)) {
    res.status(400).json({ error: 'Route name and namespace must be Kubernetes names.' });
    return;
  }

  try {
    const route = await openshiftApiGetJson(
      apiHost,
      token,
      `/apis/route.openshift.io/v1/namespaces/${routeNamespace}/routes/${routeName}`,
      skipTls
    );
    const prometheusUrl = prometheusUrlFromRoute(route);
    if (!prometheusUrl) {
      res.status(502).json({
        error: `Route ${routeName} in ${routeNamespace} has no host.`
      });
      return;
    }
    let bearer = { bearerToken: '', bearerSource: '', tokenNote: '' };
    try {
      bearer = await lookupPrometheusBearerToken(apiHost, token, skipTls, routeNamespace);
    } catch (tokenErr) {
      bearer.tokenNote = tokenErr.message;
    }
    event(`Looked up Grafana Prometheus route ${routeName} in ${routeNamespace}`);
    res.json({
      prometheusUrl,
      bearerToken: bearer.bearerToken,
      bearerSource: bearer.bearerSource,
      routeName,
      routeNamespace,
      tokenNote: bearer.tokenNote
    });
  } catch (err) {
    const message = /HTTP 404/.test(err.message)
      ? `Route ${routeName} was not found in ${routeNamespace}.`
      : err.message;
    event(`Failed looking up Grafana Prometheus route: ${message}`);
    res.status(502).json({ error: message });
  }
});

app.post('/api/openshift/gitlab-chart-versions', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const apiHost = String(req.body?.api_host || req.body?.host || '').trim();
  const token = String(req.body?.token || req.body?.api_key || '').trim();
  const skipTls = req.body?.skip_tls_verify !== false;
  const namespace = String(req.body?.namespace || 'gitlab-system').trim() || 'gitlab-system';
  if (!apiHost || !token) {
    res.status(400).json({
      ok: false,
      error: 'OpenShift API host and token are required to discover GitLab chart versions.'
    });
    return;
  }

  try {
    const get = async apiPath => {
        try {
          const body = await openshiftApiGetJson(apiHost, token, apiPath, skipTls);
          return { ok: true, status: 200, body };
        } catch (err) {
          const message = String(err?.message || '');
          const status = /HTTP 404/.test(message) ? 404 : 0;
          return { ok: false, status, message };
        }
    };
    const [charts, operators] = await Promise.all([discoverGitlabChartVersions({
      namespace,
      get,
      post: async (apiPath, body) => openshiftApiSendJson(
        apiHost,
        token,
        apiPath,
        skipTls,
        { method: 'POST', body }
      ).then(sent => ({
        ok: sent.statusCode >= 200 && sent.statusCode < 300,
        status: sent.statusCode,
        body: sent.body
      }))
    }), discoverGitlabOperators({ namespace, get })]);
    const result = combineGitlabDiscovery(charts, operators);
    // Read-only and cheap, so it also covers a later switch away from operator-only.
    result.gitalyStorage = await discoverGitalyStorage({
      get, namespace, installed: Boolean(result.installedChartVersion), parseClasses: parseOpenShiftStorageClasses
    });
    if (result.installedChartVersion && req.body?.operator_only !== true) {
      result.existingStorage = await discoverGitlabStorage({ get, namespace, options: req.body?.storage_options || {} });
    }
    event(
      result.error ? `GitLab discovery failed: ${result.error}` : result.operatorDetected
        ? `GitLab chart discovery found operator ${result.operatorVersion || 'unknown'}`
        : 'GitLab chart discovery: operator is not installed yet'
    );
    res.status(result.ok ? 200 : 502).json(result);
  } catch (err) {
    const message = String(err?.message || 'GitLab chart discovery failed.')
      .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]');
    event(`GitLab chart discovery failed: ${message}`);
    res.status(502).json({ ok: false, error: message });
  }
});

app.post('/api/openshift/gitlab-tls-resources', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const apiHost = String(req.body?.api_host || req.body?.host || '').trim();
  const token = String(req.body?.token || req.body?.api_key || '').trim();
  const skipTls = req.body?.skip_tls_verify !== false;
  const namespace = String(req.body?.namespace || 'gitlab-system').trim() || 'gitlab-system';
  if (!apiHost || !token) {
    res.status(400).json({
      ok: false,
      error: 'OpenShift API host and token are required to discover GitLab TLS resources.'
    });
    return;
  }
  try {
    const result = await discoverGitlabTlsResources({
      namespace,
      get: async apiPath => {
        try {
          const body = await openshiftApiGetJson(apiHost, token, apiPath, skipTls);
          return { ok: true, status: 200, body };
        } catch (err) {
          const message = String(err?.message || '');
          const status = /HTTP 404/.test(message) ? 404 : 0;
          return { ok: false, status, message, body: {} };
        }
      }
    });
    res.status(200).json(result);
  } catch (err) {
    const message = String(err?.message || 'GitLab TLS discovery failed.')
      .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]');
    res.status(502).json({ ok: false, error: message });
  }
});

// Retest an installed GitLab's storage. Credentials stay on the server.
app.post('/api/openshift/gitlab-existing-storage', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const apiHost = String(req.body?.api_host || '').trim();
  const token = String(req.body?.token || '').trim();
  if (!apiHost || !token) {
    res.status(400).json({ error: 'OpenShift API host and token are required to check GitLab storage.' });
    return;
  }
  try {
    const storage = await discoverGitlabStorage({
      namespace: req.body?.namespace,
      options: req.body?.storage_options || {},
      get: async apiPath => {
        try {
          return { ok: true, status: 200, body: await openshiftApiGetJson(apiHost, token, apiPath, req.body?.skip_tls_verify !== false) };
        } catch (err) {
          return { ok: false, status: /HTTP 404/.test(String(err?.message || '')) ? 404 : 0 };
        }
      }
    });
    if (!storage) {
      res.status(404).json({ error: 'GitLab is no longer installed. Discover versions again.' });
      return;
    }
    res.status(200).json(storage);
  } catch (err) {
    res.status(502).json({ error: String(err?.message || 'GitLab storage check failed.') });
  }
});

app.post('/api/gitlab/s3-test-connection', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    res.status(200).json(await testGitlabS3Connection(req.body || {}));
  } catch {
    res.status(502).json({ ok: false, status: 'error', message: 'S3 connection test failed.', buckets: [] });
  }
});

app.post('/api/openshift/packagemanifests', async (req, res) => {
  const apiHost = String(req.body?.api_host || req.body?.host || '').trim();
  const token = String(req.body?.token || req.body?.api_key || '').trim();
  const skipTls = req.body?.skip_tls_verify !== false;
  if (!apiHost || !token) {
    res.status(400).json({
      error: 'OpenShift API host and token are required to list PackageManifests.'
    });
    return;
  }

  try {
    const body = await openshiftApiGetJson(
      apiHost,
      token,
      '/apis/packages.operators.coreos.com/v1/packagemanifests',
      skipTls,
      { maxBytes: 20000000, timeoutMs: 60000 }
    );
    const operators = parseOpenShiftPackageManifests(body);
    event(
      `Listed ${operators.length} catalog operators `
      + `(excluded ${ADO_OWNED_OPERATOR_PACKAGES.size} ADO-owned packages)`
    );
    res.json({
      operators,
      excludedPackages: [...ADO_OWNED_OPERATOR_PACKAGES].sort()
    });
  } catch (err) {
    event(`Failed listing OpenShift PackageManifests: ${err.message}`);
    res.status(502).json({ error: err.message });
  }
});

app.post('/api/openshift/kubeconfig-inspect', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const raw = String(req.body?.kubeconfig || '');
  // Never log kubeconfig contents.
  const inspected = inspectKubeconfig(raw, { contextName: String(req.body?.context || '').trim() });
  if (!inspected.ok) {
    return res.status(400).json({ ok: false, code: inspected.code, error: inspected.error });
  }
  return res.status(200).json({
    ok: true,
    contexts: inspected.contexts,
    contextName: inspected.contextName,
    server: safeApiHost(inspected.server),
    clusterName: inspected.clusterName,
    userName: inspected.userName,
    insecureSkipTlsSuggested: inspected.insecureSkipTlsSuggested === true,
    hasCertificateAuthorityData: Boolean(inspected.certificateAuthorityData)
    // Never return credentials or CA PEM material.
  });
});

function openshiftSaTokenFailureStatus(code) {
  if (code === 'cluster-mismatch' || code === 'binding-conflict' || code === 'review-mismatch') return 409;
  if (code === 'insufficient-permissions') return 403;
  return 400;
}

function sanitizeCreated(created) {
  return {
    sa: created?.sa === true,
    binding: created?.binding === true
  };
}

function clearOpenShiftTokenSecrets(req) {
  if (!req?.body || typeof req.body !== 'object') return;
  req.body.kubeconfig = '';
  req.body.password = '';
  req.body.username = req.body.username ? String(req.body.username).slice(0, 256) : '';
}

function openshiftSaTokenAuthFromBody(body = {}) {
  const authMethod = String(body.auth_mode || body.authMethod || 'kubeconfig').trim() === 'password'
    ? 'password'
    : 'kubeconfig';
  // Password auth is offered for normal wizard OpenShift, Configure OpenShift, and
  // Install AAP. Reject other scopes (Install OpenShift never sends password auth).
  const passwordScopes = new Set(['configure-openshift', 'install-aap', 'normal-wizard']);
  if (authMethod === 'password' && !passwordScopes.has(String(body.feature_scope || '').trim())) {
    return {
      ok: false,
      code: 'password-auth-scope',
      error:
        'Username/password token generation is only available for the OpenShift platform '
        + 'wizard, Configure OpenShift, and Install AAP on an existing cluster.'
    };
  }
  if (authMethod === 'kubeconfig' && !String(body.kubeconfig || '').trim()) {
    return { ok: false, code: 'missing-kubeconfig', error: 'Kubeconfig is required.' };
  }
  if (authMethod === 'password') {
    if (!String(body.api_host || body.host || '').trim()) {
      return { ok: false, code: 'api-host-required', error: 'OpenShift API URL is required for username/password authentication.' };
    }
    if (!String(body.username || '').trim() || !String(body.password || '')) {
      return { ok: false, code: 'missing-credentials', error: 'Username and password are required.' };
    }
  }
  return {
    ok: true,
    authMethod,
    options: {
      authMethod,
      kubeconfig: String(body.kubeconfig || ''),
      username: String(body.username || '').trim(),
      password: String(body.password || ''),
      contextName: String(body.context || body.contextName || '').trim(),
      apiHost: String(body.api_host || body.host || '').trim(),
      populateApiHost: body.populate_api_host === true,
      skipTls: body.skip_tls_verify === true,
      confirmInsecureTls: body.confirm_insecure_tls === true,
      serviceAccount: String(body.service_account || '').trim(),
      namespace: String(body.namespace || '').trim(),
      duration: body.duration,
      clusterRole: String(body.cluster_role || '').trim(),
      confirmClusterRole: body.confirm_cluster_role === true
    }
  };
}

/**
 * Read-only preview: plan create/reuse actions and reviewed snapshot. No mutations.
 * Supports kubeconfig or Configure OpenShift username/password (challenging-client).
 */
app.post('/api/openshift/generate-sa-token/preview', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const body = req.body || {};
  const auth = openshiftSaTokenAuthFromBody(body);
  if (!auth.ok) {
    clearOpenShiftTokenSecrets(req);
    return res.status(400).json({ ok: false, code: auth.code, error: auth.error });
  }
  try {
    const result = await previewOpenShiftSaTokenPlan(auth.options);
    clearOpenShiftTokenSecrets(req);
    if (!result.ok) {
      event(`OpenShift SA token preview: ${result.code || 'failed'}`);
      return res.status(openshiftSaTokenFailureStatus(result.code)).json({
        ok: false,
        code: result.code,
        error: result.error,
        created: sanitizeCreated(result.created),
        failedStage: result.failedStage || 'validation',
        kubeHost: result.kubeHost,
        formHost: result.formHost,
        conflict: result.conflict || undefined
      });
    }
    return res.status(200).json({
      ok: true,
      apiHost: result.apiHost,
      contextName: result.contextName,
      serviceAccount: result.serviceAccount,
      namespace: result.namespace,
      clusterRole: result.clusterRole,
      durationSeconds: result.durationSeconds,
      skipTls: result.skipTls === true,
      insecureSkipTlsSuggested: result.insecureSkipTlsSuggested === true,
      hasCertificateAuthorityData: result.hasCertificateAuthorityData === true,
      authMethod: result.authMethod || auth.authMethod,
      reviewed: result.reviewed,
      plan: result.plan
    });
  } catch (err) {
    clearOpenShiftTokenSecrets(req);
    const message = String(err?.message || 'Preview failed.').replace(/Bearer\s+\S+/gi, 'Bearer [redacted]');
    event(`OpenShift SA token preview failed: ${message}`);
    return res.status(502).json({ ok: false, code: 'internal-error', error: message });
  }
});

/**
 * Mutating: create/reuse SA + optional ClusterRoleBinding, mint TokenRequest.
 * Kubeconfig / password / temporary user OAuth tokens are processed in memory only
 * and never logged or returned.
 */
app.post('/api/openshift/generate-sa-token', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const body = req.body || {};
  const auth = openshiftSaTokenAuthFromBody(body);
  if (!auth.ok) {
    clearOpenShiftTokenSecrets(req);
    return res.status(400).json({ ok: false, code: auth.code, error: auth.error });
  }
  try {
    const result = await generateOpenShiftSaToken({
      ...auth.options,
      confirmMutations: body.confirm_mutations === true,
      reviewed: body.reviewed && typeof body.reviewed === 'object' ? body.reviewed : null,
      requireReviewed: true
    });
    clearOpenShiftTokenSecrets(req);
    if (!result.ok) {
      event(
        `OpenShift SA token generate: ${result.code || 'failed'}`
        + ` created_sa=${result.created?.sa === true} created_binding=${result.created?.binding === true}`
        + ` stage=${result.failedStage || 'validation'}`
        + ` auth=${auth.authMethod}`
      );
      return res.status(openshiftSaTokenFailureStatus(result.code)).json({
        ok: false,
        code: result.code,
        error: result.error,
        created: sanitizeCreated(result.created),
        failedStage: result.failedStage || 'validation',
        kubeHost: result.kubeHost,
        formHost: result.formHost,
        conflict: result.conflict || undefined
      });
    }
    event(
      `OpenShift SA token generate ok @ ${result.apiHost} `
      + `sa=${result.namespace}/${result.serviceAccount} `
      + `created_sa=${result.created?.sa === true} created_binding=${result.created?.binding === true} `
      + `auth=${result.authMethod || auth.authMethod}`
    );
    return res.status(200).json({
      ok: true,
      token: result.token,
      expirationTimestamp: result.expirationTimestamp,
      apiHost: result.apiHost,
      populatedApiHost: result.populatedApiHost === true,
      serviceAccount: result.serviceAccount,
      namespace: result.namespace,
      clusterRole: result.clusterRole,
      contextName: result.contextName,
      durationSeconds: result.durationSeconds,
      authMethod: result.authMethod || auth.authMethod,
      created: sanitizeCreated(result.created),
      plan: result.plan,
      warnings: result.warnings || []
    });
  } catch (err) {
    clearOpenShiftTokenSecrets(req);
    const message = String(err?.message || 'Token generation failed.').replace(/Bearer\s+\S+/gi, 'Bearer [redacted]');
    event(`OpenShift SA token generate failed: ${message}`);
    return res.status(502).json({
      ok: false,
      code: 'internal-error',
      error: message,
      created: sanitizeCreated(null),
      failedStage: 'internal'
    });
  }
});

app.post('/api/openshift/ping', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const apiHost = String(req.body?.api_host || req.body?.host || '').trim();
  const token = String(req.body?.token || req.body?.api_key || '').trim();
  // Respect the form checkbox explicitly (same as other OpenShift discovery routes).
  const skipTls = req.body?.skip_tls_verify !== false;
  const configuredAppsDomain = String(req.body?.apps_domain || '').trim();
  if (!apiHost || !token) {
    return res.status(400).json({
      ok: false,
      error: 'OpenShift API host and token are required.',
      code: 'missing-fields'
    });
  }
  const hostSafe = safeApiHost(apiHost);
  if (!hostSafe) {
    return res.status(400).json({
      ok: false,
      error: 'OpenShift API URL is not a usable https address.',
      code: 'invalid-api-url'
    });
  }
  try {
    const { get } = createOpenshiftTransport({ apiHost: hostSafe, token, skipTls });
    const result = await runOpenShiftConnectionTest({
      get,
      configuredAppsDomain,
      skipTls
    });
    // Never echo the token. Log only the safe host + outcome code.
    event(`OpenShift connection test @ ${hostSafe}: ${result.ok ? 'ok' : result.code || 'failed'}`);
    const status = result.ok ? 200 : (
      result.code === 'authentication-failed' ? 401
        : result.code === 'tls-failed' ? 502
          : (result.code === 'unreachable' || result.code === 'timeout') ? 502
            : 502
    );
    return res.status(status).json({
      ...result,
      apiHost: hostSafe,
      // Backward-compatible fields used by older UI callers
      url: hostSafe,
      gitVersion: result.gitVersion || result.openshiftVersion || ''
    });
  } catch (err) {
    const message = String(err?.message || 'OpenShift connection test failed.');
    // Strip anything that looks like a bearer token from the public error.
    const safeMessage = message.replace(/Bearer\s+\S+/gi, 'Bearer [redacted]');
    event(`OpenShift connection test failed @ ${hostSafe}: ${safeMessage}`);
    return res.status(502).json({
      ok: false,
      error: safeMessage,
      code: 'internal-error',
      apiHost: hostSafe
    });
  }
});

/**
 * Read-only OpenShift Virtualization check for the OpenShift Virt VM form.
 * GET requests only, through a transport that has no other method. API versions
 * come from API discovery, not from constants. Missing permission, a rejected
 * token and an unreachable API are reported as what they are (access denied,
 * unable to verify), never as "not installed". The token is not logged or returned.
 */
app.post('/api/openshift/virtualization-check', async (req, res) => {
  const apiHost = String(req.body?.api_host || req.body?.host || '').trim();
  const token = String(req.body?.token || req.body?.api_key || '').trim();
  const skipTls = req.body?.skip_tls_verify !== false;
  if (!apiHost || !token) {
    return res.status(400).json({ error: 'OpenShift API host and token are required.' });
  }
  const { get } = createOpenshiftTransport({ apiHost, token, skipTls });
  const result = await runVirtualizationCheck({ get });
  event(`OpenShift Virtualization check @ ${safeApiHost(apiHost)}: ${result.status}`);
  return res.json({ ...result, apiHost: safeApiHost(apiHost), checkedAt: new Date().toISOString() });
});

/**
 * Read-only "Detect from cluster" for the OpenShift Apps Domain field.
 * GET requests only, through the same transport as the Virtualization check: it reads
 * ingresses.config.openshift.io/cluster and, only when that is not readable, the console
 * route. Nothing is created or changed. Unreadable, denied, rejected and unreachable are
 * reported as states, never as errors. The token is not logged or returned.
 */
app.post('/api/openshift/ingress-domain', async (req, res) => {
  const apiHost = String(req.body?.api_host || req.body?.host || '').trim();
  const token = String(req.body?.token || req.body?.api_key || '').trim();
  const skipTls = req.body?.skip_tls_verify !== false;
  if (!apiHost || !token) {
    return res.status(400).json({ error: 'OpenShift API host and token are required.' });
  }
  const { get } = createOpenshiftTransport({ apiHost, token, skipTls });
  const result = await detectIngressDomain({ get });
  event(`OpenShift apps domain detection @ ${safeApiHost(apiHost)}: ${result.status}`);
  return res.json({ ...result, apiHost: safeApiHost(apiHost), checkedAt: new Date().toISOString() });
});

/**
 * Read-only discovery for the OpenShift Virt VM form (Discover OpenShift resources).
 * The runner is handed only the transport's GET, so it cannot send anything else.
 * Each resource ends in its own state (found, none found, API not installed,
 * authentication failed, access denied, unavailable), so one unreadable list makes
 * the result partial instead of failing it. Quota, limit range and VM reads happen
 * only for the namespaces the click names. The token is not logged or returned.
 */
app.post('/api/openshift/console-plugins', async (req, res) => {
  const apiHost = String(req.body?.api_host || req.body?.host || '').trim();
  const token = String(req.body?.token || req.body?.api_key || '').trim();
  const skipTls = req.body?.skip_tls_verify !== false;
  if (!apiHost || !token) {
    return res.status(400).json({ error: 'OpenShift API host and token are required.' });
  }
  const { get } = createOpenshiftTransport({ apiHost, token, skipTls });
  const discovery = await runConsolePluginDiscovery({ get });
  event(
    `OpenShift console plugin discovery @ ${safeApiHost(apiHost)}: ${discovery.status}, `
    + `${discovery.plugins.length} registered plugins`
  );
  return res.json({ ...discovery, apiHost: safeApiHost(apiHost), checkedAt: discovery.discoveredAt });
});

app.post('/api/openshift/virt-discovery', async (req, res) => {
  const apiHost = String(req.body?.api_host || req.body?.host || '').trim();
  const token = String(req.body?.token || req.body?.api_key || '').trim();
  const skipTls = req.body?.skip_tls_verify !== false;
  const sourceNamespace = String(req.body?.source_namespace || '').trim();
  if (!apiHost || !token) {
    return res.status(400).json({ error: 'OpenShift API host and token are required.' });
  }
  const namespaces = cleanNamespaceList(req.body?.namespaces ?? req.body?.namespace);
  const vmName = String(req.body?.vm_name || '').trim().slice(0, 253);
  const { get } = createOpenshiftTransport({ apiHost, token, skipTls });
  const discovery = await runVirtDiscovery({
    get,
    sourceNamespace: sourceNamespace || undefined,
    namespaces,
    vmName
  });
  const unreadable = Object.entries(discovery.resources || {})
    .filter(([, section]) => ['unauthorized', 'access_denied', 'unavailable'].includes(section.state))
    .map(([key]) => key);
  event(
    `OpenShift Virt discovery @ ${safeApiHost(apiHost)}: ${discovery.status}, `
    + `${discovery.namespaces.length} namespaces, ${discovery.storageClasses.length} storage classes, `
    + `${discovery.networkAttachments.length} attachments, ${discovery.guestOsImages.length} images, `
    + `${discovery.instanceTypes.length} instance types`
    + (unreadable.length ? `; unreadable: ${unreadable.join(', ')}` : '')
  );
  return res.json({ ...discovery, apiHost: safeApiHost(apiHost), checkedAt: discovery.discoveredAt });
});

/**
 * Verify create permissions (explicit click only).
 * The one Preflight request that is not a GET: SelfSubjectAccessReview, POSTed to
 * the single approved path by the transport, which refuses any other path or body.
 * The API server answers each review and discards it, so nothing is created. It
 * checks only the namespaces named in the request (the selected one, plus any the
 * user added), never every discovered namespace. The token is not logged or returned.
 */
app.post('/api/openshift/virt-permissions', async (req, res) => {
  const apiHost = String(req.body?.api_host || req.body?.host || '').trim();
  const token = String(req.body?.token || req.body?.api_key || '').trim();
  const skipTls = req.body?.skip_tls_verify !== false;
  if (!apiHost || !token) {
    return res.status(400).json({ error: 'OpenShift API host and token are required.' });
  }
  const namespaces = cleanNamespaceList(req.body?.namespaces ?? req.body?.namespace, MAX_PERMISSION_NAMESPACES);
  if (!namespaces.length) {
    return res.status(400).json({ error: 'Choose a namespace before verifying permissions.' });
  }
  const transport = createOpenshiftTransport({ apiHost, token, skipTls });
  const result = await runPermissionVerification({
    get: transport.get,
    selfSubjectAccessReview: transport.selfSubjectAccessReview,
    namespaces,
    sourceNamespace: String(req.body?.source_namespace || '').trim() || undefined,
    networkMode: String(req.body?.network_mode || '').trim() || undefined
  });
  event(
    `OpenShift Virt permission check @ ${safeApiHost(apiHost)}: `
    + result.namespaces.map((item) => `${item.namespace}=${item.overall}`).join(', ')
  );
  return res.json({ ...result, apiHost: safeApiHost(apiHost) });
});

/**
 * Is the target cluster's API answering? One unauthenticated GET /version. No Authorization
 * header and no body are sent, so no credential can reach the target: the hub token belongs to
 * the hub. TLS is not verified because the cluster's CA is not trusted yet and nothing secret is
 * sent. Any HTTP answer, even 401 or 403, means the address answers. This is the view from the
 * Preflight server, not from the hub.
 */
function probeTargetApi(target) {
  return new Promise((resolve) => {
    const req = https.request({
      hostname: target.host,
      port: target.port,
      path: '/version',
      method: 'GET',
      headers: { Accept: 'application/json' },
      rejectUnauthorized: false,
      timeout: 8000
    }, (response) => {
      response.resume();
      response.on('end', () => resolve({ state: 'reachable', httpStatus: response.statusCode, scope: 'preflight-server' }));
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', (err) => resolve({ state: 'unreachable', scope: 'preflight-server', reason: String((err && err.code) || 'error') }));
    req.end();
  });
}

/**
 * Read-only discovery of the ACM hub (OpenShift, ACM, OpenShift GitOps, ManagedClusterSets,
 * ManagedClusters, hub prerequisites). GET requests only: no resource is created,
 * changed or imported, and the token is used for these requests and nowhere else. It is
 * not logged, stored or returned.
 *
 * Each request fails on its own. A 404 is "absent", a 401/403 is "denied", anything else
 * is "unreachable", and the three are reported separately (src/hubDiscovery.mjs). A fact
 * that could not be read is never reported as ready.
 */
/**
 * What the server read from a hub, kept in memory only (src/hubEvidence.mjs). The hub-discovery
 * handler below is the only writer. The ACM readiness endpoint only reads, and never contacts the
 * hub. Nothing a browser sends can become evidence.
 */
const hubEvidenceStore = createHubEvidenceStore();

app.post('/api/openshift/hub-discovery', async (req, res) => {
  const apiHost = String(req.body?.api_host || req.body?.host || '').trim();
  const token = String(req.body?.token || req.body?.api_key || '').trim();
  const skipTls = req.body?.skip_tls_verify !== false;
  const requestedNamespace = String(req.body?.gitops_namespace || '').trim();
  const gitopsNamespace = requestedNamespace && isKubernetesName(requestedNamespace) ? requestedNamespace : 'openshift-gitops';
  const targetCluster = String(req.body?.target_cluster || '').trim().slice(0, 253);
  const labels = String(req.body?.labels || '').slice(0, 20000);
  if (!apiHost || !token) {
    return res.status(400).json({ error: 'OpenShift API host and token are required.' });
  }
  if (requestedNamespace && !isKubernetesName(requestedNamespace)) {
    return res.status(400).json({ error: 'The GitOps namespace must be a Kubernetes name.' });
  }

  const probe = async (apiPath, options = {}) => {
    try {
      return okProbe(await openshiftApiGetJson(apiHost, token, apiPath, skipTls, { timeoutMs: 20000, ...options }));
    } catch (err) {
      return failedProbe(err);
    }
  };

  const paths = hubDiscoveryPaths({ gitopsNamespace });
  const keys = Object.keys(paths);
  const firstResults = await Promise.all(keys.map((key) => probe(paths[key], { maxBytes: 8000000 })));
  const probes = Object.fromEntries(keys.map((key, index) => [key, firstResults[index]]));

  const followUps = hubFollowUpPaths(probes);
  const followKeys = Object.keys(followUps);
  const followResults = await Promise.all(followKeys.map((key) => probe(followUps[key])));
  followKeys.forEach((key, index) => { probes[key] = followResults[index]; });

  // ACM enrollment checks (Milestone 3A, Phase 1). Still GET only. Nothing is created, and the
  // hub token is never sent to the target cluster.
  let enrollmentFacts = null;
  if (req.body?.include_enrollment === true) {
    const extraPaths = enrollmentProbePaths(probes);
    const extraKeys = Object.keys(extraPaths);
    const extraResults = await Promise.all(extraKeys.map((key) => probe(extraPaths[key])));
    extraKeys.forEach((key, index) => { probes[key] = extraResults[index]; });
    enrollmentFacts = buildEnrollmentFacts(probes);
    const requested = req.body?.enrollment && typeof req.body.enrollment === 'object' ? req.body.enrollment : {};
    const target = deriveTargetApi({
      clusterName: requested.cluster_name,
      baseDomain: requested.base_domain,
      port: requested.api_port === undefined || requested.api_port === '' ? 6443 : requested.api_port
    });
    // The browser names the cluster, not where the server connects: only the ports the operator
    // allows (default 6443 and 443, or PREFLIGHT_TARGET_API_PORTS) are probed.
    const allowedPorts = String(process.env.PREFLIGHT_TARGET_API_PORTS || '6443,443').split(',').map((value) => Number(value.trim())).filter(Number.isInteger);
    if (target.ok && !allowedPorts.includes(target.port)) {
      enrollmentFacts.targetApi = { apiUrl: '', state: 'not_checked', reason: 'That API port is not allowed for the target check.' };
    } else {
      enrollmentFacts.targetApi = target.ok
        ? { apiUrl: target.apiUrl, ...(await probeTargetApi(target)) }
        : { apiUrl: '', state: 'not_checked', reason: target.reason };
    }
  }

  const discovery = buildHubDiscovery({ probes, targetCluster, labels });
  event(`Hub discovery @ ${apiHost}: ${discovery.overall.status}`);
  // O4.4: remember what THIS server read, bound to this connection, for the ACM readiness
  // endpoint. The credential is kept only as a keyed hash and nothing here is returned.
  const recorded = hubEvidenceStore.record(
    { apiHost, token, skipTlsVerify: skipTls },
    gitopsNamespace,
    { ...discovery, ...(enrollmentFacts ? { enrollmentFacts } : {}) }
  );
  return res.json({
    ...discovery,
    ...(enrollmentFacts ? { enrollmentFacts } : {}),
    apiHost,
    checkedAt: recorded?.checkedAt || new Date().toISOString(),
    evidence: { recorded: Boolean(recorded), maxAgeSeconds: hubEvidenceStore.maxAgeSeconds }
  });
});

/**
 * Read-only Install AAP discovery for an OpenShift namespace.
 * Never deletes. Fail closed on 401/403 (permissionDenied).
 */
/**
 * Fresh read-only Install AAP discovery against the explicit target.
 * Used by POST /api/openshift/aap-install/discover and by Bootstrap admission
 * (never trusts a browser-cached inventory).
 */
async function runAapInstallDiscover({
  apiHost = '',
  token = '',
  skipTls = true,
  namespace = '',
  componentConfigAap = {}
} = {}) {
  const host = String(apiHost || '').trim();
  const tok = String(token || '').trim();
  const ns = String(namespace || '').trim();
  if (!host || !tok) {
    return { ok: false, status: 400, error: 'OpenShift API host and token are required.' };
  }
  if (!isKubernetesName(ns)) {
    return { ok: false, status: 400, error: 'AAP namespace must be a Kubernetes name.' };
  }

  const errors = [];
  const getSoft = async (apiPath) => {
    try {
      return await openshiftApiGetJson(host, tok, apiPath, skipTls !== false, { timeoutMs: 20000 });
    } catch (err) {
      const message = err.message || String(err);
      const statusMatch = /HTTP (\d+)/.exec(message);
      const status = statusMatch ? Number(statusMatch[1]) : undefined;
      if (status === 404) {
        return { items: [] };
      }
      errors.push({ path: apiPath, error: message, status });
      return { items: [] };
    }
  };

  const nsPrefix = `/api/v1/namespaces/${ns}`;
  const [
    platformList,
    controllerList,
    hubList,
    edaList,
    pvcList,
    secretList,
    podList,
    routeList,
    csvList
  ] = await Promise.all([
    getSoft(`/apis/aap.ansible.com/v1alpha1/namespaces/${ns}/ansibleautomationplatforms`),
    getSoft(`/apis/automationcontroller.ansible.com/v1beta1/namespaces/${ns}/automationcontrollers`),
    getSoft(`/apis/automationhub.ansible.com/v1beta1/namespaces/${ns}/automationhubs`),
    getSoft(`/apis/eda.ansible.com/v1alpha1/namespaces/${ns}/edas`),
    getSoft(`${nsPrefix}/persistentvolumeclaims`),
    getSoft(`${nsPrefix}/secrets`),
    getSoft(`${nsPrefix}/pods`),
    getSoft(`/apis/route.openshift.io/v1/namespaces/${ns}/routes`),
    getSoft(`/apis/operators.coreos.com/v1alpha1/namespaces/${ns}/clusterserviceversions`)
  ]);

  const inventory = buildAapInstallDiscoveryInventory({
    apiHost: host,
    namespace: ns,
    platformList,
    controllerList,
    hubList,
    edaList,
    pvcList,
    secretList,
    podList,
    routeList,
    csvList,
    errors
  });
  const recommended = recommendAapInstallMode(inventory);
  const cleanupPlan = buildAapCleanReinstallPlan(inventory);
  const readiness = assessAapInstallReadiness(inventory, componentConfigAap || {});

  if (inventory.permissionDenied) {
    return {
      ok: false,
      status: 403,
      error: 'OpenShift token lacked permission for Install AAP discovery.',
      inventory,
      recommended,
      cleanupPlan,
      readiness
    };
  }

  return {
    ok: true,
    status: 200,
    inventory,
    recommended,
    cleanupPlan,
    readiness
  };
}

app.post('/api/openshift/aap-install/discover', async (req, res) => {
  const apiHost = String(req.body?.api_host || req.body?.host || '').trim();
  const token = String(req.body?.token || req.body?.api_key || '').trim();
  const skipTls = req.body?.skip_tls_verify !== false;
  const namespace = String(req.body?.namespace || '').trim();
  const result = await runAapInstallDiscover({
    apiHost,
    token,
    skipTls,
    namespace,
    componentConfigAap: req.body?.component_config_aap || {}
  });
  if (!result.ok) {
    if (result.status === 403) {
      event(`Install AAP discovery permission denied for ${namespace} @ ${apiHost}`);
    }
    return res.status(result.status || 400).json({
      error: result.error,
      inventory: result.inventory,
      recommended: result.recommended,
      cleanupPlan: result.cleanupPlan,
      readiness: result.readiness
    });
  }

  event(
    `Install AAP discovery ${namespace}: platform=${result.inventory.platforms.length} `
    + `pvc=${result.inventory.postgresPvcs.length} encSecrets=${result.inventory.encryptionSecrets.length} `
    + `modeHint=${result.recommended.mode || 'blocked'}`
  );
  return res.json({
    inventory: result.inventory,
    recommended: result.recommended,
    cleanupPlan: result.cleanupPlan,
    readiness: result.readiness
  });
});

/**
 * Destructive Clean Reinstall cleanup — only when the operator explicitly confirms.
 * Revalidates UIDs against live discovery immediately before delete. Never deletes the
 * namespace or AAP Operator CSV by default. Agent sessions must not call this.
 *
 * Double-click / duplicate protection: process-local operation lock scoped to
 * API host + namespace + plan digest, plus client idempotency_key reuse.
 */
app.post('/api/openshift/aap-install/cleanup', async (req, res) => {
  const apiHost = String(req.body?.api_host || req.body?.host || '').trim();
  const token = String(req.body?.token || req.body?.api_key || '').trim();
  const skipTls = req.body?.skip_tls_verify !== false;
  const namespace = String(req.body?.namespace || '').trim();
  const confirmPhrase = String(req.body?.confirm_phrase || '').trim();
  const expectedDigest = String(req.body?.plan_digest || '').trim();
  const expectedApiHost = String(req.body?.confirm_api_host || apiHost).trim();
  const expectedNamespace = String(req.body?.confirm_namespace || namespace).trim();
  const planItems = Array.isArray(req.body?.plan_items) ? req.body.plan_items : [];
  const operationId = String(req.body?.operation_id || '').trim();
  const idempotencyKey = String(req.body?.idempotency_key || operationId || '').trim();

  if (!apiHost || !token) {
    return res.status(400).json({ error: 'OpenShift API host and token are required.' });
  }
  if (!isKubernetesName(namespace)) {
    return res.status(400).json({ error: 'AAP namespace must be a Kubernetes name.' });
  }
  if (confirmPhrase !== `DELETE ${namespace}`) {
    return res.status(400).json({
      error: `Confirmation phrase must be exactly: DELETE ${namespace}`
    });
  }
  if (expectedApiHost !== apiHost || expectedNamespace !== namespace) {
    return res.status(400).json({
      error: 'Confirmed API host/namespace do not match the cleanup request target.'
    });
  }
  if (!planItems.length || !expectedDigest) {
    return res.status(400).json({ error: 'Cleanup requires a confirmed plan digest and items.' });
  }

  const opKey = buildCleanupOperationKey({
    apiHost, namespace, planDigest: expectedDigest
  });
  const begin = aapCleanupOperations.begin({
    key: opKey,
    operationId,
    idempotencyKey,
    apiHost,
    namespace,
    planDigest: expectedDigest
  });
  const operation = begin.operation;

  if (!begin.started) {
    if (operation.status === 'running') {
      return res.status(409).json({
        error: 'Cleanup already in progress for this cluster/namespace/plan — not starting a second deletion.',
        inProgress: true,
        operationId: operation.operationId,
        idempotencyKey: operation.idempotencyKey,
        startedAt: operation.startedAt,
        cleanupVerified: false
      });
    }
    if (operation.result) {
      // Idempotent replay of a finished operation (same key / idempotency).
      return res.status(operation.result.cleanupVerified ? 200 : 409).json({
        ...operation.result,
        replay: true,
        operationId: operation.operationId,
        historyLine: formatCleanupOperationHistoryLine(operation, operation.result)
      });
    }
    return res.status(409).json({
      error: 'Cleanup operation is locked for this target — Refresh Discovery before retrying.',
      operationId: operation.operationId,
      cleanupVerified: false
    });
  }

  // Re-discover live state (same paths as discover).
  const nsPrefix = `/api/v1/namespaces/${namespace}`;
  const discoverNow = async () => {
    const roundErrors = [];
    const getSoft = async (apiPath) => {
      try {
        return await openshiftApiGetJson(apiHost, token, apiPath, skipTls, { timeoutMs: 20000 });
      } catch (err) {
        const message = err.message || String(err);
        const statusMatch = /HTTP (\d+)/.exec(message);
        const status = statusMatch ? Number(statusMatch[1]) : undefined;
        if (status === 404) return { items: [] };
        roundErrors.push({ path: apiPath, error: message, status });
        return { items: [] };
      }
    };
    const [
      platformList, controllerList, hubList, edaList, pvcList, secretList, podList, routeList, csvList
    ] = await Promise.all([
      getSoft(`/apis/aap.ansible.com/v1alpha1/namespaces/${namespace}/ansibleautomationplatforms`),
      getSoft(`/apis/automationcontroller.ansible.com/v1beta1/namespaces/${namespace}/automationcontrollers`),
      getSoft(`/apis/automationhub.ansible.com/v1beta1/namespaces/${namespace}/automationhubs`),
      getSoft(`/apis/eda.ansible.com/v1alpha1/namespaces/${namespace}/edas`),
      getSoft(`${nsPrefix}/persistentvolumeclaims`),
      getSoft(`${nsPrefix}/secrets`),
      getSoft(`${nsPrefix}/pods`),
      getSoft(`/apis/route.openshift.io/v1/namespaces/${namespace}/routes`),
      getSoft(`/apis/operators.coreos.com/v1alpha1/namespaces/${namespace}/clusterserviceversions`)
    ]);
    return buildAapInstallDiscoveryInventory({
      apiHost, namespace, platformList, controllerList, hubList, edaList,
      pvcList, secretList, podList, routeList, csvList, errors: roundErrors
    });
  };

  try {
    const inventory = await discoverNow();
    if (inventory.permissionDenied || inventory.discoveryIncomplete) {
      const body = {
        error: 'Cleanup aborted — live discovery failed or lacks permission (fail closed).',
        inventory,
        operationId: operation.operationId,
        cleanupVerified: false,
        noDeletionStarted: true
      };
      aapCleanupOperations.fail(opKey, body.error, body);
      return res.status(403).json(body);
    }

    const submittedPlan = { items: planItems, planDigest: expectedDigest };
    const revalidation = revalidateAapCleanReinstallPlan(submittedPlan, inventory);
    if (!revalidation.ok) {
      const post = inventory;
      const allMissing = revalidation.missing.length === planItems.length
        && revalidation.uidChanged.length === 0;
      const looksClear = !post.flags.hasPlatform
        && !post.flags.hasPostgresPvc
        && !post.flags.hasEncryptionSecrets
        && !post.flags.hasChildCrs;
      if (allMissing && looksClear) {
        // Do not start deletes. Resources already absent (often a double-click after success).
        const body = {
          error: 'Cleanup plan resources are already absent. No deletion was started. '
            + 'Refresh Discovery, then use Fresh Install if verification looks clear.',
          missing: revalidation.missing,
          uidChanged: revalidation.uidChanged,
          alreadyClear: true,
          noDeletionStarted: true,
          deleted: [],
          failed: [],
          postDiscovery: post,
          cleanupVerified: true,
          operationId: operation.operationId,
          summary: summarizeCleanupResourceResults({ deleted: [], failed: [] })
        };
        aapCleanupOperations.complete(opKey, body);
        body.historyLine = formatCleanupOperationHistoryLine(operation, body);
        event(body.historyLine);
        return res.status(200).json(body);
      }
      const body = {
        error: 'Cleanup aborted — live resource UIDs/names changed since confirmation. '
          + 'Refresh Discovery and confirm a new plan. No deletion was started.',
        missing: revalidation.missing,
        uidChanged: revalidation.uidChanged,
        freshPlan: revalidation.freshPlan,
        postDiscovery: post,
        cleanupVerified: false,
        noDeletionStarted: true,
        operationId: operation.operationId
      };
      aapCleanupOperations.fail(opKey, body.error, body);
      return res.status(409).json(body);
    }
    if (revalidation.freshPlan.planDigest !== expectedDigest) {
      const body = {
        error: 'Cleanup aborted — plan digest mismatch after revalidation.',
        freshPlan: revalidation.freshPlan,
        cleanupVerified: false,
        noDeletionStarted: true,
        operationId: operation.operationId
      };
      aapCleanupOperations.fail(opKey, body.error, body);
      return res.status(409).json(body);
    }

    const deletePathFor = (item) => {
      const ns = item.namespace || namespace;
      const name = item.name;
      const kind = item.kind;
      if (kind === 'AnsibleAutomationPlatform') {
        return `/apis/aap.ansible.com/v1alpha1/namespaces/${ns}/ansibleautomationplatforms/${name}`;
      }
      if (kind === 'AutomationController') {
        return `/apis/automationcontroller.ansible.com/v1beta1/namespaces/${ns}/automationcontrollers/${name}`;
      }
      if (kind === 'AutomationHub') {
        return `/apis/automationhub.ansible.com/v1beta1/namespaces/${ns}/automationhubs/${name}`;
      }
      if (kind === 'EDA') {
        return `/apis/eda.ansible.com/v1alpha1/namespaces/${ns}/edas/${name}`;
      }
      if (kind === 'PersistentVolumeClaim') {
        return `/api/v1/namespaces/${ns}/persistentvolumeclaims/${name}`;
      }
      if (kind === 'Secret') {
        return `/api/v1/namespaces/${ns}/secrets/${name}`;
      }
      return null;
    };

    const deleted = [];
    const failed = [];
    const order = (kind) => {
      if (/AnsibleAutomationPlatform|AutomationController|AutomationHub|EDA/.test(kind)) return 0;
      if (kind === 'PersistentVolumeClaim') return 1;
      return 2;
    };
    const sorted = [...revalidation.freshPlan.items].sort(
      (a, b) => order(a.kind) - order(b.kind)
    );

    for (const item of sorted) {
      if (item.kind === 'Namespace' || item.kind === 'ClusterServiceVersion') {
        failed.push({ ...item, error: 'Refusing to delete namespace or Operator CSV by default.' });
        continue;
      }
      const apiPath = deletePathFor(item);
      if (!apiPath) {
        failed.push({ ...item, error: `Unsupported kind for cleanup: ${item.kind}` });
        continue;
      }
      try {
        const result = await openshiftApiSendJson(apiHost, token, apiPath, skipTls, { method: 'DELETE' });
        const code = result?.statusCode || 0;
        const kind = classifyCleanupDeleteStatus(code);
        if (kind === 'already_gone') {
          // Distinguish from deletes performed by this operation.
          deleted.push({
            kind: item.kind, name: item.name, uid: item.uid, alreadyGone: true
          });
        } else if (kind === 'forbidden') {
          failed.push({
            kind: item.kind,
            name: item.name,
            uid: item.uid,
            error: 'OpenShift token was rejected or lacks delete permission (fail closed).'
          });
        } else if (kind === 'error') {
          failed.push({
            kind: item.kind,
            name: item.name,
            uid: item.uid,
            error: `OpenShift API returned HTTP ${code}`
          });
        } else {
          deleted.push({ kind: item.kind, name: item.name, uid: item.uid, alreadyGone: false });
          event(`Install AAP cleanup deleted ${item.kind}/${item.name} in ${namespace}`);
        }
      } catch (err) {
        failed.push({
          kind: item.kind,
          name: item.name,
          uid: item.uid,
          error: err.message || String(err)
        });
      }
    }

    const post = await discoverNow();
    const cleanupVerified = !post.flags.hasPlatform
      && !post.flags.hasPostgresPvc
      && !post.flags.hasEncryptionSecrets
      && !post.flags.hasChildCrs;
    const summary = summarizeCleanupResourceResults({ deleted, failed });

    if (failed.length || !cleanupVerified) {
      const body = {
        error: 'Cleanup did not fully clear AAP database/encryption state — install remains blocked. '
          + 'Refresh Discovery to see remaining resources. Cleanup will not auto-retry deletion.',
        deleted,
        failed,
        summary,
        retainedPvWarning: revalidation.freshPlan.retainedPvWarning,
        postDiscovery: post,
        cleanupVerified: false,
        operationId: operation.operationId
      };
      aapCleanupOperations.fail(opKey, body.error, body);
      body.historyLine = formatCleanupOperationHistoryLine(operation, body);
      event(body.historyLine);
      return res.status(409).json(body);
    }

    const body = {
      ok: true,
      deleted,
      failed,
      summary,
      retainedPvWarning: revalidation.freshPlan.retainedPvWarning,
      postDiscovery: post,
      cleanupVerified: true,
      operationId: operation.operationId,
      message: 'Cleanup verified — ready for Fresh Install.'
    };
    aapCleanupOperations.complete(opKey, body);
    body.historyLine = formatCleanupOperationHistoryLine(operation, body);
    event(body.historyLine);
    return res.json(body);
  } catch (err) {
    const body = {
      error: err.message || String(err),
      cleanupVerified: false,
      operationId: operation.operationId,
      noDeletionStarted: false
    };
    aapCleanupOperations.fail(opKey, body.error, body);
    return res.status(500).json(body);
  }
});

/** Read-only status for an in-flight / completed cleanup operation. */
app.get('/api/openshift/aap-install/cleanup/status', (req, res) => {
  const apiHost = String(req.query?.api_host || '').trim();
  const namespace = String(req.query?.namespace || '').trim();
  const planDigest = String(req.query?.plan_digest || '').trim();
  const operationId = String(req.query?.operation_id || '').trim();
  if (!apiHost || !namespace) {
    return res.status(400).json({ error: 'api_host and namespace are required.' });
  }
  const key = buildCleanupOperationKey({ apiHost, namespace, planDigest });
  let operation = planDigest ? aapCleanupOperations.get(key) : null;
  if (!operation && operationId) {
    for (const op of aapCleanupOperations.byKey.values()) {
      if (op.operationId === operationId) {
        operation = op;
        break;
      }
    }
  }
  if (!operation) {
    return res.status(404).json({ error: 'No cleanup operation found for that target.' });
  }
  return res.json({
    operationId: operation.operationId,
    status: operation.status,
    startedAt: operation.startedAt,
    finishedAt: operation.finishedAt,
    apiHost: operation.apiHost,
    namespace: operation.namespace,
    planDigest: operation.planDigest,
    error: operation.error,
    result: operation.result,
    historyLine: formatCleanupOperationHistoryLine(operation, operation.result || {})
  });
});

/**
 * Detect Hub/MinIO Secrets for Install AAP Hub S3 (key names only — never values).
 * Probes AAP namespace + minio; reports RBAC/missing per namespace without failing the whole call.
 */
app.post('/api/openshift/hub-s3-secrets/detect', async (req, res) => {
  const apiHost = String(req.body?.api_host || req.body?.host || '').trim();
  const token = String(req.body?.token || req.body?.api_key || '').trim();
  const skipTls = req.body?.skip_tls_verify !== false;
  const aapNamespace = String(req.body?.aap_namespace || req.body?.namespace || '').trim();
  if (!apiHost || !token) {
    return res.status(400).json({
      error: 'OpenShift API host and token are required to detect Hub S3 Secrets.'
    });
  }
  if (aapNamespace && !isKubernetesName(aapNamespace)) {
    return res.status(400).json({ error: 'AAP namespace must be a Kubernetes name.' });
  }

  const namespaces = hubS3DetectNamespaces(aapNamespace);
  const summaries = [];
  const namespaceResults = [];

  for (const ns of namespaces) {
    if (!isKubernetesName(ns)) continue;
    try {
      const result = await openshiftApiSendJson(
        apiHost,
        token,
        `/api/v1/namespaces/${ns}/secrets?limit=500`,
        skipTls,
        { maxBytes: 8000000, timeoutMs: 45000 }
      );
      if (result.statusCode === 401 || result.statusCode === 403) {
        namespaceResults.push({
          namespace: ns,
          status: 'denied',
          message: `RBAC denied listing Secrets in ${ns} (HTTP ${result.statusCode}).`
        });
        continue;
      }
      if (result.statusCode === 404) {
        namespaceResults.push({
          namespace: ns,
          status: 'missing',
          message: `Namespace ${ns} was not found.`
        });
        continue;
      }
      if (result.statusCode < 200 || result.statusCode >= 300) {
        namespaceResults.push({
          namespace: ns,
          status: 'error',
          message: `OpenShift API returned HTTP ${result.statusCode} listing Secrets in ${ns}.`
        });
        continue;
      }
      const items = Array.isArray(result.body?.items) ? result.body.items : [];
      items.forEach((item) => {
        const name = String(item?.metadata?.name || '').trim();
        if (!name) return;
        summaries.push({
          name,
          namespace: ns,
          keys: Object.keys(item?.data || {})
        });
      });
      namespaceResults.push({
        namespace: ns,
        status: 'ok',
        secretCount: items.length
      });
    } catch (err) {
      namespaceResults.push({
        namespace: ns,
        status: 'error',
        message: err.message || 'Failed listing Secrets'
      });
    }
  }

  const candidates = selectHubS3DetectCandidates(summaries, { aapNamespace });
  event(hubS3DetectEventSummary({ action: 'detect', count: candidates.length }));
  return res.json({
    aapNamespace,
    namespaces: namespaceResults,
    candidates
    // Never include Secret data/values.
  });
});

/**
 * Read-only MinIO / Hub S3 discovery for the Copy Secret popup.
 * Returns endpoint candidates, non-credential bucket/region when present in
 * an existing Hub-compatible Secret, and whether the destination already exists.
 * Never returns access keys or passwords.
 */
app.post('/api/openshift/hub-s3-secrets/discover', async (req, res) => {
  const apiHost = String(req.body?.api_host || req.body?.host || '').trim();
  const token = String(req.body?.token || req.body?.api_key || '').trim();
  const skipTls = req.body?.skip_tls_verify !== false;
  const aapNamespace = String(req.body?.aap_namespace || req.body?.namespace || '').trim();
  const sourceName = String(req.body?.source_name || '').trim();
  const sourceNamespace = String(req.body?.source_namespace || DEFAULT_MINIO_NAMESPACE).trim()
    || DEFAULT_MINIO_NAMESPACE;
  const destName = String(req.body?.dest_name || DEFAULT_HUB_S3_DEST_SECRET).trim()
    || DEFAULT_HUB_S3_DEST_SECRET;
  const draft = req.body?.draft && typeof req.body.draft === 'object' ? req.body.draft : {};

  if (!apiHost || !token) {
    return res.status(400).json({
      error: 'OpenShift API host and token are required to discover MinIO / Hub S3 settings.'
    });
  }
  if (aapNamespace && !isKubernetesName(aapNamespace)) {
    return res.status(400).json({ error: 'AAP namespace must be a Kubernetes name.' });
  }
  if (sourceNamespace && !isKubernetesName(sourceNamespace)) {
    return res.status(400).json({ error: 'Source namespace must be a Kubernetes name.' });
  }

  const readNonCredentialHubFields = async (namespace, name) => {
    if (!namespace || !name || !isKubernetesName(namespace) || !isKubernetesName(name)) {
      return { exists: false, compatible: false, bucket: '', region: '', endpoint: '' };
    }
    try {
      const result = await openshiftApiSendJson(
        apiHost,
        token,
        `/api/v1/namespaces/${namespace}/secrets/${name}`,
        skipTls
      );
      if (result.statusCode === 404) {
        return { exists: false, compatible: false, bucket: '', region: '', endpoint: '' };
      }
      if (result.statusCode === 401 || result.statusCode === 403) {
        return {
          exists: false,
          compatible: false,
          bucket: '',
          region: '',
          endpoint: '',
          denied: true
        };
      }
      if (result.statusCode < 200 || result.statusCode >= 300) {
        return { exists: false, compatible: false, bucket: '', region: '', endpoint: '' };
      }
      const keys = Object.keys(result.body?.data || {});
      const assessment = assessHubS3SecretKeys(keys);
      const decode = (key) => {
        const b64 = result.body?.data?.[key];
        if (!b64) return '';
        try {
          return Buffer.from(String(b64), 'base64').toString('utf8').trim();
        } catch {
          return '';
        }
      };
      // Only non-credential Hub plan fields — never access keys / root passwords.
      return {
        exists: true,
        compatible: assessment.status === 'compatible',
        bucket: assessment.status === 'compatible' ? decode('s3-bucket-name') : '',
        region: assessment.status === 'compatible' ? decode('s3-region') : '',
        endpoint: assessment.status === 'compatible' ? decode('s3-endpoint') : '',
        hasEndpoint: assessment.hasEndpoint === true,
        sourceLayout: assessment.sourceLayout
      };
    } catch {
      return { exists: false, compatible: false, bucket: '', region: '', endpoint: '' };
    }
  };

  const listServices = async (namespace) => {
    if (!namespace || !isKubernetesName(namespace)) return [];
    try {
      const result = await openshiftApiSendJson(
        apiHost,
        token,
        `/api/v1/namespaces/${namespace}/services`,
        skipTls
      );
      if (result.statusCode < 200 || result.statusCode >= 300) return [];
      const items = Array.isArray(result.body?.items) ? result.body.items : [];
      return items
        .filter((item) => /minio|s3/i.test(String(item?.metadata?.name || '')))
        .map((item) => ({
          name: String(item?.metadata?.name || '').trim(),
          namespace,
          ports: (Array.isArray(item?.spec?.ports) ? item.spec.ports : []).map((p) => ({
            name: String(p?.name || '').trim(),
            port: Number(p?.port) || 0
          }))
        }));
    } catch {
      return [];
    }
  };

  const listRoutes = async (namespace) => {
    if (!namespace || !isKubernetesName(namespace)) return [];
    try {
      const result = await openshiftApiSendJson(
        apiHost,
        token,
        `/apis/route.openshift.io/v1/namespaces/${namespace}/routes`,
        skipTls
      );
      if (result.statusCode < 200 || result.statusCode >= 300) return [];
      const items = Array.isArray(result.body?.items) ? result.body.items : [];
      return items
        .filter((item) => /minio|s3|api/i.test(String(item?.metadata?.name || ''))
          || /minio|s3/i.test(String(item?.spec?.host || '')))
        .map((item) => ({
          name: String(item?.metadata?.name || '').trim(),
          namespace,
          host: String(item?.spec?.host || '').trim(),
          tls: Boolean(item?.spec?.tls)
        }));
    } catch {
      return [];
    }
  };

  try {
    const probeNs = [sourceNamespace, DEFAULT_MINIO_NAMESPACE].filter((ns, i, arr) => (
      ns && arr.indexOf(ns) === i
    ));
    let services = [];
    let routes = [];
    for (const ns of probeNs) {
      services = services.concat(await listServices(ns));
      routes = routes.concat(await listRoutes(ns));
    }

    const destMeta = aapNamespace
      ? await readNonCredentialHubFields(aapNamespace, destName)
      : { exists: false, compatible: false, bucket: '', region: '', endpoint: '' };
    const sourceMeta = sourceName
      ? await readNonCredentialHubFields(sourceNamespace, sourceName)
      : { exists: false, compatible: false, bucket: '', region: '', endpoint: '' };

    const discoveredBucket = destMeta.bucket || sourceMeta.bucket || '';
    const discoveredRegion = destMeta.region || sourceMeta.region || '';
    const draftEndpoint = draft.hub_s3_endpoint || draft.endpoint || destMeta.endpoint || sourceMeta.endpoint || '';
    const draftBucket = draft.hub_s3_bucket || draft.bucket || '';
    const preferredBucket = String(req.body?.preferred_bucket || draftBucket || discoveredBucket || '').trim();

    // Build a provisional plan for endpoint candidates before ListBuckets.
    let plan = buildHubS3DiscoveryPlan({
      sourceCandidate: { namespace: sourceNamespace, name: sourceName || DEFAULT_MINIO_SECRET_NAME },
      destNamespace: aapNamespace,
      destName,
      destExists: destMeta.exists === true,
      destCompatible: destMeta.compatible === true,
      draft: {
        hub_s3_bucket: draftBucket,
        hub_s3_region: draft.hub_s3_region || draft.region || '',
        hub_s3_endpoint: draftEndpoint,
        hub_s3_secret: draft.hub_s3_secret || destName
      },
      services,
      routes,
      discoveredBucket,
      discoveredRegion,
      preferInternalEndpoint: false
    });

    // Authenticated S3 ListBuckets using Secret credentials (server-side only).
    // Never return access keys. Falls back to Secret metadata / manual entry.
    let listedBuckets = [];
    let bucketListOk = false;
    let bucketListError = '';
    let bucketVerified = false;
    const endpointForS3 = String(plan.endpoint?.value || draftEndpoint || '').trim();
    const regionForS3 = String(plan.region?.value || discoveredRegion || 'us-east-1').trim() || 'us-east-1';

    const readS3Creds = async (namespace, name) => {
      if (!namespace || !name || !isKubernetesName(namespace) || !isKubernetesName(name)) {
        return null;
      }
      try {
        const result = await openshiftApiSendJson(
          apiHost,
          token,
          `/api/v1/namespaces/${namespace}/secrets/${name}`,
          skipTls
        );
        if (result.statusCode < 200 || result.statusCode >= 300) return null;
        const dataMap = result.body?.data || {};
        const decode = (key) => {
          const b64 = dataMap[key];
          if (!b64) return '';
          try {
            return Buffer.from(String(b64), 'base64').toString('utf8');
          } catch {
            return '';
          }
        };
        const keys = Object.keys(dataMap);
        const assessment = assessHubS3SecretKeys(keys);
        if (assessment.sourceLayout === 'hub') {
          return {
            accessKey: decode('s3-access-key-id'),
            secretKey: decode('s3-secret-access-key'),
            endpoint: decode('s3-endpoint') || endpointForS3,
            region: decode('s3-region') || regionForS3
          };
        }
        if (assessment.sourceLayout === 'minio-root') {
          return {
            accessKey: decode('MINIO_ROOT_USER'),
            secretKey: decode('MINIO_ROOT_PASSWORD'),
            endpoint: endpointForS3,
            region: regionForS3
          };
        }
        return null;
      } catch {
        return null;
      }
    };

    const creds = (aapNamespace && destName
      ? await readS3Creds(aapNamespace, destName)
      : null)
      || (sourceName ? await readS3Creds(sourceNamespace, sourceName) : null)
      || await readS3Creds(DEFAULT_MINIO_NAMESPACE, DEFAULT_MINIO_SECRET_NAME);

    if (creds?.accessKey && creds?.secretKey && (creds.endpoint || endpointForS3)) {
      const s3Endpoint = creds.endpoint || endpointForS3;
      const s3Region = creds.region || regionForS3;
      const accessKey = creds.accessKey;
      const secretKey = creds.secretKey;
      creds.accessKey = '';
      creds.secretKey = '';

      const list = await listS3Buckets({
        endpoint: s3Endpoint,
        accessKey,
        secretKey,
        region: s3Region,
        skipTlsVerify: skipTls
      });
      bucketListOk = list.ok === true;
      bucketListError = list.error || '';
      listedBuckets = list.buckets || [];
      const chosenBucket = preferDiscoveredBucket(
        listedBuckets,
        preferredBucket,
        draftBucket || discoveredBucket
      );
      if (chosenBucket && accessKey && secretKey) {
        const head = await headS3Bucket({
          endpoint: s3Endpoint,
          accessKey,
          secretKey,
          region: s3Region,
          bucket: chosenBucket,
          skipTlsVerify: skipTls
        });
        bucketVerified = head.ok === true;
      }
    } else if (!endpointForS3) {
      bucketListError = 'No S3 endpoint available for ListBuckets.';
    } else {
      bucketListError = 'No S3 credentials available in Hub/MinIO Secrets for ListBuckets.';
    }

    plan = buildHubS3DiscoveryPlan({
      sourceCandidate: { namespace: sourceNamespace, name: sourceName || DEFAULT_MINIO_SECRET_NAME },
      destNamespace: aapNamespace,
      destName,
      destExists: destMeta.exists === true,
      destCompatible: destMeta.compatible === true,
      draft: {
        hub_s3_bucket: draftBucket,
        hub_s3_region: draft.hub_s3_region || draft.region || '',
        hub_s3_endpoint: draftEndpoint,
        hub_s3_secret: draft.hub_s3_secret || destName
      },
      services,
      routes,
      discoveredBucket,
      discoveredRegion,
      preferInternalEndpoint: false,
      listedBuckets,
      bucketListOk,
      bucketListError,
      preferredBucket: preferDiscoveredBucket(
        listedBuckets,
        preferredBucket,
        draftBucket || discoveredBucket
      ),
      bucketVerified
    });

    event(hubS3DetectEventSummary({ action: 'discover' }));
    return res.json({
      ok: true,
      plan,
      services: services.map((s) => ({ name: s.name, namespace: s.namespace, ports: s.ports })),
      routes: routes.map((r) => ({ name: r.name, namespace: r.namespace, host: r.host, tls: r.tls })),
      buckets: listedBuckets,
      bucketListOk,
      bucketListError: bucketListError || undefined,
      destExists: destMeta.exists === true,
      destCompatible: destMeta.compatible === true,
      sourceDenied: sourceMeta.denied === true,
      destDenied: destMeta.denied === true
      // Never include Secret credential values.
    });
  } catch (err) {
    return res.status(502).json({ error: err.message || 'MinIO discovery failed' });
  }
});

/**
 * Copy / remap a detected Secret into the AAP namespace as Hub-compatible S3 credentials.
 * Requires confirm=true. Overwrite of an existing destination requires overwrite=true.
 * Response never includes credential values.
 */
app.post('/api/openshift/hub-s3-secrets/copy', async (req, res) => {
  const apiHost = String(req.body?.api_host || req.body?.host || '').trim();
  const token = String(req.body?.token || req.body?.api_key || '').trim();
  const skipTls = req.body?.skip_tls_verify !== false;
  const sourceName = String(req.body?.source_name || '').trim();
  const sourceNamespace = String(req.body?.source_namespace || '').trim();
  const destName = String(req.body?.dest_name || DEFAULT_HUB_S3_DEST_SECRET).trim()
    || DEFAULT_HUB_S3_DEST_SECRET;
  const destNamespace = String(req.body?.dest_namespace || req.body?.aap_namespace || '').trim();
  const confirm = req.body?.confirm === true;
  const overwrite = req.body?.overwrite === true;
  const bucket = String(req.body?.bucket || '').trim();
  const region = String(req.body?.region || 'us-east-1').trim() || 'us-east-1';
  const endpoint = String(req.body?.endpoint || '').trim();

  if (!apiHost || !token) {
    return res.status(400).json({
      error: 'OpenShift API host and token are required to copy a Hub S3 Secret.'
    });
  }
  if (![sourceName, sourceNamespace, destName, destNamespace].every(isKubernetesName)) {
    return res.status(400).json({
      error: 'Source/destination Secret names and namespaces must be Kubernetes names.'
    });
  }

  try {
    const existing = await openshiftApiSendJson(
      apiHost,
      token,
      `/api/v1/namespaces/${destNamespace}/secrets/${destName}`,
      skipTls
    );
    const destExists = existing.statusCode >= 200 && existing.statusCode < 300;
    const validation = validateHubS3CopyRequest({
      sourceName,
      sourceNamespace,
      destName,
      destNamespace,
      confirm,
      overwrite,
      destExists
    });
    if (!validation.ok) {
      return res.status(destExists && !overwrite ? 409 : 400).json({
        error: validation.errors.join(' '),
        destExists,
        errors: validation.errors
      });
    }

    const source = await openshiftApiSendJson(
      apiHost,
      token,
      `/api/v1/namespaces/${sourceNamespace}/secrets/${sourceName}`,
      skipTls
    );
    if (source.statusCode === 401 || source.statusCode === 403) {
      return res.status(403).json({
        error: `RBAC denied reading Secret ${sourceNamespace}/${sourceName}.`
      });
    }
    if (source.statusCode === 404) {
      return res.status(404).json({
        error: `Source Secret ${sourceNamespace}/${sourceName} was not found.`
      });
    }
    if (source.statusCode < 200 || source.statusCode >= 300) {
      return res.status(502).json({
        error: `Failed reading source Secret (HTTP ${source.statusCode}).`
      });
    }

    const sourceKeys = Object.keys(source.body?.data || {});
    const assessment = assessHubS3SecretKeys(sourceKeys);
    if (assessment.status === 'incompatible') {
      return res.status(400).json({
        error: assessment.reason,
        compatibility: assessment.status
      });
    }

    const decoded = {};
    Object.entries(source.body?.data || {}).forEach(([key, b64]) => {
      try {
        decoded[key] = Buffer.from(String(b64 || ''), 'base64').toString('utf8');
      } catch {
        decoded[key] = '';
      }
    });

    const built = buildHubS3DestinationStringData({
      sourceLayout: assessment.sourceLayout,
      sourceData: decoded,
      bucket,
      region,
      endpoint
    });
    if (!built.ok) {
      return res.status(400).json({ error: built.error });
    }

    const data = {};
    Object.entries(built.stringData).forEach(([key, value]) => {
      data[key] = Buffer.from(String(value), 'utf8').toString('base64');
    });

    const method = destExists ? 'PUT' : 'POST';
    const apiPath = destExists
      ? `/api/v1/namespaces/${destNamespace}/secrets/${destName}`
      : `/api/v1/namespaces/${destNamespace}/secrets`;
    const body = {
      apiVersion: 'v1',
      kind: 'Secret',
      metadata: {
        name: destName,
        namespace: destNamespace,
        labels: {
          'app.kubernetes.io/managed-by': 'ado-preflight-init',
          'ado.redhat.com/hub-s3-secret': 'true'
        }
      },
      type: 'Opaque',
      data
    };
    const write = await openshiftApiSendJson(apiHost, token, apiPath, skipTls, {
      method,
      body
    });
    if (write.statusCode === 401 || write.statusCode === 403) {
      return res.status(403).json({
        error: `RBAC denied writing Secret ${destNamespace}/${destName}.`
      });
    }
    if (write.statusCode < 200 || write.statusCode >= 300) {
      return res.status(502).json({
        error: `Failed writing destination Secret (HTTP ${write.statusCode}).`
      });
    }

    event(hubS3DetectEventSummary({
      action: 'copy',
      destNamespace,
      destName
    }));
    return res.json({
      ok: true,
      destName,
      destNamespace,
      created: !destExists,
      overwritten: destExists,
      compatibility: 'compatible',
      keys: Object.keys(built.stringData)
      // Never return secret values.
    });
  } catch (err) {
    event(`Hub S3 Secret copy failed: ${err.message}`);
    return res.status(502).json({ error: err.message });
  }
});

app.post('/api/openshift/subscriptions', async (req, res) => {
  const apiHost = String(req.body?.api_host || req.body?.host || '').trim();
  const token = String(req.body?.token || req.body?.api_key || '').trim();
  const skipTls = req.body?.skip_tls_verify !== false;
  if (!apiHost || !token) {
    return res.status(400).json({ error: 'OpenShift API host and token are required.' });
  }
  try {
    const body = await openshiftApiGetJson(
      apiHost,
      token,
      '/apis/operators.coreos.com/v1alpha1/subscriptions',
      skipTls,
      { maxBytes: 8000000, timeoutMs: 45000 }
    );
    const items = Array.isArray(body?.items) ? body.items : [];
    const subscriptions = items.map(item => ({
      name: item?.metadata?.name || '',
      namespace: item?.metadata?.namespace || '',
      package: item?.spec?.name || '',
      channel: item?.spec?.channel || '',
      source: item?.spec?.source || '',
      sourceNamespace: item?.spec?.sourceNamespace || '',
      csv: item?.status?.installedCSV || item?.status?.currentCSV || '',
      state: item?.status?.state || ''
    })).filter(item => item.name);
    event(`Listed ${subscriptions.length} operator Subscriptions`);
    return res.json({ subscriptions });
  } catch (err) {
    event(`Failed listing Subscriptions: ${err.message}`);
    return res.status(502).json({ error: err.message });
  }
});

app.post('/api/openshift/preflight-status', async (req, res) => {
  const apiHost = String(req.body?.api_host || req.body?.host || '').trim();
  const token = String(req.body?.token || req.body?.api_key || '').trim();
  const skipTls = req.body?.skip_tls_verify !== false;
  const namespace = String(req.body?.namespace || 'ado-portal').trim() || 'ado-portal';
  const deploymentName = String(req.body?.deployment || 'ado-preflight-ui').trim() || 'ado-preflight-ui';
  const routeName = String(req.body?.route || 'ado-preflight-ui').trim() || 'ado-preflight-ui';
  if (!apiHost || !token) {
    return res.status(400).json({ error: 'OpenShift API host and token are required.' });
  }
  if (!isKubernetesName(namespace) || !isKubernetesName(deploymentName) || !isKubernetesName(routeName)) {
    return res.status(400).json({ error: 'Namespace, deployment, and route must be Kubernetes names.' });
  }

  const out = {
    namespace,
    namespaceExists: false,
    deploymentExists: false,
    deploymentReady: '',
    routeExists: false,
    routeHost: '',
    image: '',
    pvcExists: false
  };

  try {
    try {
      await openshiftApiGetJson(apiHost, token, `/api/v1/namespaces/${namespace}`, skipTls);
      out.namespaceExists = true;
    } catch (err) {
      if (!/HTTP 404/.test(err.message)) throw err;
    }

    if (out.namespaceExists) {
      try {
        const dep = await openshiftApiGetJson(
          apiHost,
          token,
          `/apis/apps/v1/namespaces/${namespace}/deployments/${deploymentName}`,
          skipTls
        );
        out.deploymentExists = true;
        const ready = dep?.status?.readyReplicas || 0;
        const desired = dep?.status?.replicas || dep?.spec?.replicas || 0;
        out.deploymentReady = `${ready}/${desired}`;
        out.image = dep?.spec?.template?.spec?.containers?.[0]?.image || '';
      } catch (err) {
        if (!/HTTP 404/.test(err.message)) throw err;
      }

      try {
        const route = await openshiftApiGetJson(
          apiHost,
          token,
          `/apis/route.openshift.io/v1/namespaces/${namespace}/routes/${routeName}`,
          skipTls
        );
        out.routeExists = true;
        out.routeHost = route?.spec?.host || '';
      } catch (err) {
        if (!/HTTP 404/.test(err.message)) throw err;
      }

      try {
        await openshiftApiGetJson(
          apiHost,
          token,
          `/api/v1/namespaces/${namespace}/persistentvolumeclaims/ado-preflight-ui-workspace`,
          skipTls
        );
        out.pvcExists = true;
      } catch (err) {
        if (!/HTTP 404/.test(err.message)) throw err;
      }
    }

    event(`Preflight deploy status ns=${namespace} exists=${out.deploymentExists}`);
    return res.json(out);
  } catch (err) {
    event(`Failed reading preflight deploy status: ${err.message}`);
    return res.status(502).json({ error: err.message });
  }
});

let agentInstallJob = { running: false, action: '', code: null, dir: '' };

function agentInstallBaseDir() {
  const preferred = process.env.AGENT_INSTALL_DIR || path.join(workRoot, 'agent-install');
  try {
    fs.mkdirSync(preferred, { recursive: true });
    return preferred;
  } catch {
    const fallback = '/tmp/ado-agent-install';
    fs.mkdirSync(fallback, { recursive: true });
    return fallback;
  }
}

function resolveOpenshiftInstallBin() {
  const candidates = [
    process.env.OPENSHIFT_INSTALL_BIN,
    '/usr/local/bin/openshift-install',
    '/usr/bin/openshift-install'
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  try {
    const found = execFileSync('bash', ['-lc', 'command -v openshift-install'], { encoding: 'utf8' }).trim();
    if (found && fs.existsSync(found)) return found;
  } catch {
    return '';
  }
  return '';
}

function resolveOcBin() {
  for (const candidate of [process.env.OC_BIN, '/usr/local/bin/oc', '/usr/bin/oc'].filter(Boolean)) {
    if (fs.existsSync(candidate)) return candidate;
  }
  try {
    const found = execFileSync('bash', ['-lc', 'command -v oc'], { encoding: 'utf8' }).trim();
    if (found && fs.existsSync(found)) return found;
  } catch {
    return '';
  }
  return '';
}

/** Read-only probe: can the pod write the install directory? Creates nothing. */
function probeInstallDirWritable() {
  let target = process.env.AGENT_INSTALL_DIR || path.join(workRoot, 'agent-install');
  try {
    while (target && !fs.existsSync(target)) {
      const parent = path.dirname(target);
      if (parent === target) break;
      target = parent;
    }
    fs.accessSync(target, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function writeAgentInstallDir(generated, clusterName) {
  const safe = String(clusterName || 'cluster').replace(/[^A-Za-z0-9._-]/g, '-') || 'cluster';
  const dir = path.join(agentInstallBaseDir(), safe);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'install-config.yaml'), generated.installConfig);
  fs.writeFileSync(path.join(dir, 'agent-config.yaml'), generated.agentConfig);
  Object.entries(generated.additionalManifests || {}).forEach(([rel, content]) => {
    const dest = path.join(dir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content);
  });
  return dir;
}

async function runAgentInstallSequence(action, dir) {
  const bin = resolveOpenshiftInstallBin();
  if (!bin) {
    append('\nopenshift-install was not found in this pod.\n');
    append('Set OPENSHIFT_INSTALL_BIN or install the client that matches the OpenShift version, then run again.\n');
    return 127;
  }

  const steps = action === 'image'
    ? [['agent', 'create', 'image', '--dir', dir, '--log-level=debug']]
    : action === 'pxe'
      ? [['agent', 'create', 'pxe-files', '--dir', dir, '--log-level=debug']]
      : [
        ['agent', 'create', 'pxe-files', '--dir', dir, '--log-level=debug'],
        ['agent', 'wait-for', 'bootstrap-complete', '--dir', dir, '--log-level=debug'],
        ['agent', 'wait-for', 'install-complete', '--dir', dir, '--log-level=debug']
      ];

  for (const args of steps) {
    const code = await runStream(bin, args, dir, `Agent install: ${args.slice(0, 3).join(' ')}`);
    if (code !== 0) return code;
  }
  return 0;
}

function sha256Text(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function registryUrlFromAgentConfig(config, explicit) {
  const given = String(explicit || '').trim();
  if (given) return given;
  const sources = parseMaybeYamlList(config.disconnected_registry);
  for (const source of sources) {
    const mirror = Array.isArray(source.mirrors) ? source.mirrors[0] : '';
    if (mirror) return String(mirror).trim();
  }
  return '';
}

function buildBundleFieldManual(config, registryUrl, mode) {
  const release = String(config.openshift_version || '').trim();
  return [
    `# Disconnected OpenShift install — ${config.cluster_name}.${config.base_domain}`,
    '',
    `Release: ${release} (${config.architecture || 'amd64'})`,
    `Registry mode: ${mode}`,
    `Registry: ${registryUrl || '(unset)'}`,
    '',
    'The install-config.yaml and agent-config.yaml in this directory are authoritative.',
    'Do not regenerate them. Milestone 1A only validates this bundle.',
    'TRANSFER.md lists what to carry across and the oc-mirror commands. post-install/ holds previews only.',
    'Mirroring and boot media are later stages of infra.automation_development_office.ocp_disconnected_install.',
    '',
    '```bash',
    'ansible-playbook -i localhost, -c local \\',
    '  playbooks/openshift/ado-validate-disconnected-install-bundle.yml \\',
    '  -e ocp_disconnected_install_bundle_dir=$PWD',
    '```',
    ''
  ].join('\n');
}

function yamlQuote(value) {
  return JSON.stringify(String(value ?? ''));
}

function resolveInstallationBundleDir(requested, clusterName) {
  const root = process.env.OPENSHIFT_BUNDLE_DIR
    || path.join(workRoot, 'openshift-install-bundles');
  const safeCluster = String(clusterName || 'cluster').replace(/[^A-Za-z0-9._-]/g, '-') || 'cluster';
  fs.mkdirSync(root, { recursive: true });
  if (!requested) return path.join(root, safeCluster);
  const resolved = path.resolve(String(requested));
  const allowed = path.resolve(root);
  if (resolved !== allowed && !resolved.startsWith(`${allowed}${path.sep}`)) {
    throw new Error('bundle_dir must stay under OPENSHIFT_BUNDLE_DIR or the preflight bundle root.');
  }
  return resolved;
}

function writeBundleFile(filePath, contents, mode) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, contents);
  if (mode) fs.chmodSync(filePath, mode);
}

/**
 * O3: the readiness and handoff model for one installer form. It assembles what the O1/O2
 * validator and the O2.1 builders already produced; it builds no installer YAML of its own.
 *
 * options.disconnected   connected or disconnected (the caller decides, as for validate)
 * options.generated      a generate result the caller already has, so nothing is built twice
 * options.prerequisites  what the pod has (read by the route; this function touches no disk)
 * options.now            a Date, so tests are stable
 *
 * The result holds names, hosts, addresses, counts and checksums. It never holds the pull
 * secret, the SSH key or certificate text.
 */
function buildAgentInstallHandoff(input, options = {}) {
  const disconnected = options.disconnected === true;
  const validation = validateAgentInstaller(input, { disconnected, now: options.now });
  let generated = null;
  if (validation.valid) {
    const result = options.generated
      || generateAgentInstallerFiles(input, { disconnected, now: options.now, maskSecrets: true });
    if (result && result.valid) generated = result;
  }
  const prerequisites = options.prerequisites || null;
  const readiness = buildInstallReadiness({
    disconnected,
    errors: validation.errors,
    warnings: validation.warnings,
    releaseChecks: validation.releaseChecks,
    disconnectedChecks: validation.checks,
    localArtifacts: generated ? true : null,
    prerequisites
  });
  return buildInstallHandoff({
    config: validation.config,
    rawInput: input || {},
    validation,
    generated,
    disconnected,
    readiness,
    prerequisites,
    toolsInventory: options.toolsInventory || null,
    executionGate: AGENT_INSTALL_EXECUTION
  });
}

async function agentToolsInventoryFor(input, disconnected = false) {
  try {
    const release = String(input?.openshift_version || '').trim();
    const architecture = String(input?.architecture || 'amd64').trim() || 'amd64';
    return await installTools.inventory({ release, disconnected: Boolean(disconnected), targetArchitecture: architecture });
  } catch {
    return null;
  }
}

/**
 * O3: the handoff bundle as files in memory (path -> text). Nothing is written to disk and
 * nothing runs. Credential-containing handoff bundles are disabled (Phase 1 security hardening).
 */
function buildAgentHandoffBundle(body, options = {}) {
  const input = extractAgentInstallerInput(body);
  const disconnected = body?.disconnected === true;
  if (body?.include_secrets === true) {
    return {
      valid: false,
      code: 'credentials-export-disabled',
      errors: [
        'Credential-containing handoff bundles are disabled. Download the credential-free handoff bundle, or use an approved secure export when available.'
      ],
      warnings: []
    };
  }
  const includeSecrets = false;
  const validation = validateAgentInstaller(input, { disconnected, now: options.now });
  if (!validation.valid) {
    return { valid: false, errors: validation.errors, warnings: validation.warnings };
  }
  const real = generateAgentInstallerFiles(input, { disconnected, now: options.now, withholdInstallConfigChecksum: true });
  if (!real.valid) return real;
  const masked = generateAgentInstallerFiles(input, {
    disconnected,
    now: options.now,
    maskSecrets: true,
    withholdInstallConfigChecksum: true
  });
  const handoff = buildAgentInstallHandoff(input, {
    disconnected,
    now: options.now,
    generated: real,
    prerequisites: options.prerequisites,
    toolsInventory: options.toolsInventory || null
  });
  const bundle = buildHandoffBundle({
    handoff,
    generated: real,
    redactedInstallConfig: masked ? masked.installConfig : '',
    config: validation.config,
    includeSecrets,
    now: options.now instanceof Date ? options.now : new Date()
  });
  return { ...bundle, warnings: real.warnings || [] };
}

function exportInstallationBundle(body) {
  if (body?.include_secrets === true) {
    return {
      valid: false,
      code: 'credentials-export-disabled',
      errors: [
        'Credential-containing installation bundles are disabled. Export writes credential-free files only; re-enter the pull secret and SSH key on the install host.'
      ],
      warnings: []
    };
  }
  const input = extractAgentInstallerInput(body);
  const disconnected = body?.disconnected === true;
  const mode = ['existing', 'direct', 'offline'].includes(body.registry_mode)
    ? body.registry_mode
    : 'existing';
  const config = validateAgentInstaller(input, { disconnected }).config;
  const registryUrl = registryUrlFromAgentConfig(config, body.registry_url);
  // Checkpoint A: never write live pull secret / SSH key into the on-disk bundle.
  const generated = generateAgentInstallerFiles(input, {
    disconnected, registryUrl, registryMode: mode, media: body.media, maskSecrets: true
  });
  if (!generated.valid) return generated;
  const artifacts = generated.artifacts;
  // infra.ado's validate_bundle requires imageset-config.yaml. A minor-only release has no
  // executable imageset, so there is nothing honest to put in the bundle (O2.1).
  if (!artifacts.imageset) {
    return {
      valid: false,
      errors: [artifacts.release?.not_executable_reason || 'There is no executable mirror plan, so the bundle was not written. Enter a full release or a highest release to mirror.'],
      warnings: generated.warnings || []
    };
  }
  const manual = buildBundleFieldManual(config, registryUrl, mode);
  const bundleDir = resolveInstallationBundleDir(body.bundle_dir, config.cluster_name);
  // Placeholders only — not usable to install until secrets are re-entered locally.
  writeBundleFile(path.join(bundleDir, 'install-config.yaml'), generated.installConfig, 0o640);
  writeBundleFile(path.join(bundleDir, 'agent-config.yaml'), generated.agentConfig, 0o640);
  writeBundleFile(path.join(bundleDir, 'imageset-config.yaml'), artifacts.imageset, 0o640);
  writeBundleFile(path.join(bundleDir, 'FIELD_MANUAL.md'), manual, 0o640);
  writeBundleFile(path.join(bundleDir, 'TRANSFER.md'), artifacts.transfer, 0o640);
  // Previews only. They are not under manifests/, which the installer copies into the install dir.
  if (artifacts.postInstall.idms) writeBundleFile(path.join(bundleDir, 'post-install', 'idms-preflight-preview.yaml'), artifacts.postInstall.idms, 0o640);
  if (artifacts.postInstall.itms) writeBundleFile(path.join(bundleDir, 'post-install', 'itms-preflight-preview.yaml'), artifacts.postInstall.itms, 0o640);
  Object.entries(generated.additionalManifests || {}).forEach(([rel, content]) => {
    const safeRel = String(rel).split('/').filter(part => part && part !== '.' && part !== '..').join('/');
    if (!safeRel) return;
    writeBundleFile(path.join(bundleDir, 'manifests', safeRel), content, 0o640);
  });
  const credentialDir = path.join(bundleDir, 'credentials');
  fs.mkdirSync(credentialDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(credentialDir, 0o700);
  writeBundleFile(
    path.join(credentialDir, 'README.txt'),
    [
      'Credentials are withheld from Preflight installation bundles.',
      'Do not expect pull-secret.json here.',
      'Re-enter the pull secret and SSH public key on the install host before running openshift-install.',
      'Do not commit credential material to Git.',
      ''
    ].join('\n'),
    0o640
  );
  writeBundleFile(path.join(bundleDir, 'manifest.yaml'), artifacts.manifest, 0o640);
  return {
    valid: true,
    errors: [],
    warnings: [
      ...(generated.warnings || []),
      'Credentials withheld: install-config.yaml uses placeholders; re-enter pull secret and SSH key before installing.'
    ],
    bundle_dir: bundleDir,
    schema_version: 1,
    cluster: config.cluster_name,
    release: artifacts.release.version,
    architecture: artifacts.release.architecture,
    registry_mode: mode,
    credentials: 'withheld',
    command: `ansible-playbook -i localhost, -c local validate-bundle.yml -e ocp_disconnected_install_bundle_dir=${bundleDir}`
  };
}

// O3: one downloadable handoff bundle. Built in memory from the same generate result the
// preview shows. Credential-containing bundles are rejected (Phase 1 security hardening).
// Nothing is written to disk and nothing is started.
app.post('/api/openshift-agent/handoff-bundle', async (req, res) => {
  try {
    const body = req.body || {};
    if (body.include_secrets === true) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(403).json({
        valid: false,
        code: 'credentials-export-disabled',
        errors: [
          'Credential-containing handoff bundles are disabled. Download the credential-free handoff bundle only.'
        ],
        warnings: []
      });
      return;
    }
    const input = extractAgentInstallerInput(body);
    const disconnected = body.disconnected === true;
    const toolsInventory = await agentToolsInventoryFor(input, disconnected);
    const result = buildAgentHandoffBundle(body, {
      prerequisites: await agentInstallerPrerequisites(input.openshift_version, {
        disconnected,
        architecture: input.architecture,
        toolsInventory
      }),
      toolsInventory
    });
    if (!result.valid) {
      res.setHeader('Cache-Control', 'no-store');
      const status = result.code === 'credentials-export-disabled' ? 403 : 400;
      res.status(status).json({
        valid: false,
        code: result.code,
        errors: result.errors,
        warnings: result.warnings || []
      });
      return;
    }
    const cluster = String(result.manifest?.cluster?.name || 'openshift').replace(/[^A-Za-z0-9._-]/g, '-') || 'openshift';
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${cluster}-installation-handoff${result.includeSecrets ? '-with-credentials' : '-no-credentials'}.zip"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Preflight-Credentials', result.includeSecrets ? 'included' : 'withheld');
    res.send(createZip(result.files));
  } catch (err) {
    // The message of an unexpected exception can quote its input (a JSON parse error quotes the
    // text it could not read, and that text may be the pull secret). Say something fixed.
    res.setHeader('Cache-Control', 'no-store');
    res.status(400).json({ valid: false, errors: ['The handoff bundle could not be built from this form. Run Validate and fix what it reports.'], warnings: [] });
  }
});

app.post('/api/openshift-agent/export-bundle', (req, res) => {
  try {
    const result = exportInstallationBundle(req.body || {});
    if (!result.valid) {
      const status = result.code === 'credentials-export-disabled' ? 403 : 400;
      res.setHeader('Cache-Control', 'no-store');
      res.status(status).json(result);
      return;
    }
    append(`Exported credential-free disconnected install bundle to ${result.bundle_dir}\n`);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(result);
  } catch (err) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(400).json({ valid: false, errors: [err.message], warnings: [] });
  }
});

app.get('/api/openshift-agent/run', (_req, res) => {
  res.json(agentInstallJob);
});

app.post('/api/openshift-agent/run', (req, res) => {
  const action = String(req.body?.action || '').trim();
  if (!['image', 'pxe', 'install'].includes(action)) {
    res.status(400).json({ error: 'action must be image, pxe, or install.' });
    return;
  }
  // O1: starting the installer from Preflight is not enabled. The gate is a constant in
  // src/agentInstallChecks.mjs. It is not read from the request, the environment or the UI.
  // Nothing below this line runs: no directory is written and no process starts.
  if (AGENT_INSTALL_EXECUTION.enabled !== true) {
    res.status(409).json({
      ok: false,
      code: 'agent-install-execution-not-enabled',
      error: AGENT_INSTALL_EXECUTION.reason
    });
    return;
  }
  if (agentInstallJob.running || activeRunChild) {
    res.status(409).json({ error: 'An install or bootstrap run is already in progress.' });
    return;
  }

  const input = { ...(req.body || {}) };
  delete input.action;
  const generated = generateAgentInstallerFiles(input);
  if (!generated.valid) {
    res.status(400).json(generated);
    return;
  }

  const dir = writeAgentInstallDir(generated, input.cluster_name);
  latestLog = '';
  latestEvents = '';
  append(`Agent install directory: ${dir}\n`);
  agentInstallJob = { running: true, action, code: null, dir };
  res.status(202).json({ ok: true, action, dir });

  runAgentInstallSequence(action, dir)
    .then(code => {
      agentInstallJob = { running: false, action, code, dir };
    })
    .catch(err => {
      append(`\nAgent install failed: ${err.message}\n`);
      agentInstallJob = { running: false, action, code: 1, dir };
    });
});

function agentRequestOptions(body) {
  return { disconnected: body?.disconnected === true };
}

/**
 * Authoritative installer prerequisites: managed tools inventory (same resolver as
 * Installation Tools / ISO / monitor). Legacy PATH probe is fallback only.
 */
async function agentInstallerPrerequisites(releaseVersion = '', options = {}) {
  const architecture = String(options.architecture || options.targetArchitecture || 'amd64').trim() || 'amd64';
  const disconnected = options.disconnected === true;
  let inventory = options.toolsInventory || null;
  if (!inventory) {
    inventory = await agentToolsInventoryFor(
      { openshift_version: releaseVersion, architecture },
      disconnected
    );
  }
  if (inventory && inventory.ok) {
    return buildInstallerPrerequisitesFromInventory(inventory, {
      installDirWritable: probeInstallDirWritable(),
      releaseVersion: String(releaseVersion || inventory.release || '').trim()
    });
  }
  return buildInstallerPrerequisites({
    installerPath: resolveOpenshiftInstallBin(),
    ocPath: resolveOcBin(),
    installDirWritable: probeInstallDirWritable(),
    releaseVersion
  });
}

app.post('/api/openshift-agent/validate-nodes', (req, res) => {
  // Status for the node rows only. Never needs, reads or returns a credential. The validator runs
  // on the node and network fields only, and the reply keeps just the messages that belong to a
  // node (nodeAttributableErrors): never "Pull secret is required." or other cluster-wide text.
  // Full validation stays on /api/openshift-agent/validate.
  try {
    const picked = pickAgentNodeValidationInput(req.body);
    const validation = validateAgentInstaller(picked, { disconnected: false });
    res.json({ errors: nodeAttributableErrors(validation.errors, picked.nodes) });
  } catch {
    res.status(400).json({ error: 'The node fields could not be checked.' });
  }
});

app.post('/api/openshift-agent/validate', async (req, res) => {
  const options = agentRequestOptions(req.body);
  const validation = validateAgentInstaller(req.body, options);
  const toolsInventory = await agentToolsInventoryFor(validation.config || req.body, options.disconnected);
  const prerequisites = await agentInstallerPrerequisites(validation.config?.openshift_version, {
    ...options,
    architecture: validation.config?.architecture || req.body?.architecture,
    toolsInventory
  });
  const readiness = buildInstallReadiness({
    disconnected: options.disconnected,
    errors: validation.errors,
    warnings: validation.warnings,
    releaseChecks: validation.releaseChecks,
    disconnectedChecks: validation.checks,
    localArtifacts: null,
    prerequisites
  });
  const handoff = buildAgentInstallHandoff(req.body, {
    ...options,
    prerequisites,
    toolsInventory
  });
  res.json({
    valid: validation.valid,
    errors: validation.errors,
    warnings: validation.warnings,
    releaseChecks: validation.releaseChecks || [],
    readiness,
    handoff
  });
});

/**
 * ACM readiness for Install methods B and C (O4.4). Server-authoritative.
 *
 * It takes the form state, copies only the allowlisted fields (src/acmReadinessRequest.mjs), runs
 * every shared validator itself and reads the hub evidence THIS server holds. It makes no outbound
 * request: no hub, no target, no BMC, no registry, no Git. A hub fact is Verified only from a
 * current server-held check (Check hub); otherwise it is Not verified. Nothing in the request can
 * supply a result, an assessment, a finding or an evidence record.
 *
 * Method A answers 200 with `applicable: false`. The Agent `/validate` endpoint is unchanged.
 */
app.post('/api/openshift-agent/acm-readiness', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const picked = pickAcmReadinessRequest(req.body);
  if (!picked.ok) {
    return res.status(400).json({ error: 'Send the form state as a JSON object.' });
  }
  try {
    const connection = resolveHubConnection(picked.source);
    const gitopsNamespace = acmGitopsNamespace(picked.source);
    const hubEvidence = hubEvidenceStore.lookup(
      { apiHost: connection.apiHost, token: connection.token, skipTlsVerify: connection.skipTlsVerify },
      gitopsNamespace
    );
    const readiness = buildAcmReadiness({ source: picked.source, hubEvidence });
    return res.json({ readiness, request: { ignoredFieldCount: picked.ignoredFieldCount } });
  } catch {
    // Fixed text. An exception message can quote a field the person typed.
    return res.status(500).json({ error: 'The ACM readiness could not be calculated.' });
  }
});

/** The identifiers and rules a program may rely on. Static. No form state, no evidence. */
app.get('/api/openshift-agent/acm-readiness/contract', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    contract: {
      ...ACM_READINESS_CONTRACT,
      issueCodes: ACM_ISSUE_CODES.map((entry) => ({ code: entry.code, blocking: entry.blocking === true }))
    },
    evidence: HUB_EVIDENCE_CONTRACT
  });
});

// ---------------------------------------------------------------------------
// O5.1a — OpenShift installation tools (prepare / upload / status / remove)
// Prepares verified binaries only. Does not generate an ISO, install a cluster,
// run oc-mirror, or open the /run execution gate.
// ---------------------------------------------------------------------------
const installTools = createInstallToolsService({ workRoot });
installTools.ready().catch(() => {});

function toolsError(res, result) {
  const status = result.status || 500;
  return res.status(status).json({
    ok: false,
    code: result.code || 'internal-error',
    state: result.state || null,
    message: result.message || 'The operation failed.',
    operationId: result.operationId || null
  });
}

app.get('/api/openshift-agent/tools/contract', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, contract: installTools.contract() });
});

app.get('/api/openshift-agent/tools/storage', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const result = await installTools.storageInfo();
    if (!result.ok) return toolsError(res, result);
    return res.json(result);
  } catch {
    return toolsError(res, { code: 'internal-error', status: 500, message: 'Storage information is unavailable.' });
  }
});

app.post('/api/openshift-agent/tools/inventory', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const result = await installTools.inventory({
      release: String(body.release || '').trim(),
      disconnected: body.disconnected === true,
      targetArchitecture: String(body.targetArchitecture || body.architecture || 'amd64').trim() || 'amd64'
    });
    return res.json(result);
  } catch {
    return toolsError(res, { code: 'internal-error', status: 500, message: 'The tool inventory could not be calculated.' });
  }
});

app.post('/api/openshift-agent/tools/downloads', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (body.disconnected === true) {
    return toolsError(res, {
      code: 'disconnected-mode',
      status: 409,
      message: 'This installation is Disconnected, so Preflight makes no outside request. Upload the archive instead.'
    });
  }
  const result = installTools.downloadsFor({
    release: String(body.release || '').trim(),
    platform: String(body.platform || 'linux-amd64').trim() || 'linux-amd64'
  });
  if (!result.ok) return toolsError(res, result);
  return res.json(result);
});

app.get('/api/openshift-agent/tools/operations/:id', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const op = installTools.getOperation(String(req.params.id || ''));
  if (!op) return toolsError(res, { code: 'not-found', status: 404, message: 'Preflight holds no such prepared tool.' });
  return res.json({
    ok: true,
    operation: {
      id: op.id,
      tool: op.tool,
      phase: op.phase,
      progress: op.progress,
      startedAt: op.startedAt,
      finishedAt: op.finishedAtIso || null,
      result: op.result,
      error: op.error
    }
  });
});

app.post('/api/openshift-agent/tools/prepare', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const tool = String(body.tool || '').trim();
  const release = String(body.release || '').trim();
  if (!isToolId(tool)) return toolsError(res, { code: 'unknown-tool', status: 400, message: 'That is not a tool Preflight manages.' });
  if (releaseKind(release) !== 'exact') {
    return toolsError(res, {
      code: 'release-not-exact',
      status: 400,
      message: 'Choose a full release such as 4.22.24. Preflight does not choose a patch release for you.'
    });
  }
  try {
    const result = await installTools.prepareConnected({
      tool,
      release,
      disconnected: body.disconnected === true
    });
    if (!result.ok) return toolsError(res, result);
    return res.json(result);
  } catch {
    return toolsError(res, { code: 'internal-error', status: 500, message: 'The operation failed unexpectedly. Nothing was kept.' });
  }
});

app.post('/api/openshift-agent/tools/upload', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const contentType = String(req.headers['content-type'] || '');
  if (!contentType.includes('multipart/form-data')) {
    return toolsError(res, { code: 'invalid-request', status: 400, message: 'Send the archive as multipart form data.' });
  }
  // Peek tool from a query hint only to size the limit; the multipart fields are authoritative.
  const hintTool = String(req.query.tool || 'openshift-install');
  const maxArchiveBytes = (isToolId(hintTool) ? TOOLS[hintTool].archive.maxArchiveBytes : TOOLS['openshift-install'].archive.maxArchiveBytes);
  const tmpName = `upload-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const tmpDir = require('path').join(installTools.roots.managedRoot, 'tmp', tmpName);
  const fsSync = require('fs');
  fsSync.mkdirSync(tmpDir, { recursive: true, mode: 0o750 });
  const archivePath = require('path').join(tmpDir, 'archive.tar.gz');
  try {
    const parsed = await readToolsMultipart(req, { archivePath, maxArchiveBytes });
    if (!parsed.ok) {
      try { fsSync.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
      const errInfo = require('./src/installToolsCatalog.mjs').describeError(parsed.code);
      return toolsError(res, { code: parsed.code, status: errInfo.status, state: errInfo.state, message: errInfo.message });
    }
    const result = await installTools.uploadArchive({
      tool: String(parsed.tool || '').trim(),
      release: String(parsed.release || '').trim(),
      disconnected: parsed.disconnected !== false,
      archiveStream: fsSync.createReadStream(archivePath),
      archiveBytes: parsed.archiveBytes,
      fileName: parsed.fileName,
      manifestText: parsed.manifestText || '',
      signatureBytes: parsed.signatureBytes
    });
    try { fsSync.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    if (!result.ok) return toolsError(res, result);
    return res.json(result);
  } catch {
    try { fsSync.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    return toolsError(res, { code: 'internal-error', status: 500, message: 'The operation failed unexpectedly. Nothing was kept.' });
  }
});

app.post('/api/openshift-agent/tools/remove', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  try {
    const result = await installTools.remove({
      tool: String(body.tool || '').trim(),
      release: String(body.release || '').trim()
    });
    if (!result.ok) return toolsError(res, result);
    return res.json(result);
  } catch {
    return toolsError(res, { code: 'internal-error', status: 500, message: 'The managed tool could not be removed.' });
  }
});

app.post('/api/openshift-agent/tools/clear-temporary', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const result = await installTools.clearTemporary();
    if (!result.ok) return toolsError(res, result);
    return res.json(result);
  } catch {
    return toolsError(res, { code: 'internal-error', status: 500, message: 'Temporary tools could not be cleared.' });
  }
});

// ---------------------------------------------------------------------------
// O5.1b — Agent ISO generation (narrow). Uses a verified managed installer.
// Does NOT open the full /api/openshift-agent/run execution gate.
// ---------------------------------------------------------------------------
const { execFile } = require('child_process');
const { buildInstallHistoryStart, buildInstallHistoryFinish } = require('./src/installOpenShiftHistory.mjs');
const installIso = createInstallIsoService({
  workRoot,
  toolsRoots: installTools.roots,
  validateFn: (input, options) => validateAgentInstaller(input, options),
  generateFn: (input, options) => generateAgentInstallerFiles(input, options),
  reserveBytes: Number(process.env.PREFLIGHT_ISO_RESERVE_BYTES) || undefined,
  peakWorkingBytes: Number(process.env.PREFLIGHT_ISO_PEAK_BYTES) || undefined,
  maxIsoBytes: Number(process.env.PREFLIGHT_ISO_MAX_BYTES) || undefined,
  timeoutMs: Number(process.env.PREFLIGHT_ISO_TIMEOUT_MS) || undefined,
  installerPath: process.env.PREFLIGHT_ISO_INSTALLER_PATH || undefined,
  installerVersion: process.env.PREFLIGHT_ISO_INSTALLER_VERSION || undefined,
  monitorTimeoutMs: Number(process.env.PREFLIGHT_ISO_MONITOR_TIMEOUT_MS) || undefined,
  onHistoryEvent: (event) => {
    // Shared Run History gets sanitized install metadata/logs only — never kubeconfig/secrets.
    ensureHistoryRoot().then((root) => getHistoryStore().then((h) => {
      if (event?.type === 'start') {
        const snap = buildInstallHistoryStart(event);
        h.historyStartRun(root, snap);
        return;
      }
      if (event?.type === 'finish' || event?.type === 'monitor-complete') {
        const finish = buildInstallHistoryFinish(event);
        h.historyFinishRun(root, event.installationId || finish.result?.installationId, finish);
      }
    })).catch(() => { /* best-effort */ });
  },
  ocExecFn: (args, { kubeconfig }) => new Promise((resolve) => {
    const ocBin = resolveOcBin() || '/usr/bin/oc';
    execFile(ocBin, args, {
      env: { ...process.env, KUBECONFIG: kubeconfig, LANG: 'C.UTF-8' },
      timeout: 60000,
      maxBuffer: 2 * 1024 * 1024
    }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        code: err && err.code != null ? err.code : 0,
        stdout: String(stdout || ''),
        stderr: String(stderr || '')
      });
    });
  })
});
installIso.ready().catch(() => {});

const authBundleService = createAuthBundleService({
  credentialProtectionService,
  installIsoService: installIso,
  eventFn: (entry) => {
    // Sanitized security audit only — never passwords, hashes, or file contents.
    const parts = [
      '[credential-protection]',
      String(entry?.event || 'event'),
      entry?.installationId ? `installationId=${entry.installationId}` : '',
      entry?.reason ? `reason=${entry.reason}` : '',
      entry?.authorization ? `authorization=${entry.authorization}` : '',
      entry?.bytes != null ? `bytes=${entry.bytes}` : '',
      entry?.fileName ? `fileName=${entry.fileName}` : ''
    ].filter(Boolean);
    event(parts.join(' '));
  }
});

function isoHttpStatus(code) {
  if (code === 'configuration-invalid' || code === 'release-not-exact' || code === 'media-unsupported') return 400;
  if (code === 'configuration-stale') return 409;
  if (code === 'operation-in-progress') return 409;
  if (code === 'installation-not-found') return 404;
  if (code === 'iso-not-ready') return 409;
  if (code === 'insufficient-storage' || code === 'installer-unavailable' || code === 'installer-incompatible'
    || code === 'disconnected-missing-tools' || code === 'oc-unavailable') return 409;
  return 400;
}

function isoError(res, result) {
  const code = result?.code || 'internal-error';
  return res.status(isoHttpStatus(code)).json(result);
}

function agentIsoInput(body) {
  const raw = extractAgentInstallerInput(body && typeof body === 'object' ? body : {});
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  // API-only fields must not participate in the configuration fingerprint.
  const copy = { ...raw };
  delete copy.fingerprint;
  delete copy.media;
  delete copy.include_secrets;
  delete copy.action;
  return copy;
}

// O5.3 — Node connectivity check (ICMP diagnostic). Independent of ISO/PXE jobs.
// PREFLIGHT_CONNECTIVITY_STUB=1 (focused e2e) injects deterministic ping results — never a live sweep.
const nodeConnectivity = createNodeConnectivityService(
  process.env.PREFLIGHT_CONNECTIVITY_STUB === '1'
    ? {
      probePing: async () => ({ status: 'reachable', capability: 'ok', latencyMs: 1 }),
      pingOne: async (ip) => {
        const host = String(ip || '');
        const unreachable = host.endsWith('.14') || host.endsWith('.18');
        return {
          status: unreachable ? 'unreachable' : 'reachable',
          capability: 'ok',
          latencyMs: unreachable ? null : 4,
          detail: unreachable ? 'Stub: no reply' : null
        };
      }
    }
    : {}
);

function agentConnectivityConfig(body = {}) {
  if (body.agent_installer && typeof body.agent_installer === 'object') return body.agent_installer;
  return body;
}

app.post('/api/openshift-agent/connectivity/targets', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const preview = await nodeConnectivity.previewTargets(agentConnectivityConfig(req.body || {}));
    return res.json(preview);
  } catch {
    return res.status(500).json({
      ok: false,
      code: 'internal-error',
      message: 'Node connectivity targets could not be prepared.'
    });
  }
});

app.post('/api/openshift-agent/connectivity/check', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  try {
    const result = await nodeConnectivity.startCheck({
      config: agentConnectivityConfig(body),
      mode: body.mode,
      start: body.start,
      end: body.end
    });
    if (!result.ok) {
      if (result.retryAfterMs) {
        res.setHeader('Retry-After', String(Math.ceil(Number(result.retryAfterMs) / 1000) || 1));
      }
      return res.status(result.status || 400).json(result);
    }
    // 202 when still running; 200 when immediately finished (e.g. ICMP unavailable).
    const running = result.operation?.status === 'running';
    return res.status(running ? 202 : 200).json(result);
  } catch {
    return res.status(500).json({
      ok: false,
      code: 'internal-error',
      message: 'Node connectivity check could not start.'
    });
  }
});

app.get('/api/openshift-agent/connectivity/operations/:id', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const operation = nodeConnectivity.getOperation(String(req.params.id || ''));
  if (!operation) {
    return res.status(404).json({ ok: false, code: 'not-found', message: 'No such connectivity check.' });
  }
  return res.json({ ok: true, operation });
});

app.post('/api/openshift-agent/connectivity/cancel/:id', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const result = nodeConnectivity.cancelCheck(String(req.params.id || ''));
  if (!result.ok) {
    return res.status(result.status || 404).json(result);
  }
  return res.json(result);
});

app.get('/api/openshift-agent/iso/contract', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, contract: installIso.contract() });
});

app.post('/api/openshift-agent/iso/fingerprint', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const input = agentIsoInput(req.body || {});
    const fingerprint = configurationFingerprint(input);
    return res.json({ ok: true, fingerprint });
  } catch {
    return res.status(400).json({ ok: false, code: 'configuration-invalid', message: 'The configuration fingerprint could not be calculated.' });
  }
});

app.post('/api/openshift-agent/iso/assess', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const result = await installIso.assess({
      input: agentIsoInput(body),
      disconnected: body.disconnected === true,
      media: String(body.media || 'iso').trim() || 'iso',
      fingerprint: String(body.fingerprint || '').trim()
    });
    if (!result.ok) return isoError(res, result);
    return res.json(result);
  } catch {
    return res.status(500).json({ ok: false, code: 'internal-error', message: 'ISO readiness could not be assessed.' });
  }
});

app.post('/api/openshift-agent/iso/generate', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    let cpGate;
    try {
      cpGate = await credentialProtectionService.requireBoundForCredentialProducingInstall();
    } catch {
      return res.status(503).json({
        ok: false,
        code: 'credential-protection-corrupt',
        message: 'Credential protection is unavailable. Configure or repair it under Installation Security in the Install OpenShift Quick Action before generating installation media.'
      });
    }
    if (!cpGate.ok) {
      return res.status(cpGate.code === 'credential-protection-corrupt' ? 503 : 409).json({
        ok: false,
        code: cpGate.code,
        message: cpGate.message
          || 'Configure credential protection under Installation Security in the Install OpenShift Quick Action before generating installation media.'
      });
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const result = await installIso.startGenerate({
      input: agentIsoInput(body),
      disconnected: body.disconnected === true,
      media: String(body.media || 'iso').trim() || 'iso',
      fingerprint: String(body.fingerprint || '').trim()
    });
    if (!result.ok) return isoError(res, result);
    return res.status(202).json(result);
  } catch {
    return res.status(500).json({ ok: false, code: 'internal-error', message: 'ISO generation could not be started.' });
  }
});

app.get('/api/openshift-agent/iso/status/:id', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const result = await installIso.getStatus(String(req.params.id || ''));
    if (!result.ok) return isoError(res, result);
    return res.json(result);
  } catch {
    return res.status(500).json({ ok: false, code: 'internal-error', message: 'Installation status is unavailable.' });
  }
});

app.get('/api/openshift-agent/iso/:id/logs', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const result = await installIso.getConsoleLogs(String(req.params.id || ''), {
      cursor: String(req.query.cursor || ''),
      maxBytes: req.query.maxBytes ? Number(req.query.maxBytes) : undefined
    });
    if (!result.ok) return isoError(res, result);
    return res.json(result);
  } catch {
    return res.status(500).json({ ok: false, code: 'internal-error', message: 'Installation logs are unavailable.' });
  }
});

app.get('/api/openshift-agent/iso/:id/logs/download', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    const result = await installIso.openConsoleLogStream(String(req.params.id || ''));
    if (!result.ok) return isoError(res, result);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${String(result.fileName).replace(/"/g, '')}"`);
    res.setHeader('Content-Length', String(result.bytes || 0));
    return res.send(result.content || '');
  } catch {
    if (!res.headersSent) {
      return res.status(500).json({ ok: false, code: 'internal-error', message: 'Installation logs could not be downloaded.' });
    }
  }
});

app.post('/api/openshift-agent/iso/cancel/:id', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const result = await installIso.cancel(String(req.params.id || ''));
    if (!result.ok) return isoError(res, result);
    return res.json(result);
  } catch {
    return res.status(500).json({ ok: false, code: 'internal-error', message: 'Cancellation failed.' });
  }
});

app.get('/api/openshift-agent/iso/download/:id', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    const result = await installIso.openIsoStream(String(req.params.id || ''));
    if (!result.ok) return isoError(res, result);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${String(result.fileName).replace(/"/g, '')}"`);
    res.setHeader('Content-Length', String(result.bytes));
    if (result.sha256) res.setHeader('X-Preflight-Iso-Sha256', result.sha256);
    const stream = require('fs').createReadStream(result.filePath);
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).json({ ok: false, code: 'iso-missing', message: 'The ISO could not be read.' });
      else res.destroy();
    });
    stream.pipe(res);
  } catch {
    if (!res.headersSent) {
      return res.status(500).json({ ok: false, code: 'internal-error', message: 'The ISO could not be downloaded.' });
    }
  }
});

app.get('/api/openshift-agent/iso/:id/pxe/archive', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    const result = await installIso.openPxeArchiveStream(String(req.params.id || ''));
    if (!result.ok) return isoError(res, result);
    res.setHeader('Content-Type', result.contentType || 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${String(result.fileName).replace(/"/g, '')}"`);
    res.setHeader('Content-Length', String(result.bytes));
    if (result.sha256) res.setHeader('X-Preflight-Pxe-Sha256', result.sha256);
    require('fs').createReadStream(result.filePath).pipe(res);
  } catch {
    if (!res.headersSent) {
      return res.status(500).json({ ok: false, code: 'internal-error', message: 'The PXE archive could not be downloaded.' });
    }
  }
});

app.get('/api/openshift-agent/iso/:id/pxe/:file', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    const result = await installIso.openPxeFileStream(String(req.params.id || ''), String(req.params.file || ''));
    if (!result.ok) return isoError(res, result);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${String(result.fileName).replace(/"/g, '')}"`);
    res.setHeader('Content-Length', String(result.bytes));
    if (result.sha256) res.setHeader('X-Preflight-Pxe-Sha256', result.sha256);
    require('fs').createReadStream(result.filePath).pipe(res);
  } catch {
    if (!res.headersSent) {
      return res.status(500).json({ ok: false, code: 'internal-error', message: 'The PXE file could not be downloaded.' });
    }
  }
});

app.post('/api/openshift-agent/iso/cleanup/:id', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const result = await installIso.cleanup(String(req.params.id || ''));
    if (!result.ok) return isoError(res, result);
    return res.json(result);
  } catch {
    return res.status(500).json({ ok: false, code: 'internal-error', message: 'The installation workspace could not be removed.' });
  }
});

app.post('/api/openshift-agent/iso/:id/monitor/start', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const result = await installIso.startMonitor(String(req.params.id || ''), {
      resume: body.resume === true
    });
    if (!result.ok) return isoError(res, result);
    return res.status(202).json(result);
  } catch {
    return res.status(500).json({ ok: false, code: 'internal-error', message: 'Monitoring could not be started.' });
  }
});

app.post('/api/openshift-agent/iso/:id/monitor/stop', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const result = await installIso.stopMonitor(String(req.params.id || ''));
    if (!result.ok) return isoError(res, result);
    return res.json(result);
  } catch {
    return res.status(500).json({ ok: false, code: 'internal-error', message: 'Monitoring could not be stopped.' });
  }
});

app.post('/api/openshift-agent/iso/:id/verify', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const result = await installIso.verifyCluster(String(req.params.id || ''));
    if (!result.ok) return isoError(res, result);
    return res.json(result);
  } catch {
    return res.status(500).json({ ok: false, code: 'internal-error', message: 'Cluster verification failed.' });
  }
});

app.post('/api/openshift-agent/iso/:id/auth-bundle', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const password = body.password ?? body.vault_password;
    // Bound JSON body already limited globally; reject absurd password lengths early.
    if (typeof password === 'string' && password.length > 256) {
      return res.status(400).json({
        ok: false,
        code: 'password-too-long',
        error: authBundleService.publicError('invalid-password')
      });
    }
    const result = await authBundleService.createBundle(req, {
      installationId: String(req.params.id || ''),
      password
    });
    if (!result.ok) {
      const status = result.code === 'rate-limited'
        ? 429
        : result.code === 'insecure-transport' || result.code === 'origin-rejected'
          ? 403
          : result.code === 'invalid-password'
            ? 401
            : result.code === 'installation-not-found'
              ? 404
              : result.code === 'historical-not-adopted'
                || result.code === 'credential-protection-required'
                || result.code === 'unbound'
                || result.code === 'monitor-active'
                || result.code === 'verify-running'
                || result.code === 'auth-artifacts-removed'
                ? 409
                : result.code === 'credential-protection-corrupt'
                  ? 503
                  : 400;
      if (result.code === 'rate-limited' && result.retryAfterSec) {
        res.setHeader('Retry-After', String(result.retryAfterSec));
      }
      return res.status(status).json({
        ok: false,
        code: result.code,
        error: authBundleService.publicError(result.code)
      });
    }
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${result.fileName.replace(/"/g, '')}"`
    );
    res.setHeader('Content-Length', String(result.bytes));
    // Mark delivery only after the HTTP response fully completes (res 'finish').
    // Interrupted/aborted responses must not become removal evidence. Still not proof
    // the browser saved or decrypted the archive — operator ack remains required.
    let responseCompleted = false;
    await new Promise((resolve) => {
      const onFinish = () => {
        responseCompleted = true;
        cleanup();
        resolve();
      };
      const onClose = () => {
        // 'close' without 'finish' => interrupted; do not mark delivery.
        cleanup();
        resolve();
      };
      const cleanup = () => {
        res.off('finish', onFinish);
        res.off('close', onClose);
      };
      res.once('finish', onFinish);
      res.once('close', onClose);
      res.status(200).end(result.zipBuffer);
    });
    if (responseCompleted) {
      try {
        await installIso.markAuthBundleDelivered(result.installationId);
      } catch {
        /* removal still requires a successful mark */
      }
      event(`[credential-protection] auth-bundle-response-complete installationId=${result.installationId} bytes=${result.bytes}`);
    } else {
      event(`[credential-protection] auth-bundle-response-interrupted installationId=${result.installationId}`);
    }
    return;
  } catch {
    return res.status(500).json({
      ok: false,
      code: 'archive-failed',
      error: authBundleService.publicError('archive-failed')
    });
  }
});

app.post('/api/openshift-agent/iso/:id/auth-bundle/remove', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const password = body.password ?? body.vault_password;
    if (typeof password === 'string' && password.length > 256) {
      return res.status(400).json({
        ok: false,
        code: 'password-too-long',
        error: authBundleService.publicError('invalid-password')
      });
    }
    const confirmed = body.confirmed === true;
    const acknowledged = body.acknowledged === true
      || body.archiveSavedAndDecrypted === true;
    const result = await authBundleService.removeBundle(req, {
      installationId: String(req.params.id || ''),
      password,
      confirmed,
      acknowledged
    });
    if (!result.ok) {
      const status = result.code === 'rate-limited'
        ? 429
        : result.code === 'insecure-transport' || result.code === 'origin-rejected'
          ? 403
          : result.code === 'invalid-password'
            ? 401
            : result.code === 'installation-not-found'
              ? 404
              : result.code === 'historical-not-adopted'
                || result.code === 'credential-protection-required'
                || result.code === 'unbound'
                || result.code === 'monitor-active'
                || result.code === 'verify-running'
                || result.code === 'install-active'
                || result.code === 'auth-bundle-not-delivered'
                || result.code === 'cleanup-in-progress'
                || result.code === 'confirmation-required'
                || result.code === 'auth-artifacts-removed'
                ? 409
                : result.code === 'credential-protection-corrupt'
                  ? 503
                  : result.code === 'partial-deletion' || result.code === 'metadata-write-failed'
                    ? 500
                    : 400;
      if (result.code === 'rate-limited' && result.retryAfterSec) {
        res.setHeader('Retry-After', String(result.retryAfterSec));
      }
      return res.status(status).json({
        ok: false,
        code: result.code,
        error: authBundleService.publicError(result.code),
        reportedExtraCredentialArtifacts: result.reportedExtraCredentialArtifacts || undefined
      });
    }
    event(`[credential-protection] auth-bundle-removed installationId=${result.installationId}`);
    return res.status(200).json({
      ok: true,
      installationId: result.installationId,
      credentialsRemoved: true,
      alreadyRemoved: Boolean(result.alreadyRemoved),
      removedPaths: result.removedPaths || [],
      reportedExtraCredentialArtifacts: result.reportedExtraCredentialArtifacts || [],
      credentialLifecycle: result.credentialLifecycle || null
    });
  } catch {
    return res.status(500).json({
      ok: false,
      code: 'cleanup-failed',
      error: authBundleService.publicError('cleanup-failed')
    });
  }
});

app.get('/api/openshift-agent/iso/:id/artifact/:kind', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Phase 1: plaintext authentication downloads retired. Internal verify still reads auth/ on disk.
  const kind = String(req.params.kind || '');
  if (kind === 'kubeconfig' || kind === 'kubeadmin-password') {
    return res.status(410).json({
      ok: false,
      code: 'plaintext-auth-download-removed',
      message: 'Plaintext authentication artifact downloads were removed. Use an approved secure authentication bundle when available.'
    });
  }
  return res.status(404).json({
    ok: false,
    code: 'unauthorized',
    message: 'That installation artifact is not available for this request.'
  });
});

app.get('/api/openshift-agent/iso/installations', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    return res.json(await installIso.listInstallations());
  } catch {
    return res.status(500).json({ ok: false, code: 'internal-error', message: 'Installations could not be listed.' });
  }
});



// Read-only: reports what this pod has for the installer. Nothing is started or written.
// The OpenShift release catalog. GET returns the one bundled with this build: it needs no network,
// carries its own updatedAt date and is what a disconnected install uses. The form also bundles
// the same data, so this route is for scripts and tests.
app.get('/api/openshift-releases/catalog', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const catalog = getBundledCatalog();
  res.json({
    catalog,
    choices: releaseChoices({ catalog, now: new Date() }),
    validatedMinors: VALIDATED_MINORS
  });
});

// Optional refresh, for connected environments. Reads the two fixed Red Hat sources (GET only,
// no credential, no body used, no URL taken from the request) and returns the catalog. It does not
// store it and does not change which releases Preflight has validated. Any failure is a normal
// reply with ok:false so the form keeps the bundled catalog and says so.
let releaseRefreshInFlight = null;
app.post('/api/openshift-releases/refresh', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!releaseRefreshInFlight) {
    releaseRefreshInFlight = refreshReleaseCatalog({ base: getBundledCatalog() })
      .catch(() => ({ ok: false, catalog: null, warnings: [], error: 'The release refresh failed unexpectedly.' }))
      .finally(() => { releaseRefreshInFlight = null; });
  }
  const result = await releaseRefreshInFlight;
  if (!result.ok) {
    res.json({ ok: false, error: result.error, warnings: result.warnings, bundledUpdatedAt: getBundledCatalog().updatedAt });
    return;
  }
  res.json({
    ok: true,
    catalog: result.catalog,
    choices: releaseChoices({ catalog: result.catalog, now: new Date() }),
    warnings: result.warnings,
    validatedMinors: VALIDATED_MINORS
  });
});

// Method-specific release compatibility (O4.2). Pure and offline: it reads data bundled in this
// build and the query string, nothing else. The hub fields are optional and independent of the
// selected release. A refreshed release catalog does not change any answer here.
app.get('/api/openshift-releases/compatibility', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const field = (value) => String(Array.isArray(value) ? value[0] : (value ?? '')).trim().slice(0, 64);
  const assessment = assessMethodCompatibility({
    method: field(req.query.method),
    release: field(req.query.release),
    hub: {
      openshift: field(req.query.hub_openshift),
      acm: field(req.query.hub_acm),
      mce: field(req.query.hub_mce),
      gitops: field(req.query.hub_gitops)
    },
    disconnected: field(req.query.disconnected) === 'true'
  });
  res.json({ assessment, contract: COMPATIBILITY_CONTRACT });
});

async function respondInstallerPrerequisites(req, res) {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const release = String(body.release || body.openshift_version || req.query.release || '').trim();
  const architecture = String(
    body.architecture || body.targetArchitecture || req.query.architecture || 'amd64'
  ).trim() || 'amd64';
  const disconnected = body.disconnected === true || String(req.query.disconnected || '') === 'true';
  const prerequisites = await agentInstallerPrerequisites(release, { architecture, disconnected });
  res.json({
    ...prerequisites,
    executionEnabled: AGENT_INSTALL_EXECUTION.enabled,
    executionReason: AGENT_INSTALL_EXECUTION.reason
  });
}

app.get('/api/openshift-agent/prerequisites', async (req, res) => {
  try {
    await respondInstallerPrerequisites(req, res);
  } catch {
    res.status(500).json({ ok: false, message: 'Installer prerequisites could not be calculated.' });
  }
});

app.post('/api/openshift-agent/prerequisites', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    await respondInstallerPrerequisites(req, res);
  } catch {
    res.status(500).json({ ok: false, message: 'Installer prerequisites could not be calculated.' });
  }
});

// Checkpoint A: HTTP generate always withholds pull secret / SSH / trust bundle.
// Internal ISO generation still calls generateAgentInstallerFiles with live secrets.
app.post('/api/openshift-agent/generate', async (req, res) => {
  const options = agentRequestOptions(req.body);
  const result = generateAgentInstallerFiles(req.body, {
    ...options,
    maskSecrets: true
  });
  if (result.valid) {
    const toolsInventory = await agentToolsInventoryFor(result.config || req.body, options.disconnected);
    const prerequisites = await agentInstallerPrerequisites(req.body?.openshift_version, {
      ...options,
      architecture: result.config?.architecture || req.body?.architecture,
      toolsInventory
    });
    result.readiness = buildInstallReadiness({
      disconnected: options.disconnected,
      errors: [],
      warnings: result.warnings,
      releaseChecks: result.releaseChecks,
      disconnectedChecks: result.checks,
      localArtifacts: true,
      prerequisites
    });
    result.handoff = buildAgentInstallHandoff(req.body, {
      ...options,
      generated: result,
      prerequisites,
      toolsInventory
    });
  }
  res.status(result.valid ? 200 : 400).json(result);
});

// Checkpoint A: plaintext agent ZIP (live pull secret + SSH key) is retired.
app.post('/api/openshift-agent/download', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(410).json({
    valid: false,
    code: 'plaintext-agent-download-retired',
    errors: [
      'The plaintext agent config download is retired. Use POST /api/openshift-agent/download-sanitized for a shareable ZIP, or generate configs in the Installation Console.'
    ],
    warnings: []
  });
});

app.post('/api/openshift-agent/download-sanitized', (req, res) => {
  const result = generateSanitizedAgentInstallerFiles(req.body, agentRequestOptions(req.body));
  if (!result.valid) {
    res.status(400).json(result);
    return;
  }

  const zip = createZip({
    'README-SANITIZED.txt': result.readme,
    'install-config.yaml': result.installConfig,
    'agent-config.yaml': result.agentConfig,
    ...(result.additionalManifests || {})
  });

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader(
    'Content-Disposition',
    'attachment; filename="openshift-agent-configs-sanitized.zip"'
  );
  res.send(zip);
});

app.post('/api/openshift-agent/sanitize-profile', (req, res) => {
  const validation = validateAgentInstaller(req.body || {});
  if (!validation.valid) {
    const { config: _config, ...failure } = validation;
    res.status(400).json(failure);
    return;
  }

  const sanitized = sanitizeAgentInstallerConfig(validation.config);
  const name = String(
    sanitized.profile_name || sanitized.cluster_name || 'example-cluster'
  ).trim() || 'example-cluster';

  res.json({
    valid: true,
    errors: [],
    warnings: [
      'Sanitized profile redacts customer hostnames, IPs, MACs, secrets, certs, and tokens.'
    ],
    profile: {
      kind: 'ado-agent-installer-profile',
      version: 1,
      sanitized: true,
      name: `${name}-sanitized`,
      exported_at: new Date().toISOString(),
      config: {
        ...sanitized,
        profile_name: `${name}-sanitized`
      }
    }
  });
});

app.post('/api/airgap-architect/map', async (req, res) => {
  try {
    const result = await mapAirgapArchitectHandoff(req.body || {});
    res.status(200).json(result);
  } catch (err) {
    // Neither the log nor the response quotes the request: it can hold credentials.
    event(`Airgap Architect map failed: ${safeErrorText(err)}`);
    res.status(500).json(airgapMapFailureResponse());
  }
});

/**
 * AG1 — Architect Connect/Discover (config only; no network probe).
 * Backend URL comes from AIRGAP_ARCHITECT_URL. UI URL from AIRGAP_ARCHITECT_UI_URL.
 * Browser cannot supply an arbitrary outbound probe target.
 */
app.get('/api/airgap-architect/config', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json(architectConfigResponse(process.env));
});

/**
 * AG1 — explicit Test Connection. Probes only /api/health, /api/ready, /api/build-info
 * against the infrastructure-configured backend. No mirroring endpoints. No credentials.
 */
app.post('/api/airgap-architect/discover', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const result = await discoverAirgapArchitect({ env: process.env });
    const origin = result.backendOrigin || 'unset';
    event(`Airgap Architect discover @ ${origin}: ${result.status}`);
    const httpStatus = result.status === AIRGAP_DISCOVER_STATUS.NOT_CONFIGURED
      ? 200
      : (result.ok ? 200 : (
        result.status === AIRGAP_DISCOVER_STATUS.AUTH_REQUIRED ? 401 : 200
      ));
    // Always return the shaped payload (even on auth/unreachable) so the UI can show status.
    return res.status(httpStatus).json(result);
  } catch (err) {
    event(`Airgap Architect discover failed: ${safeErrorText(err)}`);
    return res.status(502).json({
      ok: false,
      status: AIRGAP_DISCOVER_STATUS.UNREACHABLE,
      statusLabel: 'Unreachable',
      message: 'Architect discovery failed.',
      installationReady: false,
      mirroringVerified: false,
      legacyGenerateUsed: false
    });
  }
});

app.post('/api/aap-ping', async (req, res) => {
  try {
    const data = req.body || {};
    const result = await pingAapController(data);
    res.status(200).json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

/**
 * Read-only Contoller execution-environment check (Platform Configuration → AAP Resources).
 * Never creates EEs, never pushes Hub images, never substitutes a different EE name.
 */
app.post('/api/aap/execution-environment/check', async (req, res) => {
  try {
    const aap = req.body?.aap && typeof req.body.aap === 'object' ? req.body.aap : (req.body || {});
    const result = await checkAapExecutionEnvironment(aap);
    const hostSafe = String(aap?.hostname || '').replace(/\/+$/, '');
    const eeSafe = String(aap?.execution_environment || '').trim();
    event(
      `AAP EE check @ ${hostSafe || '(no-host)'}: ${result.ok ? 'ok' : result.code || 'failed'}`
      + (eeSafe ? ` name=${eeSafe}` : '')
    );
    return res.status(200).json(result);
  } catch (err) {
    return res.status(400).json({
      ok: false,
      code: EE_CHECK_CODE.unreachable,
      error: String(err?.message || 'Execution environment check failed.'),
      available: []
    });
  }
});

/**
 * Automated AAP OAuth token acquisition (explicit user approval required in UI).
 * Reuses a valid existing token; mints via gateway (2.5+) or Contoller (2.4) APIs;
 * validates against Contoller. Never called from form load or ordinary ping.
 */
app.post('/api/aap/oauth-token', async (req, res) => {
  try {
    const aap = req.body?.aap && typeof req.body.aap === 'object' ? req.body.aap : (req.body || {});
    const result = await acquireAapOauthToken({
      hostname: aap.hostname,
      username: aap.admin_username,
      password: aap.admin_password,
      skipTls: aap.skip_tls_verify === true,
      version: aap.version || '',
      existingToken: aap.oauth_token || ''
    });
    if (!result.ok) {
      return res.status(400).json({
        ok: false,
        error: result.error || 'OAuth token acquisition failed',
        preserveExisting: true
      });
    }
    // Never log the token value.
    event(`AAP OAuth token ${result.reused ? 'revalidated' : 'minted'} for ${String(aap.hostname || '').replace(/\/+$/, '')}`);
    return res.status(200).json({
      ok: true,
      token: result.token,
      reused: result.reused === true,
      minted: result.minted === true,
      validated: result.validated === true,
      message: result.message || ''
    });
  } catch (err) {
    return res.status(400).json({
      ok: false,
      error: err.message || 'OAuth token acquisition failed',
      preserveExisting: true
    });
  }
});

/**
 * Verify General OAuth against a protected Galaxy endpoint for same-instance Hub.
 * UI-only hint; execution re-resolves inheritance from hostnames and does not trust
 * a client-supplied compatibility flag alone.
 */
app.post('/api/aap/galaxy-token-compat', async (req, res) => {
  try {
    const aap = req.body?.aap && typeof req.body.aap === 'object' ? req.body.aap : (req.body || {});
    const result = await verifyGalaxyOauthCompatibility({
      hostname: aap.hostname,
      hubHostname: aap.hub_hostname || '',
      token: aap.oauth_token || '',
      skipTls: aap.skip_tls_verify === true || aap.ignore_galaxy_cert === true,
      aap
    });
    if (!result.ok) {
      return res.status(400).json({
        ok: false,
        compatible: false,
        inheritEligible: result.inheritEligible === true,
        error: result.error || 'Galaxy compatibility check failed'
      });
    }
    return res.status(200).json({
      ok: true,
      compatible: true,
      inheritEligible: true,
      message: `Galaxy accepted the General OAuth token (${result.scheme}) at ${result.url}`,
      scheme: result.scheme,
      url: result.url
    });
  } catch (err) {
    return res.status(400).json({
      ok: false,
      compatible: false,
      error: err.message || 'Galaxy compatibility check failed'
    });
  }
});

/**
 * Read-only Hub collection inventory (GET to Galaxy/Hub APIs only).
 * Used by Configure AAP → Hub → Collections dependency satisfaction.
 * Never uploads or mutates Hub content.
 */
app.post('/api/aap/hub-collections/inventory', async (req, res) => {
  try {
    const { discoverHubCollectionInventory } = await import('./src/hubCollectionInventory.mjs');
    const aap = req.body?.aap && typeof req.body.aap === 'object' ? req.body.aap : (req.body || {});
    const result = await discoverHubCollectionInventory(aap, {
      skipTls: aap.skip_tls_verify === true || aap.ignore_galaxy_cert === true
    });
    if (!result.ok) {
      return res.status(400).json({
        ok: false,
        status: 'unavailable',
        collections: {},
        error: result.error || 'Hub collection inventory unavailable'
      });
    }
    return res.status(200).json({
      ok: true,
      status: 'ok',
      collections: result.collections || {},
      count: result.count || 0,
      path: result.path || '',
      // auth scheme label only — never echo credentials
      auth: result.auth || ''
    });
  } catch (err) {
    return res.status(400).json({
      ok: false,
      status: 'unavailable',
      collections: {},
      error: err.message || 'Hub collection inventory check failed'
    });
  }
});

/**
 * Keycloak discovery for the AAP Keycloak OIDC authenticator. Read only.
 *
 * Basic discovery sends no credentials. Extended discovery signs in with an administrator
 * account or token the browser sends in this one request. The server uses it for the Keycloak
 * reads and never stores, logs or returns it (src/keycloakDiscovery.mjs withholds it from the
 * answer as a final check).
 *
 * The browser names the Keycloak server and realm; it does not choose what is requested. The
 * transport (src/keycloakTransport.mjs) sends GET to a short list of paths, one POST to the
 * token endpoint, never follows a redirect, and refuses ports and addresses the operator has not
 * allowed (PREFLIGHT_KEYCLOAK_PORTS, PREFLIGHT_KEYCLOAK_ALLOWED_HOSTS).
 */
app.post('/api/keycloak/discover', async (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const policy = destinationPolicyFromEnv();
  const target = normalizeKeycloakTarget({ url: body.url, realm: body.realm }, policy);
  if (!target.ok) return res.status(400).json({ error: target.reason });

  const requestedTls = body.tls && typeof body.tls === 'object' ? body.tls : {};
  const tlsMode = ['verify', 'ca', 'skip'].includes(requestedTls.mode) ? requestedTls.mode : 'verify';
  let ca = '';
  if (tlsMode === 'ca') {
    ca = String(requestedTls.ca_pem || '').slice(0, 100000);
    const trust = analyzeTrustBundle(ca, { hosts: [target.host] });
    if (!ca.trim() || trust.errors.length) {
      return res.status(400).json({ error: trust.errors[0] || 'Paste the Keycloak CA certificate (PEM) to use it for this check.' });
    }
  }

  const asked = body.extended && typeof body.extended === 'object' ? body.extended : {};
  const extended = {
    enabled: asked.enabled === true,
    username: String(asked.username || '').trim().slice(0, 256),
    password: String(asked.password || '').slice(0, 1024),
    token: String(asked.token || '').trim().slice(0, 8192),
    admin_realm: String(asked.admin_realm || '').trim() || 'master',
    admin_client_id: String(asked.admin_client_id || '').trim() || 'admin-cli',
    client_id: String(asked.client_id || '').trim().slice(0, 256),
    retrieve_secret: asked.retrieve_secret === true
  };
  const inherited = assertInheritedCredentialIsolation({
    credentialSource: String(asked.credential_source || '').trim(),
    discoveryHost: target.host,
    inheritedHost: String(asked.inherited_host || '').trim()
  });
  if (!inherited.ok) {
    return res.status(400).json({ error: inherited.error });
  }
  if (extended.enabled) {
    if (!/^[A-Za-z0-9._-]{1,128}$/.test(extended.admin_realm)) {
      return res.status(400).json({ error: 'The administrator realm may contain letters, digits, dot, dash and underscore.' });
    }
    if (!/^[A-Za-z0-9._-]{1,128}$/.test(extended.admin_client_id)) {
      return res.status(400).json({ error: 'The administrator client ID may contain letters, digits, dot, dash and underscore.' });
    }
    if (!extended.token && !(extended.username && extended.password)) {
      return res.status(400).json({ error: 'Extended discovery needs an administrator user name and password, or a short-lived token.' });
    }
  }

  const transport = createKeycloakTransport({
    origin: target.origin,
    contextPath: target.contextPath,
    realm: target.realm,
    tls: { mode: tlsMode, ca },
    policy
  });
  try {
    const found = await discoverKeycloak({
      target,
      transport,
      extended,
      aapHostname: String(body.aap_hostname || '').trim().slice(0, 512)
    });
    const result = withholdCredentials(found, [extended.password, extended.token]);
    result.tls = {
      mode: tlsMode,
      certificateVerified: tlsMode !== 'skip',
      note: tlsMode === 'skip'
        ? 'The Keycloak certificate was not verified for this check.'
        : (tlsMode === 'ca'
          ? 'The Keycloak certificate was verified against the CA certificate you provided. This does not prove the AAP gateway trusts it.'
          : 'The Keycloak certificate was verified against this Preflight server\'s trust store. This does not prove the AAP gateway trusts it.')
    };
    event(`Keycloak discovery @ ${target.host} realm ${target.realm}: ${result.overall} (${result.level})`);
    return res.json(result);
  } catch {
    // Neither the log nor the answer quotes the request: it can hold credentials.
    event(`Keycloak discovery @ ${target.host} realm ${target.realm}: failed unexpectedly`);
    return res.status(500).json({ error: 'Keycloak discovery failed unexpectedly. No change was made to Keycloak.' });
  }
});

/**
 * Read-only Existing Keycloak connection test. Checks hostname, TLS, admin
 * authentication, realm existence and admin API access. Never logs credentials.
 */
app.post('/api/rhbk/keycloak/connection-test', async (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const origin = rhbkKeycloakOrigin(body.hostname);
  const realm = String(body.realm || '').trim().slice(0, 128);
  const username = String(body.admin_user || '').trim().slice(0, 256);
  const password = String(body.admin_password || '').slice(0, 1024);
  if (!origin || !realm) {
    return res.status(400).json({
      ok: false,
      error: 'Enter the Keycloak hostname and realm to test the connection.'
    });
  }
  const policy = destinationPolicyFromEnv();
  const target = normalizeKeycloakTarget({ url: origin, realm }, policy);
  if (!target.ok) return res.status(400).json({ ok: false, error: target.reason });
  const requestedTls = body.tls && typeof body.tls === 'object' ? body.tls : {};
  const tlsMode = ['verify', 'ca', 'skip'].includes(requestedTls.mode) ? requestedTls.mode : 'verify';
  const transport = createKeycloakTransport({
    origin: target.origin,
    contextPath: target.contextPath,
    realm: target.realm,
    tls: { mode: tlsMode, ca: '' },
    policy
  });
  try {
    const found = await runKeycloakConnectionTest({
      target,
      transport,
      username,
      password
    });
    const result = withholdLdapSecrets({
      ok: found.ok === true,
      code: found.code || '',
      summary: found.summary || '',
      error: found.ok ? '' : (found.summary || 'Keycloak connection failed.'),
      realmExists: found.realmExists === true,
      adminApi: found.adminApi === true
    }, [password]);
    event(`Keycloak connection test @ ${target.host} realm ${target.realm}: ${result.ok ? 'ok' : 'failed'}`);
    return res.json(result);
  } catch {
    event(`Keycloak connection test @ ${target.host} realm ${target.realm}: failed unexpectedly`);
    return res.status(500).json({
      ok: false,
      error: 'Keycloak connection test failed unexpectedly. No change was made to Keycloak.'
    });
  }
});

/**
 * Read-only LDAP Federation connection test. Reuses the Group Mapping LDAP
 * transport. Never logs the bind password and never returns user entries.
 */
app.post('/api/rhbk/ldap/connection-test', async (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const ldapUrl = String(body.ldap_url || '').trim().slice(0, 512);
  const bindDn = String(body.bind_dn || '').slice(0, 512);
  const bindPassword = String(body.bind_password || '').slice(0, 1024);
  const usersDn = String(body.users_dn || '').slice(0, 512);
  const vendor = String(body.vendor || '').trim().slice(0, 64);
  if (!ldapUrl) {
    return res.status(400).json({
      ok: false,
      error: 'Enter the LDAP URL to test the Federation connection.'
    });
  }
  const requestedTls = body.tls && typeof body.tls === 'object' ? body.tls : {};
  const startTls = body.start_tls === true;
  const tlsMode = requestedTls.mode === 'skip' ? 'skip' : 'verify';
  try {
    const found = await runLdapConnectionTest({
      ldapUrl,
      bindDn,
      bindPassword,
      usersDn,
      vendor,
      startTls,
      tls: { mode: tlsMode },
      policy: ldapDestinationPolicyFromEnv()
    });
    const result = withholdLdapSecrets({
      ok: found.ok === true,
      verified: found.verified === true,
      code: found.code || '',
      summary: found.summary || '',
      error: found.ok ? '' : (found.summary || 'LDAP connection failed.'),
      detectedVendor: found.detectedVendor || '',
      detectedVendorLabel: found.detectedVendorLabel || '',
      usersDnReadable: found.usersDnReadable === true
    }, [bindPassword]);
    let host = 'ldap';
    try { host = new URL(ldapUrl).hostname || host; } catch { /* keep label */ }
    event(`LDAP connection test @ ${host}: ${result.ok ? 'ok' : 'failed'}`);
    return res.json(result);
  } catch {
    event('LDAP connection test: failed unexpectedly');
    return res.status(500).json({
      ok: false,
      error: 'LDAP connection test failed unexpectedly. Existing Federation values were left unchanged.'
    });
  }
});

/**
 * Read-only LDAP Group Mapping discovery. Uses the Federation bind account for one
 * connection. Never creates or changes LDAP Federation, never logs the bind password,
 * and never returns user membership values.
 */
app.post('/api/rhbk/ldap-groups/discover', async (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const ldapUrl = String(body.ldap_url || '').trim().slice(0, 512);
  const bindDn = String(body.bind_dn || '').trim().slice(0, 512);
  const bindPassword = String(body.bind_password || '').slice(0, 1024);
  const usersDn = String(body.users_dn || '').trim().slice(0, 512);
  const vendor = String(body.vendor || '').trim().slice(0, 64);
  if (!ldapUrl || !bindDn || !bindPassword) {
    return res.status(400).json({
      error: 'LDAP group discovery needs the Federation LDAP URL, bind DN, and bind password.'
    });
  }
  const requestedTls = body.tls && typeof body.tls === 'object' ? body.tls : {};
  const startTls = body.start_tls === true;
  const tlsMode = requestedTls.mode === 'skip' ? 'skip' : 'verify';
  try {
    const found = await discoverLdapGroups({
      ldapUrl,
      bindDn,
      bindPassword,
      usersDn,
      vendor,
      startTls,
      tls: { mode: tlsMode },
      policy: ldapDestinationPolicyFromEnv()
    });
    const result = withholdLdapSecrets({
      ok: found.ok === true,
      verified: found.verified === true,
      error: found.ok ? '' : (found.error || 'LDAP discovery failed.'),
      kind: found.kind || '',
      vendor: found.vendor || '',
      namingContexts: found.namingContexts || [],
      groupContainers: found.groupContainers || [],
      groups_dn: found.groups_dn || '',
      group_name_attribute: found.group_name_attribute || '',
      group_object_classes: found.group_object_classes || '',
      membership_attribute: found.membership_attribute || '',
      membership_attribute_type: found.membership_attribute_type || '',
      sampleGroupCount: found.sampleGroupCount || 0,
      suggestion: found.suggestion || {}
    }, [bindPassword]);
    let host = 'ldap';
    try { host = new URL(ldapUrl).hostname || host; } catch { /* keep label */ }
    event(`LDAP group discovery @ ${host}: ${result.ok ? 'ok' : 'failed'}`);
    return res.json(result);
  } catch {
    event('LDAP group discovery: failed unexpectedly');
    return res.status(500).json({
      ok: false,
      error: 'LDAP group discovery failed unexpectedly. Existing Group Mapping values were left unchanged.'
    });
  }
});

/**
 * Read-only Keycloak lookup of existing LDAP federation providers.
 * Used for Day 2 Group Mapping when Federation creation is not selected.
 * Does not create or modify federation providers. Bind passwords are not returned.
 */
app.post('/api/rhbk/ldap-federation/providers', async (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const origin = rhbkKeycloakOrigin(body.hostname);
  const realm = String(body.realm || '').trim().slice(0, 128);
  const username = String(body.admin_user || '').trim().slice(0, 256);
  const password = String(body.admin_password || '').slice(0, 1024);
  if (!origin || !realm) {
    return res.status(400).json({ error: 'Enter the Keycloak hostname and realm to read existing federation providers.' });
  }
  if (!username || !password) {
    return res.status(400).json({ error: 'Enter the Keycloak administrator user name and password.' });
  }
  const policy = destinationPolicyFromEnv();
  const target = normalizeKeycloakTarget({ url: origin, realm }, policy);
  if (!target.ok) return res.status(400).json({ error: target.reason });
  const requestedTls = body.tls && typeof body.tls === 'object' ? body.tls : {};
  const tlsMode = ['verify', 'ca', 'skip'].includes(requestedTls.mode) ? requestedTls.mode : 'verify';
  const transport = createKeycloakTransport({
    origin: target.origin,
    contextPath: target.contextPath,
    realm: target.realm,
    tls: { mode: tlsMode, ca: '' },
    policy
  });
  try {
    const found = await discoverKeycloakLdapProviders({
      target,
      transport,
      username,
      password
    });
    const result = withholdLdapSecrets({
      ok: found.ok === true,
      error: found.error || '',
      providers: found.providers || []
    }, [password]);
    event(`Keycloak LDAP provider discovery @ ${target.host} realm ${target.realm}: ${result.ok ? 'ok' : 'failed'}`);
    return res.json(result);
  } catch {
    event(`Keycloak LDAP provider discovery @ ${target.host} realm ${target.realm}: failed unexpectedly`);
    return res.status(500).json({
      ok: false,
      providers: [],
      error: 'Could not read existing federation providers. Group Mapping can still be configured manually.'
    });
  }
});

/**
 * Read-only: does AAP already hold the Keycloak authenticator this form would write?
 * One GET to /api/gateway/v1/authenticators/?slug=<slug>. The answer names the settings that
 * differ and never returns a value or the AAP credentials. AAP does not return the client
 * secret, so a match never confirms it (secretVerified is always false).
 */
app.post('/api/aap/gateway-authenticator/check', async (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const aap = body.aap && typeof body.aap === 'object' ? body.aap : {};
  const config = body.keycloak_oidc && typeof body.keycloak_oidc === 'object' ? body.keycloak_oidc : {};
  const base = aapControllerBase(aap.hostname);
  const token = String(aap.oauth_token || '').trim();
  const username = String(aap.admin_username || '').trim();
  const password = String(aap.admin_password || '').trim();
  if (!base) return res.status(400).json({ error: 'AAP Hostname URL is required.' });
  if (!token && !(username && password)) return res.status(400).json({ error: 'AAP OAuth token or admin username/password is required.' });
  const apiPath = gatewayAuthenticatorPath(config.slug);
  if (!apiPath) return res.status(400).json({ error: 'The slug may contain letters, digits, dash and underscore only.' });

  const checkedAt = new Date().toISOString();
  try {
    const result = await aapGetJson(`${base}${apiPath}`, { token, username, password, skipTls: aap.skip_tls_verify === true });
    const compared = compareAuthenticator(config, result.json);
    event(`AAP authenticator check: ${compared.state}`);
    return res.json({ ...compared, checkedAt });
  } catch (err) {
    // Each way the read can fail is its own state, so the screen can say why Applied is unknown.
    // None of them is ever reported as a match, as absent, or as Applied.
    const status = /HTTP (\d{3})/.exec(String(err?.message || ''))?.[1];
    const code = /^[A-Z0-9_]{3,64}$/.test(String(err?.code || '')) ? String(err.code) : '';
    let state = 'unreachable';
    let message = code
      ? `AAP could not be reached for the check (${code}).`
      : 'AAP could not be reached for the check.';
    if (/^(CERT_|DEPTH_ZERO|UNABLE_TO_|SELF_SIGNED|ERR_TLS_CERT)/.test(code)) {
      message = `This Preflight server does not trust the AAP certificate (${code}). Nothing was read from AAP.`;
    }
    if (status === '401') {
      state = 'unauthorized';
      message = 'AAP rejected the credentials (HTTP 401). Check the OAuth token, or the admin user name and password.';
    } else if (status === '403') {
      state = 'forbidden';
      message = 'AAP refused this account permission to read authenticators (HTTP 403). An account that can view Gateway authentication settings is needed.';
    } else if (status === '404') {
      state = 'unavailable';
      message = 'This AAP has no Gateway authenticators API at /api/gateway/v1/authenticators/.';
    } else if (status) {
      state = 'error';
      message = `AAP answered HTTP ${status}.`;
    }
    event(`AAP authenticator check: ${state}`);
    return res.json({ state, differences: [], unverifiable: [], secretVerified: false, message, checkedAt });
  }
});

function isPlaceholderGitSecret(value) {
  const t = String(value || '').trim();
  // Keep in sync with src/preflightSecrets.mjs SECRET_PLACEHOLDERS.
  return !t || t === '[redacted]' || t === '***' || t === '(set)';
}

/**
 * Read-only Git connection check (ls-remote). Never commits or pushes.
 */
async function handleGitTestConnection(req, res) {
  const data = normalizePreflightPayload(req.body || {});
  const repoUrl = cleanGitRemoteUrl(data?.aap?.git_url || data?.git?.url || '');
  const branch = String(data?.aap?.git_branch || data?.git?.branch || 'main').trim() || 'main';
  const token = data?.git?.token || '';
  const scmTool = String(data?.scm_tool || 'gitlab').trim().toLowerCase();
  const gitSkipTlsVerify = data?.git?.skip_tls_verify === true;
  if (!repoUrl) {
    return res.status(400).json({
      ok: false,
      status: 'failed',
      error: 'Missing repository URL.',
      fix: 'Set Project Git Source URL on Git Configuration, then retry Test Git Connection.'
    });
  }
  if (!repoUrl.startsWith('file://') && isPlaceholderGitSecret(token)) {
    const scrubbed = Boolean(String(token || '').trim());
    return res.status(400).json({
      ok: false,
      status: 'failed',
      error: scrubbed
        ? 'Git token is a redacted placeholder, not a real credential.'
        : 'Git token is required to test authentication.',
      fix: scrubbed
        ? 'Paste a real personal access token (Download JSON redacted writes [redacted], which GitHub/GitLab reject). Then retry Test Git Connection.'
        : 'Paste a personal access token with repository read access, then retry.'
    });
  }
  try {
    configureGitCredentials(repoUrl, token, scmTool, data?.git?.username || '');
    const env = buildAnsibleEnv(false, gitSkipTlsVerify);
    // One-shot ls-remote must attach auth explicitly — bootstrap configures the
    // helper on a clone; Test Connection has no working tree.
    const args = [];
    if (gitSkipTlsVerify) {
      args.push('-c', 'http.sslVerify=false');
    }
    if (usesBearerGitAuth(scmTool) && gitAuthIncludePath) {
      args.push('-c', `include.path=${gitAuthIncludePath}`);
    } else {
      args.push(
        '-c',
        `credential.helper=store --file ${adoGitCredentialPaths().credentials}`
      );
    }
    args.push('ls-remote', '--heads', cleanGitRemoteUrl(repoUrl));
    const out = execFileSync('git', args, {
      env: { ...process.env, ...env, GIT_TERMINAL_PROMPT: '0' },
      encoding: 'utf8',
      timeout: 60000,
      maxBuffer: 2 * 1024 * 1024
    });
    const heads = String(out || '')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const parts = line.split(/\s+/);
        const ref = parts[1] || '';
        return ref.replace(/^refs\/heads\//, '');
      })
      .filter(Boolean);
    const branchFound = heads.includes(branch);
    return res.json({
      ok: true,
      status: branchFound ? 'connected' : 'connected_branch_missing',
      repository: repoUrl,
      branch,
      branchFound,
      headsSample: heads.slice(0, 20),
      message: branchFound
        ? `Authenticated and found branch ${branch}.`
        : `Authenticated, but branch ${branch} was not found. Pick an existing branch or create it outside Preflight.`,
      fix: branchFound
        ? null
        : `Verify Branch on Git Configuration. Available heads include: ${heads.slice(0, 8).join(', ') || '(none)'}.`
    });
  } catch (err) {
    const detail = String(err.stderr || err.message || err).slice(0, 400);
    return res.status(400).json({
      ok: false,
      status: 'failed',
      error: 'Git connection test failed.',
      detail: redactSecretsForLog(detail),
      fix: 'Check repository URL, token permissions, TLS settings, and network access. Use Git Diagnostics for a redacted summary.'
    });
  }
}

async function handleGitVerifyBranch(req, res) {
  const resultHolder = { statusCode: 200, body: null };
  const fakeRes = {
    status(code) {
      resultHolder.statusCode = code;
      return this;
    },
    json(body) {
      resultHolder.body = body;
      return body;
    }
  };
  await handleGitTestConnection(req, fakeRes);
  const body = resultHolder.body || {};
  if (!body.ok) {
    return res.status(resultHolder.statusCode).json(body);
  }
  if (!body.branchFound) {
    return res.status(400).json({
      ok: false,
      status: 'failed',
      error: `Branch ${body.branch} does not exist on the remote.`,
      fix: body.fix,
      repository: body.repository,
      branch: body.branch,
      headsSample: body.headsSample || []
    });
  }
  return res.json({
    ok: true,
    status: 'verified',
    repository: body.repository,
    branch: body.branch,
    message: `Branch ${body.branch} exists on the remote.`
  });
}

function resolvePublicationRepoDir(body = {}) {
  const requested = String(body.repoDir || '').trim();
  if (requested) {
    const resolved = path.resolve(requested);
    if (
      (resolved === path.join(workRoot, 'bootstrap-sample')
        || resolved.startsWith(path.join(workRoot, 'simulation-runs') + path.sep))
      && fs.existsSync(resolved)
    ) {
      return resolved;
    }
  }
  if (latestDebug.repoDir && fs.existsSync(latestDebug.repoDir)) {
    return latestDebug.repoDir;
  }
  const live = path.join(workRoot, 'bootstrap-sample');
  if (fs.existsSync(live)) return live;
  return '';
}

function controllerRejectUnauthorized(data) {
  // Lab Controllers often use private CAs — honor verify_ssl=false and skip_tls_verify=true.
  return !(
    data?.aap?.verify_ssl === false
    || data?.aap?.skip_tls_verify === true
    || data?.openshift?.verify_ssl === false
    || data?.openshift?.skip_tls_verify === true
  );
}

async function fetchControllerProjectScm(data) {
  const host = String(data?.aap?.hostname || '').trim().replace(/\/$/, '');
  const token = String(data?.aap?.oauth_token || '').trim();
  const projectName = String(data?.aap?.project || '').trim();
  if (!host || !token || !projectName) {
    return { ok: false, skipped: true, reason: 'Controller hostname, token, or project name not configured.' };
  }
  try {
    const url = `${host}/api/controller/v2/projects/?name=${encodeURIComponent(projectName)}`;
    const payload = await new Promise((resolve, reject) => {
      const lib = url.startsWith('https') ? https : http;
      const req = lib.get(url, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        rejectUnauthorized: controllerRejectUnauthorized(data)
      }, (resp) => {
        const chunks = [];
        resp.on('data', (c) => chunks.push(c));
        resp.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
          } catch (err) {
            reject(err);
          }
        });
      });
      req.on('error', reject);
      req.setTimeout(20000, () => {
        req.destroy(new Error('Controller project lookup timed out'));
      });
    });
    const project = Array.isArray(payload.results) ? payload.results[0] : null;
    if (!project) {
      return { ok: false, skipped: false, reason: `Controller project ${projectName} was not found.` };
    }
    let playbooks = [];
    try {
      const pbUrl = `${host}/api/controller/v2/projects/${project.id}/playbooks/`;
      playbooks = await new Promise((resolve, reject) => {
        const lib = pbUrl.startsWith('https') ? https : http;
        const req = lib.get(pbUrl, {
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
          rejectUnauthorized: controllerRejectUnauthorized(data)
        }, (resp) => {
          const chunks = [];
          resp.on('data', (c) => chunks.push(c));
          resp.on('end', () => {
            try {
              const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '[]');
              resolve(Array.isArray(parsed) ? parsed : []);
            } catch (err) {
              reject(err);
            }
          });
        });
        req.on('error', reject);
        req.setTimeout(20000, () => req.destroy(new Error('Controller playbooks lookup timed out')));
      });
    } catch (_err) {
      playbooks = [];
    }
    return {
      ok: true,
      project: {
        id: project.id,
        name: project.name,
        scm_url: project.scm_url,
        scm_branch: project.scm_branch,
        scm_revision: project.scm_revision,
        status: project.status
      },
      playbooks
    };
  } catch (err) {
    return {
      ok: false,
      skipped: false,
      reason: `Controller lookup failed: ${redactSecretsForLog(err.message || String(err))}`
    };
  }
}

/**
 * Best-effort Contoller object lookup for Apply preview classification.
 * Maps type:name → { id, name } for job templates, inventories, credentials, workflows.
 */
async function fetchControllerObjectsByName(data, namesByType = {}) {
  const host = String(data?.aap?.hostname || '').trim().replace(/\/$/, '');
  const token = String(data?.aap?.oauth_token || '').trim();
  const existingByKey = {};
  if (!host || !token) return existingByKey;

  const endpoints = {
    job_template: '/api/controller/v2/job_templates/',
    workflow: '/api/controller/v2/workflow_job_templates/',
    inventory: '/api/controller/v2/inventories/',
    credential: '/api/controller/v2/credentials/',
    project: '/api/controller/v2/projects/',
    organization: '/api/controller/v2/organizations/',
    host: '/api/controller/v2/hosts/',
    execution_environment: '/api/controller/v2/execution_environments/'
  };

  const getJson = (url) => new Promise((resolve, reject) => {
    const lib = url.startsWith('https') ? https : http;
    const req = lib.get(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      rejectUnauthorized: data?.aap?.verify_ssl !== false
    }, (resp) => {
      const chunks = [];
      resp.on('data', (c) => chunks.push(c));
      resp.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(15000, () => req.destroy(new Error('Contoller object lookup timed out')));
  });

  for (const [type, names] of Object.entries(namesByType || {})) {
    const endpoint = endpoints[type];
    if (!endpoint || !Array.isArray(names) || !names.length) continue;
    for (const name of [...new Set(names.filter(Boolean))]) {
      try {
        const url = `${host}${endpoint}?name=${encodeURIComponent(name)}&page_size=5`;
        const payload = await getJson(url);
        const hit = Array.isArray(payload.results) ? payload.results[0] : null;
        if (hit?.id) {
          existingByKey[`${type}:${name}`] = {
            id: hit.id,
            name: hit.name,
            type
          };
        }
      } catch {
        // preview remains best-effort
      }
    }
  }
  return existingByKey;
}

app.post('/api/git/test', async (req, res) => handleGitTestConnection(req, res));
app.post('/api/git/verify-branch', async (req, res) => handleGitVerifyBranch(req, res));

/**
 * Build a Review & Publish candidate from Preflight-generated output.
 * Additive by default — does not propose deleting unrelated remote automation.
 */
app.post('/api/git/review', async (req, res) => {
  const data = normalizePreflightPayload(req.body || {});
  const repoDir = resolvePublicationRepoDir(req.body || {});
  const repoUrl = cleanGitRemoteUrl(data?.aap?.git_url || data?.git?.url || '');
  const branch = String(data?.aap?.git_branch || data?.git?.branch || 'main').trim() || 'main';
  const mode = req.body?.mode === 'replace_all' ? 'replace_all' : 'additive';
  if (!repoDir) {
    return res.status(400).json({
      ok: false,
      error: 'No generated repository found.',
      fix: 'Run Bootstrap or Simulation Mode first. Review & Publish uses Preflight-generated output only.'
    });
  }

  // Refresh remote tip when possible (read-only fetch). Fail soft for offline/file remotes.
  const token = data?.git?.token || '';
  const scmTool = String(data?.scm_tool || 'gitlab').trim().toLowerCase();
  const gitSkipTlsVerify = data?.git?.skip_tls_verify === true;
  let fetchWarning = null;
  if (token || repoUrl.startsWith('file://')) {
    try {
      if (token) configureGitCredentials(repoUrl, token, scmTool, data?.git?.username || '');
      const env = buildAnsibleEnv(false, gitSkipTlsVerify);
      execFileSync(
        'git',
        [
          ...(gitSkipTlsVerify ? ['-c', 'http.sslVerify=false'] : []),
          'fetch',
          'origin',
          branch
        ],
        {
          cwd: repoDir,
          env: { ...process.env, ...env, GIT_TERMINAL_PROMPT: '0' },
          encoding: 'utf8',
          timeout: 120000
        }
      );
    } catch (err) {
      fetchWarning = `Could not refresh origin/${branch}: ${redactSecretsForLog(err.message || String(err))}. Review uses the last known base revision.`;
    }
  }

  ensurePreflightSecretsGitignore(repoDir);

  const baseRef = fs.existsSync(path.join(repoDir, '.git'))
    ? (`origin/${branch}`)
    : 'HEAD';
  const built = buildPublicationCandidate({
    repoDir,
    baseRef,
    remoteUrl: repoUrl,
    branch,
    mode,
    selectedPaths: Array.isArray(req.body?.selectedPaths) ? req.body.selectedPaths : null
  });
  if (!built.ok && !built.candidate) {
    return res.status(400).json({
      ok: false,
      error: built.error,
      fix: 'Re-run generation in Preflight, then open Review & Publish again.'
    });
  }

  const controller = await fetchControllerProjectScm(data);
  const scmCompare = compareControllerScm({
    formGitUrl: repoUrl,
    formBranch: branch,
    controllerScmUrl: controller.project?.scm_url || '',
    controllerScmBranch: controller.project?.scm_branch || ''
  });
  const playbookReadiness = assessControllerPlaybookReadiness({
    repoDir,
    controllerPlaybooks: controller.playbooks || []
  });

  publicationCandidate = {
    ...built.candidate,
    controller: {
      lookup: controller,
      scmCompare,
      playbookReadiness
    },
    fetchWarning,
    recommended: true,
    autoPushNote:
      'Automatically push remains available for experienced operators. Review & Publish is the recommended interactive path.'
  };

  return res.json({
    ok: true,
    candidate: publicationCandidate,
    warnings: [
      ...(built.candidate.warnings || []),
      ...(fetchWarning ? [fetchWarning] : []),
      ...(scmCompare.match ? [] : [scmCompare.message]),
      ...(playbookReadiness.missingOnController.length
        ? [playbookReadiness.message]
        : [])
    ]
  });
});

app.get('/api/git/review', (_req, res) => {
  if (!publicationCandidate) {
    return res.status(404).json({
      ok: false,
      error: 'No publication candidate yet.',
      fix: 'Generate automation, then click Review generated changes.'
    });
  }
  return res.json({ ok: true, candidate: publicationCandidate });
});

app.post('/api/git/discard-candidate', (_req, res) => {
  publicationCandidate = null;
  event('Publication candidate discarded');
  return res.json({
    ok: true,
    message: 'Unpublished candidate discarded. Generate again if you need a new review.'
  });
});

/**
 * Explicit publish of an approved candidate. Never force-pushes.
 * Does not apply Controller config or launch jobs.
 */
app.post('/api/git/publish', async (req, res) => {
  const data = normalizePreflightPayload(req.body || {});
  const approve = req.body?.approve === true || req.body?.confirm === true;
  if (!approve) {
    return res.status(400).json({
      ok: false,
      error: 'Publication requires explicit approval.',
      fix: 'Review the file list, then confirm Publish approved changes.'
    });
  }
  if (!publicationCandidate) {
    return res.status(400).json({
      ok: false,
      error: 'No publication candidate to publish.',
      fix: 'Open Review & Publish and build a candidate from Preflight generation first.'
    });
  }
  if (String(req.body?.candidateId || '') && req.body.candidateId !== publicationCandidate.id) {
    return res.status(409).json({
      ok: false,
      error: 'Publication candidate is stale.',
      fix: 'Refresh Review & Publish, re-check the file list, and approve again.'
    });
  }

  const validation = validatePublishRequest(publicationCandidate, {
    selectedPaths: req.body?.selectedPaths || publicationCandidate.selected,
    allowDeletes: req.body?.allowDeletes === true,
    acknowledgeVaultPaths: req.body?.acknowledgeVaultPaths || [],
    acknowledgeOverwritePaths: req.body?.acknowledgeOverwritePaths || []
  });
  if (!validation.ok) {
    return res.status(400).json({
      ok: false,
      error: validation.error,
      fix: validation.fix
    });
  }

  // Re-check hard blocks at publish time.
  const blocked = validation.selected.filter((rel) => isHardBlockedSecretPath(rel));
  if (blocked.length) {
    return res.status(400).json({
      ok: false,
      error: `Refusing to publish secret/temporary files: ${blocked.join(', ')}`,
      fix: 'Secret protection cannot be bypassed.'
    });
  }

  const repoDir = publicationCandidate.repoDir;
  const repoUrl = cleanGitRemoteUrl(data?.aap?.git_url || data?.git?.url || publicationCandidate.remoteUrl || '');
  const branch = String(data?.aap?.git_branch || data?.git?.branch || publicationCandidate.branch || 'main').trim() || 'main';
  const token = data?.git?.token || '';
  if (!repoUrl) {
    return res.status(400).json({
      ok: false,
      error: 'Missing repository URL.',
      fix: 'Set the Project Git Source URL before publishing.'
    });
  }
  if (!token && !repoUrl.startsWith('file://')) {
    return res.status(400).json({
      ok: false,
      error: 'Git token is required to publish.',
      fix: 'Add a personal access token with write access to the repository.'
    });
  }

  // Revalidate remote tip; refuse if branch moved under an approved overwrite set without refresh.
  try {
    if (token) {
      configureGitCredentials(
        repoUrl,
        token,
        String(data?.scm_tool || 'gitlab').trim().toLowerCase(),
        data?.git?.username || ''
      );
    }
    const env = buildAnsibleEnv(false, data?.git?.skip_tls_verify === true);
    execFileSync('git', ['fetch', 'origin', branch], {
      cwd: repoDir,
      env: { ...process.env, ...env, GIT_TERMINAL_PROMPT: '0' },
      encoding: 'utf8',
      timeout: 120000
    });
    const remoteHead = runGitPublish(['rev-parse', `origin/${branch}`], repoDir);
    if (
      publicationCandidate.baseRevision
      && remoteHead
      && publicationCandidate.baseRevision !== remoteHead
      && req.body?.acknowledgeRemoteAdvance !== true
    ) {
      return res.status(409).json({
        ok: false,
        error: 'Remote branch advanced since this review.',
        fix: 'Refresh Review & Publish, re-check conflicts, and approve the new candidate. Preflight never force-pushes.',
        previousRevision: publicationCandidate.baseRevision,
        currentRevision: remoteHead
      });
    }
  } catch (err) {
    return res.status(400).json({
      ok: false,
      error: `Could not revalidate remote branch before publish: ${redactSecretsForLog(err.message || String(err))}`,
      fix: 'Fix Git connectivity, then retry Publish approved changes.'
    });
  }

  ensurePreflightSecretsGitignore(repoDir);
  event(`Publishing ${validation.selected.length} approved file(s) to ${repoUrl} (${branch})`);

  const pushed = await gitCommitAndPush({
    repoDir,
    repoUrl,
    branch,
    pathsToAdd: ['.gitignore', ...validation.selected],
    commitMessage: String(req.body?.commitMessage || `ADO Preflight Init — publish ${validation.selected.length} reviewed file(s)`).slice(0, 200),
    token,
    scmTool: String(data?.scm_tool || 'gitlab').trim().toLowerCase(),
    gitUsername: data?.git?.username || '',
    gitSkipTlsVerify: data?.git?.skip_tls_verify === true
  });

  if (!pushed.ok) {
    return res.status(500).json({
      ok: false,
      error: pushed.error || 'Git commit/push failed.',
      fix: 'Inspect Bootstrap logs / Git Diagnostics, fix credentials or conflicts, refresh the review, and retry. Preflight does not force-push.',
      code: pushed.code
    });
  }

  const published = {
    ok: true,
    publishedAt: new Date().toISOString(),
    repository: repoUrl,
    branch,
    files: validation.selected,
    controllerApply: false,
    jobsLaunched: false,
    nextSteps: [
      'Synchronize the Controller project (separate action) so playbooks appear.',
      'Re-check Controller playbook visibility from Review & Publish.',
      'Only then approve Controller bootstrap / job-template apply.',
      'Do not launch infrastructure jobs until playbooks are confirmed.'
    ]
  };
  publicationCandidate = {
    ...publicationCandidate,
    published,
    selected: validation.selected
  };
  if (generationArtifact) {
    setGenerationArtifact({
      ...generationArtifact,
      publicationCandidateId: publicationCandidate.id,
      publishedAt: published.publishedAt,
      gitUrl: repoUrl,
      gitBranch: branch
    });
  }
  event(`Publish succeeded to origin/${branch}`);
  return res.json({
    ...published,
    generationArtifactId: generationArtifact?.id || null
  });
});

/**
 * Separate Controller project sync — never launches jobs or runs bootstrap apply.
 */
app.post('/api/controller/project-sync', async (req, res) => {
  const data = normalizePreflightPayload(req.body || {});
  const host = String(data?.aap?.hostname || '').trim().replace(/\/$/, '');
  const token = String(data?.aap?.oauth_token || '').trim();
  const projectName = String(data?.aap?.project || '').trim();
  if (!host || !token || !projectName) {
    return res.status(400).json({
      ok: false,
      error: 'Controller hostname, OAuth token, and project name are required.',
      fix: 'Complete AAP connection settings, then retry project sync.'
    });
  }
  const lookup = await fetchControllerProjectScm(data);
  if (!lookup.ok || !lookup.project?.id) {
    return res.status(400).json({
      ok: false,
      error: lookup.reason || 'Controller project lookup failed.',
      fix: 'Verify the AAP URL, token, and project name.'
    });
  }
  try {
    const syncUrl = `${host}/api/controller/v2/projects/${lookup.project.id}/update/`;
    const result = await new Promise((resolve, reject) => {
      const lib = syncUrl.startsWith('https') ? https : http;
      const reqHttps = lib.request(syncUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'Content-Length': 0
        },
        rejectUnauthorized: controllerRejectUnauthorized(data)
      }, (resp) => {
        const chunks = [];
        resp.on('data', (c) => chunks.push(c));
        resp.on('end', () => {
          resolve({
            statusCode: resp.statusCode,
            body: Buffer.concat(chunks).toString('utf8')
          });
        });
      });
      reqHttps.on('error', reject);
      reqHttps.setTimeout(30000, () => reqHttps.destroy(new Error('Controller sync timed out')));
      reqHttps.end();
    });
    if (result.statusCode >= 300) {
      return res.status(400).json({
        ok: false,
        error: `Controller project sync refused (HTTP ${result.statusCode}).`,
        detail: redactSecretsForLog(String(result.body || '').slice(0, 400)),
        fix: 'Check project permissions and SCM credentials on Controller, then retry.'
      });
    }
    const playbooks = await fetchControllerProjectScm(data);
    const readiness = assessControllerPlaybookReadiness({
      repoDir: resolvePublicationRepoDir(req.body || {}),
      controllerPlaybooks: playbooks.playbooks || []
    });
    if (generationArtifact) {
      setGenerationArtifact({
        ...generationArtifact,
        syncedAt: new Date().toISOString(),
        project: lookup.project.name || generationArtifact.project
      });
    }
    return res.json({
      ok: true,
      message: `Controller project ${lookup.project.name} sync requested. Job templates were not applied and no jobs were launched.`,
      project: lookup.project,
      playbookReadiness: readiness,
      controllerApply: false,
      jobsLaunched: false,
      generationArtifactId: generationArtifact?.id || null
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: `Controller project sync failed: ${redactSecretsForLog(err.message || String(err))}`,
      fix: 'Verify network access to Controller and retry. Bootstrap apply remains a separate approval.'
    });
  }
});

/**
 * Apply AAP Configuration — Contoller inventory/credentials/JTs/workflows only.
 * Never regenerates playbooks, never publishes Git, never launches infrastructure jobs.
 * Requires explicit approve + generation-artifact continuity + Contoller playbook readiness.
 *
 * dryRun=true (default when ADO_PREFLIGHT_ALLOW_CONTROLLER_APPLY is not "true") validates
 * guards and returns planned flags without mutating Contoller — safe for redesign tests.
 */
app.post('/api/controller/apply', async (req, res) => {
  const runScopeGuard = guardExecutionRunScope(req.body);
  if (!runScopeGuard.ok) return res.status(runScopeGuard.status).json(runScopeGuard.body);
  req.body = runScopeGuard.body;
  const approve = req.body?.approve === true || req.body?.confirm === true;
  if (!approve) {
    return res.status(400).json({
      ok: false,
      error: 'Contoller apply requires explicit approval.',
      fix: 'Review destination and playbook readiness, then confirm Apply AAP Configuration.'
    });
  }

  const data = normalizePreflightPayload(req.body || {});
  const {
    deriveApplyOnlyScaffoldingFlags,
    applyOnlyExecutionBlockers
  } = await import('./src/bootstrapSafety.mjs');
  const { validateArtifactContinuity } = await import('./src/artifactContinuity.mjs');
  const { buildApplyPreview } = await import('./src/aapConfigManifest.mjs');

  const repoDir = resolvePublicationRepoDir(req.body || {})
    || generationArtifact?.repoDir
    || path.join(workRoot, 'bootstrap-sample');

  const continuity = validateArtifactContinuity(generationArtifact, {
    repoDir,
    aapHostname: data?.aap?.hostname,
    organization: data?.aap?.organization,
    project: data?.aap?.project,
    gitUrl: data?.aap?.git_url || data?.git?.url,
    gitBranch: data?.aap?.git_branch || data?.git?.branch,
    requirePublished: req.body?.requirePublished !== false,
    publicationCandidateId: req.body?.candidateId || publicationCandidate?.id || null,
    requireAapConfigManifest: true
  });
  if (!continuity.ok) {
    return res.status(409).json({
      ok: false,
      error: continuity.error,
      fix: continuity.fix,
      previousFingerprint: continuity.previousFingerprint,
      currentFingerprint: continuity.currentFingerprint,
      mismatches: continuity.mismatches || null
    });
  }

  const host = String(data?.aap?.hostname || '').trim().replace(/\/$/, '');
  const token = String(data?.aap?.oauth_token || '').trim();
  const projectName = String(data?.aap?.project || '').trim();
  if (!host || !token || !projectName) {
    return res.status(400).json({
      ok: false,
      error: 'Contoller hostname, OAuth token, and project name are required.',
      fix: 'Complete AAP connection settings before Apply AAP Configuration.'
    });
  }

  const lookup = await fetchControllerProjectScm(data);
  if (!lookup.ok || !lookup.project?.id) {
    return res.status(400).json({
      ok: false,
      error: lookup.reason || 'Contoller project lookup failed.',
      fix: 'Verify the AAP URL, token, and project name. Sync the project first if playbooks are missing.'
    });
  }

  const scmCompare = compareControllerScm({
    formGitUrl: data?.aap?.git_url || data?.git?.url || generationArtifact?.gitUrl || '',
    formBranch: data?.aap?.git_branch || data?.git?.branch || generationArtifact?.gitBranch || '',
    controllerScmUrl: lookup.project?.scm_url || '',
    controllerScmBranch: lookup.project?.scm_branch || ''
  });
  if (!scmCompare.match) {
    return res.status(409).json({
      ok: false,
      error: 'Contoller project SCM does not match the configured Git destination.',
      fix: scmCompare.message,
      scmCompare
    });
  }

  const playbookReadiness = assessControllerPlaybookReadiness({
    repoDir,
    controllerPlaybooks: lookup.playbooks || []
  });
  if (!playbookReadiness.ready) {
    return res.status(409).json({
      ok: false,
      error: 'Required playbooks are not visible on the synchronized Contoller project.',
      fix: playbookReadiness.message
        || 'Sync AAP Project after publishing, wait for sync to finish, then retry Apply.',
      playbookReadiness
    });
  }

  const manifest = generationArtifact.aapConfigManifest;
  const namesByType = {};
  for (const obj of manifest.objects || []) {
    if (!obj?.type || !obj?.name) continue;
    if (!namesByType[obj.type]) namesByType[obj.type] = [];
    namesByType[obj.type].push(obj.name);
  }
  const existingByKey = await fetchControllerObjectsByName(data, namesByType);
  const orgName = String(data?.aap?.organization || generationArtifact.organization || '').trim();
  const preserveHints = [];
  if (orgName) {
    // Hint common shared primitives that Apply ensures but must not delete.
    for (const [type, names] of Object.entries(namesByType)) {
      for (const name of names) {
        const key = `${type}:${name}`;
        if (existingByKey[key] && (type === 'inventory' || type === 'credential' || type === 'project')) {
          preserveHints.push({
            type,
            name,
            existingId: existingByKey[key].id,
            note: 'Existing shared object — Apply ensures present; not deleted.'
          });
        }
      }
    }
  }

  const preview = buildApplyPreview({
    manifest,
    validation: continuity.manifestValidation,
    controllerHostname: host,
    existingByKey,
    preserveHints
  });

  const flags = deriveApplyOnlyScaffoldingFlags(data);
  const execBlockers = applyOnlyExecutionBlockers(flags);
  if (!flags.apply_aap_configs) {
    execBlockers.push('Using AAP must be enabled to apply Contoller configuration');
  }
  if (execBlockers.length) {
    return res.status(400).json({
      ok: false,
      error: `Apply AAP Configuration blocked: ${execBlockers.join('; ')}`,
      blockers: execBlockers,
      preview
    });
  }

  const allowLiveApply = process.env.ADO_PREFLIGHT_ALLOW_CONTROLLER_APPLY === 'true'
    && req.body?.dryRun !== true;
  const planned = {
    ok: true,
    dryRun: !allowLiveApply,
    mode: 'apply_only',
    generationArtifactId: generationArtifact.id,
    fingerprint: continuity.fingerprint,
    aapConfigManifestFingerprint: manifest.fingerprint,
    controller: {
      hostname: host,
      organization: data?.aap?.organization || '',
      environment: generationArtifact.environment || data?.environment || '',
      project: lookup.project,
      scmCompare,
      playbookReadiness
    },
    preview,
    selectedComponents: manifest.selectedComponents || [],
    selectedComponentApps: manifest.selectedComponentApps || [],
    filesToApply: preview.filesToApply,
    filesExcluded: preview.filesExcluded,
    inventoryConfigFiles: (manifest.files || [])
      .filter((f) => f.kind === 'inventory' || /inventor/i.test(f.path))
      .map((f) => f.path),
    credentialConfigFiles: (manifest.files || [])
      .filter((f) => f.kind === 'credential' || /credential/i.test(f.path))
      .map((f) => f.path),
    scaffoldingFlags: flags,
    jobsLaunched: false,
    gitPushed: false,
    regenerated: false,
    message: allowLiveApply
      ? 'Applying Contoller configuration from the approved artifact manifest (no Git push, no job launch).'
      : 'Dry-run only — Contoller was not changed. Review the preview, then set ADO_PREFLIGHT_ALLOW_CONTROLLER_APPLY=true and omit dryRun to apply for real.'
  };

  if (!allowLiveApply) {
    event(
      `Contoller apply dry-run validated — ${preview.summary.files} manifest file(s), `
      + `${preview.summary.excludedFiles} excluded, `
      + `${preview.summary.create} create / ${preview.summary.update} update (idempotent)`
    );
    return res.json(planned);
  }

  // Live apply reuses the scaffolding engine with apply-only flags + manifest quarantine.
  event(
    `Contoller apply approved — applying ${preview.summary.files} artifact file(s); `
    + `quarantining ${preview.summary.excludedFiles} unrelated workspace file(s)`
  );
  req.body = {
    ...data,
    _applyOnly: true,
    approve: true
  };
  return handleScaffoldingRequest(req, res, {
    simulation: false,
    generateOnly: false,
    applyOnly: true,
    generationArtifactId: generationArtifact.id
  });
});

/**
 * Narrow Contoller HTTP helper for scoped JT launch / job status (not a general AAP client).
 */
function controllerHttpRequest(data, {
  method = 'GET',
  path: apiPath = '/',
  body = null,
  timeoutMs = 30000,
  accept = 'application/json'
} = {}) {
  const host = String(data?.aap?.hostname || '').trim().replace(/\/$/, '');
  const token = String(data?.aap?.oauth_token || '').trim();
  if (!host || !token) {
    return Promise.reject(new Error('Contoller hostname and OAuth token are required.'));
  }
  const url = `${host}${apiPath.startsWith('/') ? apiPath : `/${apiPath}`}`;
  // Lab Contollers often use private CAs — honor both verify_ssl=false and skip_tls_verify=true.
  const rejectUnauthorized = !(
    data?.aap?.verify_ssl === false
    || data?.aap?.skip_tls_verify === true
    || data?.openshift?.verify_ssl === false
    || data?.openshift?.skip_tls_verify === true
  );
  const payload = body == null ? null : Buffer.from(JSON.stringify(body), 'utf8');
  const acceptHeader = String(accept || '').trim() || 'application/json';
  return new Promise((resolve, reject) => {
    const lib = url.startsWith('https') ? https : http;
    const req = lib.request(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: acceptHeader,
        ...(payload
          ? { 'Content-Type': 'application/json', 'Content-Length': payload.length }
          : {})
      },
      rejectUnauthorized
    }, (resp) => {
      const chunks = [];
      resp.on('data', (c) => chunks.push(c));
      resp.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8') || '';
        let parsed = null;
        try {
          parsed = text ? JSON.parse(text) : {};
        } catch {
          parsed = { raw: text };
        }
        resolve({
          status: resp.statusCode || 0,
          body: parsed,
          text,
          contentType: String(resp.headers['content-type'] || '')
        });
      });
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error('Contoller request timed out')));
    if (payload) req.write(payload);
    req.end();
  });
}

const LAST_PUBLISHED_ADO_COLLECTION_PATH = path.join(workRoot, '.ado-last-published-ado-collection.json');

function currentAdoCollectionIdentity() {
  const archive = latestAdoCollectionArchive();
  if (!archive || !fs.existsSync(archive)) return null;
  const archiveName = path.basename(archive);
  const versionMatch = archiveName.match(/-(\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.]+)?)\.tar\.gz$/);
  return {
    version: versionMatch ? versionMatch[1] : '',
    sha256: crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex'),
    archive: archiveName
  };
}

function readLastPublishedAdoCollection() {
  try {
    const parsed = JSON.parse(fs.readFileSync(LAST_PUBLISHED_ADO_COLLECTION_PATH, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch (_err) {
    return null;
  }
}

function writeLastPublishedAdoCollection(identity) {
  if (!identity?.version || !identity?.sha256) return;
  fs.writeFileSync(LAST_PUBLISHED_ADO_COLLECTION_PATH, `${JSON.stringify({
    version: identity.version,
    sha256: identity.sha256,
    archive: identity.archive || '',
    recordedAt: new Date().toISOString()
  }, null, 2)}\n`);
}

const LAST_HUB_ADO_COLLECTION_PATH = path.join(workRoot, '.ado-last-hub-ado-collection.json');

function readLastHubAdoCollection() {
  try {
    const parsed = JSON.parse(fs.readFileSync(LAST_HUB_ADO_COLLECTION_PATH, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch (_err) {
    return null;
  }
}

function writeLastHubAdoCollection(identity) {
  if (!identity?.sha256) return;
  fs.writeFileSync(LAST_HUB_ADO_COLLECTION_PATH, `${JSON.stringify({
    version: identity.version || '',
    sha256: identity.sha256,
    repository: identity.repository || '',
    recordedAt: new Date().toISOString()
  }, null, 2)}\n`);
}

function readRequirementsFile(repoDir) {
  const requirementsPath = path.join(repoDir, 'collections', 'requirements.yml');
  if (!fs.existsSync(requirementsPath)) return '';
  return fs.readFileSync(requirementsPath, 'utf8');
}

function latestRequirementsStampFromGit(repoDir) {
  try {
    const hashes = execFileSync(
      'git',
      ['-C', repoDir, 'log', '--format=%H', '-n', '40', '--', 'collections/requirements.yml'],
      { encoding: 'utf8', timeout: 15000 }
    ).split('\n').map((line) => line.trim()).filter(Boolean);
    for (const hash of hashes) {
      const text = execFileSync(
        'git',
        ['-C', repoDir, 'show', `${hash}:collections/requirements.yml`],
        { encoding: 'utf8', timeout: 15000 }
      );
      const stamp = extractRequirementsStamp(text);
      if (stamp) return stamp;
    }
  } catch (_err) {
    return '';
  }
  return '';
}

function resolvePreviousRequirementsStamp(repoDir, capturedStamp = '') {
  return extractRequirementsStamp(readRequirementsFile(repoDir))
    || String(capturedStamp || '').trim()
    || latestRequirementsStampFromGit(repoDir);
}

function writeRequirementsText(repoDir, text) {
  const requirementsPath = path.join(repoDir, 'collections', 'requirements.yml');
  fs.mkdirSync(path.dirname(requirementsPath), { recursive: true });
  fs.writeFileSync(requirementsPath, text);
}

async function publishRequirementsIfChanged({
  repoDir,
  data,
  autoGitPush,
  gitToken,
  scmTool,
  gitSkipTlsVerify,
  commitMessage
} = {}) {
  if (autoGitPush !== true) {
    return { ok: true, pushed: false, reason: 'auto-push-off' };
  }
  const repoUrl = data?.aap?.git_url || data?.git?.url;
  const branch = data?.aap?.git_branch || data?.git?.branch || 'main';
  const pushed = await gitCommitAndPush({
    repoDir,
    repoUrl,
    branch,
    pathsToAdd: ['collections/requirements.yml'],
    commitMessage,
    token: gitToken,
    scmTool,
    gitUsername: data?.git?.username || '',
    gitSkipTlsVerify
  });
  return pushed;
}

async function syncControllerProject(data) {
  const lookup = await fetchControllerProjectScm(data);
  if (!lookup.ok || !lookup.project?.id) {
    return { ok: false, reason: lookup.reason || 'Controller project lookup failed.' };
  }
  const start = await controllerHttpRequest(data, {
    method: 'POST',
    path: `/api/controller/v2/projects/${lookup.project.id}/update/`,
    body: {},
    timeoutMs: 30000
  });
  if (start.status >= 300) {
    return { ok: false, reason: `Controller project update refused (HTTP ${start.status}).` };
  }
  const updateId = start.body?.id || start.body?.project_update;
  if (!updateId) {
    return { ok: false, reason: 'Controller did not return a project update id.' };
  }
  const update = await waitForControllerProjectUpdate(data, updateId);
  const stdoutResponse = await fetchControllerProjectUpdateStdout(data, updateId);
  return {
    ok: String(update?.status || '') === 'successful',
    updateId,
    status: update?.status || '',
    stdoutResponse,
    reason: String(update?.status || '') === 'successful'
      ? ''
      : `Controller project update ${updateId} finished with status ${update?.status || 'unknown'}.`
  };
}

function waitMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForControllerProjectUpdate(data, updateId, timeoutMs = 15 * 60 * 1000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const resp = await controllerHttpRequest(data, {
      path: `/api/controller/v2/project_updates/${updateId}/`
    });
    if (resp.status >= 400) {
      throw new Error(`Controller project update ${updateId} lookup failed (${resp.status}).`);
    }
    const status = String(resp.body?.status || '');
    if (['successful', 'failed', 'error', 'canceled'].includes(status)) {
      return resp.body;
    }
    await waitMs(3000);
  }
  throw new Error(`Controller project update ${updateId} did not finish within ${Math.round(timeoutMs / 1000)}s.`);
}

async function fetchControllerProjectUpdateStdout(data, updateId) {
  const out = await controllerHttpRequest(data, {
    path: `/api/controller/v2/project_updates/${updateId}/stdout/?format=txt`,
    timeoutMs: 45000,
    accept: 'text/plain'
  });
  return {
    status: out.status,
    text: typeof out.text === 'string' ? out.text : '',
    contentType: out.contentType || ''
  };
}

async function fetchControllerProjectUpdateEvents(data, updateId) {
  const events = [];
  let pathName = `/api/controller/v2/project_updates/${updateId}/events/?page_size=200`;
  for (let page = 0; page < 10 && pathName; page += 1) {
    const resp = await controllerHttpRequest(data, { path: pathName, timeoutMs: 45000 });
    if (resp.status >= 400) return events;
    const results = Array.isArray(resp.body?.results) ? resp.body.results : [];
    events.push(...results);
    const next = String(resp.body?.next || '');
    if (!next) break;
    try {
      const parsed = new URL(next, 'https://controller.invalid');
      pathName = `${parsed.pathname}${parsed.search}`;
    } catch {
      break;
    }
  }
  return events;
}

/**
 * Project-scoped Controller dependency refresh.
 * Changes collections/requirements.yml so Controller cannot reuse a stale
 * requirements cache, then verifies the project update actually installed
 * collections. Never deletes Hub collections, unrelated projects, or EEs.
 */
async function runControllerDependencyRefresh({
  data,
  repoDir,
  autoGitPush,
  gitToken,
  scmTool,
  gitSkipTlsVerify,
  collectionContentChanged = false,
  skipReason = '',
  alreadyPrepared = false
} = {}) {
  const reason = skipReason || refreshDecisionReason(data, { collectionContentChanged });
  if (skipReason || !shouldRefreshControllerDependencies(data, { collectionContentChanged })) {
    const outcome = {
      requested: false,
      ok: true,
      reason,
      collectionContentChanged: collectionContentChanged === true
    };
    return { ...outcome, recap: formatDependencyRefreshRecap(outcome) };
  }

  const fail = (error, extra = {}) => {
    const outcome = {
      requested: true,
      ok: false,
      reason,
      collectionContentChanged: collectionContentChanged === true,
      error,
      ...extra
    };
    return { ...outcome, recap: formatDependencyRefreshRecap(outcome) };
  };

  const requirementsPath = path.join(repoDir, 'collections', 'requirements.yml');
  if (!fs.existsSync(requirementsPath)) {
    return fail('collections/requirements.yml was not found in the generated bootstrap repository.');
  }

  if (alreadyPrepared !== true) {
    const stamp = new Date().toISOString();
    fs.writeFileSync(
      requirementsPath,
      stampRequirementsYaml(fs.readFileSync(requirementsPath, 'utf8'), stamp)
    );
    event(`Stamped collections/requirements.yml for Controller dependency refresh (${stamp})`);

    if (autoGitPush !== true) {
      return fail(
        'Dependency refresh stamped collections/requirements.yml, but automatic Git push is off. Publish the bootstrap repository, then refresh again so Controller can reinstall project dependencies.'
      );
    }

    const pushed = await publishRequirementsIfChanged({
      repoDir,
      data,
      autoGitPush,
      gitToken,
      scmTool,
      gitSkipTlsVerify,
      commitMessage: 'Refresh Controller project dependencies'
    });
    if (!pushed.ok) {
      return fail(pushed.error || 'Git commit/push of the dependency refresh stamp failed.');
    }
  }

  const lookup = await fetchControllerProjectScm(data);
  if (!lookup.ok || !lookup.project?.id) {
    return fail(lookup.reason || 'Controller project lookup failed.');
  }

  const start = await controllerHttpRequest(data, {
    method: 'POST',
    path: `/api/controller/v2/projects/${lookup.project.id}/update/`,
    body: {},
    timeoutMs: 30000
  });
  if (start.status >= 300) {
    return fail(`Controller project update refused (HTTP ${start.status}).`);
  }
  const updateId = start.body?.id || start.body?.project_update;
  if (!updateId) {
    return fail('Controller did not return a project update id.');
  }
  event(`Controller project dependency refresh started update=${updateId} project=${lookup.project.name}`);

  const update = await waitForControllerProjectUpdate(data, updateId);
  const stdoutResponse = await fetchControllerProjectUpdateStdout(data, updateId);
  const stdoutInspected = inspectProjectUpdateStdoutResponse(stdoutResponse);
  let events = null;
  if (!stdoutInspected.ok || interpretProjectUpdateStdout(stdoutInspected.text || '').verified !== true) {
    events = await fetchControllerProjectUpdateEvents(data, updateId);
  }
  const interpreted = verifyDependencyInstallation({ stdoutResponse, events });
  const updateOk = String(update?.status || '') === 'successful';
  if (!updateOk) {
    return fail(
      `Controller project update ${updateId} finished with status ${update?.status || 'unknown'}.`,
      {
        updateId,
        skipped: interpreted.skipped,
        installed: interpreted.installed,
        verification: REFRESH_VERIFICATION.installFailed,
        stdoutResponse
      }
    );
  }
  if (interpreted.installed !== true) {
    return fail(interpreted.reason, {
      updateId,
      skipped: interpreted.skipped,
      installed: false,
      verification: interpreted.verification || REFRESH_VERIFICATION.unverified,
      verificationReason: interpreted.reason,
      stdoutResponse
    });
  }

  const outcome = {
    requested: true,
    ok: true,
    reason,
    collectionContentChanged: collectionContentChanged === true,
    updateId,
    installed: true,
    skipped: false,
    verification: REFRESH_VERIFICATION.installed,
    projectSync: 'successful',
    dependencyInstallation: 'installed',
    stdoutResponse
  };
  return { ...outcome, recap: formatDependencyRefreshRecap(outcome) };
}

/**
 * Generation rewrites collections/requirements.yml and drops any previous
 * stamp. Restore or replace that stamp after generation, then publish it
 * before the Controller dependency decision that determines cache reuse.
 */
async function prepareGeneratedRequirementsStamp({
  data,
  repoDir,
  previousStamp,
  refreshRequested,
  autoGitPush,
  gitToken,
  scmTool,
  gitSkipTlsVerify
} = {}) {
  const requirementsPath = path.join(repoDir, 'collections', 'requirements.yml');
  if (!fs.existsSync(requirementsPath)) {
    return {
      ok: false,
      changed: false,
      stamp: '',
      error: 'collections/requirements.yml was not found in the generated bootstrap repository.'
    };
  }
  const before = fs.readFileSync(requirementsPath, 'utf8');
  const stamp = refreshRequested ? new Date().toISOString() : String(previousStamp || '').trim();
  const after = applyGeneratedRequirementsStamp(before, {
    refresh: refreshRequested === true,
    previousStamp,
    stamp
  });
  const changed = after !== before;
  if (changed) {
    fs.writeFileSync(requirementsPath, after);
    if (refreshRequested) {
      event(`Stamped collections/requirements.yml for Controller dependency refresh (${stamp})`);
    } else if (stamp) {
      event(`Preserved Controller dependency refresh stamp in collections/requirements.yml (${stamp})`);
    }
  }
  if (changed && autoGitPush === true) {
    const pushed = await publishRequirementsIfChanged({
      repoDir,
      data,
      autoGitPush,
      gitToken,
      scmTool,
      gitSkipTlsVerify,
      commitMessage: refreshRequested
        ? 'Refresh Controller project dependencies'
        : 'Preserve Controller dependency refresh stamp'
    });
    if (!pushed.ok) {
      return {
        ok: false,
        changed: true,
        stamp,
        pushed: false,
        error: pushed.error || 'Git commit/push of collections/requirements.yml failed.'
      };
    }
    return { ok: true, changed: true, stamp, pushed: true, text: after };
  }
  if (refreshRequested && autoGitPush !== true) {
    return {
      ok: false,
      changed,
      stamp,
      pushed: false,
      error: 'Dependency refresh stamped collections/requirements.yml, but automatic Git push is off. Publish the bootstrap repository, then refresh again so Controller can reinstall project dependencies.'
    };
  }
  return { ok: true, changed, stamp, pushed: false, text: after };
}

async function findProvisionVirtJobTemplate(data) {
  const {
    PROVISION_VIRT_JT_PLAYBOOK,
    PROVISION_VIRT_JT_NAME_HINT
  } = await import('./src/openshiftVirtProvisioning.mjs');
  const org = String(data?.aap?.organization || '').trim();
  const projectName = String(data?.aap?.project || '').trim();
  const search = encodeURIComponent(PROVISION_VIRT_JT_NAME_HINT);
  const listed = await controllerHttpRequest(data, {
    path: `/api/controller/v2/job_templates/?search=${search}&page_size=50`
  });
  if (listed.status >= 400) {
    return {
      ok: false,
      error: `Contoller job template lookup failed (${listed.status}).`,
      detail: listed.body
    };
  }
  const results = Array.isArray(listed.body?.results) ? listed.body.results : [];
  const playbookMatches = results.filter((jt) => jt.playbook === PROVISION_VIRT_JT_PLAYBOOK);
  let match = playbookMatches.find((jt) => {
    const jtOrg = jt?.summary_fields?.organization?.name || '';
    const jtProject = jt?.summary_fields?.project?.name || '';
    return (!org || jtOrg === org) && (!projectName || jtProject === projectName);
  }) || playbookMatches[0] || null;
  if (!match) {
    return {
      ok: false,
      error: `No Contoller job template found for playbook ${PROVISION_VIRT_JT_PLAYBOOK}.`,
      fix: 'Run Generate → Publish → Sync → Apply so the Provision OpenShift Virt VM job template exists.'
    };
  }
  const survey = await controllerHttpRequest(data, {
    path: `/api/controller/v2/job_templates/${match.id}/survey_spec/`
  });
  const creds = await controllerHttpRequest(data, {
    path: `/api/controller/v2/job_templates/${match.id}/credentials/`
  });
  return {
    ok: true,
    jobTemplate: {
      id: match.id,
      name: match.name,
      playbook: match.playbook,
      project: match.project,
      inventory: match.inventory,
      survey_enabled: match.survey_enabled,
      organization: match?.summary_fields?.organization?.name || '',
      projectName: match?.summary_fields?.project?.name || '',
      inventoryName: match?.summary_fields?.inventory?.name || '',
      url: `${String(data.aap.hostname).replace(/\/$/, '')}/#/templates/job_template/${match.id}`
    },
    survey: survey.status < 400 ? survey.body : { spec: [] },
    credentials: Array.isArray(creds.body?.results) ? creds.body.results.map((c) => ({
      id: c.id,
      name: c.name,
      kind: c.kind || c?.summary_fields?.credential_type?.name
    })) : []
  };
}

function loadVirtGroupVarsSnapshot(repoDir, envName) {
  if (!repoDir || !envName) return {};
  const file = path.join(repoDir, 'group_vars', 'all', envName, 'vars_openshift_virt.yml');
  if (!fs.existsSync(file)) return {};
  try {
    const text = fs.readFileSync(file, 'utf8');
    const out = {};
    for (const line of text.split('\n')) {
      const m = line.match(/^(provision_openshift_virt_[A-Za-z0-9_]+):\s*(.*)$/);
      if (!m) continue;
      let value = m[2].trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      // Bootstrap moves internal hostnames and addresses into Ansible Vault and leaves a
      // "{{ vault_topology_... }}" reference. A reference is not a launch value, and this
      // reader does not decrypt, so leave it out. The generated playbook then fills the value from
      // the encrypted environment configuration (blank survey answers fall back to it).
      if (value.includes('{{')) continue;
      out[m[1]] = value;
    }
    return out;
  } catch {
    return {};
  }
}

async function buildProvisionVirtLaunchContext(reqBody = {}) {
  const data = normalizePreflightPayload(reqBody || {});
  const {
    buildControllerLaunchPayload
  } = await import('./src/openshiftVirtProvisioning.mjs');
  const repoDir = resolvePublicationRepoDir(reqBody || {})
    || generationArtifact?.repoDir
    || path.join(workRoot, 'bootstrap-sample');
  // Step 1 Environment Type only — never invent a second env selector or default to "dev".
  const envName = String(data.environment || data.env || '').trim();
  const groupVarsSnapshot = envName ? loadVirtGroupVarsSnapshot(repoDir, envName) : {};
  const built = buildControllerLaunchPayload(data, {
    groupVarsSnapshot,
    env: envName || undefined,
    repoDir
  });
  return { data, repoDir, envName, built };
}

/**
 * Preview OpenShift Virt Contoller launch (no job created).
 * POST /api/controller/jobs/provision-virt/preview
 */
app.post('/api/controller/jobs/provision-virt/preview', async (req, res) => {
  try {
    const ctx = await buildProvisionVirtLaunchContext(req.body || {});
    const { built, envName, repoDir } = ctx;
    const jt = await findProvisionVirtJobTemplate(ctx.data);
    if (!jt.ok) {
      return res.status(409).json({
        ok: false,
        error: jt.error,
        fix: jt.fix,
        preview: built,
        environment: {
          selected: envName || null,
          source: 'Step 1 Environment Type',
          apiHost: built.validation.effective?.summary?.apiHost || null,
          repoDir
        },
        jobsLaunched: false
      });
    }
    const vaultCred = (jt.credentials || []).find((c) => /vault/i.test(c.kind || '') || /vault/i.test(c.name || ''));
    const credentialWarnings = [];
    if (!vaultCred) {
      credentialWarnings.push(
        'Job template has no vault credential attached. Contoller cannot decrypt vault_openshift.yml for the Step 1 environment.'
      );
    }
    const extraVars = built.launch.extra_vars || {};
    const authLeak = Object.keys(extraVars).filter((k) =>
      /token|password|secret|api_host|skip_tls|K8S_AUTH/i.test(k));
    if (authLeak.length) {
      return res.status(500).json({
        ok: false,
        error: `Refusing preview: auth-related keys leaked into extra_vars (${authLeak.join(', ')}).`,
        jobsLaunched: false
      });
    }
    return res.json({
      ok: built.validation.ok,
      mode: 'provision_virt_preview',
      jobsLaunched: false,
      canLaunch: built.validation.canLaunch && jt.ok,
      errors: built.validation.errors,
      warnings: [...built.validation.warnings, ...credentialWarnings],
      effective: built.validation.effective.summary,
      ansibleVars: built.launch.extra_vars,
      advancedVariableMap: built.validation.effective.advancedVariableMap,
      collectionNotes: built.collectionNotes,
      environment: {
        selected: envName || null,
        source: 'Step 1 Environment Type',
        apiHost: built.validation.effective?.summary?.apiHost || null,
        apiHostSource: built.validation.effective?.summary?.apiHostSource || null,
        authSource: built.validation.effective?.summary?.authSource || null,
        repoDir
      },
      jobTemplate: jt.jobTemplate,
      surveyQuestions: Array.isArray(jt.survey?.spec)
        ? jt.survey.spec.map((q) => ({
          variable: q.variable,
          question: q.question_name,
          default: q.default,
          type: q.type,
          required: q.required
        }))
        : [],
      credentials: jt.credentials,
      message: built.validation.ok
        ? 'Launch preview ready. Contoller was not changed and no job was started.'
        : 'Launch preview blocked until required values are fixed.'
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: redactSecretsForLog(err.message || String(err)),
      jobsLaunched: false
    });
  }
});

/**
 * Explicitly launch the configured OpenShift Virt Contoller job template.
 * Requires approve=true. Never called from Generate/Publish/Sync/Apply.
 */
app.post('/api/controller/jobs/provision-virt/launch', async (req, res) => {
  const approve = req.body?.approve === true || req.body?.confirm === true;
  if (!approve) {
    return res.status(400).json({
      ok: false,
      error: 'Provisioning launch requires explicit approval.',
      fix: 'Review the effective configuration preview, then confirm Launch.',
      jobsLaunched: false
    });
  }
  if (req.body?.dryRun === true) {
    return res.status(400).json({
      ok: false,
      error: 'dryRun is not valid on launch. Use /preview first.',
      jobsLaunched: false
    });
  }

  try {
    const ctx = await buildProvisionVirtLaunchContext(req.body || {});
    const { data, built, envName } = ctx;
    if (!built.validation.ok) {
      return res.status(400).json({
        ok: false,
        error: `Provisioning launch blocked: ${built.validation.errors.join('; ')}`,
        errors: built.validation.errors,
        warnings: built.validation.warnings,
        environment: {
          selected: envName || null,
          source: 'Step 1 Environment Type',
          apiHost: built.validation.effective?.summary?.apiHost || null
        },
        jobsLaunched: false
      });
    }

    const jt = await findProvisionVirtJobTemplate(data);
    if (!jt.ok) {
      return res.status(409).json({
        ok: false,
        error: jt.error,
        fix: jt.fix,
        jobsLaunched: false
      });
    }

    // Optional safety: require expected JT id when caller supplies one (Phase-A = 452).
    const expectedId = Number(req.body?.jobTemplateId || req.body?.expectedJobTemplateId || 0);
    if (expectedId && Number(jt.jobTemplate.id) !== expectedId) {
      return res.status(409).json({
        ok: false,
        error: `Resolved job template id ${jt.jobTemplate.id} does not match expected ${expectedId}.`,
        jobTemplate: jt.jobTemplate,
        jobsLaunched: false
      });
    }

    const authLeak = Object.keys(built.launch.extra_vars || {}).filter((k) =>
      /token|password|secret|api_host|skip_tls|K8S_AUTH/i.test(k));
    if (authLeak.length) {
      return res.status(500).json({
        ok: false,
        error: `Refusing launch: auth-related keys in extra_vars (${authLeak.join(', ')}).`,
        jobsLaunched: false
      });
    }

    event(
      `Provisioning launch approved for JT ${jt.jobTemplate.id} (${jt.jobTemplate.name}) `
      + `env=${built.launch.extra_vars.env} `
      + `vm=${built.launch.extra_vars.provision_openshift_virt_vm_name} `
      + `ns=${built.launch.extra_vars.provision_openshift_virt_namespace}`
    );

    const launchResp = await controllerHttpRequest(data, {
      method: 'POST',
      path: `/api/controller/v2/job_templates/${jt.jobTemplate.id}/launch/`,
      body: {
        extra_vars: built.launch.extra_vars
      },
      timeoutMs: 60000
    });

    if (launchResp.status >= 400) {
      event(`Provisioning launch failed HTTP ${launchResp.status}`);
      return res.status(launchResp.status >= 400 && launchResp.status < 600 ? launchResp.status : 502).json({
        ok: false,
        error: launchResp.body?.detail
          || launchResp.body?.extra_vars
          || `Contoller launch failed (${launchResp.status}).`,
        detail: launchResp.body,
        jobTemplate: jt.jobTemplate,
        jobsLaunched: false,
        fix: 'Check Contoller credentials, survey required fields, and vault OpenShift token.'
      });
    }

    const jobId = launchResp.body?.id || launchResp.body?.job || null;
    const aapHost = String(data.aap.hostname || '').replace(/\/$/, '');
    const jobUrl = jobId ? `${aapHost}/#/jobs/playbook/${jobId}` : null;
    event(`Provisioning job started id=${jobId}`);
    return res.status(202).json({
      ok: true,
      mode: 'provision_virt_launch',
      jobsLaunched: true,
      job: {
        id: jobId,
        status: launchResp.body?.status || 'pending',
        url: jobUrl
      },
      jobTemplate: jt.jobTemplate,
      effective: built.validation.effective.summary,
      ansibleVars: built.launch.extra_vars,
      warnings: built.validation.warnings,
      message: `Launched ${jt.jobTemplate.name}. Contoller job ${jobId || '(unknown)'}.`
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: redactSecretsForLog(err.message || String(err)),
      jobsLaunched: false
    });
  }
});

/**
 * Poll a Contoller job started by Preflight provisioning launch.
 */
app.get('/api/controller/jobs/:id', async (req, res) => {
  try {
    const data = normalizePreflightPayload(req.query?.aap
      ? { aap: JSON.parse(String(req.query.aap)) }
      : (req.headers['x-ado-aap'] ? JSON.parse(String(req.headers['x-ado-aap'])) : {}));
    // Prefer body-less GET with query host/token from common form fields if provided.
    const host = String(req.query.host || data?.aap?.hostname || '').trim();
    const token = String(req.query.token || data?.aap?.oauth_token || '').trim();
    const verify = req.query.verify_ssl === 'true';
    const aap = {
      hostname: host,
      oauth_token: token,
      verify_ssl: verify
    };
    if (!aap.hostname || !aap.oauth_token) {
      return res.status(400).json({
        ok: false,
        error: 'Provide Contoller host and token as query params host & token (or import session).'
      });
    }
    const jobId = String(req.params.id || '').replace(/[^\d]/g, '');
    if (!jobId) {
      return res.status(400).json({ ok: false, error: 'Job id required.' });
    }
    const jobResp = await controllerHttpRequest(aap, {
      path: `/api/controller/v2/jobs/${jobId}/`
    });
    if (jobResp.status >= 400) {
      return res.status(jobResp.status).json({
        ok: false,
        error: jobResp.body?.detail || `Job lookup failed (${jobResp.status})`,
        detail: jobResp.body
      });
    }
    let stdout = '';
    try {
      const out = await controllerHttpRequest(aap, {
        path: `/api/controller/v2/jobs/${jobId}/stdout/?format=txt`,
        timeoutMs: 45000
      });
      stdout = typeof out.text === 'string' ? out.text : '';
      if (!stdout && out.body?.raw) stdout = String(out.body.raw);
    } catch {
      stdout = '';
    }
    const aapHost = aap.hostname.replace(/\/$/, '');
    return res.json({
      ok: true,
      job: {
        id: jobResp.body.id,
        name: jobResp.body.name,
        status: jobResp.body.status,
        failed: jobResp.body.failed,
        started: jobResp.body.started,
        finished: jobResp.body.finished,
        elapsed: jobResp.body.elapsed,
        url: `${aapHost}/#/jobs/playbook/${jobResp.body.id}`,
        playbook: jobResp.body.playbook,
        extra_vars: jobResp.body.extra_vars
      },
      stdoutTail: stdout.slice(-12000),
      recovery: jobResp.body.failed
        ? [
          'Open the Contoller job link and inspect the failed task.',
          'Confirm Multus NAD, StorageClass, and DataSource still exist.',
          'Confirm vault OpenShift token is valid for the target cluster.',
          'Fix values in Preflight, re-run Validate launch preview, then Launch again.'
        ]
        : []
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: redactSecretsForLog(err.message || String(err))
    });
  }
});

/** Prefer POST for job status when browser holds full AAP creds in JSON body. */
app.post('/api/controller/jobs/:id/status', async (req, res) => {
  try {
    const data = normalizePreflightPayload(req.body || {});
    const jobId = String(req.params.id || '').replace(/[^\d]/g, '');
    if (!jobId) {
      return res.status(400).json({ ok: false, error: 'Job id required.' });
    }
    const jobResp = await controllerHttpRequest(data, {
      path: `/api/controller/v2/jobs/${jobId}/`
    });
    if (jobResp.status >= 400) {
      return res.status(jobResp.status).json({
        ok: false,
        error: jobResp.body?.detail || `Job lookup failed (${jobResp.status})`,
        detail: jobResp.body
      });
    }
    let stdout = '';
    try {
      const out = await controllerHttpRequest(data, {
        path: `/api/controller/v2/jobs/${jobId}/stdout/?format=txt`,
        timeoutMs: 45000
      });
      stdout = typeof out.text === 'string' ? out.text : (out.body?.raw || '');
    } catch {
      stdout = '';
    }
    const aapHost = String(data.aap.hostname || '').replace(/\/$/, '');
    return res.json({
      ok: true,
      job: {
        id: jobResp.body.id,
        name: jobResp.body.name,
        status: jobResp.body.status,
        failed: jobResp.body.failed,
        started: jobResp.body.started,
        finished: jobResp.body.finished,
        elapsed: jobResp.body.elapsed,
        url: `${aapHost}/#/jobs/playbook/${jobResp.body.id}`,
        playbook: jobResp.body.playbook,
        extra_vars: jobResp.body.extra_vars
      },
      stdoutTail: String(stdout).slice(-12000),
      recovery: jobResp.body.failed
        ? [
          'Open the Contoller job link and inspect the failed task.',
          'Confirm Multus NAD, StorageClass, and DataSource still exist.',
          'Confirm vault OpenShift token is valid for the target cluster.',
          'Fix values in Preflight, re-run Validate launch preview, then Launch again.'
        ]
        : []
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: redactSecretsForLog(err.message || String(err))
    });
  }
});

// Review tokens: a stale-plan detector, not authorization. The key is random per process and lives
// only in memory (src/reviewToken.mjs). The app has no authenticated user or session, so nothing
// is bound to an identity. A restart or another replica cannot honor a token.
const reviewTokens = createReviewTokenService({
  ttlSeconds: process.env.PREFLIGHT_REVIEW_TOKEN_TTL_SECONDS
});

/**
 * Run plan preview (C1). Resolves what a run scope WOULD do and returns it. Nothing else.
 *
 * Body: { payload: <wizard configuration>, run_scope?: { mode, entry, includeActions, excludeActions } }
 * Reply: included, excluded, dependencies, conflicts, limitations, side effects, issues with
 * Edit targets, and whether the scope is executable. Never the effective configuration, never a
 * credential or a hash. Writes no file, starts no Bootstrap, calls no AAP or cluster API.
 * `execution.enabled` is the server's capability for the scope; `executable` is the plan's.
 */
app.post('/api/run-plan/preview', (req, res) => {
  // Review tokens are in the body of this response: never cache, on any outcome.
  res.set('Cache-Control', 'no-store');
  let result;
  try {
    result = previewRunScope({
      payload: req.body?.payload,
      runScope: req.body?.run_scope,
      // The server's own selection prune, so the preview shows what a run would really keep.
      normalizeSelection: (copy) => pruneInactiveComponentApps(copy),
      // The server's full normalization, applied to a copy, so the plan is verified against
      // the payload the engine would receive.
      normalizePayload: (copy) => normalizePreflightPayload(copy),
      reviewTokens,
      // Capability only: does this server accept a focused scope on POST /api/bootstrap.
      focusedExecution: { enabled: focusedEligibleFor('bootstrap') }
    });
  } catch (error) {
    // Do not echo the message: it could quote configuration.
    return res.status(500).json({ ok: false, code: 'preview-failed', error: 'The run plan could not be resolved.' });
  }
  return res.status(result.status).json(result.body);
});

/**
 * Is a review still current (C2)? Body: { payload, run_scope?, review_token }.
 * Resolves the plan again from the submitted request and compares it with the review. Read-only:
 * it does not consume the token, write a file, call AAP or a cluster, or start anything.
 * 200 valid; 400 malformed request or token; 409 stale review with a reason. A stale review never
 * returns a replacement plan or token: ask for a new preview.
 */
app.post('/api/run-plan/verify-review', (req, res) => {
  res.set('Cache-Control', 'no-store');
  let result;
  try {
    result = verifyRunScopeReview({
      payload: req.body?.payload,
      runScope: req.body?.run_scope,
      reviewToken: req.body?.review_token,
      normalizeSelection: (copy) => pruneInactiveComponentApps(copy),
      normalizePayload: (copy) => normalizePreflightPayload(copy),
      reviewTokens,
      consume: false
    });
  } catch (error) {
    return res.status(500).json({ ok: false, code: 'review-check-failed', error: 'The review could not be checked.' });
  }
  return res.status(result.status).json(result.body);
});

app.post('/api/bootstrap', async (req, res) => {
  publicationCandidate = null;
  setGenerationArtifact(null);
  return handleScaffoldingRequest(req, res, { simulation: false, generateOnly: false });
});

/** Real local generation only — no Contoller apply, Git push, Hub, or infra deploy. */
app.post('/api/bootstrap/simulate', async (req, res) => {
  publicationCandidate = null;
  setGenerationArtifact(null);
  return handleScaffoldingRequest(req, res, { simulation: true, generateOnly: false });
});

/**
 * Generate Only — publishable artifacts on the real bootstrap clone.
 * Never pushes Git, never applies Contoller, never syncs projects, never launches jobs.
 * Distinct from Simulation (disposable workspace).
 */
app.post('/api/bootstrap/generate-only', async (req, res) => {
  publicationCandidate = null;
  setGenerationArtifact(null);
  return handleScaffoldingRequest(req, res, { simulation: false, generateOnly: true });
});

/** Workflow continuity snapshot for progressive UI / regression checks. */
app.get('/api/workflow/state', async (_req, res) => {
  const { recommendNextWorkflowAction } = await import('./src/bootstrapSafety.mjs');
  const next = recommendNextWorkflowAction({
    generationMode: generationArtifact?.mode || '',
    hasCandidate: Boolean(publicationCandidate && !publicationCandidate.published),
    published: Boolean(generationArtifact?.publishedAt || publicationCandidate?.published),
    synced: Boolean(generationArtifact?.syncedAt),
    applied: Boolean(generationArtifact?.appliedAt)
  });
  return res.json({
    ok: true,
    generationArtifact,
    publicationCandidate: publicationCandidate
      ? {
        id: publicationCandidate.id,
        mode: publicationCandidate.mode,
        published: Boolean(publicationCandidate.published),
        summary: publicationCandidate.summary || null
      }
      : null,
    nextAction: next
  });
});

/**
 * Encrypt Preflight JSON with ansible-vault for Download Encrypted JSON.
 * Password via vault-password-file only; never logged or returned.
 * Does not touch Git publish / Run History.
 */
app.post('/api/json/vault/encrypt', async (req, res) => {
  try {
    const vault = await import('./src/preflightVaultJson.mjs');
    const password = String(req.body?.vault_password ?? '');
    const payload = req.body?.payload;
    if (!password) {
      return res.status(400).json({ error: 'Vault password is required.', code: 'VAULT_PASSWORD_REQUIRED' });
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return res.status(400).json({ error: 'Configuration payload must be a JSON object.', code: 'INVALID_PAYLOAD' });
    }
    // Do not write payload/password into latestLog / events / history.
    const { ciphertext, bytes } = await vault.encryptPreflightJson(payload, password);
    const environment = String(payload.environment || 'env');
    const filename = vault.suggestedVaultJsonFilename({ environment });
    return res.json({ ciphertext, bytes, filename, encrypted: true });
  } catch (err) {
    const code = err.code || 'VAULT_ENCRYPT_FAILED';
    const status = code === 'VAULT_PASSWORD_REQUIRED' || code === 'INVALID_PAYLOAD' ? 400 : 500;
    return res.status(status).json({
      error: err.message || 'Vault encrypt failed.',
      code
    });
  }
});

/**
 * Decrypt Ansible Vault Preflight JSON for Import Encrypted JSON.
 * Always requires a password from the request (never reuses server state).
 * Does not apply form state — client runs the normal import pipeline.
 */
app.post('/api/json/vault/decrypt', async (req, res) => {
  try {
    const vault = await import('./src/preflightVaultJson.mjs');
    const password = String(req.body?.vault_password ?? '');
    const ciphertext = String(req.body?.ciphertext ?? '');
    if (!password) {
      return res.status(400).json({ error: 'Vault password is required.', code: 'VAULT_PASSWORD_REQUIRED' });
    }
    if (!ciphertext.trim()) {
      return res.status(400).json({ error: 'Encrypted file is empty.', code: 'EMPTY_CIPHERTEXT' });
    }
    const { payload } = await vault.decryptPreflightJson(ciphertext, password);
    return res.json({ payload, decrypted: true });
  } catch (err) {
    const code = err.code || 'VAULT_DECRYPT_FAILED';
    const status = (
      code === 'VAULT_PASSWORD_REQUIRED'
      || code === 'EMPTY_CIPHERTEXT'
      || code === 'NOT_VAULT'
      || code === 'INVALID_JSON'
      || code === 'INVALID_PREFLIGHT'
      || code === 'VAULT_DECRYPT_FAILED'
    ) ? 400 : 500;
    return res.status(status).json({
      error: err.message || 'Vault decrypt failed.',
      code
    });
  }
});

app.post('/api/publish', async (req, res) => {
  return handlePublishEncryptedJsonRequest(req, res);
});

/**
 * Encrypt current preflight JSON with ansible-vault (Vault password from form)
 * and push only ado-preflight-<env>.json.vault.yml to the Project Git repo.
 * Never pushes plaintext ado-preflight-*.json.
 */
async function handlePublishEncryptedJsonRequest(req, res) {
  latestLog = '';
  latestEvents = '';
  latestDebug = {
    repoDir: '',
    preflightPath: '',
    extraVarsPath: '',
    normalizedPayload: null,
    selectedComponents: '',
    selectedComponentApps: [],
    result: null
  };

  event('Publish encrypted JSON started');

  const data = normalizePreflightPayload(req.body || {});
  const verifySslProblem = checkOpenShiftVerifySsl(data);
  if (verifySslProblem) {
    event('Publish failed: invalid openshift.oauth_rhbk.verify_ssl');
    return res.status(400).json({ error: verifySslProblem });
  }
  const envName = data.environment || 'prod';
  const repoUrl = cleanGitRemoteUrl(data?.aap?.git_url || data?.git?.url || '');
  const branch = String(data?.aap?.git_branch || data?.git?.branch || 'main').trim() || 'main';
  const gitToken = data?.git?.token || '';
  const vaultPassword = String(data?.aap?.vault_password || data.vault_password || '').trim();
  const gitSkipTlsVerify = data?.git?.skip_tls_verify === true;
  const scmTool = String(data?.scm_tool || 'gitlab').trim().toLowerCase();

  if (!repoUrl) {
    event('Publish failed: missing Project Git Source URL');
    return res.status(400).json({ error: 'Missing Project Git Source URL (Git Configuration).' });
  }
  if (!gitToken) {
    event('Publish failed: Git token required');
    return res.status(400).json({
      status: 'failed',
      exitCode: 2,
      error: 'Git token is required to push the encrypted preflight JSON.'
    });
  }
  if (!vaultPassword) {
    event('Publish failed: vault password required');
    return res.status(400).json({
      status: 'failed',
      exitCode: 2,
      error: 'Vault password is required (Credentials → Vault / AAP vault password).'
    });
  }

  const selectedComponentApps = selectedComponentAppsFrom(data);
  data.selected_component_apps = selectedComponentApps;
  pruneSelectedPayload(data, selectedComponentApps);
  latestDebug.normalizedPayload = redactSecrets(data);
  latestDebug.selectedComponents = Array.isArray(data.components) ? data.components.join(',') : '';
  latestDebug.selectedComponentApps = selectedComponentApps;

  const repoDir = path.join(workRoot, 'bootstrap-sample');
  const plainFile = `ado-preflight-${envName}.json`;
  const vaultFile = `${plainFile}.vault.yml`;
  const plainPath = path.join(repoDir, plainFile);
  const vaultPath = path.join(repoDir, vaultFile);
  latestDebug.repoDir = repoDir;
  latestDebug.preflightPath = vaultPath;

  append(`\nMode: publish-encrypted-json\n`);
  append(`Git URL: ${repoUrl}\n`);
  append(`Git branch: ${branch}\n`);
  append(`Vault file: ${vaultFile}\n`);
  event(`Encrypting and pushing ${vaultFile} to ${repoUrl} (${branch})`);

  const prepared = await prepareGitAuthAndClone({
    repoUrl,
    branch,
    repoDir,
    token: gitToken,
    scmTool,
    gitUsername: data?.git?.username || '',
    gitSkipTlsVerify,
    gitName: data?.git?.name || 'ADO Preflight UI',
    gitEmail: data?.git?.email || 'ado-preflight@localhost',
    cleanRepoDir: true
  });

  if (!prepared.ok) {
    event(`Publish failed during git clone exitCode=${prepared.code}`);
    latestDebug.result = {
      status: 'failed',
      exitCode: prepared.code,
      mode: 'publish',
      repoDir,
      error: prepared.error
    };
    return res.json(latestDebug.result);
  }

  ensurePreflightSecretsGitignore(repoDir);

  event(`Writing plaintext ${plainFile} (local only; will encrypt then remove)`);
  fs.writeFileSync(plainPath, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });

  event('Encrypting preflight JSON with ansible-vault (temporary Vault password file outside the Git checkout)');
  const vaultRuntime = await loadVaultRuntime();
  let encryptCode;
  try {
    encryptCode = await vaultRuntime.withVaultPasswordFile(vaultPassword, handle => runStream(
      'ansible-vault',
      ['encrypt', plainFile, '--vault-password-file', handle.path],
      repoDir,
      'Encrypting preflight JSON'
    ));
  } catch (err) {
    try { fs.rmSync(plainPath, { force: true }); } catch (_err) { /* ignore */ }
    event(`Publish failed: could not prepare the temporary Vault password file: ${err.message}`);
    latestDebug.result = {
      status: 'failed',
      exitCode: 2,
      mode: 'publish',
      repoDir,
      error: 'Could not prepare the temporary Vault password file.'
    };
    return res.json(latestDebug.result);
  }

  if (encryptCode !== 0) {
    try { fs.rmSync(plainPath, { force: true }); } catch (_err) { /* ignore */ }
    event(`Publish failed during ansible-vault encrypt exitCode=${encryptCode}`);
    latestDebug.result = {
      status: 'failed',
      exitCode: encryptCode,
      mode: 'publish',
      repoDir,
      error: 'ansible-vault encrypt failed. Check logs / Vault password.'
    };
    return res.json(latestDebug.result);
  }

  // Encrypted content stays in plainFile name until rename → *.json.vault.yml
  try {
    if (fs.existsSync(vaultPath)) fs.rmSync(vaultPath, { force: true });
    fs.renameSync(plainPath, vaultPath);
  } catch (err) {
    event(`Publish failed renaming to ${vaultFile}: ${err.message}`);
    latestDebug.result = {
      status: 'failed',
      exitCode: 2,
      mode: 'publish',
      error: err.message
    };
    return res.json(latestDebug.result);
  }

  const pushed = await gitCommitAndPush({
    repoDir,
    repoUrl,
    branch,
    pathsToAdd: ['.gitignore', vaultFile],
    commitMessage: `Add encrypted preflight JSON ${vaultFile}`,
    token: gitToken,
    scmTool,
    gitUsername: data?.git?.username || '',
    gitSkipTlsVerify
  });

  // Keep vaulted file; never leave plaintext beside it.
  try { fs.rmSync(plainPath, { force: true }); } catch (_err) { /* ignore */ }

  event(`Publish encrypted JSON finished exitCode=${pushed.code}`);
  latestDebug.result = {
    status: pushed.ok ? 'complete' : 'failed',
    exitCode: pushed.code,
    mode: 'publish',
    repoDir,
    preflightFile: vaultFile,
    branch,
    encryptJson: true,
    gitTokenProvided: Boolean(gitToken),
    bootstrapRecap: [
      '',
      '=== ADO Publish Recap ===',
      'Mode: push encrypted preflight JSON only',
      `Git: ${repoUrl}`,
      `Branch: ${branch}`,
      `File: ${vaultFile}`,
      'Encrypted: yes (ansible-vault)',
      'Plaintext ado-preflight-*.json: not committed',
      'Bootstrap: skipped',
      ''
    ].join('\n'),
    error: pushed.error || undefined
  };

  return res.json(latestDebug.result);
}

/**
 * Which execution this request is, for eligibility. Derived the same way the handler derives its
 * modes below (route option, body flag or query), so a body flag cannot move a request to a more
 * permissive label: only a plain Bootstrap request is 'bootstrap'.
 */
function resolveExecutionEndpoint(options, body, query) {
  const flag = (value) => value === true || value === '1' || value === 'true';
  const applyOnly = options.applyOnly === true || body?._applyOnly === true || body?.apply_only === true;
  if (applyOnly) return 'apply-only';
  if (options.generateOnly === true || body?.generate_only === true || body?.generateOnly === true || flag(query?.generate_only)) {
    return 'generate-only';
  }
  if (options.simulation === true || body?.simulation === true || body?._simulation === true || flag(query?.simulation)) {
    return 'simulation';
  }
  return 'bootstrap';
}

const focusedEligibleFor = (endpoint) => FOCUSED_EXECUTION_ENABLED === true && FOCUSED_EXECUTION_ENDPOINTS.includes(endpoint);

/**
 * Admission lock. The handler awaits (imports, AAP ping) between its first busy check and the
 * moment it marks Bootstrap running, and it writes shared run state (`latestLog`, `latestDebug`)
 * on the way. Without this, a second request could pass the first check, reset that state under
 * the first, and only then be told Bootstrap is busy. Held from entry until the run is accepted
 * (the same synchronous step that sets `bootstrapRunning`) or the request is rejected.
 */
let bootstrapAdmissionHeld = false;

function snapshotIdleRunState() {
  return {
    latestLog,
    latestEvents,
    latestDebug: { ...latestDebug },
    localComponentContext,
    lastBootstrapHistoryRunId,
    currentRunId: latestDebug.runSnapshot?.runId || latestDebug.result?.runId || null,
    authoritativeAapEnabled
  };
}

function beginAdmissionOwnership() {
  admissionIdleSnapshot = snapshotIdleRunState();
  admissionAccepted = false;
  latestLog = '';
  latestEvents = '';
  latestDebug = {
    repoDir: '',
    preflightPath: '',
    extraVarsPath: '',
    normalizedPayload: null,
    selectedComponents: '',
    selectedComponentApps: [],
    result: null,
    runSnapshot: null
  };
}

function restoreIdleRunStateAfterRejectedAdmission() {
  const snap = admissionIdleSnapshot;
  admissionIdleSnapshot = null;
  admissionAccepted = false;
  if (!snap) return;
  latestLog = snap.latestLog;
  latestEvents = snap.latestEvents;
  latestDebug = snap.latestDebug;
  localComponentContext = snap.localComponentContext;
  lastBootstrapHistoryRunId = snap.lastBootstrapHistoryRunId;
  authoritativeAapEnabled = snap.authoritativeAapEnabled;
  if (snap.currentRunId) {
    getRunStore().then((m) => {
      m.persistCurrentRunPointer(workRoot, snap.currentRunId);
    }).catch(() => { /* best-effort */ });
  }
}

async function handleScaffoldingRequest(req, res, options = {}) {
  if (bootstrapRunning || bootstrapAdmissionHeld) {
    return res.status(409).json({
      status: 'running',
      error: 'Bootstrap already in progress. Poll /api/logs and /api/bootstrap/result.'
    });
  }
  bootstrapAdmissionHeld = true;
  beginAdmissionOwnership();
  let admissionReleased = false;
  const releaseAdmission = () => {
    if (admissionReleased) return;
    admissionReleased = true;
    bootstrapAdmissionHeld = false;
  };
  const markAdmissionAccepted = () => {
    admissionAccepted = true;
    admissionIdleSnapshot = null;
  };
  try {
    return await runScaffoldingRequest(req, res, {
      ...options,
      releaseAdmission,
      markAdmissionAccepted
    });
  } finally {
    if (!admissionAccepted) {
      restoreIdleRunStateAfterRejectedAdmission();
    }
    releaseAdmission();
  }
}

async function runScaffoldingRequest(req, res, options = {}) {
  const requestedEndpoint = resolveExecutionEndpoint(options, req.body, req.query);
  const runScopeGuard = guardExecutionRunScope(req.body, { focusedExecutionEnabled: focusedEligibleFor(requestedEndpoint) });
  if (!runScopeGuard.ok) return res.status(runScopeGuard.status).json(runScopeGuard.body);

  const body = runScopeGuard.body && typeof runScopeGuard.body === 'object' ? { ...runScopeGuard.body } : {};
  const applyOnlyRequested = options.applyOnly === true
    || body._applyOnly === true
    || body.apply_only === true;
  delete body._applyOnly;
  delete body.apply_only;
  delete body.approve;
  delete body.confirm;

  const generateOnlyRequested = !applyOnlyRequested && (
    options.generateOnly === true
    || body.generate_only === true
    || body.generateOnly === true
    || req.query?.generate_only === '1'
    || req.query?.generate_only === 'true'
  );
  delete body.generate_only;
  delete body.generateOnly;

  const simulationRequested = !applyOnlyRequested && !generateOnlyRequested && (
    options.simulation === true
    || body.simulation === true
    || body._simulation === true
    || req.query?.simulation === '1'
    || req.query?.simulation === 'true'
  );
  delete body.simulation;
  delete body._simulation;

  latestDebug.simulation = simulationRequested;
  latestDebug.generateOnly = generateOnlyRequested;
  latestDebug.applyOnly = applyOnlyRequested;

  {
    const { emptyBootstrapPayloadRejection } = await import('./src/bootstrapRunState.mjs');
    const emptyReject = emptyBootstrapPayloadRejection(body);
    if (emptyReject) {
      return res.status(400).json({
        status: 'failed',
        exitCode: 2,
        error: emptyReject.error
      });
    }
  }

  event(applyOnlyRequested
    ? 'Apply AAP Configuration started (Contoller objects only)'
    : (generateOnlyRequested
      ? 'Generate Only started (publishable artifacts, no Contoller/Git mutate)'
      : (simulationRequested
        ? 'Simulation Mode started (local generation only)'
        : 'Bootstrap started')));

  // Canonical preparation (C3B-1): Step 4 selection is authoritative, cluster-prep and hub-only
  // flags are explicit, and the result is verified to survive normalization again. Legacy
  // requests need no review token. A focused scope never reaches here while it is disabled.
  const executionEndpoint = applyOnlyRequested ? 'apply-only'
    : generateOnlyRequested ? 'generate-only'
      : simulationRequested ? 'simulation' : 'bootstrap';
  if (executionEndpoint !== requestedEndpoint) {
    // Cannot happen while both derive from the same inputs. Fail closed if they ever disagree.
    return res.status(409).json({ ok: false, code: 'scoped-execution-not-enabled', error: 'The execution mode of this request is ambiguous.' });
  }
  const acceptance = prepareExecution({
    body,
    endpoint: executionEndpoint,
    reviewTokens,
    normalizeSelection: (copy) => pruneInactiveComponentApps(copy),
    normalizePayload: (copy) => normalizePreflightPayload(copy),
    focusedExecutionEnabled: FOCUSED_EXECUTION_ENABLED,
    eligibleEndpoints: FOCUSED_EXECUTION_ENDPOINTS
  });
  if (!acceptance.ok) {
    event(`Bootstrap rejected: ${acceptance.body?.code || 'not accepted'}`);
    return res.status(acceptance.status).json(acceptance.body);
  }
  let data = acceptance.payload;
  {
    const { emptyBootstrapPayloadRejection } = await import('./src/bootstrapRunState.mjs');
    const afterNorm = emptyBootstrapPayloadRejection(body, data);
    if (afterNorm) {
      event(`Bootstrap rejected: ${afterNorm.error}`);
      return res.status(400).json({
        status: 'failed',
        exitCode: 2,
        error: afterNorm.error
      });
    }
  }
  // NFS CSI chart admission — same assessor as Step 4/5 readiness. Reject before Ansible.
  {
    const {
      findLatestAdoCollectionTar,
      listBundledNfsCsiChartsFromCollectionTar,
      rejectNfsChartIfUnavailable,
      nfsCsiChartRequiredByPlan
    } = await import('./src/nfsCsiChartAvailability.mjs');
    if (nfsCsiChartRequiredByPlan(data)) {
      const candidates = [
        path.join(__dirname, 'collections'),
        collectionDir,
        path.join('/opt', 'ado-collections')
      ];
      let versions = [];
      for (const dir of candidates) {
        const tarPath = findLatestAdoCollectionTar(dir);
        if (!tarPath) continue;
        const listed = listBundledNfsCsiChartsFromCollectionTar(tarPath);
        if (listed.ok) {
          versions = listed.charts.map((c) => c.version);
          break;
        }
      }
      const mode = String(data?.deployment_mode || data?.connectivity || '').toLowerCase();
      const disconnected = mode === 'disconnected' || mode === 'airgapped';
      const chartGate = rejectNfsChartIfUnavailable(data, {
        bundledVersions: versions,
        disconnected,
        customChartConsumable: false
      });
      if (!chartGate.ok) {
        event(`Bootstrap rejected: ${chartGate.code}`);
        return res.status(chartGate.status).json({
          status: 'failed',
          exitCode: 2,
          code: chartGate.code,
          error: chartGate.error
        });
      }
    }
  }
  let simulationMeta = null;
  let simulationWorkspace = null;
  let generateOnlyMeta = null;

  // Never treat scrubbed export placeholders as live credentials (any secret field).
  {
    const {
      preparePayloadForExecution,
      listPlaceholderSecretPaths,
      listRequiredSecretGaps,
      inferPreferredOperation,
      hasConfiguredSecret
    } = await import('./src/preflightSecrets.mjs');
    const runScope = body?.run_scope && typeof body.run_scope === 'object' ? body.run_scope : null;
    const preferredOperation = runScope?.entry || inferPreferredOperation(data);
    const authWorkflow = resolveAapAuthWorkflow({
      data,
      preferredOperation,
      runScope
    });
    const placeholders = listPlaceholderSecretPaths(data);
    const gapsBeforeStrip = listRequiredSecretGaps(data, { preferredOperation });
    // Effective executable operations decide registry requirements — not leftover
    // saved/normalized host/name/password fields. Resolve the plan before strip
    // so Hub EE admission cannot be skipped by clearing an ambiguous password first.
    const admissionPlan = resolveRunPlan({
      data,
      scope: runScope || { mode: 'wizard', entry: null },
      selection: 'strict'
    });
    const includedOperationIds = (admissionPlan.included || []).map((op) => op.id);
    // Acknowledgment fields are accepted for older clients but ignored — registry
    // auth is resolved as admin reuse vs custom credentials.
    const registryAdmission = evaluateRegistryCredentialAdmission(data?.aap || {}, {
      includedOperationIds
    });
    data = preparePayloadForExecution(data);
    stripUnusedRegistryCredentialForExecution(data, {
      includedOperationIds
    });
    if (!simulationRequested) {
      // Same operation-aware rules as client Review / Bootstrap preflight.
      // Unused [redacted] Git PAT must not block when auto_push is off
      // (listRequiredSecretGaps already encodes that). Do not re-add every
      // placeholder path as a hard gap.
      void placeholders;
      const hardGaps = gapsBeforeStrip.filter((g) => (
        g.path === 'aap.vault_password'
        || g.path === 'aap.oauth_token'
        || g.path === 'aap.admin_password'
        || (g.path === 'openshift.token' && !generateOnlyRequested)
        || g.path === 'git.token'
      )).filter((g, index, arr) => arr.findIndex((x) => x.path === g.path) === index);

      if (!hasConfiguredSecret(data?.aap?.vault_password)) {
        event('Bootstrap failed: Vault password missing or redacted placeholder');
        return res.status(400).json({
          status: 'failed',
          exitCode: 2,
          error:
            'Vault password is required (Credentials → Vault). '
            + 'Redacted placeholders like [redacted] are not valid credentials.'
        });
      }

      // Authoritative Contoller auth by workflow — hidden admin credentials never
      // satisfy normal wizard Using AAP.
      if (
        authWorkflow === AAP_AUTH_WORKFLOW.NORMAL_AAP
        && !aapControllerAuthConfigured(data?.aap || {}, { workflow: authWorkflow })
      ) {
        event('Bootstrap failed: AAP OAuth token required for normal wizard Using AAP');
        return res.status(400).json({
          status: 'failed',
          exitCode: 2,
          error:
            'AAP OAuth token is required for the normal wizard when Using AAP. '
            + 'Administrator username/password alone cannot authenticate Contoller API access. '
            + 'Generate or paste an OAuth token on Platform Configuration → AAP.'
        });
      }

      if (registryAdmission.block) {
        event(`Bootstrap failed: registry authentication unsatisfied (${registryAdmission.code || 'unsatisfied'})`);
        return res.status(400).json({
          status: 'failed',
          exitCode: 2,
          code: registryAdmission.code || 'registry-credential-unsatisfied',
          error: registryAdmission.message,
          registry_auth_mode: registryAdmission.mode || '',
          registry_credential_ack_fingerprint: registryAdmission.fingerprint
        });
      }

      // Contoller target is independent of OpenShift-only API auth: any plan that
      // includes controller_apply requires a Contoller hostname (and auth for that op).
      const includesControllerApply = (admissionPlan.included || [])
        .some((op) => op.id === ACTION_IDS.controllerApply);
      if (includesControllerApply && !String(data?.aap?.hostname || '').trim()) {
        event('Bootstrap failed: Contoller hostname required for Controller apply');
        return res.status(400).json({
          status: 'failed',
          exitCode: 2,
          code: 'controller-hostname-required',
          error:
            'Controller apply is part of this run, but AAP Hostname URL is missing. '
            + 'Set Platform Configuration → AAP → Hostname URL. '
            + 'Configure OpenShift alone (without Using AAP / Controller apply) does not require Contoller.'
        });
      }
      if (
        includesControllerApply
        && authWorkflow === AAP_AUTH_WORKFLOW.OPENSHIFT_ONLY
        && !aapControllerAuthConfigured(data?.aap || {}, { workflow: AAP_AUTH_WORKFLOW.CONFIGURE_AAP })
      ) {
        event('Bootstrap failed: Contoller auth required for Controller apply');
        return res.status(400).json({
          status: 'failed',
          exitCode: 2,
          code: 'controller-auth-required',
          error:
            'Controller apply is part of this run. Provide an AAP OAuth token or '
            + 'administrator username/password for Contoller API access. '
            + 'OpenShift API authentication alone is not enough when Contoller templates are applied.'
        });
      }

      // Job templates reference aap.execution_environment by exact name. Never
      // substitute ee-supported-rhel9 (or any other EE) when the configured name
      // is missing. Skip when this run creates that EE via Hub EE push.
      if (planRequiresExistingExecutionEnvironment(admissionPlan, data?.aap || {})) {
        const eeLive = await checkAapExecutionEnvironment(data?.aap || {});
        const eeAdmission = evaluateExecutionEnvironmentAdmission({
          aap: data?.aap || {},
          plan: admissionPlan,
          checkResult: eeLive,
          expectedFingerprint: eeLive.fingerprint || ''
        });
        if (eeAdmission.block) {
          event(`Bootstrap failed: ${eeAdmission.code || 'execution-environment-not-found'}`);
          return res.status(400).json({
            status: 'failed',
            exitCode: 2,
            code: eeAdmission.code || EE_CHECK_CODE.not_found,
            error: eeAdmission.message,
            available_execution_environments: eeLive.available || eeAdmission.available || [],
            execution_environment_check_fingerprint: eeAdmission.fingerprint || ''
          });
        }
      }

      if (hardGaps.length) {
        event(`Bootstrap failed: unresolved credential placeholders (${hardGaps.length})`);
        return res.status(400).json({
          status: 'failed',
          exitCode: 2,
          error:
            'One or more secrets are missing or still redacted placeholders. '
            + 'Paste real credentials before Bootstrap.\n'
            + hardGaps.map((g) => `• ${g.label || g.path}`).join('\n'),
          gaps: hardGaps
        });
      }
    }
  }

  // Install AAP (OpenShift): fresh read-only discovery + mode gate at admission.
  // Never trusts a browser-cached inventory. Never starts Ansible when blocked.
  // Never deletes resources or changes install_mode here.
  if (
    !generateOnlyRequested
    && !simulationRequested
    && !applyOnlyRequested
    && isOpenShiftInstallAapPayload(data)
  ) {
    const apiHost = String(data?.openshift?.api_host || '').trim();
    const token = String(data?.openshift?.token || '').trim();
    const namespace = String(data?.component_config?.aap?.namespace || '').trim();
    const skipTls = data?.openshift?.skip_tls_verify !== false;
    let discoverError = '';
    let inventory = null;
    try {
      const discovered = await runAapInstallDiscover({
        apiHost,
        token,
        skipTls,
        namespace,
        componentConfigAap: data?.component_config?.aap || {}
      });
      if (!discovered.ok) {
        discoverError = discovered.error || 'OpenShift discovery failed';
        inventory = discovered.inventory || null;
      } else {
        inventory = discovered.inventory;
      }
    } catch (err) {
      discoverError = err.message || String(err);
    }
    let storageClasses = null;
    let storageDiscoveryStatus = '';
    let storageDiscoveryError = '';
    if (!discoverError && inventory) {
      try {
        const scBody = await openshiftApiGetJson(
          apiHost,
          token,
          '/apis/storage.k8s.io/v1/storageclasses',
          skipTls
        );
        storageClasses = parseOpenShiftStorageClasses(scBody);
        storageDiscoveryStatus = 'ok';
      } catch (scErr) {
        storageDiscoveryError = scErr.message || String(scErr);
        storageDiscoveryStatus = /403|401|forbidden|unauthorized/i.test(storageDiscoveryError)
          ? 'denied'
          : 'error';
        event(`Install AAP StorageClass discovery: ${storageDiscoveryStatus} (${storageDiscoveryError})`);
      }
    }
    const assessment = assessInstallAapBootstrapAdmission({
      data,
      inventory,
      discoverError,
      storageClasses,
      storageDiscoveryStatus,
      storageDiscoveryError
    });
    if (!assessment.ok) {
      const body = installAapAdmissionBlockedBody(assessment);
      event(`Bootstrap blocked (Install AAP admission): ${assessment.code}`);
      return res.status(assessment.status || 409).json(body);
    }
    event(
      `Install AAP admission ok mode=${assessment.mode || 'unknown'} `
      + `ns=${namespace} conflicts=${assessment.inventoryFlags?.namespaceHasConflicts === true}`
    );
  }

  if (generateOnlyRequested) {
    const { prepareGenerateOnlyPayload } = await import('./src/bootstrapSafety.mjs');
    generateOnlyMeta = prepareGenerateOnlyPayload(data);
    data = generateOnlyMeta.data;
    if (!generateOnlyMeta.safe) {
      event(`Generate Only rejected: ${generateOnlyMeta.blockers.join('; ')}`);
      return res.status(400).json({
        status: 'failed',
        exitCode: 2,
        mode: 'generate_only',
        label: generateOnlyMeta.label,
        error: `Generate Only cannot run safely: ${generateOnlyMeta.blockers.join('; ')}`,
        blockers: generateOnlyMeta.blockers
      });
    }
    append('\n=== Generate Only — Artifacts Ready to Review ===\n');
    append('Real Git clone / vault; Contoller apply=false; Git push=false; no project sync; no jobs.\n');
    if (generateOnlyMeta.forced?.length) {
      append(`Forced flags:\n${generateOnlyMeta.forced.map(f => `  - ${f}`).join('\n')}\n`);
    }
    if (generateOnlyMeta.warnings?.length) {
      append(`Warnings:\n${generateOnlyMeta.warnings.map(w => `  - ${w}`).join('\n')}\n`);
      generateOnlyMeta.warnings.forEach(w => event(`Generate Only warning: ${w}`));
    }
    (generateOnlyMeta.forced || []).forEach(f => event(`Generate Only force: ${f}`));
  }

  if (simulationRequested) {
    const { prepareSimulationPayload } = await import('./src/bootstrapSafety.mjs');
    simulationMeta = prepareSimulationPayload(data);
    data = simulationMeta.data;
    if (!simulationMeta.safe) {
      event(`Simulation rejected: ${simulationMeta.blockers.join('; ')}`);
      return res.status(400).json({
        status: 'failed',
        exitCode: 2,
        mode: 'simulation',
        label: simulationMeta.label,
        error: `Simulation Mode cannot run safely: ${simulationMeta.blockers.join('; ')}`,
        blockers: simulationMeta.blockers
      });
    }
    try {
      pruneSimulationWorkspaces(workRoot, 3);
      // Seed the same branch the clone will request (form may use summit-connect, etc.).
      const simBranch = String(data.aap?.git_branch || data.git?.branch || 'main').trim() || 'main';
      simulationWorkspace = createSimulationWorkspace(workRoot, { branch: simBranch });
    } catch (err) {
      event(`Simulation failed creating local workspace: ${err.message}`);
      return res.status(500).json({
        status: 'failed',
        exitCode: 2,
        mode: 'simulation',
        error: `Failed to create disposable simulation workspace: ${err.message}`
      });
    }
    data.aap = data.aap || {};
    data.git = data.git || {};
    data.aap.git_url = simulationWorkspace.gitUrl;
    data.aap.git_branch = simulationWorkspace.branch;
    data.git.url = simulationWorkspace.gitUrl;
    data.git.branch = simulationWorkspace.branch;
    data.git.auto_push = false;
    data.git.token = data.git.token || 'simulation-local';
    // Disposable workspace: always regenerate content for this run.
    data.git.overrides = {
      all: true,
      group_vars_current_env: true,
      job_and_workflow_templates: true
    };
    data.git.overwrite_generated = true;
    append('\n=== Simulation — Local Generation Only ===\n');
    append(`Workspace: ${simulationWorkspace.runRoot}\n`);
    append(`Local git: ${simulationWorkspace.gitUrl}\n`);
    append(`Local git branch: ${simulationWorkspace.branch}\n`);
    if (simulationMeta.forced.length) {
      append(`Forced flags:\n${simulationMeta.forced.map(f => `  - ${f}`).join('\n')}\n`);
    }
    if (simulationMeta.warnings.length) {
      append(`Warnings:\n${simulationMeta.warnings.map(w => `  - ${w}`).join('\n')}\n`);
    }
    simulationMeta.forced.forEach(f => event(`Simulation force: ${f}`));
    simulationMeta.warnings.forEach(w => event(`Simulation warning: ${w}`));
    event(`Simulation workspace ready: ${simulationWorkspace.repoDir}`);
  }

  const verifySslProblem = checkOpenShiftVerifySsl(data);
  if (verifySslProblem) {
    event('Bootstrap failed: invalid openshift.oauth_rhbk.verify_ssl');
    return res.status(400).json({ error: verifySslProblem });
  }
  const envName = data.environment || 'prod';
  const repoUrl = cleanGitRemoteUrl(data?.aap?.git_url || '');

  if (!repoUrl) {
    event('Bootstrap failed: missing Project Git Source URL');
    return res.status(400).json({ error: 'Missing Project Git Source URL' });
  }

  const vaultPassword = String(data?.aap?.vault_password || data.vault_password || '').trim();
  if (!vaultPassword) {
    event('Bootstrap failed: missing Vault password');
    return res.status(400).json({
      status: 'failed',
      exitCode: 2,
      error:
        'Vault password is required (Credentials → Vault). '
        + 'It is used through a temporary file that is removed when the run ends, and must match aap.vault_password in the preflight JSON.'
    });
  }

  // Never treat Download-JSON placeholders as credentials (same rule as /api/git/test).
  const gitTokenRaw = data?.git?.token || '';
  const gitToken = isPlaceholderGitSecret(gitTokenRaw) ? '' : gitTokenRaw;
  if (String(gitTokenRaw || '').trim() && !gitToken) {
    event('Ignoring redacted Git token placeholder from payload — paste a real PAT before clone/push');
  }
  const gitUsername = String(data?.git?.username || '').trim();
  const aapEnabled = data?.aap?.enabled !== false;
  const installAapDuringBootstrap = installAapFullRequested(data);
  const attachAapLicenseDuringBootstrap = attachAapLicenseRequested(data);
  // License-only attach must not skip Using AAP / controller configuration.
  // Simulation / Generate Only may keep aap.enabled for Contoller YAML while forcing apply off.
  // Apply Only uses existing configs and forces Contoller apply on (push/generate off).
  let configureAap = aapEnabled && !installAapDuringBootstrap;
  let simulationScaffoldingFlags = null;
  let generateOnlyScaffoldingFlags = null;
  let applyOnlyScaffoldingFlags = null;
  if (simulationRequested) {
    const {
      deriveSimulationScaffoldingFlags,
      simulationExecutionBlockers
    } = await import('./src/bootstrapSafety.mjs');
    simulationScaffoldingFlags = simulationMeta?.scaffoldingFlags
      || deriveSimulationScaffoldingFlags(data);
    const execBlockers = simulationExecutionBlockers(simulationScaffoldingFlags);
    if (execBlockers.length) {
      event(`Simulation rejected unsafe execution flags: ${execBlockers.join('; ')}`);
      return res.status(400).json({
        status: 'failed',
        exitCode: 2,
        mode: 'simulation',
        label: simulationMeta?.label || 'Simulation — Local Generation Only',
        error: `Simulation Mode cannot run safely: ${execBlockers.join('; ')}`,
        blockers: execBlockers
      });
    }
    // Using AAP → generate Contoller configs; never apply over the Contoller API.
    configureAap = simulationScaffoldingFlags.configureAap === true;
  } else if (generateOnlyRequested) {
    const {
      deriveGenerateOnlyScaffoldingFlags,
      generateOnlyExecutionBlockers
    } = await import('./src/bootstrapSafety.mjs');
    generateOnlyScaffoldingFlags = generateOnlyMeta?.scaffoldingFlags
      || deriveGenerateOnlyScaffoldingFlags(data);
    const execBlockers = generateOnlyExecutionBlockers(generateOnlyScaffoldingFlags);
    if (execBlockers.length) {
      event(`Generate Only rejected unsafe execution flags: ${execBlockers.join('; ')}`);
      return res.status(400).json({
        status: 'failed',
        exitCode: 2,
        mode: 'generate_only',
        label: generateOnlyMeta?.label || 'Generate Only — Artifacts Ready to Review',
        error: `Generate Only cannot run safely: ${execBlockers.join('; ')}`,
        blockers: execBlockers
      });
    }
    configureAap = generateOnlyScaffoldingFlags.configureAap === true;
  } else if (applyOnlyRequested) {
    const {
      deriveApplyOnlyScaffoldingFlags,
      applyOnlyExecutionBlockers
    } = await import('./src/bootstrapSafety.mjs');
    applyOnlyScaffoldingFlags = deriveApplyOnlyScaffoldingFlags(data);
    const execBlockers = applyOnlyExecutionBlockers(applyOnlyScaffoldingFlags);
    if (execBlockers.length || !applyOnlyScaffoldingFlags.apply_aap_configs) {
      const blockers = execBlockers.length
        ? execBlockers
        : ['Using AAP must be enabled for Apply AAP Configuration'];
      event(`Apply Only rejected: ${blockers.join('; ')}`);
      return res.status(400).json({
        status: 'failed',
        exitCode: 2,
        mode: 'apply_only',
        error: `Apply AAP Configuration cannot run safely: ${blockers.join('; ')}`,
        blockers
      });
    }
    configureAap = true;
  }

  const standaloneRun = aapStandaloneRun(data);
  const hubUpdateCollectionOnly = standaloneRun;
  const hubPublishRequested = aapEnabled && (
    data?.aap?.hub_publish_ado_collection === true
    || data?.aap?.hub_publish_preflight_collections === true
  );
  const hubPushEeRequested = aapEnabled && data?.aap?.hub_push_ee === true;
  const gatewayAuthRequested = aapAuthConfigRequested(data);
  const hasAapOAuthToken = Boolean(String(data?.aap?.oauth_token || '').trim());
  const hasAapPasswordAuth = Boolean(
    String(data?.aap?.admin_username || '').trim()
    && String(data?.aap?.admin_password || '').trim()
  );

  if (standaloneRun && !aapStandaloneWorkSelected(data)) {
    event('Bootstrap failed: Standalone AAP run needs at least one AAP tab enabled');
    return res.status(400).json({
      status: 'failed',
      exitCode: 2,
      error:
        'Standalone AAP run is enabled on General, but no AAP tab work is selected. '
        + 'Enable Install AAP, License, Hub, AAP tools, Galaxy, or Add authentication options, or turn off Standalone.'
    });
  }

  const dedicatedHubOnly = dedicatedHubPostgresRequested(data)
    && !hubPublishRequested
    && !hubPushEeRequested
    && !gatewayAuthRequested
    && !attachAapLicenseRequested(data)
    && !installAapFullRequested(data);

  if ((hubPublishRequested || hubPushEeRequested || (hubUpdateCollectionOnly && !dedicatedHubOnly))
    && !String(data?.aap?.hostname || '').trim()) {
    event('Bootstrap failed: Hub work needs General → AAP Hostname URL');
    return res.status(400).json({
      status: 'failed',
      exitCode: 2,
      error:
        'Hub collection/EE updates require General → AAP Hostname URL (and Admin password or OAuth token).'
    });
  }

  if ((hubPublishRequested || hubPushEeRequested || (hubUpdateCollectionOnly && !dedicatedHubOnly))
    && !String(data?.aap?.hub_hostname || data?.hub?.hostname || '').trim()
    && !hostnameFromUrl(data?.aap?.hostname)) {
    event('Bootstrap failed: Hub work needs Hub hostname');
    return res.status(400).json({
      status: 'failed',
      exitCode: 2,
      error:
        'Hub-only / Hub collection/EE updates require Hub hostname on the Hub tab '
        + '(defaults from General → AAP Hostname URL).'
    });
  }

  if (hubPublishRequested && !hasAapOAuthToken && !hasAapPasswordAuth) {
    event('Bootstrap failed: AAP Hub publishing needs AAP OAuth token or admin username/password');
    return res.status(400).json({
      status: 'failed',
      exitCode: 2,
      error: 'AAP Hub publishing requires an AAP OAuth Token or Admin Username and Admin Password.'
    });
  }

  if (aapEnabled && !hubPublishRequested) {
    event('Note: Hub collection update is off (optional). Contoller will use whatever infra.automation_development_office is already on Hub.');
  }

  const keycloakOidcEnabled = data?.aap?.auth?.keycloak_oidc?.enabled === true;
  if (aapEnabled && keycloakOidcEnabled) {
    const oidc = data.aap.auth.keycloak_oidc || {};
    const missing = [];
    if (!String(oidc.key || '').trim()) missing.push('Client ID (KEY)');
    if (!String(oidc.secret || '').trim()) missing.push('Client secret');
    if (!String(oidc.access_token_url || '').trim()) missing.push('Access token URL');
    if (!String(oidc.authorization_url || '').trim()) missing.push('Authorization URL');
    if (!String(oidc.public_key || '').trim()) missing.push('Realm public key (RS256 from Keycloak → Realm Settings → Keys)');
    if (missing.length > 0) {
      event(`Bootstrap failed: Keycloak OIDC missing required fields: ${missing.join(', ')}`);
      return res.status(400).json({
        status: 'failed',
        exitCode: 2,
        error:
          `Keycloak OIDC is enabled but missing: ${missing.join(', ')}. `
          + 'Fill these on Add authentication → Keycloak before Run Bootstrap.'
      });
    }
    if (!hasAapOAuthToken && !hasAapPasswordAuth) {
      event('Bootstrap failed: Keycloak OIDC apply needs AAP OAuth token or admin username/password');
      return res.status(400).json({
        status: 'failed',
        exitCode: 2,
        error:
          'Keycloak OIDC configuration requires General → AAP admin credentials '
          + '(OAuth token or username/password) so bootstrap can apply Gateway authenticators.'
      });
    }
    // Make the effective gateway TLS behavior visible in the run log. The value is only read here:
    // the collection reads verify_ssl "is not True" as skip, and nothing is rewritten.
    const { gatewayTlsMode, gatewayTlsSummary, GATEWAY_TLS_MODE } = await import('./src/keycloakGatewayTls.mjs');
    event(gatewayTlsSummary(oidc.verify_ssl));
    if (gatewayTlsMode(oidc.verify_ssl) !== GATEWAY_TLS_MODE.verify) {
      append('\nWarning: the AAP gateway will not verify the Keycloak certificate (VERIFY_SSL: false). '
        + 'Turn verification on in Configure AAP, Authentication, once the gateway trusts the Keycloak CA.\n');
    }
  }

  if (aapEnabled && aapOnboardRequested(data) && !keycloakOidcEnabled) {
    event('Bootstrap failed: Onboard tenants require Keycloak OIDC on Add authentication');
    return res.status(400).json({
      status: 'failed',
      exitCode: 2,
      error:
        'Onboard tenant organizations require Keycloak OIDC (Add authentication → Keycloak). '
        + 'Enable and configure OIDC, then add tenants on the Onboard tab.'
    });
  }

  if (aapEnabled && aapOnboardRequested(data)) {
    const invalidTenants = activeOnboardTenants(data.aap).filter((tenant) => {
      const missing = [];
      if (!String(tenant.admin_groups || '').trim()) missing.push('admin Keycloak group(s)');
      if (!String(tenant.developer_groups || '').trim()) missing.push('developer Keycloak group(s)');
      tenant.__missing = missing;
      return missing.length > 0;
    });
    if (invalidTenants.length > 0) {
      const detail = invalidTenants
        .map(t => `${t.organization || 'tenant'} (${t.__missing.join(', ')})`)
        .join('; ');
      event(`Bootstrap failed: Onboard tenants missing required fields: ${detail}`);
      return res.status(400).json({
        status: 'failed',
        exitCode: 2,
        error: `Onboard tenants missing required fields: ${detail}`
      });
    }
  }

  if (aapEnabled && onboardKeycloakGroupsRequested(data.aap)) {
    const kc = data.aap.onboard.keycloak || {};
    const missing = [];
    if (!String(kc.base_url || '').trim()) missing.push('Keycloak base URL');
    if (!String(kc.realm || '').trim()) missing.push('Keycloak realm');
    if (!String(kc.admin_username || '').trim()) missing.push('Keycloak admin username');
    if (!String(kc.admin_password || '').trim()) missing.push('Keycloak admin password');
    if (missing.length > 0) {
      event(`Bootstrap failed: Onboard Keycloak missing: ${missing.join(', ')}`);
      return res.status(400).json({
        status: 'failed',
        exitCode: 2,
        error:
          `Onboard → Keycloak group creation requires: ${missing.join(', ')}. `
          + 'Fill these on the Onboard tab or disable Create Keycloak groups.'
      });
    }
  }

  if (aapEnabled && aapAuthConfigRequested(data) && !hasAnsiblePlatformCollection()) {
    event('Bootstrap failed: ansible.platform collection tarball missing (required for Add authentication)');
    return res.status(400).json({
      status: 'failed',
      exitCode: 2,
      error:
        'Add authentication requires the ansible.platform collection (ansible-platform-*.tar.gz) '
        + 'in the preflight UI image. Rebuild the container so /opt/ado-collections includes it.'
    });
  }

  if (hubPushEeRequested && !hasAapOAuthToken && !hasAapPasswordAuth) {
    event('Bootstrap failed: AAP Hub EE push needs AAP OAuth token or admin username/password');
    return res.status(400).json({
      status: 'failed',
      exitCode: 2,
      error: 'AAP Hub EE push requires an AAP OAuth Token or Admin Username and Admin Password.'
    });
  }

  if (hubPushEeRequested && !String(data?.aap?.hub_ee_source_image || '').trim()) {
    event('Bootstrap failed: AAP Hub EE push needs a source image');
    return res.status(400).json({
      status: 'failed',
      exitCode: 2,
      error: 'AAP Hub EE push requires a source image (aap.hub_ee_source_image).'
    });
  }

  if (dedicatedHubPostgresRequested(data)) {
    const hasOcToken = Boolean(String(data?.openshift?.token || '').trim());
    const hasOcKubeconfig = Boolean(String(data?.openshift?.kubeconfig_content || '').trim());
    const hasOcApiHost = Boolean(String(data?.openshift?.api_host || '').trim());
    if (!hasOcKubeconfig && !(hasOcToken && hasOcApiHost)) {
      event('Bootstrap failed: Separate Hub Postgres needs OpenShift API host + token (or kubeconfig)');
      return res.status(400).json({
        status: 'failed',
        exitCode: 2,
        error: 'AAP Tools → Separate Hub onto dedicated Postgres needs OpenShift API host and token (or kubeconfig).'
      });
    }
  }

  if (installAapDuringBootstrap && installAapTarget(data) !== 'rhel') {
    const hasOcToken = Boolean(String(data?.openshift?.token || '').trim());
    const hasOcKubeconfig = Boolean(String(data?.openshift?.kubeconfig_content || '').trim());
    const hasOcApiHost = Boolean(String(data?.openshift?.api_host || '').trim());
    if (!hasOcKubeconfig && !(hasOcToken && hasOcApiHost)) {
      event('Bootstrap failed: Install AAP on OpenShift needs OpenShift API host + token (or kubeconfig)');
      return res.status(400).json({
        status: 'failed',
        exitCode: 2,
        error: 'Install AAP on OpenShift needs OpenShift API host and token (or kubeconfig). Switch the install target to Standalone (RHEL), or uncheck Install AAP if you only want to configure an existing Controller.'
      });
    }
  }

  if (installAapDuringBootstrap && installAapTarget(data) === 'rhel') {
    const standaloneHost = String(
      data?.pre_installs?.aap?.standalone_hostname
      || data?.component_config?.aap?.standalone_hostname
      || ''
    ).trim();
    if (!standaloneHost) {
      event('Bootstrap failed: Standalone (RHEL) Install AAP needs a RHEL hostname');
      return res.status(400).json({
        status: 'failed',
        exitCode: 2,
        error: 'Standalone (RHEL) Install AAP needs a RHEL / VM hostname. OpenShift API is not used for this path.'
      });
    }
  }

  const selectedComponents = hubUpdateCollectionOnly
    ? 'hub_update'
    : (
      Array.isArray(data.components) && data.components.length > 0
        ? data.components.join(',')
        : (data.component || '')
    );

  const selectedComponentApps = selectedComponentAppsFrom(data);
  data.selected_component_apps = selectedComponentApps;
  pruneSelectedPayload(data, selectedComponentApps);
  latestDebug.normalizedPayload = redactSecrets(data);
  latestDebug.selectedComponents = selectedComponents;
  latestDebug.selectedComponentApps = selectedComponentApps;
  {
    const {
      buildAcceptedRunSnapshot,
      configurationFingerprintDigest
    } = await import('./src/bootstrapRunState.mjs');
    const modeLabel = applyOnlyRequested
      ? 'apply_only'
      : (generateOnlyRequested ? 'generate_only' : (simulationRequested ? 'simulation' : 'bootstrap'));
    latestDebug.runSnapshot = buildAcceptedRunSnapshot({
      data,
      submittedData: body,
      mode: modeLabel,
      startedAt: Date.now()
    });
    latestDebug.generationIdentity = executionIdentity.identityFor(body);
    persistRunStartToDisk(latestDebug.runSnapshot);
    event(
      `Run accepted runId=${latestDebug.runSnapshot.runId} `
      + `fingerprint=${latestDebug.runSnapshot.fingerprintDigest || configurationFingerprintDigest(data)} `
      + `mode=${modeLabel} components=${selectedComponents || '(none)'}`
    );
  }

  // Requires explicit true after normalizePreflightPayload (blank form / omitted → true).
  // Explicit false, Simulation, generate-only, apply-only, and Hub-only stay off.
  const autoGitPush = simulationRequested || generateOnlyRequested || applyOnlyRequested
    || hubUpdateCollectionOnly
    ? false
    : (data?.git?.auto_push === true);
  const varsOnly = data?.git?.vars_only === true && !hubUpdateCollectionOnly;
  const {
    overrides: gitOverrides,
    overrideAll,
    overrideGroupVarsEnv,
    overrideJtWf
  } = resolveGitOverrideFlags(data?.git, varsOnly);
  // UI dropdown (ansible.verbosity in POST body) is authoritative — never fall back
  // to legacy top-level verbosity from imported JSON.
  if (!data.ansible) data.ansible = {};
  data.ansible.verbosity = normalizeVerbosity(data.ansible.verbosity);
  delete data.verbosity;
  const ansibleVerbosity = data.ansible.verbosity;
  const ansibleVerbosityFlag = verbosityFlag(ansibleVerbosity);
  const ansibleExtraArgsRaw = resolveAnsibleExtraArgs(data);
  const ansibleExtraArgsShell = formatAnsibleExtraArgsForShell(ansibleExtraArgsRaw);
  const skipTlsVerify = data?.aap?.skip_tls_verify === true;
  const gitSkipTlsVerify = data?.git?.skip_tls_verify === true;
  const encryptVaultFiles = data?.vault?.encrypt !== false;
  const bootstrapEnv = buildAnsibleEnv(skipTlsVerify, gitSkipTlsVerify);

  append(`\nSelected Components: ${selectedComponents}\n`);
  append(`Selected Component Apps: ${selectedComponentApps.join(',')}\n`);
  append(`Auto Git Push: ${autoGitPush}\n`);
  append(`Vars/Vault Only: ${varsOnly}\n`);
  append(`Overwrite Generated Content (legacy all): ${overrideAll}\n`);
  append(`Git overrides: group_vars=${overrideGroupVarsEnv} job_workflow=${overrideJtWf} all=${overrideAll}\n`);
  append(`Additional Environments: ${(data.additional_environments || []).join(' ') || 'none'}\n`);
  append(`Create additional group_vars: ${data.additional_environments_create_group_vars === true}\n`);
  append(`Ansible Verbosity: ${ansibleVerbosity} ${ansibleVerbosityFlag}\n`);
  append(`Ansible Extra Args: ${ansibleExtraArgsRaw || '(none)'}\n`);
  append(`Skip TLS Verification: ${skipTlsVerify}\n`);
  append(`Git Skip TLS/SSL Verification: ${gitSkipTlsVerify}\n`);
  // Live Run Bootstrap: generate Contoller configs and apply together when Using AAP.
  // Simulation / Generate Only: generate when Using AAP, apply_* always false.
  // Apply Only: apply existing configs; never regenerate or push.
  let generateAapConfigs;
  let applyAapConfigs;
  let bootstrapApplyAapConfigs;
  let generateEnvVarsUseAap;
  let generatePlaybooks;
  let disableControllerSmokeTest = false;

  if (applyOnlyRequested) {
    generateAapConfigs = false;
    applyAapConfigs = true;
    bootstrapApplyAapConfigs = true;
    generateEnvVarsUseAap = false;
    generatePlaybooks = false;
    disableControllerSmokeTest = true;
  } else if (simulationRequested) {
    generateAapConfigs = simulationScaffoldingFlags?.generate_aap_configs === true;
    applyAapConfigs = false;
    bootstrapApplyAapConfigs = false;
    generateEnvVarsUseAap = simulationScaffoldingFlags?.generate_env_vars_use_aap === true;
    generatePlaybooks = simulationScaffoldingFlags?.generate_playbooks !== false && !varsOnly;
    disableControllerSmokeTest = true;
  } else if (generateOnlyRequested) {
    generateAapConfigs = generateOnlyScaffoldingFlags?.generate_aap_configs === true;
    applyAapConfigs = false;
    bootstrapApplyAapConfigs = false;
    generateEnvVarsUseAap = generateOnlyScaffoldingFlags?.generate_env_vars_use_aap === true;
    generatePlaybooks = generateOnlyScaffoldingFlags?.generate_playbooks !== false && !varsOnly;
    disableControllerSmokeTest = true;
  } else {
    generateAapConfigs = configureAap && !hubUpdateCollectionOnly && !varsOnly;
    applyAapConfigs = configureAap && !varsOnly;
    bootstrapApplyAapConfigs = configureAap && !hubUpdateCollectionOnly && !varsOnly;
    generateEnvVarsUseAap = configureAap;
    generatePlaybooks = !(hubUpdateCollectionOnly || varsOnly);
  }

  append(`AAP Enabled: ${aapEnabled}\n`);
  append(`Install AAP during bootstrap: ${installAapDuringBootstrap}\n`);
  append(`Attach AAP license during bootstrap: ${attachAapLicenseDuringBootstrap}\n`);
  append(`Configure Contoller (Using AAP): ${configureAap}\n`);
  append(`generate_aap_configs: ${generateAapConfigs}\n`);
  append(`apply_aap_configs: ${applyAapConfigs}\n`);
  append(`bootstrap_apply_aap_configs: ${bootstrapApplyAapConfigs}\n`);
  append(`generate_env_vars_use_aap: ${generateEnvVarsUseAap}\n`);
  append(`generate_playbooks: ${generatePlaybooks}\n`);
  if (simulationRequested || generateOnlyRequested) {
    const modeLabel = simulationRequested ? 'Simulation' : 'Generate Only';
    append(`\n=== ${modeLabel} effective Ansible flags (external paths must be false) ===\n`);
    append(`  generate_aap_configs=${generateAapConfigs}\n`);
    append(`  apply_aap_configs=${applyAapConfigs}\n`);
    append(`  bootstrap_apply_aap_configs=${bootstrapApplyAapConfigs}\n`);
    append(`  bootstrap_controller_apply_aap_configs=${applyAapConfigs}\n`);
    append(`  generate_env_vars_use_aap=${generateEnvVarsUseAap}\n`);
    append(`  generate_playbooks=${generatePlaybooks}\n`);
    append(`  generate_playbook_repo_git_push=${autoGitPush}\n`);
    append(`  generate_playbook_repo_git_mode=${autoGitPush ? 'push' : 'manual'}\n`);
    if (applyAapConfigs || bootstrapApplyAapConfigs || autoGitPush) {
      event(`${modeLabel} aborted: external apply/push flag leaked true`);
      return res.status(500).json({
        status: 'failed',
        exitCode: 2,
        mode: simulationRequested ? 'simulation' : 'generate_only',
        error: `${modeLabel} safety check failed: Contoller apply or Git push would run`
      });
    }
  }
  if (applyOnlyRequested) {
    append('\n=== Apply Only effective Ansible flags ===\n');
    append(`  generate_playbooks=${generatePlaybooks}\n`);
    append(`  generate_aap_configs=${generateAapConfigs}\n`);
    append(`  apply_aap_configs=${applyAapConfigs}\n`);
    append(`  generate_playbook_repo_git_push=${autoGitPush}\n`);
    append('  bootstrap_controller_aap_smoke_test_enabled=false\n');
    if (generatePlaybooks || generateAapConfigs || autoGitPush) {
      event('Apply Only aborted: regenerate/push flag leaked true');
      return res.status(500).json({
        status: 'failed',
        exitCode: 2,
        mode: 'apply_only',
        error: 'Apply Only safety check failed: regenerate or Git push would run'
      });
    }
  }
  append(`Encrypt Vault Files: ${encryptVaultFiles}\n`);

  event(`Selected components: ${selectedComponents}`);
  event(`Selected component apps: ${selectedComponentApps.join(',')}`);
  event(`Auto Git Push: ${autoGitPush}`);
  if (!autoGitPush && configureAap && generatePlaybooks && !simulationRequested && !generateOnlyRequested) {
    event(
      'Warning: auto_push=false — Contoller JT create needs playbooks on the Contoller '
      + 'project SCM revision. Workspace generation alone is not enough; Contoller may '
      + 'fail with Playbook not found for project until SCM content is updated (approved push '
      + 'or pre-synced branch). Inventory/credentials can still apply.'
    );
  }
  if (generateOnlyRequested) {
    event(
      'Generate Only: Contoller apply, Git push, project sync, and job launch are disabled. '
      + 'Use Review & Publish → Sync AAP Project → Apply AAP Configuration next.'
    );
  }
  event(`Vars/Vault Only: ${varsOnly}`);
  event(`Git overrides: group_vars=${overrideGroupVarsEnv} job_workflow=${overrideJtWf} all=${overrideAll}`);
  event(`Additional Environments: ${(data.additional_environments || []).join(' ') || 'none'}`);
  event(`Ansible Verbosity: ${ansibleVerbosity} ${ansibleVerbosityFlag}`);
  event(`Ansible Extra Args: ${ansibleExtraArgsRaw || '(none)'}`);
  event(`Skip TLS Verification: ${skipTlsVerify}`);
  event(`Git Skip TLS/SSL Verification: ${gitSkipTlsVerify}`);
  event(`AAP Enabled: ${aapEnabled}`);
  event(`Install AAP during bootstrap: ${installAapDuringBootstrap}`);
  event(`Attach AAP license during bootstrap: ${attachAapLicenseDuringBootstrap}`);
  event(`Configure Contoller (Using AAP): ${configureAap}`);
  event(`Encrypt vault files: ${encryptVaultFiles}`);

  const willTalkToAap = !simulationRequested && !generateOnlyRequested && (
    (configureAap && !varsOnly && (applyAapConfigs || applyOnlyRequested))
    || hubPublishRequested
    || hubPushEeRequested
    || hubUpdateCollectionOnly
  );
  if (willTalkToAap && String(data?.aap?.hostname || '').trim()) {
    event('Testing AAP controller connectivity');
    try {
      const ping = await pingAapController(data);
      event(`AAP ping ok: ${ping.url}`);
      append(`AAP ping ok: ${ping.url}\n`);
    } catch (err) {
      event(`Bootstrap failed: AAP connectivity test: ${err.message}`);
      return res.status(400).json({
        status: 'failed',
        exitCode: 2,
        error: `AAP connectivity test failed: ${err.message}`
      });
    }
  }
  if (simulationRequested) {
    event('Simulation Mode: skipping AAP/OpenShift/Git remote connectivity checks');
  }
  if (generateOnlyRequested) {
    event('Generate Only: skipping AAP Contoller connectivity (apply disabled)');
  }

  localComponentContext = null;

  // Scope Install AAP to cluster+namespace so a second click cannot overlap the same target.
  let installScopeKeyForRun = null;
  const installScope = resolveInstallAapScope(data);
  if (
    installScope.isInstallAap
    && !simulationRequested
    && !generateOnlyRequested
    && !applyOnlyRequested
  ) {
    if (!installScope.apiHost || !installScope.namespace) {
      return res.status(400).json({
        status: 'failed',
        exitCode: 2,
        error:
          'Install AAP requires OpenShift API host and AAP namespace before starting. '
          + 'Fill Install AAP configuration, then retry.'
      });
    }
    const beginInstall = aapInstallOperations.begin({
      key: installScope.key,
      apiHost: installScope.apiHost,
      namespace: installScope.namespace,
      runId: latestDebug.runSnapshot?.runId || null
    });
    if (beginInstall.blocked) {
      event(`Install AAP blocked (duplicate scope): ${beginInstall.reason}`);
      return res.status(409).json({
        status: 'running',
        error: beginInstall.reason,
        installScope: {
          apiHost: beginInstall.operation?.apiHost || installScope.apiHost,
          namespace: beginInstall.operation?.namespace || installScope.namespace,
          operationId: beginInstall.operation?.operationId || null
        }
      });
    }
    installScopeKeyForRun = installScope.key;
  }

  // Acceptance boundary: every validation above has passed. A focused scope consumes its review
  // token here and nowhere earlier. A legacy request consumes nothing.
  //
  // This block is one synchronous decision (no await): seal the exact payload that will be
  // persisted, check the busy flag, consume the token, mark Bootstrap running. A request that
  // loses to another run, or whose payload no longer matches the review, consumes nothing.
  const sealed = acceptance.seal(data);
  const accepted = sealed.ok
    ? acceptAtBoundary({
      acceptance,
      isBusy: () => bootstrapRunning,
      begin: () => {
        bootstrapRunning = true;
        if (typeof options.markAdmissionAccepted === 'function') options.markAdmissionAccepted();
        if (typeof options.releaseAdmission === 'function') options.releaseAdmission();
        authoritativeAapEnabled = data?.aap?.enabled !== false;
      }
    })
    : sealed;
  if (!accepted.ok) {
    if (installScopeKeyForRun) {
      aapInstallOperations.complete(installScopeKeyForRun, { status: 'interrupted', runId: null });
    }
    event(`Bootstrap rejected at acceptance: ${accepted.body?.code || accepted.body?.status || 'not accepted'}`);
    return res.status(accepted.status).json(accepted.body);
  }

  bootstrapStartedAt = latestDebug.runSnapshot?.startedAt || Date.now();
  const scaffoldingEpoch = bootstrapEpoch;
  res.status(202).json({
    status: 'started',
    message: 'Bootstrap running. Poll /api/logs, /api/events, and /api/bootstrap/result until complete.',
    runId: latestDebug.runSnapshot?.runId || null,
    fingerprintDigest: latestDebug.runSnapshot?.fingerprintDigest || null,
    mode: latestDebug.runSnapshot?.mode || null,
    startedAt: bootstrapStartedAt,
    installScope: installScopeKeyForRun
      ? { apiHost: installScope.apiHost, namespace: installScope.namespace, key: installScopeKeyForRun }
      : null
  });

  try {
  const scmTool = String(data?.scm_tool || 'gitlab').trim().toLowerCase();
  const gitUsesBearerAuth = usesBearerGitAuth(scmTool);

  const gitUsernameResolved = resolveGitUsername(scmTool, gitUsername);
  configureGitCredentials(repoUrl, gitToken, scmTool, gitUsernameResolved);
  event(`Git auth user for clone/push/Controller SCM: ${gitUsernameResolved}`);

  const repoDir = simulationWorkspace
    ? simulationWorkspace.repoDir
    : path.join(workRoot, 'bootstrap-sample');
  const preflightFile = `ado-preflight-${envName}.json`;
  const preflightPath = path.join(repoDir, preflightFile);
  const extraVarsPath = path.join(repoDir, 'ado-extra-vars.json');
  latestDebug.repoDir = repoDir;
  latestDebug.preflightPath = preflightPath;
  latestDebug.extraVarsPath = extraVarsPath;
  const capturedRequirementsStamp = resolvePreviousRequirementsStamp(repoDir);
  if (simulationWorkspace) {
    latestDebug.simulationRunId = simulationWorkspace.runId;
    latestDebug.simulationRoot = simulationWorkspace.runRoot;
  }

  const collectionInstallScript = path.join(workRoot, 'install-collections.sh');
  const stageAdoSourceScript = path.join(workRoot, 'stage-ado-source.py');
  const collectionInstallBody = `#!/bin/bash
set -euo pipefail

COLLECTION_DIR="${collectionDir}"
HUB_PUBLISH="${hubPublishRequested ? 'true' : 'false'}"
GATEWAY_AUTH="${gatewayAuthRequested ? 'true' : 'false'}"
INSTALL_AAP="${installAapDuringBootstrap ? 'true' : 'false'}"

rm -rf /workspace/collections
mkdir -p /workspace/collections

# Install the highest version matching PREFIX-*.tar.gz (e.g. infra-aap_configuration).
# required=1 → exit 1 when missing; required=0 → skip with a note.
install_latest_collection() {
  local prefix="$1"
  local required="\${2:-0}"
  local label="\${3:-$prefix}"
  local archive=""
  archive="$(find "$COLLECTION_DIR" -maxdepth 1 -name "\${prefix}-*.tar.gz" | sort -V | tail -n 1)"
  echo ""
  echo "=== Installing \${label} ==="
  if [ -z "$archive" ]; then
    if [ "$required" = "1" ]; then
      echo "ERROR: No \${prefix}-*.tar.gz in $COLLECTION_DIR" >&2
      exit 1
    fi
    echo "\${prefix}-*.tar.gz not found; skipping"
    return 0
  fi
  echo "Installing $archive"
  ansible-galaxy collection install "$archive" -p /workspace/collections --force --no-deps
}

echo ""
echo "=== Available Collection Tarballs ==="
ls -l "$COLLECTION_DIR" || true

echo ""
echo "=== Installing ADO Collection ==="
ado_archive="$(find "$COLLECTION_DIR" -maxdepth 1 -name 'infra-automation_development_office-*.tar.gz' | sort -V | tail -n 1)"
if [ -z "$ado_archive" ]; then
  legacy_archive="$(find "$COLLECTION_DIR" -maxdepth 1 -name 'ado-*.tar.gz' | sort -V | tail -n 1)"
  if [ -z "$legacy_archive" ]; then
    echo "ERROR: No infra-automation_development_office or legacy ado collection tarball found in $COLLECTION_DIR."
    exit 1
  fi
  echo "Installing $legacy_archive"
  ansible-galaxy collection install "$legacy_archive" -p /workspace/collections --force --no-deps
else
  echo "Installing $ado_archive"
  ansible-galaxy collection install "$ado_archive" -p /workspace/collections --force --no-deps
  if [ "$HUB_PUBLISH" = "true" ]; then
    echo ""
    echo "=== Staging ADO collection source for Hub publishing ==="
    rm -rf /workspace/ado-source
    mkdir -p /workspace/ado-source
    tar -xzf "$ado_archive" -C /workspace/ado-source
    python3 "${stageAdoSourceScript}"
    # bootstrap_controller stages this path when present (avoids rebuild drift)
    cp -f "$ado_archive" "/workspace/$(basename "$ado_archive")"
    echo "Staged Hub publish tarball: /workspace/$(basename "$ado_archive")"
  else
    echo "Skipping ADO source staging (Hub collection update not requested)."
    rm -rf /workspace/ado-source
  fi
fi

# Contoller / Hub / platform (AAP apply path)
install_latest_collection ansible-controller 1 "ansible.controller"
install_latest_collection awx-awx 0 "awx.awx"
install_latest_collection infra-controller_configuration 1 "infra.controller_configuration"
install_latest_collection infra-aap_configuration 1 "infra.aap_configuration"
if [ "$INSTALL_AAP" = "true" ]; then
  install_latest_collection infra-aap_utilities 1 "infra.aap_utilities"
else
  install_latest_collection infra-aap_utilities 0 "infra.aap_utilities"
fi
if [ "$GATEWAY_AUTH" = "true" ]; then
  install_latest_collection ansible-platform 1 "ansible.platform"
else
  install_latest_collection ansible-platform 0 "ansible.platform"
fi
install_latest_collection ansible-hub 0 "ansible.hub"
install_latest_collection ansible-eda 1 "ansible.eda"

# OpenShift / k8s (always — bootstrap and app installs need these)
install_latest_collection kubernetes-core 1 "kubernetes.core"
install_latest_collection redhat-openshift 1 "redhat.openshift"
install_latest_collection community-kubernetes 0 "community.kubernetes"

# infra.automation_development_office galaxy.yml dependencies (must be present for role imports)
install_latest_collection community-crypto 1 "community.crypto"
install_latest_collection community-general 0 "community.general"
install_latest_collection community-grafana 0 "community.grafana"
install_latest_collection ansible-posix 0 "ansible.posix"
install_latest_collection ansible-utils 0 "ansible.utils"
install_latest_collection amazon-aws 0 "amazon.aws"
install_latest_collection freeipa-ansible_freeipa 0 "freeipa.ansible_freeipa"
install_latest_collection infra-rhacs_configuration 0 "infra.rhacs_configuration"
install_latest_collection community-hashi_vault 0 "community.hashi_vault"
install_latest_collection containers-podman 0 "containers.podman"
# ADO galaxy.yml Keycloak dependency + transitive common (Without AAP role resolution)
install_latest_collection middleware_automation-common 1 "middleware_automation.common"
install_latest_collection middleware_automation-keycloak 1 "middleware_automation.keycloak"

# Optional Red Hat / partner content when baked (Satellite, IdM, system roles, Grafana)
install_latest_collection redhat-satellite 0 "redhat.satellite"
install_latest_collection redhat-rhel_idm 0 "redhat.rhel_idm"
install_latest_collection redhat-rhel_system_roles 0 "redhat.rhel_system_roles"
install_latest_collection grafana-grafana 0 "grafana.grafana"

echo ""
echo "=== Overlay disconnected Hub EE push tasks (baked docker-archive) ==="
PUSH_EE_SRC="\${PUSH_HUB_EE_OVERLAY:-/opt/ado-ee/push_hub_ee.yml}"
if [ -f "\$PUSH_EE_SRC" ]; then
  find /workspace/collections -type f -name 'push_hub_ee.yml' -print -exec cp -f "\$PUSH_EE_SRC" {} \\;
else
  echo "WARN: \$PUSH_EE_SRC missing — Hub EE push may require registry pull"
fi

echo "=== Overlay hub-only Contoller org create (apply_aap_25_plus) ==="
APPLY_AAP_SRC="\${APPLY_AAP_25_PLUS_OVERLAY:-/opt/ado-ee/apply_aap_25_plus.yml}"
SKIP_EE_SRC="\${SKIP_EXISTING_EE_OVERLAY:-/opt/ado-ee/skip_existing_execution_environments.yml}"
if [ -f "\$APPLY_AAP_SRC" ]; then
  find /workspace/collections -type f -name 'apply_aap_25_plus.yml' -print -exec cp -f "\$APPLY_AAP_SRC" {} \\;
else
  echo "WARN: \$APPLY_AAP_SRC missing — hub-only may skip Contoller org create"
fi
if [ -f "\$SKIP_EE_SRC" ]; then
  find /workspace/collections -type d -path '*/infra/automation_development_office/roles/bootstrap_controller/tasks' -print -exec cp -f "\$SKIP_EE_SRC" {}/skip_existing_execution_environments.yml \\;
else
  echo "WARN: \$SKIP_EE_SRC missing — existing EE PATCH 403 may stop bootstrap"
fi

echo "=== Overlay AAP smoke test (non-fatal demo JT launch) ==="
SMOKE_TEST_SRC="\${RUN_SMOKE_TEST_OVERLAY:-/opt/ado-ee/run_smoke_test.yml}"
if [ -f "\$SMOKE_TEST_SRC" ]; then
  find /workspace/collections -type f -name 'run_smoke_test.yml' -print -exec cp -f "\$SMOKE_TEST_SRC" {} \\;
else
  echo "WARN: \$SMOKE_TEST_SRC missing — broken Demo JT may fail bootstrap at smoke test"
fi

echo "=== Overlay Galaxy/Hub credentials apply (hub-only) ==="
APPLY_GALAXY_SRC="\${APPLY_GALAXY_HUB_CREDS_OVERLAY:-/opt/ado-ee/apply_galaxy_hub_credentials.yml}"
if [ -f "\$APPLY_GALAXY_SRC" ]; then
  find /workspace/collections -type f -name 'apply_galaxy_hub_credentials.yml' -print -exec cp -f "\$APPLY_GALAXY_SRC" {} \\;
  # Ensure file exists even if older collection tarball lacked it
  DEST_DIR=\$(find /workspace/collections -type d -path '*/infra/automation_development_office/roles/bootstrap_controller/tasks' | head -n 1)
  if [ -n "\$DEST_DIR" ] && [ ! -f "\$DEST_DIR/apply_galaxy_hub_credentials.yml" ]; then
    cp -f "\$APPLY_GALAXY_SRC" "\$DEST_DIR/apply_galaxy_hub_credentials.yml"
    echo "\$DEST_DIR/apply_galaxy_hub_credentials.yml"
  fi
else
  echo "WARN: \$APPLY_GALAXY_SRC missing — hub-only may skip Galaxy credential apply"
fi

echo "=== Overlay Gateway auth apply (prefer admin basic auth) ==="
APPLY_GATEWAY_AUTH_SRC="\${APPLY_GATEWAY_AUTH_OVERLAY:-/opt/ado-ee/apply_gateway_auth.yml}"
if [ -f "\$APPLY_GATEWAY_AUTH_SRC" ]; then
  find /workspace/collections -type f -name 'apply_gateway_auth.yml' -print -exec cp -f "\$APPLY_GATEWAY_AUTH_SRC" {} \\;
else
  echo "WARN: \$APPLY_GATEWAY_AUTH_SRC missing — Gateway auth may fail with Controller OAuth token"
fi

echo "=== Overlay gateway_authenticators (disable async for ansible.platform 2.7) ==="
GATEWAY_AUTH_SRC="\${GATEWAY_AUTHENTICATORS_OVERLAY:-/opt/ado-ee/gateway_authenticators_main.yml}"
GATEWAY_MAPS_SRC="\${GATEWAY_AUTHENTICATOR_MAPS_OVERLAY:-/opt/ado-ee/gateway_authenticator_maps_main.yml}"
if [ -f "\$GATEWAY_AUTH_SRC" ]; then
  find /workspace/collections -path '*/infra/aap_configuration/roles/gateway_authenticators/tasks/main.yml' -print -exec cp -f "\$GATEWAY_AUTH_SRC" {} \\;
else
  echo "WARN: \$GATEWAY_AUTH_SRC missing — Gateway authenticator apply may fail (async unsupported)"
fi
if [ -f "\$GATEWAY_MAPS_SRC" ]; then
  find /workspace/collections -path '*/infra/aap_configuration/roles/gateway_authenticator_maps/tasks/main.yml' -print -exec cp -f "\$GATEWAY_MAPS_SRC" {} \\;
else
  echo "WARN: \$GATEWAY_MAPS_SRC missing — Gateway authenticator map apply may fail (async unsupported)"
fi

echo ""
echo "=== Collection install complete ==="
ansible-galaxy collection list
`;

  const stageAdoSourceBody = `import json
from pathlib import Path

source = Path('/workspace/ado-source')
manifest = json.loads((source / 'MANIFEST.json').read_text())
info = manifest.get('collection_info', {})

def q(value):
    return '"' + str(value).replace('"', '\\\\"') + '"'

lines = [
    '---',
    f"namespace: {q(info.get('namespace', 'infra'))}",
    f"name: {q(info.get('name', 'ado'))}",
    f"version: {info.get('version', '1.0.0')}",
    f"readme: {info.get('readme', 'README.md')}",
    'authors:',
]
for author in info.get('authors') or ['Automation Development Office']:
    lines.append(f"  - {q(author)}")
lines.extend([
    'description: >-',
    f"  {info.get('description', 'Automation Development Office collection.')}",
])
if info.get('license_file'):
    lines.append(f"license_file: {info['license_file']}")
elif info.get('license'):
    lines.append('license:')
    for license_name in info['license']:
        lines.append(f"  - {q(license_name)}")
if info.get('tags'):
    lines.append('tags:')
    for tag in info['tags']:
        lines.append(f"  - {tag}")
lines.append('dependencies:')
deps = info.get('dependencies') or {}
if deps:
    for name, version in deps.items():
        lines.append(f"  {q(name)}: {q(version)}")
else:
    lines.append('  {}')
for key in ('repository', 'documentation', 'homepage', 'issues'):
    if info.get(key):
        lines.append(f"{key}: {info[key]}")
(source / 'galaxy.yml').write_text('\\n'.join(lines) + '\\n')
for generated_file in ('MANIFEST.json', 'FILES.json'):
    generated_path = source / generated_file
    if generated_path.exists():
        generated_path.unlink()
`;

  fs.writeFileSync(collectionInstallScript, collectionInstallBody, { mode: 0o755 });
  fs.writeFileSync(stageAdoSourceScript, stageAdoSourceBody);
  const collectionInstallCode = await runStream(
    'bash',
    [collectionInstallScript],
    workRoot,
    'Installing collections'
  );

  if (collectionInstallCode !== 0) {
    event(`Bootstrap failed during collection install exitCode=${collectionInstallCode}`);
    latestDebug.result = withRunCorrelation({
      status: 'failed',
      exitCode: collectionInstallCode,
      repoDir,
      error: 'Collection install failed. Check logs.'
    });
    // 202 already sent — client polls /api/bootstrap/result.
    return;
  }

  await runStream(
    'git',
    ['config', '--global', 'user.email', data?.git?.email || 'ado-preflight@example.local'],
    workRoot,
    'Configuring Git user email'
  );

  await runStream(
    'git',
    ['config', '--global', 'user.name', data?.git?.name || 'ADO Preflight UI'],
    workRoot,
    'Configuring Git user name'
  );

  if (!gitUsesBearerAuth) {
    await runStream(
      'git',
      ['config', '--global', 'credential.helper', `store --file ${adoGitCredentialPaths().credentials}`],
      workRoot,
      'Configuring Git credential helper'
    );

    await runStream(
      'git',
      ['config', '--global', 'credential.useHttpPath', 'false'],
      workRoot,
      'Configuring Git credential scope'
    );
  }

  const cloneCode = await prepareBootstrapGitRepo({
    repoDir,
    workRoot,
    recloneRepo: overrideAll,
    repoUrl,
    branch: data.aap.git_branch,
    token: gitToken,
    scmTool,
    gitUsername: gitUsernameResolved,
    gitSkipTlsVerify,
    skipTlsVerify
  });

  if (cloneCode !== 0 || !fs.existsSync(repoDir)) {
    event(`Bootstrap failed during git prepare exitCode=${cloneCode}`);
    latestDebug.result = withRunCorrelation({
      status: 'failed',
      exitCode: cloneCode || 128,
      repoDir,
      error: 'Git clone/prepare failed. Check logs.',
      ...(simulationRequested ? {
        mode: 'simulation',
        label: simulationMeta?.label || 'Simulation — Local Generation Only',
        simulation: true,
        simulationRunId: simulationWorkspace?.runId,
        simulationRoot: simulationWorkspace?.runRoot
      } : {})
    });
    // 202 already sent — client polls /api/bootstrap/result.
    return;
  }

  event(bootstrapRepoExists(repoDir) ? 'Git repository ready' : 'Git repository cloned');

  if (gitAuthIncludePath) {
    await runStream(
      'git',
      ['config', '--local', '--unset-all', 'http.extraHeader'],
      repoDir,
      'Clearing previous Bearer headers'
    );
    await runStream(
      'git',
      ['config', '--local', 'include.path', gitAuthIncludePath],
      repoDir,
      'Configuring local Bitbucket Bearer include file'
    );
  }

  ensureStarterFiles(repoDir, envName);

  // Playbook-adjacent collections/ wins over ANSIBLE_COLLECTIONS_PATH in Ansible
  // 2.15+, so a vendored infra.automation_development_office from git would shadow the bootstrap tarball.
  const vendoredAdo = path.join(repoDir, 'collections', 'ansible_collections', 'infra', 'ado');
  if (fs.existsSync(vendoredAdo)) {
    event(`Removing vendored infra.automation_development_office that shadows bootstrap collection: ${vendoredAdo}`);
    fs.rmSync(vendoredAdo, { recursive: true, force: true });
  }

  event(`Writing preflight JSON ${preflightFile}`);
  // On-disk file keeps real secrets for Ansible; logs/API get a redacted view only.
  // A focused run persists exactly the payload that was verified and sealed at acceptance.
  if (!acceptance.matchesSealed(data)) {
    throw new Error('The payload to persist differs from the payload that was verified at acceptance.');
  }
  fs.writeFileSync(preflightPath, serializePersistedPayload(data));
  if (latestDebug.runSnapshot) {
    latestDebug.runSnapshot.preflightWritten = true;
  }
  ensurePreflightSecretsGitignore(repoDir);
  event('Ensured .gitignore excludes plaintext ado-preflight-*.json from git commits');
  append('\n=== Effective preflight JSON (secrets redacted for logs) ===\n');
  append(formatPreflightJsonForLog(data));

  event('Writing ado-extra-vars.json for debug only; not passed to Ansible');
  fs.writeFileSync(extraVarsPath, JSON.stringify({
    component: selectedComponents,
    components: data.components || [],
    component_apps: data.component_apps || {},
    selected_component_apps: selectedComponentApps,
    generate_env_vars_component: selectedComponents,
    generate_playbook_repo_component: selectedComponents,
    generate_aap_config_component: selectedComponents,
    generate_env_vars_components: selectedComponentApps,
    generate_playbook_repo_components: selectedComponentApps,
    generate_aap_config_components: selectedComponentApps,
    component_config: data.component_config || {},
    component_vars: data.component_config || {},
    component_options: data.component_options || {},
    machine_credential: data.aap.machine_credential || {},
    git_auto_push: autoGitPush,
    git_overwrite_generated: overrideAll,
    git_overrides: gitOverrides,
    git_override_group_vars_env: overrideGroupVarsEnv,
    git_override_job_workflow_templates: overrideJtWf,
    git_skip_tls_verify: gitSkipTlsVerify,
    git_controller_skip_tls_verify: data?.git?.controller_skip_tls_verify === true,
    git_vars_only: varsOnly,
    git_refresh_controller_dependencies: data?.git?.refresh_controller_dependencies === true,
    scm_tool: scmTool,
    git_auth_mode: gitUsesBearerAuth ? 'bearer' : 'basic',
    aap_enabled: configureAap,
    skip_tls_verify: skipTlsVerify,
    ansible_tls_verify: skipTlsVerify ? 'false' : 'true',
    ansible_verbosity: ansibleVerbosity,
    ansible_verbosity_flag: ansibleVerbosityFlag,
    ansible_extra_args: ansibleExtraArgsRaw,
    encrypt_vault_files: encryptVaultFiles,
    bootstrap_hub_update_collection_only: hubUpdateCollectionOnly,
    bootstrap_controller_vars_only: varsOnly
  }, null, 2));

  const vaultRuntime = await loadVaultRuntime();
  releaseRunVaultFile();
  runVaultHandle = vaultRuntime.createVaultPasswordFile(vaultPassword);
  const vaultPassFileQuoted = vaultRuntime.shellQuote(runVaultHandle.path);
  event(`Temporary Vault password file ready outside the Git checkout (storage: ${runVaultHandle.storage}); removed when the run ends`);

  const gitPrepBash = overrideAll
    ? `echo "Git override (all): removing group_vars, playbooks, and configs"
rm -rf group_vars playbooks configs`
    : [
      `echo "Incremental git update: preserving existing pod clone (env=${envName})"`,
      `mkdir -p "group_vars/all/${envName}"`,
      overrideGroupVarsEnv
        ? `echo "Git override (group_vars): removing group_vars/all/${envName}"
rm -rf "group_vars/all/${envName}"`
        : '',
      overrideJtWf
        ? `echo "Git override (job/workflow templates): removing configs/job_templates and configs/workflows"
rm -rf configs/job_templates configs/workflows`
        : ''
    ].filter(Boolean).join('\n');

  let applyQuarantine = null;
  if (applyOnlyRequested) {
    const {
      quarantineNonManifestConfigs,
      restoreAapConfigQuarantine,
      recoverOrphanedAapConfigQuarantines
    } = await import('./src/aapConfigManifest.mjs');
    const manifest = generationArtifact?.aapConfigManifest;
    if (!manifest?.files?.length) {
      event('Apply Only aborted: generation artifact has no AAP configuration manifest');
      bootstrapRunning = false;
      latestDebug.result = withRunCorrelation({
        status: 'failed',
        exitCode: 2,
        mode: 'apply_only',
        label: 'Apply AAP Configuration',
        error: 'Generation artifact is missing an AAP configuration manifest.',
        fix: 'Re-run Generate Only so Apply can use an exact Contoller YAML set.',
        jobsLaunched: false
      });
      return;
    }
    // Heal any prior interrupted Apply before starting a new quarantine window.
    const prior = recoverOrphanedAapConfigQuarantines(repoDir);
    if (prior.recovered) {
      event(`Restored ${prior.recovered} prior interrupted Apply quarantine(s) before new Apply`);
    }
    applyQuarantine = quarantineNonManifestConfigs(repoDir, manifest);
    event(
      `Apply scope: keeping ${applyQuarantine.kept.length} approved config file(s); `
      + `quarantined ${applyQuarantine.moved.length} unrelated workspace file(s)`
    );
    for (const moved of applyQuarantine.moved.slice(0, 12)) {
      event(`Quarantined from Apply: ${moved.from}`);
    }
    if (applyQuarantine.moved.length > 12) {
      event(`Quarantined ${applyQuarantine.moved.length - 12} additional unrelated config file(s)`);
    }
    applyQuarantine._restore = () => restoreAapConfigQuarantine(repoDir, applyQuarantine);
  }

  let code;
  try {
  code = await runStream('bash', ['-lc', `
set -euo pipefail
export ANSIBLE_COLLECTIONS_PATH=/workspace/collections:/usr/share/ansible/collections
export ANSIBLE_COLLECTIONS_PATHS=/workspace/collections:/usr/share/ansible/collections
export ANSIBLE_HOST_KEY_CHECKING=false
export ANSIBLE_FORCE_COLOR=false
${ansibleTlsShellLines({ controllerSkipTls: skipTlsVerify, gitSkipTls: gitSkipTlsVerify })}

cd ${repoDir}
export ANSIBLE_VAULT_PASSWORD_FILE=${vaultPassFileQuoted}

git config --local http.sslVerify ${gitHttpSslVerifyValue(gitSkipTlsVerify)} || true
${gitToken ? gitBashAuthSetup(repoUrl) : ''}

echo ""
echo "=== Remove playbook-adjacent vendored infra.automation_development_office (shadows /workspace/collections) ==="
rm -rf collections/ansible_collections/infra/ado

echo ""
echo "=== Prepare generated bootstrap content ==="
${gitPrepBash}

echo ""
echo "=== Ignore plaintext preflight JSON / vault pass (never commit secrets) ==="
git ls-files -z -- 'ado-preflight-*.json' 'tmp-ado-preflight-*.json' 'ado-extra-vars.json' '.vault_pass' '.vault_pass.*' '.vault-pass' '.vault-pass.*' 2>/dev/null \
  | while IFS= read -r -d '' f; do
      case "$f" in
        *.json.vault.yml) continue ;;
      esac
      git rm -f --cached -- "$f" || true
    done
git add -f -- .gitignore || true

echo ""
echo "=== Effective preflight JSON ==="
echo "(on-disk ${preflightFile} unchanged for Ansible; secrets were redacted in server logs above — do not cat this file into logs)"

echo ""
echo "=== Starter files check ==="
ls -l run-ado-scaffolding.yml 00-controller-bootstrap.yml inventory ansible.cfg

echo ""
echo "=== Run bootstrap scaffolding ==="
ansible-playbook \\
  -c local \\
  -i inventory \\
  run-ado-scaffolding.yml \\
  ${ansibleVerbosityFlag} \\
  -e preflight_json=${preflightFile} \\
  -e env=${envName} \\
  -e aap_version=${aapVersionNumber(
    installAapDuringBootstrap
      ? (data.component_config?.aap?.deployment_version || data?.aap?.version)
      : data?.aap?.version
  )} \\
  -e controller_validate_certs=false \\
  -e controller_verify_ssl=false \\
  -e tower_verify_ssl=false \\
  -e validate_certs=false \\
  -e verify_ssl=false \\
  -e skip_tls_verify=${skipTlsVerify ? 'true' : 'false'} \\
  -e ansible_tls_verify=${skipTlsVerify ? 'false' : 'true'} \\
  -e bootstrap_hub_update_collection_only=${hubUpdateCollectionOnly ? 'true' : 'false'} \\
  -e bootstrap_controller_vars_only=${varsOnly ? 'true' : 'false'} \\
  -e bootstrap_vars_only=${varsOnly ? 'true' : 'false'} \\
  -e generate_playbooks=${generatePlaybooks ? 'true' : 'false'} \\
  -e generate_aap_configs=${generateAapConfigs ? 'true' : 'false'} \\
  -e apply_aap_configs=${applyAapConfigs ? 'true' : 'false'} \\
  -e bootstrap_apply_aap_configs=${bootstrapApplyAapConfigs ? 'true' : 'false'} \\
  -e bootstrap_controller_apply_aap_configs=${applyAapConfigs ? 'true' : 'false'} \\
  -e bootstrap_controller_aap_smoke_test_enabled=${disableControllerSmokeTest ? 'false' : 'true'} \\
  -e generate_env_vars_use_aap=${generateEnvVarsUseAap ? 'true' : 'false'} \\
  -e generate_playbook_repo_pause_for_push=false \\
  -e bootstrap_generate_playbook_repo_pause_after_generate=false \\
  -e generate_playbook_repo_git_push=${autoGitPush ? 'true' : 'false'} \\
  -e generate_playbook_repo_git_commit=${autoGitPush ? 'true' : 'false'} \\
  -e generate_playbook_repo_git_mode=${autoGitPush ? 'push' : 'manual'} \\
  -e bootstrap_generate_playbook_repo_git_mode=${autoGitPush ? 'push' : 'manual'} \\
  -e generate_playbook_repo_git_url=${JSON.stringify(repoUrl)} \\
  -e bootstrap_generate_playbook_repo_git_url=${JSON.stringify(repoUrl)} \\
  -e generate_playbook_repo_git_ssl_verify=${gitSkipTlsVerify ? 'false' : 'true'} \\
  -e bootstrap_generate_playbook_repo_git_ssl_verify=${gitSkipTlsVerify ? 'false' : 'true'} \\
  -e bootstrap_controller_git_skip_tls_verify=${data?.git?.controller_skip_tls_verify === true ? 'true' : 'false'} \\
  -e generate_playbook_repo_git_branch="${data.aap.git_branch}" \\
  -e bootstrap_generate_playbook_repo_git_branch="${data.aap.git_branch}" \\
  -e generate_playbook_repo_git_commit_message="Generate ADO bootstrap content for ${envName}" \\
  -e bootstrap_generate_env_vars_force=${overrideGroupVarsEnv ? 'true' : 'false'} \\
  -e generate_env_vars_force=${overrideGroupVarsEnv ? 'true' : 'false'} \\
  -e bootstrap_generate_playbook_repo_force=${overrideAll ? 'true' : 'false'} \\
  -e bootstrap_controller_generate_aap_configs_force_job_workflows=${overrideJtWf ? 'true' : 'false'} \\
  -e generate_env_vars_encrypt_vault_files=${encryptVaultFiles ? 'true' : 'false'} \\
  -e bootstrap_generate_env_vars_encrypt_vault_files=${encryptVaultFiles ? 'true' : 'false'} \\
  -e bootstrap_generate_env_vars_vault_password_file=${vaultPassFileQuoted} \\
  -e bootstrap_generate_playbook_repo_write_galaxy_requirements=${hubPublishRequested ? 'true' : 'false'} \\
  --vault-password-file ${vaultPassFileQuoted}${ansibleExtraArgsShell ? ` \\
  ${ansibleExtraArgsShell}` : ''}
`], workRoot, 'Running ansible-playbook', {
    ...bootstrapEnv,
    ...aapVerifyEnvForRepo(repoDir)
  });
  } finally {
    if (applyQuarantine?._restore) {
      try {
        const restored = applyQuarantine._restore();
        event(`Restored ${restored.restored?.length || 0} quarantined workspace config file(s) after Apply`);
      } catch (err) {
        event(`Warning: failed to restore quarantined Contoller configs: ${err.message}`);
      }
    }
  }

  const runtimeMs = bootstrapStartedAt ? Date.now() - bootstrapStartedAt : null;
  // Gateway authentication is a few tasks inside this one play, so the exit code is the truth and
  // the log names the task. Say which happened, and never claim "applied" from a clean exit alone.
  let gatewayAuthOutcome = { outcome: 'not-requested', task: '', message: '' };
  if (gatewayAuthRequested && !simulationRequested && !generateOnlyRequested && !applyOnlyRequested) {
    const { assessGatewayAuthOutcome } = await import('./src/gatewayAuthRunOutcome.mjs');
    gatewayAuthOutcome = assessGatewayAuthOutcome({ requested: true, exitCode: code, log: latestLog });
    event(`Gateway authentication: ${gatewayAuthOutcome.outcome}${gatewayAuthOutcome.task ? ` (${gatewayAuthOutcome.task})` : ''}`);
    append(`\n=== Gateway authentication ===\n${gatewayAuthOutcome.message}\n`);
  }
  // Simulation / Generate Only / Apply Only never open the live component playbook runner.
  localComponentContext = (!simulationRequested
    && !generateOnlyRequested
    && !applyOnlyRequested
    && code === 0
    && !configureAap
    && !hubUpdateCollectionOnly
    && !varsOnly)
    ? {
      id: require('crypto').randomUUID(),
      repoDir,
      environment: envName,
      preflightPath,
      runId: latestDebug.runSnapshot?.runId || null,
      fingerprintDigest: latestDebug.runSnapshot?.fingerprintDigest
        || latestDebug.result?.fingerprintDigest
        || null,
      generationIdentity: latestDebug.generationIdentity || null,
      aapEnabled: false,
      env: {
        ...bootstrapEnv,
        ...aapVerifyEnvForRepo(repoDir),
        ANSIBLE_COLLECTIONS_PATH: '/workspace/collections:/usr/share/ansible/collections',
        ANSIBLE_COLLECTIONS_PATHS: '/workspace/collections:/usr/share/ansible/collections',
        ANSIBLE_FORCE_COLOR: 'false'
      }
    }
    : null;
  const generationCompleteness = await assessGenerationCompletenessForResult(
    data,
    repoDir,
    code
  );
  if (generationCompleteness?.ok === false) {
    for (const msg of generationCompleteness.errors || []) {
      event(`Generation incomplete: ${msg}`);
    }
  } else if (Array.isArray(generationCompleteness?.warnings) && generationCompleteness.warnings.length) {
    for (const msg of generationCompleteness.warnings) {
      event(`Generation note: ${msg}`);
    }
  }
  const currentCollection = currentAdoCollectionIdentity();
  let hubLookup = { ok: false, identity: null, error: '' };
  const previousHubCollection = readLastHubAdoCollection();
  if (code === 0 && data?.aap?.enabled !== false && !simulationRequested) {
    try {
      hubLookup = await discoverHubAdoCollectionIdentity(data.aap || {}, {
        skipTls: data?.aap?.skip_tls_verify === true
      });
    } catch (err) {
      hubLookup = { ok: false, identity: null, error: err.message };
    }
  }
  const collectionContentChanged = code === 0
    && hubLookup.ok === true
    && hubArtifactContentChanged({
      previous: previousHubCollection,
      current: hubLookup.identity
    });
  let dependencyRefresh = {
    requested: false,
    ok: true,
    reason: data?.aap?.enabled === false ? 'without-aap' : 'not-requested',
    recap: formatDependencyRefreshRecap({
      requested: false,
      reason: data?.aap?.enabled === false ? 'without-aap' : 'not-requested'
    })
  };
  let dependencyVerification = {
    projectSync: '',
    dependencyInstallation: '',
    hubCollectionContent: '',
    controllerCollectionContent: ''
  };
  const shouldPrepareStamp = code === 0 && !applyOnlyRequested && generatePlaybooks;
  if (shouldPrepareStamp) {
    try {
      const previousStamp = resolvePreviousRequirementsStamp(repoDir, capturedRequirementsStamp);
      const refreshRequested = !simulationRequested
        && !generateOnlyRequested
        && shouldRefreshControllerDependencies(data, { collectionContentChanged });
      const prepared = await prepareGeneratedRequirementsStamp({
        data,
        repoDir,
        previousStamp,
        refreshRequested,
        autoGitPush: autoGitPush && !simulationRequested && !generateOnlyRequested,
        gitToken,
        scmTool,
        gitSkipTlsVerify
      });
      if (!prepared.ok) {
        dependencyRefresh = {
          requested: refreshRequested,
          ok: refreshRequested ? false : true,
          reason: refreshRequested
            ? refreshDecisionReason(data, { collectionContentChanged })
            : (data?.aap?.enabled === false ? 'without-aap' : 'not-requested'),
          error: prepared.error,
          recap: refreshRequested
            ? formatDependencyRefreshRecap({
              requested: true,
              ok: false,
              error: prepared.error
            })
            : `Controller project dependency refresh: not requested; stamp preserve failed — ${prepared.error}`
        };
      } else if (refreshRequested) {
        dependencyRefresh = await runControllerDependencyRefresh({
          data,
          repoDir,
          autoGitPush,
          gitToken,
          scmTool,
          gitSkipTlsVerify,
          collectionContentChanged,
          alreadyPrepared: true
        });
      } else {
        dependencyRefresh = {
          requested: false,
          ok: true,
          reason: data?.aap?.enabled === false ? 'without-aap' : 'not-requested',
          stampPreserved: Boolean(prepared.stamp),
          recap: formatDependencyRefreshRecap({
            requested: false,
            reason: data?.aap?.enabled === false ? 'without-aap' : 'not-requested'
          })
        };
        if (prepared.stamp) {
          dependencyRefresh.recap += `\nDependency refresh stamp: preserved (${prepared.stamp})`;
        }
        if (
          data?.aap?.enabled !== false
          && prepared.pushed === true
          && !simulationRequested
          && !generateOnlyRequested
        ) {
          const synced = await syncControllerProject(data);
          dependencyRefresh.projectSync = synced.ok ? 'successful' : (synced.reason || 'failed');
          const inspected = verifyDependencyInstallation({ stdoutResponse: synced.stdoutResponse });
          dependencyRefresh.dependencyInstallation = inspected.installed
            ? 'installed'
            : (inspected.skipped ? 'skipped (cache reuse allowed)' : (inspected.reason || 'not verified'));
          if (!synced.ok) {
            dependencyRefresh.ok = false;
            dependencyRefresh.error = synced.reason;
            dependencyRefresh.recap += `\nController project sync after stamp preserve: failed — ${synced.reason}`;
          } else {
            dependencyRefresh.updateId = synced.updateId;
            dependencyRefresh.stdoutResponse = synced.stdoutResponse;
          }
        } else if (data?.aap?.enabled === false) {
          dependencyRefresh.projectSync = 'not applicable (Without AAP)';
          dependencyRefresh.dependencyInstallation = 'not applicable (Without AAP)';
        } else {
          dependencyRefresh.projectSync = 'completed during Bootstrap';
          dependencyRefresh.dependencyInstallation = 'not requested (cache reuse allowed)';
        }
      }
    } catch (err) {
      dependencyRefresh = {
        requested: shouldRefreshControllerDependencies(data, { collectionContentChanged }),
        ok: false,
        reason: refreshDecisionReason(data, { collectionContentChanged }),
        error: err.message,
        recap: formatDependencyRefreshRecap({
          requested: shouldRefreshControllerDependencies(data, { collectionContentChanged }),
          ok: false,
          error: err.message
        })
      };
    }
  } else if (simulationRequested || generateOnlyRequested || applyOnlyRequested) {
    dependencyRefresh = {
      requested: false,
      ok: true,
      reason: applyOnlyRequested ? 'apply-only' : (simulationRequested ? 'simulation' : 'generate-only'),
      recap: applyOnlyRequested
        ? 'Controller project dependency refresh: skipped (Apply AAP Configuration does not publish Git)'
        : 'Controller project dependency refresh: skipped (local generation only)'
    };
  }

  if (code === 0 && data?.aap?.enabled !== false) {
    let hubAfter = hubLookup;
    if (dependencyRefresh?.requested === true && !simulationRequested) {
      try {
        hubAfter = await discoverHubAdoCollectionIdentity(data.aap || {}, {
          skipTls: data?.aap?.skip_tls_verify === true
        });
      } catch (err) {
        hubAfter = { ok: false, identity: null, error: err.message };
      }
    }
    const hubVerify = verifyHubCollectionContent({ actual: hubAfter.identity });
    const localHub = compareLocalAndHubCollection(currentCollection, hubAfter.identity);
    const galaxyDownload = parseGalaxyDownloadFromStdout(
      dependencyRefresh?.stdoutResponse?.text || ''
    );
    dependencyVerification = {
      projectSync: dependencyRefresh.projectSync
        || (dependencyRefresh.updateId
          ? (dependencyRefresh.ok ? 'successful' : 'failed')
          : (simulationRequested || generateOnlyRequested || applyOnlyRequested
            ? 'not requested'
            : 'completed during Bootstrap')),
      dependencyInstallation: dependencyRefresh.dependencyInstallation
        || (dependencyRefresh.requested === true
          ? (dependencyRefresh.installed === true
            ? 'installed'
            : (dependencyRefresh.skipped === true ? 'skipped' : 'not verified'))
          : 'not requested (cache reuse allowed)'),
      hubCollectionContent: hubVerify.status === CONTENT_VERIFICATION.verified
        ? `${formatHubContentStatus(hubAfter.identity, { changed: collectionContentChanged })}${
          localHub.status === CONTENT_VERIFICATION.mismatch ? `; ${localHub.reason}` : ''
        }${galaxyDownload?.version ? `; Galaxy fetched ${galaxyDownload.version}` : ''}`
        : CONTENT_VERIFICATION.notVerified,
      controllerCollectionContent: controllerCollectionContentStatus(),
      freshnessWarning: dependencyFreshnessWarning({
        collectionContentChanged,
        localHubMismatch: localHub.status === CONTENT_VERIFICATION.mismatch,
        hubVerified: hubVerify.status === CONTENT_VERIFICATION.verified,
        refreshRequested: dependencyRefresh?.requested === true && dependencyRefresh?.ok === true
      })
    };
    if (dependencyVerification.freshnessWarning) {
      event(`Dependency freshness warning: ${dependencyVerification.freshnessWarning}`);
    }
    const refreshSucceeded = dependencyRefresh?.requested === true && dependencyRefresh?.ok === true;
    if (hubAfter.ok && hubAfter.identity && (!previousHubCollection || refreshSucceeded)) {
      try {
        writeLastHubAdoCollection(hubAfter.identity);
      } catch (err) {
        event(`Warning: could not record Hub ADO collection identity: ${err.message}`);
      }
    }
  } else if (data?.aap?.enabled === false) {
    dependencyVerification = {
      projectSync: 'not applicable (Without AAP)',
      dependencyInstallation: 'not applicable (Without AAP)',
      hubCollectionContent: 'not applicable (Without AAP)',
      controllerCollectionContent: 'not applicable (Without AAP)'
    };
  }

  const verificationRecap = formatDependencyVerificationRecap(dependencyVerification);
  event(dependencyRefresh.recap);
  append(`\n=== Controller project dependency refresh ===\n${dependencyRefresh.recap}\n`);
  if (verificationRecap) {
    event(verificationRecap.replace(/\n/g, ' | '));
    append(`\n=== Collection content verification ===\n${verificationRecap}\n`);
  }
  if (hubPublishRequested && code === 0 && currentCollection) {
    try {
      writeLastPublishedAdoCollection(currentCollection);
    } catch (err) {
      event(`Warning: could not record published ADO collection identity: ${err.message}`);
    }
  }

  let bootstrapRecap = buildBootstrapRecap(
    data,
    repoDir,
    selectedComponentApps,
    runtimeMs,
    generationCompleteness
  );
  bootstrapRecap = `${bootstrapRecap || ''}${dependencyRefresh.recap}\n`;
  if (verificationRecap) {
    bootstrapRecap = `${bootstrapRecap}${verificationRecap}\n`;
  }
  if (simulationRequested) {
    const simBanner = [
      '',
      '=== Simulation — Local Generation Only ===',
      'Mode: real local Ansible scaffolding (no Contoller apply, no Git push, no Hub, no cluster mutate)',
      `Workspace: ${simulationWorkspace?.runRoot || repoDir}`,
      'External infrastructure: not contacted / not deployed',
      ...(simulationMeta?.warnings || []).map(w => `Note: ${w}`),
      ''
    ].join('\n');
    bootstrapRecap = `${simBanner}${bootstrapRecap || ''}`;
  }
  if (generateOnlyRequested) {
    const genBanner = [
      '',
      '=== Generate Only — Artifacts Ready to Review ===',
      'Mode: publishable scaffolding on the real Git clone',
      'Contoller apply: false · Git push: false · Project sync: false · Jobs: false',
      `Repo: ${repoDir}`,
      'Next: Review Changes → Publish → Sync AAP Project → Apply AAP Configuration',
      ...(generateOnlyMeta?.warnings || []).map(w => `Note: ${w}`),
      ''
    ].join('\n');
    bootstrapRecap = `${genBanner}${bootstrapRecap || ''}`;
  }
  if (applyOnlyRequested) {
    const applyBanner = [
      '',
      '=== Apply AAP Configuration ===',
      'Mode: Contoller inventory / credentials / job templates / workflows only',
      'Git push: false · Playbook regenerate: false · Smoke-test job: false',
      `Repo: ${repoDir}`,
      ''
    ].join('\n');
    bootstrapRecap = `${applyBanner}${bootstrapRecap || ''}`;
  }

  let resultMode = 'bootstrap';
  let resultLabel;
  if (applyOnlyRequested) {
    resultMode = 'apply_only';
    resultLabel = 'Apply AAP Configuration';
  } else if (generateOnlyRequested) {
    resultMode = 'generate_only';
    resultLabel = generateOnlyMeta?.label || 'Generate Only — Artifacts Ready to Review';
  } else if (simulationRequested) {
    resultMode = 'simulation';
    resultLabel = simulationMeta?.label || 'Simulation — Local Generation Only';
  }

  event(resultMode === 'bootstrap'
    ? `Bootstrap finished exitCode=${code}`
    : `${resultLabel || resultMode} finished exitCode=${code}`);

  if (scaffoldingEpoch !== bootstrapEpoch) {
    return;
  }

  if (code === 0 && (generateOnlyRequested || (!simulationRequested && !applyOnlyRequested && generatePlaybooks))) {
    try {
      const { buildGenerationArtifact } = await import('./src/artifactContinuity.mjs');
      setGenerationArtifact(buildGenerationArtifact({
        repoDir,
        mode: generateOnlyRequested ? 'generate_only' : (simulationRequested ? 'simulation' : 'bootstrap'),
        environment: envName,
        aapHostname: data?.aap?.hostname,
        organization: data?.aap?.organization,
        project: data?.aap?.project,
        gitUrl: data?.aap?.git_url || data?.git?.url,
        gitBranch: data?.aap?.git_branch || data?.git?.branch,
        selectedComponents: Array.isArray(data?.components) ? data.components : [],
        selectedComponentApps: Array.isArray(selectedComponentApps) ? selectedComponentApps : []
      }));
      const manifestCount = generationArtifact?.aapConfigManifest?.files?.length || 0;
      const excludedCount = generationArtifact?.aapConfigManifest?.excluded?.length || 0;
      event(
        `Generation artifact recorded id=${generationArtifact.id} fingerprint=${generationArtifact.fingerprint.slice(0, 12)}…`
        + ` aapConfigs=${manifestCount} excludedWorkspaceConfigs=${excludedCount}`
      );
      for (const warning of generationArtifact?.aapConfigManifest?.warnings || []) {
        event(`Apply-scope note: ${warning}`);
      }
    } catch (err) {
      event(`Warning: could not fingerprint generation artifact: ${err.message}`);
    }
  }
  if (code === 0 && applyOnlyRequested && generationArtifact) {
    setGenerationArtifact({
      ...generationArtifact,
      appliedAt: new Date().toISOString()
    });
  }

  const refreshFailed = dependencyRefresh?.requested === true && dependencyRefresh?.ok !== true;
  latestDebug.result = withRunCorrelation({
    status: (code === 0 && !refreshFailed) ? 'complete' : 'failed',
    exitCode: refreshFailed && code === 0 ? 2 : code,
    mode: resultMode,
    label: resultLabel,
    simulation: simulationRequested,
    generateOnly: generateOnlyRequested,
    applyOnly: applyOnlyRequested,
    simulationRunId: simulationWorkspace?.runId,
    simulationRoot: simulationWorkspace?.runRoot,
    simulationForced: simulationMeta?.forced || [],
    simulationWarnings: simulationMeta?.warnings || [],
    generateOnlyForced: generateOnlyMeta?.forced || [],
    generateOnlyWarnings: generateOnlyMeta?.warnings || [],
    infrastructureDeployed: false,
    controllerApplied: applyOnlyRequested ? code === 0 : false,
    controllerProjectSynced: false,
    jobsLaunched: false,
    gitPushed: Boolean(autoGitPush && code === 0 && !simulationRequested && !generateOnlyRequested && !applyOnlyRequested)
      || Boolean(dependencyRefresh?.ok === true && dependencyRefresh?.requested === true),
    generationArtifactId: generationArtifact?.id || null,
    generationFingerprint: generationArtifact?.fingerprint || null,
    scaffoldingFlags: {
      generate_playbooks: generatePlaybooks,
      generate_aap_configs: generateAapConfigs,
      apply_aap_configs: applyAapConfigs,
      bootstrap_apply_aap_configs: bootstrapApplyAapConfigs,
      generate_playbook_repo_git_push: autoGitPush,
      bootstrap_controller_aap_smoke_test_enabled: !disableControllerSmokeTest
    },
    bootstrapRuntimeMs: runtimeMs,
    bootstrapRuntime: formatBootstrapRuntime(runtimeMs),
    repoDir,
    preflightFile,
    selectedComponents,
    selectedComponentApps,
    autoGitPush,
    varsOnly,
    gitOverrides,
    overrideAll,
    overrideGroupVarsEnv,
    overrideJtWf,
    overwriteGenerated: overrideAll,
    ansibleVerbosity,
    ansibleVerbosityFlag,
    ansibleExtraArgs: ansibleExtraArgsRaw,
    skipTlsVerify,
    gitSkipTlsVerify,
    encryptVaultFiles,
    bootstrapRecap,
    dependencyRefresh,
    generationCompleteness,
    generationComplete: generationCompleteness?.ok !== false,
    ...(gatewayAuthOutcome.outcome !== 'not-requested'
      ? { gatewayAuth: { outcome: gatewayAuthOutcome.outcome, task: gatewayAuthOutcome.task, message: gatewayAuthOutcome.message } }
      : {}),
    gitTokenProvided: Boolean(gitToken),
    ...(refreshFailed
      ? { error: dependencyRefresh.error || 'Controller project dependency refresh failed.' }
      : {})
  });
  persistLatestResultToDisk();

  append(`\n\nRESULT:\n${JSON.stringify(latestDebug.result, null, 2)}${bootstrapRecap}\n`);
  } catch (err) {
    if (scaffoldingEpoch !== bootstrapEpoch) {
      return;
    }
    event(`Bootstrap failed: ${err.message}`);
    append(`\nFATAL: ${err.message}\n`);
    const runtimeMs = bootstrapStartedAt ? Date.now() - bootstrapStartedAt : null;
    latestDebug.result = withRunCorrelation({
      status: 'failed',
      exitCode: 2,
      error: err.message,
      bootstrapRuntimeMs: runtimeMs,
      bootstrapRuntime: formatBootstrapRuntime(runtimeMs)
    });
    persistLatestResultToDisk();
    append(`\n\nRESULT:\n${JSON.stringify(latestDebug.result, null, 2)}\n`);
  } finally {
    releaseRunVaultFile(); // success, failure and cancel (epoch change) all land here
    if (scaffoldingEpoch === bootstrapEpoch) {
      bootstrapRunning = false;
      bootstrapStartedAt = null;
      if (installScopeKeyForRun) {
        const terminal = String(latestDebug?.result?.status || '').trim();
        aapInstallOperations.complete(installScopeKeyForRun, {
          status: terminal === 'complete' || terminal === 'failed' || terminal === 'interrupted'
            ? terminal
            : 'interrupted',
          runId: latestDebug?.result?.runId || latestDebug?.runSnapshot?.runId || null
        });
      }
    }
  }
}

app.use((req, res) => {
  // Stale hashed bundles (e.g. after rebuild) must 404 as JS — never return
  // index.html for /assets/*, or the browser keeps an old module graph while
  // the SPA shell quietly "succeeds" with HTML.
  const reqPath = String(req.path || '');
  if (reqPath.startsWith('/assets/')) {
    res.status(404).type('text/plain').send('Asset not found');
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(uiDir, 'index.html'));
});

const server = http.createServer(app);
let terminalWss;

try {
  const { WebSocketServer } = require('ws');
  // Path kept only to reject connections; no shell is spawned.
  terminalWss = new WebSocketServer({ server, path: '/api/terminal/ws' });
  terminalWss.on('connection', ws => {
    attachTerminalWebSocket(ws);
  });
  event('Pod terminal WebSocket rejects all connections (browser shell removed)');
} catch (err) {
  event(`Pod terminal WebSocket setup failed: ${err.message}`);
}

loadGenerationArtifactFromDisk();

// Vault password files never outlive a run: sweep anything a crash left behind, and clean on exit.
const vaultRuntimeReady = (async () => {
  try {
    const vaultRuntime = await loadVaultRuntime();
    vaultRuntime.installVaultExitCleanup();
    const swept = vaultRuntime.sweepVaultRuntime();
    event(`Vault runtime directory ${swept.root} (${vaultRuntime.resolveVaultRuntime().storage}); removed ${swept.removed} abandoned password file(s) at startup`);
  } catch (err) {
    event(`Warning: Vault runtime startup sweep failed: ${err.message}`);
  }
})();

/** Restore last Bootstrap run (logs/events/result) after Preflight restart. */
async function restorePersistedBootstrapRunOnStartup() {
  try {
    const h = await getHistoryStore();
    const root = await ensureHistoryRoot();
    const migrated = h.migrateLegacyRuns(root, path.join(workRoot, 'runs'));
    if (migrated.migrated) {
      event(`Migrated ${migrated.migrated} legacy run(s) into Run History at ${root}`);
    }
    const repaired = h.repairHistory(root);
    if (repaired.rebuilt || repaired.dropped || repaired.adopted || repaired.strayRemoved || repaired.tempRemoved) {
      event(
        `Run History integrity check at ${root}: `
        + `${repaired.rebuilt ? `index rebuilt (${repaired.reason}); ` : ''}`
        + `adopted=${repaired.adopted} dropped=${repaired.dropped} skipped=${repaired.skipped} `
        + `strayRemoved=${repaired.strayRemoved} tempRemoved=${repaired.tempRemoved}`
      );
    }
    const orphans = h.reconcileOrphanedHistory(root);
    if (orphans.changed) {
      event(`Marked ${orphans.changed} orphaned history run(s) interrupted after restart`);
    }
    h.pruneHistory(root);
    const storage = h.describeHistoryStorage(root);
    event(
      `Run History ready at ${root} (retention=${h.loadHistorySettings(root).retentionLimit}, `
      + `persistence=${storage.persistence})`
    );
    if (storage.warning) event(`Run History: ${storage.warning}`);

    const m = await getRunStore();
    let loaded = m.loadPersistedRun(workRoot, { markOrphanInterrupted: true });
    let fromHistory = false;
    if (!loaded) {
      // /workspace/runs is the working directory and does not survive container replacement.
      // Run History does (when durable), so rebuild the latest Bootstrap run from it. Statuses were
      // already reconciled above: a run that was active when the old server ended reads as interrupted.
      const prior = h.loadLatestFinishedBootstrapRun(root);
      if (!prior) return;
      loaded = { ...prior, orphaned: false };
      fromHistory = true;
    }
    latestLog = loaded.logs || '';
    latestEvents = loaded.events || '';
    latestDebug.runSnapshot = loaded.meta;
    latestDebug.result = loaded.result;
    const restoredAap = loaded.result?.fingerprint?.aap_enabled;
    if (restoredAap === true || restoredAap === false) {
      authoritativeAapEnabled = restoredAap;
    }
    if (loaded.result && loaded.meta?.status !== 'running') {
      lastBootstrapHistoryRunId = loaded.runId;
    }
    if (fromHistory) {
      event(
        `Restored Bootstrap run ${loaded.runId} from Run History `
        + `(status=${loaded.meta?.status}, logBytes=${(loaded.logs || '').length})`
      );
    } else if (loaded.orphaned) {
      event(
        `Restored interrupted Bootstrap run ${loaded.runId} from disk `
        + `(logBytes=${(loaded.logs || '').length}, eventBytes=${(loaded.events || '').length})`
      );
      // Mirror interrupt into history if not already.
      h.historyFinishRun(root, loaded.runId, {
        status: 'interrupted',
        result: loaded.result,
        logs: loaded.logs,
        events: loaded.events
      });
    } else if (loaded.result) {
      event(
        `Restored Bootstrap result for run ${loaded.runId} status=${loaded.result.status || loaded.meta?.status}`
      );
    } else {
      event(`Restored Bootstrap buffers for run ${loaded.runId} (no final result on disk)`);
    }
  } catch (err) {
    event(`Warning: could not restore persisted Bootstrap run: ${err.message}`);
  }
}

/** Restore Contoller YAML quarantined by an interrupted Apply (crash / kill). */
async function recoverOrphanedApplyQuarantinesOnStartup() {
  try {
    const { recoverOrphanedAapConfigQuarantines } = await import('./src/aapConfigManifest.mjs');
    const roots = [
      path.join(workRoot, 'bootstrap-sample'),
      generationArtifact?.repoDir
    ].filter(Boolean);
    const seen = new Set();
    for (const repoDir of roots) {
      const resolved = path.resolve(repoDir);
      if (seen.has(resolved) || !fs.existsSync(resolved)) continue;
      seen.add(resolved);
      const result = recoverOrphanedAapConfigQuarantines(resolved);
      if (result.recovered) {
        event(
          `Recovered ${result.recovered} interrupted Apply quarantine(s) under ${resolved}`
        );
        for (const report of result.reports || []) {
          event(
            `Quarantine restore: ${report.restored?.length || 0} file(s)`
            + (report.conflicts?.length ? ` · ${report.conflicts.length} conflict(s)` : '')
          );
        }
      }
    }
  } catch (err) {
    event(`Warning: Apply quarantine recovery failed: ${err.message}`);
  }
}

recoverOrphanedApplyQuarantinesOnStartup();

Promise.resolve()
  .then(() => vaultRuntimeReady) // abandoned password files are gone before the UI accepts a run
  .then(() => restorePersistedBootstrapRunOnStartup())
  .finally(() => {
    server.listen(port, '0.0.0.0', () => {
      event(`ADO Preflight UI listening on ${port}`);
      if (generationArtifact?.id) {
        event(`Generation artifact ready id=${generationArtifact.id}`);
      }
      if (latestDebug.runSnapshot?.runId) {
        event(`Active/last runId=${latestDebug.runSnapshot.runId} status=${latestDebug.result?.status || latestDebug.runSnapshot?.status || 'unknown'}`);
      }
    });
  });
