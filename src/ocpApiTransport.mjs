/**
 * Transport for the OpenShift Virt read-only discovery and permission check.
 *
 * Two operations, nothing else:
 *   get(path)                      GET <path>.
 *   selfSubjectAccessReview(body)  POST the one approved SelfSubjectAccessReview
 *                                  path, and only with a body that passes
 *                                  isApprovedSsarBody(). A review is answered and
 *                                  discarded by the API server. It stores nothing.
 *
 * Neither method throws. Each resolves to
 *   { ok: true, status, body }
 *   { ok: false, kind, status, message }
 * `message` is a fixed sentence per `kind`. It never contains the URL, the
 * token, response text or any cluster data, so it is safe to show and to log.
 *
 * The HTTP client is injectable (`request`) so tests can prove which methods and
 * paths are used without a cluster.
 */

import https from 'node:https';

export const ERROR_KIND = Object.freeze({
  UNAUTHORIZED: 'unauthorized',
  FORBIDDEN: 'forbidden',
  NOT_FOUND: 'not_found',
  TIMEOUT: 'timeout',
  NETWORK: 'network',
  TLS: 'tls',
  SERVER: 'server',
  TOO_LARGE: 'too_large',
  BAD_RESPONSE: 'bad_response',
  BAD_REQUEST: 'bad_request'
});

export const SAFE_KIND_MESSAGE = Object.freeze({
  [ERROR_KIND.UNAUTHORIZED]: 'Authentication failed: the OpenShift token was rejected.',
  [ERROR_KIND.FORBIDDEN]: 'Access denied: the identity is not allowed to read this resource.',
  [ERROR_KIND.NOT_FOUND]: 'The API answered that this resource was not found.',
  [ERROR_KIND.TIMEOUT]: 'The OpenShift API did not answer in time.',
  [ERROR_KIND.NETWORK]: 'The OpenShift API could not be reached.',
  [ERROR_KIND.TLS]: 'The OpenShift API certificate could not be verified.',
  [ERROR_KIND.SERVER]: 'The OpenShift API returned an error.',
  [ERROR_KIND.TOO_LARGE]: 'The OpenShift API response was too large to read.',
  [ERROR_KIND.BAD_RESPONSE]: 'The OpenShift API returned an unreadable answer.',
  [ERROR_KIND.BAD_REQUEST]: 'The request was not allowed.'
});

export function kindForStatus(status) {
  const code = Number(status);
  if (code === 401) return ERROR_KIND.UNAUTHORIZED;
  if (code === 403) return ERROR_KIND.FORBIDDEN;
  if (code === 404) return ERROR_KIND.NOT_FOUND;
  return ERROR_KIND.SERVER;
}

const TLS_CODES = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'CERT_UNTRUSTED'
]);

const failure = (kind, status) => ({
  ok: false,
  kind,
  status: Number.isFinite(Number(status)) ? Number(status) : undefined,
  message: SAFE_KIND_MESSAGE[kind]
});

/**
 * The API address with no credentials, path or query, safe to return and log.
 * Returns '' when it is not a usable address.
 */
export function safeApiHost(raw) {
  let text = String(raw ?? '').trim();
  if (!text) return '';
  if (!/^https?:\/\//i.test(text)) text = `https://${text}`;
  try {
    const url = new URL(text);
    return `${url.protocol}//${url.host}`;
  } catch {
    return '';
  }
}

/* ------------------------------------------------- the one approved POST */

export const SSAR_PATH = '/apis/authorization.k8s.io/v1/selfsubjectaccessreviews';

const SSAR_VERBS = new Set(['get', 'list', 'create']);
const NAME = /^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/;
const SSAR_ATTRIBUTE_KEYS = new Set(['namespace', 'verb', 'group', 'resource', 'subresource', 'name']);

const sameKeys = (object, allowed) => Object.keys(object).every((key) => allowed.has(key));

/** The only body the transport will POST: a SelfSubjectAccessReview for one resource attribute set. */
export function buildSsarBody({ namespace, verb, group, resource, subresource, name }) {
  const resourceAttributes = { verb, group: group || '', resource };
  if (namespace) resourceAttributes.namespace = namespace;
  if (subresource) resourceAttributes.subresource = subresource;
  if (name) resourceAttributes.name = name;
  return {
    apiVersion: 'authorization.k8s.io/v1',
    kind: 'SelfSubjectAccessReview',
    spec: { resourceAttributes }
  };
}

export function isApprovedSsarBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  if (!sameKeys(body, new Set(['apiVersion', 'kind', 'spec']))) return false;
  if (body.apiVersion !== 'authorization.k8s.io/v1' || body.kind !== 'SelfSubjectAccessReview') return false;
  const spec = body.spec;
  if (!spec || typeof spec !== 'object' || Object.keys(spec).join() !== 'resourceAttributes') return false;
  const attrs = spec.resourceAttributes;
  if (!attrs || typeof attrs !== 'object' || !sameKeys(attrs, SSAR_ATTRIBUTE_KEYS)) return false;
  if (!SSAR_VERBS.has(attrs.verb)) return false;
  if (typeof attrs.resource !== 'string' || !NAME.test(attrs.resource)) return false;
  if (attrs.group !== undefined && attrs.group !== '' && !NAME.test(String(attrs.group))) return false;
  const optional = ['namespace', 'subresource', 'name'];
  return optional.every((key) => attrs[key] === undefined
    || (typeof attrs[key] === 'string' && attrs[key].length <= 253 && NAME.test(attrs[key])));
}

/* ------------------------------------------------------------ the client */

export function decodePemData(b64OrPem) {
  const raw = String(b64OrPem || '').trim();
  if (!raw) return null;
  if (raw.includes('BEGIN ')) return raw;
  try {
    const decoded = Buffer.from(raw, 'base64').toString('utf8');
    return decoded.includes('BEGIN ') ? decoded : null;
  } catch {
    return null;
  }
}

/** Validate embedded certificate-authority-data (PEM or base64 PEM). */
export function decodeCertificateAuthorityData(raw) {
  const pem = decodePemData(raw);
  if (!pem) return null;
  if (!/BEGIN CERTIFICATE/.test(pem)) return null;
  return pem;
}

/**
 * @param {{
 *   apiHost: string,
 *   token?: string,
 *   clientCertificateData?: string,
 *   clientKeyData?: string,
 *   certificateAuthorityData?: string,
 *   skipTls?: boolean,
 *   timeoutMs?: number,
 *   maxBytes?: number,
 *   request?: Function,
 *   allowMutating?: boolean
 * }} options
 */
export function createOpenshiftTransport({
  apiHost,
  token = '',
  clientCertificateData = '',
  clientKeyData = '',
  certificateAuthorityData = '',
  skipTls = true,
  timeoutMs = 20000,
  maxBytes = 4000000,
  request = https.request,
  allowMutating = false
} = {}) {
  const base = safeApiHost(apiHost);
  const bearer = String(token || '').trim();
  const cert = decodePemData(clientCertificateData);
  const key = decodePemData(clientKeyData);
  const ca = skipTls ? null : decodeCertificateAuthorityData(certificateAuthorityData);
  const hasCert = Boolean(cert && key);
  const hasAuth = Boolean(bearer) || hasCert;

  const call = (method, apiPath, payload) => new Promise((resolve) => {
    if (!base || !hasAuth) {
      resolve(failure(ERROR_KIND.BAD_REQUEST));
      return;
    }
    if (typeof apiPath !== 'string' || !apiPath.startsWith('/') || apiPath.startsWith('//') || /:\/\//.test(apiPath)) {
      resolve(failure(ERROR_KIND.BAD_REQUEST));
      return;
    }
    let url;
    try {
      url = new URL(apiPath, `${base}/`);
    } catch {
      resolve(failure(ERROR_KIND.BAD_REQUEST));
      return;
    }

    let settled = false;
    const done = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const headers = { Accept: 'application/json' };
    if (bearer) headers.Authorization = `Bearer ${bearer}`;
    const text = payload === undefined ? '' : JSON.stringify(payload);
    if (text) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(text);
    }

    let req;
    try {
      const opts = {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || 443,
        path: `${url.pathname}${url.search}`,
        method,
        headers,
        rejectUnauthorized: !skipTls,
        timeout: timeoutMs
      };
      if (hasCert) {
        opts.cert = cert;
        opts.key = key;
      }
      if (ca) opts.ca = ca;
      req = request(opts, (res) => {
        let received = '';
        res.on('data', (chunk) => {
          received += chunk;
          if (received.length > maxBytes) {
            done(failure(ERROR_KIND.TOO_LARGE, res.statusCode));
            req.destroy();
          }
        });
        res.on('end', () => {
          const status = res.statusCode;
          if (status < 200 || status >= 300) {
            done(failure(kindForStatus(status), status));
            return;
          }
          try {
            done({ ok: true, status, body: received ? JSON.parse(received) : {} });
          } catch {
            done(failure(ERROR_KIND.BAD_RESPONSE, status));
          }
        });
        res.on('error', () => done(failure(ERROR_KIND.NETWORK)));
      });
    } catch {
      done(failure(ERROR_KIND.NETWORK));
      return;
    }

    req.on('timeout', () => {
      done(failure(ERROR_KIND.TIMEOUT));
      req.destroy();
    });
    req.on('error', (err) => {
      done(failure(TLS_CODES.has(String(err?.code || '')) ? ERROR_KIND.TLS : ERROR_KIND.NETWORK));
    });
    if (text) req.write(text);
    req.end();
  });

  const transport = {
    get: (apiPath) => call('GET', apiPath),
    selfSubjectAccessReview: (body) => (
      isApprovedSsarBody(body)
        ? call('POST', SSAR_PATH, body)
        : Promise.resolve(failure(ERROR_KIND.BAD_REQUEST))
    )
  };

  if (allowMutating) {
    transport.post = (apiPath, payload) => call('POST', apiPath, payload);
    transport.put = (apiPath, payload) => call('PUT', apiPath, payload);
  }

  return transport;
}
