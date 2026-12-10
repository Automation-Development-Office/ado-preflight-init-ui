/**
 * Sidebar step icons must mirror Review readiness — not visit history.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  STEP_STATUS,
  bootstrapExecutionStarted,
  wizardExecutionStepStatus,
  wizardInitStepStatuses
} from '../src/wizardArchitecture.mjs';
import { hasConfiguredSecret } from '../src/preflightSecrets.mjs';
import { openshiftConnectionMissing } from '../src/componentReadiness.mjs';
import { operationReviewCanContinue } from '../src/quickOperationRecap.mjs';
import { installReadyHelpers } from './helpers/installAapDiscovery.mjs';

const baseHelpers = {
  hasConfiguredSecret,
  openshiftConnectionMissing
};

function installAapReadySource(overrides = {}) {
  return {
    environment: 'dev',
    domain: 'dev.example.com',
    aap: {
      admin_password: 'admin',
      vault_password: 'vault',
      version: '27',
      // Intentionally no git_url — advisory for Install AAP Continue.
      git_url: '',
      enabled: false
    },
    git: { url: '', token: '' },
    openshift: {
      api_host: 'https://api.cluster.example.com:6443',
      token: 'tok'
    },
    pre_installs: { install_aap: true, aap: { install_target: 'openshift' } },
    component_config: {
      aap: {
        namespace: 'aap',
        // Discover ran and a mode is chosen (Install AAP gate); the helpers carry the inventory.
        install_mode: 'fresh',
        storage: 'nfs-csi',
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
    },
    components: [],
    ...overrides
  };
}

test('bootstrapExecutionStarted only after a run begins', () => {
  assert.equal(bootstrapExecutionStarted('idle'), false);
  assert.equal(bootstrapExecutionStarted(''), false);
  assert.equal(bootstrapExecutionStarted('running'), true);
  assert.equal(bootstrapExecutionStarted('complete'), true);
  assert.equal(bootstrapExecutionStarted('failed'), true);
  assert.equal(bootstrapExecutionStarted('interrupted'), true);
});

test('Install AAP focused: Review green when operation ready even if Git empty', () => {
  const data = installAapReadySource();
  const helpers = {
    ...baseHelpers,
    ...installReadyHelpers(data),
    preferredOperation: 'install-aap',
    bootstrapStatus: 'idle'
  };
  assert.equal(operationReviewCanContinue('install-aap', data, helpers), true);
  const statuses = wizardInitStepStatuses(data, helpers);
  assert.equal(statuses.review.status, STEP_STATUS.complete);
  assert.deepEqual(statuses.review.gaps, []);
  // Step 6 numbered — Bootstrap not started.
  assert.equal(statuses.execution.status, STEP_STATUS.not_configured);
  // Install AAP without auto_push does not require Git URL/PAT on Step 2.
  assert.equal(statuses.path.status, STEP_STATUS.complete);
});

test('Install AAP focused: Review yellow when required fields missing', () => {
  const data = installAapReadySource({
    aap: { admin_password: '', vault_password: '', git_url: '' },
    openshift: { api_host: '', token: '' },
    component_config: {
      aap: {
        namespace: '',
        install_hub: true,
        hub_storage_type: 'S3',
        hub_s3_secret: ''
      }
    }
  });
  const helpers = {
    ...baseHelpers,
    preferredOperation: 'install-aap',
    installAapTarget: () => 'openshift',
    bootstrapStatus: 'idle'
  };
  assert.equal(operationReviewCanContinue('install-aap', data, helpers), false);
  const statuses = wizardInitStepStatuses(data, helpers);
  assert.equal(statuses.review.status, STEP_STATUS.needs_attention);
  assert.ok(statuses.review.gaps.length > 0);
  assert.equal(statuses.execution.status, STEP_STATUS.needs_attention);
});

test('untouched full wizard: Review not_configured until earlier steps complete', () => {
  const statuses = wizardInitStepStatuses({
    environment: '',
    domain: '',
    aap: {},
    git: {},
    components: []
  }, { ...baseHelpers, bootstrapStatus: 'idle' });
  assert.equal(statuses.setup.status, STEP_STATUS.needs_attention);
  assert.equal(statuses.review.status, STEP_STATUS.needs_attention);
  assert.equal(statuses.execution.status, STEP_STATUS.needs_attention);
});

test('wizardExecutionStepStatus maps Bootstrap run state (not visit / not Step 5 alone)', () => {
  assert.equal(wizardExecutionStepStatus('idle').status, STEP_STATUS.not_configured);
  assert.equal(wizardExecutionStepStatus('idle', { blocked: false }).status, STEP_STATUS.not_configured);
  assert.equal(
    wizardExecutionStepStatus('idle', { blocked: true }).status,
    STEP_STATUS.needs_attention
  );
  assert.equal(wizardExecutionStepStatus('running').status, STEP_STATUS.running);
  assert.equal(wizardExecutionStepStatus('complete').status, STEP_STATUS.complete);
  assert.equal(wizardExecutionStepStatus('failed').status, STEP_STATUS.failed);
  assert.equal(wizardExecutionStepStatus('interrupted').status, STEP_STATUS.failed);
  // Actual run status wins over blocked once Bootstrap has started.
  assert.equal(
    wizardExecutionStepStatus('running', { blocked: true }).status,
    STEP_STATUS.running
  );
  assert.equal(
    wizardExecutionStepStatus('complete', { blocked: true }).status,
    STEP_STATUS.complete
  );
});

test('full wizard ready: Review complete; Execution numbered until Bootstrap runs', () => {
  const data = {
    environment: 'dev',
    domain: 'dev.example.com',
    deployment_mode: 'disconnected',
    components: ['openshift'],
    component_apps: { openshift: ['grafana'] },
    selected_component_apps: ['grafana'],
    component_options: {},
    aap: {
      enabled: true,
      hostname: 'https://aap.example',
      organization: 'DEV',
      vault_password: 'vault',
      oauth_token: 'tok',
      git_url: 'https://gitlab.example/group/repo.git',
      git_branch: 'main'
    },
    git: { token: 'glpat-x', auto_push: false },
    openshift: { api_host: 'https://api.example:6443', token: 'ocp' }
  };
  const idle = wizardInitStepStatuses(data, { ...baseHelpers, bootstrapStatus: 'idle' });
  assert.equal(idle.review.status, STEP_STATUS.complete);
  // Ready ≠ success — still numbered.
  assert.equal(idle.execution.status, STEP_STATUS.not_configured);

  const running = wizardInitStepStatuses(data, { ...baseHelpers, bootstrapStatus: 'running' });
  assert.equal(running.execution.status, STEP_STATUS.running);

  const done = wizardInitStepStatuses(data, { ...baseHelpers, bootstrapStatus: 'complete' });
  assert.equal(done.execution.status, STEP_STATUS.complete);

  const failed = wizardInitStepStatuses(data, { ...baseHelpers, bootstrapStatus: 'failed' });
  assert.equal(failed.execution.status, STEP_STATUS.failed);
});

test('all four Quick Actions: Review status tracks operationReviewCanContinue', () => {
  const cases = [
    {
      op: 'install-aap',
      data: installAapReadySource(),
      helpers: installReadyHelpers(installAapReadySource()),
      expectReady: true
    },
    {
      op: 'install-openshift',
      data: {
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
      helpers: {},
      expectReady: true
    },
    {
      op: 'configure-aap',
      data: {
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
      helpers: {},
      expectReady: true
    },
    {
      op: 'configure-openshift',
      data: {
        environment: 'dev',
        components: ['openshift'],
        aap: { vault_password: 'vault' },
        openshift: { api_host: 'https://api.example:6443', token: 't' }
      },
      helpers: {
        openshiftConfigureReview: () => ({
          lines: [],
          missing: [],
          hasPlatform: true
        })
      },
      expectReady: true
    }
  ];

  for (const item of cases) {
    const helpers = {
      ...baseHelpers,
      ...item.helpers,
      preferredOperation: item.op,
      bootstrapStatus: 'idle'
    };
    assert.equal(
      operationReviewCanContinue(item.op, item.data, helpers),
      item.expectReady,
      item.op
    );
    const statuses = wizardInitStepStatuses(item.data, helpers);
    assert.equal(
      statuses.review.status,
      item.expectReady ? STEP_STATUS.complete : STEP_STATUS.needs_attention,
      `${item.op} review`
    );
    assert.equal(
      statuses.execution.status,
      item.expectReady ? STEP_STATUS.not_configured : STEP_STATUS.needs_attention,
      `${item.op} execution`
    );
  }
});

test('visited flag is not an input to wizardInitStepStatuses', () => {
  const data = installAapReadySource();
  const helpers = {
    ...baseHelpers,
    ...installReadyHelpers(data),
    preferredOperation: 'install-aap',
    bootstrapStatus: 'idle',
    visitedInit: new Set(['setup', 'path', 'platforms', 'configure', 'review', 'execution'])
  };
  const statuses = wizardInitStepStatuses(data, helpers);
  assert.equal(statuses.review.status, STEP_STATUS.complete);
  assert.equal(statuses.execution.status, STEP_STATUS.not_configured);
});
