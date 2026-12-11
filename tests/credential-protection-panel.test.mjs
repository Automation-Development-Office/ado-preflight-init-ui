/**
 * CredentialProtectionPanel copy and state contracts (no browser).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CP_BOUND_HELP,
  CP_CHANGE_HELP,
  CP_MISMATCH_WARNING,
  CP_SETUP_TOKEN_HELP
} from '../src/credentialProtectionCopy.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('panel exports human-readable protection copy', () => {
  assert.match(CP_SETUP_TOKEN_HELP, /preflight-admin\.mjs setup-token/);
  assert.match(CP_BOUND_HELP, /does not change credential protection/i);
  assert.match(CP_MISMATCH_WARNING, /edited after credential protection/i);
  assert.match(CP_CHANGE_HELP, /does not re-encrypt/i);
});

test('App.jsx mounts CredentialProtectionPanel under Vault password', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
  assert.match(src, /import \{ CredentialProtectionPanel \}/);
  assert.match(src, /<CredentialProtectionPanel/);
  assert.match(src, /vaultEditedSinceCredentialProtection/);
});

test('isolated UI harness exists for Step 1 panel states', () => {
  const harness = path.join(ROOT, 'scripts/credential-protection-ui-harness.html');
  assert.ok(fs.existsSync(harness));
  const html = fs.readFileSync(harness, 'utf8');
  assert.match(html, /Not activated/);
  assert.match(html, /Active/);
  assert.match(html, /Change protection password/);
  assert.match(html, /data-state="mismatch"/);
});
