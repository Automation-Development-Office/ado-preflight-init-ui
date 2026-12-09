import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { stripUnsupportedImageSetMetadata, validateImageSetConfiguration } from '../src/imagesetSchema.mjs';
import { buildImageSet } from '../src/imagesetBuilder.mjs';

const SERVER = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');

const V2 = (extra = '') => [
  'apiVersion: mirror.openshift.io/v2alpha1',
  'kind: ImageSetConfiguration',
  extra,
  'mirror:',
  '  platform:',
  '    channels:',
  '    - name: stable-4.20',
  '      type: ocp',
  '      minVersion: 4.20.0',
  '      maxVersion: 4.20.0',
  '    graph: true',
  '  operators: []',
  '  additionalImages: []',
  ''
].filter((line) => line !== '').join('\n');

test('metadata is removed from a v2alpha1 document and every other line is kept', () => {
  const input = V2('metadata:\n  name: ado-preflight-edge\n  labels:\n    a: b');
  const out = stripUnsupportedImageSetMetadata(input);
  assert.equal(out.removedMetadata, true);
  assert.equal(out.yaml, V2());
  assert.deepEqual(out.unsupportedTopLevel, []);
});

test('a document without metadata is returned byte for byte', () => {
  const input = V2();
  const out = stripUnsupportedImageSetMetadata(input);
  assert.equal(out.removedMetadata, false);
  assert.equal(out.yaml, input);
});

test('only the top-level block goes: a nested metadata key and other versions are untouched', () => {
  const nested = `${V2()}\n# note\n  metadata: kept`;
  assert.equal(stripUnsupportedImageSetMetadata(nested).yaml, nested);
  const v1 = 'apiVersion: mirror.openshift.io/v1alpha2\nkind: ImageSetConfiguration\nmetadata:\n  name: x\nstorageConfig:\n  local:\n    path: /x\n';
  const out = stripUnsupportedImageSetMetadata(v1);
  assert.equal(out.yaml, v1, 'a v1alpha2 document keeps its supported fields');
  assert.equal(out.removedMetadata, false);
});

test('other fields the v2alpha1 schema does not define are reported, not removed', () => {
  const input = `${V2('metadata:\n  name: x')}\narchiveSize: 4\nstorageConfig:\n  registry:\n    imageURL: r\n`;
  const out = stripUnsupportedImageSetMetadata(input);
  assert.deepEqual(out.unsupportedTopLevel, ['storageConfig']);
  assert.match(out.yaml, /^storageConfig:$/m);
  assert.match(out.yaml, /^archiveSize: 4$/m);
});

test('the schema validator still flags metadata, which is why it is removed', () => {
  const issues = validateImageSetConfiguration({ apiVersion: 'mirror.openshift.io/v2alpha1', kind: 'ImageSetConfiguration', metadata: { name: 'x' }, mirror: { platform: { channels: [{ name: 'stable-4.20', type: 'ocp', minVersion: '4.20.0', maxVersion: '4.20.0' }] } } });
  assert.equal(issues.ok, false);
  assert.ok(issues.issues.some((issue) => /metadata/.test(issue.path + issue.message)));
});

test('the Agent-Based imageset comes from the one builder, with no metadata and no storageConfig', () => {
  // O2 replaced buildOcMirrorImagesetHint and imagesetHintToYaml with src/imagesetBuilder.mjs.
  assert.doesNotMatch(SERVER, /function buildOcMirrorImagesetHint|function imagesetHintToYaml|function buildBundleImageSet/);
  assert.match(SERVER, /buildImageSet\(\{/);
  const built = buildImageSet({ version: '4.20.8', architecture: 'amd64', clusterName: 'edge-1', variant: 'agent' });
  assert.equal(built.ok, true);
  assert.doesNotMatch(built.yaml, /^metadata:/m);
  assert.doesNotMatch(built.yaml, /^storageConfig:/m);
  assert.doesNotMatch(built.yaml, /skipTLS/);
  for (const kept of ['apiVersion: mirror.openshift.io/v2alpha1', 'kind: ImageSetConfiguration', 'graph: true', 'type: ocp', 'minVersion:', 'maxVersion:', 'additionalImages: []']) {
    assert.ok(built.yaml.includes(kept), `${kept} is kept`);
  }
});
