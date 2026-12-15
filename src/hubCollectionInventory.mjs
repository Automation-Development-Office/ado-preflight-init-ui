/**
 * Read-only Private Automation Hub collection inventory discovery.
 * GET only — never uploads, deletes, or mutates Hub content.
 */

import {
  aapControllerBase,
  aapRequestJson,
  isSafeSameOriginRedirect
} from './aapOauthAcquire.mjs';
import {
  effectiveGalaxyHubHostname,
  resolveEffectiveGalaxyToken
} from './aapSharedToken.mjs';

const INDEX_PATHS = Object.freeze([
  '/api/galaxy/v3/plugin/ansible/content/validated/collections/index/?limit=100',
  '/api/galaxy/v3/plugin/ansible/content/published/collections/index/?limit=100',
  '/api/galaxy/content/validated/v3/collections/?limit=100',
  '/api/galaxy/pulp/api/v3/content/ansible/collection_versions/?fields=namespace,name,version&limit=100'
]);

function authAttempts(aap = {}) {
  const attempts = [];
  const resolved = resolveEffectiveGalaxyToken(aap);
  const oauth = String(aap?.oauth_token || '').trim();
  const galaxy = String(resolved.token || '').trim();
  const adminUser = String(aap?.admin_username || '').trim();
  const adminPass = String(aap?.admin_password || '').trim();

  const pushToken = (token, label) => {
    if (!token) return;
    attempts.push({
      label: `${label}-bearer`,
      headers: { Authorization: `Bearer ${token}` }
    });
    attempts.push({
      label: `${label}-token`,
      headers: { Authorization: `Token ${token}` }
    });
  };

  if (galaxy && galaxy !== oauth) pushToken(galaxy, 'galaxy');
  pushToken(oauth || galaxy, oauth ? 'oauth' : 'galaxy');
  if (adminUser && adminPass) {
    attempts.push({
      label: 'admin-basic',
      username: adminUser,
      password: adminPass,
      headers: {}
    });
  }
  return attempts;
}

function collectFromPayload(json, byName) {
  const rows = json?.data || json?.results || (Array.isArray(json) ? json : []);
  if (!Array.isArray(rows)) return 0;
  let added = 0;
  for (const row of rows) {
    let name = '';
    let version = '';
    if (row?.namespace && row?.name && !row?.version && row?.highest_version) {
      name = `${row.namespace}.${row.name}`;
      version = row.highest_version.version || row.highest_version;
    } else if (row?.namespace && row?.name && row?.version) {
      name = `${row.namespace}.${row.name}`;
      version = row.version;
    } else if (row?.name && String(row.name).includes('.') && row?.version) {
      name = row.name;
      version = row.version;
    }
    if (!name || !version) continue;
    if (!byName[name]) byName[name] = [];
    if (!byName[name].includes(version)) {
      byName[name].push(String(version));
      added += 1;
    }
  }
  return added;
}

async function fetchPages(url, auth, skipTls, timeoutMs, byName) {
  let nextUrl = url;
  let pages = 0;
  let lastStatus = 0;
  while (nextUrl && pages < 30) {
    pages += 1;
    const result = await aapRequestJson(nextUrl, {
      skipTls,
      timeoutMs,
      headers: auth.headers || {},
      username: auth.username || '',
      password: auth.password || ''
    });
    lastStatus = result.status;
    if (result.redirected) {
      if (!isSafeSameOriginRedirect(nextUrl, result.location)) {
        return { ok: false, status: result.status, error: 'cross-origin redirect' };
      }
      nextUrl = new URL(result.location, nextUrl).toString();
      continue;
    }
    if (result.status < 200 || result.status >= 300) {
      return { ok: false, status: result.status, error: `HTTP ${result.status}` };
    }
    collectFromPayload(result.json, byName);
    const links = result.json?.links || {};
    const next = links.next || result.json?.next || null;
    if (!next) break;
    nextUrl = next.startsWith('http') ? next : new URL(next, nextUrl).toString();
  }
  return { ok: true, status: lastStatus, pages };
}

/**
 * Discover installed collection versions on Hub (read-only).
 * @returns {Promise<{
 *   ok: boolean,
 *   status: 'ok'|'unavailable',
 *   collections: Record<string, string[]>,
 *   path?: string,
 *   auth?: string,
 *   error?: string
 * }>}
 */
export async function discoverHubCollectionInventory(aap = {}, options = {}) {
  const hubHost = effectiveGalaxyHubHostname(aap);
  const base = aapControllerBase(hubHost || aap?.hostname);
  if (!base) {
    return {
      ok: false,
      status: 'unavailable',
      collections: {},
      error: 'Hub hostname is required'
    };
  }

  const skipTls = options.skipTls === true
    || aap?.skip_tls_verify === true
    || aap?.ignore_galaxy_cert === true;
  const timeoutMs = options.timeoutMs || 20000;
  const attempts = authAttempts(aap);
  if (!attempts.length) {
    return {
      ok: false,
      status: 'unavailable',
      collections: {},
      error: 'Hub authentication is required (OAuth, Galaxy token, or admin password)'
    };
  }

  let lastError = 'Hub collection inventory check failed';
  for (const apiPath of INDEX_PATHS) {
    const url = `${base}${apiPath}`;
    for (const auth of attempts) {
      const byName = {};
      try {
        const page = await fetchPages(url, auth, skipTls, timeoutMs, byName);
        if (!page.ok) {
          lastError = `${page.error} via ${auth.label} at ${apiPath}`;
          continue;
        }
        return {
          ok: true,
          status: 'ok',
          collections: byName,
          path: apiPath,
          auth: auth.label,
          count: Object.keys(byName).length
        };
      } catch (err) {
        lastError = err.message || String(err);
      }
    }
  }

  return {
    ok: false,
    status: 'unavailable',
    collections: {},
    error: lastError
  };
}
