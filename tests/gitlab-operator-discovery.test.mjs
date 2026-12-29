import test from 'node:test';
import assert from 'node:assert/strict';

import {
  discoverGitlabOperators,
  gitlabChartRequirements,
  gitlabOperatorChoices,
  normalizeGitlabOperator
} from '../src/gitlabChartDiscovery.mjs';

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
  assert.match((await discoverGitlabOperators({ get: cluster([]) })).catalogError, /No operator catalog/);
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
