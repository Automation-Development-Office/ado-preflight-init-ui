/**
 * Download an official Red Hat tool archive (or its checksum files) over HTTPS.
 *
 * Only mirror.openshift.com under /pub/openshift-v4/ is accepted. Redirects are
 * followed only while they stay on that host and prefix. No other URL is fetched.
 */

import http from 'node:http';
import https from 'node:https';
import { URL } from 'node:url';
import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { MIRROR_BASE } from './openshiftReleaseCatalog.mjs';
import { STORAGE_LIMITS } from './installToolsCatalog.mjs';

const ALLOWED_HOST = 'mirror.openshift.com';
const ALLOWED_PREFIX = '/pub/openshift-v4/';

export function isOfficialDownloadUrl(value, { mirrorBase = MIRROR_BASE } = {}) {
  let url;
  try {
    url = new URL(String(value || ''));
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;
  if (url.hostname !== ALLOWED_HOST) return false;
  if (url.port && url.port !== '443') return false;
  const base = new URL(mirrorBase);
  if (!url.pathname.startsWith(base.pathname.replace(/\/+$/, '') + '/') && url.pathname !== base.pathname) {
    // Require the OpenShift clients tree.
    if (!url.pathname.startsWith(ALLOWED_PREFIX)) return false;
  }
  if (!url.pathname.startsWith(ALLOWED_PREFIX)) return false;
  if (url.pathname.includes('..')) return false;
  return true;
}

/**
 * Stream a URL to a file. Returns bytes written and the final URL after redirects.
 */
export function downloadOfficialFile({
  url,
  destinationPath,
  maxBytes,
  timeoutMs = STORAGE_LIMITS.downloadDeadlineMs,
  idleTimeoutMs = STORAGE_LIMITS.idleTimeoutMs,
  maxRedirects = STORAGE_LIMITS.maxRedirects,
  agent = undefined
} = {}) {
  return new Promise((resolve) => {
    let settled = false;
    let redirects = 0;
    let idleTimer = null;
    let deadlineTimer = null;
    let req = null;
    let bytes = 0;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(idleTimer);
      clearTimeout(deadlineTimer);
      try { req?.destroy(); } catch { /* */ }
      if (!result.ok) {
        try { fs.unlinkSync(destinationPath); } catch { /* */ }
      }
      resolve(result);
    };

    const armIdle = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => finish({ ok: false, code: 'network-timeout' }), idleTimeoutMs);
    };

    deadlineTimer = setTimeout(() => finish({ ok: false, code: 'network-timeout' }), timeoutMs);

    const get = (target) => {
      if (!isOfficialDownloadUrl(target)) {
        return finish({ ok: false, code: 'redirect-refused' });
      }
      const parsed = new URL(target);
      const lib = parsed.protocol === 'https:' ? https : http;
      req = lib.get(parsed, {
        agent,
        headers: { 'User-Agent': 'ado-preflight-install-tools/1', Accept: '*/*' },
        timeout: idleTimeoutMs
      }, (res) => {
        const status = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status)) {
          res.resume();
          redirects += 1;
          if (redirects > maxRedirects) return finish({ ok: false, code: 'redirect-refused' });
          const next = res.headers.location;
          if (!next) return finish({ ok: false, code: 'redirect-refused' });
          let absolute;
          try { absolute = new URL(next, parsed).toString(); } catch {
            return finish({ ok: false, code: 'redirect-refused' });
          }
          return get(absolute);
        }
        if (status !== 200) {
          res.resume();
          return finish({ ok: false, code: status === 404 ? 'not-published' : 'network-error' });
        }
        const length = Number(res.headers['content-length'] || 0);
        if (length && length > maxBytes) {
          res.resume();
          return finish({ ok: false, code: 'archive-too-large' });
        }
        const out = fs.createWriteStream(destinationPath, { mode: 0o640, flags: 'w' });
        armIdle();
        res.on('data', (chunk) => {
          bytes += chunk.length;
          if (bytes > maxBytes) {
            res.destroy();
            out.destroy();
            finish({ ok: false, code: 'archive-too-large' });
            return;
          }
          armIdle();
        });
        pipeline(res, out)
          .then(() => finish({ ok: true, bytes, url: parsed.toString() }))
          .catch(() => finish({ ok: false, code: 'interrupted' }));
      });
      req.on('error', () => finish({ ok: false, code: 'network-error' }));
      req.on('timeout', () => finish({ ok: false, code: 'network-timeout' }));
    };

    get(url);
  });
}
