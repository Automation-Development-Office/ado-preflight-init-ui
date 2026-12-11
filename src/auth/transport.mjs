/**
 * Transport gates for authentication and credential-protection endpoints.
 *
 * Trust model (fail closed):
 * - Direct loopback socket peer → HTTP allowed.
 * - Direct TLS to the Node process (req.secure) → allowed.
 * - Published Podman / OpenShift Route → only with explicit env + peer in
 *   PREFLIGHT_TRUSTED_PROXY_CIDRS (spoofed Host/Origin/X-Forwarded-* alone never suffice).
 * - Wizard "Disable TLS" / skip_tls_verify never affects these gates.
 */
import net from 'node:net';

function normalizeIp(raw) {
  let ip = String(raw || '').trim();
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  return ip;
}

export function isLoopbackAddress(address) {
  const ip = normalizeIp(address);
  if (!ip) return false;
  if (ip === '127.0.0.1' || ip === '::1' || ip === 'localhost') return true;
  if (net.isIP(ip) === 4) return ip.startsWith('127.');
  if (net.isIP(ip) === 6) {
    return ip === '::1' || ip.toLowerCase() === '0:0:0:0:0:0:0:1';
  }
  return false;
}

/**
 * Direct socket peer only — never X-Forwarded-For unless peer is already trusted.
 */
export function getDirectClientAddress(req) {
  return normalizeIp(req.socket?.remoteAddress || req.connection?.remoteAddress || '');
}

export function isSecureTransport(req) {
  return req.secure === true || req.protocol === 'https';
}

/**
 * Auth endpoints (S3a): allow loopback HTTP, or direct HTTPS. Reject remote cleartext.
 */
export function authTransportAllowed(req) {
  const loopback = isLoopbackAddress(getDirectClientAddress(req));
  if (loopback) return { ok: true, isLoopback: true, secureTransport: isSecureTransport(req) };
  if (isSecureTransport(req)) {
    return { ok: true, isLoopback: false, secureTransport: true };
  }
  return {
    ok: false,
    isLoopback: false,
    secureTransport: false,
    code: 'insecure-transport',
    message: 'Authentication endpoints require HTTPS for remote clients (or loopback).'
  };
}

function parseCidrList(raw) {
  return String(raw || '')
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** IPv4 CIDR match (prefix 0–32). IPv6 entries require exact address match for C3. */
export function ipInCidr(address, cidr) {
  const ip = normalizeIp(address);
  const spec = String(cidr || '').trim();
  if (!ip || !spec) return false;
  if (!spec.includes('/')) {
    return ip === normalizeIp(spec);
  }
  const [netAddr, bitsRaw] = spec.split('/');
  const bits = Number(bitsRaw);
  if (net.isIP(ip) !== 4 || net.isIP(netAddr) !== 4) {
    // Conservative: non-IPv4 CIDR only exact-match the network address.
    return ip === normalizeIp(netAddr);
  }
  if (!Number.isInteger(bits) || bits < 0 || bits > 32) return false;
  const ipNum = ip.split('.').reduce((a, o) => ((a << 8) + Number(o)) >>> 0, 0);
  const netNum = netAddr.split('.').reduce((a, o) => ((a << 8) + Number(o)) >>> 0, 0);
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ipNum & mask) === (netNum & mask);
}

export function peerInTrustedProxyCidrs(peer, env = process.env) {
  const cidrs = parseCidrList(
    env.PREFLIGHT_TRUSTED_PROXY_CIDRS || env.ADO_PREFLIGHT_TRUSTED_PROXY_CIDRS || ''
  );
  if (!cidrs.length) return false;
  return cidrs.some((c) => ipInCidr(peer, c));
}

function originMatchesTrusted(req, trustedOrigin) {
  const trusted = String(trustedOrigin || '').trim().replace(/\/$/, '');
  if (!trusted) return false;
  const origin = String(req.headers?.origin || '').trim();
  const referer = String(req.headers?.referer || '').trim();
  if (origin) return origin === trusted || origin.startsWith(`${trusted}/`);
  if (referer) {
    try {
      return new URL(referer).origin === trusted;
    } catch {
      return false;
    }
  }
  return false;
}

function hostLooksLocal(hostHeader) {
  const host = String(hostHeader || '').trim().toLowerCase().split(':')[0];
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

/**
 * Credential-protection sensitive routes.
 *
 * Allowed modes:
 * 1. loopback — direct socket peer is loopback
 * 2. direct-https — TLS terminated at Node
 * 3. published-localhost — PREFLIGHT_ALLOW_PUBLISHED_LOCALHOST=1 AND peer in
 *    PREFLIGHT_TRUSTED_PROXY_CIDRS AND Host is localhost/127.0.0.1 AND Origin matches that host
 * 4. trusted-tls-proxy — PREFLIGHT_BEHIND_TLS_PROXY=1 AND PREFLIGHT_TRUSTED_ORIGIN set AND
 *    peer in PREFLIGHT_TRUSTED_PROXY_CIDRS AND Origin matches trusted origin;
 *    if X-Forwarded-Proto is present it must be https (header ignored unless peer trusted)
 *
 * Host/Origin alone never establish trust. X-Forwarded-* alone never establish trust.
 */
export function credentialProtectionTransportAllowed(req, env = process.env) {
  const peer = getDirectClientAddress(req);
  const loopback = isLoopbackAddress(peer);
  if (loopback) {
    return { ok: true, isLoopback: true, secureTransport: isSecureTransport(req), mode: 'loopback', peer };
  }
  if (isSecureTransport(req)) {
    return { ok: true, isLoopback: false, secureTransport: true, mode: 'direct-https', peer };
  }

  const allowPublished = /^(1|true|yes)$/i.test(String(
    env.PREFLIGHT_ALLOW_PUBLISHED_LOCALHOST || env.ADO_PREFLIGHT_ALLOW_PUBLISHED_LOCALHOST || ''
  ).trim());
  if (allowPublished && peerInTrustedProxyCidrs(peer, env) && hostLooksLocal(req.headers?.host)) {
    const origin = String(req.headers?.origin || '').trim();
    if (origin) {
      try {
        const u = new URL(origin);
        const host = String(req.headers.host || '').trim().toLowerCase();
        const originHost = `${u.hostname}${u.port ? `:${u.port}` : ''}`.toLowerCase();
        if (
          (u.protocol === 'http:' || u.protocol === 'https:')
          && (originHost === host || u.hostname === host.split(':')[0])
        ) {
          return {
            ok: true,
            isLoopback: false,
            secureTransport: false,
            mode: 'published-localhost',
            peer
          };
        }
      } catch {
        /* fall through */
      }
    }
  }

  const behindProxy = /^(1|true|yes)$/i.test(String(
    env.PREFLIGHT_BEHIND_TLS_PROXY || env.ADO_PREFLIGHT_BEHIND_TLS_PROXY || ''
  ).trim());
  const trustedOrigin = String(env.PREFLIGHT_TRUSTED_ORIGIN || env.ADO_PREFLIGHT_TRUSTED_ORIGIN || '')
    .trim()
    .replace(/\/$/, '');

  if (behindProxy && trustedOrigin && peerInTrustedProxyCidrs(peer, env) && originMatchesTrusted(req, trustedOrigin)) {
    const xfProto = String(req.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    // Only honor forwarded proto from a trusted peer; require https when the header is present.
    if (xfProto && xfProto !== 'https') {
      return {
        ok: false,
        isLoopback: false,
        secureTransport: false,
        code: 'insecure-transport',
        message: 'Trusted proxy reported a non-HTTPS scheme.',
        peer
      };
    }
    return {
      ok: true,
      isLoopback: false,
      secureTransport: true,
      mode: 'trusted-tls-proxy',
      peer
    };
  }

  return {
    ok: false,
    isLoopback: false,
    secureTransport: false,
    code: 'insecure-transport',
    message:
      'Credential-protection endpoints require a direct loopback peer, direct HTTPS, '
      + 'or an explicit trusted-proxy deployment (PREFLIGHT_TRUSTED_PROXY_CIDRS with '
      + 'PREFLIGHT_ALLOW_PUBLISHED_LOCALHOST or PREFLIGHT_BEHIND_TLS_PROXY + PREFLIGHT_TRUSTED_ORIGIN).',
    peer
  };
}

export function clientRateKey(req) {
  return getDirectClientAddress(req) || 'unknown';
}
