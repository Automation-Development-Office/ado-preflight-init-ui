import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  stampRequirementsYaml,
  preserveRequirementsStamp,
  applyGeneratedRequirementsStamp,
  extractRequirementsStamp,
  shouldRefreshControllerDependencies,
  refreshDecisionReason,
  forceControllerCollectionRefresh,
  interpretProjectUpdateStdout,
  inspectProjectUpdateStdoutResponse,
  interpretProjectUpdateEvents,
  verifyDependencyInstallation,
  formatDependencyRefreshRecap,
  formatDependencyVerificationRecap,
  sameVersionCollectionChanged,
  hubArtifactContentChanged,
  dependencyFreshnessWarning,
  REFRESH_VERIFICATION,
  COLLECTION_FETCH_TASK
} from '../src/controllerDependencyRefresh.mjs';
import { bootstrapExecutionFingerprintDigest } from '../src/bootstrapConfigIdentity.mjs';
import { buildReviewPlanView } from '../src/reviewPlanView.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const SKIPPED_STDOUT = `
TASK [Fetch galaxy collections from collections/requirements.(yml/yaml)] *******
skipping: [localhost]
`;

const INSTALLED_STDOUT = `
TASK [Fetch galaxy collections from collections/requirements.(yml/yaml)] *******
changed: [localhost]

TASK [Fetch galaxy roles and collections from requirements.(yml/yaml)] *********
skipping: [localhost]
`;

test('Without AAP never refreshes Controller dependencies', () => {
  const data = {
    aap: { enabled: false },
    git: { refresh_controller_dependencies: true, overrides: { all: true } }
  };
  assert.equal(shouldRefreshControllerDependencies(data, { collectionContentChanged: true }), false);
  assert.equal(refreshDecisionReason(data, { collectionContentChanged: true }), 'without-aap');
});

test('ordinary Using AAP run leaves refresh off', () => {
  const data = { aap: { enabled: true }, git: { refresh_controller_dependencies: false } };
  assert.equal(shouldRefreshControllerDependencies(data), false);
  assert.equal(refreshDecisionReason(data), 'not-requested');
});

test('only the operator checkbox requests a new refresh stamp', () => {
  assert.equal(shouldRefreshControllerDependencies({
    aap: { enabled: true },
    git: { refresh_controller_dependencies: true }
  }), true);
  assert.equal(refreshDecisionReason({
    aap: { enabled: true },
    git: { overrides: { all: true } }
  }), 'not-requested');
  assert.equal(shouldRefreshControllerDependencies({
    aap: { enabled: true },
    git: {}
  }, { collectionContentChanged: true }), false);
});

test('Force Controller collection refresh is independent of publishing and Replace all', () => {
  const forced = {
    aap: {
      enabled: true,
      force_controller_collection_refresh: true,
      hub_publish_ado_collection: false,
      hub_force_ado_collection_update: false
    },
    git: { overrides: { all: false }, refresh_controller_dependencies: false }
  };
  assert.equal(forceControllerCollectionRefresh(forced), true);
  assert.equal(shouldRefreshControllerDependencies(forced), true);
  assert.equal(refreshDecisionReason(forced), 'operator-selected');
  const ordinary = {
    aap: {
      enabled: true,
      force_controller_collection_refresh: false,
      hub_publish_ado_collection: true,
      hub_force_ado_collection_update: true
    },
    git: { overrides: { all: false } }
  };
  assert.equal(shouldRefreshControllerDependencies(ordinary), false);
  assert.equal(refreshDecisionReason({
    aap: { enabled: true, force_controller_collection_refresh: false },
    git: { overrides: { all: true } }
  }), 'not-requested');
});

test('requirements stamp changes file text without pinning collection versions', () => {
  const original = '---\ncollections:\n  - name: infra.automation_development_office\n';
  const stamped = stampRequirementsYaml(original, '2026-12-20T13:48:59Z');
  assert.match(stamped, /ado-preflight-dependency-refresh: 2026-12-20T13:48:59Z/);
  assert.match(stamped, /name: infra.automation_development_office/);
  assert.doesNotMatch(stamped, /version:/);
  const restamped = stampRequirementsYaml(stamped, '2026-12-20T14:00:00Z');
  assert.equal((restamped.match(/ado-preflight-dependency-refresh/g) || []).length, 1);
  assert.match(restamped, /2026-12-20T14:00:00Z/);
});

test('cache-hit stdout is not treated as a successful refresh', () => {
  const skipped = interpretProjectUpdateStdout(SKIPPED_STDOUT);
  assert.equal(skipped.installed, false);
  assert.equal(skipped.skipped, true);
  const installed = interpretProjectUpdateStdout(INSTALLED_STDOUT);
  assert.equal(installed.installed, true);
  assert.equal(installed.skipped, false);
  const live = interpretProjectUpdateStdout(`
TASK [Fetch galaxy collections from collections/requirements.(yml/yaml)] *******
changed: [localhost]

TASK [Fetch galaxy roles and collections from requirements.(yml/yaml)] *********
skipping: [localhost]
`);
  assert.equal(live.installed, true);
  assert.equal(live.skipped, false);
});

test('same-version checksum change is detected', () => {
  assert.equal(sameVersionCollectionChanged({
    previous: { version: '2.1.4', sha256: 'aaa' },
    current: { version: '2.1.4', sha256: 'bbb' }
  }), true);
  assert.equal(sameVersionCollectionChanged({
    previous: { version: '2.1.4', sha256: 'aaa' },
    current: { version: '2.1.5', sha256: 'bbb' }
  }), false);
});

test('Hub artifact SHA change is detected even when version stays 2.1.4', () => {
  assert.equal(hubArtifactContentChanged({
    previous: { version: '2.1.4', sha256: '43259cf2' },
    current: { version: '2.1.4', sha256: '65a2dd41' }
  }), true);
  assert.equal(hubArtifactContentChanged({
    previous: null,
    current: { version: '2.1.4', sha256: '65a2dd41' }
  }), false);
  assert.equal(hubArtifactContentChanged({
    previous: { version: '2.1.4', sha256: '65a2dd41' },
    current: { version: '2.1.4', sha256: '65a2dd41' }
  }), false);
});

test('Without AAP regeneration preserves an existing dependency stamp', () => {
  const generated = '---\ncollections:\n  - name: infra.automation_development_office\n  - name: ansible.controller\n';
  const previous = '2026-12-21T18:12:00.000Z';
  const preserved = applyGeneratedRequirementsStamp(generated, {
    refresh: false,
    previousStamp: previous
  });
  assert.equal(extractRequirementsStamp(preserved), previous);
  assert.match(preserved, /name: ansible.controller/);
  assert.doesNotMatch(preserved, /version:/);
  const unstamped = preserveRequirementsStamp(generated, '');
  assert.equal(extractRequirementsStamp(unstamped), '');
});

test('Replace all enabled with refresh unchecked does not write a new stamp', () => {
  const generated = '---\ncollections:\n  - name: infra.automation_development_office\n';
  const previous = '2026-12-21T18:12:00.000Z';
  const replaceAllUnchecked = {
    aap: { enabled: true, force_controller_collection_refresh: false },
    git: { overrides: { all: true } }
  };
  assert.equal(shouldRefreshControllerDependencies(replaceAllUnchecked), false);
  assert.equal(refreshDecisionReason(replaceAllUnchecked), 'not-requested');
  const after = applyGeneratedRequirementsStamp(generated, {
    refresh: shouldRefreshControllerDependencies(replaceAllUnchecked),
    previousStamp: previous,
    stamp: '2026-12-21T19:00:00.000Z'
  });
  assert.equal(extractRequirementsStamp(after), previous);
});

test('Hub artifact SHA change with refresh unchecked warns and does not write a new stamp', () => {
  const previous = { version: '2.1.4', sha256: '43259cf2' };
  const current = { version: '2.1.4', sha256: '65a2dd41' };
  assert.equal(hubArtifactContentChanged({ previous, current }), true);
  const data = {
    aap: { enabled: true, force_controller_collection_refresh: false },
    git: { overrides: { all: false } }
  };
  assert.equal(shouldRefreshControllerDependencies(data, { collectionContentChanged: true }), false);
  assert.equal(refreshDecisionReason(data, { collectionContentChanged: true }), 'not-requested');
  const warning = dependencyFreshnessWarning({
    collectionContentChanged: true,
    refreshRequested: false
  });
  assert.match(warning, /Hub collection content changed/);
  assert.match(warning, /Force Controller collection refresh/);
  const generated = '---\ncollections:\n  - name: infra.automation_development_office\n';
  const stamp = '2026-12-21T18:12:00.000Z';
  const after = applyGeneratedRequirementsStamp(generated, {
    refresh: false,
    previousStamp: stamp,
    stamp: '2026-12-21T20:00:00.000Z'
  });
  assert.equal(extractRequirementsStamp(after), stamp);
});

test('refresh checked with publishing disabled writes a new stamp', () => {
  const generated = '---\ncollections:\n  - name: infra.automation_development_office\n';
  const previous = '2026-12-21T18:12:00.000Z';
  const next = '2026-12-21T21:00:00.000Z';
  const data = {
    aap: {
      enabled: true,
      force_controller_collection_refresh: true,
      hub_publish_ado_collection: false,
      hub_force_ado_collection_update: false
    },
    git: { overrides: { all: false } }
  };
  assert.equal(shouldRefreshControllerDependencies(data), true);
  assert.equal(refreshDecisionReason(data), 'operator-selected');
  const after = applyGeneratedRequirementsStamp(generated, {
    refresh: true,
    previousStamp: previous,
    stamp: next
  });
  assert.equal(extractRequirementsStamp(after), next);
  assert.notEqual(extractRequirementsStamp(after), previous);
});

test('Without AAP with Replace all enabled preserves the existing stamp', () => {
  const generated = '---\ncollections:\n  - name: infra.automation_development_office\n';
  const previous = '2026-12-21T18:12:00.000Z';
  const withoutAap = {
    aap: { enabled: false, force_controller_collection_refresh: true },
    git: { overrides: { all: true }, refresh_controller_dependencies: true }
  };
  assert.equal(shouldRefreshControllerDependencies(withoutAap, { collectionContentChanged: true }), false);
  const after = applyGeneratedRequirementsStamp(generated, {
    refresh: shouldRefreshControllerDependencies(withoutAap),
    previousStamp: previous,
    stamp: '2026-12-21T22:00:00.000Z'
  });
  assert.equal(extractRequirementsStamp(after), previous);
});

test('jobs #130/#138 sequence: Using AAP stamp, Without AAP preserve, Using AAP reevaluate', () => {
  const generated = '---\ncollections:\n  - name: infra.automation_development_office\n';
  const usingAapReplaceAll = {
    aap: { enabled: true, force_controller_collection_refresh: false },
    git: { overrides: { all: true } }
  };
  assert.equal(shouldRefreshControllerDependencies(usingAapReplaceAll), false);
  const stamped = applyGeneratedRequirementsStamp(generated, {
    refresh: true,
    stamp: '2026-12-21T18:12:00.000Z'
  });
  const withoutAap = { aap: { enabled: false }, git: { overrides: { all: true } } };
  assert.equal(shouldRefreshControllerDependencies(withoutAap, { collectionContentChanged: true }), false);
  const afterWithoutAap = applyGeneratedRequirementsStamp(generated, {
    refresh: shouldRefreshControllerDependencies(withoutAap),
    previousStamp: extractRequirementsStamp(stamped)
  });
  assert.equal(extractRequirementsStamp(afterWithoutAap), '2026-12-21T18:12:00.000Z');
  const switchBackSameHub = {
    aap: { enabled: true, force_controller_collection_refresh: false },
    git: { overrides: { all: false } }
  };
  assert.equal(shouldRefreshControllerDependencies(switchBackSameHub, { collectionContentChanged: false }), false);
  assert.equal(shouldRefreshControllerDependencies(switchBackSameHub, { collectionContentChanged: true }), false);
  assert.equal(refreshDecisionReason(switchBackSameHub, { collectionContentChanged: true }), 'not-requested');
  const warning = dependencyFreshnessWarning({
    collectionContentChanged: true,
    refreshRequested: false
  });
  assert.match(warning, /Check Force Controller collection refresh/);
});

test('refresh flag changes execution identity', () => {
  const base = {
    environment: 'dev',
    aap: { enabled: true, organization: 'DEV', project: 'DEV-project' },
    git: { refresh_controller_dependencies: false }
  };
  const changed = {
    ...base,
    git: { refresh_controller_dependencies: true }
  };
  assert.notEqual(
    bootstrapExecutionFingerprintDigest(base),
    bootstrapExecutionFingerprintDigest(changed)
  );
});

test('Step 5 Review shows Force Controller collection refresh outside Git', () => {
  const off = buildReviewPlanView({
    data: {
      aap: { enabled: true, hostname: 'https://aap.example', organization: 'DEV', project: 'DEV-project' },
      git: { refresh_controller_dependencies: false, overrides: { all: false } }
    }
  });
  assert.equal(off.execution.forceControllerCollectionRefresh, 'Disabled');
  assert.equal(off.git.refreshControllerDependencies, undefined);
  const included = buildReviewPlanView({
    data: {
      aap: { enabled: true, hostname: 'https://aap.example', organization: 'DEV', project: 'DEV-project' },
      git: { overrides: { all: true, group_vars_current_env: true, job_and_workflow_templates: true } }
    }
  });
  assert.equal(included.execution.forceControllerCollectionRefresh, 'Disabled');
  const forced = buildReviewPlanView({
    data: {
      aap: {
        enabled: true,
        hostname: 'https://aap.example',
        organization: 'DEV',
        project: 'DEV-project',
        force_controller_collection_refresh: true,
        hub_publish_ado_collection: false
      },
      git: { overrides: { all: false } }
    }
  });
  assert.equal(forced.execution.forceControllerCollectionRefresh, 'Enabled');
  const noAap = buildReviewPlanView({
    data: {
      aap: { enabled: false, force_controller_collection_refresh: true },
      git: { refresh_controller_dependencies: true }
    }
  });
  assert.equal(noAap.execution.forceControllerCollectionRefresh, 'Not applicable');
});

test('verification recap distinguishes sync, install, and unverified content', () => {
  const recap = formatDependencyVerificationRecap({
    projectSync: 'successful',
    dependencyInstallation: 'installed',
    hubCollectionContent: 'Not verified',
    controllerCollectionContent: 'Not verified'
  });
  assert.match(recap, /Controller project sync: successful/);
  assert.match(recap, /Controller dependency installation: installed/);
  assert.match(recap, /Hub collection content: Not verified/);
  assert.match(recap, /Controller collection content: Not verified/);
  const warned = formatDependencyVerificationRecap({
    projectSync: 'successful',
    dependencyInstallation: 'not requested (cache reuse allowed)',
    hubCollectionContent: '2.1.4 published sha256:65a2dd41 changed',
    controllerCollectionContent: 'Not verified',
    freshnessWarning: dependencyFreshnessWarning({
      collectionContentChanged: true,
      refreshRequested: false
    })
  });
  assert.match(warned, /Dependency freshness warning: Hub collection content changed/);
});

test('UI places Force Controller collection refresh on wizard General and Configure AAP Hub, not Git Configuration', () => {
  const app = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
  assert.match(app, /id="aap-force-controller-collection-refresh"/);
  assert.match(app, /Force Controller collection refresh/);
  assert.match(app, /Controller Dependencies/);
  assert.match(app, /const renderAapHubConfiguration = \(\) =>/);
  assert.match(app, /authMode === 'platform'/);
  assert.match(app, /renderAapGeneralConfiguration\(\{ authMode: 'platform' \}\)/);
  assert.match(app, /\{activeAapConfigTab === 'hub' && renderAapHubConfiguration\(\)\}/);
  assert.match(app, /aapTabsForWorkspace\.includes\('hub'\) && <Tab eventKey="hub" title="Hub" \/>/);
  assert.doesNotMatch(app, /wizardAapConfigTab/);
  assert.doesNotMatch(app, /wizardAapConfigTab === 'hub'/);
  assert.doesNotMatch(app, /id="git-refresh-controller-dependencies"/);
  const wizardAapPanel = app.slice(
    app.indexOf("{activePlatformTab === 'aap' && data.aap?.enabled !== false && ("),
    app.indexOf("{activePlatformTab === 'openshift' && (")
  );
  assert.match(wizardAapPanel, /renderAapGeneralConfiguration\(\{ authMode: 'platform' \}\)/);
  assert.doesNotMatch(wizardAapPanel, /renderAapHubConfiguration/);
  assert.doesNotMatch(wizardAapPanel, /<Tab eventKey="hub"/);
  assert.doesNotMatch(wizardAapPanel, /Hub settings/);
  assert.doesNotMatch(wizardAapPanel, /hub_publish_ado_collection/);
  const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  assert.match(server, /hubArtifactContentChanged/);
  assert.match(server, /dependencyFreshnessWarning/);
  assert.match(server, /!previousHubCollection \|\| refreshSucceeded/);
  assert.doesNotMatch(server, /collectionContentChanged = hubPublishRequested === true/);
  assert.match(server, /Preserved Controller dependency refresh stamp/);
});

test('recap reports failed refresh instead of sync success', () => {
  assert.match(
    formatDependencyRefreshRecap({
      requested: true,
      ok: false,
      error: 'Controller collection installation failed.',
      verification: REFRESH_VERIFICATION.installFailed
    }),
    /failed/
  );
});

// Sanitized Controller project update #97 (cache miss, collections installed).
const UPDATE_97_STDOUT = `
PLAY [Update source tree if necessary] *****************************************

TASK [Update project using git] ************************************************
changed: [localhost]

TASK [Repository Version] ******************************************************
ok: [localhost] => {
    "msg": "Repository Version b854cdc6084c4ee96914d2a763eb13e4e9518683"
}

PLAY [Install content with ansible-galaxy command if necessary] ****************

TASK [Check requirements hash cache] *******************************************
ok: [localhost]

TASK [Fetch galaxy collections from collections/requirements.(yml/yaml)] *******
changed: [localhost]

TASK [Fetch galaxy roles and collections from requirements.(yml/yaml)] *********
skipping: [localhost]

PLAY RECAP *********************************************************************
localhost                  : ok=9    changed=3    unreachable=0    failed=0    skipped=3    rescued=0    ignored=0
`;

// Sanitized Controller project update #96 (requirements cache reused).
const UPDATE_96_STDOUT = `
PLAY [Update source tree if necessary] *****************************************

TASK [Update project using git] ************************************************
changed: [localhost]

TASK [Repository Version] ******************************************************
ok: [localhost] => {
    "msg": "Repository Version 48aaeb81079de62e4851c19b12592c8330ca480d"
}

PLAY [Install content with ansible-galaxy command if necessary] ****************

TASK [Check requirements hash cache] *******************************************
ok: [localhost]

TASK [Fetch galaxy collections from collections/requirements.(yml/yaml)] *******
skipping: [localhost]

TASK [Fetch galaxy roles and collections from requirements.(yml/yaml)] *********
skipping: [localhost]

PLAY RECAP *********************************************************************
localhost                  : ok=8    changed=2    unreachable=0    failed=0    skipped=4    rescued=0    ignored=0
`;

const INSTALL_FAILED_STDOUT = `
TASK [Fetch galaxy collections from collections/requirements.(yml/yaml)] *******
fatal: [localhost]: FAILED! => {"changed": true, "msg": "non-zero return code", "rc": 1}
`;

const HTTP_406_HTML = `<!DOCTYPE html>
<html lang="en">
<head><title>Not Acceptable</title></head>
<body>
<h1>Not Acceptable</h1>
<p>Could not satisfy the request Accept header.</p>
</body>
</html>`;

const UPDATE_97_EVENTS = [
  { event: 'playbook_on_task_start', task: COLLECTION_FETCH_TASK, failed: false },
  {
    event: 'runner_on_ok',
    task: COLLECTION_FETCH_TASK,
    changed: true,
    failed: false,
    event_data: { task: COLLECTION_FETCH_TASK, res: { changed: true, rc: 0 } }
  }
];

const UPDATE_96_EVENTS = [
  { event: 'playbook_on_task_start', task: COLLECTION_FETCH_TASK, failed: false },
  { event: 'runner_on_skipped', task: COLLECTION_FETCH_TASK, skipped: true, failed: false }
];

test('HTTP 200 text stdout from successful update 97 reports installation succeeded', () => {
  const inspected = inspectProjectUpdateStdoutResponse({
    status: 200,
    text: UPDATE_97_STDOUT,
    contentType: 'text/plain; charset=utf-8'
  });
  assert.equal(inspected.ok, true);
  const interpreted = verifyDependencyInstallation({
    stdoutResponse: { status: 200, text: UPDATE_97_STDOUT, contentType: 'text/plain' }
  });
  assert.equal(interpreted.installed, true);
  assert.equal(interpreted.skipped, false);
  assert.equal(interpreted.failed, false);
  assert.equal(interpreted.verified, true);
  assert.equal(interpreted.verification, REFRESH_VERIFICATION.installed);
  assert.match(
    formatDependencyRefreshRecap({
      requested: true,
      ok: true,
      reason: 'replace-all',
      updateId: 97
    }),
    /succeeded/
  );
});

test('cache-hit stdout from update 96 reports installation skipped', () => {
  const interpreted = verifyDependencyInstallation({
    stdoutResponse: { status: 200, text: UPDATE_96_STDOUT, contentType: 'text/plain' }
  });
  assert.equal(interpreted.installed, false);
  assert.equal(interpreted.skipped, true);
  assert.equal(interpreted.verified, true);
  assert.equal(interpreted.verification, REFRESH_VERIFICATION.skipped);
  const recap = formatDependencyRefreshRecap({
    requested: true,
    ok: false,
    updateId: 96,
    skipped: true,
    verification: REFRESH_VERIFICATION.skipped,
    error: interpreted.reason
  });
  assert.match(recap, /skipped/);
  assert.doesNotMatch(recap, /succeeded/);
});

test('HTTP 406 HTML is never treated as Ansible project update stdout', () => {
  const inspected = inspectProjectUpdateStdoutResponse({
    status: 406,
    text: HTTP_406_HTML,
    contentType: 'text/html; charset=utf-8'
  });
  assert.equal(inspected.ok, false);
  assert.equal(inspected.kind, 'http_error');
  const fromHtml = interpretProjectUpdateStdout(HTTP_406_HTML);
  assert.equal(fromHtml.installed, false);
  assert.equal(fromHtml.skipped, false);
  assert.equal(fromHtml.failed, false);
  assert.equal(fromHtml.verified, false);
  assert.match(fromHtml.reason, /HTTP error page/);
  const unverified = verifyDependencyInstallation({
    stdoutResponse: { status: 406, text: HTTP_406_HTML, contentType: 'text/html' }
  });
  assert.equal(unverified.installed, false);
  assert.equal(unverified.verified, false);
  assert.equal(unverified.verification, REFRESH_VERIFICATION.unverified);
  assert.match(unverified.reason, /could not be verified/);
});

test('HTTP 401, 403 and 500 stdout responses stay unverified without event evidence', () => {
  for (const status of [401, 403, 500]) {
    const inspected = inspectProjectUpdateStdoutResponse({
      status,
      text: '{"detail":"denied"}',
      contentType: 'application/json'
    });
    assert.equal(inspected.ok, false);
    const interpreted = verifyDependencyInstallation({
      stdoutResponse: { status, text: '{"detail":"denied"}', contentType: 'application/json' }
    });
    assert.equal(interpreted.installed, false);
    assert.equal(interpreted.verified, false);
    assert.equal(interpreted.verification, REFRESH_VERIFICATION.unverified);
    assert.match(
      formatDependencyRefreshRecap({
        requested: true,
        ok: false,
        verification: REFRESH_VERIFICATION.unverified,
        error: interpreted.reason
      }),
      /could not be verified/
    );
  }
});

test('empty or unavailable stdout does not report installation success', () => {
  const empty = verifyDependencyInstallation({
    stdoutResponse: { status: 200, text: '   ', contentType: 'text/plain' }
  });
  assert.equal(empty.installed, false);
  assert.equal(empty.verified, false);
  const missing = verifyDependencyInstallation({ stdoutResponse: null });
  assert.equal(missing.installed, false);
  assert.equal(missing.verified, false);
  const noTask = interpretProjectUpdateStdout('PLAY [Update source tree if necessary] ***\nok: [localhost]\n');
  assert.equal(noTask.installed, false);
  assert.equal(noTask.verified, false);
});

test('actual collection installation failure is reported as install_failed', () => {
  const interpreted = verifyDependencyInstallation({
    stdoutResponse: { status: 200, text: INSTALL_FAILED_STDOUT, contentType: 'text/plain' }
  });
  assert.equal(interpreted.installed, false);
  assert.equal(interpreted.failed, true);
  assert.equal(interpreted.verified, true);
  assert.equal(interpreted.verification, REFRESH_VERIFICATION.installFailed);
  assert.match(
    formatDependencyRefreshRecap({
      requested: true,
      ok: false,
      verification: REFRESH_VERIFICATION.installFailed,
      error: interpreted.reason
    }),
    /failed — Controller collection installation failed/
  );
});

test('events verify installation only when stdout is unavailable', () => {
  const fromEvents = verifyDependencyInstallation({
    stdoutResponse: { status: 406, text: HTTP_406_HTML, contentType: 'text/html' },
    events: UPDATE_97_EVENTS
  });
  assert.equal(fromEvents.installed, true);
  assert.equal(fromEvents.verification, REFRESH_VERIFICATION.installed);
  assert.equal(fromEvents.source, 'events');

  const skippedEvents = verifyDependencyInstallation({
    stdoutResponse: { status: 200, text: '', contentType: 'text/plain' },
    events: UPDATE_96_EVENTS
  });
  assert.equal(skippedEvents.skipped, true);
  assert.equal(skippedEvents.installed, false);

  const incomplete = interpretProjectUpdateEvents([
    { event: 'playbook_on_task_start', task: COLLECTION_FETCH_TASK }
  ]);
  assert.equal(incomplete.installed, false);
  assert.equal(incomplete.verified, false);
});

test('existing JSON API callers keep Accept application/json by default', () => {
  const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  assert.match(server, /accept = 'application\/json'/);
  assert.match(
    server,
    /path: `\/api\/controller\/v2\/project_updates\/\$\{updateId\}\/stdout\/\?format=txt`,\s*timeoutMs: 45000,\s*accept: 'text\/plain'/
  );
  assert.match(server, /path: `\/api\/controller\/v2\/project_updates\/\$\{updateId\}\/`/);
  const jobStdout = server.match(
    /path: `\/api\/controller\/v2\/jobs\/\$\{jobId\}\/stdout\/\?format=txt`[\s\S]{0,80}/g
  ) || [];
  assert.ok(jobStdout.length >= 1);
  for (const block of jobStdout) {
    assert.doesNotMatch(block, /accept:\s*'text\/plain'/);
  }
});
