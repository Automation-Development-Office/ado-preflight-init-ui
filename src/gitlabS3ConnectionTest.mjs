/**
 * Read-only Test Connection for GitLab object storage.
 * Sends only GET (ListBuckets) and HEAD (HeadBucket). Never creates buckets
 * and never returns credentials.
 */
import { signedS3Request } from './hubS3ListBuckets.mjs';
import { gitlabBuckets, gitlabS3Endpoint, invalidGitlabBuckets } from './gitlabObjectStorage.mjs';

const failed = message => ({ ok: false, status: 'error', message, buckets: [] });

export async function testGitlabS3Connection(input = {}, request = signedS3Request) {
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
    timeoutMs: 10000
  };
  const pathStyle = input.path_style !== false;

  const list = await request({ ...base, method: 'GET', path: '/' });
  if (!list.statusCode) {
    return failed(`Preflight could not reach ${endpoint}: ${list.error || 'no response'}. Check the URL, network access, and certificate.`);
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
