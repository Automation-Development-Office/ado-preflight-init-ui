/**
 * Launcher for the focused-run browser harness (harnessProcess.mjs). It starts the harness as a
 * child process on a free port and stops it (and the private server.js behind it) afterwards.
 * Never touches 8080 or 8099.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'harnessProcess.mjs');

export async function startFocusedHarness({ mode = 'stub', ttlSeconds = 600 } = {}) {
  const child = spawn(process.execPath, [SCRIPT], {
    env: { ...process.env, HARNESS_MODE: mode, HARNESS_TTL_SECONDS: String(ttlSeconds) },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let log = '';
  child.stdout.on('data', (c) => { log += c; });
  child.stderr.on('data', (c) => { log += c; });
  const deadline = Date.now() + 45_000;
  let port = 0;
  while (!port) {
    const match = /harness listening on (\d+)/.exec(log);
    if (match) port = Number(match[1]);
    else if (child.exitCode !== null) throw new Error(`harness exited early:\n${log.slice(-1200)}`);
    else if (Date.now() > deadline) throw new Error(`harness did not start:\n${log.slice(-1200)}`);
    else await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (port === 8080 || port === 8099) throw new Error(`refusing to use reserved port ${port}`);
  const base = `http://127.0.0.1:${port}`;
  return {
    url: base,
    port,
    state: () => fetch(`${base}/__harness/state`).then((r) => r.json()),
    control: (route, body) => fetch(`${base}/__harness/${route}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {})
    }),
    stop: async () => {
      child.kill('SIGTERM');
      await new Promise((resolve) => { child.once('exit', resolve); setTimeout(resolve, 8000); });
    }
  };
}
