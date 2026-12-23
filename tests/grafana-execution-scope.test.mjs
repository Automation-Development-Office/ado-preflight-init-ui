/**
 * Grafana Install vs Day-2 execution scope.
 * Without AAP must dispatch the orchestration parent once. Using AAP keeps
 * independent children for the Controller workflow. Unselected operations
 * must not be authorized.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  GRAFANA_LEGACY_BOOTSTRAP_PLAYBOOK,
  GRAFANA_OPTION_PLAYBOOK,
  GRAFANA_ORCHESTRATE_PLAYBOOK,
  buildGrafanaStandaloneDispatchPlan,
  filterPlanStepsForSelection,
  grafanaSelectedOptionsList,
  playbookAllowedForSelection,
  recommendedStepsForSelection,
  validatePlaybookSelectionMatch
} from '../src/playbookRunnerMapping.mjs';
import {
  assessBootstrapGenerationCompleteness,
  expectedPlaybooksForSelection
} from '../src/bootstrapGenerationCompleteness.mjs';

const LIVE_OPTIONS = ['install', 'dashboards', 'datasources', 'oidc'];

function grafanaPlan() {
  const steps = [
    {
      id: GRAFANA_ORCHESTRATE_PLAYBOOK,
      playbook: GRAFANA_ORCHESTRATE_PLAYBOOK,
      title: 'ADO | Grafana Orchestrate (Without AAP)',
      component: 'grafana_orchestrate',
      available: true,
      recommended: true
    },
    {
      id: GRAFANA_LEGACY_BOOTSTRAP_PLAYBOOK,
      playbook: GRAFANA_LEGACY_BOOTSTRAP_PLAYBOOK,
      title: 'ADO | Grafana full-stack bootstrap (legacy CLI)',
      component: 'grafana',
      available: true,
      recommended: true
    },
    ...Object.entries(GRAFANA_OPTION_PLAYBOOK).map(([option, playbook]) => ({
      id: playbook,
      playbook,
      title: option,
      component: option === 'install' ? 'grafana' : `grafana_${option}`,
      available: true,
      recommended: true
    }))
  ];
  return { planId: 'grafana-scope', environment: 'dev', steps };
}

function grafanaData(overrides = {}) {
  return {
    environment: 'dev',
    components: ['openshift'],
    component_apps: { openshift: ['grafana'] },
    component_options: { grafana: LIVE_OPTIONS },
    aap: { enabled: false },
    ...overrides
  };
}

test('live Grafana selection Without AAP recommends the orchestrator only', () => {
  const data = grafanaData();
  const recommended = recommendedStepsForSelection(grafanaPlan(), data);
  assert.deepEqual(recommended, [GRAFANA_ORCHESTRATE_PLAYBOOK]);
  const dispatch = buildGrafanaStandaloneDispatchPlan(grafanaPlan(), data);
  assert.equal(dispatch.parentOnce, true);
  assert.equal(dispatch.noDuplicateChildren, true);
  assert.deepEqual(dispatch.dispatchedStepIds, [GRAFANA_ORCHESTRATE_PLAYBOOK]);
});

test('unselected Grafana email, folders, alerts, and alternate route stay unauthorized', () => {
  const data = grafanaData();
  for (const option of ['email', 'folders', 'alerts', 'alternate_route', 'standalone']) {
    assert.equal(
      playbookAllowedForSelection(GRAFANA_OPTION_PLAYBOOK[option], data),
      false,
      option
    );
  }
  assert.equal(playbookAllowedForSelection(GRAFANA_OPTION_PLAYBOOK.oidc, data), true);
  assert.equal(playbookAllowedForSelection(GRAFANA_OPTION_PLAYBOOK.dashboards, data), true);
  assert.equal(playbookAllowedForSelection(GRAFANA_LEGACY_BOOTSTRAP_PLAYBOOK, data), false);
});

test('OIDC-only Day-2 does not authorize Grafana install', () => {
  const data = grafanaData({
    component_options: { grafana: ['oidc'] }
  });
  assert.deepEqual(grafanaSelectedOptionsList(data), ['oidc']);
  assert.equal(
    playbookAllowedForSelection(GRAFANA_OPTION_PLAYBOOK.install, data),
    false
  );
  assert.equal(
    playbookAllowedForSelection(GRAFANA_OPTION_PLAYBOOK.oidc, data),
    true
  );
  assert.deepEqual(
    recommendedStepsForSelection(grafanaPlan(), data),
    [GRAFANA_ORCHESTRATE_PLAYBOOK]
  );
});

test('Using AAP Day-2 OIDC-only recommends the OIDC child and not install', () => {
  const data = grafanaData({
    aap: { enabled: true },
    component_options: { grafana: ['oidc'] }
  });
  const recommended = recommendedStepsForSelection(grafanaPlan(), data);
  assert.deepEqual(recommended, [GRAFANA_OPTION_PLAYBOOK.oidc]);
  assert.equal(
    playbookAllowedForSelection(GRAFANA_OPTION_PLAYBOOK.install, data),
    false
  );
});

test('Using AAP keeps selected Grafana children and does not recommend the orchestrator', () => {
  const data = grafanaData({ aap: { enabled: true } });
  const recommended = recommendedStepsForSelection(grafanaPlan(), data);
  assert.ok(!recommended.includes(GRAFANA_ORCHESTRATE_PLAYBOOK));
  assert.ok(!recommended.includes(GRAFANA_LEGACY_BOOTSTRAP_PLAYBOOK));
  assert.ok(recommended.includes(GRAFANA_OPTION_PLAYBOOK.install));
  assert.ok(recommended.includes(GRAFANA_OPTION_PLAYBOOK.oidc));
  assert.ok(recommended.includes(GRAFANA_OPTION_PLAYBOOK.datasources));
  assert.ok(recommended.includes(GRAFANA_OPTION_PLAYBOOK.dashboards));
  assert.ok(!recommended.includes(GRAFANA_OPTION_PLAYBOOK.email));
  assert.ok(!recommended.includes(GRAFANA_OPTION_PLAYBOOK.folders));
});

test('explicit empty Grafana options authorize no operations', () => {
  const data = grafanaData({ component_options: { grafana: [] } });
  assert.deepEqual(grafanaSelectedOptionsList(data), []);
  assert.deepEqual(recommendedStepsForSelection(grafanaPlan(), data), []);
});

test('orchestrator plus children is rejected so operations cannot run twice', () => {
  const data = grafanaData();
  const result = validatePlaybookSelectionMatch({
    data,
    plan: grafanaPlan(),
    selectedStepIds: [
      GRAFANA_ORCHESTRATE_PLAYBOOK,
      GRAFANA_OPTION_PLAYBOOK.oidc
    ]
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /runs once/i);
});

test('generation completeness expects Grafana children and the Without AAP parent', () => {
  const withoutAap = expectedPlaybooksForSelection(grafanaData());
  assert.ok(withoutAap.includes(GRAFANA_ORCHESTRATE_PLAYBOOK));
  assert.ok(withoutAap.includes(GRAFANA_OPTION_PLAYBOOK.install));
  assert.ok(withoutAap.includes(GRAFANA_OPTION_PLAYBOOK.oidc));
  assert.ok(!withoutAap.includes(GRAFANA_OPTION_PLAYBOOK.email));

  const usingAap = expectedPlaybooksForSelection(grafanaData({ aap: { enabled: true } }));
  assert.ok(!usingAap.includes(GRAFANA_ORCHESTRATE_PLAYBOOK));
  assert.ok(usingAap.includes(GRAFANA_OPTION_PLAYBOOK.install));
  assert.ok(usingAap.includes(GRAFANA_OPTION_PLAYBOOK.dashboards));
});

test('legacy Grafana bootstrap is hidden from Preflight and never authorized', () => {
  const filtered = filterPlanStepsForSelection(grafanaPlan(), grafanaData());
  const legacy = filtered.steps.find((step) => step.playbook === GRAFANA_LEGACY_BOOTSTRAP_PLAYBOOK);
  assert.equal(legacy.available, false);
  assert.equal(legacy.recommended, false);
  assert.equal(legacy.selectionMatch, false);
  const parent = filtered.steps.find((step) => step.playbook === GRAFANA_ORCHESTRATE_PLAYBOOK);
  assert.equal(parent.title, 'Install Grafana, Configure Dashboards, Configure Datasources, Configure OIDC');
  assert.doesNotMatch(parent.title, /orchestrat|legacy|static import/i);
  assert.doesNotMatch(parent.reason, /orchestrat|legacy|static import/i);
  const install = filtered.steps.find((step) => step.playbook === GRAFANA_OPTION_PLAYBOOK.install);
  assert.equal(install.title, 'Install Grafana');
});

test('Using AAP hides the Without AAP Grafana parent from the selectable plan', () => {
  const filtered = filterPlanStepsForSelection(grafanaPlan(), grafanaData({ aap: { enabled: true } }));
  const parent = filtered.steps.find((step) => step.playbook === GRAFANA_ORCHESTRATE_PLAYBOOK);
  assert.equal(parent.available, false);
  assert.equal(parent.recommended, false);
  const oidc = filtered.steps.find((step) => step.playbook === GRAFANA_OPTION_PLAYBOOK.oidc);
  assert.equal(oidc.title, 'Configure OIDC');
  assert.equal(oidc.available, true);
});

test('real Grafana seed playbooks build a Without AAP plan that recommends the orchestrator once', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const adoRoot = path.resolve(here, '../../ado');
  const localComponents = path.join(
    adoRoot,
    'roles/bootstrap_generate_playbook_repo/files/local_components.py'
  );
  const playbookSrc = path.join(
    adoRoot,
    'roles/bootstrap_generate_playbook_repo/files/playbooks/grafana'
  );
  const controllerRole = path.join(adoRoot, 'roles/bootstrap_controller');
  assert.ok(fs.existsSync(localComponents), localComponents);
  assert.ok(fs.existsSync(path.join(playbookSrc, 'ado-grafana-orchestrate-bootstrap.yml')));

  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'grafana-scope-'));
  fs.copyFileSync(localComponents, path.join(repo, 'local_components.py'));
  const catalogue = [
    { dest: GRAFANA_ORCHESTRATE_PLAYBOOK, app: 'grafana_orchestrate' },
    { dest: GRAFANA_LEGACY_BOOTSTRAP_PLAYBOOK, app: 'grafana' },
    { dest: GRAFANA_OPTION_PLAYBOOK.install, app: 'grafana' },
    { dest: GRAFANA_OPTION_PLAYBOOK.standalone, app: 'grafana_standalone' },
    { dest: GRAFANA_OPTION_PLAYBOOK.oidc, app: 'grafana_oidc' },
    { dest: GRAFANA_OPTION_PLAYBOOK.email, app: 'grafana_email' },
    { dest: GRAFANA_OPTION_PLAYBOOK.datasources, app: 'grafana_datasources' },
    { dest: GRAFANA_OPTION_PLAYBOOK.folders, app: 'grafana_folders' },
    { dest: GRAFANA_OPTION_PLAYBOOK.dashboards, app: 'grafana_dashboards' },
    { dest: GRAFANA_OPTION_PLAYBOOK.alerts, app: 'grafana_alerts' },
    { dest: GRAFANA_OPTION_PLAYBOOK.alternate_route, app: 'grafana_alternate_route' }
  ];
  for (const item of catalogue) {
    const dest = path.join(repo, item.dest);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(playbookSrc, path.basename(item.dest)), dest);
  }
  const catalogPath = path.join(repo, '.component-catalog.json');
  fs.writeFileSync(catalogPath, `${JSON.stringify(catalogue, null, 2)}\n`);
  const built = spawnSync(
    'python3',
    [
      path.join(repo, 'local_components.py'),
      '--repo',
      repo,
      '--build',
      catalogPath,
      '--controller-role',
      controllerRole,
      '--environment',
      'dev'
    ],
    { encoding: 'utf8' }
  );
  assert.equal(built.status, 0, `local_components --build failed\n${built.stdout}\n${built.stderr}`);
  const plan = JSON.parse(fs.readFileSync(path.join(repo, 'component-run-plan.json'), 'utf8'));
  const paths = plan.steps.map((step) => step.playbook);
  assert.ok(paths.includes(GRAFANA_ORCHESTRATE_PLAYBOOK));
  assert.ok(paths.includes(GRAFANA_OPTION_PLAYBOOK.oidc));
  assert.ok(!paths.includes(GRAFANA_LEGACY_BOOTSTRAP_PLAYBOOK));
  const titles = plan.steps.map((step) => step.title).join(' ');
  assert.doesNotMatch(titles, /legacy CLI|Orchestrate/i);

  const withoutAap = recommendedStepsForSelection(plan, grafanaData());
  assert.deepEqual(withoutAap, [GRAFANA_ORCHESTRATE_PLAYBOOK]);

  const usingAap = recommendedStepsForSelection(plan, grafanaData({ aap: { enabled: true } }));
  assert.ok(!usingAap.includes(GRAFANA_ORCHESTRATE_PLAYBOOK));
  assert.ok(!usingAap.includes(GRAFANA_LEGACY_BOOTSTRAP_PLAYBOOK));
  assert.ok(usingAap.includes(GRAFANA_OPTION_PLAYBOOK.install));
  assert.ok(usingAap.includes(GRAFANA_OPTION_PLAYBOOK.oidc));
  assert.ok(usingAap.includes(GRAFANA_OPTION_PLAYBOOK.datasources));
  assert.ok(usingAap.includes(GRAFANA_OPTION_PLAYBOOK.dashboards));
  assert.ok(!usingAap.includes(GRAFANA_OPTION_PLAYBOOK.email));
  assert.ok(!usingAap.includes(GRAFANA_OPTION_PLAYBOOK.alternate_route));

  const day2 = recommendedStepsForSelection(
    plan,
    grafanaData({ component_options: { grafana: ['oidc'] } })
  );
  assert.deepEqual(day2, [GRAFANA_ORCHESTRATE_PLAYBOOK]);

  const livePlanMissingParent = {
    steps: plan.steps.filter((step) => step.playbook !== GRAFANA_ORCHESTRATE_PLAYBOOK)
  };
  const incomplete = assessBootstrapGenerationCompleteness({
    data: grafanaData(),
    plan: livePlanMissingParent,
    ansibleExitCode: 0
  });
  assert.equal(incomplete.ok, false);
  assert.ok(
    incomplete.errors.some((msg) => msg.includes(GRAFANA_ORCHESTRATE_PLAYBOOK)),
    incomplete.errors.join('\n')
  );

  const complete = assessBootstrapGenerationCompleteness({
    data: grafanaData(),
    plan,
    ansibleExitCode: 0
  });
  assert.equal(complete.ok, true, (complete.errors || []).join('\n'));
  const recommended = recommendedStepsForSelection(plan, grafanaData());
  assert.deepEqual(recommended, [GRAFANA_ORCHESTRATE_PLAYBOOK]);
  const filtered = filterPlanStepsForSelection(plan, grafanaData());
  for (const child of Object.values(GRAFANA_OPTION_PLAYBOOK)) {
    const step = filtered.steps.find((item) => item.playbook === child);
    if (step) assert.equal(step.recommended, false, child);
  }
});
