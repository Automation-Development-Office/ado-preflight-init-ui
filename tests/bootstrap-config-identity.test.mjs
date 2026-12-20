import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bootstrapExecutionFingerprintDigest,
  isBootstrapRunStaleForForm,
  authorizeGeneratedPlaybookRequest,
  BOOTSTRAP_CONFIG_CHANGED_BODY,
  BOOTSTRAP_CONFIG_CHANGED_TITLE,
  resolveSubmittedExecutionConsoleView
} from '../src/bootstrapConfigIdentity.mjs';
import { configurationFingerprintDigest } from '../src/bootstrapRunState.mjs';

function baseForm(overrides = {}) {
  return {
    environment: 'dev',
    domain: 'example.com',
    components: ['openshift'],
    component_apps: {
      openshift: [],
      rhel: [],
      patching: [],
      satellite: [],
      aws: [],
      provision: []
    },
    component_options: {
      openshift: ['admin_htpasswd'],
      rhel: [],
      patching: [],
      satellite: [],
      aws: [],
      provision: []
    },
    selected_component_apps: [],
    aap: {
      enabled: false,
      hostname: '',
      git_url: 'https://git.example.com/org/bootstrap.git',
      git_branch: 'summit-connect',
      vault_password: 'vault-secret'
    },
    git: {
      url: 'https://git.example.com/org/bootstrap.git',
      branch: 'summit-connect',
      token: 'glpat-secret',
      auto_push: true
    },
    openshift: {
      api_host: 'https://api.ocp.example:6443',
      apps_domain: 'apps.example.com',
      token: 'sha256~secret',
      storage_class_nfs: true,
      nfs_server: '203.0.113.10',
      nfs_share: '/volume1/openshift'
    },
    ...overrides
  };
}

test('digest is stable across secret value changes', () => {
  const a = bootstrapExecutionFingerprintDigest(baseForm());
  const b = bootstrapExecutionFingerprintDigest(baseForm({
    aap: { ...baseForm().aap, vault_password: 'other-vault' },
    git: { ...baseForm().git, token: 'other-token' },
    openshift: { ...baseForm().openshift, token: 'other-ocp' }
  }));
  assert.equal(a, b);
  assert.equal(a, configurationFingerprintDigest(baseForm()));
  assert.doesNotMatch(JSON.stringify(baseForm()), /never/); // sanity
});

test('HTPasswd → Storage Class changes fingerprint (stale)', () => {
  const htpasswd = baseForm();
  const storage = baseForm({
    component_options: {
      ...baseForm().component_options,
      openshift: ['storage_class']
    }
  });
  const htDigest = bootstrapExecutionFingerprintDigest(htpasswd);
  const stDigest = bootstrapExecutionFingerprintDigest(storage);
  assert.notEqual(htDigest, stDigest);
  assert.equal(
    isBootstrapRunStaleForForm({ formData: storage, runFingerprintDigest: htDigest }),
    true
  );
  assert.equal(
    isBootstrapRunStaleForForm({ formData: htpasswd, runFingerprintDigest: htDigest }),
    false
  );
});

test('same configuration is not stale', () => {
  const form = baseForm();
  const digest = bootstrapExecutionFingerprintDigest(form);
  assert.equal(
    isBootstrapRunStaleForForm({ formData: form, runFingerprintDigest: digest }),
    false
  );
});

test('Execution Environment change requires a fresh Review', () => {
  const a = baseForm({
    aap: {
      ...baseForm().aap,
      enabled: true,
      organization: 'DEV',
      execution_environment: 'ado-ee'
    }
  });
  const b = baseForm({
    aap: {
      ...baseForm().aap,
      enabled: true,
      organization: 'DEV',
      execution_environment: 'ee-supported-rhel9'
    }
  });
  assert.notEqual(
    bootstrapExecutionFingerprintDigest(a),
    bootstrapExecutionFingerprintDigest(b)
  );
});

test('Hub publication settings change the Using AAP fingerprint', () => {
  const base = baseForm({
    aap: {
      ...baseForm().aap,
      enabled: true,
      organization: 'DEV',
      execution_environment: 'ado-ee',
      hub_push_ee: false
    }
  });
  const hubOn = baseForm({
    aap: {
      ...base.aap,
      hub_push_ee: true,
      hub_ee_name: 'ado-ee',
      hub_ee_execution_environment_name: 'DEV-ee'
    }
  });
  const hubRenamed = baseForm({
    aap: {
      ...hubOn.aap,
      hub_ee_execution_environment_name: 'OTHER-ee'
    }
  });
  assert.notEqual(
    bootstrapExecutionFingerprintDigest(base),
    bootstrapExecutionFingerprintDigest(hubOn)
  );
  assert.notEqual(
    bootstrapExecutionFingerprintDigest(hubOn),
    bootstrapExecutionFingerprintDigest(hubRenamed)
  );
});

test('Without AAP fingerprint ignores leftover EE fields', () => {
  const a = baseForm({
    aap: { ...baseForm().aap, enabled: false, execution_environment: 'ado-ee' }
  });
  const b = baseForm({
    aap: { ...baseForm().aap, enabled: false, execution_environment: 'ee-supported-rhel9' }
  });
  assert.equal(
    bootstrapExecutionFingerprintDigest(a),
    bootstrapExecutionFingerprintDigest(b)
  );
});

test('Git branch change requires new Bootstrap', () => {
  const a = baseForm();
  const b = baseForm({
    aap: { ...baseForm().aap, git_branch: 'main' },
    git: { ...baseForm().git, branch: 'main' }
  });
  assert.notEqual(
    bootstrapExecutionFingerprintDigest(a),
    bootstrapExecutionFingerprintDigest(b)
  );
});

test('target cluster API change invalidates prior run', () => {
  const a = baseForm();
  const b = baseForm({
    openshift: { ...baseForm().openshift, api_host: 'https://api.other.example:6443' }
  });
  assert.notEqual(
    bootstrapExecutionFingerprintDigest(a),
    bootstrapExecutionFingerprintDigest(b)
  );
});

test('storage settings change invalidates prior run', () => {
  const a = baseForm({
    component_options: { ...baseForm().component_options, openshift: ['storage_class'] }
  });
  const b = baseForm({
    component_options: { ...baseForm().component_options, openshift: ['storage_class'] },
    openshift: { ...baseForm().openshift, nfs_share: '/volume1/other' }
  });
  assert.notEqual(
    bootstrapExecutionFingerprintDigest(a),
    bootstrapExecutionFingerprintDigest(b)
  );
});

test('authorize rejects fingerprint mismatch (stale HTPasswd under Storage Class)', () => {
  const storageDigest = bootstrapExecutionFingerprintDigest(baseForm({
    component_options: { ...baseForm().component_options, openshift: ['storage_class'] }
  }));
  const auth = authorizeGeneratedPlaybookRequest({
    body: {
      planId: 'plan-htpasswd',
      steps: ['playbooks/openshift/admin-htpasswd.yml'],
      formFingerprintDigest: storageDigest
    },
    localContext: {
      id: 'plan-htpasswd',
      fingerprintDigest: 'deadbeefdeadbeef',
      runId: 'run-old'
    },
    plan: {
      steps: [
        { id: 'playbooks/openshift/admin-htpasswd.yml', playbook: 'playbooks/openshift/admin-htpasswd.yml' }
      ]
    }
  });
  assert.equal(auth.ok, false);
  assert.equal(auth.status, 409);
  assert.match(auth.error, /Configuration has changed/i);
  assert.match(BOOTSTRAP_CONFIG_CHANGED_TITLE, /Configuration changed since this run started/i);
  assert.match(BOOTSTRAP_CONFIG_CHANGED_BODY, /Viewing execution for the previously submitted/i);
  assert.doesNotMatch(BOOTSTRAP_CONFIG_CHANGED_TITLE, /not started/i);
});

test('draft fingerprint mismatch does not invent Not started over a completed run', () => {
  const view = resolveSubmittedExecutionConsoleView({
    bootstrapConfigStale: true,
    bootstrapStatus: 'idle',
    lastBootstrapResult: {
      status: 'complete',
      runId: 'run-mwhwnyfz-1lx213gk',
      fingerprintDigest: '3ce08e50d2403924'
    },
    events: 'PLAY RECAP',
    preview: 'Bootstrap finished'
  });
  assert.equal(view.draftDiverged, true);
  assert.equal(view.viewingSubmittedRun, true);
  assert.equal(view.consoleBootstrapStatus, 'complete');
  assert.match(view.consoleWorkflowLog, /PLAY RECAP|Bootstrap finished/);
});

test('draft fingerprint mismatch preserves running submitted status', () => {
  const view = resolveSubmittedExecutionConsoleView({
    bootstrapConfigStale: true,
    bootstrapStatus: 'idle',
    lastBootstrapResult: { status: 'running', runId: 'run-live' },
    preview: 'TASK [install]'
  });
  assert.equal(view.consoleBootstrapStatus, 'running');
  assert.equal(view.viewingSubmittedRun, true);
});

test('submitted running recovers console even when draft is not marked stale', () => {
  const view = resolveSubmittedExecutionConsoleView({
    bootstrapConfigStale: false,
    bootstrapStatus: 'idle',
    lastBootstrapResult: { status: 'running', runId: 'run-live' },
    preview: 'TASK [install]'
  });
  assert.equal(view.consoleBootstrapStatus, 'running');
  assert.equal(view.viewingSubmittedRun, true);
});

test('matching draft keeps live bootstrapStatus', () => {
  const view = resolveSubmittedExecutionConsoleView({
    bootstrapConfigStale: false,
    bootstrapStatus: 'failed',
    lastBootstrapResult: { status: 'complete' }
  });
  assert.equal(view.consoleBootstrapStatus, 'failed');
  assert.equal(view.viewingSubmittedRun, false);
});

test('authorize rejects unknown playbook path for the run plan', () => {
  const digest = bootstrapExecutionFingerprintDigest(baseForm());
  const auth = authorizeGeneratedPlaybookRequest({
    body: {
      planId: 'plan-1',
      steps: ['playbooks/openshift/admin-htpasswd.yml'],
      formFingerprintDigest: digest
    },
    localContext: { id: 'plan-1', fingerprintDigest: digest, runId: 'run-1' },
    plan: {
      steps: [
        { id: 'playbooks/storage/nfs-csi.yml', playbook: 'playbooks/storage/nfs-csi.yml' }
      ]
    }
  });
  assert.equal(auth.ok, false);
  assert.equal(auth.status, 409);
  assert.match(auth.error, /not part of this Bootstrap run/i);
});

test('authorize accepts matching plan, fingerprint, and step', () => {
  const digest = bootstrapExecutionFingerprintDigest(baseForm());
  const auth = authorizeGeneratedPlaybookRequest({
    body: {
      planId: 'plan-1',
      steps: ['playbooks/openshift/admin-htpasswd.yml'],
      formFingerprintDigest: digest,
      expectedRunId: 'run-1'
    },
    localContext: { id: 'plan-1', fingerprintDigest: digest, runId: 'run-1' },
    plan: {
      steps: [
        { id: 'playbooks/openshift/admin-htpasswd.yml', playbook: 'playbooks/openshift/admin-htpasswd.yml' }
      ]
    }
  });
  assert.equal(auth.ok, true);
});

test('authorize rejects mismatched run ID', () => {
  const digest = bootstrapExecutionFingerprintDigest(baseForm());
  const auth = authorizeGeneratedPlaybookRequest({
    body: {
      planId: 'plan-1',
      steps: ['playbooks/openshift/admin-htpasswd.yml'],
      formFingerprintDigest: digest,
      expectedRunId: 'run-old'
    },
    localContext: { id: 'plan-1', fingerprintDigest: digest, runId: 'run-new' },
    plan: {
      steps: [
        { id: 'playbooks/openshift/admin-htpasswd.yml', playbook: 'playbooks/openshift/admin-htpasswd.yml' }
      ]
    }
  });
  assert.equal(auth.ok, false);
  assert.equal(auth.status, 409);
});

test('missing run fingerprint is not treated as stale form results', () => {
  assert.equal(
    isBootstrapRunStaleForForm({ formData: baseForm(), runFingerprintDigest: null }),
    false
  );
});

/** RHBK under openshift + OpenShift OAuth — valid Components-first schema. */
function rhbkOidcForm(overrides = {}) {
  return baseForm({
    aap: {
      ...baseForm().aap,
      enabled: false,
      organization: 'ADO',
      project: 'ADO-project'
    },
    component_apps: {
      openshift: ['rhbk'],
      rhel: [],
      patching: [],
      satellite: [],
      aws: [],
      provision: []
    },
    component_options: {
      openshift: ['oauth_rhbk'],
      rhel: [],
      patching: [],
      satellite: [],
      aws: [],
      provision: [],
      rhbk: ['install', 'client_scopes', 'realm', 'client']
    },
    // Client payload only lists the live app id.
    selected_component_apps: ['rhbk'],
    ...overrides
  });
}

test('RHBK under openshift + oauth_rhbk is a stable two-operation selection fingerprint', () => {
  const form = rhbkOidcForm();
  const digest = bootstrapExecutionFingerprintDigest(form);
  assert.equal(
    isBootstrapRunStaleForForm({ formData: form, runFingerprintDigest: digest }),
    false
  );
  // Same form again (Step 6 revisit / rerender) stays matched.
  assert.equal(
    isBootstrapRunStaleForForm({
      formData: JSON.parse(JSON.stringify(form)),
      runFingerprintDigest: digest
    }),
    false
  );
});

test('server-expanded selected_component_apps do not invalidate a matching form', () => {
  const clientForm = rhbkOidcForm();
  const clientDigest = bootstrapExecutionFingerprintDigest(clientForm);
  // Server selectedComponentAppsFrom expands oauth_rhbk + rhbk options into synthetic apps.
  const serverForm = rhbkOidcForm({
    selected_component_apps: [
      'rhbk',
      'openshift_oauth_rhbk',
      'rhbk_realm',
      'rhbk_client',
      'rhbk_client_scopes'
    ]
  });
  assert.equal(bootstrapExecutionFingerprintDigest(serverForm), clientDigest);
  assert.equal(
    isBootstrapRunStaleForForm({
      formData: clientForm,
      runFingerprintDigest: bootstrapExecutionFingerprintDigest(serverForm)
    }),
    false
  );
});

test('genuine RHBK option or OpenShift OAuth change still invalidates', () => {
  const base = rhbkOidcForm();
  const baseDigest = bootstrapExecutionFingerprintDigest(base);
  const dropClient = rhbkOidcForm({
    component_options: {
      ...base.component_options,
      rhbk: ['install', 'realm']
    }
  });
  assert.notEqual(bootstrapExecutionFingerprintDigest(dropClient), baseDigest);
  assert.equal(
    isBootstrapRunStaleForForm({ formData: dropClient, runFingerprintDigest: baseDigest }),
    true
  );
  const dropOauth = rhbkOidcForm({
    component_options: {
      ...base.component_options,
      openshift: []
    }
  });
  assert.notEqual(bootstrapExecutionFingerprintDigest(dropOauth), baseDigest);
});

test('page navigation / harmless field churn does not invalidate fingerprint', () => {
  const a = rhbkOidcForm();
  const digest = bootstrapExecutionFingerprintDigest(a);
  const b = rhbkOidcForm({
    component_config: {
      rhbk: {
        clients: [
          { id: 'OpenshiftDev', name: 'OpenshiftDev', create_client: true, origin: 'auto' }
        ],
        clients_dismissed: ['bookstack']
      }
    },
    // UI-only / non-execution noise
    _ui: { step: 6, tab: 'logs' }
  });
  assert.equal(bootstrapExecutionFingerprintDigest(b), digest);
  assert.equal(
    isBootstrapRunStaleForForm({ formData: b, runFingerprintDigest: digest }),
    false
  );
});
