/**
 * Read-only discovery of the ACM hub that AutoShift and ACM enrollment depend on.
 *
 * What it reads (GET only, see HUB_DISCOVERY_PATHS):
 *   OpenShift version and channel      ClusterVersion
 *   ACM operator, channel, version     Subscription + ClusterServiceVersion, MultiClusterHub
 *   OpenShift GitOps                   Subscription + ClusterServiceVersion, ArgoCD
 *   ManagedClusterSets                 names
 *   ManagedClusters                    name, set, joined, available, AutoShift label count
 *   AutoShift prerequisites            the facts the pinned revision documents (see CHECKS)
 *
 * What it never does: create, patch, delete, import, enroll, or store the token. The
 * token is used by the caller for the request and is not in any value built here.
 *
 * Four reasons a fact can be unknown, kept apart because the fix differs:
 *   absent        the API answered and the thing is not there (404, or an empty list)
 *   denied        the API answered 401/403: this token cannot read it
 *   unreachable   no usable answer: network, TLS, timeout, 5xx, not JSON
 *   (incomplete)  an overall state: some facts were read and some were not
 * `denied` and `unreachable` are never treated as `absent`, and neither is ever ready.
 *
 * Pure. No I/O. The server does the GETs and hands the results to buildHubDiscovery.
 */

import { parseLabelLines } from './autoshiftValues.mjs';
import { resolveAutoshiftHub } from './openshiftInstallMethods.mjs';

/** Packages and namespaces named by the pinned AutoShift revision (afa72330). */
export const HUB_FACTS = Object.freeze({
  acmPackage: 'advanced-cluster-management',
  mcePackage: 'multicluster-engine',
  gitopsPackage: 'openshift-gitops-operator',
  defaultAcmNamespace: 'open-cluster-management',
  defaultGitopsNamespace: 'openshift-gitops',
  acmCliDeployment: 'acm-cli-downloads',
  autoshiftApplicationSet: 'autoshift-policies',
  minimumOpenShift: '4.20',
  clusterSetLabel: 'cluster.open-cluster-management.io/clusterset',
  autoshiftLabelPrefix: 'autoshift.io/'
});

const K8S_NAME = /^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/;

export function isSafePathName(value) {
  return typeof value === 'string' && value.length <= 253 && K8S_NAME.test(value);
}

/** Every request discovery makes. All GET. Namespaces are validated before they are used. */
export function hubDiscoveryPaths({ gitopsNamespace = HUB_FACTS.defaultGitopsNamespace } = {}) {
  const gitops = isSafePathName(gitopsNamespace) ? gitopsNamespace : HUB_FACTS.defaultGitopsNamespace;
  return {
    clusterVersion: '/apis/config.openshift.io/v1/clusterversions/version',
    subscriptions: '/apis/operators.coreos.com/v1alpha1/subscriptions',
    multiClusterHubs: '/apis/operator.open-cluster-management.io/v1/multiclusterhubs',
    argoCds: `/apis/argoproj.io/v1beta1/namespaces/${gitops}/argocds`,
    applicationSets: `/apis/argoproj.io/v1alpha1/namespaces/${gitops}/applicationsets`,
    managedClusterSets: '/apis/cluster.open-cluster-management.io/v1beta2/managedclustersets',
    managedClusters: '/apis/cluster.open-cluster-management.io/v1/managedclusters'
  };
}

/** Requests that depend on what the first round found. A name that is not a safe path segment is skipped. */
export function hubFollowUpPaths(first) {
  const subs = subscriptionsByPackage(first.subscriptions?.body);
  const acm = subs.get(HUB_FACTS.acmPackage);
  const gitops = subs.get(HUB_FACTS.gitopsPackage);
  const mch = firstItem(first.multiClusterHubs?.body);
  const acmNamespace = [mch?.metadata?.namespace, acm?.namespace, HUB_FACTS.defaultAcmNamespace].find(isSafePathName);
  const out = {};
  out.acmCliDownloads = `/apis/apps/v1/namespaces/${acmNamespace}/deployments/${HUB_FACTS.acmCliDeployment}`;
  if (acm && isSafePathName(acm.namespace) && isSafePathName(acm.csv)) {
    out.acmCsv = `/apis/operators.coreos.com/v1alpha1/namespaces/${acm.namespace}/clusterserviceversions/${acm.csv}`;
  }
  if (gitops && isSafePathName(gitops.namespace) && isSafePathName(gitops.csv)) {
    out.gitopsCsv = `/apis/operators.coreos.com/v1alpha1/namespaces/${gitops.namespace}/clusterserviceversions/${gitops.csv}`;
  }
  // The multicluster engine is installed by ACM as a dependency. Its release is read from the same
  // Subscription list and one ClusterServiceVersion GET. Nothing else about it is read.
  const mce = subs.get(HUB_FACTS.mcePackage);
  if (mce && isSafePathName(mce.namespace) && isSafePathName(mce.csv)) {
    out.mceCsv = `/apis/operators.coreos.com/v1alpha1/namespaces/${mce.namespace}/clusterserviceversions/${mce.csv}`;
  }
  return out;
}

/**
 * Turn the failure of a GET into one of the probe states. The server's request helper
 * rejects with a message, so classification reads the message.
 */
export function classifyProbeError(error) {
  const message = String(error && typeof error === 'object' && 'message' in error ? error.message : error || '');
  if (/token was rejected|HTTP (?:401|403)\b|forbidden|unauthori[sz]ed/i.test(message)) return 'denied';
  if (/HTTP 404\b/.test(message)) return 'absent';
  return 'unreachable';
}

/** A successful GET as a probe. */
export function okProbe(body) {
  return { state: 'ok', body };
}

/** A failed GET as a probe. `error` is kept for a person; the caller scrubs it. */
export function failedProbe(error) {
  return { state: classifyProbeError(error), body: null, error: String(error && typeof error === 'object' && 'message' in error ? error.message : error || '') };
}

// ---- reading the answers ----------------------------------------------------------------

function list(value) {
  return Array.isArray(value) ? value.filter(Boolean) : [];
}

function firstItem(body) {
  return list(body?.items)[0] || null;
}

function text(value) {
  return String(value ?? '').trim();
}

/** advanced-cluster-management.v2.17.0 -> 2.17.0 */
export function versionFromCsvName(name) {
  const match = /\.v(\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?)$/.exec(text(name));
  return match ? match[1] : '';
}

function subscriptionsByPackage(body) {
  const map = new Map();
  for (const item of list(body?.items)) {
    const pkg = text(item?.spec?.name);
    if (!pkg || map.has(pkg)) continue;
    map.set(pkg, {
      name: text(item?.metadata?.name),
      namespace: text(item?.metadata?.namespace),
      channel: text(item?.spec?.channel),
      source: text(item?.spec?.source),
      csv: text(item?.status?.installedCSV),
      currentCsv: text(item?.status?.currentCSV),
      state: text(item?.status?.state)
    });
  }
  return map;
}

/** Compare major.minor of two versions. Returns -1, 0, 1, or null when either does not parse. */
export function compareMinor(a, b) {
  const pa = /^(\d+)\.(\d+)/.exec(text(a));
  const pb = /^(\d+)\.(\d+)/.exec(text(b));
  if (!pa || !pb) return null;
  const x = [Number(pa[1]), Number(pa[2])];
  const y = [Number(pb[1]), Number(pb[2])];
  if (x[0] !== y[0]) return x[0] < y[0] ? -1 : 1;
  if (x[1] !== y[1]) return x[1] < y[1] ? -1 : 1;
  return 0;
}

function conditionStatus(conditions, type) {
  const found = list(conditions).find((condition) => condition?.type === type);
  return found ? text(found.status).toLowerCase() : '';
}

// ---- the report ------------------------------------------------------------------------

export const ITEM_STATES = Object.freeze({
  PASS: 'pass',
  FAIL: 'fail',
  UNKNOWN: 'unknown',
  INFO: 'info'
});

export const OVERALL_STATES = Object.freeze({
  READY: 'ready',
  NOT_READY: 'not_ready',
  INCOMPLETE: 'incomplete',
  PERMISSION_DENIED: 'permission_denied',
  UNREACHABLE: 'unreachable'
});

export const OVERALL_LABELS = Object.freeze({
  ready: 'Every checked prerequisite is met',
  not_ready: 'Not ready',
  incomplete: 'Incomplete: some facts could not be read',
  permission_denied: 'Permission denied',
  unreachable: 'Hub unreachable'
});

const PROBE_REASON = Object.freeze({
  denied: 'The token cannot read this (permission denied). That does not mean it is missing.',
  unreachable: 'The hub did not give a usable answer (network, TLS, timeout or server error). That does not mean it is missing.'
});

/**
 * @param {object} input
 * @param {Record<string, {state:'ok'|'absent'|'denied'|'unreachable', body?:any, error?:string}>} input.probes
 *        keyed by: clusterVersion, subscriptions, multiClusterHubs, argoCds, applicationSets,
 *        managedClusterSets, managedClusters, acmCliDownloads, acmCsv, gitopsCsv. A missing
 *        key means the request was not made.
 * @param {string} [input.targetCluster]  the cluster being installed or enrolled (existing-cluster detection)
 * @param {string} [input.labels]         the AutoShift label text, to compare channels with the hub
 */
export function buildHubDiscovery({ probes = {}, targetCluster = '', labels = '' } = {}) {
  const items = [];
  const probeOf = (key) => probes[key] || null;

  /** Add an item whose facts come from one probe. */
  const add = (id, label, probeKey, evaluate) => {
    const probe = probeOf(probeKey);
    if (!probe) {
      items.push({ id, label, state: ITEM_STATES.UNKNOWN, probe: 'not_requested', value: '', detail: 'Not checked.' });
      return;
    }
    if (probe.state === 'denied' || probe.state === 'unreachable') {
      items.push({ id, label, state: ITEM_STATES.UNKNOWN, probe: probe.state, value: '', detail: PROBE_REASON[probe.state] });
      return;
    }
    const result = evaluate(probe.state === 'ok' ? probe.body : null, probe.state);
    items.push({ id, label, probe: probe.state, value: '', detail: '', ...result });
  };

  // OpenShift version
  const cvProbe = probeOf('clusterVersion');
  const cv = cvProbe?.state === 'ok' ? cvProbe.body : null;
  const openshift = {
    version: text(cv?.status?.desired?.version),
    channel: text(cv?.spec?.channel),
    progressing: conditionStatus(cv?.status?.conditions, 'Progressing') === 'true'
  };
  add('openshift-version', 'Hub OpenShift version', 'clusterVersion', (body, state) => {
    if (state === 'absent' || !openshift.version) {
      return { state: ITEM_STATES.UNKNOWN, detail: 'The ClusterVersion resource did not report a version.' };
    }
    const cmp = compareMinor(openshift.version, HUB_FACTS.minimumOpenShift);
    if (cmp === null) return { state: ITEM_STATES.UNKNOWN, value: openshift.version, detail: 'The version could not be compared.' };
    // O4.3: reading a version at or above AutoShift's documented floor (4.20) is a fact, not a
    // compatibility result. It is shown as information, not "Pass". Whether this hub release works
    // with the chosen method is assessed separately (src/methodCompatibility.mjs). Below the floor
    // is the one documented, authoritative failure.
    return cmp >= 0
      ? { state: ITEM_STATES.INFO, value: openshift.version, detail: `Read from ClusterVersion. AutoShift's documented hub floor is ${HUB_FACTS.minimumOpenShift}; that is a lower bound, not a compatibility result.${openshift.channel ? ` Channel: ${openshift.channel}.` : ''}${openshift.progressing ? ' The hub is mid-upgrade.' : ''}` }
      : { state: ITEM_STATES.FAIL, value: openshift.version, detail: `AutoShift needs a hub at ${HUB_FACTS.minimumOpenShift} or later.` };
  });

  // Operators
  const subsProbe = probeOf('subscriptions');
  const subs = subscriptionsByPackage(subsProbe?.state === 'ok' ? subsProbe.body : null);
  const acmSub = subs.get(HUB_FACTS.acmPackage) || null;
  const gitopsSub = subs.get(HUB_FACTS.gitopsPackage) || null;

  const operatorItem = (id, label, sub, csvKey, packageName) => (body, state) => {
    if (state === 'absent' || !sub) {
      return { state: ITEM_STATES.FAIL, detail: `No Subscription for ${packageName} was found. The operator is not installed from OLM.` };
    }
    const csvProbe = probeOf(csvKey);
    const csvPhase = csvProbe?.state === 'ok' ? text(csvProbe.body?.status?.phase) : '';
    const version = versionFromCsvName(sub.csv) || versionFromCsvName(sub.currentCsv);
    const value = [sub.channel && `channel ${sub.channel}`, version && `version ${version}`].filter(Boolean).join(', ');
    const where = `${sub.namespace || 'unknown namespace'}`;
    if (!sub.csv) {
      return { state: ITEM_STATES.FAIL, value, detail: `Subscribed in ${where}, but no ClusterServiceVersion is installed yet (${sub.state || 'no state'}).` };
    }
    if (!csvProbe || csvProbe.state === 'denied' || csvProbe.state === 'unreachable') {
      return { state: ITEM_STATES.UNKNOWN, value, detail: `Subscribed in ${where} (${sub.state || 'no state'}). The ClusterServiceVersion could not be read, so its health is unknown.` };
    }
    if (csvPhase !== 'Succeeded') {
      return { state: ITEM_STATES.FAIL, value, detail: `Subscribed in ${where}. The ClusterServiceVersion is ${csvPhase || 'not found'}.` };
    }
    return { state: ITEM_STATES.PASS, value, detail: `Installed in ${where}; ClusterServiceVersion Succeeded (${sub.state || 'no state'}).` };
  };
  add('acm-operator', 'ACM operator', 'subscriptions', operatorItem('acm-operator', 'ACM operator', acmSub, 'acmCsv', HUB_FACTS.acmPackage));
  add('gitops-operator', 'OpenShift GitOps operator', 'subscriptions', operatorItem('gitops-operator', 'OpenShift GitOps operator', gitopsSub, 'gitopsCsv', HUB_FACTS.gitopsPackage));

  // The multicluster engine comes with ACM as a dependency. It is reported so its release can be
  // assessed, not as a prerequisite of its own: ACM's checks above already cover the install. A
  // missing Subscription is information, never a failure, and an unreadable list stays unknown.
  const mceSub = subs.get(HUB_FACTS.mcePackage) || null;
  add('mce-operator', 'Multicluster engine', 'subscriptions', (body, state) => {
    if (state === 'absent' || !mceSub) {
      return { state: ITEM_STATES.INFO, value: 'not found', detail: `No Subscription for ${HUB_FACTS.mcePackage} was found. ACM normally installs it as a dependency.` };
    }
    const version = versionFromCsvName(mceSub.csv);
    const value = [mceSub.channel && `channel ${mceSub.channel}`, version && `version ${version}`].filter(Boolean).join(', ');
    return { state: ITEM_STATES.INFO, value, detail: `Subscribed in ${mceSub.namespace || 'unknown namespace'}${mceSub.csv ? '' : ' (no ClusterServiceVersion installed yet)'}.` };
  });

  // MultiClusterHub
  const mchProbe = probeOf('multiClusterHubs');
  const mch = mchProbe?.state === 'ok' ? firstItem(mchProbe.body) : null;
  add('acm-hub', 'MultiClusterHub', 'multiClusterHubs', () => {
    if (!mch) return { state: ITEM_STATES.FAIL, detail: 'No MultiClusterHub resource exists.' };
    const phase = text(mch.status?.phase);
    const version = text(mch.status?.currentVersion);
    const value = [phase && `phase ${phase}`, version && `version ${version}`].filter(Boolean).join(', ');
    return phase === 'Running'
      ? { state: ITEM_STATES.PASS, value, detail: `${text(mch.metadata?.name)} in ${text(mch.metadata?.namespace)} is Running.` }
      : { state: ITEM_STATES.FAIL, value, detail: `${text(mch.metadata?.name)} is ${phase || 'not reporting a phase'}. ACM is not ready for enrollment.` };
  });

  // The Argo CD image that runs the PolicyGenerator comes from this deployment.
  add('acm-cli-downloads', 'ACM CLI downloads deployment', 'acmCliDownloads', (body, state) => {
    if (state === 'absent' || !body) {
      return { state: ITEM_STATES.FAIL, detail: `The ${HUB_FACTS.acmCliDeployment} deployment was not found. AutoShift's GitOps install reads an image from it, so install ACM and let the MultiClusterHub reconcile first.` };
    }
    const available = Number(body.status?.availableReplicas || 0);
    return available > 0
      ? { state: ITEM_STATES.PASS, detail: `${available} replica(s) available.` }
      : { state: ITEM_STATES.FAIL, detail: 'The deployment exists but no replica is available yet. Wait for it before installing OpenShift GitOps.' };
  });

  // Argo CD
  add('argocd', 'Argo CD instance', 'argoCds', (body, state) => {
    const instance = firstItem(body);
    if (state === 'absent' || !instance) {
      return { state: ITEM_STATES.FAIL, detail: 'No ArgoCD instance was found in the GitOps namespace.' };
    }
    const phase = text(instance.status?.phase);
    const repo = text(instance.status?.repo);
    const value = [phase && `phase ${phase}`, repo && `repo-server ${repo}`].filter(Boolean).join(', ');
    return phase === 'Available' && (!repo || repo === 'Running')
      ? { state: ITEM_STATES.PASS, value, detail: `${text(instance.metadata?.name)} is Available.` }
      : { state: ITEM_STATES.FAIL, value, detail: `${text(instance.metadata?.name)} is ${phase || 'not reporting a phase'}.` };
  });

  // ManagedClusterSets
  const setsProbe = probeOf('managedClusterSets');
  const clusterSets = setsProbe?.state === 'ok'
    ? list(setsProbe.body?.items).map((item) => text(item?.metadata?.name)).filter(Boolean).sort()
    : [];
  add('managed-cluster-sets', 'ManagedClusterSets', 'managedClusterSets', (body, state) => (
    state === 'absent'
      ? { state: ITEM_STATES.FAIL, detail: 'The ManagedClusterSet API does not exist. ACM is not installed.' }
      : { state: ITEM_STATES.INFO, value: clusterSets.length ? clusterSets.join(', ') : 'none', detail: `${clusterSets.length} ManagedClusterSet(s).` }
  ));

  // ManagedClusters
  const clustersProbe = probeOf('managedClusters');
  const managedClusters = clustersProbe?.state === 'ok'
    ? list(clustersProbe.body?.items).map((item) => {
        const labelMap = item?.metadata?.labels && typeof item.metadata.labels === 'object' ? item.metadata.labels : {};
        const joined = conditionStatus(item?.status?.conditions, 'HubAcceptedManagedCluster');
        const available = conditionStatus(item?.status?.conditions, 'ManagedClusterConditionAvailable');
        return {
          name: text(item?.metadata?.name),
          clusterSet: text(labelMap[HUB_FACTS.clusterSetLabel]),
          accepted: item?.spec?.hubAcceptsClient === true,
          joined: joined === 'true' ? true : (joined ? false : null),
          available: available === 'true' ? true : (available ? false : null),
          autoshiftLabels: Object.keys(labelMap).filter((key) => key.startsWith(HUB_FACTS.autoshiftLabelPrefix)).length,
          // What enrollment needs to tell one cluster from another and to read its import state.
          apiUrls: list(item?.spec?.managedClusterClientConfigs).map((config) => text(config?.url)).filter(Boolean).sort(),
          importSucceeded: conditionStatus(item?.status?.conditions, 'ManagedClusterImportSucceeded') === 'true' ? true : (conditionStatus(item?.status?.conditions, 'ManagedClusterImportSucceeded') ? false : null),
          denied: conditionStatus(item?.status?.conditions, 'HubDeniedManagedCluster') === 'true'
        };
      }).filter((cluster) => cluster.name).sort((a, b) => a.name.localeCompare(b.name))
    : [];
  add('managed-clusters', 'Existing ManagedClusters', 'managedClusters', (body, state) => (
    state === 'absent'
      ? { state: ITEM_STATES.FAIL, detail: 'The ManagedCluster API does not exist. ACM is not installed.' }
      : { state: ITEM_STATES.INFO, value: `${managedClusters.length}`, detail: managedClusters.length ? `Includes ${managedClusters.slice(0, 5).map((c) => c.name).join(', ')}${managedClusters.length > 5 ? ', …' : ''}.` : 'No clusters are imported yet.' }
  ));

  // Existing-cluster detection for the target (enrollment design: Existing-cluster detection)
  const target = text(targetCluster);
  const targetMatch = target ? managedClusters.find((cluster) => cluster.name === target) || null : null;
  if (target) {
    if (clustersProbe?.state === 'ok') {
      items.push({
        id: 'target-cluster',
        label: `ManagedCluster "${target}"`,
        probe: 'ok',
        state: ITEM_STATES.INFO,
        value: targetMatch ? (targetMatch.available ? 'exists and available' : 'exists, not available') : 'does not exist',
        detail: targetMatch
          ? 'A ManagedCluster with this name already exists on the hub. Enrollment must adopt it, not create it again.'
          : 'No ManagedCluster has this name yet.'
      });
    } else {
      items.push({
        id: 'target-cluster',
        label: `ManagedCluster "${target}"`,
        probe: clustersProbe?.state || 'not_requested',
        state: ITEM_STATES.UNKNOWN,
        value: '',
        detail: 'Whether this cluster already exists on the hub could not be read.'
      });
    }
  }

  // Is AutoShift already running here?
  const appSetsProbe = probeOf('applicationSets');
  const appSetNames = appSetsProbe?.state === 'ok'
    ? list(appSetsProbe.body?.items).map((item) => text(item?.metadata?.name)).filter(Boolean).sort()
    : [];
  add('autoshift-applicationset', 'AutoShift ApplicationSet', 'applicationSets', (body, state) => {
    if (state === 'absent') {
      return { state: ITEM_STATES.INFO, value: 'not found', detail: 'The ApplicationSet API is not available in the GitOps namespace, so AutoShift is not deployed here.' };
    }
    return appSetNames.includes(HUB_FACTS.autoshiftApplicationSet)
      ? { state: ITEM_STATES.INFO, value: HUB_FACTS.autoshiftApplicationSet, detail: 'AutoShift is already deployed on this hub (release name "autoshift"). ADO must not overwrite what it reconciles.' }
      : { state: ITEM_STATES.INFO, value: 'not found', detail: `No ApplicationSet named ${HUB_FACTS.autoshiftApplicationSet}. A different release name would not be detected.` };
  });

  // Channels the person entered against what the hub runs
  const entered = parseLabelLines(labels).labels || {};
  const compare = (enteredValue, sub) => {
    if (!text(enteredValue)) return { result: 'not_entered', entered: '', discovered: sub?.channel || '' };
    if (!sub?.channel) return { result: 'unknown', entered: text(enteredValue), discovered: '' };
    return { result: sub.channel === text(enteredValue) ? 'match' : 'mismatch', entered: text(enteredValue), discovered: sub.channel };
  };
  const comparisons = {
    acmChannel: compare(entered['acm-channel'], acmSub),
    gitopsChannel: compare(entered['gitops-channel'], gitopsSub)
  };

  const counts = items.reduce((acc, item) => ({ ...acc, [item.state]: (acc[item.state] || 0) + 1 }), { pass: 0, fail: 0, unknown: 0, info: 0 });
  const overall = summarize(items, probes, counts, comparisons);

  return {
    readOnly: true,
    overall,
    items,
    // The same facts, normalized for the compatibility model and the server-side readiness
    // adapter (O4.4). See buildHubFindings.
    findings: buildHubFindings({ probes, items }),
    hub: {
      openshift,
      acm: acmSub ? { channel: acmSub.channel, version: versionFromCsvName(acmSub.csv), namespace: acmSub.namespace, state: acmSub.state, hubPhase: text(mch?.status?.phase), hubVersion: text(mch?.status?.currentVersion) } : null,
      mce: mceSub ? { channel: mceSub.channel, version: versionFromCsvName(mceSub.csv), namespace: mceSub.namespace, state: mceSub.state } : null,
      gitops: gitopsSub ? { channel: gitopsSub.channel, version: versionFromCsvName(gitopsSub.csv), namespace: gitopsSub.namespace, state: gitopsSub.state } : null,
      managedClusterSets: clusterSets,
      managedClusters,
      autoshiftApplicationSetFound: appSetNames.includes(HUB_FACTS.autoshiftApplicationSet),
      target: target ? { name: target, exists: Boolean(targetMatch) } : null
    },
    comparisons
  };
}

// ---- normalized findings (O4.3) ----------------------------------------------------------

/**
 * What a reader of a hub report may rely on, and where each finding comes from.
 *
 *   discovered   Read from the hub by a GET the Preflight server made.
 *   derived      Computed from discovered facts and the form by shared code (no new reading).
 *   attested     A person said so. Preflight cannot see it.
 *   unverified   Nobody has established it. Stays "Not verified" until evidence exists.
 *
 * A finding is evidence only when the server made the GET. A report or an assessment that arrives
 * from a browser is a claim, not evidence: the server-side readiness adapter (O4.4) reads the hub
 * itself and runs `assessMethodCompatibility` itself.
 */
export const HUB_FINDINGS_CONTRACT = Object.freeze({
  version: 1,
  findings: Object.freeze(['connectivity', 'authentication', 'openshift', 'acm', 'mce', 'gitops', 'requiredApis']),
  provenance: Object.freeze({
    connectivity: 'discovered',
    authentication: 'discovered',
    openshift: 'discovered',
    acm: 'discovered',
    mce: 'discovered',
    gitops: 'discovered',
    requiredApis: 'discovered',
    targetRelease: 'derived',
    compatibility: 'derived',
    autoshiftOpenshiftVersion: 'derived',
    hubToTargetNetworkPath: 'attested',
    hubIdentityPermissions: 'attested',
    mirrorImages: 'attested',
    managedClusterTargetSupport: 'unverified',
    autoshiftProvisioningOnTarget: 'unverified'
  }),
  /** Fact states: read (the hub's release), installed (a ClusterServiceVersion is installed), subscribed (Subscription only), absent, not_read. */
  factStates: Object.freeze(['read', 'installed', 'subscribed', 'absent', 'not_read']),
  /** Why a fact was not read. `absent` is never used for these: a failed read is not a missing thing. */
  notReadReasons: Object.freeze(['denied', 'unreachable', 'not_requested'])
});

const API_ITEM_IDS = Object.freeze(['acm-operator', 'gitops-operator', 'acm-hub', 'acm-cli-downloads', 'argocd', 'managed-cluster-sets', 'managed-clusters']);

function notRead(probe) {
  if (!probe) return { state: 'not_read', reason: 'not_requested' };
  return { state: 'not_read', reason: probe.state === 'denied' ? 'denied' : 'unreachable' };
}

function operatorFact(probes, packageName, csvKey) {
  const listProbe = probes.subscriptions;
  if (!listProbe || listProbe.state === 'denied' || listProbe.state === 'unreachable') return { ...notRead(listProbe), version: '', channel: '', namespace: '', healthy: null };
  const sub = listProbe.state === 'ok' ? subscriptionsByPackage(listProbe.body).get(packageName) : null;
  if (!sub) return { state: 'absent', reason: '', version: '', channel: '', namespace: '', healthy: null };
  const csv = csvKey ? probes[csvKey] : null;
  const healthy = csv?.state === 'ok' ? text(csv.body?.status?.phase) === 'Succeeded' : null;
  return {
    state: sub.csv ? 'installed' : 'subscribed',
    reason: '',
    // The installed release only. A release an upgrade is moving to (currentCSV) is not installed.
    version: versionFromCsvName(sub.csv),
    channel: sub.channel,
    namespace: sub.namespace,
    healthy
  };
}

/**
 * Normalize what discovery read into separate findings: connectivity, authentication, the hub's
 * OpenShift release, the ACM, MCE and GitOps releases, and the required APIs and operators. This
 * says nothing about compatibility. Compatibility is derived afterwards from these facts and the
 * selected release by `assessMethodCompatibility`.
 *
 * Pure. Holds no token, no raw API body and no error text.
 */
export function buildHubFindings({ probes = {}, items = [] } = {}) {
  const made = Object.values(probes);
  const states = made.map((probe) => probe.state);
  const answered = states.some((state) => state === 'ok' || state === 'absent' || state === 'denied');
  const connectivity = !made.length
    ? { state: 'not_checked', detail: 'No request was made.' }
    : answered
      ? { state: 'reachable', detail: 'The hub API answered at least one request. That does not mean any version is supported.' }
      : { state: 'unreachable', detail: 'No request got a usable answer (network, TLS, timeout or server error).' };
  const authentication = !made.length
    ? { state: 'not_checked', detail: 'No request was made.' }
    : states.some((state) => state === 'ok')
      ? { state: 'authenticated', detail: 'The hub accepted the credential for at least one request.' }
      : states.some((state) => state === 'denied')
        ? { state: 'denied', detail: 'The hub refused every request that got an answer. A resource that could not be read is not reported as missing.' }
        : { state: 'not_established', detail: 'No request got an answer that shows whether the credential is accepted.' };

  const cv = probes.clusterVersion?.state === 'ok' ? probes.clusterVersion.body : null;
  const version = text(cv?.status?.desired?.version);
  const openshift = probes.clusterVersion?.state === 'ok' || probes.clusterVersion?.state === 'absent'
    ? (version
      ? { state: 'read', reason: '', version, channel: text(cv?.spec?.channel) }
      : { state: 'absent', reason: '', version: '', channel: '' })
    : { ...notRead(probes.clusterVersion), version: '', channel: '' };

  const required = API_ITEM_IDS.map((id) => items.find((item) => item.id === id)).filter(Boolean).map((item) => ({
    id: item.id,
    label: item.label,
    state: item.state === 'fail' ? 'not_met' : (item.state === 'unknown' ? 'unknown' : 'met')
  }));
  const requiredApis = {
    state: required.some((item) => item.state === 'not_met')
      ? 'not_met'
      : (required.some((item) => item.state === 'unknown') || !required.length ? 'incomplete' : 'met'),
    items: required
  };

  return {
    contractVersion: HUB_FINDINGS_CONTRACT.version,
    connectivity,
    authentication,
    openshift,
    acm: operatorFact(probes, HUB_FACTS.acmPackage, 'acmCsv'),
    mce: operatorFact(probes, HUB_FACTS.mcePackage, 'mceCsv'),
    gitops: operatorFact(probes, HUB_FACTS.gitopsPackage, 'gitopsCsv'),
    requiredApis
  };
}

function summarize(items, probes, counts, comparisons) {
  const made = Object.values(probes);
  const states = made.map((probe) => probe.state);
  if (made.length && states.every((state) => state === 'unreachable')) {
    return { status: OVERALL_STATES.UNREACHABLE, label: OVERALL_LABELS.unreachable, message: 'Nothing could be read from the hub. Check the API host, network and TLS setting. Nothing is known about this hub.', counts };
  }
  if (made.length && states.every((state) => state === 'denied' || state === 'unreachable') && states.some((state) => state === 'denied')) {
    return { status: OVERALL_STATES.PERMISSION_DENIED, label: OVERALL_LABELS.permission_denied, message: 'The token cannot read the hub resources. Use a token that can read ClusterVersion, Subscriptions, MultiClusterHubs, ManagedClusters and Argo CD resources. Nothing is known about this hub.', counts };
  }
  const mismatch = Object.values(comparisons).filter((entry) => entry.result === 'mismatch');
  if (counts.fail > 0 || mismatch.length) {
    return {
      status: OVERALL_STATES.NOT_READY,
      label: OVERALL_LABELS.not_ready,
      message: `${counts.fail} prerequisite(s) failed${mismatch.length ? `, ${mismatch.length} entered channel(s) differ from the hub` : ''}${counts.unknown ? `; ${counts.unknown} could not be read` : ''}.`,
      counts
    };
  }
  if (counts.unknown > 0) {
    return { status: OVERALL_STATES.INCOMPLETE, label: OVERALL_LABELS.incomplete, message: `${counts.unknown} fact(s) could not be read, so the hub is not shown to be ready.`, counts };
  }
  return { status: OVERALL_STATES.READY, label: OVERALL_LABELS.ready, message: 'Every fact Preflight reads was read and met. This is a read-only snapshot, not a guarantee the policies converge.', counts };
}

// ---- connection --------------------------------------------------------------------------

/**
 * The connection discovery uses: the existing effective settings, nothing new.
 * Hub host: the AutoShift hub override, else Platform Configuration. Token and TLS:
 * Platform Configuration only. If the override names a different host than Platform
 * Configuration, the token is NOT sent there: it belongs to the other cluster.
 */
export function resolveHubConnection(data = {}) {
  const hub = resolveAutoshiftHub(data);
  const shared = data?.openshift || {};
  const token = text(shared.token);
  const sharedHost = text(shared.api_host);
  const skipTlsVerify = shared.skip_tls_verify !== false;
  if (!hub.apiHost) {
    return { usable: false, reason: 'no_host', message: 'Set the OpenShift API host in Platform Configuration or the hub override.', apiHost: '', token, skipTlsVerify };
  }
  if (!token) {
    return { usable: false, reason: 'no_token', message: 'Set the OpenShift token in Platform Configuration.', apiHost: hub.apiHost, token: '', skipTlsVerify };
  }
  const sameHost = (a, b) => text(a).replace(/\/+$/, '').toLowerCase() === text(b).replace(/\/+$/, '').toLowerCase();
  if (!hub.inherited && sharedHost && !sameHost(hub.apiHost, sharedHost)) {
    return {
      usable: false,
      reason: 'host_differs',
      message: 'The hub API host differs from Platform Configuration. The Platform Configuration token is not sent to a different cluster. Make them match, or leave the hub override blank.',
      apiHost: hub.apiHost,
      token: '',
      skipTlsVerify
    };
  }
  return { usable: true, reason: 'ok', message: '', apiHost: hub.apiHost, token, skipTlsVerify, inherited: hub.inherited };
}
