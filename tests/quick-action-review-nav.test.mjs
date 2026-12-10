/**
 * Step 5 footer Continue gate for all four Quick Actions.
 * Review panel is informational; only ado-step-foot Continue may proceed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isInstallConfigureOperation,
  operationLabel,
  operationReviewCanContinue,
  buildOperationRecap,
  openshiftApiTargetHints
} from '../src/quickOperationRecap.mjs';
import { installReadyHelpers, withInstallMode } from './helpers/installAapDiscovery.mjs';

const GATE_MESSAGES = /Discover existing AAP resources|Select Install mode/;

const FOUR_ACTIONS = [
  'install-aap',
  'install-openshift',
  'configure-aap',
  'configure-openshift'
];

test('all four Quick Actions are Install/Configure operations', () => {
  for (const action of FOUR_ACTIONS) {
    assert.equal(isInstallConfigureOperation(action), true, action);
    assert.ok(operationLabel(action));
  }
  assert.equal(isInstallConfigureOperation('onboard-aap'), false);
});

test('Install AAP: invalid config blocks Continue; valid OpenShift config allows it', () => {
  const invalidBase = {
    environment: 'dev',
    aap: { admin_password: '', vault_password: '' },
    openshift: { api_host: '', token: '' },
    pre_installs: { install_aap: true, aap: { install_target: 'openshift' } },
    component_config: {
      aap: {
        namespace: '',
        storage: '',
        install_hub: true,
        hub_storage_type: 'S3',
        hub_s3_secret: ''
      }
    }
  };
  // Discover ran and a mode is chosen, so the block below comes from the configuration itself.
  const invalid = withInstallMode(invalidBase, 'fresh');
  const invalidHelpers = installReadyHelpers(invalid);
  assert.equal(operationReviewCanContinue('install-aap', invalid, invalidHelpers), false);
  const recapBad = buildOperationRecap('install-aap', invalid, invalidHelpers);
  assert.ok(recapBad.missing.length > 0);
  assert.ok(
    !recapBad.missing.some((m) => GATE_MESSAGES.test(m)),
    'invalid config must be blocked by its own fields, not by the Discover / mode gate'
  );

  const validBase = {
    environment: 'dev',
    aap: { admin_password: 'admin', vault_password: 'vault', version: '27' },
    openshift: { api_host: 'https://api.example:6443', token: 'tok' },
    pre_installs: { install_aap: true, aap: { install_target: 'openshift' } },
    component_config: {
      aap: {
        namespace: 'aap',
        storage: '',
        deployment_version: '2.7',
        install_controller: true,
        install_hub: true,
        hub_storage_type: 'S3',
        hub_s3_secret: 'minio-creds',
        hub_s3_bucket: 'dev-aap-hub',
        hub_s3_region: 'us-east-1',
        hub_s3_endpoint: 'https://minio-api-minio.apps.dev.example.com',
        database_type: 'managed',
        postgres_storage: 'example-iscsi-storage',
        postgres_storage_size: '20Gi'
      }
    }
  };
  const valid = withInstallMode(validBase, 'fresh');
  assert.equal(operationReviewCanContinue('install-aap', valid, installReadyHelpers(valid)), true);
});

test('Install OpenShift: missing pull secret blocks; complete agent config allows Continue', () => {
  const invalid = {
    environment: 'dev',
    domain: '',
    aap: { vault_password: '' },
    openshift: {
      cluster_name: '',
      agent_installer: { pull_secret: '', ssh_public_key: '' }
    }
  };
  assert.equal(operationReviewCanContinue('install-openshift', invalid), false);

  const valid = {
    environment: 'dev',
    domain: 'example.com',
    aap: { vault_password: 'vault' },
    openshift: {
      cluster_name: 'lab',
      agent_installer: {
        cluster_name: 'lab',
        base_domain: 'example.com',
        pull_secret: '{"auths":{}}',
        ssh_public_key: 'ssh-ed25519 AAAA'
      }
    }
  };
  assert.equal(operationReviewCanContinue('install-openshift', valid), true);
});

test('Configure AAP: missing hostname/auth blocks; ready day-2 allows Continue', () => {
  const invalid = {
    environment: 'dev',
    aap: {
      enabled: true,
      hostname: '',
      organization: '',
      project: '',
      inventory: '',
      admin_password: '',
      oauth_token: ''
    }
  };
  assert.equal(operationReviewCanContinue('configure-aap', invalid), false);

  const valid = {
    environment: 'dev',
    aap: {
      enabled: true,
      hostname: 'https://aap.example',
      version: '27',
      organization: 'DEV',
      project: 'DEV-project',
      inventory: 'DEV-inventory',
      admin_password: 'admin',
      vault_password: 'vault',
      oauth_token: ''
    }
  };
  assert.equal(operationReviewCanContinue('configure-aap', valid), true);
});

test('Configure OpenShift: missing platform selection blocks; selected OpenShift with API allows Continue', () => {
  const helpers = {
    openshiftConfigureReview: (source) => {
      const hasPlatform = (source.components || []).includes('openshift')
        || (source.components || []).includes('all');
      const missing = [];
      if (!hasPlatform) missing.push('OpenShift platform selected');
      if (!String(source.openshift?.api_host || '').trim()) missing.push('OpenShift API host');
      if (!String(source.openshift?.token || '').trim()) missing.push('OpenShift API token');
      return {
        lines: [`OpenShift selected: ${hasPlatform ? 'yes' : 'no'}`],
        missing,
        hasPlatform
      };
    }
  };

  const invalid = {
    environment: 'dev',
    components: [],
    aap: { vault_password: '' },
    openshift: { api_host: '', token: '' }
  };
  assert.equal(operationReviewCanContinue('configure-openshift', invalid, helpers), false);

  const valid = {
    environment: 'dev',
    components: ['openshift'],
    aap: { vault_password: 'vault' },
    openshift: { api_host: 'https://api.example:6443', token: 'tok' }
  };
  assert.equal(operationReviewCanContinue('configure-openshift', valid, helpers), true);
});

test('git check alone does not block Continue for any of the four actions', () => {
  const sources = {
    'install-aap': {
      environment: 'dev',
      aap: { admin_password: 'a', vault_password: 'v' },
      openshift: { api_host: 'https://api.example:6443', token: 't' },
      pre_installs: { install_aap: true, aap: { install_target: 'openshift' } },
      component_config: {
        aap: {
          namespace: 'aap',
          install_mode: 'fresh',
          install_hub: false,
          install_controller: true,
          database_type: 'managed',
          postgres_storage: 'example-iscsi-storage',
          postgres_storage_size: '20Gi'
        }
      },
      git: { url: '' },
      aap_git: {}
    },
    'install-openshift': {
      environment: 'dev',
      domain: 'example.com',
      aap: { vault_password: 'vault' },
      openshift: {
        cluster_name: 'lab',
        agent_installer: {
          cluster_name: 'lab',
          base_domain: 'example.com',
          pull_secret: 'ps',
          ssh_public_key: 'ssh-ed25519 AAAA'
        }
      }
    },
    'configure-aap': {
      environment: 'dev',
      aap: {
        hostname: 'https://aap.example',
        organization: 'DEV',
        project: 'p',
        inventory: 'i',
        admin_password: 'a',
        vault_password: 'v'
      }
    },
    'configure-openshift': {
      environment: 'dev',
      components: ['openshift'],
      aap: { vault_password: 'vault' },
      openshift: { api_host: 'https://api.example:6443', token: 't' }
    }
  };

  // Install AAP is only "ready" once Discover ran and a mode is chosen, so the helpers carry a
  // real inventory for that source. The other three actions ignore it.
  const helpers = installReadyHelpers(sources['install-aap'], {
    openshiftConfigureReview: () => ({
      lines: ['ok'],
      missing: [],
      hasPlatform: true
    })
  });

  for (const action of FOUR_ACTIONS) {
    const recap = buildOperationRecap(action, sources[action], helpers);
    const gitCheck = (recap.checks || []).find((c) => c.id === 'git');
    assert.ok(gitCheck, `${action} has git check`);
    assert.equal(
      operationReviewCanContinue(action, sources[action], helpers),
      true,
      `${action} Continue must ignore advisory git gap`
    );
  }
});

test('non Quick Action always allows Continue (full wizard path)', () => {
  assert.equal(operationReviewCanContinue(null, {}), true);
  assert.equal(operationReviewCanContinue(undefined, { aap: {} }), true);
});

test('App Review panel has no in-content Continue button; footer keeps the gate', async () => {
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const app = await fs.readFile(path.join(root, 'src/App.jsx'), 'utf8');
  // Single button label lives in the footer ternary — help copy may mention the name.
  assert.match(
    app,
    /ado-step-foot[\s\S]*initStep === 'review' \? 'Continue to Bootstrap' : 'Next'/
  );
  assert.equal(
    (app.match(/initStep === 'review' \? 'Continue to Bootstrap' : 'Next'/g) || []).length,
    1
  );
  assert.ok(
    !/continueToBootstrap/.test(app),
    'obsolete continueToBootstrap handler must be removed'
  );
  assert.ok(
    !/onClick=\{continueToBootstrap\}/.test(app)
  );
  assert.match(app, /operationReviewCanContinue/);
});

test('no target-cluster confirmation modal; Continue goes straight to execution', async () => {
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const app = await fs.readFile(path.join(root, 'src/App.jsx'), 'utf8');
  assert.ok(!/installTargetConfirmOpen/.test(app));
  assert.ok(!/Confirm OpenShift target cluster/.test(app));
  assert.ok(!/Confirm cluster and continue/.test(app));
  assert.ok(!/setInstallTargetConfirmOpen/.test(app));
  // Footer onClick must call goInit('execution') without an intervening confirm.
  assert.match(
    app,
    /if \(initStep === 'review'\) \{[\s\S]*?goInit\('execution'\);/
  );
});

test('inline DEV/PROD target hints appear in Review lines (not as blockers)', () => {
  assert.deepEqual(openshiftApiTargetHints(''), []);
  assert.match(
    openshiftApiTargetHints('https://api.prod.example.com:6443').join('\n'),
    /PROD/
  );
  assert.match(
    openshiftApiTargetHints('https://api.dev.example.com:6443').join('\n'),
    /DEV/
  );

  const source = {
    environment: 'dev',
    aap: { admin_password: 'a', vault_password: 'v' },
    openshift: { api_host: 'https://api.prod.example.com:6443', token: 't' },
    pre_installs: { install_aap: true, aap: { install_target: 'openshift' } },
    component_config: {
      aap: {
        namespace: 'aap',
        install_mode: 'fresh',
        install_hub: true,
        hub_storage_type: 'S3',
        hub_s3_secret: 'minio-creds',
        hub_s3_bucket: 'dev-aap-hub',
        hub_s3_region: 'us-east-1',
        hub_s3_endpoint: 'https://minio-api-minio.apps.dev.example.com',
        database_type: 'managed',
        postgres_storage: 'example-iscsi-storage',
        postgres_storage_size: '20Gi'
      }
    }
  };
  const helpers = installReadyHelpers(source);
  const recap = buildOperationRecap('install-aap', source, helpers);
  assert.match(recap.lines.join('\n'), /OpenShift API host: https:\/\/api\.prod\.example\.com:6443/);
  assert.match(recap.lines.join('\n'), /Target note:.*PROD/);
  assert.doesNotMatch(recap.lines.join('\n'), /Confirm target cluster before install/);
  // Hint is informational — does not add to missing / block Continue.
  assert.equal(operationReviewCanContinue('install-aap', source, helpers), true);
});
