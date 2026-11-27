import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  ASSISTANT_INTENT as INTENT,
  buildAssistantSessionContext,
  buildContextualAssistantAnswer,
  classifyAssistantIntent
} from '../src/assistantSessionContext.mjs';
import { CATALOG_COMPONENT_IDS, componentHelpEntries, componentHelpLinks, fieldHelpEntry } from '../src/componentHelp.mjs';
import { UI_HELP_ENTRIES } from '../src/uiHelpRegistry.mjs';
import { buildPlannedItemExplainAsk } from '../src/plannedAutomationPreview.mjs';
import { answerQuestion } from '../src/assistantKnowledge.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const docs = JSON.parse(
  readFileSync(join(__dirname, '..', 'public', 'assistant-knowledge.json'), 'utf8')
).documents || [];

/**
 * A focused component says WHICH component a question is about. It must never decide WHAT is
 * being asked. These tests pin that, and audit every question the UI seeds into the Assistant.
 */

const sessionFocusedOn = (component) => buildAssistantSessionContext({
  data: {
    environment: 'dev',
    components: ['satellite'],
    component_apps: { satellite: ['satellite'] },
    component_config: { satellite: { deployment_version: '6.19' } },
    aap: { enabled: true, vault_password: 'x' },
    git: { auto_push: false }
  },
  initStep: 'configure',
  focusComponent: component
});

test('intent table: each kind of question lands where a person expects', () => {
  const expected = [
    // field help
    ['What does the "Satellite Install Location" field do for Satellite in ADO Preflight, what are valid values, and what is its default?', INTENT.FIELD_HELP],
    ['What does the \u201cSatellite Install Location\u201d field do?', INTENT.FIELD_HELP],
    ['What is the "Satellite Install Location" field?', INTENT.FIELD_HELP],
    ['Explain the "Satellite Install Location" field.', INTENT.FIELD_HELP],
    ['What does this field do?', INTENT.FIELD_HELP],
    // a field whose label contains a session-fact word is still a field question
    ['What does the "Vault password" field do for this form in ADO Preflight, what are valid values, and what is its default?', INTENT.FIELD_HELP],
    // plan
    ['What will ADO Bootstrap do for Satellite with the current selections?', INTENT.PLAN],
    ['What happens when I click Run Bootstrap?', INTENT.PLAN],
    ['Explain Satellite for the current Preflight selection. Cover: purpose.', INTENT.PLAN],
    // session facts
    ['What AAP credentials does Bootstrap need with the current selections?', INTENT.PLAN],
    ['Is my git token redacted after import?', INTENT.SESSION_FACT],
    ['Where is the vault password configured?', INTENT.SESSION_FACT],
    // everything else is documentation
    ['How do I configure Satellite?', INTENT.DOCS],
    ['What values are supported for Satellite?', INTENT.DOCS],
    ['Why is Satellite location required?', INTENT.DOCS],
    ['Why did the Satellite install fail?', INTENT.DOCS],
    ['What does Satellite do in ADO Preflight?', INTENT.DOCS]
  ];
  for (const [question, intent] of expected) {
    assert.equal(classifyAssistantIntent(question), intent, question);
  }
});

test('audit: every field-help seed is classified as field help', () => {
  const fields = [
    ['Satellite Install Location', 'component_config.satellite.location'],
    ['Vault password', 'aap.vault_password'],
    ['Git token', 'git.token'],
    ['Execution Environment "name"', 'component_config.grafana.ee_name'],
    ['Hostname', 'component_config.gitlab.hostname'],
    ['API host', 'openshift.api_host']
  ];
  for (const [label, path] of fields) {
    const { ask } = fieldHelpEntry({ label, path });
    assert.equal(classifyAssistantIntent(ask), INTENT.FIELD_HELP, ask);
  }
});

test('audit: every component help seed (card, link, registry) is a documentation question', () => {
  const asks = new Set();
  componentHelpEntries().forEach((entry) => asks.add(entry.ask));
  CATALOG_COMPONENT_IDS.forEach((id) => {
    componentHelpLinks(id).filter((link) => link.kind === 'ask').forEach((link) => asks.add(link.ask));
  });
  assert.ok(asks.size >= CATALOG_COMPONENT_IDS.length);
  for (const ask of asks) {
    assert.equal(classifyAssistantIntent(ask), INTENT.DOCS, ask);
  }
});

test('audit: no registry seed is ever mistaken for a field question', () => {
  for (const entry of UI_HELP_ENTRIES) {
    if (!entry.ask) continue;
    assert.notEqual(classifyAssistantIntent(entry.ask), INTENT.FIELD_HELP, entry.ask);
  }
});

test('audit: the "Ask Assistant" and "Explain" seeds ask for the plan', () => {
  const planSeeds = [
    'What will ADO Bootstrap do for NFS CSI StorageClass with the current selections?',
    buildPlannedItemExplainAsk({ id: 'satellite', label: 'Satellite' }, { environment: 'dev' }),
    buildPlannedItemExplainAsk({ id: 'grafana', label: 'Grafana' }, { environment: 'dev' })
  ];
  for (const ask of planSeeds) {
    assert.equal(classifyAssistantIntent(ask), INTENT.PLAN, ask);
  }
});

test('focus does not turn a documentation or field question into the session dump', () => {
  for (const id of ['satellite', 'grafana', 'update_default_ingress', 'storage_class']) {
    const session = sessionFocusedOn(id);
    assert.equal(session.focusComponent, id);
    const docQuestions = [
      ...componentHelpEntries().map((entry) => entry.ask),
      fieldHelpEntry({ label: 'Satellite Install Location', path: 'component_config.satellite.location' }).ask,
      'How do I configure this?',
      'Why did this fail?'
    ];
    for (const question of docQuestions) {
      assert.equal(buildContextualAssistantAnswer(question, session, docs), null, `${id}: ${question}`);
      assert.ok(!answerQuestion(question, docs, [], session).contextual, `${id}: ${question}`);
    }
  }
});

test('a selected component named in a documentation question does not hijack it either', () => {
  const session = sessionFocusedOn('');
  assert.equal(session.focusComponent, '');
  assert.equal(buildContextualAssistantAnswer('What does Satellite do in ADO Preflight?', session, docs), null);
});

test('plan questions still get the live-session answer for the focused component', () => {
  const session = sessionFocusedOn('satellite');
  const planQuestions = [
    'What will ADO Bootstrap do for Satellite with the current selections?',
    buildPlannedItemExplainAsk({ id: 'satellite', label: 'Satellite' }, { environment: 'dev' })
  ];
  for (const question of planQuestions) {
    const result = buildContextualAssistantAnswer(question, session, docs);
    assert.ok(result && result.contextual, question);
    assert.match(result.answer, /What is selected \(live Preflight session\)/);
  }
});
