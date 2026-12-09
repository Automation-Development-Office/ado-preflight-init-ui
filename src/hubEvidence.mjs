/**
 * Server-held evidence from a read-only hub check (O4.4).
 *
 * The ACM readiness adapter may only call a hub fact "verified" when the Preflight SERVER read it.
 * This store is the one place that remembers what the server read. Rules:
 *
 *   - Only the hub-discovery handler writes here (`record`). No request field can add evidence,
 *     so a browser cannot forge a discovery result, a compatibility claim or a readiness state.
 *   - Evidence belongs to the connection that produced it: the hub origin, the credential, the
 *     TLS setting and the GitOps namespace. Change any of them and the evidence is stale. Stale
 *     evidence is never returned, so another credential cannot read a stranger's findings.
 *   - Evidence is bounded in time (default 15 minutes) and in count (8 hubs). It lives in this
 *     process only. It is never written to disk, a log or a response.
 *   - The credential is not stored. A keyed hash (HMAC with a random per-process key) lets the
 *     store tell "same credential" from "different credential". The hash is never returned.
 *   - The stored report is the normalized discovery result with secret-looking text removed. It
 *     holds no token and no raw API body.
 *   - Nothing here makes a request. Evidence only changes when a person presses Check hub.
 *
 * A failed read is evidence of the failure (unavailable, permission denied), never evidence of
 * absence. See HUB_EVIDENCE_CONTRACT.
 */

import crypto from 'node:crypto';
import { scrubPatterns } from './secretGuard.mjs';

const text = (value) => String(value ?? '').trim();

export const HUB_EVIDENCE_CONTRACT = Object.freeze({
  version: 1,
  /**
   * fresh              read in full, for this connection, inside the freshness period
   * partial            read, but at least one fact (or a required API) could not be read
   * unavailable        the hub could not be reached
   * permission_denied  the hub refused the credential
   * stale              expired, or the connection changed since the check. Not usable.
   * missing            no check has run for this hub
   */
  states: Object.freeze(['fresh', 'partial', 'unavailable', 'permission_denied', 'stale', 'missing']),
  /** States that carry a usable report. */
  currentStates: Object.freeze(['fresh', 'partial', 'unavailable', 'permission_denied']),
  staleReasons: Object.freeze(['expired', 'connection_changed']),
  freshness: Object.freeze({
    defaultSeconds: 900,
    minSeconds: 60,
    maxSeconds: 3600,
    env: 'PREFLIGHT_HUB_EVIDENCE_MAX_AGE_SECONDS'
  }),
  maxEntries: 8,
  /** Fields that decide whether evidence still belongs to the current form. */
  boundTo: Object.freeze(['hub', 'credentials', 'tlsVerification', 'gitopsNamespace']),
  persisted: false
});

/** Freshness period in milliseconds from an environment value, clamped to the contract. */
export function evidenceMaxAgeMs(value) {
  const { defaultSeconds, minSeconds, maxSeconds } = HUB_EVIDENCE_CONTRACT.freshness;
  const parsed = Number.parseInt(text(value), 10);
  const seconds = Number.isFinite(parsed) ? Math.min(maxSeconds, Math.max(minSeconds, parsed)) : defaultSeconds;
  return seconds * 1000;
}

/** The hub as an origin (scheme, host, port). Paths, credentials and queries are dropped. */
export function hubOrigin(value) {
  const raw = text(value);
  if (!raw) return '';
  try {
    const url = new URL(/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(raw) ? raw : `https://${raw}`);
    if (!/^https?:$/.test(url.protocol)) return '';
    return url.origin.toLowerCase();
  } catch {
    return '';
  }
}

const SECRET_KEY = /^(token|password|passwd|secret|authorization|kubeconfig|pullsecret|sshkey)$/i;

/** Copy a JSON-safe value, scrubbing every string and dropping any secret-named key. */
function cleanDeep(value, depth = 0) {
  if (depth > 12) return null;
  if (typeof value === 'string') return scrubPatterns(value);
  if (Array.isArray(value)) return value.slice(0, 500).map((entry) => cleanDeep(entry, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, entry] of Object.entries(value)) {
      if (SECRET_KEY.test(key)) continue;
      out[key] = cleanDeep(entry, depth + 1);
    }
    return out;
  }
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return value;
  return null;
}

/** The parts of a hub-discovery response worth keeping. Anything else is dropped. */
export function evidenceReport(discovery) {
  const source = discovery && typeof discovery === 'object' ? discovery : {};
  const picked = {};
  for (const key of ['overall', 'items', 'findings', 'hub', 'comparisons', 'enrollmentFacts']) {
    if (source[key] !== undefined) picked[key] = source[key];
  }
  return cleanDeep(picked);
}

const notRead = (fact) => fact?.state === 'not_read';

/** What kind of evidence a report is. A failed read is never "absent". */
export function classifyReport(report) {
  const findings = report?.findings || {};
  if (findings.connectivity?.state === 'unreachable' || report?.overall?.status === 'unreachable') return 'unavailable';
  if (findings.authentication?.state === 'denied' || report?.overall?.status === 'permission_denied') return 'permission_denied';
  const facts = [findings.openshift, findings.acm, findings.mce, findings.gitops];
  if (
    facts.some(notRead)
    || findings.requiredApis?.state === 'incomplete'
    || report?.overall?.status === 'incomplete'
    || findings.authentication?.state === 'not_established'
  ) return 'partial';
  return 'fresh';
}

const FIELD_LABELS = Object.freeze({
  hub: 'hub URL',
  credentials: 'credentials',
  tlsVerification: 'TLS verification setting',
  gitopsNamespace: 'GitOps namespace'
});

/**
 * @param {{ maxAgeMs?: number, maxEntries?: number, now?: () => number, key?: Buffer }} [options]
 */
export function createHubEvidenceStore({
  maxAgeMs = evidenceMaxAgeMs(process.env[HUB_EVIDENCE_CONTRACT.freshness.env]),
  maxEntries = HUB_EVIDENCE_CONTRACT.maxEntries,
  now = () => Date.now(),
  key = crypto.randomBytes(32)
} = {}) {
  /** @type {Map<string, object>} */
  const entries = new Map();

  const credentialMark = (token) => crypto.createHmac('sha256', key).update(`credential\0${text(token)}`).digest('hex');
  const connectionOf = (connection = {}, gitopsNamespace = '') => ({
    origin: hubOrigin(connection.apiHost),
    credential: credentialMark(connection.token),
    skipTlsVerify: connection.skipTlsVerify !== false,
    gitopsNamespace: text(gitopsNamespace) || 'openshift-gitops'
  });

  return {
    maxAgeSeconds: Math.round(maxAgeMs / 1000),

    /**
     * Remember what a hub check read. Called by the hub-discovery handler only.
     * @param {{ apiHost: string, token: string, skipTlsVerify?: boolean }} connection
     */
    record(connection, gitopsNamespace, discovery) {
      const bound = connectionOf(connection, gitopsNamespace);
      if (!bound.origin) return null;
      const at = now();
      entries.delete(bound.origin);
      entries.set(bound.origin, {
        ...bound,
        checkedAtMs: at,
        checkedAt: new Date(at).toISOString(),
        report: evidenceReport(discovery)
      });
      while (entries.size > maxEntries) entries.delete(entries.keys().next().value);
      return { checkedAt: new Date(at).toISOString() };
    },

    /**
     * What the server knows about this hub for this connection. Never contacts the hub.
     * `report` is present only when the evidence is current. `evidence` is safe to return.
     */
    lookup(connection, gitopsNamespace) {
      const wanted = connectionOf(connection, gitopsNamespace);
      const base = {
        state: 'missing',
        current: false,
        hub: wanted.origin,
        checkedAt: null,
        ageSeconds: null,
        maxAgeSeconds: Math.round(maxAgeMs / 1000),
        expiresAt: null,
        reason: wanted.origin
          ? 'The hub has not been checked. Press Check hub. Preflight never contacts the hub when it calculates readiness.'
          : 'No hub address is configured.',
        changed: []
      };
      const entry = wanted.origin ? entries.get(wanted.origin) : null;
      if (!entry) return { evidence: base, report: null };

      const ageMs = Math.max(0, now() - entry.checkedAtMs);
      const meta = {
        ...base,
        checkedAt: entry.checkedAt,
        ageSeconds: Math.floor(ageMs / 1000),
        expiresAt: new Date(entry.checkedAtMs + maxAgeMs).toISOString()
      };

      const changed = [];
      if (entry.credential !== wanted.credential) changed.push('credentials');
      if (entry.skipTlsVerify !== wanted.skipTlsVerify) changed.push('tlsVerification');
      if (entry.gitopsNamespace !== wanted.gitopsNamespace) changed.push('gitopsNamespace');
      if (changed.length) {
        return {
          evidence: {
            ...meta,
            state: 'stale',
            reason: `The ${changed.map((field) => FIELD_LABELS[field]).join(' and ')} changed since the last check. Press Check hub again.`,
            staleReason: 'connection_changed',
            changed,
            // A different credential has not shown it may see this hub's findings.
            checkedAt: changed.includes('credentials') ? null : meta.checkedAt,
            ageSeconds: changed.includes('credentials') ? null : meta.ageSeconds,
            expiresAt: changed.includes('credentials') ? null : meta.expiresAt
          },
          report: null
        };
      }
      if (ageMs > maxAgeMs) {
        return {
          evidence: {
            ...meta,
            state: 'stale',
            reason: `The last check is older than ${Math.round(maxAgeMs / 60000)} minutes. Press Check hub again.`,
            staleReason: 'expired'
          },
          report: null
        };
      }
      const state = classifyReport(entry.report);
      const reasons = {
        fresh: `Read ${meta.checkedAt}. Valid for ${Math.round(maxAgeMs / 1000)} seconds after the check.`,
        partial: 'The last check read some facts but not all of them. A fact that was not read is not reported as absent.',
        unavailable: 'The last check could not reach the hub. Nothing is known about it.',
        permission_denied: 'The hub refused the credential on the last check. Nothing is known about it.'
      };
      return { evidence: { ...meta, state, current: true, reason: reasons[state] }, report: entry.report };
    },

    /** For tests and diagnostics: how many hubs are remembered, and nothing else. */
    size: () => entries.size,

    /** For tests: everything the store holds, serialized, so a test can scan it for secrets. */
    snapshotForTest: () => JSON.stringify([...entries.values()].map((entry) => ({
      origin: entry.origin, checkedAt: entry.checkedAt, skipTlsVerify: entry.skipTlsVerify, gitopsNamespace: entry.gitopsNamespace, report: entry.report
    }))),

    clear: () => entries.clear()
  };
}
