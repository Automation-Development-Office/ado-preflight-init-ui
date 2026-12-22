import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bootstrapExecutionFingerprintDigest,
  canonicalExecutionPayload,
  isBootstrapRunStaleForForm,
  authorizeGeneratedPlaybookRequest,
  BOOTSTRAP_CONFIG_CHANGED_BODY,
  BOOTSTRAP_CONFIG_CHANGED_TITLE,
  resolveSubmittedExecutionConsoleView
} from '../src/bootstrapConfigIdentity.mjs';
import { configurationFingerprintDigest } from '../src/bootstrapRunState.mjs';
import { createExecutionIdentityService } from '../src/executionIdentity.mjs';
import { sha256Hex } from '../src/runPlan.mjs';

const identity = createExecutionIdentityService({ key: Buffer.alloc(32, 9) });

function authorize(opts) {
  return authorizeGeneratedPlaybookRequest({
    identityFor: identity.identityFor,
    identitiesMatch: identity.identitiesMatch,
    ...opts
  });
}

function generationContext(form, extra = {}) {
  return {
    id: extra.id || 'plan-1',
    generationIdentity: identity.identityFor(form),
    runId: extra.runId || 'run-1',
    fingerprintDigest: extra.fingerprintDigest
  };
}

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

test('public digest ignores secret values and never echoes those secrets', () => {
  const original = baseForm();
  const changed = baseForm({
    aap: { ...baseForm().aap, vault_password: 'other-vault' },
    git: { ...baseForm().git, token: 'other-token' },
    openshift: { ...baseForm().openshift, token: 'other-ocp' }
  });
  const a = bootstrapExecutionFingerprintDigest(original);
  const b = bootstrapExecutionFingerprintDigest(changed);
  assert.equal(a, b);
  assert.equal(a, configurationFingerprintDigest(original));
  assert.match(a, /^[a-f0-9]{64}$/);
  assert.doesNotMatch(a, /vault-secret|glpat-secret|sha256~secret/);
  assert.notEqual(a, sha256Hex(canonicalExecutionPayload(original)));
  assert.notEqual(identity.identityFor(original), identity.identityFor(changed));
  assert.equal(
    isBootstrapRunStaleForForm({
      formData: baseForm({ openshift: { ...baseForm().openshift, token: 'other-ocp' } }),
      runFingerprintDigest: a
    }),
    false
  );
  assert.equal(
    isBootstrapRunStaleForForm({
      formData: baseForm({ openshift: { ...baseForm().openshift, token: 'other-ocp' } }),
      runFingerprintDigest: a,
      sessionPayload: original
    }),
    true
  );
});

test('TLS checkbox and OAuth realm changes invalidate the prior run', () => {
  const digest = bootstrapExecutionFingerprintDigest(rhbkOidcForm({
    openshift: {
      ...baseForm().openshift,
      oauth_rhbk: { realm: 'rhdev', verify_ssl: true }
    }
  }));
  assert.equal(
    isBootstrapRunStaleForForm({
      formData: rhbkOidcForm({
        openshift: {
          ...baseForm().openshift,
          oauth_rhbk: { realm: 'rhdev', verify_ssl: false }
        }
      }),
      runFingerprintDigest: digest
    }),
    true
  );
  assert.equal(
    isBootstrapRunStaleForForm({
      formData: rhbkOidcForm({
        openshift: {
          ...baseForm().openshift,
          oauth_rhbk: { realm: 'other', verify_ssl: true }
        }
      }),
      runFingerprintDigest: digest
    }),
    true
  );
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

test('Without AAP leftover EE fields still participate in the execution payload', () => {
  const a = baseForm({
    aap: { ...baseForm().aap, enabled: false, execution_environment: 'ado-ee' }
  });
  const b = baseForm({
    aap: { ...baseForm().aap, enabled: false, execution_environment: 'ee-supported-rhel9' }
  });
  // Public structural digest may hide unused AAP fields. Server HMAC still requires the same payload.
  assert.notEqual(identity.identityFor(a), identity.identityFor(b));
  assert.equal(
    isBootstrapRunStaleForForm({
      formData: b,
      runFingerprintDigest: bootstrapExecutionFingerprintDigest(a),
      sessionPayload: a
    }),
    true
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
  const htpasswdForm = baseForm();
  const storageForm = baseForm({
    component_options: { ...baseForm().component_options, openshift: ['storage_class'] }
  });
  const auth = authorize({
    body: {
      planId: 'plan-htpasswd',
      steps: ['playbooks/openshift/admin-htpasswd.yml'],
      formFingerprintDigest: bootstrapExecutionFingerprintDigest(storageForm),
      preflight: storageForm
    },
    localContext: generationContext(htpasswdForm, { id: 'plan-htpasswd', runId: 'run-old' }),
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
  const form = baseForm();
  const auth = authorize({
    body: {
      planId: 'plan-1',
      steps: ['playbooks/openshift/admin-htpasswd.yml'],
      formFingerprintDigest: bootstrapExecutionFingerprintDigest(form),
      preflight: form
    },
    localContext: generationContext(form),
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
  const form = baseForm();
  const auth = authorize({
    body: {
      planId: 'plan-1',
      steps: ['playbooks/openshift/admin-htpasswd.yml'],
      formFingerprintDigest: bootstrapExecutionFingerprintDigest(form),
      expectedRunId: 'run-1',
      preflight: form
    },
    localContext: generationContext(form),
    plan: {
      steps: [
        { id: 'playbooks/openshift/admin-htpasswd.yml', playbook: 'playbooks/openshift/admin-htpasswd.yml' }
      ]
    }
  });
  assert.equal(auth.ok, true);
});

test('authorize rejects mismatched run ID', () => {
  const form = baseForm();
  const auth = authorize({
    body: {
      planId: 'plan-1',
      steps: ['playbooks/openshift/admin-htpasswd.yml'],
      formFingerprintDigest: bootstrapExecutionFingerprintDigest(form),
      expectedRunId: 'run-old',
      preflight: form
    },
    localContext: generationContext(form, { runId: 'run-new' }),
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

test('UI-only field churn does not invalidate fingerprint', () => {
  const a = rhbkOidcForm();
  const digest = bootstrapExecutionFingerprintDigest(a);
  const b = rhbkOidcForm({
    _ui: { step: 6, tab: 'logs' },
    run_scope: { includeActions: ['bootstrap'] },
    review_token: 'not-configuration'
  });
  assert.equal(bootstrapExecutionFingerprintDigest(b), digest);
  assert.equal(
    isBootstrapRunStaleForForm({ formData: b, runFingerprintDigest: digest }),
    false
  );
});

test('component configuration changes invalidate the prior run', () => {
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
    }
  });
  assert.notEqual(identity.identityFor(b), identity.identityFor(a));
  assert.equal(
    isBootstrapRunStaleForForm({
      formData: b,
      runFingerprintDigest: digest,
      sessionPayload: a
    }),
    true
  );
});

test('authorize rejects a stored generation identity when current preflight is omitted', () => {
  const form = baseForm();
  const auth = authorize({
    body: {
      planId: 'plan-1',
      steps: ['playbooks/openshift/admin-htpasswd.yml'],
      formFingerprintDigest: bootstrapExecutionFingerprintDigest(form)
    },
    localContext: generationContext(form),
    plan: {
      steps: [
        { id: 'playbooks/openshift/admin-htpasswd.yml', playbook: 'playbooks/openshift/admin-htpasswd.yml' }
      ]
    }
  });
  assert.equal(auth.ok, false);
  assert.equal(auth.status, 409);
  assert.match(auth.error, /missing the current configuration/i);
});

test('authorize recomputes identity from preflight and rejects a stale client digest', () => {
  const generated = baseForm();
  const changed = baseForm({
    openshift: { ...baseForm().openshift, token: 'sha256~rotated' }
  });
  const auth = authorize({
    body: {
      planId: 'plan-1',
      steps: ['playbooks/openshift/admin-htpasswd.yml'],
      formFingerprintDigest: bootstrapExecutionFingerprintDigest(generated),
      expectedFingerprintDigest: bootstrapExecutionFingerprintDigest(generated),
      preflight: changed
    },
    localContext: generationContext(generated),
    plan: {
      steps: [
        { id: 'playbooks/openshift/admin-htpasswd.yml', playbook: 'playbooks/openshift/admin-htpasswd.yml' }
      ]
    }
  });
  assert.equal(auth.ok, false);
  assert.equal(auth.status, 409);
  assert.match(auth.error, /Configuration has changed/i);
});

test('missing, empty, invalid, and legacy generation identity cannot authorize execution', () => {
  const form = baseForm();
  const body = {
    planId: 'plan-1',
    steps: ['playbooks/openshift/admin-htpasswd.yml'],
    formFingerprintDigest: bootstrapExecutionFingerprintDigest(form),
    expectedFingerprintDigest: bootstrapExecutionFingerprintDigest(form),
    preflight: form
  };
  const plan = {
    steps: [
      { id: 'playbooks/openshift/admin-htpasswd.yml', playbook: 'playbooks/openshift/admin-htpasswd.yml' }
    ]
  };
  for (const localContext of [
    { id: 'plan-1', runId: 'run-1' },
    { id: 'plan-1', generationIdentity: '', runId: 'run-1' },
    { id: 'plan-1', generationIdentity: 'deadbeefdeadbeef', runId: 'run-1' },
    { id: 'plan-1', fingerprintDigest: bootstrapExecutionFingerprintDigest(form), runId: 'run-1' },
    { id: 'plan-1', fingerprintDigest: sha256Hex(canonicalExecutionPayload(form)), runId: 'run-1' }
  ]) {
    const auth = authorize({ body, localContext, plan });
    assert.equal(auth.ok, false);
    assert.equal(auth.status, 409);
    assert.match(auth.error, /generation identity/i);
  }
});

test('TLS, realm, password, token, and CA changes invalidate generation identity', () => {
  const generated = rhbkOidcForm({
    openshift: {
      ...baseForm().openshift,
      token: 'sha256~secret',
      oauth_rhbk: {
        realm: 'rhdev',
        verify_ssl: true,
        ca_pem: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----'
      }
    }
  });
  const plan = {
    steps: [
      { id: 'playbooks/openshift/admin-htpasswd.yml', playbook: 'playbooks/openshift/admin-htpasswd.yml' }
    ]
  };
  const cases = [
    rhbkOidcForm({
      openshift: { ...generated.openshift, oauth_rhbk: { ...generated.openshift.oauth_rhbk, verify_ssl: false } }
    }),
    rhbkOidcForm({
      openshift: { ...generated.openshift, oauth_rhbk: { ...generated.openshift.oauth_rhbk, realm: 'other' } }
    }),
    rhbkOidcForm({
      ...generated,
      aap: { ...generated.aap, vault_password: 'rotated-vault' }
    }),
    rhbkOidcForm({
      openshift: { ...generated.openshift, token: 'sha256~rotated' }
    }),
    rhbkOidcForm({
      openshift: {
        ...generated.openshift,
        oauth_rhbk: { ...generated.openshift.oauth_rhbk, ca_pem: '-----BEGIN CERTIFICATE-----\nOTHER\n-----END CERTIFICATE-----' }
      }
    })
  ];
  for (const changed of cases) {
    const auth = authorize({
      body: {
        planId: 'plan-1',
        steps: ['playbooks/openshift/admin-htpasswd.yml'],
        preflight: changed
      },
      localContext: generationContext(generated),
      plan
    });
    assert.equal(auth.ok, false, JSON.stringify(changed.openshift?.oauth_rhbk || changed.aap));
    assert.equal(auth.status, 409);
  }
  const same = authorize({
    body: {
      planId: 'plan-1',
      steps: ['playbooks/openshift/admin-htpasswd.yml'],
      preflight: generated
    },
    localContext: generationContext(generated),
    plan
  });
  assert.equal(same.ok, true);
});
