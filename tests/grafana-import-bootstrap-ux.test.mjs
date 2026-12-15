/**
 * Grafana import → Step 4 routing, execution plan trust, and workflow rows.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

import {
  detectQuickOperations,
  normalizeImportedOperationFlags,
  resolveImportNavigation,
  selectedAutomationApps
} from '../src/importQuickOperation.mjs';
import {
  buildBootstrapExecutionPlan,
  resolveLiveBootstrapFlags
} from '../src/bootstrapExecutionPlan.mjs';
import {
  bootstrapWorkflowRows,
  filterOpenShiftWorkflow,
  markWorkflowRows
} from '../src/controllerWorkflowCatalog.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const load = name => JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8'));

describe('Grafana import routing', () => {
  it('Grafana-only JSON does not open the Install/Configure workspace chooser', () => {
    const data = normalizeImportedOperationFlags(load('grafana-only.json'));
    assert.deepEqual(selectedAutomationApps(data), ['grafana']);
    assert.deepEqual(detectQuickOperations(data), []);
    const nav = resolveImportNavigation(data);
    assert.equal(nav.type, 'components');
    assert.equal(nav.panel, 'grafana');
  });

  it('populated AAP/OpenShift connection fields alone do not invent configure ops when apps are selected', () => {
    const data = {
      components: ['openshift'],
      component_apps: { openshift: ['grafana'] },
      selected_component_apps: ['grafana'],
      aap: {
        enabled: true,
        hostname: 'https://aap.example/',
        organization: 'DEV',
        project: 'DEV-project',
        oauth_token: 't'
      },
      openshift: {
        api_host: 'https://api.example:6443',
        token: 'tok'
      },
      pre_installs: { install_aap: false, openshift_agent_enabled: false }
    };
    assert.deepEqual(detectQuickOperations(data), []);
    assert.equal(resolveImportNavigation(data).type, 'components');
  });

  it('genuine multi Install/Configure still asks for a choice', () => {
    const multi = normalizeImportedOperationFlags({
      pre_installs: {
        install_aap: true,
        openshift_agent_enabled: true,
        aap: { install_target: 'openshift' }
      },
      component_config: { aap: { install_during_bootstrap: true } },
      aap: { enabled: false },
      openshift: { api_host: 'https://api.example:6443', token: 'tok' },
      components: ['openshift'],
      component_apps: { openshift: [] },
      selected_component_apps: []
    });
    const nav = resolveImportNavigation(multi);
    assert.equal(nav.type, 'choice');
    assert.ok(nav.ops.includes('install-aap'));
    assert.ok(nav.ops.includes('install-openshift'));
  });

  it('hub-only Configure AAP import still opens Configure AAP Hub', () => {
    const hub = normalizeImportedOperationFlags(load('configure-hub.json'));
    assert.deepEqual(detectQuickOperations(hub), ['configure-aap']);
    const nav = resolveImportNavigation(hub);
    assert.equal(nav.type, 'workspace');
    assert.equal(nav.action, 'configure-aap');
    assert.equal(nav.aapTab, 'hub');
  });
});

describe('Grafana Bootstrap plan trust', () => {
  it('Step 5 plan names Grafana and respects auto_push off', () => {
    const data = load('grafana-only.json');
    const flags = resolveLiveBootstrapFlags(data);
    assert.equal(flags.autoGitPush, false);
    assert.equal(flags.configureAap, true);
    assert.equal(flags.apply_aap_configs, true);

    const plan = buildBootstrapExecutionPlan(data);
    assert.ok(plan.lines.some(line => /Selected components:.*grafana/i.test(line)));
    assert.ok(plan.lines.some(line => /Git publishing: off/i.test(line)));
    assert.ok(plan.lines.some(line => /from selected automation.*grafana/i.test(line)));
  });

  it('auto_push true in the file is reported as enabled — not invented by the UI', () => {
    const data = load('grafana-only.json');
    data.git.auto_push = true;
    const flags = resolveLiveBootstrapFlags(data);
    assert.equal(flags.autoGitPush, true);
    const plan = buildBootstrapExecutionPlan(data);
    assert.ok(plan.lines.some(line => /Git publishing: enabled \(auto_push\)/i.test(line)));
  });

  it('Using AAP Bootstrap progress excludes Contoller workflows; preview still shows Grafana Workflow only', () => {
    const data = load('grafana-only.json');
    const rows = bootstrapWorkflowRows(data, {
      environment: 'dev',
      usingAap: true,
      varsOnly: false,
      gitAutoPush: false,
      gitUrl: data.git.url,
      gitBranch: data.git.branch,
      aapProject: data.aap.project,
      aapOrganization: data.aap.organization,
      hubOnly: false
    });
    assert.ok(rows.some(r => r.id === 'bs-apply'));
    const git = rows.find(r => r.id === 'bs-git');
    assert.ok(git, 'Git push off still lists the stage so it can show Skipped');
    assert.equal(git.gitOutcome, 'skipped');
    // Contoller JT/WF launch is AAP-owned — not Bootstrap progress totals.
    assert.equal(rows.some(r => r.kind === 'controller'), false);
    assert.ok(!rows.some(r => r.label === 'Grafana Workflow'));

    const preview = filterOpenShiftWorkflow(data, { usingAap: true });
    assert.ok(preview.nodes.some(n => n.label === 'Grafana Workflow' || n.id === 'Grafana Workflow'));
    assert.ok(!preview.nodes.some(n => /Deploy ACM|Deploy ACS|Deploy GitLab/i.test(n.label || n.id || '')));

    const marked = markWorkflowRows(rows, '', 'idle', { simulation: false });
    const gitMarked = marked.find(r => r.id === 'bs-git');
    assert.equal(gitMarked.state, 'skipped');
    assert.equal(gitMarked.statusLabel, 'Skipped');
    assert.ok(marked.filter(r => r.id !== 'bs-git').every(r => r.state === 'pending'));
  });
});
