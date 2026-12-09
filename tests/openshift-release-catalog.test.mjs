/**
 * Release modernization: one shared OpenShift release catalog.
 *
 *   1. The default is the newest minor Preflight has VALIDATED, never merely the newest published.
 *   2. The catalog lists releases; it can never make a release validated.
 *   3. Older validated releases (4.18 included) stay selectable, and a saved or typed value is
 *      never replaced.
 *   4. Offline: the bundled catalog works with no network and shows its own date.
 *   5. Refresh: fixed sources, GET only, and every failure leaves the bundled catalog in place.
 *   6. Artifacts for 4.21, 4.22 and 5.0 are generated and carry release-specific cautions.
 *
 * The real server.js and the real modules run. Nothing contacts Red Hat: the refresh tests use a
 * fake fetch or a local stub server.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';

import { loadServerFunctions } from './helpers/serverFunctions.mjs';
import { startPreflight, freePort } from './helpers/preflightServer.mjs';
import {
  CATALOG_FORMAT,
  CATALOG_STALE_DAYS,
  MAX_RELEASES_PER_MINOR,
  LEGACY_UNSET_RELEASE,
  getBundledCatalog,
  normalizeCatalog,
  lifecyclePhase,
  minorEntry,
  defaultMinor,
  recommendedDefaultRelease,
  RECOMMENDED_INSTALL_MINOR,
  latestGaMinor,
  classifyMinor,
  describeRelease,
  releaseChoices,
  resolveLatestPatch,
  toolDownloads
} from '../src/openshiftReleaseCatalog.mjs';
import {
  buildReleasePicker,
  applyReleasePick,
  describeResolution,
  PATCH_LATEST,
  PATCH_TYPED,
  PATCH_NONE
} from '../src/openshiftReleasePicker.mjs';
import {
  DEFAULT_GRAPH_URL,
  DEFAULT_LIFECYCLE_URL,
  parseLifecycle,
  parseGraphReleases,
  refreshReleaseCatalog
} from '../src/openshiftReleaseRefresh.mjs';
import { VALIDATED_MINORS, validateReleaseSelection } from '../src/openshiftReleaseMatrix.mjs';
import { validateImageSetConfiguration } from '../src/imagesetSchema.mjs';
import { checkDisconnectedInstall } from '../src/agentInstallChecks.mjs';

const require = createRequire(import.meta.url);
const yaml = require('js-yaml');

const NOW = new Date('2026-12-07T12:00:00Z');
const clone = (value) => JSON.parse(JSON.stringify(value));
const FIXTURES = new URL('./fixtures/openshift-install/', import.meta.url);
const readJson = (name) => JSON.parse(fs.readFileSync(new URL(name, FIXTURES), 'utf8'));
const CONNECTED = readJson('connected-4.18.input.json');
const DISCONNECTED = readJson('disconnected-4.18.5.input.json');

const server = loadServerFunctions([
  'validateAgentInstaller',
  'generateAgentInstallerFiles',
  'buildAgentInstallHandoff'
]);
const generate = (input, options) => clone(server.generateAgentInstallerFiles(clone(input), options));
const validate = (input, options) => clone(server.validateAgentInstaller(clone(input), options));
const POD = { checks: [{ id: 'openshift-install', status: 'fail' }, { id: 'oc', status: 'not_checked' }] };
const handoffOf = (input, disconnected = false) =>
  clone(server.buildAgentInstallHandoff(clone(input), { disconnected, now: NOW, prerequisites: POD }));
const row = (handoff, capabilityId, rowId) => handoff.capabilities.find((c) => c.id === capabilityId)?.rows.find((r) => r.id === rowId);

/** A catalog like the bundled one with one more, newer minor that Preflight has no profile for. */
function withNewerMinor(minor = '5.1', ga = '2026-11-20') {
  const base = getBundledCatalog();
  return normalizeCatalog({
    ...base,
    minors: [...base.minors, { minor, generallyAvailable: ga, fullSupportEnds: '2028-01-01', maintenanceEnds: '2029-01-01', releases: [`${minor}.2`, `${minor}.1`, `${minor}.0`] }]
  });
}

// ---- 1. Bundled catalog and defaults -----------------------------------------------------------

test('bundled catalog: valid, dated, and read from Red Hat sources it names', () => {
  const catalog = getBundledCatalog();
  assert.equal(catalog.format, CATALOG_FORMAT);
  assert.equal(catalog.source, 'bundled');
  assert.match(catalog.updatedAt, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(catalog.sources.some((s) => /access\.redhat\.com\/product-life-cycles/.test(s.url)));
  assert.ok(catalog.sources.some((s) => /api\.openshift\.com\/api\/upgrades_info/.test(s.url)));
  for (const minor of VALIDATED_MINORS) {
    const entry = minorEntry(catalog, minor);
    assert.ok(entry, `${minor} is in the bundled catalog`);
    assert.ok(entry.releases.length > 0);
    assert.equal(entry.stableChannel, `stable-${minor}`);
    assert.ok(entry.releases.length <= MAX_RELEASES_PER_MINOR);
    entry.releases.forEach((version) => assert.ok(version.startsWith(`${minor}.`) && !version.includes('-')));
  }
  assert.throws(() => { getBundledCatalog().minors.push({}); }, 'the catalog is frozen');
});

test('default: the newest GENERALLY AVAILABLE minor that Preflight validated (5.0 on 2026-12-07)', () => {
  assert.equal(defaultMinor(getBundledCatalog(), NOW), '5.0');
  const recommended = recommendedDefaultRelease(getBundledCatalog(), NOW);
  assert.equal(RECOMMENDED_INSTALL_MINOR, '4.22');
  assert.equal(recommended.minor, '4.22');
  assert.match(recommended.version, /^4\.22\.\d+$/);
  assert.notEqual(recommended.version, '4.22');
  assert.equal(recommended.recommended, true);
  assert.equal(recommended.latestGaMinor, '5.0');
  assert.equal(latestGaMinor(getBundledCatalog(), NOW), '5.0');
  assert.ok(VALIDATED_MINORS.includes(defaultMinor(getBundledCatalog(), NOW)));
  // Before 5.0 was generally available the default was the previous validated minor.
  assert.equal(defaultMinor(getBundledCatalog(), new Date('2026-10-01T00:00:00Z')), '4.22');
  assert.equal(defaultMinor(getBundledCatalog(), new Date('2026-03-01T00:00:00Z')), '4.21');
});

test('default: a newer published minor is offered, labelled not validated, and never the default', () => {
  const catalog = withNewerMinor('5.1');
  assert.equal(latestGaMinor(catalog, NOW), '5.1');
  assert.equal(defaultMinor(catalog, NOW), '5.0', 'the default stays the newest validated minor');
  const klass = classifyMinor('5.1', { catalog, now: NOW });
  assert.equal(klass.tier, 'unverified');
  assert.equal(klass.validated, false);
  assert.equal(klass.latestStable, true);
  assert.match(klass.label, /Latest stable, not validated by Preflight/);
  assert.equal(classifyMinor('5.0', { catalog, now: NOW }).tier, 'latest-stable');
  assert.match(classifyMinor('5.0', { catalog, now: NOW }).label, /Newest validated/, '5.0 is no longer the newest published');
  // Not-yet-generally-available minors are not offered at all.
  const future = withNewerMinor('5.2', '2027-03-01');
  assert.equal(minorEntry(future, '5.2').generallyAvailable, '2027-03-01');
  assert.ok(!releaseChoices({ catalog: future, now: NOW }).groups.flatMap((g) => g.minors).some((m) => m.minor === '5.2'));
});

test('a refreshed or hand-edited catalog can never validate a release', () => {
  const catalog = withNewerMinor('5.1');
  const result = validateReleaseSelection({ version: '5.1.2', architecture: 'amd64' });
  assert.equal(result.status, 'unverified', 'validation does not consult the catalog');
  assert.match(result.warnings.join(' '), /not one of the releases Preflight has validated/);
  assert.equal(describeRelease('5.1.2', { catalog, now: NOW }).validated, false);
});

test('choices: validated minors are grouped, 4.18 is kept as older supported, and a typed value is representable', () => {
  const choices = releaseChoices({ catalog: getBundledCatalog(), now: NOW });
  const byGroup = Object.fromEntries(choices.groups.map((g) => [g.id, g.minors.map((m) => m.minor)]));
  assert.deepEqual(byGroup['latest-stable'], ['5.0']);
  assert.deepEqual(byGroup.validated, ['4.22', '4.21', '4.20', '4.19']);
  assert.deepEqual(byGroup['older-supported'], ['4.18']);
  assert.equal(byGroup.unverified, undefined);
  assert.equal(choices.defaultMinor, '5.0');
  assert.equal(choices.updatedAt, getBundledCatalog().updatedAt);
  // A saved minor the catalog does not list still appears, so the select can show it.
  const typed = releaseChoices({ catalog: getBundledCatalog(), now: NOW, current: '5.3' });
  assert.ok(typed.groups.find((g) => g.id === 'unverified').minors.some((m) => m.minor === '5.3' && /not in the catalog/.test(m.label)));
});

test('lifecycle phase is computed from dates, with an injectable clock', () => {
  const entry = minorEntry(getBundledCatalog(), '4.19');
  assert.equal(lifecyclePhase(entry, new Date('2025-07-01')), 'full');
  assert.equal(lifecyclePhase(entry, new Date('2026-06-01')), 'maintenance');
  assert.equal(lifecyclePhase(entry, new Date('2027-06-01')), 'end-of-life');
  assert.equal(lifecyclePhase(entry, new Date('2025-01-01')), 'not-ga');
  assert.equal(lifecyclePhase(minorEntry(getBundledCatalog(), '4.18'), NOW), 'eus');
  assert.equal(lifecyclePhase(null, NOW), 'unknown');
});

// ---- 2. Never trust a catalog's shape ---------------------------------------------------------

test('normalizeCatalog drops anything that is not a stable release of its own minor', () => {
  const catalog = normalizeCatalog({
    format: 1,
    updatedAt: '2026-12-07',
    sources: [{ id: 'ok', url: 'https://example.invalid/x' }, { id: 'bad', url: 'javascript:alert(1)' }],
    minors: [
      { minor: '5.0', generallyAvailable: '2026-11-03', releases: ['5.0.3', '5.0.2-rc.1', '4.22.1', '5.0.2; rm -rf /', '<b>5.0.9</b>', '5.0.2', '5.0.3'] },
      { minor: '4.17', generallyAvailable: '2024-10-01', releases: ['4.17.9'] },
      { minor: 'x.y', generallyAvailable: '2026-01-01', releases: ['1.2.3'] },
      { minor: '4.19', generallyAvailable: 'soon', releases: ['4.19.1'] },
      { minor: '4.20', generallyAvailable: '2025-10-21', releases: [] }
    ]
  });
  assert.deepEqual(catalog.minors.map((m) => m.minor), ['5.0']);
  assert.deepEqual([...catalog.minors[0].releases], ['5.0.3', '5.0.2']);
  assert.deepEqual(catalog.sources.map((s) => s.id), ['ok']);
  assert.equal(normalizeCatalog({ format: 2, updatedAt: '2026-01-01', minors: [] }), null);
  assert.equal(normalizeCatalog({ format: 1, updatedAt: 'yesterday', minors: [] }), null);
  assert.equal(normalizeCatalog(null), null);
  assert.equal(normalizeCatalog({ format: 1, updatedAt: '2026-01-01', minors: 'no' }), null);
});

// ---- 3. Selection is never rewritten ---------------------------------------------------------

test('a saved or imported release is described, never changed', () => {
  for (const saved of ['4.18', '4.18.5', '4.20.1-rc.2', '4.19.99', '5.7']) {
    const picker = buildReleasePicker({ value: saved, catalog: getBundledCatalog(), now: NOW });
    assert.equal(applyReleasePick({ kind: undefined, current: saved }).version, saved);
    assert.equal(applyReleasePick({ kind: 'patch', pick: PATCH_TYPED, current: saved }).changed, false);
    assert.ok(picker.status.text.length > 0, saved);
  }
  const old = buildReleasePicker({ value: '4.18.5', catalog: getBundledCatalog(), now: NOW });
  assert.equal(old.selectedMinor, '4.18');
  assert.equal(old.patchValue, PATCH_TYPED, '4.18.5 is older than the catalog list, shown as typed');
  assert.equal(old.status.tone, 'ok');
  assert.match(old.status.text, /Older supported/);
  assert.ok(old.patchOptions.some((o) => o.value === PATCH_TYPED && /4\.18\.5 \(typed\)/.test(o.label)));
  // An old selection is not nagged to move to the new default.
  assert.doesNotMatch(`${old.status.text} ${old.status.note} ${old.hint}`, /5\.0|newer|upgrade|move to/i);
  // A listed release is shown as itself.
  const listed = resolveLatestPatch('4.22').version;
  assert.equal(buildReleasePicker({ value: listed, now: NOW }).patchValue, listed);
});

test('picker: minor picks, patch picks and "latest stable patch" resolve to an exact release you can read', () => {
  const catalog = getBundledCatalog();
  const minor = applyReleasePick({ kind: 'minor', pick: '4.21', current: '5.0', catalog });
  assert.deepEqual({ version: minor.version, changed: minor.changed }, { version: '4.21', changed: true });
  const latest = applyReleasePick({ kind: 'patch', pick: PATCH_LATEST, current: '4.21', catalog });
  assert.equal(latest.version, minorEntry(catalog, '4.21').releases[0]);
  assert.deepEqual(latest.resolvedFrom, { source: 'bundled', updatedAt: catalog.updatedAt, channel: 'stable-4.21' });
  assert.match(describeResolution(latest.version, latest.resolvedFrom), new RegExp(`Resolved to ${latest.version} .*bundled release catalog of ${catalog.updatedAt}`));
  assert.equal(describeResolution('4.21.1', null), '');
  const exact = applyReleasePick({ kind: 'patch', pick: minorEntry(catalog, '4.21').releases[2], current: '4.21', catalog });
  assert.equal(exact.version, minorEntry(catalog, '4.21').releases[2]);
  assert.equal(applyReleasePick({ kind: 'patch', pick: PATCH_NONE, current: '4.21.7', catalog }).version, '4.21');
  // A patch of another minor, a junk value, or a patch with no minor chosen changes nothing.
  assert.equal(applyReleasePick({ kind: 'patch', pick: '4.22.1', current: '4.21', catalog }).changed, false);
  assert.equal(applyReleasePick({ kind: 'patch', pick: 'latest', current: '4.21', catalog }).changed, false);
  assert.equal(applyReleasePick({ kind: 'patch', pick: '4.21.1', current: '', catalog }).changed, false);
  assert.equal(applyReleasePick({ kind: 'minor', pick: '5.0; drop', current: '4.21', catalog }).changed, false);
});

test('picker: connected offers latest-patch and Refresh; disconnected offers neither and never claims a mirror', () => {
  const connected = buildReleasePicker({ value: '5.0', disconnected: false, now: NOW });
  assert.ok(connected.patchOptions.some((o) => o.value === PATCH_LATEST));
  assert.equal(connected.canRefresh, true);
  assert.match(connected.hint, /Choose Latest stable patch or an exact release/);
  assert.match(connected.hint, /will not write an executable mirror plan/);
  const offline = buildReleasePicker({ value: '5.0', disconnected: true, now: NOW });
  assert.ok(!offline.patchOptions.some((o) => o.value === PATCH_LATEST));
  assert.equal(offline.canRefresh, false);
  assert.match(offline.hint, /exact release you mirrored/);
  assert.match(offline.hint, /not what is in your mirror/);
  assert.equal(applyReleasePick({ kind: 'patch', pick: PATCH_LATEST, current: '5.0', disconnected: true }).changed, false);
  const exact = buildReleasePicker({ value: '5.0.3', disconnected: true, now: NOW });
  assert.match(exact.hint, /cannot see your registry/);
  assert.doesNotMatch(JSON.stringify(exact), /is mirrored|has been mirrored/);
  // The bundled date is always shown, and an old one says so.
  assert.match(exact.stamp, /Bundled release catalog, updated \d{4}-\d{2}-\d{2}/);
  const stale = buildReleasePicker({ value: '5.0.3', disconnected: true, now: new Date(Date.parse(`${getBundledCatalog().updatedAt}T00:00:00Z`) + (CATALOG_STALE_DAYS + 5) * 86400000) });
  assert.match(stale.staleNote, /days old\. Type the exact release you need/);
});

test('picker: tiers are distinguishable and unsupported or invalid values are called out', () => {
  const tone = (value) => buildReleasePicker({ value, now: NOW }).status;
  assert.match(tone('5.0').text, /Latest stable, validated/);
  assert.match(tone('4.22').text, /Validated/);
  assert.match(tone('4.18').text, /Older supported/);
  assert.equal(tone('5.4').tone, 'warn');
  assert.match(tone('5.4').text, /Not validated/);
  assert.equal(tone('4.17.1').tone, 'error');
  assert.match(tone('4.17.1').text, /refused/);
  assert.equal(tone('banana').tone, 'error');
  assert.equal(tone('').tone, 'error');
});

// ---- 4. Tool downloads -----------------------------------------------------------------------

test('tool downloads: exact releases point at the release directory; a minor says it is a moving target', () => {
  const amd = toolDownloads({ version: '5.0.3', architecture: 'amd64' });
  assert.equal(amd.directoryUrl, 'https://mirror.openshift.com/pub/openshift-v4/x86_64/clients/ocp/5.0.3/');
  assert.equal(amd.installerUrl, `${amd.directoryUrl}openshift-install-linux-5.0.3.tar.gz`);
  assert.equal(amd.clientUrl, `${amd.directoryUrl}openshift-client-linux-5.0.3.tar.gz`);
  assert.match(amd.ocMirrorPage, /^https:\/\/console\.redhat\.com\/openshift\/downloads$/);
  assert.match(toolDownloads({ version: '4.22.24', architecture: 'arm64' }).directoryUrl, /\/aarch64\/clients\/ocp\/4\.22\.24\/$/);
  assert.match(toolDownloads({ version: '4.18.56', architecture: 'ppc64le' }).directoryUrl, /\/ppc64le\//);
  assert.match(toolDownloads({ version: '5.0.3', architecture: 's390x' }).directoryUrl, /\/s390x\//);
  const minor = toolDownloads({ version: '5.0' });
  assert.equal(minor.directoryUrl, 'https://mirror.openshift.com/pub/openshift-v4/x86_64/clients/ocp/stable-5.0/');
  assert.equal(minor.exact, false);
  assert.equal(minor.installerUrl, `${minor.directoryUrl}openshift-install-linux.tar.gz`);
  assert.match(minor.note, /whatever Red Hat has made newest in stable-5\.0/);
  assert.equal(toolDownloads({ version: 'nope' }), null);
});

// ---- 5. Refresh ------------------------------------------------------------------------------

const LIFECYCLE_BODY = {
  data: [{
    name: 'OpenShift Container Platform 4',
    versions: [
      { name: '4.17', phases: [{ name: 'General availability', date: '2024-10-01T00:00:00.000Z' }] },
      { name: '4.22', phases: [{ name: 'General availability', date: '2026-06-09T00:00:00.000Z' }, { name: 'Full support', date: '2026-12-31T00:00:00.000Z' }, { name: 'Maintenance support', date: '2027-12-31T00:00:00.000Z' }, { name: 'Extended update support Term 3', date: '2029-06-30T00:00:00.000Z' }] },
      { name: '5.0', phases: [{ name: 'General availability', date: '2026-11-03T00:00:00.000Z' }, { name: 'Full support', date: '2027-11-30T00:00:00.000Z' }, { name: 'Maintenance support', date: '2028-11-30T00:00:00.000Z' }] },
      { name: '5.1', phases: [{ name: 'General availability', date: '2026-12-01T00:00:00.000Z' }] },
      { name: '5.2', phases: [{ name: 'General availability', date: '2027-05-01T00:00:00.000Z' }] },
      { name: '4.20&evil=1', phases: [{ name: 'General availability', date: '2025-10-21T00:00:00.000Z' }] }
    ]
  }]
};
const graphFor = (channel) => ({
  '4.22': { nodes: [{ version: '4.22.24' }, { version: '4.22.22' }, { version: '4.22.23-rc.1' }, { version: '4.21.9' }] },
  '5.0': { nodes: [{ version: '5.0.3' }, { version: '5.0.1' }, { version: '5.0.0' }] },
  '5.1': { nodes: [{ version: '5.1.0' }] }
})[channel.replace('stable-', '')];

function fakeFetch({ lifecycle = () => LIFECYCLE_BODY, graph = (channel) => graphFor(channel), calls = [] } = {}) {
  const impl = async (url, init) => {
    calls.push({ url: String(url), method: init?.method, headers: init?.headers });
    const parsed = new URL(url);
    let body;
    if (parsed.hostname === 'access.redhat.com') body = lifecycle();
    else if (parsed.hostname === 'api.openshift.com') body = graph(parsed.searchParams.get('channel'));
    else throw new Error(`unexpected host ${parsed.hostname}`);
    if (body instanceof Error) throw body;
    if (body === undefined) return { ok: false, status: 404, body: null, text: async () => '' };
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return { ok: true, status: 200, body: null, text: async () => text };
  };
  impl.calls = calls;
  return impl;
}

test('refresh: reads two fixed sources with GET and no credential, builds a catalog marked refreshed', async () => {
  const fetchImpl = fakeFetch();
  const result = await refreshReleaseCatalog({ fetchImpl, now: NOW, base: getBundledCatalog(), env: {} });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.catalog.source, 'refreshed');
  assert.equal(result.catalog.updatedAt, '2026-12-07');
  assert.deepEqual(result.catalog.minors.map((m) => m.minor), ['4.22', '5.0', '5.1']);
  assert.deepEqual([...minorEntry(result.catalog, '5.0').releases], ['5.0.3', '5.0.1', '5.0.0']);
  assert.deepEqual([...minorEntry(result.catalog, '4.22').releases], ['4.22.24', '4.22.22'], 'prereleases and other minors are dropped');
  assert.equal(minorEntry(result.catalog, '5.2'), null, 'a minor that is not yet generally available is left out');
  assert.equal(minorEntry(result.catalog, '4.17'), null, 'older than the oldest minor Preflight lists');
  const urls = fetchImpl.calls.map((c) => c.url);
  assert.ok(urls[0].startsWith(DEFAULT_LIFECYCLE_URL));
  urls.slice(1).forEach((url) => {
    assert.ok(url.startsWith(`${DEFAULT_GRAPH_URL}?channel=stable-`), url);
    assert.match(url, /^https:\/\/api\.openshift\.com\/api\/upgrades_info\/v1\/graph\?channel=stable-\d+\.\d+&arch=amd64$/);
  });
  fetchImpl.calls.forEach((call) => {
    assert.equal(call.method, 'GET');
    assert.deepEqual(Object.keys(call.headers), ['Accept'], 'no credential is sent');
  });
});

test('refresh: a newer minor appears as not validated and the default does not move', async () => {
  const result = await refreshReleaseCatalog({ fetchImpl: fakeFetch(), now: NOW, base: getBundledCatalog(), env: {} });
  assert.equal(latestGaMinor(result.catalog, NOW), '5.1');
  assert.equal(defaultMinor(result.catalog, NOW), '5.0');
  assert.equal(classifyMinor('5.1', { catalog: result.catalog, now: NOW }).tier, 'unverified');
  assert.equal(describeRelease('5.1.0', { catalog: result.catalog, now: NOW }).validated, false);
});

test('refresh: offline, an HTTP error, junk, an oversized reply and a timeout all fail cleanly', async () => {
  const dead = Object.assign(new Error('getaddrinfo ENOTFOUND access.redhat.com'), { code: 'ENOTFOUND' });
  const cases = [
    ['offline', fakeFetch({ lifecycle: () => dead })],
    ['http 503', async () => ({ ok: false, status: 503, body: null, text: async () => '' })],
    ['not json', fakeFetch({ lifecycle: () => '<html>proxy login</html>' })],
    ['timeout', async () => { throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }); }],
    ['huge', async () => ({ ok: true, status: 200, body: null, text: async () => 'x'.repeat(9 * 1024 * 1024) })],
    ['no GA minors', fakeFetch({ lifecycle: () => ({ data: [{ name: 'OpenShift Container Platform 4', versions: [] }] }) })]
  ];
  for (const [name, fetchImpl] of cases) {
    const result = await refreshReleaseCatalog({ fetchImpl, now: NOW, base: getBundledCatalog(), env: {} });
    assert.equal(result.ok, false, name);
    assert.equal(result.catalog, null, name);
    assert.ok(result.error.length > 0, name);
    assert.doesNotMatch(result.error, /stack|at \S+\.mjs/);
  }
  assert.equal((await refreshReleaseCatalog({ fetchImpl: null, now: NOW, env: {} }).then((r) => r.ok)), false, 'no fetch at all');
  // The bundled catalog is untouched by a failure.
  assert.equal(getBundledCatalog().source, 'bundled');
});

test('refresh: a minor whose update graph cannot be read keeps the bundled list, or is left out, and says so', async () => {
  const flaky = fakeFetch({ graph: (channel) => (channel === 'stable-5.0' ? new Error('reset') : channel === 'stable-5.1' ? { nodes: [] } : graphFor(channel)) });
  const result = await refreshReleaseCatalog({ fetchImpl: flaky, now: NOW, base: getBundledCatalog(), env: {} });
  assert.equal(result.ok, true);
  assert.deepEqual([...minorEntry(result.catalog, '5.0').releases], [...minorEntry(getBundledCatalog(), '5.0').releases], 'the bundled list was kept');
  assert.equal(minorEntry(result.catalog, '5.1'), null, 'no releases anywhere: left out, never invented');
  assert.ok(result.warnings.some((w) => /stable-5\.0: releases could not be read/.test(w)));
  assert.ok(result.warnings.some((w) => /stable-5\.0: the bundled release list was kept/.test(w)));
  assert.ok(result.warnings.some((w) => /stable-5\.1: no releases found/.test(w)));
});

test('refresh: only a plain X.Y minor from Red Hat can reach a query string, and the sources can be pointed at an internal mirror', async () => {
  const calls = [];
  await refreshReleaseCatalog({ fetchImpl: fakeFetch({ calls }), now: NOW, base: null, env: {} });
  assert.ok(!calls.some((c) => /evil|%26|&evil/.test(c.url)), 'a hostile minor name from the reply never reaches a URL');
  const custom = [];
  await refreshReleaseCatalog({
    fetchImpl: async (url, init) => { custom.push(String(url)); return fakeFetch()(url.replace('mirror.internal.invalid/lifecycle', 'access.redhat.com/x'), init); },
    now: NOW,
    env: { ADO_RELEASE_LIFECYCLE_URL: 'https://mirror.internal.invalid/lifecycle', ADO_RELEASE_GRAPH_URL: 'https://api.openshift.com/internal/graph' }
  });
  assert.ok(custom[0].startsWith('https://mirror.internal.invalid/lifecycle'));
  assert.ok(custom[1].startsWith('https://api.openshift.com/internal/graph?channel=stable-'));
  assert.deepEqual(parseLifecycle({ data: [] }, { now: NOW }), []);
  assert.deepEqual(parseGraphReleases({ nodes: [{ version: '5.0.1' }, { version: '5.0.1' }, { version: '5.0.x' }, {}] }, '5.0'), ['5.0.1']);
});

// ---- 6. The real server routes ---------------------------------------------------------------

let stub;
let stubPort;
const stubHits = [];
let preflight;
let offline;
const call = async (instance, route, init) => {
  const response = await fetch(`http://127.0.0.1:${instance.port}${route}`, init);
  return { status: response.status, json: await response.json(), headers: response.headers };
};

before(async () => {
  stubPort = await freePort();
  stub = http.createServer((req, res) => {
    stubHits.push({ method: req.method, url: req.url, auth: req.headers.authorization || '' });
    res.setHeader('Content-Type', 'application/json');
    if (req.url.startsWith('/lifecycle')) res.end(JSON.stringify(LIFECYCLE_BODY));
    else res.end(JSON.stringify(graphFor(new URL(req.url, 'http://x').searchParams.get('channel')) || { nodes: [] }));
  });
  await new Promise((resolve) => stub.listen(stubPort, '127.0.0.1', resolve));
  preflight = await startPreflight({
    env: {
      ADO_RELEASE_LIFECYCLE_URL: `http://127.0.0.1:${stubPort}/lifecycle`,
      ADO_RELEASE_GRAPH_URL: `http://127.0.0.1:${stubPort}/graph`
    }
  });
  offline = await startPreflight({
    env: {
      ADO_RELEASE_LIFECYCLE_URL: `http://127.0.0.1:${await freePort()}/lifecycle`,
      ADO_RELEASE_GRAPH_URL: `http://127.0.0.1:${await freePort()}/graph`
    }
  });
});

after(async () => {
  await preflight?.stop();
  await offline?.stop();
  await new Promise((resolve) => stub?.close(resolve));
});

test('server: GET catalog works with no network and reports the bundled date and the default', async () => {
  const { status, json, headers } = await call(offline, '/api/openshift-releases/catalog');
  assert.equal(status, 200);
  assert.equal(headers.get('cache-control'), 'no-store');
  assert.equal(json.catalog.source, 'bundled');
  assert.equal(json.catalog.updatedAt, getBundledCatalog().updatedAt);
  assert.equal(json.choices.defaultMinor, defaultMinor());
  assert.deepEqual(json.validatedMinors, [...VALIDATED_MINORS]);
});

test('server: refresh success returns a refreshed catalog and ignores anything in the request', async () => {
  stubHits.length = 0;
  const { status, json } = await call(preflight, '/api/openshift-releases/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer should-never-be-forwarded' },
    body: JSON.stringify({ url: 'http://127.0.0.1:9/never', lifecycleUrl: 'http://127.0.0.1:9/never', channel: '../../etc/passwd' })
  });
  assert.equal(status, 200);
  assert.equal(json.ok, true);
  assert.equal(json.catalog.source, 'refreshed');
  assert.ok(json.catalog.minors.some((m) => m.minor === '5.0' && m.releases[0] === '5.0.3'));
  assert.equal(json.choices.defaultMinor, '5.0');
  assert.ok(stubHits.length >= 2);
  stubHits.forEach((hit) => {
    assert.equal(hit.method, 'GET');
    assert.equal(hit.auth, '', 'no credential is forwarded');
    assert.doesNotMatch(hit.url, /never|passwd/);
  });
});

test('server: refresh failure is a normal reply that keeps the bundled catalog', async () => {
  const { status, json } = await call(offline, '/api/openshift-releases/refresh', { method: 'POST' });
  assert.equal(status, 200);
  assert.equal(json.ok, false);
  assert.match(json.error, /Red Hat release dates could not be read/);
  assert.equal(json.bundledUpdatedAt, getBundledCatalog().updatedAt);
  assert.equal(json.catalog, undefined);
  assert.doesNotMatch(JSON.stringify(json), /127\.0\.0\.1/, 'an internal address is not echoed');
});

// ---- 7. Artifacts and version-specific validation --------------------------------------------

const withRelease = (base, version, extra = {}) => ({ ...clone(base), openshift_version: version, ...extra });

test('artifacts: 4.21, 4.22 and 5.0 generate install-config, agent-config and a valid imageset', () => {
  for (const version of ['4.18.5', '4.21.44', '4.22.24', '5.0.3']) {
    const result = generate(withRelease(DISCONNECTED, version), { disconnected: true });
    assert.equal(result.valid, true, `${version}: ${(result.errors || []).join('\n')}`);
    const install = yaml.load(result.installConfig);
    assert.equal(install.platform.baremetal.apiVIPs[0], DISCONNECTED.api_vip, version);
    assert.ok(result.agentConfig.includes('rendezvousIP'), version);
    const imageset = yaml.load(result.artifacts.imageset);
    assert.deepEqual(validateImageSetConfiguration(imageset).issues, [], version);
    const [channel] = imageset.mirror.platform.channels;
    assert.equal(channel.name, `stable-${version.split('.').slice(0, 2).join('.')}`, version);
    assert.equal(channel.minVersion, version);
    assert.equal(channel.maxVersion, version);
    assert.equal(imageset.apiVersion, 'mirror.openshift.io/v2alpha1');
    assert.ok(!('metadata' in imageset) && !('storageConfig' in imageset));
    assert.ok(!('architectures' in imageset.mirror.platform), 'amd64 keeps the default shape');
    assert.deepEqual(validateReleaseSelection({ version, architecture: 'amd64' }).errors, [], version);
  }
});

test('artifacts: single node 5.0 uses platform none and no VIPs, like every other validated release', () => {
  const sno = { ...withRelease(CONNECTED, '5.0.3'), topology: 'sno', api_vip: '', ingress_vip: '', nodes: [clone(CONNECTED.nodes[0])] };
  const result = generate(sno, { disconnected: false });
  assert.equal(result.valid, true, (result.errors || []).join('\n'));
  const install = yaml.load(result.installConfig);
  assert.deepEqual(install.platform, { none: {} });
});

test('artifacts: non-amd64 5.0 keeps architectures, and 5.0.0 on IBM Z is warned about', () => {
  const arm = generate(withRelease(CONNECTED, '5.0.3', { architecture: 'arm64' }), { disconnected: false });
  assert.equal(arm.valid, true, (arm.errors || []).join('\n'));
  assert.match(arm.artifacts.imageset, /architectures:\s*\n\s*- arm64/);
  const info = validateReleaseSelection({ version: '5.0.3', architecture: 'arm64' }).checks.find((c) => c.id === 'release-caution-ocmirror-architectures-deprecated-50');
  assert.equal(info.status, 'info');
  assert.match(info.detail, /deprecates mirror\.platform\.architectures/);
  const z0 = validateReleaseSelection({ version: '5.0.0', architecture: 's390x' });
  assert.match(z0.warnings.join(' '), /IBM Z .* resolved in 5\.0\.1/);
  const z1 = validateReleaseSelection({ version: '5.0.1', architecture: 's390x' });
  assert.ok(!z1.warnings.some((w) => /resolved in 5\.0\.1/.test(w)));
  const amd = validateReleaseSelection({ version: '5.0.0', architecture: 'amd64' });
  assert.deepEqual(amd.warnings, []);
  assert.ok(!amd.checks.some((c) => c.id.startsWith('release-caution-')));
});

test('validation: unvalidated releases warn, never silently pass, and older ones stay supported', () => {
  const unverified = validate(withRelease(CONNECTED, '5.1.0'), { disconnected: false });
  assert.equal(unverified.valid, true);
  assert.match(unverified.warnings.join(' '), /5\.1 is not one of the releases Preflight has validated/);
  assert.match(unverified.warnings.join(' '), /5\.0 field set/);
  const old = validate(withRelease(CONNECTED, '4.18.56'), { disconnected: false });
  assert.equal(old.valid, true);
  assert.ok(!old.warnings.some((w) => /validated/.test(w)));
  const tooOld = validate(withRelease(CONNECTED, '4.17.9'), { disconnected: false });
  assert.equal(tooOld.valid, false);
  assert.match(tooOld.errors.join(' '), /older than the releases Preflight generates installation files for/);
});

test('disconnected: an exact release is required, a minor is refused, and nothing says it was mirrored', () => {
  const minor = validate({ ...withRelease(DISCONNECTED, '5.0'), disconnected: true }, { disconnected: true });
  assert.equal(minor.valid, false);
  assert.match(minor.errors.join(' '), /needs the exact release that was mirrored \(major\.minor\.patch\)\. "5\.0" names only a minor version/);
  const exact = validate(withRelease(DISCONNECTED, '5.0.3'), { disconnected: true });
  assert.equal(exact.valid, true, (exact.errors || []).join('\n'));
  assert.doesNotMatch(JSON.stringify(exact), /has been mirrored|was mirrored successfully/);
  const checks = checkDisconnectedInstall(withRelease(DISCONNECTED, '5.0.3'), { now: NOW });
  assert.equal(checks.checks.find((r) => r.id === 'release-version').status, 'pass');
});

test('handoff: a connected minor-only release warns on its own row, an exact one passes, and the tools are linked', () => {
  const minor = handoffOf(withRelease(CONNECTED, '5.0'));
  assert.equal(row(minor, 'cluster', 'release-exact').status, 'warn');
  assert.match(row(minor, 'cluster', 'release-exact').detail, /Latest stable patch/);
  const exact = handoffOf(withRelease(CONNECTED, '5.0.3'));
  assert.equal(row(exact, 'cluster', 'release-exact').status, 'pass');
  assert.equal(row(exact, 'cluster', 'release-supported').status, 'pass');
  const tool = exact.artifacts.find((a) => a.id === 'tool-openshift-install');
  assert.ok(tool, 'installer tool row exists');
  assert.doesNotMatch(tool.detail, /https:\/\/mirror\.openshift\.com/, 'primary inventory does not expose raw download URLs');
  assert.match(tool.detail, /Installation Tools/);
  const step = exact.steps.find((s) => s.label === 'Prepare the installer tools');
  assert.match(step.detail, /Installation Tools|Download & Prepare|Upload & Prepare/);
  const minorStep = minor.steps.find((s) => s.label === 'Prepare the installer tools');
  assert.match(minorStep.detail, /Installation Tools/);
  // A disconnected install has no duplicate exactness row: the mirror checks own it.
  assert.equal(row(handoffOf(withRelease(DISCONNECTED, '5.0.3'), true), 'cluster', 'release-exact'), undefined);
});

test('a blank release is a failed row on the form, not a quiet default, and the legacy meaning is named', () => {
  const blank = handoffOf({ ...clone(CONNECTED), openshift_version: '' });
  assert.equal(row(blank, 'cluster', 'defaulted-openshift_version').status, 'fail');
  const validation = validate({ ...clone(CONNECTED), openshift_version: '' }, { disconnected: false });
  assert.equal(validation.config.openshift_version, defaultMinor(), 'the validator fills the shared default; the readiness row reports it');
  assert.equal(LEGACY_UNSET_RELEASE, '4.18');
});

test('no source text names a stale release as the example or the default', () => {
  const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const app = read('src/App.jsx');
  assert.doesNotMatch(app, /Preflight writes installation files for 4\.18 to 4\.20/);
  assert.doesNotMatch(app, /openshift_version: '4\.18'/);
  assert.doesNotMatch(app, /\['4\.18', '4\.19', '4\.20', '4\.21', '4\.22'\]/);
  assert.doesNotMatch(app, /placeholder="4\.18\.8"/);
  const serverSource = read('server.js');
  assert.doesNotMatch(serverSource, /openshift_version \|\| '4\.18'/);
  assert.doesNotMatch(serverSource, /selectReleaseProfile\('4\.20'\)/);
});
