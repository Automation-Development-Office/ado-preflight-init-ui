import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import {
  STIG_MODES,
  STIG_PROFILES,
  DEFAULT_STIG_CONFIG,
  parseControlList,
  controlListText,
  stigMode,
  stigControlsRequired,
  missingStig,
  normalizeStigConfig
} from '../src/stigConfig.mjs';
import { componentReadiness, hasComponentValidator } from '../src/componentReadiness.mjs';
import { resolveFieldMeta } from '../src/fieldFocus.mjs';

const stigData = stig => ({ component_config: { stig } });

test('default is audit with no approval, and RHEL 8/9/10 are offered', () => {
  assert.equal(DEFAULT_STIG_CONFIG.mode, 'audit');
  assert.equal(DEFAULT_STIG_CONFIG.remediation_approved, false);
  assert.equal(DEFAULT_STIG_CONFIG.recovery_confirmed, false);
  assert.deepEqual(STIG_PROFILES, ['RHEL 8 STIG', 'RHEL 9 STIG', 'RHEL 10 STIG']);
  assert.deepEqual(STIG_MODES.map(m => m.value), ['audit', 'prepare', 'remediate', 'verify']);
});

test('unknown or retired mode falls back to audit', () => {
  assert.equal(stigMode({ mode: 'remediate' }), 'remediate');
  assert.equal(stigMode({ mode: ' VERIFY ' }), 'verify');
  assert.equal(stigMode({ mode: 'enforce' }), 'audit');
  assert.equal(stigMode({}), 'audit');
  assert.equal(stigMode(undefined), 'audit');
});

test('parseControlList accepts strings and arrays and removes duplicates', () => {
  assert.deepEqual(parseControlList('a, b;c\n d\ta'), ['a', 'b', 'c', 'd']);
  assert.deepEqual(parseControlList(['a b', 'c', 'a']), ['a', 'b', 'c']);
  assert.deepEqual(parseControlList(''), []);
  assert.deepEqual(parseControlList(null), []);
  assert.equal(controlListText(['a', 'b']), 'a\nb');
  assert.equal(controlListText('a\nb'), 'a\nb');
  assert.equal(controlListText(undefined), '');
});

test('audit and prepare need nothing, so audit-only works with an empty form', () => {
  assert.deepEqual(missingStig(stigData({ mode: 'audit' })), []);
  assert.deepEqual(missingStig(stigData({ mode: 'prepare' })), []);
  assert.deepEqual(missingStig(stigData({})), []);
  assert.deepEqual(missingStig({}), []);
  assert.equal(stigControlsRequired({ mode: 'audit' }), false);
});

test('verify needs controls but no approval', () => {
  assert.deepEqual(missingStig(stigData({ mode: 'verify', controls: '' })), ['STIG controls']);
  assert.deepEqual(missingStig(stigData({ mode: 'verify', controls: 'RHEL-09-211010' })), []);
});

test('remediate needs controls, approval and recovery confirmation', () => {
  assert.deepEqual(
    missingStig(stigData({ mode: 'remediate' })),
    ['STIG controls', 'Remediation approval', 'Recovery confirmation']
  );
  assert.deepEqual(
    missingStig(stigData({
      mode: 'remediate',
      controls: 'RHEL-09-211010',
      remediation_approved: true,
      recovery_confirmed: false
    })),
    ['Recovery confirmation']
  );
  assert.deepEqual(
    missingStig(stigData({
      mode: 'remediate',
      controls: ['RHEL-09-211010'],
      remediation_approved: true,
      recovery_confirmed: true
    })),
    []
  );
});

test('approval must be the boolean true, not a truthy string', () => {
  const missing = missingStig(stigData({
    mode: 'remediate',
    controls: 'x',
    remediation_approved: 'true',
    recovery_confirmed: 'yes'
  }));
  assert.deepEqual(missing, ['Remediation approval', 'Recovery confirmation']);
});

test('readiness: stig is validated, and blocks bootstrap until remediation is approved', () => {
  assert.equal(hasComponentValidator('stig'), true);
  const idle = componentReadiness('stig', stigData({}), { selected: true });
  assert.equal(idle.status, 'ready');
  const needs = componentReadiness('stig', stigData({ mode: 'remediate' }), { selected: true });
  assert.equal(needs.status, 'needs');
  assert.equal(needs.missingFields[0].path, 'component_config.stig.controls');
  assert.equal(needs.missingFields[1].path, 'component_config.stig.remediation_approved');
  assert.equal(needs.missingFields[2].path, 'component_config.stig.recovery_confirmed');
});

test('field focus has an error message for every STIG label', () => {
  for (const label of ['STIG controls', 'Remediation approval', 'Recovery confirmation']) {
    const meta = resolveFieldMeta('stig', label);
    assert.ok(meta.path.startsWith('component_config.stig.'), label);
    assert.equal(meta.focusId, meta.path, label);
    assert.ok(meta.error.length > 10, label);
  }
});

test('export drops approval outside remediate, so it cannot carry over', () => {
  const out = normalizeStigConfig({
    mode: 'audit',
    remediation_approved: true,
    recovery_confirmed: true,
    controls: 'a\nb',
    allow_protected: ''
  });
  assert.equal(out.mode, 'audit');
  assert.equal(out.remediation_approved, false);
  assert.equal(out.recovery_confirmed, false);
  assert.deepEqual(out.controls, ['a', 'b']);
  assert.deepEqual(out.allow_protected, []);
});

test('export keeps approval in remediate and drops the retired remediate key', () => {
  const out = normalizeStigConfig({
    mode: 'remediate',
    remediate: true,
    remediation_approved: true,
    recovery_confirmed: true,
    controls: ['a'],
    allow_protected: 'sshd_x'
  });
  assert.equal(out.remediation_approved, true);
  assert.equal(out.recovery_confirmed, true);
  assert.equal('remediate' in out, false);
  assert.deepEqual(out.allow_protected, ['sshd_x']);
});

test('export of an empty config is audit-only', () => {
  const out = normalizeStigConfig({});
  assert.equal(out.mode, 'audit');
  assert.equal(out.profile, 'RHEL 9 STIG');
  assert.equal(out.remediation_approved, false);
  assert.deepEqual(out.controls, []);
});

// Cross-repo contract check. Skipped when the sibling `ado` checkout is absent.
const overlayUrl = new URL(
  '../../ado/roles/bootstrap_generate_env_vars/files/overlay_preflight_component_values.py',
  import.meta.url
);

test('exported keys are the ones the collection overlay reads', { skip: !existsSync(overlayUrl) }, () => {
  const overlay = readFileSync(overlayUrl, 'utf8');
  for (const key of Object.keys(normalizeStigConfig({}))) {
    if (key === 'hostname') continue;
    assert.match(overlay, new RegExp(`['"]${key}['"]`), `overlay does not read ${key}`);
  }
});
