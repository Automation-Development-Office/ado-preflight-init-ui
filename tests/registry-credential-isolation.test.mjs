/**
 * P0-C2: Registry credential isolation + legacy import safeguards.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectSuspiciousRegistryPassword,
  evaluateRegistryCredentialAdmission,
  registryAuthenticationRequiredForExecution,
  registryCredentialAckFingerprint,
  registryCredentialInUse,
  resolveRegistryPassword,
  stripUnusedRegistryCredentialForExecution
} from '../src/aapSharedToken.mjs';

test('detects OAuth/Galaxy copied into registry password without exposing secrets', () => {
  const oauth = 'oauth-token-value-KEEP';
  const result = detectSuspiciousRegistryPassword({
    oauth_token: oauth,
    galaxy_hub_token: '',
    container_registry_credential: { password: oauth, username: '', host: 'hub.example' }
  });
  assert.equal(result.suspicious, true);
  assert.equal(result.reason, 'matches-oauth');
  assert.equal(JSON.stringify(result).includes(oauth), false, 'must not serialize the secret');
  assert.match(result.message, /matches the General OAuth token/);
});

test('detects Galaxy token copied into registry password', () => {
  const galaxy = 'galaxy-token-value-KEEP';
  const result = detectSuspiciousRegistryPassword({
    oauth_token: 'other',
    galaxy_hub_token: galaxy,
    container_registry_credential: { password: galaxy }
  });
  assert.equal(result.suspicious, true);
  assert.equal(result.reason, 'matches-galaxy');
  assert.equal(JSON.stringify(result).includes(galaxy), false);
});

test('unused registry secrets are stripped for execution', () => {
  const data = {
    aap: {
      hub_push_ee: false,
      oauth_token: 'oauth-token',
      container_registry_credential: {
        enabled: true,
        name: '',
        host: '',
        username: '',
        password: 'oauth-token'
      }
    }
  };
  assert.equal(registryCredentialInUse(data.aap), false);
  stripUnusedRegistryCredentialForExecution(data);
  assert.equal(data.aap.container_registry_credential.password, '');
});

test('suspicious in-use registry password is cleared unless acknowledged', () => {
  const oauth = 'oauth-token';
  const data = {
    aap: {
      hub_push_ee: true,
      oauth_token: oauth,
      container_registry_credential: {
        enabled: true,
        name: 'DEV-EE',
        host: 'hub.example',
        username: 'admin',
        password: oauth
      }
    }
  };
  assert.equal(registryCredentialInUse(data.aap), true);
  stripUnusedRegistryCredentialForExecution(data, { allowSuspicious: false });
  assert.equal(data.aap.container_registry_credential.password, '');

  data.aap.container_registry_credential.password = oauth;
  stripUnusedRegistryCredentialForExecution(data, { allowSuspicious: true });
  assert.equal(data.aap.container_registry_credential.password, oauth);
});

test('registry password never falls back to OAuth', () => {
  assert.equal(
    resolveRegistryPassword({
      oauth_token: 'oauth',
      galaxy_hub_token: 'galaxy',
      admin_password: 'admin-pass',
      container_registry_credential: { password: '' }
    }),
    'admin-pass'
  );
  assert.equal(
    resolveRegistryPassword({
      oauth_token: 'oauth',
      admin_password: '',
      container_registry_credential: { password: '' }
    }),
    ''
  );
});

test('admission blocks Hub EE when ambiguous unless fingerprint-bound ack', () => {
  const oauth = 'oauth-token-KEEP';
  const aap = {
    hub_push_ee: true,
    oauth_token: oauth,
    container_registry_credential: {
      enabled: true,
      name: 'DEV-EE',
      host: 'hub.example',
      username: 'admin',
      password: oauth
    }
  };
  assert.equal(registryAuthenticationRequiredForExecution(aap), true);
  const blocked = evaluateRegistryCredentialAdmission(aap);
  assert.equal(blocked.block, true);
  assert.equal(blocked.code, 'registry-credential-ambiguous');
  assert.equal(JSON.stringify(blocked).includes(oauth), false);

  const fp = registryCredentialAckFingerprint(aap);
  const stale = evaluateRegistryCredentialAdmission(aap, {
    acknowledged: true,
    ackFingerprint: 'wrong'
  });
  assert.equal(stale.block, true);

  const ok = evaluateRegistryCredentialAdmission(aap, {
    acknowledged: true,
    ackFingerprint: fp
  });
  assert.equal(ok.block, false);

  // Changing the password invalidates the prior fingerprint.
  aap.container_registry_credential.password = `${oauth}-changed`;
  const changed = evaluateRegistryCredentialAdmission(aap, {
    acknowledged: true,
    ackFingerprint: fp
  });
  assert.equal(changed.block, false); // no longer matches oauth → not suspicious
});

test('unused ambiguous registry leftover does not require admission block', () => {
  const oauth = 'oauth-token';
  const aap = {
    hub_push_ee: false,
    oauth_token: oauth,
    container_registry_credential: {
      enabled: true,
      name: '',
      host: '',
      password: oauth
    }
  };
  assert.equal(registryAuthenticationRequiredForExecution(aap), false);
  const result = evaluateRegistryCredentialAdmission(aap);
  assert.equal(result.block, false);
  assert.equal(result.suspicious, true);
});
