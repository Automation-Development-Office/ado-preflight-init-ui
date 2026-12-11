/**
 * Helpers for tests that need credential protection active (C2).
 * Synthetic passwords only.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SYNTH_VAULT_PASSWORD = 'synth-vault-passphrase-99';

/**
 * Issue a setup token via CLI against PREFLIGHT_AUTH_DIR, then bind over HTTP.
 */
export async function activateCredentialProtection(baseUrl, {
  password = SYNTH_VAULT_PASSWORD,
  authDir,
  env = process.env
} = {}) {
  if (!authDir) {
    throw new Error('activateCredentialProtection requires authDir (PREFLIGHT_AUTH_DIR)');
  }
  const cli = spawnSync(process.execPath, ['scripts/preflight-admin.mjs', 'setup-token'], {
    cwd: ROOT,
    env: { ...env, PREFLIGHT_AUTH_DIR: authDir },
    encoding: 'utf8'
  });
  if (cli.status !== 0) {
    throw new Error(`setup-token failed: ${cli.stderr || cli.stdout}`);
  }
  const setupToken = cli.stdout.trim();
  const res = await fetch(`${baseUrl}/api/credential-protection/bind`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: baseUrl,
      Host: new URL(baseUrl).host
    },
    body: JSON.stringify({
      setupToken,
      password,
      confirmPassword: password
    })
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.ok) {
    throw new Error(`bind failed (${res.status}): ${JSON.stringify(body)}`);
  }
  return body;
}
