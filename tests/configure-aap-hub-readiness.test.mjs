import test from 'node:test';
import assert from 'node:assert/strict';
import {
  configureAapHubHostnameResolved,
  evaluateConfigureAapHubReadiness,
  selectedConfigureAapHubOperations
} from '../src/configureAapHubReadiness.mjs';

function baseAap(overrides = {}) {
  return {
    enabled: true,
    hostname: 'https://aap.example.com',
    organization: 'DEV',
    oauth_token: 'oauth-token-value',
    admin_password: '',
    hub_hostname: '',
    hub_publish_ado_collection: false,
    hub_publish_preflight_collections: false,
    hub_push_ee: false,
    hub_ee_source_image: 'docker-archive:/opt/ado-ee/ado-ee.docker.tar',
    galaxy_setup_enabled: false,
    galaxy_hub_token: '',
    ...overrides
  };
}

function form(aapOverrides = {}) {
  return { aap: baseAap(aapOverrides) };
}

test('no Hub operation selected → not applicable, ready, no missing', () => {
  const result = evaluateConfigureAapHubReadiness(form());
  assert.equal(result.applicable, false);
  assert.equal(result.ready, true);
  assert.deepEqual(result.missing, []);
  assert.equal(selectedConfigureAapHubOperations(form().aap).any, false);
});

test('collection publish ready when General hostname/org/OAuth set (Hub host inherited)', () => {
  const result = evaluateConfigureAapHubReadiness(form({
    hub_publish_ado_collection: true
  }));
  assert.equal(result.applicable, true);
  assert.equal(result.ready, true);
  assert.deepEqual(result.missing, []);
  assert.equal(result.hubHostname.source, 'general');
  assert.equal(result.hubHostname.hostname, 'aap.example.com');
});

test('collection publish incomplete when hostname and auth missing', () => {
  const result = evaluateConfigureAapHubReadiness(form({
    hostname: '',
    organization: '',
    oauth_token: '',
    hub_publish_ado_collection: true
  }));
  assert.equal(result.applicable, true);
  assert.equal(result.ready, false);
  const labels = result.missing.map((m) => m.label);
  assert.ok(labels.includes('AAP Hostname URL'));
  assert.ok(labels.includes('Organization Name'));
  assert.ok(labels.includes('Admin password or OAuth token'));
  assert.ok(labels.includes('Hub hostname'));
  assert.ok(result.missing.every((m) => m.tab === 'general' || m.tab === 'hub'));
});

test('admin password satisfies Configure AAP Hub auth without OAuth', () => {
  const result = evaluateConfigureAapHubReadiness(form({
    oauth_token: '',
    admin_password: 'admin-secret',
    hub_publish_preflight_collections: true
  }));
  assert.equal(result.ready, true);
  assert.deepEqual(result.missing, []);
});

test('Galaxy token is not required for Hub publish when OAuth is set', () => {
  const result = evaluateConfigureAapHubReadiness(form({
    hub_publish_ado_collection: true,
    galaxy_hub_token: '',
    galaxy_setup_enabled: false
  }));
  assert.equal(result.ready, true);
  assert.equal(result.missing.some((m) => /galaxy/i.test(m.label)), false);
});

test('EE push ready with inherited Hub host, source image, and admin credentials', () => {
  const result = evaluateConfigureAapHubReadiness(form({
    hub_push_ee: true,
    admin_password: 'admin-secret'
  }));
  assert.equal(result.applicable, true);
  assert.equal(result.ready, true);
});

test('EE push incomplete when administrator credentials unavailable for registry auth', () => {
  const result = evaluateConfigureAapHubReadiness(form({
    hub_push_ee: true,
    admin_password: ''
  }));
  assert.equal(result.ready, false);
  assert.ok(result.missing.some((m) => /container registry authentication/i.test(m.label)));
});

test('EE push incomplete when source image missing', () => {
  const result = evaluateConfigureAapHubReadiness(form({
    hub_push_ee: true,
    admin_password: 'admin-secret',
    hub_ee_source_image: ''
  }));
  assert.equal(result.ready, false);
  assert.ok(result.missing.some((m) => m.label === 'Hub EE source image'));
  assert.equal(
    result.missing.find((m) => m.label === 'Hub EE source image')?.hubSubTab,
    'execution_environment'
  );
});

test('explicit Hub hostname resolves without General when set', () => {
  const resolved = configureAapHubHostnameResolved({
    hostname: '',
    hub_hostname: 'https://hub.other.example'
  });
  assert.equal(resolved.source, 'hub');
  assert.equal(resolved.hostname, 'hub.other.example');
});
