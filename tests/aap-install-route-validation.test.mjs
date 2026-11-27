import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hostnameFromRouteValue,
  normalizeAppsDomain,
  validateAapRouteHostnameAgainstAppsDomain
} from '../src/aapInstallRouteValidation.mjs';

test('normalize apps domain strips scheme and dots', () => {
  assert.equal(normalizeAppsDomain('https://apps.ocp-dev.dev.rhlab/'), 'apps.ocp-dev.dev.rhlab');
});

test('hostname from URL', () => {
  assert.equal(
    hostnameFromRouteValue('https://aap-chad.apps.ocp-dev.dev.rhlab/'),
    'aap-chad.apps.ocp-dev.dev.rhlab'
  );
});

test('hostname belonging to apps domain is ok', () => {
  const r = validateAapRouteHostnameAgainstAppsDomain({
    hostname: 'aap-chad.apps.ocp-dev.dev.rhlab',
    appsDomain: 'apps.ocp-dev.dev.rhlab',
    apiHost: 'https://api.ocp-dev.dev.rhlab:6443'
  });
  assert.equal(r.ok, true);
  assert.equal(r.blockers.length, 0);
});

test('hostname outside apps domain is blocked', () => {
  const r = validateAapRouteHostnameAgainstAppsDomain({
    hostname: 'aap.apps.ocp.prod.rhlab',
    appsDomain: 'apps.ocp-dev.dev.rhlab',
    apiHost: 'https://api.ocp-dev.dev.rhlab:6443'
  });
  assert.equal(r.ok, false);
  assert.ok(r.blockers.some((b) => /does not belong/i.test(b)));
});

test('empty hostname warns but does not block', () => {
  const r = validateAapRouteHostnameAgainstAppsDomain({
    hostname: '',
    appsDomain: 'apps.ocp-dev.dev.rhlab'
  });
  assert.equal(r.ok, true);
  assert.ok(r.warnings.length > 0);
});
