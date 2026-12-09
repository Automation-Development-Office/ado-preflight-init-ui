import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  COMPONENT_CONNECTIONS,
  CONNECTION_SOURCE as SOURCE,
  TOKEN_STATE,
  acceptImportedConnection,
  importedConnectionCandidates,
  isPlaceholderToken,
  normalizeApiEndpoint,
  resolveSharedConnection,
  sameEndpoint,
  tokenState,
  usableToken
} from '../src/openshiftConnection.mjs';
import {
  VIRT_CONNECTION_SOURCE,
  resolveOpenshiftVirtConnection,
  stripLocalVirtConnectionWhenShared
} from '../src/openshiftVirtConnection.mjs';
import { openshiftConfigureReview } from '../src/openshiftConfigureFlow.mjs';
import { openshiftConnectionMissing } from '../src/componentReadiness.mjs';

const API = 'https://api.ocp-dev.dev.rhlab:6443';
const REAL = 'sha256~notarealtokenjusttestdata0123456789abcdefgh';

/** The imported configuration from the report: a VM with its own connection and a redacted token. */
function imported(extra = {}) {
  return {
    domain: 'prod.rhlab',
    components: ['openshift', 'provision'],
    component_apps: { provision: ['openshift_virt'] },
    component_config: {
      openshift_virt: {
        vm_name: 'web-01',
        namespace: 'vms',
        storage_class: 'ocs-storagecluster-ceph-rbd',
        api_host: API,
        api_token: 'redacted',
        skip_tls_verify: true
      }
    },
    openshift: { api_host: '', token: '', skip_tls_verify: true },
    ...extra
  };
}

test('redacted, masked and empty tokens are missing; only a real value is set', () => {
  for (const value of ['', '  ', undefined, null]) assert.equal(tokenState(value), TOKEN_STATE.MISSING, String(value));
  for (const value of ['redacted', 'REDACTED', '[redacted]', '<redacted>', '***', '********', '(set)', '••••••••', 'none']) {
    assert.equal(tokenState(value), TOKEN_STATE.PLACEHOLDER, value);
    assert.equal(isPlaceholderToken(value), true, value);
    assert.equal(usableToken(value), '', value);
  }
  assert.equal(tokenState(REAL), TOKEN_STATE.SET);
  assert.equal(usableToken(`  ${REAL}  `), REAL);
});

test('endpoints compare by address, not spelling', () => {
  assert.equal(normalizeApiEndpoint('API.OCP-dev.dev.rhlab:6443/'), API);
  assert.equal(normalizeApiEndpoint(`${API}/some/path`), API);
  assert.equal(normalizeApiEndpoint(''), '');
  assert.equal(sameEndpoint(API, 'https://API.ocp-dev.dev.rhlab:6443'), true);
  assert.equal(sameEndpoint(API, 'https://api.ocp.prod.rhlab:6443'), false);
  assert.equal(sameEndpoint('', ''), false);
});

test('precedence 1: an explicit override beats the shared connection and a suggestion', () => {
  const data = imported({ openshift: { api_host: 'https://api.shared.example.test:6443', token: REAL, skip_tls_verify: false } });
  const result = resolveSharedConnection(data, { apiHost: 'https://api.override.example.test:6443', skipTlsVerify: true });
  assert.equal(result.source, SOURCE.OVERRIDE);
  assert.equal(result.apiHost, 'https://api.override.example.test:6443');
  assert.equal(result.skipTlsVerify, true);
  assert.equal(result.insecureTls, true);
  assert.equal(result.tokenState, TOKEN_STATE.SET, 'the token falls through to the shared one when the override has none');
  assert.equal(result.suggestion, null);
  assert.equal(resolveSharedConnection(data, { apiHost: '', token: '' }).source, SOURCE.SHARED, 'an empty override is no override');
});

test('precedence 2: the shared Step 3 connection beats an imported component connection', () => {
  const data = imported({ openshift: { api_host: 'https://api.shared.example.test:6443', token: REAL, skip_tls_verify: false } });
  const result = resolveSharedConnection(data);
  assert.equal(result.source, SOURCE.SHARED);
  assert.equal(result.apiHost, 'https://api.shared.example.test:6443');
  assert.equal(result.insecureTls, false);
  assert.deepEqual(result.missing, []);
  assert.equal(result.suggestion, null);
});

test('precedence 3: an imported component connection is offered as a suggestion, never applied', () => {
  const data = imported();
  const before = JSON.stringify(data);
  const result = resolveSharedConnection(data);
  assert.equal(result.source, SOURCE.IMPORTED);
  assert.equal(result.apiHost, API);
  assert.equal(result.suggestion.id, 'openshift_virt');
  assert.equal(result.suggestion.tokenState, TOKEN_STATE.PLACEHOLDER);
  assert.equal(result.suggestion.skipTlsVerify, true);
  assert.equal(result.insecureTls, true, 'skipping verification stays visible');
  assert.deepEqual(result.missing, ['OpenShift API token']);
  assert.equal(JSON.stringify(data), before, 'resolving never writes');
  // The shared fields themselves are untouched.
  assert.equal(data.openshift.api_host, '');
});

test('precedence 4: nothing usable is "missing" and says what is needed', () => {
  const result = resolveSharedConnection({ openshift: { api_host: '', token: '' } });
  assert.equal(result.source, SOURCE.MISSING);
  assert.deepEqual(result.missing, ['OpenShift API URL', 'OpenShift API token']);
  assert.equal(result.suggestion, null);
  assert.equal(result.conflict, null);
});

test('a suggestion never carries a token value, only its state', () => {
  const data = imported();
  data.component_config.openshift_virt.api_token = REAL;
  const result = resolveSharedConnection(data);
  assert.equal(result.suggestion.tokenState, TOKEN_STATE.SET);
  assert.equal(JSON.stringify(result).includes(REAL), false);
  assert.equal(JSON.stringify(importedConnectionCandidates(data)).includes(REAL), false);
});

test('different endpoints are a conflict and nothing is chosen for the user', () => {
  // Shared connection exists and the VM points elsewhere: flagged, the shared one is kept.
  const differs = resolveSharedConnection(imported({ openshift: { api_host: 'https://api.other.example.test:6443', token: REAL } }));
  assert.equal(differs.source, SOURCE.SHARED);
  assert.equal(differs.apiHost, 'https://api.other.example.test:6443');
  assert.equal(differs.conflict.kind, 'differs');
  assert.deepEqual(differs.conflict.candidates.map((candidate) => candidate.apiHost), [API]);

  // Same cluster in a different spelling is not a conflict.
  const same = resolveSharedConnection(imported({ openshift: { api_host: 'https://API.ocp-dev.dev.rhlab:6443/', token: REAL } }));
  assert.equal(same.conflict, null);
});

test('several components with different endpoints and no shared connection: a conflict, no suggestion, nothing chosen', () => {
  // Only the VM carries a connection today. The list is data, so a second component is a second
  // candidate and the conflict logic is exercised with it.
  const connections = [
    ...COMPONENT_CONNECTIONS,
    { id: 'future_component', label: 'Future component', hostKey: 'api_host', tokenKey: 'api_token' }
  ];
  const data = imported();
  data.component_config.future_component = { api_host: 'https://api.other.example.test:6443', api_token: REAL, skip_tls_verify: false };
  const result = resolveSharedConnection(data, null, { connections });
  assert.equal(result.source, SOURCE.MISSING);
  assert.equal(result.apiHost, '', 'nothing is picked');
  assert.equal(result.suggestion, null);
  assert.equal(result.conflict.kind, 'candidates');
  assert.deepEqual(result.conflict.candidates.map((item) => item.id).sort(), ['future_component', 'openshift_virt']);
  assert.equal(JSON.stringify(result).includes(REAL), false);

  // Choosing one fills the shared connection from that one only.
  const chosen = acceptImportedConnection(data, 'future_component', { connections });
  assert.equal(chosen.openshift.api_host, 'https://api.other.example.test:6443');
  assert.equal(chosen.openshift.token, REAL);
  assert.equal(chosen.openshift.skip_tls_verify, false);
  assert.deepEqual(chosen.component_config, data.component_config);
  // After choosing, the other component's connection is reported as different, not replaced.
  const after = resolveSharedConnection(chosen, null, { connections });
  assert.equal(after.source, SOURCE.SHARED);
  assert.equal(after.conflict.kind, 'differs');

  // Two components on the same cluster are one endpoint, not a conflict.
  const sameCluster = imported();
  sameCluster.component_config.future_component = { api_host: 'https://API.ocp-dev.dev.rhlab:6443/' };
  assert.equal(resolveSharedConnection(sameCluster, null, { connections }).source, SOURCE.IMPORTED);
});

test('accepting a suggestion fills the shared connection and leaves every VM setting alone', () => {
  const data = imported();
  const next = acceptImportedConnection(data, 'openshift_virt');
  assert.equal(next.openshift.api_host, API);
  assert.equal(next.openshift.skip_tls_verify, true);
  assert.equal(next.openshift.token, '', 'a placeholder is never copied');
  assert.deepEqual(next.component_config.openshift_virt, data.component_config.openshift_virt, 'the VM configuration is unchanged');
  assert.equal(next.components.join(), data.components.join());
  assert.notEqual(next, data, 'a copy, not a mutation');
  assert.equal(data.openshift.api_host, '', 'the input is untouched');
});

test('accepting copies a real token only when the shared one is not already a credential', () => {
  const withToken = imported();
  withToken.component_config.openshift_virt.api_token = REAL;
  assert.equal(acceptImportedConnection(withToken, 'openshift_virt').openshift.token, REAL);

  // A real shared token typed first is kept when the VM has none.
  const typedFirst = imported({ openshift: { api_host: '', token: 'sha256~typedbytheuser0123456789', skip_tls_verify: true } });
  assert.equal(acceptImportedConnection(typedFirst, 'openshift_virt').openshift.token, 'sha256~typedbytheuser0123456789');

  // A real shared token is not replaced by a different VM token on the same cluster.
  const same = imported({ openshift: { api_host: API, token: 'sha256~sharedtoken0123456789', skip_tls_verify: true } });
  same.component_config.openshift_virt.api_token = REAL;
  assert.equal(acceptImportedConnection(same, 'openshift_virt').openshift.token, 'sha256~sharedtoken0123456789');

  // Moving the shared connection to another cluster must not keep the old cluster's token.
  const moved = imported({ openshift: { api_host: 'https://api.old.example.test:6443', token: 'sha256~oldclustertoken0123456789', skip_tls_verify: true } });
  assert.equal(acceptImportedConnection(moved, 'openshift_virt').openshift.token, '');

  assert.deepEqual(acceptImportedConnection(imported(), 'unknown'), imported(), 'an unknown suggestion changes nothing');
});

test('TLS: a component that states nothing leaves the shared setting; an explicit choice is carried and visible', () => {
  const silent = imported();
  delete silent.component_config.openshift_virt.skip_tls_verify;
  silent.openshift.skip_tls_verify = false;
  const resolved = resolveSharedConnection(silent);
  assert.equal(resolved.suggestion.skipTlsVerify, null);
  assert.equal(resolved.insecureTls, false);
  assert.equal(acceptImportedConnection(silent, 'openshift_virt').openshift.skip_tls_verify, false);
  assert.equal(resolveSharedConnection(imported()).insecureTls, true);
});

test('Step 3 and the Quick Action read the same fields and answer the same way', () => {
  const step3 = imported();
  const quickDraft = JSON.parse(JSON.stringify(step3));
  assert.deepEqual(resolveSharedConnection(step3), resolveSharedConnection(quickDraft));
  // After accepting in the draft, the draft and the saved copy agree once saved.
  const accepted = acceptImportedConnection(quickDraft, 'openshift_virt');
  assert.equal(resolveSharedConnection(accepted).source, SOURCE.SHARED);
  assert.equal(resolveSharedConnection(accepted).apiHost, API);
});

test('OpenShift Virt: a placeholder token is not a connection, the shared one is used only when complete', () => {
  // Placeholder on the VM: the VM has no usable token.
  const local = resolveOpenshiftVirtConnection(imported());
  assert.equal(local.source, VIRT_CONNECTION_SOURCE.LOCAL);
  assert.equal(local.apiHost, API);
  assert.equal(local.token, '');

  // Shared host with a placeholder token is incomplete: the VM falls back to its own keys.
  const placeholderShared = resolveOpenshiftVirtConnection(imported({ openshift: { api_host: API, token: '[redacted]', skip_tls_verify: true } }));
  assert.equal(placeholderShared.sharedComplete, false);
  assert.equal(placeholderShared.source, VIRT_CONNECTION_SOURCE.LOCAL);

  // A complete shared connection wins, and the payload drops the VM's own keys, nothing else.
  const complete = imported({ openshift: { api_host: API, token: REAL, skip_tls_verify: true } });
  assert.equal(resolveOpenshiftVirtConnection(complete).source, VIRT_CONNECTION_SOURCE.SHARED);
  const payload = JSON.parse(JSON.stringify(complete));
  stripLocalVirtConnectionWhenShared(payload);
  assert.deepEqual(Object.keys(payload.component_config.openshift_virt).sort(), ['namespace', 'storage_class', 'vm_name']);
  assert.equal(complete.component_config.openshift_virt.api_host, API, 'the saved form is not changed');
});

test('readiness: a redacted token on the shared connection is a missing token', () => {
  const data = imported({ openshift: { api_host: API, token: 'redacted', skip_tls_verify: true } });
  assert.deepEqual(openshiftConnectionMissing(data), ['OpenShift API Token']);
  assert.deepEqual(openshiftConnectionMissing(imported({ openshift: { api_host: API, token: REAL } })), []);
});

test('Configure OpenShift review: shows the suggestion and the conflict, never a token', () => {
  const review = openshiftConfigureReview(imported());
  assert.ok(review.lines.some((line) => /Imported connection available: OpenShift Virt VM uses https:\/\/api\.ocp-dev\.dev\.rhlab:6443/.test(line)));
  assert.ok(review.missing.includes('OpenShift API host'));
  assert.ok(review.missing.includes('OpenShift API token'));
  assert.equal(review.lines.join('\n').includes('redacted'), false);

  const differs = openshiftConfigureReview(imported({ openshift: { api_host: 'https://api.other.example.test:6443', token: REAL } }));
  assert.ok(differs.warnings.some((warning) => /has its own/.test(warning) && /shared connection is used/.test(warning)));
  assert.deepEqual(differs.missing, []);

  const placeholder = openshiftConfigureReview(imported({ openshift: { api_host: API, token: 'redacted' } }));
  assert.ok(placeholder.missing.includes('OpenShift API token'));
  assert.ok(placeholder.lines.some((line) => /placeholder/.test(line)));
});

test('Configure OpenShift review: an invalid apps domain blocks, with the reason, and a blank one does not', () => {
  const base = imported({ openshift: { api_host: API, token: REAL, apps_domain: 'apps' } });
  const bad = openshiftConfigureReview(base);
  assert.ok(bad.missing.some((item) => /apps domain/i.test(item) && /full apps domain/i.test(item)));
  const ok = openshiftConfigureReview(imported({ openshift: { api_host: API, token: REAL, apps_domain: 'apps.ocp-dev.dev.rhlab' } }));
  assert.deepEqual(ok.missing, []);
  const blank = openshiftConfigureReview(imported({ openshift: { api_host: API, token: REAL, apps_domain: '' } }));
  assert.deepEqual(blank.missing, []);
});

test('App.jsx: the connection form offers the suggestion with accept and keep-separate, and shows no token', () => {
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /data-testid="ocp-imported-connection"/);
  assert.match(app, /acceptImportedConnection\(prev, connection\.suggestion\.id\)/);
  assert.match(app, /data-testid="ocp-connection-conflict"/);
  assert.match(app, /data-testid="ocp-connection-differs"/);
  const block = app.slice(app.indexOf('data-testid="ocp-imported-connection"'), app.indexOf('data-testid="ocp-connection-conflict"'));
  assert.equal(/api_token|\.token\b/.test(block), false, 'the suggestion block never reads a token value');
});

test('importing and exporting keep the VM connection exactly as it was and add nothing to the shared one', () => {
  // Import is a pure copy of the saved configuration: the suggestion is computed, not stored.
  const data = imported();
  const exported = JSON.parse(JSON.stringify(data));
  resolveSharedConnection(exported);
  assert.deepEqual(exported, data);
  const roundTrip = JSON.parse(JSON.stringify(acceptImportedConnection(exported, 'openshift_virt')));
  assert.deepEqual(roundTrip.component_config, data.component_config);
  assert.equal(roundTrip.openshift.api_host, API);
});
