import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  discoverGitlabChartVersions,
  isAutoChartVersion,
  parseSupportedChartVersions
} from '../src/gitlabChartDiscovery.mjs';

const WEBHOOK = 'chart version 0.0.1 not supported; please use one of the following: 10.7.0, 10.6.5, 10.5.13';

test('admission message lists supported chart versions', () => {
  assert.deepEqual(parseSupportedChartVersions(WEBHOOK), ['10.5.13', '10.6.5', '10.7.0']);
  assert.equal(isAutoChartVersion(''), true);
  assert.equal(isAutoChartVersion('auto'), true);
  assert.equal(isAutoChartVersion('10.6.5'), false);
});

test('discovery reports the operator, installed chart, and supported versions', async () => {
  const calls = [];
  const result = await discoverGitlabChartVersions({
    namespace: 'gitlab-system',
    get: async path => {
      calls.push(['GET', path]);
      if (path.includes('clusterserviceversions')) {
        return {
          ok: true,
          body: { items: [{ metadata: { name: 'gitlab-operator-kubernetes.v3.7.0' }, spec: { version: '3.7.0' } }] }
        };
      }
      return { ok: false, status: 404 };
    },
    post: async (path, body) => {
      calls.push(['POST', path, body.spec.chart.version]);
      return { ok: false, status: 422, body: { message: WEBHOOK } };
    }
  });
  assert.equal(result.ok, true);
  assert.equal(result.operatorDetected, true);
  assert.equal(result.operatorVersion, '3.7.0');
  assert.equal(result.installedChartVersion, '');
  assert.deepEqual(result.supportedChartVersions, ['10.5.13', '10.6.5', '10.7.0']);
  assert.equal(result.selectedChartVersion, '10.7.0');
  assert.equal(calls.some(call => call[0] === 'POST' && String(call[1]).includes('dryRun=All')), true);
});

test('discovery preserves an installed chart version', async () => {
  const result = await discoverGitlabChartVersions({
    namespace: 'gitlab-system',
    get: async path => {
      if (path.includes('clusterserviceversions')) {
        return {
          ok: true,
          body: { items: [{ metadata: { name: 'gitlab-operator-kubernetes.v3.7.0' }, spec: { version: '3.7.0' } }] }
        };
      }
      return { ok: true, body: { spec: { chart: { version: '10.6.5' } } } };
    },
    post: async () => ({ ok: false, status: 422, body: { message: WEBHOOK } })
  });
  assert.equal(result.installedChartVersion, '10.6.5');
  assert.equal(result.selectedChartVersion, '10.6.5');
});

test('discovery says when the operator is not installed yet', async () => {
  const result = await discoverGitlabChartVersions({
    namespace: 'gitlab-system',
    get: async () => ({ ok: true, body: { items: [] } }),
    post: async () => {
      throw new Error('probe should not run before the operator exists');
    }
  });
  assert.equal(result.ok, true);
  assert.equal(result.operatorDetected, false);
  assert.match(result.message, /after the operator is ready/);
});

test('discovery failure does not guess a chart version', async () => {
  const result = await discoverGitlabChartVersions({
    namespace: 'gitlab-system',
    get: async path => {
      if (path.includes('clusterserviceversions')) {
        return {
          ok: true,
          body: { items: [{ metadata: { name: 'gitlab-operator-kubernetes.v3.7.0' }, spec: { version: '3.7.0' } }] }
        };
      }
      return { ok: false, status: 404 };
    },
    post: async () => ({ ok: false, status: 500, body: { message: 'webhook unavailable' } })
  });
  assert.equal(result.ok, false);
  assert.deepEqual(result.supportedChartVersions, []);
  assert.match(result.message, /does not guess/);
});

test('Step 4 and the server expose GitLab chart discovery', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const server = readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(app, /Discover Versions/);
  assert.match(app, /component_config\.gitlab\.chart_version/);
  assert.match(app, /\/api\/openshift\/gitlab-chart-versions/);
  assert.match(server, /app\.post\('\/api\/openshift\/gitlab-chart-versions'/);
  assert.match(server, /skip_tls_verify/);
});
