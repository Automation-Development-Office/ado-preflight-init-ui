/**
 * Phase B0: Step 5 Review must describe the run the server actually executes.
 *
 * The server side of every comparison below is the REAL normalizePreflightPayload /
 * aapStandaloneRun from server.js, extracted into a vm sandbox (tests/helpers/serverFunctions.mjs),
 * not a hand-written mirror. The Review side is the shipped pure modules.
 *
 * Regression being fixed: with aap.standalone_run set ("Run AAP tabs only"), the server
 * drops every component, but Step 5 still printed "Selected components: provision/openshift_virt"
 * next to "Job templates / workflows: skipped", labeled the run "Run Bootstrap" (components own
 * execution), and listed the VM as planned work.
 *
 * No network, no cluster, no Ansible, no file writes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadServerFunctions } from './helpers/serverFunctions.mjs';
import { applyStandaloneRun, isStandaloneRun } from '../src/standaloneRun.mjs';
import { resolveBootstrapExecutionOwnership } from '../src/bootstrapExecutionOwnership.mjs';
import { resolveBootstrapOperationLabels } from '../src/bootstrapOperationLabel.mjs';
import { buildBootstrapExecutionPlan, resolveLiveBootstrapFlags } from '../src/bootstrapExecutionPlan.mjs';
import { buildPlannedAutomationSummary } from '../src/plannedAutomation.mjs';
import { buildReviewPlanView } from '../src/reviewPlanView.mjs';
import { listConfigureAapOperations } from '../src/configureSelectionCounts.mjs';
import { bootstrapExecutionFingerprint } from '../src/bootstrapConfigIdentity.mjs';
import { hubOnlyRequested as safetyHubOnly } from '../src/bootstrapSafety.mjs';

const serverFns = loadServerFunctions(['normalizePreflightPayload', 'aapStandaloneRun']);
const aapStandaloneRun = serverFns.aapStandaloneRun;
/** Round-trip so objects built inside the vm realm compare equal to ordinary objects. */
const normalizePreflightPayload = (form) => JSON.parse(JSON.stringify(serverFns.normalizePreflightPayload(form)));

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function baseForm(overrides = {}) {
  return {
    environment: 'dev',
    aap: {
      enabled: true,
      hostname: 'https://aap.example',
      organization: 'DEV',
      galaxy_setup_enabled: true,
      galaxy_credentials: [{ id: 'validated', name: 'Validated', enabled: true }]
    },
    git: { auto_push: true, vars_only: false },
    components: ['provision'],
    component_apps: { provision: ['openshift_virt'], openshift: [], rhel: [], patching: [], aws: [], satellite: [] },
    component_options: {},
    component_config: { openshift_virt: { vm_name: 'web-01' } },
    ...overrides
  };
}

/** Every combination of the three flags a Preflight JSON can carry (absent / true / false). */
function flagMatrix() {
  const states = [undefined, true, false];
  const cases = [];
  for (const standalone of states) {
    for (const hubOnly of states) {
      for (const hubUpdateOnly of states) {
        const form = baseForm();
        if (standalone !== undefined) form.aap.standalone_run = standalone;
        if (hubOnly !== undefined) form.aap.hub_update_collection_only = hubOnly;
        if (hubUpdateOnly !== undefined) form.hub = { update_only: hubUpdateOnly };
        cases.push({
          name: `standalone_run=${standalone} hub_update_collection_only=${hubOnly} hub.update_only=${hubUpdateOnly}`,
          form
        });
      }
    }
  }
  return cases;
}

// ---------------------------------------------------------------------------------------
// 1. The Review's idea of "standalone" is the server's, for every flag combination.
// ---------------------------------------------------------------------------------------

test('isStandaloneRun equals the real server aapStandaloneRun for all 27 flag combinations', () => {
  const disagreements = [];
  flagMatrix().forEach(({ name, form }) => {
    const server = aapStandaloneRun(normalizePreflightPayload(form));
    if (isStandaloneRun(form) !== server) disagreements.push(`${name}: review=${isStandaloneRun(form)} server=${server}`);
  });
  assert.deepEqual(disagreements, []);
});

test('every Review consumer agrees with the server on standalone, for all 27 combinations', () => {
  const disagreements = [];
  flagMatrix().forEach(({ name, form }) => {
    const server = aapStandaloneRun(normalizePreflightPayload(form));
    const seen = {
      flags: resolveLiveBootstrapFlags(form).hubUpdateCollectionOnly,
      safety: safetyHubOnly(form),
      fingerprint: bootstrapExecutionFingerprint(form).standalone_run,
      configureAapTabsOnly: listConfigureAapOperations(form).includes('hub_tabs_only'),
      planScope: /AAP tabs only/.test(buildBootstrapExecutionPlan(form).lines.join('\n'))
    };
    Object.entries(seen).forEach(([consumer, value]) => {
      if (value !== server) disagreements.push(`${name}: ${consumer}=${value} server=${server}`);
    });
  });
  assert.deepEqual(disagreements, []);
});

test('the case the old OR formula got wrong: standalone_run=false beats hub_update_collection_only=true', () => {
  const form = baseForm();
  form.aap.standalone_run = false;
  form.aap.hub_update_collection_only = true;
  assert.equal(aapStandaloneRun(normalizePreflightPayload(form)), false, 'server runs a full Bootstrap');
  assert.equal(isStandaloneRun(form), false);
  assert.equal(resolveLiveBootstrapFlags(form).generate_playbooks, true);
  assert.match(buildBootstrapExecutionPlan(form).lines.join('\n'), /Selected components: provision\/openshift_virt/);
});

// ---------------------------------------------------------------------------------------
// 2. When the server runs no components, Review must not show them as running.
// ---------------------------------------------------------------------------------------

function standaloneForm() {
  const form = baseForm();
  form.aap.standalone_run = true;
  form.aap.hub_update_collection_only = true;
  // Standalone forces both off; start with them on to prove it.
  form.git.vars_only = true;
  form.git.auto_push = true;
  return form;
}

test('the effective component selection equals what the real server keeps (standalone)', () => {
  const form = standaloneForm();
  const server = normalizePreflightPayload(form);
  const effective = applyStandaloneRun(form);
  assert.deepEqual(server.components, []);
  assert.deepEqual(effective.components, server.components);
  assert.deepEqual(effective.component_apps, server.component_apps);
  assert.deepEqual(effective.component_options, server.component_options);
  assert.equal(effective.git.auto_push, server.git.auto_push);
  assert.equal(effective.git.vars_only, server.git.vars_only);
});

test('known server inconsistency, pinned: standalone_run=false + hub.update_only=true', () => {
  // normalizePreflightPayload decides about stripping components before it re-applies
  // hub.update_only. The file keeps the components; execution uses hub-only flags.
  // Review follows execution. If server.js is ever fixed this test fails on purpose, so
  // standaloneRun.mjs and its doc comment are updated together with it.
  const form = baseForm();
  form.aap.standalone_run = false;
  form.hub = { update_only: true };
  const server = normalizePreflightPayload(form);
  assert.equal(aapStandaloneRun(server), true, 'execution flags are hub-only');
  assert.deepEqual(server.components, ['provision'], 'components remain in the written JSON');
  assert.equal(isStandaloneRun(form), true, 'Review describes the execution');
  assert.equal(resolveLiveBootstrapFlags(form).generate_playbooks, false, 'no component playbooks are generated');
  assert.match(buildBootstrapExecutionPlan(form).lines.join('\n'), /Selected components: \(none\)/);
});

test('the server keeps dedicated Hub Postgres hardening; the effective view keeps it too', () => {
  const form = standaloneForm();
  form.component_options = { aap: ['dedicated_hub_postgres'] };
  form.component_config.aap_hub_harden = { pg_host: 'db' };
  const server = normalizePreflightPayload(form);
  const effective = applyStandaloneRun(form);
  assert.deepEqual(server.component_options, { aap: ['dedicated_hub_postgres'] });
  assert.deepEqual(effective.component_options, server.component_options);
  // The server then fills defaults into aap_hub_harden; the user's value survives on both sides.
  assert.equal(effective.component_config.aap_hub_harden.pg_host, 'db');
  assert.equal(server.component_config.aap_hub_harden.pg_host, 'db');
  assert.equal(effective.component_config.openshift_virt, undefined);
  assert.equal(server.component_config.openshift_virt, undefined);
});

test('Step 5 plan no longer lists components the server drops', () => {
  const text = buildBootstrapExecutionPlan(standaloneForm()).lines.join('\n');
  assert.match(text, /Selected components: \(none\)/);
  assert.doesNotMatch(text, /openshift_virt/);
  assert.match(text, /AAP tabs only/);
  assert.match(text, /Job templates \/ workflows: skipped/);
});

test('Step 5 chips (reviewPlanView) show no component the server drops, even for raw form data', () => {
  const view = buildReviewPlanView({ data: standaloneForm() });
  assert.ok(!JSON.stringify(view).includes('openshift_virt'), 'VM must not appear anywhere in the Review view');
});

test('ownership and button label say AAP, not components, for a standalone run', () => {
  const own = resolveBootstrapExecutionOwnership({ data: standaloneForm(), preferredOperation: 'configure-aap' });
  assert.equal(own.owner, 'configure-aap');
  assert.equal(own.hasComponents, false);
  const labels = resolveBootstrapOperationLabels({ data: standaloneForm(), preferredOperation: 'configure-aap' });
  assert.equal(labels.bootstrapButtonLabel, 'Run AAP Bootstrap');
});

test('planned automation lists AAP actions and never the dropped VM', () => {
  const summary = buildPlannedAutomationSummary({ data: standaloneForm(), preferredOperation: 'configure-aap' });
  const ids = summary.items.map((item) => item.id);
  assert.ok(!ids.includes('openshift_virt'));
  assert.ok(ids.includes('galaxy_setup'));
  assert.ok(ids.includes('hub_tabs_only'));
});

test('Review never claims inventory/project/JT apply for a standalone run', () => {
  const flags = resolveLiveBootstrapFlags(standaloneForm());
  assert.equal(flags.generate_playbooks, false);
  assert.equal(flags.generate_aap_configs, false);
  assert.equal(flags.bootstrap_apply_aap_configs, false);
  assert.equal(flags.autoGitPush, false);
});

// ---------------------------------------------------------------------------------------
// 3. Not standalone: Review still lists exactly what the server will run (no regression).
// ---------------------------------------------------------------------------------------

test('a normal run keeps its components in Review and in the server payload', () => {
  const form = baseForm();
  form.aap.standalone_run = false;
  form.aap.hub_update_collection_only = false;
  const server = normalizePreflightPayload(form);
  assert.deepEqual(server.components, ['provision']);
  assert.deepEqual(server.component_apps.provision, ['openshift_virt']);

  const own = resolveBootstrapExecutionOwnership({ data: form, preferredOperation: 'configure-aap' });
  assert.equal(own.owner, 'components');
  assert.equal(own.bootstrapButtonLabel, 'Run Bootstrap');
  assert.match(buildBootstrapExecutionPlan(form).lines.join('\n'), /Selected components: provision\/openshift_virt/);
  assert.ok(buildPlannedAutomationSummary({ data: form, preferredOperation: 'configure-aap' })
    .items.some((item) => item.id === 'openshift_virt'));
});

test('applyStandaloneRun returns the same object for a normal run and never mutates saved data', () => {
  const normal = baseForm();
  assert.equal(applyStandaloneRun(normal), normal);

  const form = standaloneForm();
  const before = JSON.stringify(form);
  applyStandaloneRun(form);
  buildBootstrapExecutionPlan(form);
  buildReviewPlanView({ data: form });
  buildPlannedAutomationSummary({ data: form, preferredOperation: 'configure-aap' });
  resolveBootstrapExecutionOwnership({ data: form, preferredOperation: 'configure-aap' });
  assert.equal(JSON.stringify(form), before, 'saved component selection must survive Review');
});

test('applyStandaloneRun is idempotent', () => {
  const once = applyStandaloneRun(standaloneForm());
  assert.deepEqual(applyStandaloneRun(once), once);
});

// ---------------------------------------------------------------------------------------
// 4. Wiring guards: the Step 5 screen uses the same effective data.
// ---------------------------------------------------------------------------------------

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

test('App.jsx Step 5 builds its review data through applyStandaloneRun', () => {
  const app = stripComments(fs.readFileSync(path.join(ROOT, 'src', 'App.jsx'), 'utf8'));
  assert.match(app, /const effectiveReviewData = applyStandaloneRun\(/);
  // Step 5 validates the data the run uses: applyStandaloneRun(data) when components run (the old
  // rule, unchanged), and the same effective copy with components dropped when none run (C4
  // regression fix: no target platform is asked of a run that carries no components).
  assert.match(app, /reviewCarriesComponents\s*\?\s*applyStandaloneRun\(data\)\s*:\s*applyStandaloneRun\(setRunAapTabsOnly\(data, true\)\)/);
  assert.match(
    app,
    /wizardRequirements\(requirementsData(?:,\s*\{[\s\S]*?preferredOperation[\s\S]*?\})?\)/
  );
});

test('no other src module re-derives standalone from an OR of the three flags', () => {
  const offenders = [];
  fs.readdirSync(path.join(ROOT, 'src'))
    .filter((file) => /\.(mjs|jsx)$/.test(file) && file !== 'standaloneRun.mjs')
    .forEach((file) => {
      const code = stripComments(fs.readFileSync(path.join(ROOT, 'src', file), 'utf8'));
      // standalone_run ... || ... hub_update_collection_only (either order, within 160 chars)
      if (/standalone_run[^;]{0,160}\|\|[^;]{0,160}hub_update_collection_only|hub_update_collection_only[^;]{0,160}\|\|[^;]{0,160}standalone_run/.test(code)) {
        offenders.push(file);
      }
    });
  assert.deepEqual(offenders, [], 'use isStandaloneRun() from standaloneRun.mjs');
});
