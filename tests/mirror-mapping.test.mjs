import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

import {
  parseImageContentSources,
  serializeImageContentSources,
  splitRegistryReference,
  usableImageContentSources
} from '../src/imageContentSources.mjs';

const SERVER = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');

const parse = (value) => parseImageContentSources(value);

test('the documented "source: mirror" line keeps the whole mirror, port and path included', () => {
  const result = parse('quay.io/openshift-release-dev/ocp-release: registry.example.com:5000/ocp4/openshift4');
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.entries.map(({ source, mirrors }) => ({ source, mirrors })), [
    {
      source: 'quay.io/openshift-release-dev/ocp-release',
      mirrors: ['registry.example.com:5000/ocp4/openshift4']
    }
  ]);
});

test('a source written without a space after the colon is split at the right colon', () => {
  const result = parse('quay.io/a/b:registry.example.com:5000/x/y');
  assert.deepEqual(result.errors, []);
  assert.equal(result.entries[0].source, 'quay.io/a/b');
  assert.equal(result.entries[0].mirrors[0], 'registry.example.com:5000/x/y');
});

test('a source with its own port is not cut at the port colon', () => {
  const result = parse('internal.example.com:5000/ns/img: mirror.example.com:8443/ns/img');
  assert.deepEqual(result.errors, []);
  assert.equal(result.entries[0].source, 'internal.example.com:5000/ns/img');
  assert.equal(result.entries[0].mirrors[0], 'mirror.example.com:8443/ns/img');
});

test('the keyword spelling "source: X mirrors: Y" still parses', () => {
  const result = parse('- source: quay.io/a/b mirrors: registry.example.com:5000/x/y');
  assert.deepEqual(result.errors, []);
  assert.equal(result.format, 'keyword');
  assert.deepEqual(result.entries[0].mirrors, ['registry.example.com:5000/x/y']);
});

test('the YAML spelling with a mirrors list still parses', () => {
  const result = parse([
    '- source: quay.io/a/b',
    '  mirrors:',
    '    - registry.example.com:5000/x/y',
    '    - backup.example.com/x/y'
  ].join('\n'));
  assert.deepEqual(result.errors, []);
  assert.equal(result.format, 'yaml');
  assert.deepEqual(result.entries[0].mirrors, ['registry.example.com:5000/x/y', 'backup.example.com/x/y']);
});

test('several mirrors on one colon line are kept in order', () => {
  const result = parse('quay.io/a/b: one.example.com/x, two.example.com/x');
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.entries[0].mirrors, ['one.example.com/x', 'two.example.com/x']);
});

test('blank input is empty, not an error', () => {
  for (const value of ['', '   \n  ', null, undefined]) {
    const result = parse(value);
    assert.deepEqual(result.entries, []);
    assert.deepEqual(result.errors, []);
  }
});

test('a source with no mirror is an error that names the line', () => {
  const result = parse('quay.io/a/b');
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /Line 1/);
  assert.match(result.errors[0], /source: mirror/);
  assert.deepEqual(usableImageContentSources(result), []);
});

test('a mirror with a scheme, tag or digest is rejected with a useful message', () => {
  for (const bad of [
    'quay.io/a/b: https://registry.example.com/x',
    'quay.io/a/b: registry.example.com/x:latest',
    'quay.io/a/b: registry.example.com/x@sha256:' + 'a'.repeat(64)
  ]) {
    const result = parse(bad);
    assert.ok(result.errors.length >= 1, bad);
    assert.match(result.errors[0], /Line 1/);
    assert.match(result.errors[0], /not a repository name|host\[:port\]\/path/);
  }
});

test('a duplicate source is a warning and the later line wins', () => {
  const result = parse('quay.io/a/b: r1.example.com/x\nquay.io/a/b: r2.example.com/x');
  assert.deepEqual(result.errors, []);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /listed twice/);
  const usable = usableImageContentSources(result);
  assert.equal(usable.length, 1);
  assert.deepEqual(usable[0].mirrors, ['r2.example.com/x']);
});

test('the sanitized profile spelling imports without losing a mapping', () => {
  const text = 'quay.io/a/b: registry.example.com/x\nregistry.redhat.io/c/d: registry.example.com/y';
  assert.equal(usableImageContentSources(parse(text)).length, 2);
  const round = serializeImageContentSources(usableImageContentSources(parse(text)));
  assert.deepEqual(
    usableImageContentSources(parse(round)).map(({ source, mirrors }) => ({ source, mirrors })),
    usableImageContentSources(parse(text)).map(({ source, mirrors }) => ({ source, mirrors }))
  );
});

test('splitRegistryReference separates host and path and keeps the port', () => {
  assert.deepEqual(splitRegistryReference('registry.example.com:5000/ocp4/x'), {
    host: 'registry.example.com:5000',
    path: 'ocp4/x'
  });
});

test('server.js uses the shared parser, not the old second-colon splitter', () => {
  assert.doesNotMatch(SERVER, /split\(\/\\s\*:\\s\*\/,\s*2\)/);
  assert.match(SERVER, /parseImageContentSources/);
});

test('the real server parseMaybeYamlList no longer truncates the mirror at its port', () => {
  const start = SERVER.indexOf('function parseMaybeYamlList(');
  const end = SERVER.indexOf('function normalizeAgentInstaller(');
  assert.ok(start > 0 && end > start);
  const context = vm.createContext({
    parseImageContentSources,
    usableImageContentSources,
    result: null
  });
  vm.runInContext(
    `${SERVER.slice(start, end)}; result = parseMaybeYamlList('quay.io/a/b: registry.example.com:5000/ocp4/x');`,
    context
  );
  const result = JSON.parse(JSON.stringify(context.result));
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].mirrors, ['registry.example.com:5000/ocp4/x']);
});

test('the Airgap Architect state builder reads mappings through the same parser', () => {
  const start = SERVER.indexOf('function mapPreflightAgentToArchitectState(');
  const end = SERVER.indexOf('\nfunction ', start + 10);
  const body = SERVER.slice(start, end);
  assert.match(body, /parseMaybeYamlList\(config\.disconnected_registry\)/);
  assert.doesNotMatch(body, /includes\('mirrors:'\)/);
});
