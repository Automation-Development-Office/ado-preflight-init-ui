import test from 'node:test';
import assert from 'node:assert/strict';

import {
  combineGitlabDiscovery,
  discoverGitlabChartVersions,
  discoverGitlabOperators,
  gitlabOperatorHelp,
  gitlabOperatorProblem,
  gitlabStoragePlan,
  gitlabChartRequirements,
  gitlabOperatorChoices,
  normalizeGitlabOperator
} from '../src/gitlabChartDiscovery.mjs';
import { componentReadiness, componentRequirementMessages } from '../src/componentReadiness.mjs';

const PKG = 'gitlab-operator-kubernetes';
const manifest = (source, channel = 'stable', versions = ['3.7.0', '3.0.0', '2.11.3']) => ({
  metadata: { name: PKG },
  status: {
    packageName: PKG,
    catalogSource: source,
    defaultChannel: channel,
    channels: [{
      name: channel,
      currentCSV: `${PKG}.v${versions[0]}`,
      currentCSVDesc: { annotations: { 'alm-examples': JSON.stringify([{ kind: 'GitLab', spec: { chart: { version: '10.7.0' } } }]) } },
      entries: versions.map(version => ({ name: `${PKG}.v${version}`, version }))
    }]
  }
});
const cluster = (items, subs = []) => async path => ({
  ok: true, body: { items: path.includes('packagemanifests') ? items : subs }
});

test('operator discovery lists catalog versions and marks only the example chart', async () => {
  const result = await discoverGitlabOperators({ get: cluster([manifest('certified-operators')]) });
  const latest = gitlabOperatorChoices(result, {});
  assert.deepEqual(latest.versions.map(item => item.version), ['3.7.0', '3.0.0', '2.11.3']);
  assert.equal(latest.selected.exampleChart, '10.7.0');
  assert.equal(gitlabOperatorChoices(result, { operator_version: '3.0.0' }).selected.exampleChart, '');
  assert.equal(gitlabOperatorChoices(result, { operator_version: '1.0.0' }).selected, undefined);
});

test('disconnected catalogs are discovered and ambiguous ones need a choice', async () => {
  const one = await discoverGitlabOperators({ get: cluster([manifest('mirror', 'local', ['3.0.0'])]) });
  assert.equal(gitlabOperatorChoices(one, {}).channel.name, 'local');
  const two = await discoverGitlabOperators({ get: cluster([manifest('a'), manifest('b')]) });
  assert.equal(gitlabOperatorChoices(two, {}).catalog, undefined);
  assert.equal(gitlabOperatorChoices(two, { operator_catalog_source: 'b' }).catalog.source, 'b');
});

test('an existing subscription is reported separately from the catalog', async () => {
  const sub = { metadata: { name: 'mine' }, spec: { name: PKG, source: 'mirror', channel: 'local' }, status: { installedCSV: `${PKG}.v2.11.3` } };
  const result = await discoverGitlabOperators({ get: cluster([manifest('certified-operators')], [sub]) });
  assert.deepEqual(result.installedSubscription, { name: 'mine', source: 'mirror', channel: 'local', version: '2.11.3' });
});

test('catalog failures are explained', async () => {
  const failed = await discoverGitlabOperators({ get: async () => ({ ok: false, message: 'HTTP 401' }) });
  assert.match(failed.catalogError, /HTTP 401.*manually/);
  assert.equal(failed.catalogStatus, 'unavailable');
  assert.equal(combineGitlabDiscovery({ ok: true }, failed).ok, false);
  const charts = await discoverGitlabChartVersions({ get: async () => ({ ok: false, status: 0, message: 'timed out' }) });
  assert.equal(charts.ok, false);
  assert.match(charts.message, /Could not check.*timed out/);
  const withSource = state => async path => ({
    ok: true,
    body: { items: path.includes('catalogsources') ? [{ metadata: { name: 'mirror' }, status: { connectionState: { lastObservedState: state } } }] : [] }
  });
  const empty = await discoverGitlabOperators({ get: withSource('READY') });
  assert.equal(empty.catalogStatus, 'empty');
  assert.match(empty.catalogError, /No operator catalog/);
  const starting = await discoverGitlabOperators({ get: withSource('CONNECTING') });
  assert.equal(starting.catalogStatus, 'unavailable');
  assert.match(starting.catalogError, /mirror not ready/);
  assert.equal(gitlabOperatorProblem(starting, { operator_version: '3.0.0' }), '');
});

test('operator settings and chart requirements', () => {
  assert.deepEqual(normalizeGitlabOperator({}), {
    operator_version: 'latest', operator_catalog_source: '', operator_catalog_channel: '', operator_only: false
  });
  assert.equal(normalizeGitlabOperator({ operator_only: 'true' }).operator_only, true);
  assert.match(gitlabChartRequirements(''), /after the operator is ready/);
  assert.match(gitlabChartRequirements('9.11.4'), /ADO disables them/);
  assert.match(gitlabChartRequirements('10.7.0'), /no bundled dependencies/);
  assert.match(gitlabChartRequirements('8.0.0'), /does not install/);
});

test('operator help text follows the selection', () => {
  assert.match(gitlabOperatorHelp(null, { operator_version: 'latest' }), /newest available operator in the selected channel/);
  assert.equal(gitlabOperatorHelp(null, { operator_version: '3.0.0' }, true), 'Installs and pins operator 3.0.0.');
  assert.match(gitlabOperatorHelp(null, { operator_version: '' }, true), /^Enter the version to install and pin/);
  assert.match(gitlabOperatorHelp({ operatorDetected: true }, {}), /Preserves the installed/);
});

test('object storage follows the resolved chart and supported installs', () => {
  const state = (config, found, support) => gitlabStoragePlan(config, found, support).state;
  assert.equal(state({ operator_only: true, chart_version: '10.7.0' }), 'hidden');
  assert.equal(state({ chart_version: 'auto' }), 'unknown');
  assert.equal(state({ chart_version: '1' }), 'unknown');
  assert.equal(state({ chart_version: '9.11.4' }), 'required');
  assert.equal(state({ chart_version: '10.7.0' }), 'required');
  assert.equal(state({ chart_version: 'auto' }, { selectedChartVersion: '10.7.0' }), 'required');
  assert.equal(state({ chart_version: '8.0.0' }), 'unsupported');
  assert.equal(state({ chart_version: '10.7.0' }, { installedChartVersion: '10.7.0' }), 'existing');
  assert.equal(state({ object_storage_keep_existing: true }), 'existing');
  assert.equal(state({ chart_version: '11.0.0' }, null, { 11: 'none' }), 'hidden');
});

test('readiness separates discovery, operator install, and full install', () => {
  const data = gitlab => ({ components: ['gitlab'], component_config: { gitlab: { root_password: 'x', ...gitlab } } });
  const check = (gitlab, gitlabDiscovery = null) => componentReadiness('gitlab', data(gitlab), { selected: true, helpers: { gitlabDiscovery } });
  const s3 = { object_storage_endpoint: 'https://s3.example.test', object_storage_access_key: 'a', object_storage_secret_key: 's' };
  assert.equal(check({}).label, 'Ready for discovery');
  assert.equal(check({}).status, 'unverified');
  assert.deepEqual(componentRequirementMessages(data({})), []);
  assert.equal(check({ operator_only: true }).label, 'Ready for operator install');
  assert.equal(check({ ...s3, chart_version: '10.7.0' }).label, 'Ready for GitLab install');
  assert.equal(check({}, { selectedChartVersion: '10.7.0' }).status, 'needs');
  assert.equal(check({ chart_version: '10.7.0' }, { installedChartVersion: '10.7.0' }).status, 'unverified');
  assert.deepEqual(check({ object_storage_keep_existing: true }, {}).missing, ['S3 settings for a new GitLab']);
  assert.deepEqual(check({ operator_version: '3.7.0' }, { operatorDetected: true, operatorVersion: '3.0.0' }).missing, ['Valid operator version']);
});
