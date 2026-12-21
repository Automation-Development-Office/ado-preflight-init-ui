/**
 * Bounded read-only LDAPv3 client: simple bind, search, unbind.
 *
 * The browser never talks to LDAP. The server uses this for Group Mapping
 * discovery. Passwords stay in memory for the one connection and are not logged.
 *
 * Destination checks reuse the Keycloak discovery address rules: private lab
 * ranges are allowed; loopback is allowed only when PREFLIGHT_LDAP_ALLOW_LOOPBACK=1.
 */

import dns from 'node:dns/promises';
import net from 'node:net';
import tls from 'node:tls';

import { isBlockedAddress, parseAllowedHosts, hostMatchesAllowList } from './keycloakTransport.mjs';
import {
  TAG,
  decodeLdapMessage,
  encodeBindRequest,
  encodeSearchRequest,
  encodeStartTlsRequest,
  encodeUnbindRequest,
  takeLdapMessages
} from './ldapBer.mjs';

export const LDAP_ERROR = Object.freeze({
  BAD_URL: 'bad_url',
  BLOCKED: 'blocked_destination',
  DNS: 'dns',
  TIMEOUT: 'timeout',
  REFUSED: 'refused',
  NETWORK: 'network',
  TLS: 'tls',
  BIND: 'bind',
  SEARCH: 'search'
});

export const LDAP_ERROR_MESSAGE = Object.freeze({
  [LDAP_ERROR.BAD_URL]: 'Enter an LDAP URL such as ldap://directory.example.com or ldaps://directory.example.com.',
  [LDAP_ERROR.BLOCKED]: 'That LDAP address is not an allowed discovery destination.',
  [LDAP_ERROR.DNS]: 'The LDAP host name could not be resolved from Preflight.',
  [LDAP_ERROR.TIMEOUT]: 'The LDAP server did not answer in time.',
  [LDAP_ERROR.REFUSED]: 'The LDAP server refused the connection.',
  [LDAP_ERROR.NETWORK]: 'The LDAP server could not be reached from Preflight.',
  [LDAP_ERROR.TLS]: 'Preflight could not verify the LDAP server certificate. Check Skip TLS verification for LDAPS or StartTLS, or trust the directory CA.',
  [LDAP_ERROR.BIND]: 'LDAP bind failed. Check the bind DN and password.',
  [LDAP_ERROR.SEARCH]: 'LDAP search failed.'
});

const failure = (kind, extra = {}) => ({
  ok: false,
  kind,
  message: LDAP_ERROR_MESSAGE[kind] || LDAP_ERROR_MESSAGE[LDAP_ERROR.NETWORK],
  ...extra
});

export function ldapDestinationPolicyFromEnv(env = process.env) {
  return {
    allowedHosts: parseAllowedHosts(env.PREFLIGHT_LDAP_ALLOWED_HOSTS),
    allowLoopback: env.PREFLIGHT_LDAP_ALLOW_LOOPBACK === '1'
  };
}

export function parseLdapUrl(raw) {
  const text = String(raw || '').trim();
  if (!text) return { ok: false, kind: LDAP_ERROR.BAD_URL };
  let url;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, kind: LDAP_ERROR.BAD_URL };
  }
  const protocol = url.protocol.toLowerCase();
  if (protocol !== 'ldap:' && protocol !== 'ldaps:') return { ok: false, kind: LDAP_ERROR.BAD_URL };
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!host) return { ok: false, kind: LDAP_ERROR.BAD_URL };
  const tlsEnabled = protocol === 'ldaps:';
  const port = Number(url.port || (tlsEnabled ? 636 : 389));
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, kind: LDAP_ERROR.BAD_URL };
  return { ok: true, host, port, tls: tlsEnabled, url: text };
}

function upgradeStartTls(socket, { host, rejectUnauthorized, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const secure = tls.connect({
      socket,
      servername: host,
      rejectUnauthorized
    });
    const onError = (err) => {
      secure.destroy();
      reject(err);
    };
    secure.setTimeout(timeoutMs, () => onError(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    secure.once('error', onError);
    secure.once('secureConnect', () => {
      secure.setTimeout(0);
      secure.removeListener('error', onError);
      resolve(secure);
    });
  });
}

function connectSocket({ host, port, tlsEnabled, timeoutMs, rejectUnauthorized }) {
  return new Promise((resolve, reject) => {
    const socket = tlsEnabled
      ? tls.connect({ host, port, servername: host, rejectUnauthorized })
      : net.connect({ host, port });
    const onError = (err) => {
      socket.destroy();
      reject(err);
    };
    socket.setTimeout(timeoutMs, () => onError(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    socket.once('error', onError);
    socket.once(tlsEnabled ? 'secureConnect' : 'connect', () => {
      socket.setTimeout(0);
      socket.removeListener('error', onError);
      resolve(socket);
    });
  });
}

function waitForMessages(socket, timeoutMs, predicate) {
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0);
    const timer = setTimeout(() => {
      cleanup();
      reject(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
    }, timeoutMs);
    const onData = (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      const taken = takeLdapMessages(buffer);
      buffer = Buffer.from(taken.rest);
      if (predicate(taken.messages)) {
        cleanup();
        resolve(taken.messages);
      }
    };
    const onError = (err) => {
      cleanup();
      reject(err);
    };
    const onClose = () => {
      cleanup();
      reject(Object.assign(new Error('closed'), { code: 'ECONNRESET' }));
    };
    const cleanup = () => {
      clearTimeout(timer);
      socket.removeListener('data', onData);
      socket.removeListener('error', onError);
      socket.removeListener('close', onClose);
    };
    socket.on('data', onData);
    socket.once('error', onError);
    socket.once('close', onClose);
  });
}

function kindForSocketError(err) {
  const code = String(err?.code || '');
  if (code === 'ETIMEDOUT') return LDAP_ERROR.TIMEOUT;
  if (code === 'ECONNREFUSED') return LDAP_ERROR.REFUSED;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return LDAP_ERROR.DNS;
  if (code.startsWith('ERR_TLS') || code.includes('CERT') || code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE') {
    return LDAP_ERROR.TLS;
  }
  return LDAP_ERROR.NETWORK;
}

/**
 * @param {object} options
 * @param {string} options.url
 * @param {string} options.bindDn
 * @param {string} options.password
 * @param {{ mode?: 'verify'|'skip' }} [options.tls]
 * @param {boolean} [options.startTls]
 * @param {number} [options.timeoutMs]
 * @param {ReturnType<typeof ldapDestinationPolicyFromEnv>} [options.policy]
 * @param {typeof dns.lookup} [options.lookup]
 */
export async function withLdapConnection(options, work) {
  const parsed = parseLdapUrl(options.url);
  if (!parsed.ok) return failure(parsed.kind);
  const policy = options.policy || ldapDestinationPolicyFromEnv();
  if (!hostMatchesAllowList(parsed.host, policy.allowedHosts)) return failure(LDAP_ERROR.BLOCKED);

  let address = parsed.host;
  try {
    if (!net.isIP(parsed.host)) {
      const lookup = options.lookup || dns.lookup;
      const found = await lookup(parsed.host);
      address = found.address || found;
    }
  } catch {
    return failure(LDAP_ERROR.DNS);
  }
  if (isBlockedAddress(address, { allowLoopback: policy.allowLoopback })) {
    return failure(LDAP_ERROR.BLOCKED);
  }

  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 8000;
  const rejectUnauthorized = options.tls?.mode !== 'skip';
  const startTls = options.startTls === true && parsed.tls !== true;
  let socket;
  try {
    socket = await connectSocket({
      host: address,
      port: parsed.port,
      tlsEnabled: parsed.tls,
      timeoutMs,
      rejectUnauthorized
    });
  } catch (err) {
    return failure(kindForSocketError(err));
  }

  let messageId = 1;
  const send = (payload) => new Promise((resolve, reject) => {
    socket.write(payload, (err) => (err ? reject(err) : resolve()));
  });

  try {
    if (startTls) {
      await send(encodeStartTlsRequest(messageId));
      const startTlsMessages = await waitForMessages(socket, timeoutMs, (messages) => (
        messages.some((item) => item.tag === TAG.EXTENDED_RESPONSE)
      ));
      const started = startTlsMessages.find((item) => item.tag === TAG.EXTENDED_RESPONSE);
      if (!started || started.resultCode !== 0) {
        return failure(LDAP_ERROR.TLS);
      }
      socket = await upgradeStartTls(socket, {
        host: parsed.host,
        rejectUnauthorized,
        timeoutMs
      });
      messageId += 1;
    }
    await send(encodeBindRequest(messageId, options.bindDn || '', options.password || ''));
    const bindMessages = await waitForMessages(socket, timeoutMs, (messages) => (
      messages.some((item) => item.tag === TAG.BIND_RESPONSE)
    ));
    const bind = bindMessages.find((item) => item.tag === TAG.BIND_RESPONSE);
    if (!bind || bind.resultCode !== 0) {
      return failure(LDAP_ERROR.BIND, { resultCode: bind?.resultCode });
    }

    const session = {
      async search(query) {
        messageId += 1;
        const id = messageId;
        await send(encodeSearchRequest(id, query));
        const collected = [];
        await waitForMessages(socket, timeoutMs, (batch) => {
          collected.push(...batch);
          return collected.some((item) => item.tag === TAG.SEARCH_RESULT_DONE && item.messageId === id);
        });
        const done = collected.find((item) => item.tag === TAG.SEARCH_RESULT_DONE);
        if (!done || (done.resultCode !== 0 && done.resultCode !== 4 && done.resultCode !== 10)) {
          const err = new Error(LDAP_ERROR_MESSAGE[LDAP_ERROR.SEARCH]);
          err.kind = LDAP_ERROR.SEARCH;
          err.resultCode = done?.resultCode;
          throw err;
        }
        return collected
          .filter((item) => item.tag === TAG.SEARCH_RESULT_ENTRY && item.entry)
          .map((item) => item.entry);
      }
    };

    return await work(session);
  } catch (err) {
    if (err?.kind === LDAP_ERROR.SEARCH) return failure(LDAP_ERROR.SEARCH, { resultCode: err.resultCode });
    return failure(kindForSocketError(err));
  } finally {
    try {
      socket.write(encodeUnbindRequest(messageId + 1));
    } catch { /* ignore */ }
    socket.destroy();
  }
}

export { decodeLdapMessage };
