#!/usr/bin/env node
/**
 * Infrastructure administrator CLI for Preflight credential protection (C2)
 * and residual S3a setup-token issuance.
 *
 * Usage (inside the container or on the host with the same PREFLIGHT_AUTH_DIR):
 *   node scripts/preflight-admin.mjs setup-token
 *   node scripts/preflight-admin.mjs credential-protection-reset
 *   node scripts/preflight-admin.mjs credential-protection-adopt <installationId>
 *
 * Displays one-time setup tokens only on stdout. Never logs passwords.
 * Do not pass passwords as command-line arguments.
 *
 * Authority: anyone with exec/volume access to PREFLIGHT_AUTH_DIR can reset
 * protection and adopt historical installations. Protect that access. Reset and
 * adopt never delete installer kubeconfig / kubeadmin-password files.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createAuthStore,
  createSetupTokenManager,
  createCredentialProtectionStore,
  createCredentialProtectionService,
  resolveAuthRoot
} from '../src/auth/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function usage() {
  process.stderr.write(`Preflight admin CLI (credential protection)

Commands:
  setup-token
      Issue a single-use, short-lived token for credential-protection activation.
      Refused when protection is already bound or the store is corrupt.

  credential-protection-reset
      Infrastructure recovery: clear the protection hash, adoptions, and any
      outstanding setup token. Does NOT delete installation auth files.
      Does NOT auto-bind. A new setup-token + browser activation is required.
      After re-bind, historical installs still need credential-protection-adopt.

  credential-protection-adopt <installationId>
      Explicitly authorize a historical installation (created before bind) for
      future protected credential operations. Requires protection already bound.
      Does not modify cluster credentials or rewrite auth files.

Environment:
  PREFLIGHT_AUTH_DIR   Persistent auth/credential-protection directory
                       (default: <workRoot>/preflight-auth)

Examples:
  podman exec -it <preflight> node scripts/preflight-admin.mjs setup-token
  oc exec -it deploy/ado-preflight -- node scripts/preflight-admin.mjs setup-token
  podman exec -it <preflight> node scripts/preflight-admin.mjs credential-protection-reset
  podman exec -it <preflight> node scripts/preflight-admin.mjs \\
    credential-protection-adopt install-20261211-abc123
`);
}

function resolveRoots() {
  const workRoot = process.env.ADO_PREFLIGHT_WORK_ROOT || process.env.WORK_ROOT || '/workspace';
  const root = resolveAuthRoot(process.env, workRoot);
  return { workRoot, root };
}

async function setupToken() {
  const { workRoot, root } = resolveRoots();
  const authStore = createAuthStore({ env: process.env, workRoot, root });
  const cpStore = createCredentialProtectionStore({ env: process.env, workRoot, root });
  await authStore.ensureRoot();
  const manager = createSetupTokenManager(authStore, {
    assertIssuable: async () => {
      const state = await cpStore.getState();
      if (state.state === 'corrupt') {
        return { ok: false, code: 'credential-protection-corrupt' };
      }
      if (state.state === 'bound') {
        return { ok: false, code: 'already-bound' };
      }
      return { ok: true };
    }
  });
  const issued = await manager.issue();
  process.stdout.write(`${issued.token}\n`);
  process.stderr.write(
    `Setup token issued for credential-protection activation. Expires at ${issued.expiresAt} `
    + `(TTL ${issued.ttlSeconds}s).\n`
    + `Auth store: ${root}\n`
    + 'Paste this token once in Step 1 → Credential protection.\n'
    + 'Issuing another token invalidates this one.\n'
  );
}

async function credentialProtectionReset() {
  const { workRoot, root } = resolveRoots();
  const service = createCredentialProtectionService({
    env: process.env,
    workRoot,
    authRoot: root
  });
  const result = await service.resetInfrastructure();
  process.stdout.write('credential-protection-reset: ok\n');
  process.stderr.write(
    `${result.message}\n`
    + `Auth store: ${root}\n`
    + 'Next: node scripts/preflight-admin.mjs setup-token\n'
    + 'Then activate in Step 1. Historical auth files were NOT deleted.\n'
    + 'After re-bind, run credential-protection-adopt <installationId> for each historical install.\n'
  );
}

async function credentialProtectionAdopt(installationId) {
  const { workRoot, root } = resolveRoots();
  const service = createCredentialProtectionService({
    env: process.env,
    workRoot,
    authRoot: root
  });
  const result = await service.adoptInstallation(installationId);
  if (!result.ok) {
    const code = result.code || 'error';
    process.stderr.write(`credential-protection-adopt failed (${code}): ${service.publicError(code)}\n`);
    process.exit(2);
  }
  process.stdout.write(`adopted ${result.installationId}\n`);
  process.stderr.write(
    `Historical installation authorized for protected credential operations.\n`
    + `Adopted at ${result.adoptedAt} (method ${result.method}).\n`
    + `Auth store: ${root}\n`
    + 'Installer auth files on disk were not modified. Cluster credentials were not revoked.\n'
  );
}

async function main(argv) {
  const cmd = argv[2] || '';
  if (!cmd || cmd === '-h' || cmd === '--help') {
    usage();
    process.exit(cmd ? 0 : 1);
  }
  try {
    if (cmd === 'setup-token') {
      await setupToken();
      return;
    }
    if (cmd === 'credential-protection-reset') {
      await credentialProtectionReset();
      return;
    }
    if (cmd === 'credential-protection-adopt') {
      const id = argv[3] || '';
      if (!id) {
        process.stderr.write('Usage: credential-protection-adopt <installationId>\n');
        process.exit(1);
      }
      await credentialProtectionAdopt(id);
      return;
    }
    process.stderr.write(`Unknown command: ${cmd}\n\n`);
    usage();
    process.exit(1);
  } catch (err) {
    const code = err && err.code ? String(err.code) : 'error';
    process.stderr.write(`preflight-admin failed (${code}): ${err.message}\n`);
    process.exit(2);
  }
}

void main(process.argv);
void ROOT;
