/**
 * NFS CSI Helm chart discovery and disconnected availability.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  assessNfsCsiChartAvailability,
  findLatestAdoCollectionTar,
  listBundledNfsCsiChartsFromCollectionTar,
  NFS_CSI_DEFAULT_CHART_VERSION,
  normalizeNfsCsiChartVersion,
  validateCustomNfsCsiChart,
  validatePackagedNfsCsiCharts
} from '../src/nfsCsiChartAvailability.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const COLLECTIONS = path.join(ROOT, 'collections');

test('default chart version is 4.11.0', () => {
  assert.equal(NFS_CSI_DEFAULT_CHART_VERSION, '4.11.0');
  assert.equal(normalizeNfsCsiChartVersion('v4.11.0'), '4.11.0');
});

test('bundled 4.11.0 is discovered from collection tarball', () => {
  const tarPath = findLatestAdoCollectionTar(COLLECTIONS);
  assert.ok(tarPath, 'collections/ must contain infra.ado tarball');
  const listed = listBundledNfsCsiChartsFromCollectionTar(tarPath);
  assert.equal(listed.ok, true, listed.error);
  assert.ok(listed.charts.some((c) => c.version === '4.11.0'));
  const pack = validatePackagedNfsCsiCharts(COLLECTIONS);
  assert.equal(pack.ok, true, pack.error);
});

test('missing chart 3.1.0 is blocked before execution', () => {
  const assessment = assessNfsCsiChartAvailability({
    requestedVersion: '3.1.0',
    bundledVersions: ['4.11.0'],
    disconnected: true
  });
  assert.equal(assessment.available, false);
  assert.equal(assessment.blocker?.code, 'nfs-csi-chart-unavailable');
  assert.match(assessment.blocker.detail, /3\.1\.0/);
});

test('available bundled chart is green independently of custom upload', () => {
  const assessment = assessNfsCsiChartAvailability({
    requestedVersion: '4.11.0',
    bundledVersions: ['4.11.0'],
    customChartOk: true,
    customChartConsumable: false,
    customMeta: { version: '3.1.0', name: 'csi-driver-nfs' },
    disconnected: true
  });
  assert.equal(assessment.available, true);
  assert.equal(assessment.source, 'bundled');
});

test('validated custom chart does not clear blocker until consumable', () => {
  const blocked = assessNfsCsiChartAvailability({
    requestedVersion: '3.1.0',
    bundledVersions: ['4.11.0'],
    customChartOk: true,
    customChartConsumable: false,
    customMeta: { version: '3.1.0', name: 'csi-driver-nfs' },
    disconnected: true
  });
  assert.equal(blocked.available, false);
  assert.equal(blocked.customValidated, true);
  assert.match(blocked.blocker.detail, /cannot mark it execution-ready|ocp_nfs_storage_chart_path/i);

  const ready = assessNfsCsiChartAvailability({
    requestedVersion: '3.1.0',
    bundledVersions: ['4.11.0'],
    customChartOk: true,
    customChartConsumable: true,
    customMeta: { version: '3.1.0', name: 'csi-driver-nfs' },
    disconnected: true
  });
  assert.equal(ready.available, true);
  assert.equal(ready.source, 'custom');
});

test('imported stale chart version stays blocked (no silent rewrite)', () => {
  const assessment = assessNfsCsiChartAvailability({
    requestedVersion: normalizeNfsCsiChartVersion('3.1.0'),
    bundledVersions: ['4.11.0'],
    disconnected: true
  });
  assert.equal(assessment.requestedVersion, '3.1.0');
  assert.equal(assessment.available, false);
});

test('valid custom chart archive passes Chart.yaml checks', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nfs-chart-'));
  const chartDir = path.join(tmp, 'csi-driver-nfs');
  fs.mkdirSync(chartDir);
  fs.writeFileSync(
    path.join(chartDir, 'Chart.yaml'),
    'apiVersion: v2\nname: csi-driver-nfs\nversion: 4.11.0\n'
  );
  const tgz = path.join(tmp, 'csi-driver-nfs-4.11.0.tgz');
  const packed = spawnSync('tar', ['-czf', tgz, '-C', tmp, 'csi-driver-nfs'], { encoding: 'utf8' });
  assert.equal(packed.status, 0, packed.stderr);
  const ok = validateCustomNfsCsiChart(tgz, { expectedVersion: '4.11.0' });
  assert.equal(ok.ok, true, ok.error);
  assert.equal(ok.meta.version, '4.11.0');
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('invalid custom chart (wrong name) is rejected', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nfs-chart-bad-'));
  const chartDir = path.join(tmp, 'other');
  fs.mkdirSync(chartDir);
  fs.writeFileSync(path.join(chartDir, 'Chart.yaml'), 'apiVersion: v2\nname: other\nversion: 1.0.0\n');
  const tgz = path.join(tmp, 'other-1.0.0.tgz');
  spawnSync('tar', ['-czf', tgz, '-C', tmp, 'other']);
  const bad = validateCustomNfsCsiChart(tgz, { expectedVersion: '1.0.0' });
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'wrong-chart');
  fs.rmSync(tmp, { recursive: true, force: true });
});
