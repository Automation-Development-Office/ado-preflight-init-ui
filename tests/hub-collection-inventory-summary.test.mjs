import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeHubCollectionInventory } from '../src/hubCollectionInventorySummary.mjs';
import {
  HUB_ADO_REQUIRED_COLLECTION_DEPS,
  HUB_ADO_REQUIRED_CONSTRAINTS
} from '../src/hubPreflightCollections.mjs';

const required = [...HUB_ADO_REQUIRED_COLLECTION_DEPS];

/** Versions that satisfy HUB_ADO_REQUIRED_CONSTRAINTS floors. */
const SATISFYING = Object.freeze({
  'amazon.aws': ['8.0.0'],
  'ansible.posix': ['1.5.0'],
  'community.crypto': ['2.0.0'],
  'community.general': ['8.0.0'],
  'community.grafana': ['1.5.0'],
  'middleware_automation.keycloak': ['3.2.0'],
  'middleware_automation.common': ['2.0.0'],
  'freeipa.ansible_freeipa': ['1.0.0'],
  'infra.aap_configuration': ['4.6.0'],
  'infra.aap_utilities': ['3.5.0'],
  'infra.controller_configuration': ['2.9.0'],
  'infra.rhacs_configuration': ['2.0.0'],
  'kubernetes.core': ['3.0.0']
});

function inventoryOk(omit = []) {
  const skip = new Set(omit);
  const collections = {};
  for (const name of required) {
    if (skip.has(name)) continue;
    collections[name] = SATISFYING[name] || ['99.0.0'];
  }
  return { status: 'ok', collections, fingerprint: 'fp' };
}

test('loading shows checking feedback', () => {
  const summary = summarizeHubCollectionInventory({ busy: true });
  assert.equal(summary.kind, 'loading');
  assert.match(summary.headline, /Checking installed collections/i);
});

test('idle when inventory unchecked', () => {
  const summary = summarizeHubCollectionInventory({
    inventory: { status: 'unchecked', collections: {} }
  });
  assert.equal(summary.kind, 'idle');
  assert.equal(summary.headline, '');
});

test('successful inventory summarizes installed vs required', () => {
  const summary = summarizeHubCollectionInventory({
    inventory: inventoryOk(['amazon.aws', 'kubernetes.core'])
  });
  assert.equal(summary.kind, 'ok');
  assert.match(summary.headline, /11 of 13 required collections already installed/i);
  assert.ok(summary.missing.includes('amazon.aws'));
  assert.ok(summary.missing.includes('kubernetes.core'));
  assert.equal(summary.installedRows.length, 11);
  assert.ok(HUB_ADO_REQUIRED_CONSTRAINTS['amazon.aws']);
});

test('empty inventory reports none installed', () => {
  const summary = summarizeHubCollectionInventory({
    inventory: { status: 'ok', collections: {} }
  });
  assert.equal(summary.kind, 'ok');
  assert.match(summary.headline, /None of the 13 required collections/i);
  assert.equal(summary.missing.length, 13);
});

test('auth or connectivity failure is actionable and not missing', () => {
  const summary = summarizeHubCollectionInventory({
    inventory: {
      status: 'unavailable',
      collections: {},
      error: 'HTTP 401 via oauth-bearer'
    }
  });
  assert.equal(summary.kind, 'error');
  assert.match(summary.headline, /Could not check installed collections/i);
  assert.match(summary.detail, /unknown/i);
  assert.match(summary.detail, /not reported as missing/i);
  assert.match(summary.error, /401/);
  assert.equal(summary.missing.length, 0);
});

test('does not invent missing when inventory is unchecked', () => {
  const summary = summarizeHubCollectionInventory({
    inventory: { status: 'unchecked' }
  });
  assert.equal(summary.kind, 'idle');
  assert.deepEqual(summary.missing, []);
});

test('all required installed produces all-installed headline', () => {
  const summary = summarizeHubCollectionInventory({ inventory: inventoryOk() });
  assert.equal(summary.kind, 'ok');
  assert.match(summary.headline, /All 13 required collections are already installed/i);
  assert.equal(summary.missing.length, 0);
});
