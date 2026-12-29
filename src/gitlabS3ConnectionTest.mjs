/**
 * Read-only Test Connection for GitLab object storage.
 * Sends only GET (ListBuckets) and HEAD (HeadBucket). Never creates buckets
 * and never returns credentials.
 */
import { X509Certificate } from 'node:crypto';
import { signedS3Request } from './hubS3ListBuckets.mjs';
import { GITLAB_S3_SKIP_LIMIT, gitlabBuckets, gitlabS3CaProblem, gitlabS3Endpoint, invalidGitlabBuckets } from './gitlabObjectStorage.mjs';

const failed = message => ({ ok: false, status: 'error', message, buckets: [] });

export async function testGitlabS3Connection(input = {}, request = signedS3Request) {
  const caCert = String(input.ca_cert || '').trim();
  const problem = gitlabS3CaProblem(caCert);
  if (problem) return failed(`S3 CA certificate: ${problem}`);
  try {
    for (const block of caCert.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) || []) new X509Certificate(block);
  } catch {
    return failed('S3 CA certificate: the PEM text is not a valid certificate.');
  }
  const result = await checkS3({ ...input, ca_cert: caCert }, request);
  if (result.ok && input.tls_verify === false && gitlabS3Endpoint(input.endpoint).startsWith('https://')) {
    return { ...result, status: 'warning', message: `${result.message} ${GITLAB_S3_SKIP_LIMIT.replace(' below', '')}` };
  }
  return result;
}

async function checkS3(input, request) {
  const endpoint = gitlabS3Endpoint(input.endpoint);
  if (!endpoint) return failed('Enter a full S3 endpoint URL, such as https://s3.example.com.');
  const accessKey = String(input.access_key || '').trim();
  const secretKey = String(input.secret_key || '').trim();
  if (!accessKey || !secretKey) return failed('Enter the S3 access key and secret key.');
  const invalid = invalidGitlabBuckets(input.buckets);
  if (invalid.length) return failed(`Invalid bucket name: ${invalid.join(', ')}.`);

  const base = {
    endpoint,
    accessKey,
    secretKey,
    region: String(input.region || '').trim() || 'us-east-1',
    skipTlsVerify: input.tls_verify === false,
    ...(input.ca_cert ? { caCert: input.ca_cert } : {}),
    timeoutMs: 10000
  };
  const pathStyle = input.path_style !== false;

  const list = await request({ ...base, method: 'GET', path: '/' });
  if (!list.statusCode) {
    return failed(`Preflight could not reach ${endpoint}: ${list.error || 'no response'}. Check the URL, network access, and certificate. For a private CA, add its certificate under Trusted S3 CA certificate.`);
  }
  const code = String(list.body || '').match(/<Code>([^<]+)<\/Code>/)?.[1] || '';
  if (['InvalidAccessKeyId', 'SignatureDoesNotMatch'].includes(code)) {
    return failed(`${endpoint} rejected the S3 keys (${code}). Check the access key and secret key.`);
  }

  const buckets = await Promise.all(Object.entries(gitlabBuckets(input.buckets)).map(async ([key, name]) => {
    const target = pathStyle
      ? { path: `/${name}` }
      : { endpoint: endpoint.replace('://', `://${name}.`), path: '/' };
    const res = await request({ ...base, ...target, method: 'HEAD' });
    const state = res.ok ? 'found' : res.statusCode === 404 ? 'missing' : 'error';
    return { key, name, state, detail: res.ok ? '' : (res.statusCode ? `HTTP ${res.statusCode}` : res.error || 'no response') };
  }));

  const names = state => buckets.filter(b => b.state === state).map(b => b.name);
  const errors = names('error');
  const missing = names('missing');
  if (errors.length) {
    return { ok: false, status: 'error', buckets, message: `Connected to ${endpoint}, but these buckets are not accessible: ${errors.join(', ')}. Check the keys, permissions, region, and addressing style.` };
  }
  if (missing.length && !list.ok && !names('found').length) {
    return { ok: false, status: 'error', buckets, message: `${endpoint} answered, but the S3 keys could not be confirmed (${code || `HTTP ${list.statusCode}`}).` };
  }
  if (missing.length && input.create_buckets === true) {
    return { ok: true, status: 'warning', buckets, message: `Connected to ${endpoint}. Missing buckets will be created during install: ${missing.join(', ')}. This test created nothing.` };
  }
  if (missing.length) {
    return { ok: false, status: 'error', buckets, message: `Connected to ${endpoint}. Missing buckets: ${missing.join(', ')}. Create them, or allow ADO to create missing buckets.` };
  }
  return { ok: true, status: 'success', buckets, message: `Connected to ${endpoint}. All ${buckets.length} buckets are accessible.` };
}
