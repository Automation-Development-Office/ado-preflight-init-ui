import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HUB_ADO_REQUIRED_COLLECTION_DEPS,
  HUB_ADO_REQUIRED_CONSTRAINTS,
  hubPreflightSelectionDependencyWarning
} from '../src/hubPreflightCollections.mjs';
import {
  HUB_DEP_STATUS,
  evaluateHubPreflightDependencySatisfaction,
  hubCollectionInventoryFingerprint
} from '../src/hubCollectionDependencySatisfaction.mjs';
import { versionSatisfiesConstraint } from '../src/collectionVersionConstraint.mjs';

const KEYCLOAK_COMMON = [
  'middleware_automation.keycloak',
  'middleware_automation.common'
];

function inventoryOk(byName) {
  return { status: 'ok', collections: byName };
}

test('versionSatisfiesConstraint handles >= floors', () => {
  assert.equal(versionSatisfiesConstraint('3.2.0', '>=2.0.0'), true);
  assert.equal(versionSatisfiesConstraint('1.9.0', '>=2.0.0'), false);
  assert.equal(versionSatisfiesConstraint('8.0.0', '>=8.0.0'), true);
});

test('no selection → idle, no message', () => {
  const result = evaluateHubPreflightDependencySatisfaction({
    selectedNames: [],
    inventory: inventoryOk({}),
    requirements: HUB_ADO_REQUIRED_CONSTRAINTS
  });
  assert.equal(result.status, HUB_DEP_STATUS.IDLE);
  assert.equal(result.message, '');
  assert.equal(hubPreflightSelectionDependencyWarning([]), '');
});

test('unchecked inventory never reports missing (incremental Keycloak+common)', () => {
  const result = evaluateHubPreflightDependencySatisfaction({
    selectedNames: KEYCLOAK_COMMON,
    inventory: { status: 'unchecked' },
    requirements: HUB_ADO_REQUIRED_CONSTRAINTS
  });
  assert.equal(result.status, HUB_DEP_STATUS.UNKNOWN);
  assert.deepEqual(result.missing, []);
  assert.equal(hubPreflightSelectionDependencyWarning(KEYCLOAK_COMMON), '');
  assert.equal(
    hubPreflightSelectionDependencyWarning(KEYCLOAK_COMMON, { inventory: { status: 'unchecked' } }),
    ''
  );
});

test('unavailable inventory is unknown, not missing', () => {
  const result = evaluateHubPreflightDependencySatisfaction({
    selectedNames: KEYCLOAK_COMMON,
    inventory: { status: 'unavailable', error: 'HTTP 401' },
    requirements: HUB_ADO_REQUIRED_CONSTRAINTS
  });
  assert.equal(result.status, HUB_DEP_STATUS.UNKNOWN);
  assert.match(result.message, /unknown/i);
  assert.equal(
    hubPreflightSelectionDependencyWarning(KEYCLOAK_COMMON, {
      inventory: { status: 'unavailable' }
    }),
    ''
  );
});

test('existing Hub with all ADO deps installed → satisfied for incremental Keycloak+common', () => {
  const installed = {};
  for (const name of HUB_ADO_REQUIRED_COLLECTION_DEPS) {
    const floor = HUB_ADO_REQUIRED_CONSTRAINTS[name].replace(/^>=/, '');
    installed[name] = [floor];
  }
  const result = evaluateHubPreflightDependencySatisfaction({
    selectedNames: KEYCLOAK_COMMON,
    inventory: inventoryOk(installed),
    requirements: HUB_ADO_REQUIRED_CONSTRAINTS,
    plannedVersions: {
      'middleware_automation.keycloak': '3.2.0',
      'middleware_automation.common': '2.0.0'
    }
  });
  assert.equal(result.status, HUB_DEP_STATUS.SATISFIED);
  assert.equal(result.message, '');
  assert.equal(
    hubPreflightSelectionDependencyWarning(KEYCLOAK_COMMON, {
      inventory: inventoryOk(installed),
      requirements: HUB_ADO_REQUIRED_CONSTRAINTS
    }),
    ''
  );
});

test('empty Hub with only Keycloak+common selected → warning for other deps', () => {
  const result = evaluateHubPreflightDependencySatisfaction({
    selectedNames: KEYCLOAK_COMMON,
    inventory: inventoryOk({}),
    requirements: HUB_ADO_REQUIRED_CONSTRAINTS,
    plannedVersions: {
      'middleware_automation.keycloak': '3.2.0',
      'middleware_automation.common': '2.0.0'
    }
  });
  assert.equal(result.status, HUB_DEP_STATUS.WARNING);
  assert.ok(result.missing.some((m) => m.name === 'amazon.aws'));
  assert.ok(result.missing.every((m) => !KEYCLOAK_COMMON.includes(m.name)));
  assert.match(result.message, /Missing from Hub/);
  assert.doesNotMatch(result.message, /Incomplete dependency set for ADO playbooks/);
});

test('incompatible installed version warns', () => {
  const installed = {};
  for (const name of HUB_ADO_REQUIRED_COLLECTION_DEPS) {
    installed[name] = ['0.0.1'];
  }
  installed['middleware_automation.keycloak'] = ['3.2.0'];
  installed['middleware_automation.common'] = ['2.0.0'];
  const result = evaluateHubPreflightDependencySatisfaction({
    selectedNames: KEYCLOAK_COMMON,
    inventory: inventoryOk(installed),
    requirements: HUB_ADO_REQUIRED_CONSTRAINTS
  });
  assert.equal(result.status, HUB_DEP_STATUS.WARNING);
  assert.ok(result.incompatible.some((m) => m.name === 'amazon.aws'));
  assert.match(result.message, /Incompatible on Hub/);
});

test('selected for publication satisfies without requiring Hub install', () => {
  const result = evaluateHubPreflightDependencySatisfaction({
    selectedNames: [...HUB_ADO_REQUIRED_COLLECTION_DEPS],
    inventory: inventoryOk({}),
    requirements: HUB_ADO_REQUIRED_CONSTRAINTS
  });
  assert.equal(result.status, HUB_DEP_STATUS.SATISFIED);
});

test('Hub hostname / auth fingerprint changes invalidate inventory binding', () => {
  const a = hubCollectionInventoryFingerprint({
    hostname: 'aap.example.com',
    hub_hostname: '',
    oauth_token: 'token-aaa',
    skip_tls_verify: true
  });
  const b = hubCollectionInventoryFingerprint({
    hostname: 'aap.example.com',
    hub_hostname: 'hub.other.example',
    oauth_token: 'token-aaa',
    skip_tls_verify: true
  });
  const c = hubCollectionInventoryFingerprint({
    hostname: 'aap.example.com',
    hub_hostname: '',
    oauth_token: 'token-bbb',
    skip_tls_verify: true
  });
  assert.notEqual(a, b);
  assert.notEqual(a, c);
});
