/**
 * Minimal S3/MinIO ListBuckets + HeadBucket (AWS SigV4).
 * Used only on the Preflight server with credentials read from a K8s Secret.
 * Never log access keys or secret keys.
 */
import crypto from 'node:crypto';
import https from 'node:https';
import http from 'node:http';
import tls from 'node:tls';

function hmac(key, data) {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data, 'utf8').digest('hex');
}

function amzDateNow() {
  const d = new Date();
  const iso = d.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

/**
 * @param {{
 *   endpoint: string,
 *   accessKey: string,
 *   secretKey: string,
 *   region?: string,
 *   path?: string,
 *   method?: string,
 *   skipTlsVerify?: boolean,
 *   timeoutMs?: number
 * }} opts
 */
export function signedS3Request(opts = {}) {
  const endpoint = String(opts.endpoint || '').trim().replace(/\/$/, '');
  const accessKey = String(opts.accessKey || '').trim();
  const secretKey = String(opts.secretKey || '');
  const region = String(opts.region || 'us-east-1').trim() || 'us-east-1';
  const method = String(opts.method || 'GET').toUpperCase();
  const path = String(opts.path || '/');
  const skipTls = opts.skipTlsVerify !== false;
  const timeoutMs = Number(opts.timeoutMs) || 15000;

  if (!endpoint || !accessKey || !secretKey) {
    return Promise.resolve({
      ok: false,
      statusCode: 0,
      error: 'endpoint, accessKey, and secretKey are required'
    });
  }

  let url;
  try {
    url = new URL(path.startsWith('http') ? path : `${endpoint}${path.startsWith('/') ? path : `/${path}`}`);
  } catch (err) {
    return Promise.resolve({ ok: false, statusCode: 0, error: err.message || 'Invalid endpoint URL' });
  }

  const { amzDate, dateStamp } = amzDateNow();
  const host = url.host;
  const canonicalUri = url.pathname || '/';
  const payloadHash = sha256Hex('');
  const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
  const canonicalRequest = [
    method,
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest)
  ].join('\n');

  const kDate = hmac(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');
  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const transport = url.protocol === 'http:' ? http : https;
  const agent = url.protocol === 'https:' && skipTls
    ? new https.Agent({ rejectUnauthorized: false })
    : url.protocol === 'https:' && opts.caCert
      ? new https.Agent({ ca: [...tls.rootCertificates, opts.caCert] })
      : undefined;

  return new Promise((resolve) => {
    const req = transport.request({
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: canonicalUri,
      method,
      agent,
      headers: {
        Host: host,
        Authorization: authorization,
        'x-amz-content-sha256': payloadHash,
        'x-amz-date': amzDate
      },
      timeout: timeoutMs
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        resolve({
          ok: res.statusCode >= 200 && res.statusCode < 300,
          statusCode: res.statusCode || 0,
          body
        });
      });
    });
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, statusCode: 0, error: 'S3 request timed out' });
    });
    req.on('error', (err) => {
      resolve({ ok: false, statusCode: 0, error: err.message || 'S3 request failed' });
    });
    req.end();
  });
}

/** Parse ListBuckets XML — bucket names only. */
export function parseListBucketsXml(xml = '') {
  const text = String(xml || '');
  const names = [];
  const re = /<Name>([^<]+)<\/Name>/g;
  let match = re.exec(text);
  while (match) {
    const name = String(match[1] || '').trim();
    if (name) names.push(name);
    match = re.exec(text);
  }
  return [...new Set(names)];
}

/**
 * List bucket names via authenticated S3 API.
 * Returns names only — never credentials.
 */
export async function listS3Buckets({
  endpoint = '',
  accessKey = '',
  secretKey = '',
  region = 'us-east-1',
  skipTlsVerify = true
} = {}) {
  const result = await signedS3Request({
    endpoint,
    accessKey,
    secretKey,
    region,
    path: '/',
    method: 'GET',
    skipTlsVerify
  });
  if (!result.ok) {
    return {
      ok: false,
      buckets: [],
      statusCode: result.statusCode,
      error: result.error
        || (result.statusCode === 403
          ? 'S3 ListBuckets denied — enter the bucket manually.'
          : `S3 ListBuckets failed (HTTP ${result.statusCode || '?'}).`)
    };
  }
  return {
    ok: true,
    buckets: parseListBucketsXml(result.body),
    statusCode: result.statusCode,
    error: ''
  };
}

/**
 * Verify a specific bucket exists / is accessible (HeadBucket).
 */
export async function headS3Bucket({
  endpoint = '',
  accessKey = '',
  secretKey = '',
  region = 'us-east-1',
  bucket = '',
  skipTlsVerify = true
} = {}) {
  const name = String(bucket || '').trim();
  if (!name) {
    return { ok: false, statusCode: 0, error: 'bucket is required' };
  }
  const result = await signedS3Request({
    endpoint,
    accessKey,
    secretKey,
    region,
    path: `/${encodeURIComponent(name)}`,
    method: 'HEAD',
    skipTlsVerify
  });
  if (result.ok) return { ok: true, statusCode: result.statusCode, error: '' };
  return {
    ok: false,
    statusCode: result.statusCode,
    error: result.error
      || (result.statusCode === 404
        ? `Bucket ${name} was not found.`
        : `HeadBucket failed (HTTP ${result.statusCode || '?'}).`)
  };
}

/**
 * Prefer a verified preferred bucket when present in the list.
 */
export function preferDiscoveredBucket(buckets = [], preferred = '', draft = '') {
  const list = Array.isArray(buckets) ? buckets.map((b) => String(b || '').trim()).filter(Boolean) : [];
  const pref = String(preferred || '').trim();
  const dr = String(draft || '').trim();
  if (pref && list.includes(pref)) return pref;
  if (dr && list.includes(dr)) return dr;
  if (list.length === 1) return list[0];
  return '';
}
