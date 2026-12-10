/**
 * Configure AAP scope + Step 5 Bootstrap plan regressions.
 * Hub-only stays explicit; full Bootstrap is the default for fresh Configure AAP.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

import {
  buildBootstrapExecutionPlan,
  hubOnlyRequested,
  importHubOnlyNotice,
  resetHubOnlyForFreshConfigureAap,
  resolveLiveBootstrapFlags
} from '../src/bootstrapExecutionPlan.mjs';
import { deriveScaffoldingFlags } from '../src/bootstrapSafety.mjs';
import {
  preferredConfigureAapTab,
  resolveImportNavigation
} from '../src/importQuickOperation.mjs';
import { applyQuickOperationIntent } from '../src/quickOperationRecap.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const load = name => JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8'));

function fullConfigureAapPayload() {
  return {
    environment: 'dev',
    domain: 'dev.example.com',
    components: ['openshift'],
    component_apps: {
      openshift: ['grafana']
    },
    git: { auto_push: false, vars_only: false },
    aap: {
      enabled: true,
      hostname: 'https://aap.apps.cluster.example.com/',
      organization: 'DEV',
      inventory: 'DEV-inventory',
      project: 'DEV-project',
      vault_credential_name: 'DEV-vault',
      vault_password: 'vault-test',
      oauth_token: 'token-test',
      hub_update_collection_only: false,
      standalone_run: false,
      galaxy_credentials: [
        { id: 'validated', name: 'DEV-validated', enabled: true, url: 'https://hub.example/validated/' }
      ],
      machine_credential: { name: 'DEV-machine' }
    },
    openshift: {
      api_host: 'https://api.dev.example.com:6443',
      apps_domain: 'apps.dev.example.com'
    },
    hub: { update_only: false }
  };
}

describe('bootstrap execution plan (Configure AAP scope)', () => {
  it('imports hub-only JSON with flags preserved and notice + Hub tab', () => {
    const hubFile = load('configure-hub.json');
    assert.equal(hubOnlyRequested(hubFile), true);
    assert.match(importHubOnlyNotice(hubFile), /Run AAP tabs only/i);

    const nav = resolveImportNavigation(hubFile);
    assert.equal(nav.type, 'workspace');
    assert.equal(nav.action, 'configure-aap');
    assert.equal(nav.aapTab, 'hub');
    assert.equal(preferredConfigureAapTab(hubFile), 'hub');

    const flags = resolveLiveBootstrapFlags(hubFile);
    assert.equal(flags.hubUpdateCollectionOnly, true);
    assert.equal(flags.generate_playbooks, false);
    assert.equal(flags.generate_aap_configs, false);
    assert.equal(flags.bootstrap_apply_aap_configs, false);
    assert.equal(flags.autoGitPush, false);

    const plan = buildBootstrapExecutionPlan(hubFile);
    assert.equal(plan.hubOnly, true);
    assert.ok(plan.lines.some(line => /Inventory: skipped \(hub-only\)/.test(line)));
    assert.ok(plan.lines.some(line => /Job templates \/ workflows: skipped \(hub-only\)/.test(line)));
  });

  it('switching hub-only off restores full Bootstrap flags', () => {
    const hubFile = load('configure-hub.json');
    const switched = JSON.parse(JSON.stringify(hubFile));
    switched.aap.hub_update_collection_only = false;
    switched.aap.standalone_run = false;
    if (switched.hub) switched.hub.update_only = false;
    switched.components = ['openshift'];
    switched.component_apps = { openshift: ['grafana'] };
    switched.git = { ...(switched.git || {}), auto_push: false };

    const flags = resolveLiveBootstrapFlags(switched);
    assert.equal(flags.hubUpdateCollectionOnly, false);
    assert.equal(flags.configureAap, true);
    assert.equal(flags.generate_playbooks, true);
    assert.equal(flags.generate_aap_configs, true);
    assert.equal(flags.bootstrap_apply_aap_configs, true);
    assert.equal(flags.autoGitPush, false);

    const plan = buildBootstrapExecutionPlan(switched);
    assert.equal(plan.hubOnly, false);
    assert.match(plan.scopeLabel, /Full ADO Bootstrap/);
    assert.ok(plan.lines.some(line => /Inventory: .*generate \+ apply/.test(line)));
    assert.ok(plan.lines.some(line => /Job templates \/ workflows: from selected automation/.test(line)));
    assert.ok(!plan.lines.some(line => /skipped \(hub-only\)/.test(line)));
  });

  it('fresh Configure AAP clears stale hub-only flags without inventing components', () => {
    const stale = {
      aap: {
        enabled: true,
        hostname: 'https://aap.apps.cluster.example.com/',
        organization: 'DEV',
        inventory: 'DEV-inventory',
        project: 'DEV-project',
        hub_update_collection_only: true,
        standalone_run: true
      },
      hub: { update_only: true },
      components: [],
      git: { auto_push: false }
    };

    const fresh = resetHubOnlyForFreshConfigureAap(stale);
    assert.equal(fresh.aap.hub_update_collection_only, false);
    assert.equal(fresh.aap.standalone_run, false);
    assert.equal(fresh.hub.update_only, false);
    assert.equal(hubOnlyRequested(fresh), false);

    const afterIntent = applyQuickOperationIntent(fresh, 'configure-aap');
    assert.equal(afterIntent.aap.enabled, true);
    assert.equal(afterIntent.aap.hub_update_collection_only, false);
    assert.equal(afterIntent.aap.standalone_run, false);

    const flags = resolveLiveBootstrapFlags(afterIntent);
    assert.equal(flags.hubUpdateCollectionOnly, false);
    assert.equal(flags.generate_aap_configs, true);
    assert.equal(flags.bootstrap_apply_aap_configs, true);

    const plan = buildBootstrapExecutionPlan(afterIntent);
    assert.ok(plan.lines.some(line => /no component JT\/WT selected|none selected/.test(line)));
  });

  it('full Configure AAP plan matches deriveScaffoldingFlags / live formulas', () => {
    const data = fullConfigureAapPayload();
    const planFlags = resolveLiveBootstrapFlags(data);
    const safetyFlags = deriveScaffoldingFlags(data);

    assert.equal(planFlags.generate_playbooks, safetyFlags.generate_playbooks);
    assert.equal(planFlags.generate_aap_configs, safetyFlags.generate_aap_configs);
    assert.equal(planFlags.bootstrap_apply_aap_configs, safetyFlags.bootstrap_apply_aap_configs);
    assert.equal(planFlags.autoGitPush, safetyFlags.autoGitPush);
    assert.equal(planFlags.hubUpdateCollectionOnly, safetyFlags.hubUpdateCollectionOnly);

    assert.equal(planFlags.generate_playbooks, true);
    assert.equal(planFlags.generate_aap_configs, true);
    assert.equal(planFlags.bootstrap_apply_aap_configs, true);
    assert.equal(planFlags.bootstrap_hub_update_collection_only, false);
    assert.equal(planFlags.autoGitPush, false);

    const plan = buildBootstrapExecutionPlan(data);
    assert.ok(plan.lines.some(line => /AAP Controller:.*aap/.test(line)));
    assert.ok(plan.lines.some(line => /OpenShift API:.*dev\.example\.com/.test(line)));
    assert.ok(plan.lines.some(line => /Organization: DEV/.test(line)));
    assert.ok(plan.lines.some(line => /DEV-validated/.test(line)));
    assert.ok(plan.lines.some(line => /Inventory: DEV-inventory/.test(line)));
    assert.ok(plan.lines.some(line => /Project: DEV-project/.test(line)));
    assert.ok(plan.lines.some(line => /Git publishing: off/.test(line)));
  });

  it('does not promise JT/WT when no automation is selected', () => {
    const data = fullConfigureAapPayload();
    data.components = [];
    data.component_apps = {};
    const plan = buildBootstrapExecutionPlan(data);
    assert.ok(plan.lines.some(line => /Job templates \/ workflows: none selected/.test(line)));
  });

  it('git auto_push defaults off when omitted', () => {
    const data = fullConfigureAapPayload();
    delete data.git.auto_push;
    assert.equal(resolveLiveBootstrapFlags(data).autoGitPush, false);
    assert.equal(deriveScaffoldingFlags(data).autoGitPush, false);
  });

  it('machine credential without SSH key is Not configured, not expected create', () => {
    const data = fullConfigureAapPayload();
    data.aap.machine_credential = {
      name: 'DEV-machine',
      username: 'cloud-user',
      ssh_key_data: ''
    };
    const plan = buildBootstrapExecutionPlan(data);
    const credLine = plan.lines.find(line => /^Credentials:/.test(line));
    assert.ok(credLine);
    assert.match(credLine, /DEV-machine — Not configured \(SSH key missing\)/);
    assert.doesNotMatch(credLine, /DEV-machine — expected/);
  });

  it('machine credential with SSH key is expected', () => {
    const data = fullConfigureAapPayload();
    data.aap.machine_credential = {
      name: 'DEV-machine',
      username: 'cloud-user',
      ssh_key_data: '-----BEGIN OPENSSH PRIVATE KEY-----\nxxx\n-----END OPENSSH PRIVATE KEY-----'
    };
    const plan = buildBootstrapExecutionPlan(data);
    const credLine = plan.lines.find(line => /^Credentials:/.test(line));
    assert.match(credLine, /DEV-machine — expected \(SSH key present\)/);
  });

  it('Not using AAP hides Contoller URL/org/inventory/project even when retained from import', () => {
    const data = fullConfigureAapPayload();
    data.aap.enabled = false;
    data.git.auto_push = true;
    data.git.branch = 'summit-connect';

    const flags = resolveLiveBootstrapFlags(data);
    assert.equal(flags.aapEnabled, false);
    assert.equal(flags.configureAap, false);
    assert.equal(flags.generate_aap_configs, false);
    assert.equal(flags.bootstrap_apply_aap_configs, false);
    assert.equal(flags.generate_playbooks, true);
    assert.equal(flags.autoGitPush, true);

    const plan = buildBootstrapExecutionPlan(data);
    assert.equal(plan.noAap, true);
    assert.equal(plan.scopeLabel, 'Local / No AAP');
    assert.ok(plan.lines.some(line => /^Execution mode: Local \/ No AAP$/.test(line)));
    assert.ok(plan.lines.some(line => /Generate playbooks without Contoller apply/.test(line)));
    assert.ok(plan.lines.some(line => /Playbook execution: Local Ansible runner/.test(line)));
    assert.ok(plan.lines.some(line => /generate_aap_configs=false/.test(line)));
    assert.ok(plan.lines.some(line => /bootstrap_apply_aap_configs=false/.test(line)));
    assert.ok(plan.lines.some(line => /Git publishing: enabled \(auto_push\)/.test(line)));

    // Retained Contoller fields must not appear as active Contoller operations.
    assert.ok(!plan.lines.some(line => /AAP Controller:/i.test(line)));
    assert.ok(!plan.lines.some(line => /Organization:/i.test(line)));
    assert.ok(!plan.lines.some(line => /^Inventory:/i.test(line)));
    assert.ok(!plan.lines.some(line => /^Project:/i.test(line)));
    assert.ok(!plan.lines.some(line => /Job templates/i.test(line)));
    assert.ok(!plan.lines.some(line => /^Credentials:/i.test(line)));
    assert.ok(!plan.lines.some(line => /AAP Controller:|aap\.apps\.cluster\.example\.com/i.test(line)));
    assert.ok(!plan.lines.some(line => /DEV-inventory|DEV-project/i.test(line)));

    // Form state still holds Contoller settings for toggle-back.
    assert.equal(data.aap.hostname, 'https://aap.apps.cluster.example.com/');
    assert.equal(data.aap.organization, 'DEV');
    assert.equal(data.aap.inventory, 'DEV-inventory');
  });

  it('switching Not using AAP → Using AAP restores Contoller plan lines without wiping retained settings', () => {
    const noAap = fullConfigureAapPayload();
    noAap.aap.enabled = false;
    const hidden = buildBootstrapExecutionPlan(noAap);
    assert.equal(hidden.noAap, true);

    const using = JSON.parse(JSON.stringify(noAap));
    using.aap.enabled = true;
    const flags = resolveLiveBootstrapFlags(using);
    assert.equal(flags.configureAap, true);
    assert.equal(flags.generate_aap_configs, true);
    assert.equal(flags.bootstrap_apply_aap_configs, true);

    const plan = buildBootstrapExecutionPlan(using);
    assert.equal(plan.noAap, false);
    assert.match(plan.scopeLabel, /Full ADO Bootstrap/);
    assert.ok(plan.lines.some(line => /AAP Controller:.*aap/.test(line)));
    assert.ok(plan.lines.some(line => /Organization: DEV/.test(line)));
    assert.ok(plan.lines.some(line => /Inventory: DEV-inventory/.test(line)));
    assert.ok(plan.lines.some(line => /Project: DEV-project/.test(line)));
    assert.equal(using.aap.hostname, noAap.aap.hostname);
    assert.equal(using.aap.oauth_token, noAap.aap.oauth_token);
  });
});
