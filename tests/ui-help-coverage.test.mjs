import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  UI_HELP_ENTRIES,
  uiHelpById,
  uiHelpSummary,
  wizardStepHelpId,
  workspaceHelpId
} from '../src/uiHelpRegistry.mjs';
import { answerQuestion, pickUiGuideSection } from '../src/assistantKnowledge.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const guideDir = join(root, 'docs/preflight-user-guide');

function loadGuideDocs() {
  return readdirSync(guideDir)
    .filter(name => name.endsWith('.md'))
    .map(name => {
      const rel = `docs/preflight-user-guide/${name}`;
      return {
        path: `ado-preflight-ui/${rel}`,
        text: readFileSync(join(root, rel), 'utf8')
      };
    });
}

test('registry has expanded Phase 2 coverage', () => {
  assert.ok(UI_HELP_ENTRIES.length >= 50, `expected >= 50 help ids, got ${UI_HELP_ENTRIES.length}`);
  assert.ok(uiHelpById('wizard.step1'));
  assert.ok(uiHelpById('wizard.step6'));
  assert.ok(uiHelpById('components.readiness'));
  assert.ok(uiHelpById('component.acm'));
  assert.equal(wizardStepHelpId('configure'), 'wizard.step4');
  assert.equal(workspaceHelpId('install-aap', null), 'qa.install_aap');
  assert.equal(workspaceHelpId(null, 'run-history'), 'support.run_history');
  assert.match(uiHelpSummary('feature.catalog_subscriptions'), /Under Construction/i);
});

test('every registry help-id has a matching marker in its guide file', () => {
  for (const entry of UI_HELP_ENTRIES) {
    const text = readFileSync(join(root, entry.doc), 'utf8');
    assert.match(
      text,
      new RegExp(`help-id:\\s*${entry.id.replace(/\./g, '\\.')}`),
      `Missing help-id marker for ${entry.id} in ${entry.doc}`
    );
    assert.ok(entry.summary || entry.ask, `${entry.id} needs summary or ask`);
  }
});

test('Download JSON With Secrets and Without Secrets return distinct explanations', () => {
  const documents = loadGuideDocs();
  const plain = answerQuestion('What does Download JSON do?', documents, []);
  const scrubbed = answerQuestion('What is Download JSON Without Secrets?', documents, []);
  const secrets = answerQuestion('What is Download JSON With Secrets?', documents, []);
  assert.match(plain.answer, /Download JSON/i);
  assert.match(scrubbed.answer, /Without Secrets|redacted/i);
  assert.match(secrets.answer, /With Secrets|credentials|PAT/i);
  assert.notEqual(scrubbed.answer, secrets.answer);
  assert.ok(!/glpat-|password123|Bearer eyJ/.test(plain.answer + scrubbed.answer + secrets.answer));
});

test('Install AAP explain is not the walkthrough guide', () => {
  const documents = loadGuideDocs();
  const result = answerQuestion('What does Install AAP run?', documents, []);
  assert.notEqual(result.kind, 'guide');
  assert.match(result.answer, /Install AAP/i);
  assert.match(result.answer, /Configure AAP|deferred|scaffold/i);
});

test('Install AAP and Configure AAP are distinguished', () => {
  const documents = loadGuideDocs();
  const diff = answerQuestion('What is the difference between Install AAP and Configure AAP?', documents, []);
  assert.match(diff.answer, /Install AAP/i);
  assert.match(diff.answer, /Configure AAP/i);
});

test('Flush Workspace documents real pod scope', () => {
  const documents = loadGuideDocs();
  const result = answerQuestion('What does Flush Workspace delete?', documents, []);
  assert.match(result.answer, /Flush/i);
  assert.match(result.answer, /bootstrap-sample|pod/i);
  assert.match(result.answer, /Form/i);
});

test('ADO Product Roadmap is searchable and marks ACM outputs Tabled', () => {
  const documents = loadGuideDocs();
  const roadmap = answerQuestion('What is on the ADO Product Roadmap?', documents, []);
  assert.match(roadmap.answer, /roadmap|stability|STIG|Virtualization/i);
  assert.match(roadmap.answer, /Tabled/i);
  const gaps = answerQuestion('What are the gaps between the ADO roadmap and current code?', documents, []);
  assert.match(gaps.answer, /gap|rhel_stig_cac|ocp_networking|Tabled/i);
});

test('selecting ACM is explained without inventing secrets', () => {
  const documents = loadGuideDocs();
  const result = answerQuestion('What happens when I select ACM?', documents, []);
  assert.match(result.answer, /ACM|Advanced Cluster Management/i);
  assert.match(result.answer, /select|Ready|observability|bootstrap/i);
  assert.ok(!/glpat-|password123|Bearer eyJ|AKIA[0-9A-Z]{16}/.test(result.answer));
});

test('readiness statuses are explained', () => {
  const documents = loadGuideDocs();
  const ask = uiHelpById('components.readiness').ask;
  const doc = documents.find(item => item.path.includes('components.md'));
  const section = pickUiGuideSection(doc, ask);
  assert.ok(section, 'expected readiness section');
  assert.equal(section.helpId, 'components.readiness');
  assert.match(section.body || section.text || JSON.stringify(section), /Ready/i);
  const result = answerQuestion(ask, documents, []);
  assert.match(result.answer, /Ready|Not validated|Needs configuration|Attention Needed|validator|readiness/i);
});

test('Under Construction features are labeled', () => {
  const documents = loadGuideDocs();
  const catalog = answerQuestion('What does Generate Catalog Subscriptions do?', documents, []);
  assert.match(catalog.answer, /Under Construction|not wired|disabled/i);
  const archive = answerQuestion('How does Run History retention work?', documents, []);
  assert.match(archive.answer, /persist|retention|history|runs/i);
});

test('CSI chart version help says leave the default unless you know the chart', () => {
  const documents = loadGuideDocs();
  const ask = uiHelpById('openshift.nfs_driver_version').ask;
  const result = answerQuestion(ask, documents, []);
  assert.match(result.answer, /4\.11\.0|default|Leave|do not change|unless you know/i);
  assert.match(result.answer, /chart|csi-driver-nfs|NFS protocol|v3|v4/i);
  const summary = uiHelpSummary('openshift.nfs_driver_version');
  assert.match(summary, /4\.11\.0/);
  assert.match(summary, /unless you know|matching chart/i);
});

test('pickUiGuideSection prefers Without Secrets for scrubbed questions', () => {
  const doc = loadGuideDocs().find(item => item.path.includes('toolbar-and-json'));
  const hit = pickUiGuideSection(doc, 'What is Download JSON Without Secrets?');
  assert.ok(hit);
  assert.match(hit.title, /Without Secrets/i);
  assert.equal(hit.helpId, 'toolbar.download_scrubbed_json');
});

test('help content never embeds secret-looking tokens in registry summaries', () => {
  const blob = UI_HELP_ENTRIES.map(e => `${e.summary || ''} ${e.ask || ''}`).join('\n');
  assert.ok(!/glpat-|github_pat_|Bearer eyJ|-----BEGIN/.test(blob));
});
