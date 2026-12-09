import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  appsDomainAfterApiChange,
  appsDomainFillWhenIdle,
  appsDomainFollowingSuggestion,
  appsDomainFromApiUrl,
  appsDomainFromInfrastructure,
  appsDomainInputValue,
  appsDomainState,
  cleanAppsDomain,
  compareDetectedAppsDomain,
  payloadManualFlag,
  suggestAppsDomain,
  typedAppsDomain,
  validateAppsDomain
} from '../src/appsDomain.mjs';

const API = 'https://api.ocp-dev.dev.rhlab:6443';
const APPS = 'apps.ocp-dev.dev.rhlab';

test('the reported case: the API URL suggests the apps domain', () => {
  assert.equal(appsDomainFromApiUrl(API), APPS);
  assert.deepEqual(suggestAppsDomain({ apiHost: API, domain: 'prod.rhlab' }), { value: APPS, source: 'api-url' });
});

test('the API URL wins over the infrastructure domain, which is only the fallback', () => {
  assert.equal(suggestAppsDomain({ apiHost: API, domain: 'prod.rhlab' }).value, APPS);
  assert.deepEqual(suggestAppsDomain({ apiHost: '', domain: 'prod.rhlab' }), { value: 'apps.prod.rhlab', source: 'infrastructure' });
  assert.deepEqual(suggestAppsDomain({ apiHost: 'https://10.0.0.5:6443', domain: 'prod.rhlab' }), { value: 'apps.prod.rhlab', source: 'infrastructure' });
  assert.deepEqual(suggestAppsDomain({ apiHost: '', domain: '' }), { value: '', source: '' });
});

test('API URL spellings: scheme, port, path, case and a missing scheme', () => {
  assert.equal(appsDomainFromApiUrl('api.ocp-dev.dev.rhlab'), APPS);
  assert.equal(appsDomainFromApiUrl('HTTPS://API.OCP-DEV.DEV.RHLAB:6443/'), APPS);
  assert.equal(appsDomainFromApiUrl('https://api.ocp-dev.dev.rhlab/some/path?x=1'), APPS);
  // Half-typed addresses give nothing instead of a wrong guess.
  assert.equal(appsDomainFromApiUrl('https://api.'), '');
  assert.equal(appsDomainFromApiUrl('https://api.ocp'), '');
  assert.equal(appsDomainFromApiUrl('https://console.ocp-dev.dev.rhlab'), '');
  assert.equal(appsDomainFromApiUrl(''), '');
});

test('the infrastructure derivation is the one the server and the collection use', () => {
  assert.equal(appsDomainFromInfrastructure('prod.rhlab'), 'apps.prod.rhlab');
  assert.equal(appsDomainFromInfrastructure('apps.prod.rhlab'), 'apps.prod.rhlab');
  assert.equal(appsDomainFromInfrastructure('.prod.rhlab.'), 'apps.prod.rhlab');
  assert.equal(appsDomainFromInfrastructure(''), '');
});

test('typing character by character keeps every character, including a dot at a label boundary', () => {
  let field = '';
  for (const char of APPS) {
    field = typedAppsDomain(field + char);
    // Whatever has been typed so far is what is shown. Nothing is stripped or rewritten.
    assert.equal(field, APPS.slice(0, field.length));
  }
  assert.equal(field, APPS);
  // The exact stuck point from the bug report: "apps.ocp-dev" then ".".
  assert.equal(typedAppsDomain('apps.ocp-dev.'), 'apps.ocp-dev.');
  assert.equal(typedAppsDomain('.apps'), '.apps');
});

test('pasting drops only whitespace, and clearing is allowed', () => {
  assert.equal(typedAppsDomain('  apps.ocp-dev.dev.rhlab\n'), APPS);
  assert.equal(typedAppsDomain(''), '');
  assert.equal(typedAppsDomain(undefined), '');
  // The field shows what is stored: no hidden fallback that makes it impossible to clear.
  assert.equal(appsDomainInputValue(''), '');
  assert.equal(appsDomainInputValue(undefined), '');
  assert.equal(appsDomainInputValue(APPS), APPS);
});

test('the settled value drops a scheme, a path and edge dots, but not case', () => {
  assert.equal(cleanAppsDomain(' .apps.ocp-dev.dev.rhlab. '), APPS);
  assert.equal(cleanAppsDomain('https://apps.ocp-dev.dev.rhlab/console'), APPS);
  assert.equal(cleanAppsDomain('Apps.Example.COM'), 'Apps.Example.COM');
});

test('validation covers the whole domain and never runs on a half-typed value in the field', () => {
  assert.deepEqual(validateAppsDomain(''), { valid: true, message: '' });
  assert.equal(validateAppsDomain(APPS).valid, true);
  assert.equal(validateAppsDomain('apps').valid, false);
  assert.match(validateAppsDomain('apps').message, /full apps domain/i);
  assert.equal(validateAppsDomain('apps..rhlab').valid, false);
  assert.match(validateAppsDomain('apps..rhlab').message, /two dots/i);
  assert.equal(validateAppsDomain('-apps.rhlab').valid, false);
  assert.equal(validateAppsDomain('apps.rh lab').valid, true, 'whitespace is cleaned before it is checked');
  assert.equal(validateAppsDomain('apps.rh_lab').valid, false);
  assert.equal(validateAppsDomain(`${'a'.repeat(64)}.rhlab`).valid, false);
  assert.equal(validateAppsDomain(`${'a.'.repeat(130)}rhlab`).valid, false);
});

test('state: empty, suggested, manual', () => {
  assert.equal(appsDomainState({ value: '', apiHost: API }), 'empty');
  assert.equal(appsDomainState({ value: APPS, apiHost: API }), 'suggested');
  assert.equal(appsDomainState({ value: 'APPS.OCP-DEV.DEV.RHLAB', apiHost: API }), 'suggested');
  assert.equal(appsDomainState({ value: 'apps.mine.example.test', apiHost: API }), 'manual');
  assert.equal(appsDomainState({ value: 'apps.mine.example.test', apiHost: '', domain: '' }), 'manual');
});

test('payload contract is unchanged: manual means non-empty and different from the infrastructure derivation', () => {
  assert.equal(payloadManualFlag({ value: APPS, domain: 'prod.rhlab' }), true);
  assert.equal(payloadManualFlag({ value: 'apps.prod.rhlab', domain: 'prod.rhlab' }), false);
  assert.equal(payloadManualFlag({ value: '', domain: 'prod.rhlab' }), false);
  assert.equal(payloadManualFlag({ value: APPS, domain: '' }), false, 'no derivation to differ from');
});

test('a suggestion follows the API URL; a value the user chose never does', () => {
  const other = 'https://api.other.example.test:6443';
  // Empty or equal to the previous suggestion: follows.
  assert.deepEqual(
    appsDomainAfterApiChange({ current: APPS, previousApiHost: API, nextApiHost: other, domain: 'prod.rhlab' }),
    { value: 'apps.other.example.test', changed: true, followed: true }
  );
  assert.equal(appsDomainAfterApiChange({ current: '', previousApiHost: '', nextApiHost: API, domain: '' }).value, APPS);
  // Chosen by the user: stays.
  const kept = appsDomainAfterApiChange({ current: 'apps.mine.example.test', previousApiHost: API, nextApiHost: other, domain: 'prod.rhlab' });
  assert.deepEqual(kept, { value: 'apps.mine.example.test', changed: false, followed: false });
});

test('typing the API URL character by character keeps a suggestion in step and never touches a manual value', () => {
  const domain = 'prod.rhlab';
  let api = '';
  let apps = '';
  let suggestionFollowed = 0;
  for (const char of API) {
    const next = api + char;
    const moved = appsDomainAfterApiChange({ current: apps, previousApiHost: api, nextApiHost: next, domain });
    if (moved.followed) suggestionFollowed += 1;
    apps = moved.value;
    api = next;
  }
  assert.equal(apps, APPS);
  assert.ok(suggestionFollowed > 0);

  // A manual value set along the way is never replaced while the API URL is still being typed.
  let manual = 'apps.mine.example.test';
  let typedApi = '';
  for (const char of API) {
    const next = typedApi + char;
    manual = appsDomainAfterApiChange({ current: manual, previousApiHost: typedApi, nextApiHost: next, domain }).value;
    typedApi = next;
  }
  assert.equal(manual, 'apps.mine.example.test');
});

test('deleting back through the API URL does not strand a stale suggestion as a manual value', () => {
  // With no infrastructure domain a half-typed API URL has no suggestion. The suggestion that was
  // never the user's own goes with it, and the next one is followed again.
  let apps = APPS;
  let api = API;
  for (const next of ['https://api.ocp-dev.dev', 'https://api.ocp-dev', '']) {
    apps = appsDomainFollowingSuggestion({
      current: apps,
      previous: suggestAppsDomain({ apiHost: api, domain: '' }).value,
      next: suggestAppsDomain({ apiHost: next, domain: '' }).value
    }).value;
    api = next;
  }
  assert.equal(apps, '');
  const retyped = appsDomainAfterApiChange({ current: apps, previousApiHost: '', nextApiHost: API, domain: '' });
  assert.equal(retyped.value, APPS);
});

test('an empty field is filled only when it is not being edited, and never replaces a value', () => {
  assert.equal(appsDomainFillWhenIdle({ current: '', apiHost: API, domain: 'prod.rhlab', editing: false }), APPS);
  assert.equal(appsDomainFillWhenIdle({ current: '', apiHost: API, domain: 'prod.rhlab', editing: true }), null);
  assert.equal(appsDomainFillWhenIdle({ current: 'apps.mine.example.test', apiHost: API, domain: 'prod.rhlab' }), null);
  assert.equal(appsDomainFillWhenIdle({ current: '', apiHost: '', domain: '' }), null);
});

test('cluster detection: fills a blank or a suggestion, offers over a manual value, never overwrites it', () => {
  const detected = 'apps.detected.example.test';
  assert.equal(compareDetectedAppsDomain({ detected, current: '', apiHost: API }), 'apply');
  assert.equal(compareDetectedAppsDomain({ detected, current: APPS, apiHost: API }), 'apply', 'a guessed suggestion yields to the cluster');
  assert.equal(compareDetectedAppsDomain({ detected, current: 'apps.mine.example.test', apiHost: API }), 'offer');
  assert.equal(compareDetectedAppsDomain({ detected, current: detected, apiHost: API }), 'same');
  assert.equal(compareDetectedAppsDomain({ detected: '', current: 'x.y', apiHost: API }), 'none');
});

test('App.jsx: the handlers use this module, strip no dots while typing, and keep no hidden fallback in the field', () => {
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const handler = app.slice(app.indexOf('const setOpenShiftAppsDomain = '), app.indexOf('const focusOpenShiftAppsDomain = '));
  assert.match(handler, /typedAppsDomain\(value\)/);
  assert.equal(/replace\(\/\^\\\.\+\|\\\.\+\$\//.test(handler), false, 'no edge-dot stripping on each keystroke');
  const field = app.slice(app.indexOf('id="field-openshift-apps-domain"'), app.indexOf('id="field-openshift-apps-domain"') + 900);
  assert.match(field, /value=\{appsValue\}/);
  assert.equal(/\|\| deriveAppsDomainFromInfrastructure/.test(field), false);
  // A derived value only fills a blank; it is never written over a value.
  const apply = app.slice(app.indexOf('function applyDerivedAppsDomain('), app.indexOf('function resolveAppsDomain('));
  assert.match(apply, /appsDomainFillWhenIdle\(/);
  assert.equal(/copy\.openshift\.apps_domain = derived/.test(apply), false);
});

/* ---------- the value reaches the existing server and execution path unchanged ---------- */

import { loadServerFunctions } from './helpers/serverFunctions.mjs';

function normalizeOnServer(form) {
  const fns = loadServerFunctions(['normalizePreflightPayload']);
  return JSON.parse(JSON.stringify(fns.normalizePreflightPayload(JSON.parse(JSON.stringify(form)))));
}

const baseForm = (openshift) => ({
  domain: 'prod.rhlab',
  components: ['openshift'],
  component_apps: { openshift: ['gitops'] },
  component_config: { grafana: { hostname: '' } },
  openshift: { api_host: API, token: 'sha256~notarealtokentestdata0123456789', ...openshift }
});

test('server: an API-derived apps domain with the UI flag set is kept and routes inherit it', () => {
  const out = normalizeOnServer(baseForm({ apps_domain: APPS, apps_domain_manual: payloadManualFlag({ value: APPS, domain: 'prod.rhlab' }) }));
  assert.equal(out.openshift.apps_domain, APPS);
  assert.equal(out.openshift.apps_domain_manual, true);
});

test('server: the same value without the flag is still kept, because the server applies the same rule', () => {
  const out = normalizeOnServer(baseForm({ apps_domain: APPS, apps_domain_manual: false }));
  assert.equal(out.openshift.apps_domain, APPS);
  assert.equal(out.openshift.apps_domain_manual, true);
});

test('server: a typed value is not rewritten, and an empty one is filled as before', () => {
  const typed = normalizeOnServer(baseForm({ apps_domain: 'apps.mine.example.test', apps_domain_manual: true }));
  assert.equal(typed.openshift.apps_domain, 'apps.mine.example.test');
  const empty = normalizeOnServer(baseForm({ apps_domain: '', apps_domain_manual: false }));
  assert.equal(empty.openshift.apps_domain, 'apps.prod.rhlab');
});

test('server: a value equal to the infrastructure derivation is not manual and keeps tracking it', () => {
  const out = normalizeOnServer(baseForm({ apps_domain: 'apps.prod.rhlab', apps_domain_manual: false }));
  assert.equal(out.openshift.apps_domain, 'apps.prod.rhlab');
  assert.equal(out.openshift.apps_domain_manual, false);
});
