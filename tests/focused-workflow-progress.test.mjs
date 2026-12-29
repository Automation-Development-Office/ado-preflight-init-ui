/**
 * Focused Quick Action Workflow Progress is derived from the reviewed plan
 * and log evidence. Generic Bootstrap stages that are out of scope stay out.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { ACTION_IDS } from '../src/runPlan.mjs';
import {
  buildFocusedWorkflowRows,
  focusedAuthFacts,
  focusedWorkflowOmitsInapplicableBootstrap,
  shouldPresentFocusedWorkflow
} from '../src/focusedWorkflowProgress.mjs';
import {
  resolveWorkflowProgressBadge,
  summarizeApplicableStageProgress
} from '../src/consoleWorkflowPlan.mjs';
import { bootstrapWorkflowRows, markWorkflowRows } from '../src/controllerWorkflowCatalog.mjs';

const authData = {
  aap: {
    hostname: 'https://aap-aap.apps.ocp-dev.dev.example.com',
    auth: {
      keycloak_oidc: {
        enabled: true,
        name: 'Keycloak OIDC',
        key: 'aap-gateway',
        authorization_url: 'https://keycloak.apps.ocp-dev.dev.example.com/realms/rhdev/protocol/openid-connect/auth',
        verify_ssl: true,
        superuser_groups: '',
        organization_maps: []
      }
    }
  }
};

const authPreview = {
  engine: 'standalone',
  included: [{ id: ACTION_IDS.gatewayAuth, label: 'Gateway authentication' }]
};

const SUCCESS_LOG = `
TASK [Build AAP gateway authenticators from preflight auth] ********************
ok: [localhost]
TASK [Encrypt generated vault files] *******************************************
changed: [localhost]
TASK [Gateway auth | Apply authenticators and authenticator maps] **************
changed: [localhost]
PLAY RECAP *********************************************************************
localhost                  : ok=114  changed=12  failed=0
`;

test('legacy wizard keeps generic Bootstrap stages', () => {
  assert.equal(shouldPresentFocusedWorkflow({ kind: 'legacy', preview: authPreview }), false);
  assert.equal(buildFocusedWorkflowRows({ kind: 'legacy', preview: authPreview, data: authData }), null);
});

test('Configure AAP Authentication shows operation facts, not Git or playbook stages', () => {
  const rows = buildFocusedWorkflowRows({
    kind: 'focused',
    preview: authPreview,
    preferredOperation: 'configure-aap',
    data: authData,
    logText: SUCCESS_LOG,
    status: 'complete',
    exitCode: 0
  });
  const labels = rows.map((row) => row.label);
  assert.ok(labels.includes('Authentication configuration generation'));
  assert.ok(labels.includes('Credential encryption'));
  assert.ok(labels.includes('Gateway authenticator application'));
  assert.ok(labels.includes('Authenticator readback verification'));
  assert.ok(labels.includes('Completion'));
  assert.equal(labels.includes('Authenticator mappings'), false);
  assert.equal(focusedWorkflowOmitsInapplicableBootstrap(rows), true);
  assert.equal(rows.some((row) => /Git|playbook|job template|project sync/i.test(row.label)), false);
  assert.equal(rows.find((row) => row.id === 'fa-generate').statusLabel, 'Complete');
  assert.equal(rows.find((row) => row.id === 'fa-encrypt').statusLabel, 'Complete');
  assert.equal(rows.find((row) => row.id === 'fa-apply').statusLabel, 'Complete');
  assert.equal(rows.find((row) => row.id === 'fa-readback').statusLabel, 'Not verified');
  assert.equal(rows.find((row) => row.id === 'fa-complete').statusLabel, 'Complete');
  const facts = focusedAuthFacts({ data: authData, preferredOperation: 'configure-aap' });
  assert.equal(facts.operation, 'Configure AAP Authentication');
  assert.equal(facts.realm, 'rhdev');
  assert.equal(facts.clientId, 'aap-gateway');
  assert.match(facts.tls, /Verify/);
});

test('mappings appear only when selected, and readback is never claimed from Ansible success', () => {
  const withMaps = {
    ...authData,
    aap: {
      ...authData.aap,
      auth: {
        keycloak_oidc: {
          ...authData.aap.auth.keycloak_oidc,
          superuser_groups: 'aap-admins'
        }
      }
    }
  };
  const rows = buildFocusedWorkflowRows({
    kind: 'focused',
    preview: authPreview,
    preferredOperation: 'configure-aap',
    data: withMaps,
    logText: SUCCESS_LOG,
    status: 'complete',
    exitCode: 0
  });
  assert.equal(rows.some((row) => row.id === 'fa-maps'), true);
  assert.equal(rows.find((row) => row.id === 'fa-readback').state, 'not-verified');
  assert.doesNotMatch(rows.map((row) => row.detail).join(' '), /OAuth login succeeded|sign-in succeeded/i);
});

test('generic Bootstrap marking of a focused-looking log would still list Git when auto-push is off', () => {
  const generic = markWorkflowRows(
    bootstrapWorkflowRows(authData, {
      usingAap: true,
      gitAutoPush: false,
      gitUrl: 'https://gitlab.example/bootstrap.git',
      executionPhase: 'generation'
    }),
    SUCCESS_LOG,
    'complete'
  );
  assert.ok(generic.some((row) => row.id === 'bs-git' || row.id === 'bs-scaffold' || row.id === 'bs-seeds' || row.id === 'bs-sync'));
});

test('failed Gateway authentication is Failed, not Complete', () => {
  const log = `
TASK [Build AAP gateway authenticators from preflight auth]
ok: [localhost]
TASK [Gateway auth | Apply authenticators and authenticator maps]
fatal: [localhost]: FAILED!
`;
  const rows = buildFocusedWorkflowRows({
    kind: 'focused',
    preview: authPreview,
    preferredOperation: 'configure-aap',
    data: authData,
    logText: log,
    status: 'failed',
    exitCode: 2
  });
  assert.equal(rows.find((row) => row.id === 'fa-apply').state, 'failed');
  assert.equal(rows.find((row) => row.id === 'fa-complete').state, 'failed');
  assert.equal(resolveWorkflowProgressBadge({ rows, bootstrapStatus: 'failed', presentedBootstrapStatus: 'failed' }), 'failed');
});

test('skipped Gateway authentication is Skipped, not Complete', () => {
  const log = `
TASK [Gateway auth | Skip when no authenticators configured]
ok: [localhost]
No gateway_authenticators configured; skipping AAP Auth apply
PLAY RECAP
`;
  const rows = buildFocusedWorkflowRows({
    kind: 'focused',
    preview: authPreview,
    preferredOperation: 'configure-aap',
    data: authData,
    logText: log,
    status: 'complete',
    exitCode: 0
  });
  assert.equal(rows.find((row) => row.id === 'fa-apply').statusLabel, 'Skipped');
});

test('full-engine focused Configure OpenShift keeps generic Bootstrap stages', () => {
  assert.equal(buildFocusedWorkflowRows({
    kind: 'focused',
    preview: {
      engine: 'full',
      included: [{ id: 'openshift/console_banner', label: 'Console banner' }]
    },
    preferredOperation: 'configure-openshift',
    data: { aap: { enabled: false } },
    logText: SUCCESS_LOG,
    status: 'complete',
    exitCode: 0
  }), null);
});

test('focused Galaxy setup omits Git, playbook generation, job templates and project sync', () => {
  const rows = buildFocusedWorkflowRows({
    kind: 'focused',
    preview: {
      engine: 'standalone',
      included: [{ id: ACTION_IDS.galaxySetup, label: 'Galaxy setup' }]
    },
    preferredOperation: 'configure-aap',
    data: { aap: { hostname: 'https://aap.example', galaxy_setup_enabled: true } },
    logText: 'TASK [Galaxy credentials]\nok: [localhost]\nPLAY RECAP\n',
    status: 'complete',
    exitCode: 0
  });
  assert.equal(focusedWorkflowOmitsInapplicableBootstrap(rows), true);
  assert.ok(rows.some((row) => row.id === 'fa-op-aap.galaxy_setup'));
  const summary = summarizeApplicableStageProgress(rows);
  assert.ok(summary.total >= 2);
});

test('not-verified readback does not block a successful focused badge', () => {
  const rows = buildFocusedWorkflowRows({
    kind: 'focused',
    preview: authPreview,
    preferredOperation: 'configure-aap',
    data: authData,
    logText: SUCCESS_LOG,
    status: 'complete',
    exitCode: 0
  });
  assert.equal(
    resolveWorkflowProgressBadge({ rows, bootstrapStatus: 'complete', presentedBootstrapStatus: 'complete' }),
    'complete'
  );
});
