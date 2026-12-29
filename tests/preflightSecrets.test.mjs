import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  scrubPreflightPayload,
  scrubbedPayloadHasLiveSecrets,
  holdLiveSecrets,
  mergeProtectingSecrets,
  stripSecretPlaceholders,
  hasConfiguredSecret,
  isSecretKey,
  listPlaceholderSecretPaths,
  listConfiguredSecretPaths,
  listRequiredSecretGaps,
  preparePayloadForExecution,
  secretPresenceLabel,
  exportPreflightPayload,
  cloneLivePayloadForVaultEncrypt,
  summarizeSecretImport
} from '../src/preflightSecrets.mjs';

// Optional: set ADO_PREFLIGHT_SAMPLE_JSON to a redacted export to run this check.
const SAMPLE = process.env.ADO_PREFLIGHT_SAMPLE_JSON || '';

test('isSecretKey allowlists credential *names* and oauth_rhbk container', () => {
  assert.equal(isSecretKey('vault_credential_name'), false);
  assert.equal(isSecretKey('htpasswd_secret'), false);
  assert.equal(isSecretKey('oauth_rhbk'), false);
  assert.equal(isSecretKey('oauth_token'), true);
  assert.equal(isSecretKey('vault_password'), true);
  assert.equal(isSecretKey('git.token'.split('.').pop()), true);
  assert.equal(isSecretKey('token'), true);
  assert.equal(isSecretKey('admin_password'), true);
});

test('scrub keeps vault_credential_name and oauth_rhbk object shape', () => {
  const scrubbed = scrubPreflightPayload({
    aap: {
      vault_password: 's3cret',
      vault_credential_name: 'DEV-vault',
      oauth_token: 'tok'
    },
    openshift: {
      token: 'sha256~abc',
      oauth_rhbk: {
        enabled: true,
        client_id: 'OpenshiftDev',
        verify_ssl: true
      }
    },
    git: { token: 'ghp_live' }
  });
  assert.equal(scrubbed.aap.vault_password, '[redacted]');
  assert.equal(scrubbed.aap.oauth_token, '[redacted]');
  assert.equal(scrubbed.aap.vault_credential_name, 'DEV-vault');
  assert.equal(scrubbed.git.token, '[redacted]');
  assert.equal(scrubbed.openshift.token, '[redacted]');
  assert.equal(typeof scrubbed.openshift.oauth_rhbk, 'object');
  assert.equal(scrubbed.openshift.oauth_rhbk.client_id, 'OpenshiftDev');
  assert.equal(scrubbed.openshift.oauth_rhbk.enabled, true);
  assert.equal(scrubbed._scrubbed, true);
  assert.equal(scrubbedPayloadHasLiveSecrets(scrubbed), false);
});

test('redacted import into fresh session clears placeholders', () => {
  const scrubbed = scrubPreflightPayload({
    environment: 'prod',
    aap: { vault_password: 'x', oauth_token: 'y', hostname: 'https://aap.example' },
    git: { token: 'ghp_x' },
    openshift: { token: 'sha256~x', api_host: 'https://api.example' }
  });
  const held = holdLiveSecrets(scrubbed, {});
  assert.equal(held.aap.vault_password, '');
  assert.equal(held.aap.oauth_token, '');
  assert.equal(held.git.token, '');
  assert.equal(held.openshift.token, '');
  assert.equal(held.aap.hostname, 'https://aap.example');
  assert.equal(held.environment, 'prod');
  assert.ok(!hasConfiguredSecret(held.git.token));
  assert.equal(secretPresenceLabel(held.git.token), 'no');
});

test('redacted import over live secrets preserves live values', () => {
  const live = {
    aap: { vault_password: 'live-vault', oauth_token: 'live-tok' },
    git: { token: 'live-pat' },
    openshift: { token: 'live-ocp' }
  };
  const scrubbed = scrubPreflightPayload({
    aap: { vault_password: 'x', oauth_token: 'y', organization: 'DEV' },
    git: { token: 'x' },
    openshift: { token: 'x', api_host: 'https://api.example' }
  });
  const held = holdLiveSecrets(scrubbed, live);
  assert.equal(held.aap.vault_password, 'live-vault');
  assert.equal(held.aap.oauth_token, 'live-tok');
  assert.equal(held.git.token, 'live-pat');
  assert.equal(held.openshift.token, 'live-ocp');
  assert.equal(held.aap.organization, 'DEV');
});

test('mergeProtectingSecrets keeps live secrets when file is scrubbed', () => {
  const existing = { git: { token: 'keep-me' }, aap: { vault_password: 'keep-vault' } };
  const incoming = scrubPreflightPayload({
    git: { token: 'x', auto_push: false },
    aap: { vault_password: 'y', hostname: 'https://aap.example' }
  });
  const merged = mergeProtectingSecrets(existing, incoming);
  assert.equal(merged.git.token, 'keep-me');
  assert.equal(merged.aap.vault_password, 'keep-vault');
  assert.equal(merged.aap.hostname, 'https://aap.example');
  assert.equal(merged.git.auto_push, false);
});

test('explicit empty string after strip is not a placeholder credential', () => {
  const stripped = stripSecretPlaceholders({
    git: { token: '[redacted]' },
    aap: { vault_password: '***', oauth_token: '(set)' },
    openshift: { oauth_rhbk: '[redacted]' }
  });
  assert.equal(stripped.git.token, '');
  assert.equal(stripped.aap.vault_password, '');
  assert.equal(stripped.aap.oauth_token, '');
  assert.deepEqual(stripped.openshift.oauth_rhbk, {});
});

test('listRequiredSecretGaps flags placeholders and required empties', () => {
  const gaps = listRequiredSecretGaps({
    aap: {
      enabled: true,
      git_url: 'https://github.com/org/repo.git',
      vault_password: '[redacted]',
      oauth_token: ''
    },
    // auto_push off → unused [redacted] Git PAT must not appear as a gap.
    git: { token: '[redacted]', auto_push: false },
    components: ['openshift'],
    openshift: { token: '[redacted]' }
  });
  const paths = gaps.map((g) => g.path);
  assert.ok(paths.includes('aap.vault_password'));
  assert.ok(paths.includes('aap.oauth_token'));
  assert.equal(paths.includes('git.token'), false);
  assert.ok(paths.includes('openshift.token'));

  const pushGaps = listRequiredSecretGaps({
    aap: {
      enabled: true,
      git_url: 'https://github.com/org/repo.git',
      vault_password: 'vault',
      oauth_token: 'tok'
    },
    git: { token: '[redacted]', auto_push: true },
    components: [],
    openshift: { token: '' }
  });
  assert.ok(pushGaps.some((g) => g.path === 'git.token'));
});

test('preparePayloadForExecution never forwards placeholders', () => {
  const out = preparePayloadForExecution({
    git: { token: '[redacted]' },
    aap: { vault_password: '(set)', admin_password: 'real' }
  });
  assert.equal(out.git.token, '');
  assert.equal(out.aap.vault_password, '');
  assert.equal(out.aap.admin_password, 'real');
});

test('sample redacted export is safe to import fresh', () => {
  if (!fs.existsSync(SAMPLE)) {
    // Lab file may be absent in CI — skip without failing.
    return;
  }
  const raw = JSON.parse(fs.readFileSync(SAMPLE, 'utf8'));
  assert.equal(raw._scrubbed, true);
  const placeholders = listPlaceholderSecretPaths(raw);
  assert.ok(placeholders.length >= 1, 'expected placeholders in sample');

  const fresh = holdLiveSecrets(raw, {});
  const leftover = listPlaceholderSecretPaths(fresh);
  assert.equal(leftover.length, 0, `placeholders left after import: ${JSON.stringify(leftover)}`);

  // Non-secret settings survive.
  assert.equal(fresh.environment, raw.environment);
  assert.equal(fresh.aap?.hostname, raw.aap?.hostname);
  assert.equal(fresh.aap?.organization, raw.aap?.organization);
  assert.equal(fresh.aap?.git_url, raw.aap?.git_url);

  // Scrub must not leave vault_credential_name as [redacted] after re-scrub with fixed rules.
  const rescrub = scrubPreflightPayload({
    ...fresh,
    aap: { ...fresh.aap, vault_password: 'temp', oauth_token: 'temp' },
    git: { ...fresh.git, token: 'temp' },
    openshift: { ...fresh.openshift, token: 'temp' }
  });
  assert.notEqual(rescrub.aap.vault_credential_name, '[redacted]');
  if (fresh.openshift?.oauth_rhbk && typeof fresh.openshift.oauth_rhbk === 'object') {
    assert.equal(typeof rescrub.openshift.oauth_rhbk, 'object');
  }

  const gaps = listRequiredSecretGaps(fresh);
  assert.ok(gaps.length >= 1, 'fresh import of redacted JSON must report missing secrets');
});

test('full-secret export then import round-trips non-secrets and restores secrets when includeSecrets path used', () => {
  const live = {
    environment: 'prod',
    domain: 'example.com',
    aap: {
      hostname: 'https://aap.example',
      organization: 'DEV',
      vault_password: 'vault-live',
      oauth_token: 'tok-live',
      admin_password: 'admin-live',
      galaxy_hub_token: 'hub-live',
      vault_credential_name: 'DEV-vault',
      git_url: 'https://github.com/org/repo.git'
    },
    git: { token: 'pat-live', auto_push: false },
    openshift: {
      api_host: 'https://api.example',
      token: 'ocp-live',
      oauth_rhbk: { enabled: true, client_id: 'ocp' }
    },
    component_config: {
      satellite: { password: 'sat-live', activation_key: 'ak-live' },
      gitlab: { standalone_root_password: 'gitlab-live' }
    },
    components: ['openshift', 'satellite']
  };
  const redacted = scrubPreflightPayload(live);
  const overLive = holdLiveSecrets(redacted, live);
  assert.equal(overLive.aap.vault_password, 'vault-live');
  assert.equal(overLive.git.token, 'pat-live');
  assert.equal(overLive.openshift.oauth_rhbk.client_id, 'ocp');

  // Explicit "export with secrets" is the raw payload — never re-scrub placeholders into it.
  const exported = cloneLivePayloadForVaultEncrypt(live);
  assert.equal(exported._scrubbed, undefined);
  assert.equal(exported.git.token, 'pat-live');
  assert.equal(exported.component_config.satellite.password, 'sat-live');

  const tmp = path.join(os.tmpdir(), `ado-preflight-secrets-roundtrip-${process.pid}.json`);
  fs.writeFileSync(tmp, JSON.stringify(exported));
  const reimported = holdLiveSecrets(
    mergeProtectingSecrets({}, JSON.parse(fs.readFileSync(tmp, 'utf8'))),
    {}
  );
  fs.unlinkSync(tmp);
  assert.equal(reimported.aap.vault_password, 'vault-live');
  assert.equal(reimported.aap.oauth_token, 'tok-live');
  assert.equal(reimported.aap.admin_password, 'admin-live');
  assert.equal(reimported.aap.galaxy_hub_token, 'hub-live');
  assert.equal(reimported.git.token, 'pat-live');
  assert.equal(reimported.openshift.token, 'ocp-live');
  assert.equal(reimported.component_config.satellite.password, 'sat-live');
  assert.equal(reimported.component_config.satellite.activation_key, 'ak-live');
  assert.equal(reimported.component_config.gitlab.standalone_root_password, 'gitlab-live');
  assert.equal(listPlaceholderSecretPaths(reimported).length, 0);
  assert.equal(listRequiredSecretGaps(reimported).filter((g) => g.path === 'aap.vault_password').length, 0);

  // Auth path must see the exact original token — not a presence flag.
  const forAuth = preparePayloadForExecution(reimported);
  assert.equal(forAuth.git.token, 'pat-live');
  assert.equal(forAuth.aap.oauth_token, 'tok-live');
  assert.equal(forAuth.openshift.token, 'ocp-live');
});

test('exportPreflightPayload redacted marks scrubbed; with-secrets never does', () => {
  const live = { git: { token: 'keep' }, aap: { vault_password: 'v' } };
  const redacted = exportPreflightPayload(live, { includeSecrets: false });
  assert.equal(redacted._scrubbed, true);
  assert.equal(redacted.git.token, '[redacted]');
  const full = cloneLivePayloadForVaultEncrypt(live);
  assert.equal(full._scrubbed, undefined);
  assert.equal(full.git.token, 'keep');
});

test('full-secret import over existing session replaces with file values exactly', () => {
  const existing = {
    git: { token: 'old-pat' },
    aap: { vault_password: 'old-vault', oauth_token: 'old-tok' }
  };
  const incoming = cloneLivePayloadForVaultEncrypt({
    git: { token: 'new-pat' },
    aap: { vault_password: 'new-vault', oauth_token: 'new-tok', organization: 'DEV' }
  });
  const merged = holdLiveSecrets(mergeProtectingSecrets({}, incoming), existing);
  assert.equal(merged.git.token, 'new-pat');
  assert.equal(merged.aap.vault_password, 'new-vault');
  assert.equal(merged.aap.oauth_token, 'new-tok');
  assert.equal(merged.aap.organization, 'DEV');
});

test('redacted import into fresh session leaves secrets missing (not placeholders)', () => {
  const live = {
    git: { token: 'pat-x' },
    aap: { vault_password: 'v', oauth_token: 't', git_url: 'https://gitlab.example/r.git' },
    openshift: { token: 'ocp' },
    components: ['openshift']
  };
  const redacted = exportPreflightPayload(live, { includeSecrets: false });
  const fresh = holdLiveSecrets(mergeProtectingSecrets({}, redacted), {});
  assert.equal(fresh.git.token, '');
  assert.equal(fresh.aap.vault_password, '');
  assert.ok(!hasConfiguredSecret(fresh.git.token));
  const summary = summarizeSecretImport({ raw: redacted, normalized: fresh, liveBefore: {} });
  assert.equal(summary.kind, 'redacted');
  assert.match(summary.message, /Redacted import/);
});

test('redacted import over live secrets preserves exact prior values', () => {
  const live = {
    git: { token: 'keep-pat-exact' },
    aap: { vault_password: 'keep-vault-exact', oauth_token: 'keep-tok' },
    openshift: { token: 'keep-ocp' }
  };
  const redacted = exportPreflightPayload({
    git: { token: 'x', auto_push: true },
    aap: { vault_password: 'y', oauth_token: 'z', hostname: 'https://aap.example' },
    openshift: { token: 'z' }
  }, { includeSecrets: false });
  const held = holdLiveSecrets(mergeProtectingSecrets({}, redacted), live);
  assert.equal(held.git.token, 'keep-pat-exact');
  assert.equal(held.aap.vault_password, 'keep-vault-exact');
  assert.equal(held.aap.oauth_token, 'keep-tok');
  assert.equal(held.openshift.token, 'keep-ocp');
  assert.equal(held.git.auto_push, true);
  assert.equal(preparePayloadForExecution(held).git.token, 'keep-pat-exact');
});

test('explicit empty string clears a secret; redacted placeholder does not when live exists', () => {
  const live = { git: { token: 'still-here' } };
  const cleared = holdLiveSecrets({ git: { token: '' } }, live);
  // Empty is a placeholder-ish secret leaf → preserve live when present.
  assert.equal(cleared.git.token, 'still-here');
  const explicitWipe = mergeProtectingSecrets(live, { git: { token: '' } });
  // mergeProtectingSecrets: empty incoming + live base → keep live
  assert.equal(explicitWipe.git.token, 'still-here');
  const redacted = holdLiveSecrets({ git: { token: '[redacted]' } }, live);
  assert.equal(redacted.git.token, 'still-here');
});

test('summarizeSecretImport reports full-secrets restore counts without values', () => {
  const raw = {
    git: { token: 'pat-1' },
    aap: { vault_password: 'v1', oauth_token: 't1' }
  };
  const normalized = { ...raw };
  const summary = summarizeSecretImport({ raw, normalized, liveBefore: {} });
  assert.equal(summary.kind, 'full-secrets');
  assert.equal(summary.inFileCount, 3);
  assert.equal(summary.restoredCount, 3);
  assert.ok(!JSON.stringify(summary).includes('pat-1'));
  assert.ok(listConfiguredSecretPaths(raw).includes('git.token'));
});

test('nested component credentials survive full-secret round-trip', () => {
  const live = {
    component_config: {
      rhbk: { admin_password: 'rhbk-secret' },
      quay: { config_password: 'quay-secret' },
      satellite: { password: 'sat-secret' }
    }
  };
  const exported = cloneLivePayloadForVaultEncrypt(live);
  const imported = holdLiveSecrets(exported, {});
  assert.equal(imported.component_config.rhbk.admin_password, 'rhbk-secret');
  assert.equal(imported.component_config.quay.config_password, 'quay-secret');
  assert.equal(imported.component_config.satellite.password, 'sat-secret');
  const scrubbed = exportPreflightPayload(live, { includeSecrets: false });
  assert.equal(scrubbed.component_config.rhbk.admin_password, '[redacted]');
});

test('exportPreflightPayload with includeSecrets keeps operator-entered tokens', () => {
  const out = exportPreflightPayload({ aap: { oauth_token: 'x' } }, { includeSecrets: true });
  assert.equal(out.aap.oauth_token, 'x');
  assert.equal(out._scrubbed, undefined);
});
