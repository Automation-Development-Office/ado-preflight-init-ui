/**
 * Server-side inspection of an installed GitLab's object storage.
 * Credentials are read here to test the connection and are never returned.
 * Keep the Secret rules in step with ado/plugins/filter/gitlab_install.py.
 */
import yaml from 'js-yaml';
import { gitlabBuckets, gitlabS3Endpoint } from './gitlabObjectStorage.mjs';
import { testGitlabS3Connection } from './gitlabS3ConnectionTest.mjs';

const DEFAULTS = {
  connection: ['gitlab-object-storage', 'connection'],
  registry: ['gitlab-registry-storage', 'config'],
  backup: ['gitlab-backup-storage', 'config']
};
const text = value => String(value ?? '').trim();
const flag = (value, fallback) => (text(value) === '' ? fallback : ['1', 'true', 'yes', 'y', 'on'].includes(text(value).toLowerCase()));

function loadYaml(body) {
  try {
    const parsed = yaml.load(body);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function loadIni(body) {
  const out = {};
  for (const line of body.split('\n')) {
    const at = line.indexOf('=');
    if (at > 0) out[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return out;
}

export function gitlabHealth(cr) {
  const phase = text(cr?.status?.phase);
  const available = (cr?.status?.conditions || []).find(item => item?.type === 'Available');
  const healthy = ['running', 'ready'].includes(phase.toLowerCase()) && available?.status !== 'False';
  return { healthy, phase: phase || 'Unknown', message: healthy ? '' : text(available?.message) };
}

/** Cluster-internal Service behind an endpoint, or null for an external host. */
function clusterService(endpoint, namespace) {
  const host = new URL(endpoint).hostname;
  if (host.includes(':') || host === 'localhost') return null;
  const match = host.match(/^([a-z0-9-]+)(?:\.([a-z0-9-]+)\.svc(?:\.cluster\.local)?)?$/);
  return match ? { name: match[1], namespace: match[2] || namespace } : null;
}

async function checkService(get, service, endpoint) {
  const base = `/namespaces/${encodeURIComponent(service.namespace)}`;
  const label = `Service ${service.name} in ${service.namespace}`;
  const later = 'ADO tests the connection from inside the cluster during the run.';
  const found = await get(`/api/v1${base}/services/${encodeURIComponent(service.name)}`);
  if (found.status === 404) return { state: 'unavailable', message: `${endpoint} is unavailable: ${label} does not exist.` };
  if (!found.ok || found.body?.spec?.type === 'ExternalName') return { state: 'unverified', message: `${endpoint} is internal to the cluster. ${later}` };
  const slices = await get(`/apis/discovery.k8s.io/v1${base}/endpointslices?labelSelector=kubernetes.io/service-name=${encodeURIComponent(service.name)}`);
  if (!slices.ok) return { state: 'unverified', message: `${endpoint} is internal to the cluster. ${later}` };
  const ready = (slices.body?.items || []).some(slice => (slice.endpoints || []).some(item => item?.conditions?.ready !== false));
  return ready
    ? { state: 'unverified', message: `${label} has a ready backend. ${later}` }
    : { state: 'unavailable', message: `${endpoint} is unavailable: ${label} has no ready backend. Restore the S3 service, then test again.` };
}

const USAGE_LISTS = {
  deployments: 'apis/apps/v1', statefulsets: 'apis/apps/v1', jobs: 'apis/batch/v1',
  pods: 'api/v1', persistentvolumeclaims: 'api/v1'
};
// Resources that can exist before any GitLab application component is created.
const PRE_APP_WORKLOADS = ['gitlab-postgresql', 'gitlab-controller-manager', 'gitlab-redis', 'gitlab-minio',
  'gitlab-bucket-ensure', 'gitlab-postgres-check', 'gitlab-shared-secrets', 'gitlab-selfsigned-cert', 'gitlab-nginx-ingress'];
const PRE_APP_VOLUMES = ['gitlab-postgresql', 'gitlab-redis', 'gitlab-object-storage', 'gitlab-minio'];

/**
 * Whether an installed GitLab can hold data: 'unused' | 'used' | 'unknown'.
 * Mirrors gitlab_usage in ADO, which checks again during the run.
 */
export async function inspectGitlabUsage({ get, namespace, cr }) {
  const verdict = (state, reason) => ({ state, reason });
  const { healthy, phase } = gitlabHealth(cr);
  const available = (cr?.status?.conditions || []).find(item => item?.type === 'Available');
  if (healthy || ['running', 'ready'].includes(phase.toLowerCase()) || available?.status === 'True') {
    return verdict('used', `GitLab is running (phase ${phase}) and may hold data.`);
  }
  if (text(cr?.status?.version)) return verdict('used', `GitLab ${text(cr.status.version)} was already deployed and may hold data.`);
  if (phase.toLowerCase() !== 'preparing') return verdict('unknown', `Cannot tell whether GitLab holds data in phase ${phase}.`);

  const lists = await Promise.all(Object.entries(USAGE_LISTS).map(async ([kind, api]) => {
    const found = await get(`/${api}/namespaces/${encodeURIComponent(namespace)}/${kind}`);
    return [kind, found.ok && Array.isArray(found.body?.items) ? found.body.items : null];
  }));
  const unreadable = lists.filter(([, items]) => !items).map(([kind]) => kind);
  if (unreadable.length) return verdict('unknown', `Could not list ${unreadable.join(', ')} to check whether GitLab holds data.`);

  const evidence = new Set();
  for (const [kind, items] of lists) {
    for (const item of items) {
      const name = text(item?.metadata?.name);
      const known = kind === 'persistentvolumeclaims'
        ? PRE_APP_VOLUMES.includes(name)
        : PRE_APP_WORKLOADS.some(prefix => name === prefix || name.startsWith(`${prefix}-`));
      if (!known) evidence.add(name);
    }
  }
  if (evidence.size) return verdict('used', `The namespace has resources that may hold or use GitLab data: ${[...evidence].sort().slice(0, 3).join(', ')}.`);

  const host = text(cr?.spec?.chart?.values?.global?.psql?.host);
  if (host !== 'gitlab-postgresql') return verdict('unknown', `Cannot check whether database ${host || '(unset)'} holds GitLab data.`);
  const volume = Object.fromEntries(lists).persistentvolumeclaims.find(item => item?.metadata?.name === host);
  if (volume) {
    const age = Date.parse(cr?.metadata?.creationTimestamp) - Date.parse(volume.metadata.creationTimestamp);
    if (Number.isNaN(age)) return verdict('unknown', `Cannot tell when database volume ${host} was created.`);
    if (age > 3600_000) return verdict('unknown', `Database volume ${host} is older than this GitLab and may hold data.`);
  }
  return verdict('unused', 'GitLab stopped before creating any application workloads or repository volumes.');
}

export async function inspectGitlabStorage(args) {
  const storage = await inspectConnection(args);
  if (storage.state === 'legacy') return storage;
  return { ...storage, usage: await inspectGitlabUsage({ get: args.get, namespace: text(args.namespace) || 'gitlab-system', cr: args.cr }) };
}

/**
 * state: 'valid' | 'missing' | 'invalid' | 'unavailable' | 'unverified' | 'legacy'
 */
async function inspectConnection({ get, namespace, cr, options = {}, check = testGitlabS3Connection }) {
  const ns = text(namespace) || 'gitlab-system';
  const chart = cr?.spec?.chart || {};
  const values = chart.values || {};
  const global = values.global || {};
  const app = global.appConfig || {};
  const store = app.object_store || {};
  const health = gitlabHealth(cr);
  const recorded = {};
  for (const key of ['artifacts', 'lfs', 'uploads', 'packages', 'backups']) recorded[key] = text(app[key]?.bucket);
  recorded.tmp = text(app.backups?.tmpBucket);
  recorded.registry = text(global.registry?.bucket);
  const buckets = gitlabBuckets(recorded);
  const result = (state, message, extra = {}) => ({ state, message, health, endpoint: '', region: '', pathStyle: true, buckets, secrets: [], ...extra });

  if (Number.parseInt(chart.version, 10) < 10 && store.enabled !== true) {
    return result('legacy', 'This older GitLab keeps the storage it was installed with.', { buckets: {} });
  }

  const refs = {
    connection: store.connection,
    registry: values.registry?.storage,
    backup: values.gitlab?.toolbox?.backups?.objectStorage?.config
  };
  const docs = {};
  const secrets = await Promise.all(Object.entries(DEFAULTS).map(async ([role, [name, key]]) => {
    const secret = { role, name: text(refs[role]?.secret) || name, key: text(refs[role]?.key) || key };
    const found = await get(`/api/v1/namespaces/${encodeURIComponent(ns)}/secrets/${encodeURIComponent(secret.name)}`);
    const encoded = found.ok ? found.body?.data?.[secret.key] : '';
    docs[role] = encoded ? Buffer.from(encoded, 'base64').toString('utf8') : '';
    const status = docs[role] ? 'present' : found.ok ? 'invalid' : found.status === 404 ? 'missing' : 'unreadable';
    return { ...secret, status };
  }));
  const done = (state, message, extra) => result(state, message, { secrets, ...extra });

  const broken = secrets.find(item => item.status === 'unreadable' || item.status === 'invalid');
  if (broken) {
    return done('invalid', broken.status === 'unreadable'
      ? `Could not read Secret ${broken.name}. Check that the token can read Secrets in ${ns}.`
      : `Secret ${broken.name} has no usable key '${broken.key}'. Correct that Secret; ADO does not overwrite it.`);
  }

  const backup = loadIni(docs.backup);
  if (!docs.connection) {
    const s3 = loadYaml(docs.registry).s3 || {};
    const previous = gitlabS3Endpoint(s3.regionendpoint || s3.endpoint)
      || (backup.host_base ? gitlabS3Endpoint(`${flag(backup.use_https, true) ? 'https' : 'http'}://${backup.host_base}`) : '');
    const cause = text(refs.connection?.secret)
      ? `Secret ${secrets[0].name} is missing.`
      : 'The installed GitLab has no object storage configured.';
    return done('missing', `${cause} Enter the S3 settings${previous ? ` for ${previous}` : ''} so ADO can create the missing Secrets.`, { endpoint: previous });
  }

  const conn = loadYaml(docs.connection);
  if (!Object.keys(conn).length) return done('invalid', `Secret ${secrets[0].name} does not contain a valid connection document. Correct that Secret; ADO does not overwrite it.`);
  const endpoint = gitlabS3Endpoint(conn.endpoint);
  const info = { endpoint, region: text(conn.region) || 'us-east-1', pathStyle: flag(conn.path_style, true) };
  if (!endpoint || !text(conn.aws_access_key_id) || !text(conn.aws_secret_access_key)) {
    const lost = secrets.find(item => item.status === 'missing' && text(refs[item.role]?.secret));
    if (lost) return done('invalid', `Secret ${lost.name} is missing and ADO cannot recreate it from this connection. Restore that Secret.`, info);
    return done('unverified', 'This connection has no explicit endpoint and static keys, so ADO keeps it without testing it.', info);
  }

  const service = clusterService(endpoint, ns);
  if (service) {
    const found = await checkService(get, service, endpoint);
    return done(found.state, found.message, info);
  }
  let caCert = text(options.ca_cert);
  if (!caCert && endpoint.startsWith('https://')) {
    const installedCa = await get(`/api/v1/namespaces/${encodeURIComponent(ns)}/configmaps/${encodeURIComponent((global.certificates?.customCAs || []).map(ca => text(ca?.configMap)).find(name => /^gitlab-s3-ca(-|$)/.test(name)) || 'gitlab-s3-ca')}`);
    caCert = installedCa.ok ? text(installedCa.body?.data?.['s3-ca.crt']) : '';
  }
  const outcome = await check({
    ca_cert: caCert,
    endpoint,
    access_key: text(conn.aws_access_key_id),
    secret_key: text(conn.aws_secret_access_key),
    region: info.region,
    path_style: info.pathStyle,
    tls_verify: options.tls_verify !== false && flag(backup.check_ssl_certificate, true),
    create_buckets: options.create_buckets === true,
    buckets
  });
  if (outcome.ok) return done('valid', outcome.message, info);
  const advice = outcome.buckets?.some(bucket => bucket.state === 'missing') && !outcome.buckets.some(bucket => bucket.state === 'error')
    ? `Connected to ${endpoint}. Missing buckets: ${outcome.buckets.filter(bucket => bucket.state === 'missing').map(bucket => bucket.name).join(', ')}. Restore them, then test again.`
    : outcome.message;
  return done('unavailable', advice, info);
}

/** Read the installed GitLab and inspect its storage. Null when GitLab is absent. */
export async function discoverGitlabStorage({ get, namespace, options, check }) {
  const ns = text(namespace) || 'gitlab-system';
  const cr = await get(`/apis/apps.gitlab.com/v1beta1/namespaces/${encodeURIComponent(ns)}/gitlabs/gitlab`);
  if (cr.status === 404) return null;
  if (!cr.ok) throw new Error(`Could not read the installed GitLab in ${ns}.`);
  return inspectGitlabStorage({ get, namespace: ns, cr: cr.body, options, check });
}
