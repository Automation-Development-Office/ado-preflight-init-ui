/**
 * GitLab object storage settings shared by the form, readiness, and server.
 * GitLab only consumes existing S3-compatible storage. It never deploys one.
 * Keep these rules in step with ado/plugins/filter/gitlab_install.py.
 */

export const GITLAB_DEFAULT_BUCKETS = {
  artifacts: 'gitlab-artifacts',
  lfs: 'git-lfs',
  uploads: 'gitlab-uploads',
  packages: 'gitlab-packages',
  registry: 'gitlab-registry',
  backups: 'gitlab-backups',
  tmp: 'gitlab-tmp'
};

const RETIRED_KEYS = ['mode', 'image', 'storage_size', 'storage_class', 'port', 'tls']
  .map(key => `object_storage_${key}`);
// GitLab installation no longer recovers pods on unhealthy nodes or resets databases.
RETIRED_KEYS.push('recover_stuck_pods', 'postgres_reset_data', 'gitlab_install_postgres_reset_data');

const text = value => String(value ?? '').trim();

/** Return scheme://host[:port], or '' when the value is not a usable S3 URL. */
export function gitlabS3Endpoint(value) {
  const raw = text(value).replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(raw)) return '';
  try {
    const url = new URL(raw);
    if (!url.hostname || url.username || url.password || url.search || url.hash) return '';
    if (url.pathname && url.pathname !== '/') return '';
    return `${url.protocol}//${url.host}`;
  } catch {
    return '';
  }
}

export function gitlabBuckets(overrides) {
  const buckets = { ...GITLAB_DEFAULT_BUCKETS };
  for (const key of Object.keys(buckets)) {
    if (text(overrides?.[key])) buckets[key] = text(overrides[key]);
  }
  return buckets;
}

export function invalidGitlabBuckets(overrides) {
  return Object.values(gitlabBuckets(overrides))
    .filter(name => !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(name));
}

export const GITLAB_S3_SKIP_LIMIT = 'GitLab object storage (Rails and Workhorse) cannot skip certificate verification and still checks the S3 certificate. For a private or self-signed certificate, add its CA certificate below. Otherwise uploads and artifacts can fail after installation.';

/** Return a problem with a pasted S3 CA certificate, or ''. */
export function gitlabS3CaProblem(value) {
  const pem = text(value);
  if (!pem) return '';
  if (pem.includes('PRIVATE KEY')) return 'This contains a private key. Provide only the public CA certificate.';
  return /-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----/.test(pem)
    ? '' : 'Provide the full PEM text, from -----BEGIN CERTIFICATE----- to -----END CERTIFICATE-----.';
}

/** Convert saved configs from the retired object storage mode selector. */
export function normalizeGitlabObjectStorage(config) {
  if (!config || typeof config !== 'object') return config;
  const next = { ...config };
  const mode = text(next.object_storage_mode).toLowerCase();
  let endpoint = text(next.object_storage_endpoint);
  if (mode === 'dedicated') {
    // Only an installed GitLab can continue; it keeps the storage it already uses.
    if (next.object_storage_keep_existing === undefined) next.object_storage_keep_existing = true;
    endpoint = '';
    next.object_storage_access_key = '';
    next.object_storage_secret_key = '';
  } else if (endpoint && (mode === 'external' || !endpoint.includes('://'))) {
    let host = endpoint.replace(/^https?:\/\//, '').replace(/\/+$/, '');
    if (!/:[0-9]+$/.test(host)) host += `:${Number(next.object_storage_port) || 9000}`;
    const tls = ['true', '1', 'yes', 'on'].includes(text(next.object_storage_tls).toLowerCase());
    endpoint = `${tls ? 'https' : 'http'}://${host}`;
  }
  if (next.object_storage_endpoint !== undefined || endpoint) next.object_storage_endpoint = endpoint;
  RETIRED_KEYS.forEach(key => delete next[key]);
  return next;
}
