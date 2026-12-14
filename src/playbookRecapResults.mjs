/**
 * Per-playbook results from console log evidence (ADO banners + PLAY RECAP).
 * Does not invent statistics when a recap line is missing.
 */

import { stripAnsi } from './consoleLogFormat.mjs';

const BANNER_RE = /^===\s*ADO\s*\|\s*(.+?)\s*===\s*$/i;
const PLAY_RE = /^\s*PLAY\s*\[(.+?)\]/;
const RECAP_HEADER_RE = /^\s*PLAY RECAP\b/i;
const RECAP_HOST_RE = /^(\S+)\s*:\s*ok=(\d+)\s+changed=(\d+)\s+unreachable=(\d+)\s+failed=(\d+)(?:\s+skipped=(\d+))?/i;
const EXIT_RE = /\[exit code\s+(-?\d+)\]/i;

function emptyStats() {
  return {
    ok: null,
    changed: null,
    failed: null,
    unreachable: null,
    skipped: null,
    hosts: []
  };
}

/**
 * @param {string} logText
 * @returns {Array<{
 *   name: string,
 *   playNames: string[],
 *   status: 'passed'|'failed'|'unknown',
 *   exitCode: number|null,
 *   ok: number|null,
 *   changed: number|null,
 *   failed: number|null,
 *   unreachable: number|null,
 *   skipped: number|null,
 *   hosts: Array<object>,
 * }>}
 */
export function parsePlaybookRecapResults(logText = '') {
  const lines = String(logText || '').split('\n').map((line) => stripAnsi(line));
  const results = [];
  let current = null;
  let inRecap = false;

  const pushCurrent = () => {
    if (!current) return;
    if (current.exitCode === 0 && current.failed === 0) current.status = 'passed';
    else if (current.exitCode !== null && current.exitCode !== 0) current.status = 'failed';
    else if (current.failed !== null && current.failed > 0) current.status = 'failed';
    else if (current.failed === 0 && current.ok !== null) current.status = 'passed';
    else current.status = 'unknown';
    results.push(current);
    current = null;
    inRecap = false;
  };

  for (const line of lines) {
    const banner = line.match(BANNER_RE);
    if (banner) {
      // Drop a prior banner that never received PLAY RECAP (retry preamble / restarted
      // playbook). Otherwise Workflow Progress and completion counts invent an UNKNOWN.
      if (
        current
        && current.ok === null
        && current.failed === null
        && (!current.hosts || current.hosts.length === 0)
      ) {
        current = null;
        inRecap = false;
      } else {
        pushCurrent();
      }
      current = {
        name: String(banner[1] || '').trim(),
        playNames: [],
        status: 'unknown',
        exitCode: null,
        ...emptyStats()
      };
      continue;
    }

    if (!current) {
      // Standalone PLAY without ADO banner — start an unnamed block from the play title.
      const playOnly = line.match(PLAY_RE);
      if (playOnly) {
        current = {
          name: String(playOnly[1] || '').trim(),
          playNames: [String(playOnly[1] || '').trim()],
          status: 'unknown',
          exitCode: null,
          ...emptyStats()
        };
      }
      continue;
    }

    const play = line.match(PLAY_RE);
    if (play) {
      inRecap = false;
      const playName = String(play[1] || '').trim();
      if (playName && !current.playNames.includes(playName)) current.playNames.push(playName);
      continue;
    }

    if (RECAP_HEADER_RE.test(line)) {
      inRecap = true;
      continue;
    }

    if (inRecap) {
      if (!String(line).trim()) continue;
      if (/^(?:PLAY|TASK|RUNNING HANDLER)\b/i.test(line) || BANNER_RE.test(line)) {
        inRecap = false;
      } else {
        const host = line.match(RECAP_HOST_RE);
        if (host) {
          const row = {
            host: host[1],
            ok: Number(host[2]),
            changed: Number(host[3]),
            unreachable: Number(host[4]),
            failed: Number(host[5]),
            skipped: host[6] !== undefined ? Number(host[6]) : null
          };
          current.hosts.push(row);
          current.ok = (current.ok || 0) + row.ok;
          current.changed = (current.changed || 0) + row.changed;
          current.unreachable = (current.unreachable || 0) + row.unreachable;
          current.failed = (current.failed || 0) + row.failed;
          if (row.skipped !== null) {
            current.skipped = (current.skipped || 0) + row.skipped;
          }
          continue;
        }
      }
    }

    const exit = line.match(EXIT_RE);
    if (exit) {
      current.exitCode = Number(exit[1]);
      pushCurrent();
    }
  }

  pushCurrent();
  return results;
}

/**
 * Compact rows for Execution Summary (em dash when evidence missing).
 */
export function formatPlaybookRecapRows(results = []) {
  return (Array.isArray(results) ? results : []).map((item) => ({
    name: item.name || (item.playNames && item.playNames[0]) || 'Playbook',
    status: item.status || 'unknown',
    statusLabel: item.status === 'passed' ? 'Passed'
      : item.status === 'failed' ? 'Failed'
        : 'Unknown',
    ok: item.ok,
    changed: item.changed,
    failed: item.failed,
    unreachable: item.unreachable,
    skipped: item.skipped,
    exitCode: item.exitCode,
    playNames: Array.isArray(item.playNames) ? item.playNames : [],
    displayOk: item.ok === null || item.ok === undefined ? '—' : String(item.ok),
    displayChanged: item.changed === null || item.changed === undefined ? '—' : String(item.changed),
    displayFailed: item.failed === null || item.failed === undefined ? '—' : String(item.failed),
    displayUnreachable: item.unreachable === null || item.unreachable === undefined ? '—' : String(item.unreachable),
    displaySkipped: item.skipped === null || item.skipped === undefined ? '—' : String(item.skipped),
    displayExit: item.exitCode === null || item.exitCode === undefined ? '—' : String(item.exitCode)
  }));
}

/**
 * Aggregate counts from authoritative per-playbook RECAP results.
 * Workflow Progress, Execution Results, terminal summary, and Run History
 * should all derive pass/fail/changed totals from this (not fuzzy name counts).
 *
 * @param {ReturnType<typeof parsePlaybookRecapResults>} results
 * @param {number|null} [selectedCount]
 */
export function summarizePlaybookRecapResults(results = [], selectedCount = null) {
  const list = Array.isArray(results) ? results : [];
  const passed = list.filter((r) => r.status === 'passed').length;
  const failed = list.filter((r) => r.status === 'failed').length;
  const unknown = list.filter((r) => r.status === 'unknown').length;
  const changed = list.reduce((n, r) => n + (Number.isFinite(Number(r.changed)) ? Number(r.changed) : 0), 0);
  const selected = Number.isFinite(Number(selectedCount)) && Number(selectedCount) > 0
    ? Number(selectedCount)
    : list.length;
  return {
    selected,
    passed,
    failed,
    unknown,
    changed,
    skipped: 0,
    failedPlayNames: list.filter((r) => r.status === 'failed').map((r) => r.name).filter(Boolean)
  };
}
