/**
 * Start the real server.js for a test, on a free port that is never 8080 or 8099, with a
 * private HOME and Vault runtime directory so it cannot touch a running instance.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SERVER = path.join(ROOT, 'server.js');

export function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => (port === 8080 || port === 8099 ? freePort().then(resolve, reject) : resolve(port)));
    });
  });
}

export async function startPreflight({ companionUrl, env: extraEnv = {} } = {}) {
  const port = await freePort();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'airgap-map-home-'));
  const env = {
    ...process.env,
    PORT: String(port),
    HOME: home,
    ADO_VAULT_RUNTIME_DIR: path.join(home, 'vault'),
    ...extraEnv
  };
  // Isolate from the host's Architect URL unless the test opts in via companionUrl or extraEnv.
  if (companionUrl) {
    env.AIRGAP_ARCHITECT_URL = companionUrl;
  } else if (!Object.prototype.hasOwnProperty.call(extraEnv, 'AIRGAP_ARCHITECT_URL')) {
    delete env.AIRGAP_ARCHITECT_URL;
  }
  const child = spawn(process.execPath, [SERVER], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (chunk) => { log += chunk; });
  child.stderr.on('data', (chunk) => { log += chunk; });
  const deadline = Date.now() + 30000;
  while (!/listening on \d+/.test(log)) {
    if (child.exitCode !== null) throw new Error(`server exited early:\n${log.slice(-800)}`);
    if (Date.now() > deadline) throw new Error(`server did not start:\n${log.slice(-800)}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return {
    port,
    home,
    log: () => log,
    stop: async () => {
      child.kill('SIGTERM');
      await new Promise((resolve) => child.once('exit', resolve));
      fs.rmSync(home, { recursive: true, force: true });
    }
  };
}

