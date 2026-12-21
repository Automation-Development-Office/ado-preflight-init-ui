/**
 * Read-only Hub collection content verification.
 *
 * Hub artifact SHA256 is the content identity. Version strings alone are not
 * proof that Controller will install the expected collection. Controller does
 * not expose installed collection file hashes, so Controller execution-path
 * content stays Not verified unless a later supported API provides those hashes.
 *
 * Never uploads, deletes, or mutates Hub or Controller cache directories.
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

export const ADO_COLLECTION_NAMESPACE = 'infra';
export const ADO_COLLECTION_NAME = 'automation_development_office';
export const HUB_REPOSITORY_ORDER = Object.freeze([
  'published',
  'validated',
  'community',
  'rh-certified'
]);

export const CONTENT_VERIFICATION = Object.freeze({
  verified: 'verified',
  changed: 'changed',
  mismatch: 'mismatch',
  notVerified: 'Not verified'
});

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

function hubBaseUrl(aap = {}) {
  const hubHost = effectiveGalaxyHubHostname(aap);
  return aapControllerBase(hubHost || aap?.hostname);
}

async function getJson(url, auth, skipTls, timeoutMs) {
  let nextUrl = url;
  for (let hop = 0; hop < 5; hop += 1) {
    const result = await aapRequestJson(nextUrl, {
      skipTls,
      timeoutMs,
      headers: auth.headers || {},
      username: auth.username || '',
      password: auth.password || ''
    });
    if (result.redirected) {
      if (!isSafeSameOriginRedirect(nextUrl, result.location)) {
        return { ok: false, status: result.status, error: 'cross-origin redirect' };
      }
      nextUrl = new URL(result.location, nextUrl).toString();
      continue;
    }
    if (result.status === 404) {
      return { ok: false, status: 404, error: 'not found' };
    }
    if (result.status < 200 || result.status >= 300) {
      return { ok: false, status: result.status, error: `HTTP ${result.status}` };
    }
    return { ok: true, status: result.status, json: result.json || {} };
  }
  return { ok: false, status: 0, error: 'too many redirects' };
}

export function parseHubCollectionVersionIdentity(payload = {}, repository = '') {
  const artifact = payload.artifact && typeof payload.artifact === 'object'
    ? payload.artifact
    : {};
  const version = String(payload.version || '').trim();
  const sha256 = String(artifact.sha256 || payload.sha256 || '').trim().toLowerCase();
  if (!version || !sha256) return null;
  return {
    namespace: String(payload.namespace?.name || payload.namespace || ADO_COLLECTION_NAMESPACE),
    name: String(payload.name || ADO_COLLECTION_NAME),
    version,
    sha256,
    repository: String(repository || '').trim(),
    href: String(payload.download_url || artifact.href || '').trim(),
    createdAt: String(payload.created_at || payload.created || '').trim()
  };
}

export function parseGalaxyDownloadFromStdout(stdout = '') {
  const text = String(stdout || '');
  const match = text.match(
    /infra[-_/]automation_development_office[-_/]([0-9][^/\s'"]*)\.tar\.gz/i
  );
  if (!match) return null;
  const repoMatch = text.match(/content\/(published|validated|community|rh-certified)\//i);
  return {
    version: match[1],
    repository: repoMatch ? repoMatch[1].toLowerCase() : ''
  };
}

export function formatHubContentStatus(identity, { changed = false } = {}) {
  if (!identity?.sha256) return CONTENT_VERIFICATION.notVerified;
  const repo = identity.repository ? ` ${identity.repository}` : '';
  const version = identity.version ? ` ${identity.version}` : '';
  const prefix = changed ? 'changed; ' : '';
  return `${prefix}verified${repo}${version} sha256=${identity.sha256}`;
}

/**
 * Discover the ADO collection artifact Controller is most likely to install.
 * Walks published, then validated, then the remaining Hub repositories.
 */
export async function discoverHubAdoCollectionIdentity(aap = {}, options = {}) {
  const base = hubBaseUrl(aap);
  if (!base) {
    return { ok: false, identity: null, error: 'Hub hostname is required' };
  }
  const skipTls = options.skipTls === true
    || aap?.skip_tls_verify === true
    || aap?.ignore_galaxy_cert === true;
  const timeoutMs = options.timeoutMs || 20000;
  const attempts = authAttempts(aap);
  if (!attempts.length) {
    return {
      ok: false,
      identity: null,
      error: 'Hub authentication is required (OAuth, Galaxy token, or admin password)'
    };
  }

  const repositories = Array.isArray(options.repositories) && options.repositories.length
    ? options.repositories
    : HUB_REPOSITORY_ORDER;
  let lastError = 'Hub collection identity lookup failed';

  for (const repository of repositories) {
    const indexUrl = `${base}/api/galaxy/v3/plugin/ansible/content/${repository}/collections/index/${ADO_COLLECTION_NAMESPACE}/${ADO_COLLECTION_NAME}/`;
    for (const auth of attempts) {
      try {
        const index = await getJson(indexUrl, auth, skipTls, timeoutMs);
        if (!index.ok) {
          lastError = `${index.error} via ${auth.label} at ${repository}`;
          continue;
        }
        const highest = index.json?.highest_version?.version
          || index.json?.highest_version
          || '';
        const version = String(highest || '').trim();
        if (!version) {
          lastError = `Hub ${repository} did not report an ADO collection version`;
          continue;
        }
        const versionUrl = `${base}/api/galaxy/v3/plugin/ansible/content/${repository}/collections/index/${ADO_COLLECTION_NAMESPACE}/${ADO_COLLECTION_NAME}/versions/${encodeURIComponent(version)}/`;
        const detail = await getJson(versionUrl, auth, skipTls, timeoutMs);
        if (!detail.ok) {
          lastError = `${detail.error} via ${auth.label} at ${repository} ${version}`;
          continue;
        }
        const identity = parseHubCollectionVersionIdentity(detail.json, repository);
        if (!identity) {
          lastError = `Hub ${repository} ${version} metadata did not include an artifact SHA256`;
          continue;
        }
        return { ok: true, identity, auth: auth.label };
      } catch (err) {
        lastError = err.message || String(err);
      }
    }
  }

  return { ok: false, identity: null, error: lastError };
}

export function verifyHubCollectionContent({
  expected = null,
  actual = null
} = {}) {
  if (!actual?.sha256) {
    return {
      status: CONTENT_VERIFICATION.notVerified,
      reason: 'Hub collection content could not be verified.'
    };
  }
  if (expected?.sha256 && String(expected.sha256).toLowerCase() !== String(actual.sha256).toLowerCase()) {
    return {
      status: CONTENT_VERIFICATION.mismatch,
      reason: 'Hub collection SHA256 does not match the expected artifact.'
    };
  }
  return {
    status: CONTENT_VERIFICATION.verified,
    reason: formatHubContentStatus(actual)
  };
}

/**
 * Local Preflight tarball vs Hub artifact. A mismatch is reported; it does not
 * publish Hub content or rewrite customer collection lists.
 */
export function compareLocalAndHubCollection(local = null, hub = null) {
  if (!local?.sha256 || !hub?.sha256) {
    return {
      status: CONTENT_VERIFICATION.notVerified,
      reason: CONTENT_VERIFICATION.notVerified
    };
  }
  if (String(local.sha256).toLowerCase() === String(hub.sha256).toLowerCase()) {
    return {
      status: CONTENT_VERIFICATION.verified,
      reason: `local tarball matches Hub sha256=${hub.sha256}`
    };
  }
  return {
    status: CONTENT_VERIFICATION.mismatch,
    reason: `local tarball sha256=${local.sha256} differs from Hub sha256=${hub.sha256}`
  };
}

export function controllerCollectionContentStatus() {
  return CONTENT_VERIFICATION.notVerified;
}
