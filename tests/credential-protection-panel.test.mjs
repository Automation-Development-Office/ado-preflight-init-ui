/**
 * CredentialProtectionPanel — Install OpenShift Quick Action placement contracts.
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
  CP_PROTECT_TITLE,
  CP_SECTION_TITLE,
  CP_SETUP_TOKEN_HELP
} from '../src/credentialProtectionCopy.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');

test('panel exports Install OpenShift Installation Security copy', () => {
  assert.equal(CP_SECTION_TITLE, 'Installation Security');
  assert.match(CP_PROTECT_TITLE, /Protect generated cluster credentials/i);
  assert.match(CP_SETUP_TOKEN_HELP, /preflight-admin\.mjs setup-token/);
  assert.match(CP_BOUND_HELP, /does not change credential protection/i);
  assert.match(CP_MISMATCH_WARNING, /edited after credential protection/i);
  assert.match(CP_CHANGE_HELP, /does not re-encrypt/i);
});

test('CredentialProtectionPanel is not mounted in Step 1 Automation Security', () => {
  // Vault password FormGroup must not embed the panel.
  assert.doesNotMatch(
    APP,
    /placeholder="Required password"[\s\S]{0,1200}<CredentialProtectionPanel/
  );
  const vaultSection = APP.indexOf("labelWithHelp(\n                            'Vault password'");
  assert.ok(vaultSection > 0);
  const nextSecurityBlock = APP.indexOf('TLS / Certificate Verification', vaultSection);
  const slice = APP.slice(vaultSection, nextSecurityBlock > 0 ? nextSecurityBlock : vaultSection + 2500);
  assert.doesNotMatch(slice, /CredentialProtectionPanel/);
});

test('CredentialProtectionPanel mounts only in Install OpenShift Quick Action (workspace)', () => {
  assert.match(APP, /import \{ CredentialProtectionPanel \}/);
  assert.match(APP, /\{workspace && \(\s*<CredentialProtectionPanel/);
  // OpenShift Tools (workspace false) must not show the panel outside the workspace gate.
  assert.match(APP, /renderAgentInstallerConfig\(\{ workspace: true \}\)/);
});

test('panel distinguishes corrupt vs storage-unavailable', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/CredentialProtectionPanel.jsx'), 'utf8');
  assert.match(src, /storage-unavailable/);
  assert.match(src, /PREFLIGHT_AUTH_DIR/);
  assert.match(src, /Not configured/);
  assert.match(src, /Configure credential protection/);
  assert.doesNotMatch(src, /body\.state \|\| 'corrupt'/);
});

test('isolated UI harness documents Install OpenShift placement', () => {
  const harness = path.join(ROOT, 'scripts/credential-protection-ui-harness.html');
  assert.ok(fs.existsSync(harness));
  const html = fs.readFileSync(harness, 'utf8');
  assert.match(html, /Installation Security|Install OpenShift/i);
});
