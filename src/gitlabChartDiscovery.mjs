/**
 * Discover GitLab chart versions from the configured OpenShift cluster.
 *
 * The GitLab Operator admission webhook is authoritative. The CRD only checks
 * that spec.chart.version is a semantic version. Discovery uses the cluster
 * API and does not contact the public internet.
 */

const VERSION_RE = /\b(\d+\.\d+\.\d+)\b/g;
const LIST_RE = /please use one of the following:\s*([0-9][0-9.,\s]*)/i;

export const GITLAB_CHART_PROBE_VERSION = '0.0.1';

export function parseSupportedChartVersions(message) {
  const text = String(message || '');
  const match = text.match(LIST_RE);
  if (!match) return [];
  const found = [];
  for (const version of match[1].match(VERSION_RE) || []) {
    if (!found.includes(version)) found.push(version);
  }
  return found.sort(compareChartVersions);
}

export function compareChartVersions(left, right) {
  const a = String(left).split('.').map(Number);
  const b = String(right).split('.').map(Number);
  for (let i = 0; i < 3; i += 1) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) - (b[i] || 0);
  }
  return 0;
}

export function newestChartVersion(versions) {
  const items = (versions || []).map(item => String(item)).filter(Boolean);
  if (!items.length) return '';
  return [...items].sort(compareChartVersions)[items.length - 1];
}

export function isAutoChartVersion(value) {
  const text = String(value || '').trim().toLowerCase();
  return text === '' || text === 'auto' || text === 'detect' || text === 'latest';
}

function gitlabPath(namespace, name = '') {
  const base = `/apis/apps.gitlab.com/v1beta1/namespaces/${encodeURIComponent(namespace)}/gitlabs`;
  return name ? `${base}/${encodeURIComponent(name)}` : `${base}?dryRun=All`;
}

function csvPath(namespace) {
  return `/apis/operators.coreos.com/v1alpha1/namespaces/${encodeURIComponent(namespace)}/clusterserviceversions`;
}

function probeBody(namespace, version) {
  return {
    apiVersion: 'apps.gitlab.com/v1beta1',
    kind: 'GitLab',
    metadata: { name: 'ado-chart-version-probe', namespace },
    spec: {
      chart: { version },
      certmanager: { install: false },
      gitlab: {
        rootPassword: {
          valueFrom: { secretKeyRef: { name: 'gitlab-root-password-secret', key: 'password' } }
        }
      },
      router: { hostname: 'gitlab.example.test' }
    }
  };
}

function admissionMessage(result) {
  const body = result?.body;
  if (body && typeof body === 'object') {
    return String(body.message || body.reason || JSON.stringify(body));
  }
  return String(result?.message || '');
}

const readFailed = result => !result?.ok && result?.status !== 404;
const reason = result => (result?.message ? ` (${String(result.message).replace(/\.$/, '')})` : '');

/**
 * @param {object} options
 * @param {(path: string) => Promise<object>} options.get
 * @param {(path: string, body: object) => Promise<object>} options.post
 * @param {string} options.namespace
 */
export async function discoverGitlabChartVersions({ get, post, namespace }) {
  const ns = String(namespace || 'gitlab-system').trim() || 'gitlab-system';
  const csvResult = await get(csvPath(ns));
  const crResult = await get(gitlabPath(ns, 'gitlab'));
  // A failed read is not evidence that the operator or GitLab is absent.
  const failed = [csvResult, crResult].find(readFailed);
  if (failed) {
    return {
      ok: false,
      operatorDetected: false,
      operatorVersion: '',
      installedChartVersion: '',
      supportedChartVersions: [],
      selectedChartVersion: '',
      message: `Could not check for an installed GitLab Operator in ${ns}${reason(failed)}.`
    };
  }
  const csvItems = csvResult?.ok ? (csvResult.body?.items || []) : [];
  const operator = csvItems.find(item => String(item?.metadata?.name || '').startsWith(`${OPERATOR_PACKAGE}.`)
    && !item?.metadata?.labels?.['olm.copiedFrom']);
  const operatorVersion = String(operator?.spec?.version || '');

  const installedChartVersion = crResult?.ok
    ? String(crResult.body?.spec?.chart?.version || '')
    : '';

  if (!operator && !operatorVersion) {
    return {
      ok: true,
      operatorDetected: false,
      operatorVersion: '',
      installedChartVersion,
      supportedChartVersions: [],
      selectedChartVersion: installedChartVersion || '',
      message: installedChartVersion
        ? `GitLab is installed with chart version ${installedChartVersion}. The GitLab Operator was not found in ${ns}.`
        : `The GitLab Operator is not installed in ${ns} yet. ADO discovers supported chart versions after the operator is ready and before it creates GitLab resources.`
    };
  }

  const probe = await post(gitlabPath(ns), probeBody(ns, GITLAB_CHART_PROBE_VERSION));
  const supported = parseSupportedChartVersions(admissionMessage(probe));
  if (!supported.length) {
    return {
      ok: false,
      operatorDetected: true,
      operatorVersion,
      installedChartVersion,
      supportedChartVersions: [],
      selectedChartVersion: installedChartVersion || '',
      message: 'The GitLab Operator did not return the chart versions it supports. Confirm the operator is ready, then discover again. Preflight does not guess a chart version.'
    };
  }

  return {
    ok: true,
    operatorDetected: true,
    operatorVersion,
    installedChartVersion,
    supportedChartVersions: supported,
    selectedChartVersion: installedChartVersion || newestChartVersion(supported),
    message: installedChartVersion
      ? `GitLab is installed with chart version ${installedChartVersion}.`
      : `The installed GitLab Operator supports ${supported.join(', ')}.`
  };
}

// Operator catalog discovery. Keep the selection rules in step with
// ado/plugins/filter/gitlab_operator.py.
const OPERATOR_PACKAGE = 'gitlab-operator-kubernetes';
const DEFAULT_CATALOG = 'certified-operators';
const DEFAULT_CHANNEL = 'stable';

const csvVersion = csv => {
  const text = String(csv || '');
  const at = text.lastIndexOf('.v');
  return at < 0 ? text : text.slice(at + 2);
};

export function isLatestOperatorVersion(value) {
  return ['', 'auto', 'latest'].includes(String(value || '').trim().toLowerCase());
}

export function normalizeGitlabOperator(config) {
  if (!config || typeof config !== 'object') return config;
  return {
    ...config,
    operator_version: isLatestOperatorVersion(config.operator_version) ? 'latest' : String(config.operator_version).trim(),
    operator_catalog_source: String(config.operator_catalog_source || '').trim(),
    operator_catalog_channel: String(config.operator_catalog_channel || '').trim(),
    operator_only: ['true', '1', 'yes', 'on'].includes(String(config.operator_only).toLowerCase())
  };
}

/** The one chart named in the catalog example. This is not a compatibility list. */
function exampleChart(channel) {
  try {
    const examples = JSON.parse(channel?.currentCSVDesc?.annotations?.['alm-examples'] || '[]');
    return String(examples.find(item => item?.kind === 'GitLab')?.spec?.chart?.version || '');
  } catch {
    return '';
  }
}

export async function discoverGitlabOperators({ get, namespace }) {
  const ns = encodeURIComponent(String(namespace || 'gitlab-system').trim() || 'gitlab-system');
  const [manifests, subscriptions] = await Promise.all([
    get(`/apis/packages.operators.coreos.com/v1/namespaces/openshift-marketplace/packagemanifests?fieldSelector=metadata.name=${OPERATOR_PACKAGE}`),
    get(`/apis/operators.coreos.com/v1alpha1/namespaces/${ns}/subscriptions`)
  ]);
  const catalogs = (manifests?.ok ? manifests.body?.items || [] : [])
    .filter(item => (item?.status?.packageName || item?.metadata?.name) === OPERATOR_PACKAGE)
    .map(({ status }) => ({
      source: String(status.catalogSource || ''),
      defaultChannel: String(status.defaultChannel || ''),
      channels: (status.channels || []).map(channel => {
        const head = String(channel.currentCSV || '');
        const versions = (channel.entries || []).map(entry => ({
          csv: String(entry.name), version: String(entry.version || csvVersion(entry.name)), exampleChart: ''
        }));
        if (head && !versions.some(item => item.csv === head)) {
          versions.push({ csv: head, version: csvVersion(head), exampleChart: '' });
        }
        const newest = versions.find(item => item.csv === head);
        if (newest) newest.exampleChart = exampleChart(channel);
        versions.sort((a, b) => compareChartVersions(b.version, a.version));
        return { name: String(channel.name), head: csvVersion(head), versions };
      })
    }));
  const sub = (subscriptions?.ok ? subscriptions.body?.items || [] : [])
    .find(item => item?.spec?.name === OPERATOR_PACKAGE);
  // catalogStatus: 'available', 'empty' (catalogs were read), or 'unavailable'.
  let catalogStatus = 'available';
  let catalogError = '';
  if (!manifests?.ok || !Array.isArray(manifests.body?.items)) {
    catalogStatus = 'unavailable';
    catalogError = `Could not read the operator catalogs on this cluster${reason(manifests)}. You can enter an operator version manually.`;
  } else if (!catalogs.length) {
    // OLM returns an empty list while its CatalogSources are still starting or broken.
    const sources = await get('/apis/operators.coreos.com/v1alpha1/namespaces/openshift-marketplace/catalogsources');
    const items = sources?.ok && Array.isArray(sources.body?.items) ? sources.body.items : null;
    const notReady = (items || [])
      .filter(item => item?.status?.connectionState?.lastObservedState !== 'READY')
      .map(item => item?.metadata?.name);
    if (!items || notReady.length) {
      catalogStatus = 'unavailable';
      catalogError = `Operator catalogs are unavailable${items ? ` (${notReady.join(', ')} not ready)` : reason(sources)}. Discover again later, or enter an operator version manually.`;
    } else {
      catalogStatus = 'empty';
      catalogError = items.length
        ? 'No operator catalog on this cluster offers the GitLab Operator. Add it to a CatalogSource before installing.'
        : 'This cluster has no operator catalogs. Add a CatalogSource that offers the GitLab Operator before installing.';
    }
  } else if (!catalogs.some(item => item.channels.some(channel => channel.versions.length))) {
    catalogStatus = 'unavailable';
    catalogError = 'The operator catalog lists the GitLab Operator without any versions. Discover again, or enter an operator version manually.';
  }
  return {
    operatorCatalogs: catalogs,
    catalogStatus,
    catalogError,
    subscriptionError: readFailed(subscriptions) ? `Could not check for an installed GitLab Operator${reason(subscriptions)}.` : '',
    installedSubscription: sub ? {
      name: String(sub.metadata?.name || ''),
      source: String(sub.spec?.source || ''),
      channel: String(sub.spec?.channel || ''),
      version: csvVersion(sub.status?.installedCSV || sub.spec?.startingCSV || sub.status?.currentCSV)
    } : null
  };
}

/** Resolve which catalog, channel, and versions apply to the current form values. */
export function gitlabOperatorChoices(result, config = {}) {
  const catalogs = result?.operatorCatalogs || [];
  const source = String(config.operator_catalog_source || '').trim();
  const catalog = source
    ? catalogs.find(item => item.source === source)
    : catalogs.find(item => item.source === DEFAULT_CATALOG) || (catalogs.length === 1 ? catalogs[0] : undefined);
  const channels = catalog?.channels || [];
  const wanted = String(config.operator_catalog_channel || '').trim()
    || (channels.some(item => item.name === DEFAULT_CHANNEL) ? DEFAULT_CHANNEL : catalog?.defaultChannel);
  const channel = channels.find(item => item.name === wanted);
  const versions = channel?.versions || [];
  const requested = String(config.operator_version || '').trim().replace(/^v(?=\d)/, '');
  const latest = isLatestOperatorVersion(requested);
  const selected = latest
    ? versions.find(item => item.version === channel?.head)
    : versions.find(item => item.version === requested || item.csv === requested);
  return { catalogs, catalog, channels, channel, versions, selected, latest };
}

/** Combine chart and catalog discovery. Any failed cluster read fails the whole result. */
export function combineGitlabDiscovery(charts, operators) {
  if (operators.subscriptionError) {
    return { ok: false, error: operators.subscriptionError };
  }
  return { ...charts, ...operators };
}

/** Why the chosen operator would stop the install, or '' when it can proceed. */
export function gitlabOperatorProblem(result, config = {}) {
  const requested = csvVersion(String(config.operator_version || '').trim().replace(/^v(?=\d)/, ''));
  const latest = isLatestOperatorVersion(config.operator_version);
  const sub = result?.installedSubscription;
  if (result?.operatorDetected || sub) {
    const installed = result.operatorVersion || sub?.version || '';
    const conflict = (!latest && requested !== installed)
      || (sub && config.operator_catalog_source && config.operator_catalog_source !== sub.source)
      || (sub && config.operator_catalog_channel && config.operator_catalog_channel !== sub.channel);
    return conflict ? 'The saved operator settings do not match the installed operator, so the install would stop.' : '';
  }
  const choices = gitlabOperatorChoices(result, config);
  if (result?.catalogStatus === 'empty') return result.catalogError;
  if (result?.catalogStatus !== 'available') return '';
  if (!choices.catalog) return 'Choose an operator catalog.';
  if (!choices.channel) return 'Choose an operator channel.';
  if (!latest && !choices.selected) return `${config.operator_version} is not available in this catalog and channel. Choose another version.`;
  return '';
}

/** Help text under the operator version field. */
export function gitlabOperatorHelp(result, config = {}, manual = false) {
  if (result?.operatorDetected || result?.installedSubscription) return 'Preserves the installed operator version.';
  const version = String(config.operator_version || '').trim();
  if (isLatestOperatorVersion(version)) {
    return manual
      ? 'Enter the version to install and pin. While this is empty, ADO installs the newest available operator.'
      : 'Installs the newest available operator in the selected channel.';
  }
  return `Installs and pins operator ${version}.`;
}

/**
 * Object storage that ADO's supported install needs, by chart major version.
 * 'required' shows and requires S3. 'none' hides S3 and is only for an install
 * that ado/plugins/filter/gitlab_install.py explicitly supports without it.
 * This is ADO's install decision, so chart 9 requires S3 although upstream bundles storage.
 */
export const GITLAB_S3_BY_CHART = { 9: 'required', 10: 'required' };

/**
 * How the form treats object storage.
 * state: 'hidden' | 'unknown' | 'required' | 'unsupported' | 'existing'
 * For an installed GitLab, storage holds the inspected object storage.
 * replacing is true when the user chose to configure different storage.
 */
export function gitlabStoragePlan(config = {}, result = null, support = GITLAB_S3_BY_CHART) {
  const plan = (state, chart = '') => ({ state, chart });
  if (config.operator_only === true) return plan('hidden');
  const installed = result?.installedChartVersion || '';
  if (installed) {
    const storage = result.existingStorage || {
      state: 'unverified', message: 'The storage of the installed GitLab has not been checked. Test the connection to check it.'
    };
    const replacing = ['review', 'replace'].includes(config.object_storage_replacement) && storage.state !== 'legacy';
    return { state: replacing || storage.state === 'missing' ? 'required' : 'existing', chart: installed, storage, replacing };
  }
  if (config.object_storage_keep_existing === true) return plan('existing');
  const chart = String((isAutoChartVersion(config.chart_version) ? result?.selectedChartVersion : config.chart_version) || '').trim();
  const match = chart.match(/^(\d+)\.\d/);
  if (!match) return plan('unknown');
  const major = Number(match[1]);
  if (major < 9) return plan('unsupported', chart);
  // ADO installs charts newer than 10 with the same external dependencies.
  const need = support[major] || 'required';
  return plan(need === 'none' ? 'hidden' : 'required', chart);
}

/** Dependencies ADO uses for a chart version. */
export function gitlabChartRequirements(version) {
  const major = /^\d+\.\d/.test(String(version || '').trim()) ? Number.parseInt(version, 10) : NaN;
  if (!Number.isFinite(major)) {
    return 'Requirements for this install will be resolved after the operator is ready.';
  }
  if (major < 9) return `ADO does not install chart ${version}. Choose chart 9.x or newer.`;
  if (major === 9) {
    return `Chart ${version}: upstream GitLab supports bundled PostgreSQL, Redis, and MinIO. ADO disables them and supports only PostgreSQL 16, Redis, and existing S3 storage outside the chart.`;
  }
  return `Chart ${version}: requires PostgreSQL${major === 10 ? ' 17 or 18' : ''}, Redis, and existing S3 storage. This chart has no bundled dependencies.`;
}
