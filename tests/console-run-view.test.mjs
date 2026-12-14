import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

import {
  RUN_VIEW,
  describeRunComparison,
  detachRunsAtBoundary,
  draftDigest,
  draftEditChanges,
  draftEditedSections,
  draftSections,
  effectiveRunStatus,
  readableChanges,
  resolveRunView,
  runIsDetached
} from '../src/consoleRunView.mjs';
import { defaultIngressIntent, wizardStep4ComponentGaps } from '../src/wizardArchitecture.mjs';
import { liveSecretsForImport } from '../src/importCredentialCarry.mjs';
import { describeFingerprintChanges } from '../src/bootstrapConfigIdentity.mjs';

const require = createRequire(import.meta.url);
const { defaultIngressRequested } = require('../component-selection.js');

const done = { status: 'complete', runId: 'run-1' };

test('a finished run that matches the draft is the current run', () => {
  const view = resolveRunView({ lastBootstrapResult: done });
  assert.equal(view.mode, RUN_VIEW.current);
  assert.equal(view.earlierConfiguration, false);
});

test('a finished run after the form changed is history; the default view is the draft', () => {
  const view = resolveRunView({ lastBootstrapResult: done, configStale: true });
  assert.equal(view.mode, RUN_VIEW.newRun);
  assert.equal(view.reason, 'draft-changed');
  assert.equal(resolveRunView({ lastBootstrapResult: done, configStale: true, viewingPrior: true }).mode, RUN_VIEW.history);
});

test('an import detaches a run even when the file fingerprints the same', () => {
  const boundary = detachRunsAtBoundary({ knownRunIds: ['run-1'] });
  const view = resolveRunView({ lastBootstrapResult: done, configStale: false, ...boundary });
  assert.equal(view.mode, RUN_VIEW.newRun);
  assert.equal(view.reason, 'imported-configuration');
});

test('a run that starts after the import is the current run again', () => {
  const boundary = detachRunsAtBoundary({ knownRunIds: ['run-1'] });
  const view = resolveRunView({ lastBootstrapResult: { status: 'complete', runId: 'run-2' }, ...boundary });
  assert.equal(view.mode, RUN_VIEW.current);
});

test('a running run is never hidden, only labelled', () => {
  const boundary = detachRunsAtBoundary({ knownRunIds: ['run-1'] });
  const view = resolveRunView({ bootstrapStatus: 'running', lastBootstrapResult: { status: 'running', runId: 'run-1' }, configStale: true, ...boundary });
  assert.equal(view.mode, RUN_VIEW.running);
  assert.equal(view.earlierConfiguration, true);
  const own = resolveRunView({ bootstrapStatus: 'running', lastBootstrapResult: { status: 'running', runId: 'run-3' } });
  assert.equal(own.earlierConfiguration, false);
});

test('draft edits alone do not mark an active run as earlier configuration', () => {
  const view = resolveRunView({
    bootstrapStatus: 'running',
    lastBootstrapResult: { status: 'running', runId: 'run-live' },
    draftEdited: true,
    configStale: false
  });
  assert.equal(view.mode, RUN_VIEW.running);
  assert.equal(view.earlierConfiguration, false);
  assert.equal(view.reason, 'running');
});

test('with no known run id at import, the next adopted finished run is detached', () => {
  const boundary = detachRunsAtBoundary({});
  assert.equal(boundary.detachUnknown, true);
  assert.equal(runIsDetached({ runId: 'x', ...boundary }), true);
  assert.equal(detachRunsAtBoundary({ knownRunIds: ['a'] }).detachUnknown, false);
});

test('idle with nothing run is the current draft', () => {
  assert.equal(effectiveRunStatus({}), 'idle');
  assert.equal(resolveRunView({}).mode, RUN_VIEW.current);
});

test('the comparison is words: environment, operation, status', () => {
  const comparison = describeRunComparison({
    runFingerprint: { environment: 'e2efocus', component_options: { openshift: ['console_banner'] } },
    runStatus: 'complete',
    formData: { environment: 'e2e-dev' },
    currentOperation: 'Configure Default Ingress Certificate'
  });
  assert.equal(comparison.previous.environment, 'e2efocus');
  assert.match(comparison.previous.operation, /Banner/i);
  assert.equal(comparison.previous.status, 'Completed');
  assert.equal(comparison.current.environment, 'e2e-dev');
  assert.equal(comparison.current.operation, 'Configure Default Ingress Certificate');
  assert.equal(comparison.current.status, 'Not run');
});

test('"View changes" never prints raw JSON or component maps', () => {
  const before = { environment: 'a', components: ['openshift'], component_options: { openshift: ['console_banner'] }, git_branch: 'main' };
  const after = { environment: 'a', components: ['openshift'], component_options: { openshift: ['update_default_ingress'] }, git_branch: 'summit' };
  const changes = describeFingerprintChanges({ runFingerprint: before, formData: after });
  const rows = readableChanges(changes);
  assert.ok(rows.length >= 1);
  for (const row of rows) assert.doesNotMatch(row.text, /[{}\[\]"]/);
  assert.ok(rows.some((row) => /added .*removed|removed .*added|added|removed/.test(row.text)));
});

test('ingress intent matches the server rule and Step 5 counts it as a selection', () => {
  const cases = [
    {},
    { component_options: { openshift: ['update_default_ingress'] } },
    { component_config: { cert_manager: { update_default_ingress: true } } },
    { component_config: { cert_manager: { update_default_ingress: false } } },
    { component_options: { openshift: ['console_banner'] } }
  ];
  for (const data of cases) {
    assert.equal(defaultIngressIntent(data), defaultIngressRequested(data), JSON.stringify(data));
  }
  const flagOnly = { target_platforms: ['openshift'], components: ['openshift'], component_config: { cert_manager: { update_default_ingress: true } } };
  assert.deepEqual(wizardStep4ComponentGaps(flagOnly), []);
});

test('a credential is not carried to another cluster, AAP or repository', () => {
  const liveBefore = {
    openshift: { api_host: 'https://api.a.test:6443', token: 'live-token' },
    aap: { hostname: 'https://aap-a.test', admin_password: 'pw', oauth_token: 'tok' },
    git: { url: 'https://git.test/a/repo.git', token: 'pat' }
  };
  const moved = liveSecretsForImport({
    liveBefore,
    imported: { openshift: { api_host: 'https://api.b.test:6443' }, aap: { hostname: 'https://aap-b.test' }, git: { url: 'https://git.test/b/repo.git' } }
  });
  assert.equal(moved.live.openshift.token, undefined);
  assert.equal(moved.live.aap.admin_password, undefined);
  assert.equal(moved.live.aap.oauth_token, undefined);
  assert.equal(moved.live.git.token, undefined);
  assert.equal(moved.notCarried.length, 3);
  assert.doesNotMatch(JSON.stringify(moved.notCarried), /live-token|pw|pat/);

  const same = liveSecretsForImport({
    liveBefore,
    imported: { openshift: { api_host: 'https://API.a.test:6443/' }, aap: { hostname: 'https://aap-a.test' }, git: { url: 'https://git.test/a/repo' } }
  });
  assert.equal(same.live.openshift.token, 'live-token');
  assert.deepEqual(same.notCarried, []);

  // Unknown on either side: keep the existing behaviour (carry).
  assert.deepEqual(liveSecretsForImport({ liveBefore, imported: {} }).notCarried, []);
});

test('source: the import applies the boundary and the big stale banner is gone', () => {
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const apply = app.slice(app.indexOf('const applyPendingImport'));
  assert.match(apply.slice(0, 4000), /beginNewWorkingConfiguration\(\)/);
  assert.doesNotMatch(app, /data-testid="bootstrap-config-stale"/);
  assert.match(app, /<PriorRunNotice/);
});

/* ---- Legacy Step 6: an ordinary in-app edit must not leave the old run looking current ---- */

const draft = () => ({
  environment: 'prod',
  components: ['openshift'],
  aap: { hostname: 'aap.example.test', skip_tls: false, oauth_token: 'tok-AAA' },
  git: { branch: 'main' },
  ansible: { verbosity: 'v' }
});

test('an edit made after the run started retires the old run view, and names the part', () => {
  const atRun = draftSections(draft());
  const edited = draft();
  edited.aap.skip_tls = true;
  const parts = draftEditedSections(atRun, draftSections(edited));
  assert.deepEqual(parts, ['aap']);
  const view = resolveRunView({ lastBootstrapResult: done, draftEdited: parts.length > 0 });
  assert.equal(view.mode, RUN_VIEW.newRun);
  assert.equal(view.reason, 'draft-edited');
  assert.equal(view.runId, 'run-1');
  const changes = draftEditChanges(parts);
  assert.equal(changes[0].label, 'AAP settings');
  assert.match(changes[0].text, /values are not shown/);
});

test('the historical run stays reachable after an edit', () => {
  const view = resolveRunView({ lastBootstrapResult: done, draftEdited: true, viewingPrior: true });
  assert.equal(view.mode, RUN_VIEW.history);
  assert.equal(view.runId, 'run-1');
});

test('no edit means no change: the same draft gives the same sections and the run stays current', () => {
  const atRun = draftSections(draft());
  assert.deepEqual(draftEditedSections(atRun, draftSections(draft())), []);
  assert.equal(draftDigest(atRun), draftDigest(draftSections(draft())));
  assert.equal(resolveRunView({ lastBootstrapResult: done, draftEdited: false }).mode, RUN_VIEW.current);
});

test('Ansible verbosity is a console control, not a configuration change', () => {
  const atRun = draftSections(draft());
  const other = draft();
  other.ansible.verbosity = 'vvv';
  assert.deepEqual(draftEditedSections(atRun, draftSections(other)), []);
  assert.equal(draftDigest(atRun), draftDigest(draftSections(other)));
  // Another Ansible setting is still configuration.
  other.ansible.forks = 20;
  assert.deepEqual(draftEditedSections(atRun, draftSections(other)), ['ansible']);
});

test('a changed secret is noticed, and no secret value is kept in the sections', () => {
  const atRun = draftSections(draft());
  const other = draft();
  other.aap.oauth_token = 'tok-BBB';
  assert.deepEqual(draftEditedSections(atRun, draftSections(other)), ['aap']);
  const stored = JSON.stringify(atRun) + JSON.stringify(draftEditChanges(['aap']));
  assert.ok(!/tok-AAA|tok-BBB|aap\.example\.test/.test(stored));
});

test('a run whose draft is unknown is never guessed to be edited', () => {
  assert.deepEqual(draftEditedSections(undefined, draftSections(draft())), []);
  assert.deepEqual(draftEditedSections({}, draftSections(draft())), []);
});

test('an unchanged view-previous-run does not depend on the draft object, only its digest', () => {
  const a = draftDigest(draftSections(draft()));
  const b = draftDigest(draftSections(JSON.parse(JSON.stringify(draft()))));
  assert.equal(a, b);
});
