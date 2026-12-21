import test from 'node:test';
import assert from 'node:assert/strict';
import {
  stampRequirementsYaml,
  shouldRefreshControllerDependencies,
  refreshDecisionReason,
  interpretProjectUpdateStdout,
  formatDependencyRefreshRecap,
  sameVersionCollectionChanged
} from '../src/controllerDependencyRefresh.mjs';
import { bootstrapExecutionFingerprintDigest } from '../src/bootstrapConfigIdentity.mjs';
import { buildReviewPlanView } from '../src/reviewPlanView.mjs';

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

test('operator checkbox, replace-all, and same-version content change request refresh', () => {
  assert.equal(shouldRefreshControllerDependencies({
    aap: { enabled: true },
    git: { refresh_controller_dependencies: true }
  }), true);
  assert.equal(refreshDecisionReason({
    aap: { enabled: true },
    git: { overrides: { all: true } }
  }), 'replace-all');
  assert.equal(shouldRefreshControllerDependencies({
    aap: { enabled: true },
    git: {}
  }, { collectionContentChanged: true }), true);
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

test('Step 5 Review shows the effective dependency refresh setting', () => {
  const off = buildReviewPlanView({
    data: {
      aap: { enabled: true, hostname: 'https://aap.example', organization: 'DEV', project: 'DEV-project' },
      git: { refresh_controller_dependencies: false, overrides: { all: false } }
    }
  });
  assert.equal(off.git.refreshControllerDependencies, 'Disabled');
  const included = buildReviewPlanView({
    data: {
      aap: { enabled: true, hostname: 'https://aap.example', organization: 'DEV', project: 'DEV-project' },
      git: { overrides: { all: true, group_vars_current_env: true, job_and_workflow_templates: true } }
    }
  });
  assert.equal(included.git.refreshControllerDependencies, 'Included');
  const noAap = buildReviewPlanView({
    data: {
      aap: { enabled: false },
      git: { refresh_controller_dependencies: true }
    }
  });
  assert.equal(noAap.git.refreshControllerDependencies, 'Not applicable');
});

test('recap reports failed refresh instead of sync success', () => {
  assert.match(
    formatDependencyRefreshRecap({
      requested: true,
      ok: false,
      error: 'Controller skipped collection installation because the requirements cache was reused.'
    }),
    /failed/
  );
});
