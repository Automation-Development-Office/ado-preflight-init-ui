/**
 * Step 5 card presentation — flags/lines must match bootstrapExecutionPlan.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildBootstrapExecutionPlan,
  resolveLiveBootstrapFlags
} from '../src/bootstrapExecutionPlan.mjs';
import { buildReviewPlanView } from '../src/reviewPlanView.mjs';

function base(overrides = {}) {
  return {
    environment: 'dev',
    domain: 'dev.example.com',
    deployment_mode: 'disconnected',
    components: [],
    component_apps: {},
    component_options: {},
    component_config: {},
    git: { auto_push: false, url: '', branch: 'main' },
    aap: {
      enabled: false,
      vault_password: 'vault-test',
      vault_credential_name: 'DEV-vault',
      git_url: '',
      git_branch: 'main'
    },
    openshift: {},
    ...overrides
  };
}

describe('review plan view (presentation only)', () => {
  it('OpenShift ingress-only: chips + flags match live Bootstrap plan', () => {
    const data = base({
      components: ['openshift'],
      component_options: { openshift: ['update_default_ingress'] },
      component_config: { cert_manager: { update_default_ingress: true } },
      openshift: {
        api_host: 'https://api.dev.example.com:6443',
        apps_domain: 'apps.dev.example.com'
      },
      git: {
        auto_push: true,
        url: 'https://gitlab.example.com/example-org/bootstrap-sample.git',
        branch: 'summit-connect'
      },
      aap: {
        enabled: false,
        vault_password: 'vault-test',
        vault_credential_name: 'DEV-vault',
        git_url: 'https://gitlab.example.com/example-org/bootstrap-sample.git',
        git_branch: 'summit-connect'
      }
    });
    const flags = resolveLiveBootstrapFlags(data);
    const plan = buildBootstrapExecutionPlan(data);
    const view = buildReviewPlanView({ data });

    assert.equal(view.effectiveFlagsFingerprint, JSON.stringify({
      generate_playbooks: flags.generate_playbooks,
      generate_aap_configs: flags.generate_aap_configs,
      bootstrap_apply_aap_configs: flags.bootstrap_apply_aap_configs,
      bootstrap_hub_update_collection_only: flags.bootstrap_hub_update_collection_only,
      autoGitPush: flags.autoGitPush,
      generate_playbook_repo_git_push: flags.generate_playbook_repo_git_push
    }));
    assert.deepEqual(view.legacyLines, plan.lines);
    assert.equal(view.execution.executionMode, 'Local / No AAP');
    assert.ok(view.selection.chips.some((c) => /Default Ingress/i.test(c.label)));
    assert.equal(view.git.enabled, true);
    assert.match(view.git.url, /bootstrap-sample\.git/);
    assert.equal(view.git.branch, 'summit-connect');
    assert.ok(!JSON.stringify(view).includes('vault-test'));
    assert.ok(view.platforms.some((p) => p.id === 'openshift'));
  });

  it('RHEL only: platform section without inventing version', () => {
    const data = base({
      components: ['rhel'],
      component_apps: { rhel: [] },
      component_config: { rhel: { hostname: 'rhel.lab.dev.example.com' } }
    });
    const view = buildReviewPlanView({ data });
    const rhel = view.platforms.find((p) => p.id === 'rhel');
    assert.ok(rhel);
    assert.ok(rhel.rows.some((r) => r.label === 'RHEL target' && r.value.includes('rhel.lab')));
    assert.ok(!rhel.rows.some((r) => r.label.startsWith('RHEL version')));
    assert.ok(view.selection.chips.some((c) => /RHEL/i.test(c.label)));
  });

  it('OpenShift + RHEL + Using AAP keeps Controller apply flag true', () => {
    const data = base({
      components: ['openshift', 'rhel'],
      component_apps: { openshift: ['cert_manager'], rhel: [] },
      component_options: { openshift: ['update_default_ingress'] },
      aap: {
        enabled: true,
        hostname: 'https://aap.example/',
        organization: 'DEV',
        vault_password: 'vault-test',
        oauth_token: 'secret-token-should-not-appear',
        git_url: 'https://git.example/repo.git',
        git_branch: 'main'
      },
      openshift: { api_host: 'https://api.example:6443', apps_domain: 'apps.example' }
    });
    const flags = resolveLiveBootstrapFlags(data);
    const view = buildReviewPlanView({ data });
    assert.equal(flags.bootstrap_apply_aap_configs, true);
    assert.equal(
      view.resolvedFlags.find((r) => r.key === 'bootstrap_apply_aap_configs').value,
      true
    );
    assert.equal(view.execution.executionMode, 'Using AAP');
    assert.equal(view.execution.organization, 'DEV');
    assert.equal(view.execution.executionEnvironment, 'Not configured');
    assert.equal(view.execution.hubPushEe, false);
    assert.equal(view.platforms.length, 2);
    assert.ok(!JSON.stringify(view.security).includes('secret-token'));
    assert.ok(!JSON.stringify(view).includes('secret-token-should-not-appear'));
  });

  it('Git disabled shows repository fields without claiming auto_push', () => {
    const data = base({
      components: ['openshift'],
      aap: {
        enabled: false,
        vault_password: 'x',
        git_url: 'https://git.example/bootstrap.git',
        git_branch: 'dev'
      },
      git: { auto_push: false }
    });
    const view = buildReviewPlanView({ data });
    assert.equal(view.git.enabled, false);
    assert.match(view.git.statusLabel, /Disabled/i);
    assert.equal(view.git.url, 'https://git.example/bootstrap.git');
    assert.equal(view.git.branch, 'dev');
  });

  it('Using AAP Review shows selected EE separately from Hub publication', () => {
    const data = base({
      components: ['openshift'],
      aap: {
        enabled: true,
        hostname: 'https://aap.example/',
        organization: 'DEV',
        execution_environment: 'ado-ee',
        hub_push_ee: true,
        hub_ee_name: 'ado-ee',
        hub_ee_execution_environment_name: 'DEV-ee',
        vault_password: 'vault-test',
        oauth_token: 'secret-token',
        git_url: 'https://git.example/repo.git',
        git_branch: 'main'
      }
    });
    const view = buildReviewPlanView({ data });
    assert.equal(view.execution.organization, 'DEV');
    assert.equal(view.execution.executionEnvironment, 'ado-ee');
    assert.equal(view.execution.hubPushEe, true);
    assert.equal(view.execution.hubImageName, 'ado-ee');
    assert.equal(view.execution.hubControllerEeName, 'DEV-ee');
  });
});
