/**
 * Bounded ICMP node connectivity checks from the Preflight process.
 *
 * Never accepts shell strings. Addresses are validated in nodeConnectivity.mjs
 * before ping runs. Results are diagnostic only — not installation lifecycle.
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import {
  CONNECTIVITY_DEFAULT_CONCURRENCY,
  CONNECTIVITY_PING_TIMEOUT_MS,
  parseIpv4,
  resolveCheckPlan,
  buildInventoryTargets,
  suggestCustomRange,
  CONNECTIVITY_MAX_ADDRESSES
} from './nodeConnectivity.mjs';

const OPS = new Map();
const MAX_OPS = 32;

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

/**
 * Probe whether unprivileged ICMP ping works in this environment.
 * Inject probePing for tests.
 */
export async function probeIcmpCapability({ probePing } = {}) {
  const runner = probePing || ((ip) => defaultPingOne(ip, { timeoutMs: 500 }));
  try {
    const result = await runner('127.0.0.1');
    if (result.capability === 'unavailable') {
      return {
        available: false,
        reason: result.detail || 'ICMP ping is not available in this Preflight environment.'
      };
    }
    // Reachable or unreachable both prove the ping binary could run.
    return { available: true, reason: null };
  } catch (error) {
    return {
      available: false,
      reason: error?.message || 'ICMP ping could not be probed.'
    };
  }
}

function classifyPingFailure(stderr = '', code = null, signal = null) {
  const text = String(stderr || '');
  if (/Operation not permitted|permission denied|cannot create|socket:|CAP_NET_RAW|Netlink/i.test(text)) {
    return {
      status: 'unavailable',
      capability: 'unavailable',
      detail: 'ICMP is not permitted in this Preflight environment (common in rootless Podman and restricted OpenShift SCCs). This is separate from node reachability.'
    };
  }
  if (/not found|No such file|ENOENT/i.test(text) || code === 127) {
    return {
      status: 'unavailable',
      capability: 'unavailable',
      detail: 'The ping command is not installed in this Preflight image.'
    };
  }
  if (signal === 'SIGTERM' || signal === 'SIGKILL') {
    return { status: 'unreachable', capability: 'ok', detail: 'Cancelled or timed out.', latencyMs: null };
  }
  return { status: 'unreachable', capability: 'ok', detail: null, latencyMs: null };
}

export function defaultPingOne(ip, { timeoutMs = CONNECTIVITY_PING_TIMEOUT_MS, spawnFn = spawn } = {}) {
  const address = parseIpv4(ip);
  if (!address) {
    return Promise.resolve({
      status: 'unknown',
      capability: 'ok',
      detail: 'Invalid address',
      latencyMs: null
    });
  }
  const waitSec = Math.max(1, Math.ceil(Number(timeoutMs) / 1000) || 1);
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
      child = spawnFn('ping', ['-c', '1', '-W', String(waitSec), address], {
        stdio: ['ignore', 'pipe', 'pipe']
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
        detail: 'Timed out waiting for ICMP reply.',
        latencyMs: null
      });
    }, timeoutMs + 500);
    child.on('error', (error) => {
      clearTimeout(timer);
      finish(classifyPingFailure(error?.message || '', null, null));
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (code === 0) {
        finish({
          status: 'reachable',
          capability: 'ok',
          detail: null,
          latencyMs: Date.now() - started
        });
        return;
      }
      const classified = classifyPingFailure(stderr, code, signal);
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
      disclaimer: 'ICMP reachability is a diagnostic check only. A timeout does not prove a node is powered off or that OpenShift installation failed.'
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
              row.status = 'unknown';
              row.detail = 'Cancelled before check completed.';
            }
            return null;
          }
          const ping = await pingOne(ip, { timeoutMs });
          const row = byIp.get(ip);
          if (!row) return null;
          if (ping.capability === 'unavailable') {
            row.status = 'unavailable';
            row.detail = ping.detail;
            op.icmp = { available: false, reason: ping.detail };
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

      if (op.cancelRequested && op.status === 'running') {
        op.status = 'cancelled';
        op.message = 'Connectivity check cancelled.';
        op.results.forEach((row) => {
          if (row.status === 'pending') {
            row.status = 'unknown';
            row.detail = 'Cancelled before check completed.';
          }
        });
      } else if (op.icmp?.available === false && op.status === 'running') {
        op.status = 'failed';
        op.message = op.icmp.reason;
      } else if (op.status === 'running') {
        op.status = 'complete';
        op.message = `Ping sweep complete — ${op.summary.reachable} reachable, ${op.summary.unreachable} unreachable.`;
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
    _ops: OPS
  };
}
