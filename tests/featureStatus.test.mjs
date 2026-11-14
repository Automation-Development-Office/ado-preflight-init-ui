import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FEATURE_STATUS,
  featureStatusHint,
  featureStatusLabelColor,
  resolveFeatureStatus
} from '../src/featureStatus.mjs';

test('FEATURE_STATUS defines available / under_construction / planned', () => {
  assert.deepEqual(FEATURE_STATUS.available, { id: 'available', label: 'Available', tone: 'success' });
  assert.deepEqual(FEATURE_STATUS.under_construction, {
    id: 'under_construction', label: 'Under Construction', tone: 'warning'
  });
  assert.deepEqual(FEATURE_STATUS.planned, { id: 'planned', label: 'Planned', tone: 'muted' });
});

test('featureStatusHint: under construction default and custom reason', () => {
  assert.equal(
    featureStatusHint('under_construction'),
    'Under Construction — Ansible automation integration pending.'
  );
  assert.equal(
    featureStatusHint(FEATURE_STATUS.under_construction, 'Under Construction — run archive persistence pending.'),
    'Under Construction — run archive persistence pending.'
  );
  assert.equal(featureStatusHint('under_construction', '   '), 'Under Construction — Ansible automation integration pending.');
});

test('featureStatusHint: available is empty, planned has a default', () => {
  assert.equal(featureStatusHint('available'), '');
  assert.equal(featureStatusHint('available', 'ignored'), '');
  assert.match(featureStatusHint('planned'), /Planned/);
});

test('resolveFeatureStatus falls back to available; label colors map by tone', () => {
  assert.equal(resolveFeatureStatus('bogus').id, 'available');
  assert.equal(resolveFeatureStatus(undefined).id, 'available');
  assert.equal(featureStatusLabelColor('available'), 'green');
  assert.equal(featureStatusLabelColor('under_construction'), 'orange');
  assert.equal(featureStatusLabelColor('planned'), 'grey');
});
