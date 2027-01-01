// OpenShift Virtualization and its optional ACM Multicluster Observability dependency:
// documentation, help links, and Assistant answers must match the real behavior.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { answerQuestion } from '../src/assistantKnowledge.mjs';
import {
  buildAssistantSessionContext,
  isObservabilityDependencyQuestion,
  observabilitySection
} from '../src/assistantSessionContext.mjs';
import { BUNDLE_PREFIX, componentHelpLinks } from '../src/componentHelp.mjs';
import { componentReadiness } from '../src/componentReadiness.mjs';
import { filterOpenShiftWorkflow } from '../src/controllerWorkflowCatalog.mjs';
import { documentSectionIds } from '../src/docsCatalog.mjs';
import { recommendedStepsForSelection } from '../src/playbookRunnerMapping.mjs';
import { uiHelpAsk } from '../src/uiHelpRegistry.mjs';

const read = rel => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const { documents } = JSON.parse(read('public/assistant-knowledge.json'));
const page = id => `${BUNDLE_PREFIX}docs/components/${id}.md`;
const ACM_PLAYBOOK = 'playbooks/acm/ado-deploy-and-configure-bootstrap.yml';
const VIRT_PLAYBOOK = 'playbooks/ocp_virtualization/ado-deploy-bootstrap.yml';

const form = (apps, acm = {}) => ({
  environment: 'dev',
  components: ['openshift'],
  component_apps: { openshift: apps },
  component_config: { acm },
  aap: { enabled: false }
});
const session = (focusComponent = '') => buildAssistantSessionContext({
  data: form(['ocp_virtualization', 'acm'], { observability_enabled: true }),
  initStep: 'configure',
  focusComponent,
  currentExecution: null
});

const FACTS = [
  /does not require ACM/,
  /native cluster monitoring/,
  /Multicluster Observability \(Fleet Virt metrics\)/,
  /automatically selects/,
  /centralized monitoring and historical metrics across managed clusters/,
  /Thanos uses S3-compatible object storage for historical metrics/,
  /Order without AAP/,
  /Order with AAP.*parallel/,
  /only need native virtualization monitoring.*unchecked/
];

test('the Assistant answers questions about the ACM dependency', () => {
  const questions = [
    'Why was ACM automatically selected?',
    'Why are there two generated playbooks when I selected OpenShift Virtualization?',
    'Does OpenShift Virtualization require ACM?',
    'Do I need S3 storage for OpenShift Virtualization?',
    'Can I install OpenShift Virtualization without ACM?',
    'What does Fleet Virt metrics do?',
    'What happens when I enable Multicluster Observability?',
    'Why is ACM selected?'
  ];
  for (const context of [null, session(), session('ocp_virtualization')]) {
    for (const question of questions) {
      const result = answerQuestion(question, documents, [], context);
      assert.equal(result.topic, 'multicluster-observability', question);
      assert.deepEqual(result.documents.map(doc => doc.path), [page('ocp_virtualization'), page('acm')]);
      result.documents.forEach(doc => assert.ok(documentSectionIds(doc.text).has(doc.section), doc.path));
      FACTS.forEach(fact => assert.match(result.answer, fact, question));
      assert.doesNotMatch(result.answer, /This section continues/);
    }
  }
});

test('an unnamed extra playbook is explained only when both components are selected', () => {
  const question = 'Why are there two generated playbooks?';
  assert.equal(answerQuestion(question, documents, [], session()).topic, 'multicluster-observability');
  assert.equal(isObservabilityDependencyQuestion(question, null), false);
});

test('unrelated ACM and virtualization questions keep their own answers', () => {
  [
    'What happens when I select ACM?',
    'What does OCP Virtualization do in ADO Preflight?',
    'What are the prerequisites for OpenShift Virtualization?',
    'Why is virtualization failing?',
    'How do I uninstall ACM?',
    'Why is the ACM console missing?',
    'Do I need S3 storage for GitLab?',
    'What does the "S3 bucket" field do for ACM Operator in ADO Preflight, what are valid values, and what is its default?'
  ].forEach(question => assert.equal(isObservabilityDependencyQuestion(question, session()), false, question));
});

test('"What does this do?" explains the relationship for both components', () => {
  const virt = answerQuestion(uiHelpAsk('component.ocp_virtualization'), documents, [], session('ocp_virtualization'));
  assert.equal(virt.documents[0].path, page('ocp_virtualization'));
  assert.match(virt.answer, /does not require ACM/);
  assert.match(virt.answer, /automatically selects ACM/);

  const acm = answerQuestion(uiHelpAsk('component.acm'), documents, [], session('acm'));
  assert.equal(acm.documents[0].path, page('acm'));
  FACTS.forEach(fact => assert.match(acm.answer, fact));
  assert.match(acm.answer, /Observability S3 bucket/);
});

test('"Configuration help" opens the section that holds the explanation', () => {
  for (const id of ['ocp_virtualization', 'acm']) {
    const link = componentHelpLinks(id).find(item => item.text === 'Configuration help');
    assert.equal(link.section, 'field-reference');
    const fieldReference = read(`docs/components/${id}.md`).split('\n## Field reference\n')[1].split('\n## ')[0];
    const { title, body } = observabilitySection(documents, id);
    assert.ok(fieldReference.includes(`### ${title}\n\n${body}`), id);
    FACTS.forEach(fact => assert.match(body, fact, id));
  }
});

test('documented selection behavior matches the form', () => {
  const app = read('src/App.jsx');
  const start = app.indexOf('id="ocp-virt-acm-observability"');
  const checkbox = app.slice(start, app.indexOf('/>', start));
  assert.match(checkbox, /Enable Multicluster Observability \(Fleet Virt metrics\)/);
  // Checking selects ACM; unchecking only clears the flag.
  assert.match(checkbox, /if \(checked\) setOpenShiftApp\('acm', true\);\s*set\('component_config\.acm\.observability_enabled', checked\);/);
  assert.doesNotMatch(checkbox, /setOpenShiftApp\('acm', checked\)/);
  assert.equal(app.match(/setOpenShiftApp\('acm'/g).length, 1);
});

test('S3 settings are required only with Observability enabled', () => {
  const virtOnly = componentReadiness('ocp_virtualization', form(['ocp_virtualization']), { selected: true });
  assert.deepEqual(virtOnly.missing || [], []);
  assert.equal(componentReadiness('acm', form(['acm']), { selected: true }).status, 'ready');
  const needs = componentReadiness('acm', form(['acm'], { observability_enabled: true }), { selected: true });
  assert.equal(needs.missing.length, 4);
});

test('documented workflow and playbook order match the generated behavior', () => {
  const only = filterOpenShiftWorkflow(form(['ocp_virtualization']));
  assert.deepEqual(only.nodes.map(node => node.id), ['Deploy OpenShift Virtualization']);

  // ACM is listed first, with no edge between the two nodes.
  const both = filterOpenShiftWorkflow(form(['ocp_virtualization', 'acm']));
  assert.deepEqual(both.nodes.map(node => node.id), ['Deploy ACM', 'Deploy OpenShift Virtualization']);
  assert.deepEqual(both.edges, []);

  // Same shape as component-run-plan.json from the collection.
  const step = (playbook, component) => ({ id: playbook, playbook, component, available: true, recommended: true, depends_on: [] });
  const plan = { steps: [step(ACM_PLAYBOOK, 'acm'), step(VIRT_PLAYBOOK, 'ocp_virtualization')] };
  assert.deepEqual(recommendedStepsForSelection(plan, form(['ocp_virtualization', 'acm'])), [ACM_PLAYBOOK, VIRT_PLAYBOOK]);
  const { body } = observabilitySection(documents);
  [ACM_PLAYBOOK, VIRT_PLAYBOOK].forEach(playbook => assert.ok(body.includes(playbook)));
});
