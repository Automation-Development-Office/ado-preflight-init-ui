import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalExecutionPayload,
  bootstrapExecutionFingerprintDigest,
  publicFingerprintDigestFromRecord
} from '../src/bootstrapConfigIdentity.mjs';
import {
  createExecutionIdentityService,
  isValidGenerationIdentity
} from '../src/executionIdentity.mjs';
import { sha256Hex } from '../src/runPlan.mjs';

const form = {
  environment: 'dev',
  aap: { enabled: false, vault_password: 'vault-secret' },
  git: { token: 'glpat-secret' },
  openshift: {
    token: 'sha256~secret',
    oauth_rhbk: { realm: 'rhdev', verify_ssl: true, ca_pem: 'ca-one' }
  }
};

test('HMAC identity is keyed, stable for the same process key, and never equals the public digest', () => {
  const a = createExecutionIdentityService({ key: Buffer.alloc(32, 1) });
  const b = createExecutionIdentityService({ key: Buffer.alloc(32, 2) });
  const first = a.identityFor(form);
  assert.equal(first, a.identityFor(form));
  assert.notEqual(first, b.identityFor(form));
  assert.equal(isValidGenerationIdentity(first), true);
  assert.notEqual(first, bootstrapExecutionFingerprintDigest(form));
  assert.notEqual(first, sha256Hex(canonicalExecutionPayload(form)));
  assert.doesNotMatch(first, /vault-secret|glpat-secret|sha256~secret|ca-one/);
  assert.equal(a.identitiesMatch(first, a.identityFor(form)), true);
  assert.equal(a.identitiesMatch(first, b.identityFor(form)), false);
});

test('legacy unkeyed secret-derived hashes are not returned as public identity', () => {
  const legacy = sha256Hex(canonicalExecutionPayload(form));
  assert.equal(
    publicFingerprintDigestFromRecord({ fingerprintDigest: legacy }),
    null
  );
  assert.equal(
    publicFingerprintDigestFromRecord({
      fingerprintKind: 'structural-v1',
      fingerprintDigest: bootstrapExecutionFingerprintDigest(form)
    }),
    bootstrapExecutionFingerprintDigest(form)
  );
});
