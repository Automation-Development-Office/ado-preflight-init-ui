/**
 * A private key pasted into an SSH public key field must be an error on Review & Validate
 * (Step 5), not a late Bootstrap failure at "Commit generated files" (credential gate).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { sshPublicKeyProblem, sshPublicKeyMessage } from '../src/sshPublicKey.mjs';
import { componentReadiness, componentRequirementMessages } from '../src/componentReadiness.mjs';
import { validateSelfService } from '../src/openshiftVirtSelfService.mjs';
import { resolveFieldMeta } from '../src/fieldFocus.mjs';

// Not a real key: a block shaped like one, built here so no key material is committed.
const FAKE_PRIVATE = ['-----BEGIN OPENSSH PRIVATE KEY-----', 'AAAA'.repeat(20), '-----END OPENSSH PRIVATE KEY-----'].join('\n');
const PUBLIC = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleExampleExampleExampleExample user@host';

test('classifies empty, public, private and malformed values', () => {
  assert.equal(sshPublicKeyProblem(''), '');
  assert.equal(sshPublicKeyProblem(undefined), '');
  assert.equal(sshPublicKeyProblem(PUBLIC), '');
  assert.equal(sshPublicKeyProblem(`${PUBLIC}\n${PUBLIC}`), '');
  assert.equal(sshPublicKeyProblem(FAKE_PRIVATE), 'private');
  assert.equal(sshPublicKeyProblem('-----BEGIN RSA PRIVATE KEY-----\nabc'), 'private');
  assert.equal(sshPublicKeyProblem('hello world'), 'invalid');
  assert.equal(sshPublicKeyProblem(`${PUBLIC}\nnot a key`), 'invalid');
});

test('messages never echo the key', () => {
  for (const problem of ['private', 'invalid']) {
    assert.ok(!sshPublicKeyMessage(problem).includes('AAAA'.repeat(5)));
  }
});

const form = (key) => ({
  components: ['openshift_virt'],
  component_config: { openshift_virt: { ssh_public_key: key } }
});

test('Review flags a private key in the OpenShift Virt SSH public key', () => {
  const r = componentReadiness('openshift_virt', form(FAKE_PRIVATE), { selected: true });
  assert.equal(r.status, 'needs');
  assert.deepEqual(r.missing, ['SSH public key is a private key']);
  assert.equal(r.missingFields[0].path, 'component_config.openshift_virt.ssh_public_key');
  assert.ok(!JSON.stringify(r).includes('AAAAAAAA'));
});

test('a valid, empty or unset key does not change the unverified status', () => {
  for (const key of [PUBLIC, '', undefined]) {
    const r = componentReadiness('openshift_virt', form(key), { selected: true });
    assert.notEqual(r.status, 'needs');
  }
});

test('the private-key error reaches the Step 5 requirement list', () => {
  const msgs = componentRequirementMessages(form(FAKE_PRIVATE));
  assert.ok(msgs.includes('openshift_virt:SSH public key is a private key'));
  assert.deepEqual(componentRequirementMessages(form(PUBLIC)).filter((m) => m.startsWith('openshift_virt:')), []);
});

test('field focus gives a specific message and path', () => {
  const meta = resolveFieldMeta('openshift_virt', 'SSH public key is a private key');
  assert.equal(meta.path, 'component_config.openshift_virt.ssh_public_key');
  assert.match(meta.error, /private key/i);
});

test('Self Service refuses a private key as the default key', () => {
  const { errors } = validateSelfService({ enabled: true }, { ssh_public_key: FAKE_PRIVATE });
  assert.ok(errors.some((e) => /PRIVATE key/.test(e)));
});
