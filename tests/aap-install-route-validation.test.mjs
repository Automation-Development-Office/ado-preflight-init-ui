import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hostnameFromRouteValue,
  normalizeAppsDomain,
  validateAapRouteHostnameAgainstAppsDomain
} from '../src/aapInstallRouteValidation.mjs';

test('normalize apps domain strips scheme and dots', () => {
  assert.equal(normalizeAppsDomain('https://apps.dev.example.com/'), 'apps.dev.example.com');
});

test('hostname from URL', () => {
  assert.equal(
    hostnameFromRouteValue('https://aap.apps.dev.example.com/'),
    'aap.apps.dev.example.com'
  );
});

test('hostname belonging to apps domain is ok', () => {
  const r = validateAapRouteHostnameAgainstAppsDomain({
    hostname: 'aap.apps.dev.example.com',
    appsDomain: 'apps.dev.example.com',
    apiHost: 'https://api.dev.example.com:6443'
  });
  assert.equal(r.ok, true);
  assert.equal(r.blockers.length, 0);
});

test('hostname outside apps domain is blocked', () => {
  const r = validateAapRouteHostnameAgainstAppsDomain({
    hostname: 'aap.apps.cluster.example.com',
    appsDomain: 'apps.dev.example.com',
    apiHost: 'https://api.dev.example.com:6443'
  });
  assert.equal(r.ok, false);
  assert.ok(r.blockers.some((b) => /does not belong/i.test(b)));
});

test('apps domain mismatched to API host is blocked', () => {
  const r = validateAapRouteHostnameAgainstAppsDomain({
    hostname: 'aap.apps.cluster.example.com',
    appsDomain: 'apps.cluster.example.com',
    apiHost: 'https://api.dev.example.com:6443'
  });
  assert.equal(r.ok, false);
  assert.ok(r.blockers.some((b) => /does not match OpenShift API host/i.test(b)));
});

test('empty hostname warns but does not block', () => {
  const r = validateAapRouteHostnameAgainstAppsDomain({
    hostname: '',
    appsDomain: 'apps.dev.example.com'
  });
  assert.equal(r.ok, true);
  assert.ok(r.warnings.length > 0);
});
