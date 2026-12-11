/**
 * Source-level contracts for P0 install monitoring stability.
 * Does not claim SIGILL is fixed — proves the dangerous wiring is removed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const consoleSrc = readFileSync(new URL('../src/InstallIsoConsole.jsx', import.meta.url), 'utf8');
const appSrc = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const terminalSrc = readFileSync(new URL('../src/InstallMonitorTerminal.jsx', import.meta.url), 'utf8');
const serviceSrc = readFileSync(new URL('../src/installIsoService.mjs', import.meta.url), 'utf8');
const serverSrc = readFileSync(new URL('../server.js', import.meta.url), 'utf8');

test('InstallIsoConsole uses sequential poll with abort and stops via shouldContinueInstallPoll', () => {
  assert.match(consoleSrc, /shouldContinueInstallPoll/);
  assert.match(consoleSrc, /AbortController/);
  assert.match(consoleSrc, /inFlightStatusRef/);
  assert.match(consoleSrc, /schedulePoll/);
  assert.match(consoleSrc, /nextPollDelayMs/);
  assert.doesNotMatch(consoleSrc, /setInterval\s*\(\s*async/);
  assert.match(consoleSrc, /applyInstallMonitorLogDelta/);
  assert.match(consoleSrc, /stripJobLogsForSnapshot/);
});

test('assessment is not triggered by job monitor updates', () => {
  assert.match(consoleSrc, /Assess only when configuration/);
  // refreshAssessment deps must not include job
  const refresh = consoleSrc.slice(
    consoleSrc.indexOf('const refreshAssessment = useCallback'),
    consoleSrc.indexOf('}, [body, media, fingerprint, publish]);') + 50
  );
  assert.doesNotMatch(refresh, /\bjob\b/);
  assert.doesNotMatch(refresh, /\bbusy\b/);
  assert.doesNotMatch(refresh, /\bassessment\b/);
});

test('App no longer pipes install logText into preview state', () => {
  assert.match(appSrc, /InstallMonitorTerminal/);
  assert.match(appSrc, /installLifecycleKey/);
  assert.match(appSrc, /Lifecycle-only updates/);
  assert.doesNotMatch(appSrc, /setInstallConsoleLog/);
  const handler = appSrc.slice(
    appSrc.indexOf('const handleInstallConsoleSnapshot'),
    appSrc.indexOf('}, []);', appSrc.indexOf('const handleInstallConsoleSnapshot')) + 8
  );
  assert.doesNotMatch(handler, /setPreview/);
  assert.doesNotMatch(handler, /setInstallConsoleLog|snap\.logText|prev\.logText/);
  assert.doesNotMatch(handler, /elapsedMs/);
});

test('InstallMonitorTerminal bounds rendering and skips Ansible outcome analysis', () => {
  assert.match(terminalSrc, /boundRenderedLines/);
  assert.match(terminalSrc, /useSyncExternalStore/);
  assert.doesNotMatch(terminalSrc, /analyzeConsoleRunOutcome/);
  assert.match(terminalSrc, /install-monitor-omitted/);
});

test('service and server expose incremental logs and strip list logTail', () => {
  assert.match(serviceSrc, /getConsoleLogs/);
  assert.match(serviceSrc, /listInstallationSummary/);
  assert.match(serviceSrc, /logTail: ''/);
  assert.match(serverSrc, /iso\/:id\/logs/);
  assert.match(serverSrc, /logs\/download/);
});
