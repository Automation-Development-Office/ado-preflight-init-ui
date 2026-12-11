/**
 * Bounded ICMP node connectivity checks from the Preflight process.
 *
 * Never accepts shell strings. Addresses are validated in nodeConnectivity.mjs
 * before ping runs. Results are diagnostic only — not installation lifecycle.
 *
 * Security posture (federal / disconnected / restricted OpenShift):
 * - Fixed ping executable path; argv array only (no shell).
 * - No elevated capabilities requested at runtime.
 * - ICMP works only when the existing policy already allows unprivileged ping.
 * - One active sweep at a time; request rate limited; hard address cap.
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  CONNECTIVITY_DEFAULT_CONCURRENCY,
  CONNECTIVITY_PING_TIMEOUT_MS,
  parseIpv4,
  resolveCheckPlan,
  buildInventoryTargets,
  suggestCustomRange,
  CONNECTIVITY_MAX_ADDRESSES,
  ICMP_POLICY_UNAVAILABLE_MESSAGE,
  ICMP_UTILITY_UNAVAILABLE_MESSAGE
} from './nodeConnectivity.mjs';

/** Absolute path only — never honor PATH or user-supplied binaries. */
export const PING_EXECUTABLE = '/usr/bin/ping';

export { ICMP_POLICY_UNAVAILABLE_MESSAGE, ICMP_UTILITY_UNAVAILABLE_MESSAGE };

const OPS = new Map();
const MAX_OPS = 32;
/**
 * Debounce rapid double-starts after a check finishes. Concurrent runs are
 * blocked separately via hasRunningOperation(). Intentional sequential checks
 * (inventory then custom range) must remain usable without a long forced wait.
 */
const MIN_CHECK_INTERVAL_MS = 750;

let lastCheckStartedAt = 0;

function nowIso() {
  return new Date().toISOString();
}

function pruneOps() {
  if (OPS.size <= MAX_OPS) return;
  const finished = [...OPS.values()]
    .filter((op) => op.status === 'complete' || op.status === 'cancelled' || op.status === 'failed')
    .sort((a, b) => String(a.finishedAt || '').localeCompare(String(b.finishedAt || '')));
  while (OPS.size > MAX_OPS && finished.length) {
    const drop = finished.shift();
    OPS.delete(drop.id);
  }
}

function hasRunningOperation() {
  for (const op of OPS.values()) {
    if (op.status === 'running') return true;
  }
  return false;
}

/**
 * Probe whether unprivileged ICMP ping works in this environment.
 * Inject probePing for tests. Loopback is used only for this internal probe —
 * user targets never accept loopback (see isForbiddenDestination).
 */
export async function probeIcmpCapability({ probePing } = {}) {
  if (!probePing) {
    try {
      fs.accessSync(PING_EXECUTABLE, fs.constants.X_OK);
    } catch {
      return {
        available: false,
        code: 'utility-unavailable',
        reason: ICMP_UTILITY_UNAVAILABLE_MESSAGE
      };
    }
  }
  const runner = probePing || ((ip) => defaultPingOne(ip, { timeoutMs: 500 }));
  try {
    const result = await runner('127.0.0.1');
    if (result.capability === 'unavailable') {
      const code = result.code || (
        /not installed|not present|ENOENT|No such file/i.test(String(result.detail || ''))
          ? 'utility-unavailable'
          : 'icmp-prohibited'
      );
      return {
        available: false,
        code,
        reason: code === 'utility-unavailable'
          ? (result.detail || ICMP_UTILITY_UNAVAILABLE_MESSAGE)
          : ICMP_POLICY_UNAVAILABLE_MESSAGE
      };
    }
    // Reachable or unreachable both prove the ping binary could run.
    return { available: true, code: null, reason: null };
  } catch (error) {
    return {
      available: false,
      code: 'icmp-prohibited',
      reason: error?.message || ICMP_POLICY_UNAVAILABLE_MESSAGE
    };
  }
}

export function classifyPingFailure(stderr = '', code = null, signal = null) {
  const text = String(stderr || '');
  if (/not found|No such file|ENOENT/i.test(text) || code === 127) {
    return {
      status: 'unavailable',
      capability: 'unavailable',
      code: 'utility-unavailable',
      detail: ICMP_UTILITY_UNAVAILABLE_MESSAGE
    };
  }
  if (/Operation not permitted|permission denied|cannot create|socket:|CAP_NET_RAW|Netlink/i.test(text)) {
    return {
      status: 'unavailable',
      capability: 'unavailable',
      code: 'icmp-prohibited',
      detail: ICMP_POLICY_UNAVAILABLE_MESSAGE
    };
  }
  if (signal === 'SIGTERM' || signal === 'SIGKILL') {
    return { status: 'unreachable', capability: 'ok', code: null, detail: 'Cancelled or timed out.', latencyMs: null };
  }
  return {
    status: 'unreachable',
    capability: 'ok',
    code: null,
    detail: 'No ICMP response.',
    latencyMs: null
  };
}

/**
 * Spawn a single ICMP echo. Fixed executable + argv — never shell.
 * spawnFn is injectable for unit tests.
 */
export function defaultPingOne(ip, {
  timeoutMs = CONNECTIVITY_PING_TIMEOUT_MS,
  spawnFn = spawn,
  pingExecutable = PING_EXECUTABLE
} = {}) {
  const address = parseIpv4(ip);
  if (!address) {
    return Promise.resolve({
      status: 'unknown',
      capability: 'ok',
      code: 'invalid-address',
      detail: 'Invalid address',
      latencyMs: null
    });
  }
  const waitSec = Math.max(1, Math.ceil(Number(timeoutMs) / 1000) || 1);
  // Fixed argv only. Never concatenate user strings into a shell command.
  const args = ['-c', '1', '-W', String(waitSec), address];
  return new Promise((resolve) => {
    const started = Date.now();
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    let child;
    try {
      child = spawnFn(pingExecutable, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: false,
        env: process.env
      });
    } catch (error) {
      finish(classifyPingFailure(error?.message || '', 127, null));
      return;
    }
    let stderr = '';
    child.stderr?.on('data', (chunk) => { stderr += String(chunk); });
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      finish({
        status: 'unreachable',
        capability: 'ok',
        code: null,
        detail: 'No ICMP response.',
        latencyMs: null
      });
    }, timeoutMs + 500);
    child.on('error', (error) => {
      clearTimeout(timer);
      const errCode = error?.code === 'ENOENT' ? 127 : null;
      finish(classifyPingFailure(error?.message || '', errCode, null));
    });
    child.on('close', (exitCode, signal) => {
      clearTimeout(timer);
      if (exitCode === 0) {
        finish({
          status: 'reachable',
          capability: 'ok',
          code: null,
          detail: null,
          latencyMs: Date.now() - started
        });
        return;
      }
      const classified = classifyPingFailure(stderr, exitCode, signal);
      finish({
        ...classified,
        latencyMs: classified.status === 'reachable' ? Date.now() - started : null
      });
    });
  });
}

async function runPool(items, concurrency, worker, shouldStop) {
  const results = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      if (shouldStop()) break;
      const index = next;
      next += 1;
      if (index >= items.length) break;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

export function createNodeConnectivityService(options = {}) {
  const pingOne = options.pingOne || defaultPingOne;
  const probePing = options.probePing || ((ip) => pingOne(ip, { timeoutMs: 500 }));
  const concurrency = Math.max(1, Number(options.concurrency) || CONNECTIVITY_DEFAULT_CONCURRENCY);
  const timeoutMs = Math.max(200, Number(options.timeoutMs) || CONNECTIVITY_PING_TIMEOUT_MS);
  const minIntervalMs = Math.max(0, Number(options.minIntervalMs ?? MIN_CHECK_INTERVAL_MS));

  function getOperation(id) {
    return OPS.get(String(id || '')) || null;
  }

  function publicOperation(op) {
    if (!op) return null;
    return {
      id: op.id,
      status: op.status,
      mode: op.mode,
      startedAt: op.startedAt,
      finishedAt: op.finishedAt || null,
      icmp: op.icmp,
      summary: op.summary,
      results: op.results,
      skippedUnknown: op.skippedUnknown,
      message: op.message || null,
      disclaimer: 'ICMP reachability is a diagnostic check only. A missing ICMP response does not prove a node is offline or that OpenShift installation failed.'
    };
  }

  async function previewTargets(config = {}) {
    const inventory = buildInventoryTargets(config);
    const suggested = suggestCustomRange(inventory.knownAddresses);
    const icmp = await probeIcmpCapability({ probePing });
    return {
      ok: true,
      icmp,
      machineNetworkCidr: inventory.machineNetworkCidr,
      targets: inventory.targets,
      knownAddresses: inventory.knownAddresses,
      unknownCount: inventory.unknownCount,
      suggestedRange: suggested,
      maxAddresses: CONNECTIVITY_MAX_ADDRESSES,
      disclaimer: 'ICMP reachability is a diagnostic check only. It does not replace installation monitoring or cluster verification.'
    };
  }

  async function startCheck({ config = {}, mode = 'inventory', start = '', end = '' } = {}) {
    if (hasRunningOperation()) {
      return {
        ok: false,
        status: 409,
        code: 'check-in-progress',
        message: 'A connectivity check is already running. Cancel it or wait for it to finish before starting another.'
      };
    }
    const now = Date.now();
    if (minIntervalMs > 0 && lastCheckStartedAt && (now - lastCheckStartedAt) < minIntervalMs) {
      const retryAfterMs = Math.max(0, minIntervalMs - (now - lastCheckStartedAt));
      return {
        ok: false,
        status: 429,
        code: 'rate-limited',
        retryAfterMs,
        message: 'Please wait a moment before starting another connectivity check.'
      };
    }

    const plan = resolveCheckPlan(config, { mode, start, end });
    if (!plan.ok) {
      return {
        ok: false,
        status: 400,
        code: plan.error.code,
        message: plan.error.message,
        suggestedRange: plan.suggested,
        inventory: {
          knownAddresses: plan.inventory.knownAddresses,
          unknownCount: plan.inventory.unknownCount,
          machineNetworkCidr: plan.inventory.machineNetworkCidr
        }
      };
    }

    const icmp = await probeIcmpCapability({ probePing });
    const id = crypto.randomBytes(8).toString('hex');
    lastCheckStartedAt = now;
    const op = {
      id,
      status: 'running',
      mode: plan.mode,
      startedAt: nowIso(),
      finishedAt: null,
      cancelRequested: false,
      icmp,
      summary: {
        total: plan.pingAddresses.length,
        reachable: 0,
        unreachable: 0,
        unknown: plan.skippedUnknown.length,
        checked: 0
      },
      results: plan.targets.map((target) => ({
        ...target,
        status: 'pending',
        latencyMs: null,
        detail: null
      })),
      skippedUnknown: plan.skippedUnknown,
      message: null
    };
    OPS.set(id, op);
    pruneOps();

    if (!icmp.available) {
      op.status = 'failed';
      op.finishedAt = nowIso();
      op.message = icmp.reason;
      op.results = op.results.map((row) => ({
        ...row,
        status: 'unavailable',
        detail: icmp.reason
      }));
      op.summary.checked = 0;
      return { ok: true, accepted: true, operation: publicOperation(op) };
    }

    // Fire-and-forget worker — caller polls getOperation.
    setImmediate(async () => {
      const byIp = new Map(op.results.map((row) => [row.ip, row]));
      await runPool(
        plan.pingAddresses,
        concurrency,
        async (ip) => {
          if (op.cancelRequested) {
            const row = byIp.get(ip);
            if (row && row.status === 'pending') {
              row.status = 'cancelled';
              row.detail = 'Check cancelled.';
            }
            return null;
          }
          const ping = await pingOne(ip, { timeoutMs });
          const row = byIp.get(ip);
          if (!row) return null;
          if (ping.capability === 'unavailable') {
            row.status = 'unavailable';
            row.detail = ping.detail;
            op.icmp = {
              available: false,
              code: ping.code || 'icmp-prohibited',
              reason: ping.detail || ICMP_POLICY_UNAVAILABLE_MESSAGE
            };
            op.cancelRequested = true;
            return null;
          }
          row.status = ping.status === 'reachable' ? 'reachable' : 'unreachable';
          row.latencyMs = ping.latencyMs;
          row.detail = ping.detail;
          op.summary.checked += 1;
          if (row.status === 'reachable') op.summary.reachable += 1;
          else op.summary.unreachable += 1;
          return null;
        },
        () => op.cancelRequested
      );

      if (op.cancelRequested && op.icmp?.available !== false && op.status === 'running') {
        op.status = 'cancelled';
        op.message = 'Connectivity check cancelled.';
        op.results.forEach((row) => {
          if (row.status === 'pending') {
            row.status = 'cancelled';
            row.detail = 'Check cancelled.';
          }
        });
      } else if (op.icmp?.available === false && op.status === 'running') {
        op.status = 'failed';
        op.message = op.icmp.reason;
      } else if (op.status === 'running') {
        op.status = 'complete';
        op.message = `Ping sweep complete — ${op.summary.reachable} reachable, ${op.summary.unreachable} with no ICMP response.`;
      }
      op.finishedAt = nowIso();
    });

    return { ok: true, accepted: true, operation: publicOperation(op) };
  }

  function cancelCheck(id) {
    const op = getOperation(id);
    if (!op) {
      return { ok: false, status: 404, code: 'not-found', message: 'No such connectivity check.' };
    }
    if (op.status !== 'running') {
      return { ok: true, operation: publicOperation(op) };
    }
    op.cancelRequested = true;
    return { ok: true, operation: publicOperation(op) };
  }

  return {
    previewTargets,
    startCheck,
    getOperation: (id) => publicOperation(getOperation(id)),
    cancelCheck,
    /** test helper */
    _ops: OPS,
    /** test helper — reset rate-limit clock */
    _resetRateLimit() { lastCheckStartedAt = 0; }
  };
}
