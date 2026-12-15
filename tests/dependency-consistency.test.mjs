/**
 * Packaging consistency: Preflight Hub list, resolved manifest, install scripts, pins.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PREFLIGHT_HUB_COLLECTION_OPTIONS,
  HUB_ADO_REQUIRED_COLLECTION_DEPS,
  ensureHubPublishRequiredNames,
  hubPreflightSelectionDependencyWarning
} from '../src/hubPreflightCollections.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('Hub selectable list includes Keycloak + common and is not hard-coded to 25', () => {
  assert.ok(PREFLIGHT_HUB_COLLECTION_OPTIONS.includes('middleware_automation.keycloak'));
  assert.ok(PREFLIGHT_HUB_COLLECTION_OPTIONS.includes('middleware_automation.common'));
  assert.ok(PREFLIGHT_HUB_COLLECTION_OPTIONS.length >= 27);
  assert.notEqual(PREFLIGHT_HUB_COLLECTION_OPTIONS.length, 25);
});

test('Hub selection warning stays quiet without inventory (no false missing)', () => {
  assert.equal(hubPreflightSelectionDependencyWarning(['community.crypto']), '');
  assert.equal(hubPreflightSelectionDependencyWarning([...HUB_ADO_REQUIRED_COLLECTION_DEPS]), '');
});

test('Hub selection warning reports confirmed missing only when inventory is empty', () => {
  const warn = hubPreflightSelectionDependencyWarning(
    ['middleware_automation.keycloak', 'middleware_automation.common'],
    {
      inventory: { status: 'ok', collections: {} },
      requirements: Object.fromEntries(
        HUB_ADO_REQUIRED_COLLECTION_DEPS.map((name) => [name, '>=0.0.0'])
      )
    }
  );
  assert.match(warn, /Missing from Hub/);
  assert.match(warn, /amazon\.aws/);
  assert.doesNotMatch(warn, /Incomplete dependency set/);
});

test('ensureHubPublishRequiredNames always keeps Keycloak deps when selection non-empty', () => {
  const next = ensureHubPublishRequiredNames(['amazon.aws']);
  assert.ok(next.includes('community.crypto'));
  assert.ok(next.includes('middleware_automation.keycloak'));
  assert.ok(next.includes('middleware_automation.common'));
  assert.deepEqual(ensureHubPublishRequiredNames([]), []);
});

test('resolved-dependencies.json matches Hub selectables and on-disk tarballs', () => {
  const resolved = JSON.parse(
    readFileSync(path.join(root, 'collections/resolved-dependencies.json'), 'utf8')
  );
  assert.equal(resolved.ansible_core_baseline, '>=2.18.0');
  const names = new Set((resolved.collections || []).map((c) => c.name));
  for (const name of PREFLIGHT_HUB_COLLECTION_OPTIONS) {
    assert.ok(names.has(name), name);
  }
  for (const name of HUB_ADO_REQUIRED_COLLECTION_DEPS) {
    assert.ok(names.has(name), `ado required ${name}`);
  }
  const keycloak = resolved.collections.find((c) => c.name === 'middleware_automation.keycloak');
  const common = resolved.collections.find((c) => c.name === 'middleware_automation.common');
  assert.equal(keycloak.version, '3.2.0');
  assert.equal(common.version, '2.0.0');
  assert.ok(existsSync(path.join(root, 'collections', keycloak.filename)));
  assert.ok(existsSync(path.join(root, 'collections', common.filename)));
});

test('server.js and install-collections-local.sh install Keycloak deps as required', () => {
  const server = readFileSync(path.join(root, 'server.js'), 'utf8');
  const local = readFileSync(path.join(root, 'scripts/install-collections-local.sh'), 'utf8');
  assert.match(server, /middleware_automation-keycloak 1/);
  assert.match(server, /middleware_automation-common 1/);
  assert.match(local, /middleware_automation-keycloak 1/);
  assert.match(local, /middleware_automation-common 1/);
});
