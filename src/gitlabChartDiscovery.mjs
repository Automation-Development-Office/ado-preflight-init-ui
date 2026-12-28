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

/**
 * @param {object} options
 * @param {(path: string) => Promise<object>} options.get
 * @param {(path: string, body: object) => Promise<object>} options.post
 * @param {string} options.namespace
 */
export async function discoverGitlabChartVersions({ get, post, namespace }) {
  const ns = String(namespace || 'gitlab-system').trim() || 'gitlab-system';
  const csvResult = await get(csvPath(ns));
  const csvItems = csvResult?.ok ? (csvResult.body?.items || []) : [];
  const operator = csvItems.find(item => String(item?.metadata?.name || '').includes('gitlab-operator'));
  const operatorVersion = String(operator?.spec?.version || '');

  const crResult = await get(gitlabPath(ns, 'gitlab'));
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
