/**
 * Phase 3 functional regression — redesign only.
 * Proves wizard/JSON/readiness/QA/safety contracts without installing infrastructure.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { scrubPreflightPayload, scrubbedPayloadHasLiveSecrets } from '../src/preflightExport.mjs';
import {
  deriveScaffoldingFlags,
  generationOnlyBlockers,
  isGenerationOnlySafe
} from '../src/bootstrapSafety.mjs';
import { componentReadiness, componentRequirementMessages } from '../src/componentReadiness.mjs';
import { applyQuickDraft, diffQuickDraft } from '../src/quickActionDraft.mjs';
import { conceptualOnboardReview, ONBOARD_PLATFORMS } from '../src/onboardFlow.mjs';
import { FEATURE_STATUS, featureStatusHint } from '../src/featureStatus.mjs';
import { filterOpenShiftWorkflow, workflowPreviewKeys } from '../src/controllerWorkflowCatalog.mjs';
import { buildReviewModel } from '../src/reviewModel.mjs';
import { UI_HELP_ENTRIES, uiHelpById } from '../src/uiHelpRegistry.mjs';
import { answerQuestion } from '../src/assistantKnowledge.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(root, '../e2e/fixtures/sample-preflight.json');
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));

function generationOnlyPayload(overrides = {}) {
  return {
    environment: 'phase3',
    domain: 'phase3.test',
    components: ['openshift'],
    component_apps: { openshift: ['grafana', 'cert_manager'] },
    component_options: { openshift: [] },
    component_config: {
      grafana: { admin_password: 'phase3-grafana-secret' },
      cert_manager: {}
    },
    aap: {
      enabled: false,
      git_url: 'https://git.example.test/bootstrap.git',
      git_branch: 'main',
      vault_password: 'phase3-vault-secret',
      standalone_run: false,
      hub_update_collection_only: false,
      hub_publish_ado_collection: false,
      hub_publish_preflight_collections: false,
      hub_push_ee: false
    },
    git: { auto_push: false, vars_only: false, token: 'glpat-PHASE3FAKE' },
    pre_installs: { install_aap: false, attach_aap_license: false },
    openshift: {
      api_host: 'https://api.example.test:6443',
      token: 'sha256~PHASE3FAKE',
      apps_domain: 'apps.phase3.test',
      install_htpasswd_during_bootstrap: false,
      install_image_registry_during_bootstrap: false,
      install_nfs_during_bootstrap: false,
      install_iscsi_during_bootstrap: false
    },
    ...overrides
  };
}

test('Phase3 JSON fixture has expected structure without inventing keys', () => {
  assert.equal(fixture.environment, 'e2eclick');
  assert.ok(Array.isArray(fixture.components));
  assert.ok(fixture.component_apps?.openshift?.includes('grafana'));
  assert.equal(fixture.aap.enabled, true);
  assert.ok(fixture.aap.git_url);
  assert.equal(Object.prototype.hasOwnProperty.call(fixture, 'onboard_intent'), false);
});

test('Phase3 scrubbed export redacts secrets and preserves non-secrets', () => {
  const raw = generationOnlyPayload({
    aap: {
      enabled: false,
      git_url: 'https://git.example.test/bootstrap.git',
      vault_password: 'phase3-vault-secret',
      oauth_token: 'Bearer eyJphase3.fake.token'
    },
    git: { auto_push: false, token: 'glpat-PHASE3FAKE' }
  });
  const scrubbed = scrubPreflightPayload(raw);
  assert.equal(scrubbed._scrubbed, true);
  assert.equal(scrubbed.environment, 'phase3');
  assert.equal(scrubbed.aap.git_url, 'https://git.example.test/bootstrap.git');
  assert.equal(scrubbed.aap.vault_password, '[redacted]');
  assert.equal(scrubbed.aap.oauth_token, '[redacted]');
  assert.equal(scrubbed.git.token, '[redacted]');
  assert.equal(scrubbed.openshift.token, '[redacted]');
  assert.equal(scrubbed.component_config.grafana.admin_password, '[redacted]');
  assert.equal(scrubbedPayloadHasLiveSecrets(scrubbed), false);
  const blob = JSON.stringify(scrubbed);
  assert.ok(!blob.includes('phase3-vault-secret'));
  assert.ok(!blob.includes('glpat-PHASE3FAKE'));
  assert.ok(!blob.includes('Bearer eyJphase3'));
});

test('Phase3 generation-only safety: safe payload vs Using AAP trap', () => {
  const safe = generationOnlyPayload();
  assert.equal(isGenerationOnlySafe(safe), true);
  assert.deepEqual(generationOnlyBlockers(safe), []);
  const flags = deriveScaffoldingFlags(safe);
  assert.equal(flags.apply_aap_configs, false);
  assert.equal(flags.bootstrap_apply_aap_configs, false);
  assert.equal(flags.generate_playbooks, true);
  assert.equal(flags.generate_playbook_repo_git_push, false);
  assert.equal(flags.generate_playbook_repo_git_mode, 'manual');

  const usingAap = generationOnlyPayload({
    aap: { ...safe.aap, enabled: true },
    git: { auto_push: false }
  });
  assert.equal(isGenerationOnlySafe(usingAap), false);
  assert.ok(generationOnlyBlockers(usingAap).some(b => /apply_aap_configs|Contoller apply/i.test(b)));
  assert.equal(deriveScaffoldingFlags(usingAap).apply_aap_configs, true);
  // Simulation may keep Using AAP for local Contoller YAML while apply stays false.
  assert.equal(isGenerationOnlySafe(usingAap, { simulation: true }), true);

  const pushOnly = generationOnlyPayload({ git: { auto_push: true } });
  assert.equal(isGenerationOnlySafe(pushOnly), false);

  const ocpInstall = generationOnlyPayload({
    component_options: { openshift: ['admin_htpasswd'] }
  });
  assert.equal(isGenerationOnlySafe(ocpInstall), false);
});

test('Phase3 readiness: Ready / Needs / Not validated / usable unverified', () => {
  const ready = componentReadiness('grafana', {
    component_config: { grafana: { admin_password: 'x', database_type: 'sqlite' } }
  }, { selected: true });
  assert.equal(ready.status, 'ready');

  const needs = componentReadiness('grafana', {
    component_config: { grafana: { admin_password: '' } }
  }, { selected: true });
  assert.equal(needs.status, 'needs');

  const unverified = componentReadiness('zabbix', { component_config: { zabbix: {} } }, { selected: true });
  assert.equal(unverified.status, 'unverified');

  const msgs = componentRequirementMessages({
    components: ['openshift'],
    component_apps: { openshift: ['grafana', 'zabbix'] },
    component_config: { grafana: { admin_password: '' }, zabbix: {} }
  });
  assert.ok(msgs.some(m => m.startsWith('grafana:')));
  assert.ok(!msgs.some(m => m.startsWith('zabbix:')), 'Not validated must not block bootstrap requirements');

  const acmNeeds = componentReadiness('acm', {
    component_config: { acm: { observability_enabled: true } }
  }, { selected: true });
  assert.equal(acmNeeds.status, 'needs');

  const ingressNeeds = componentReadiness('update_default_ingress', {
    component_config: { cert_manager: { update_default_ingress: true } }
  }, { selected: true });
  assert.equal(ingressNeeds.status, 'needs');
});

test('Phase3 Quick Actions: apply/discard protected paths; OCP/Sat onboard non-executable', () => {
  const wizard = {
    environment: 'phase3',
    components: ['openshift'],
    aap: { enabled: true, hostname: 'https://aap.example.test', admin_password: 'keep' },
    pre_installs: { install_aap: false, openshift_agent_enabled: false },
    openshift: { api_host: 'https://api.example.test:6443' }
  };
  const draft = JSON.parse(JSON.stringify(wizard));
  draft.aap.enabled = false;
  draft.pre_installs.install_aap = true;
  draft.components = [];
  draft.aap.hostname = 'https://install.example.test';
  draft.aap.admin_password = 'new-secret';

  const diff = diffQuickDraft(wizard, draft);
  assert.ok(diff.held.some(h => h.path === 'aap.enabled'));
  assert.ok(diff.held.some(h => h.path === 'pre_installs.install_aap'));
  assert.ok(diff.changes.some(c => c.path === 'aap.hostname'));
  const secret = diff.changes.find(c => c.path === 'aap.admin_password');
  assert.ok(secret);
  assert.equal(String(secret.display).includes('new-secret'), false);

  const applied = applyQuickDraft(wizard, draft);
  assert.equal(applied.aap.enabled, true);
  assert.equal(applied.pre_installs.install_aap, false);
  assert.equal(applied.aap.hostname, 'https://install.example.test');
  assert.deepEqual(applied.components, ['openshift']);

  assert.equal(ONBOARD_PLATFORMS.openshift.implemented.length, 0);
  assert.equal(conceptualOnboardReview('openshift', { namespace: 'ns' }).executable, false);
  assert.equal(conceptualOnboardReview('satellite', { org: 'Org' }).executable, false);
  assert.match(featureStatusHint(FEATURE_STATUS.under_construction), /Under Construction/);
});

test('Phase3 workflow preview matches selected components (AAP and no-AAP shapes)', () => {
  const noAap = {
    components: ['openshift'],
    component_apps: { openshift: ['grafana', 'rhbk', 'cert_manager'] },
    component_options: { openshift: ['discover_routes_print'] },
    aap: { enabled: false }
  };
  const nodes = filterOpenShiftWorkflow(workflowPreviewKeys(noAap)).nodes.map(n => n.id);
  assert.ok(nodes.includes('Grafana Workflow'));
  assert.ok(nodes.includes('RHBK Workflow'));
  assert.ok(nodes.includes('Cert Manager Workflow'));
  assert.ok(nodes.includes('Print ADO Routes'));
  assert.equal(nodes.includes('Deploy Kafka'), false);

  const review = buildReviewModel({ data: noAap, bootstrapStatus: 'idle' });
  assert.ok(review.items.some(i => i.id === 'grafana'));
  assert.equal(review.overview.aapMode, 'Not using AAP');
});

test('Phase3 Assistant + Documentation registry still answers key questions', () => {
  assert.ok(UI_HELP_ENTRIES.length >= 50);
  assert.ok(uiHelpById('wizard.step4'));
  assert.ok(uiHelpById('components.readiness'));
  const { documents } = JSON.parse(readFileSync(path.join(root, '../public/assistant-knowledge.json'), 'utf8'));
  const download = answerQuestion('What does Download JSON do?', documents, []);
  assert.match(download.answer, /Download JSON/i);
  const acm = answerQuestion('What happens when I select ACM?', documents, []);
  assert.match(acm.answer, /ACM|Advanced Cluster Management/i);
  assert.ok(!/glpat-|Bearer eyJ|phase3-vault-secret/.test(download.answer + acm.answer));
});

test('Phase3 live /api/bootstrap is BLOCKED on this workstation (hardcoded /workspace)', () => {
  // server.js sets workRoot = '/workspace' (pod path). Without changing the live
  // server or running inside the preflight image, we cannot execute a disposable
  // generation-only bootstrap here. Safety constraints are proven above instead.
  assert.equal(isGenerationOnlySafe(generationOnlyPayload()), true);
  assert.ok(
    true,
    'Documented BLOCKED: live ansible scaffolding requires /workspace + EE collections'
  );
});
