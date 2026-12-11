/**
 * In-memory opaque sessions. Do not survive process restart.
 * Never log session identifiers.
 */
import { randomBytes } from 'node:crypto';
import {
  ADMIN_USERNAME,
  MAX_SESSIONS,
  SESSION_ABSOLUTE_MS,
  SESSION_IDLE_MS
} from './constants.mjs';

export function createSessionStore(options = {}) {
  const idleMs = Number(options.idleMs) > 0 ? Number(options.idleMs) : SESSION_IDLE_MS;
  const absoluteMs = Number(options.absoluteMs) > 0 ? Number(options.absoluteMs) : SESSION_ABSOLUTE_MS;
  const maxSessions = Number(options.maxSessions) > 0 ? Number(options.maxSessions) : MAX_SESSIONS;
  const nowFn = options.nowFn || (() => Date.now());
  /** @type {Map<string, object>} */
  const sessions = new Map();

  function newId() {
    return randomBytes(32).toString('base64url');
  }

  function purgeExpired(now = nowFn()) {
    for (const [id, session] of sessions) {
      if (now > session.absoluteExpiresAt || now > session.idleExpiresAt) {
        sessions.delete(id);
      }
    }
  }

  function enforceCap() {
    while (sessions.size > maxSessions) {
      // Drop oldest by createdAt
      let oldestId = null;
      let oldestCreated = Infinity;
      for (const [id, session] of sessions) {
        if (session.createdAt < oldestCreated) {
          oldestCreated = session.createdAt;
          oldestId = id;
        }
      }
      if (oldestId) sessions.delete(oldestId);
      else break;
    }
  }

  function create({ username = ADMIN_USERNAME, csrfToken } = {}) {
    purgeExpired();
    const now = nowFn();
    const id = newId();
    const session = {
      id,
      username,
      csrfToken: csrfToken || newId(),
      createdAt: now,
      lastActivityAt: now,
      idleExpiresAt: now + idleMs,
      absoluteExpiresAt: now + absoluteMs
    };
    sessions.set(id, session);
    enforceCap();
    return { ...session };
  }

  /**
   * @param {string} id
   * @param {{ touch?: boolean }} [opts] touch=false for background polling
   */
  function get(id, opts = {}) {
    if (!id) return null;
    purgeExpired();
    const session = sessions.get(id);
    if (!session) return null;
    const now = nowFn();
    if (now > session.absoluteExpiresAt || now > session.idleExpiresAt) {
      sessions.delete(id);
      return null;
    }
    if (opts.touch !== false) {
      session.lastActivityAt = now;
      session.idleExpiresAt = now + idleMs;
    }
    return { ...session };
  }

  function rotate(oldId, { csrfToken } = {}) {
    const previous = oldId ? sessions.get(oldId) : null;
    if (oldId) sessions.delete(oldId);
    const created = create({
      username: previous?.username || ADMIN_USERNAME,
      csrfToken: csrfToken || newId()
    });
    return created;
  }

  function destroy(id) {
    if (!id) return false;
    return sessions.delete(id);
  }

  function destroyAll() {
    const n = sessions.size;
    sessions.clear();
    return n;
  }

  function size() {
    purgeExpired();
    return sessions.size;
  }

  /** Test helper — inspect without touching. */
  function _debugGet(id) {
    return sessions.get(id) || null;
  }

  return {
    create,
    get,
    rotate,
    destroy,
    destroyAll,
    size,
    idleMs,
    absoluteMs,
    _debugGet,
    purgeExpired
  };
}
