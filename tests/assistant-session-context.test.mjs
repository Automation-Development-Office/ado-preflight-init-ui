import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  buildAssistantSessionContext,
  buildContextualAssistantAnswer
} from '../src/assistantSessionContext.mjs';
import { answerQuestion } from '../src/assistantKnowledge.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const bundle = JSON.parse(
  readFileSync(join(__dirname, '..', 'public', 'assistant-knowledge.json'), 'utf8')
);
const docs = bundle.documents || [];

function ingressDevPayload() {
  return {
    environment: 'dev',
    domain: 'dev.rhlab',
    components: ['openshift'],
    component_apps: { openshift: ['cert_manager'] },
    component_options: { openshift: ['update_default_ingress'] },
    component_config: {
      cert_manager: {
        update_default_ingress: true,
        ingress_tls_crt: '-----BEGIN CERTIFICATE-----\nABC\n-----END CERTIFICATE-----',
        ingress_tls_key: '-----BEGIN PRIVATE KEY-----\nDEF\n-----END PRIVATE KEY-----',
        ingress_ca_crt: '-----BEGIN CERTIFICATE-----\nCA\n-----END CERTIFICATE-----',
        trust_ca_clusterwide: true
      }
    },
    openshift: {
      api_host: 'https://api.ocp-dev.dev.rhlab:6443',
      token: 'sha256~super-secret-token',
      apps_domain: 'apps.ocp-dev.dev.rhlab'
    },
    aap: {
      enabled: true,
      vault_password: 'vault-secret',
      oauth_token: 'oauth-secret',
      hostname: 'https://aap.example'
    },
    git: { token: 'ghp_secret', auto_push: false },
    selected_component_apps: ['grafana', 'gitlab', 'rhbk']
  };
}

test('session context redacts secrets and uses live selection', () => {
  const session = buildAssistantSessionContext({
    data: ingressDevPayload(),
    initStep: 'configure',
    focusComponent: 'update_default_ingress'
  });
  assert.equal(session.environment, 'dev');
  assert.equal(session.focusComponent, 'update_default_ingress');
  assert.ok(session.selectedComponents.some((c) => c.id === 'update_default_ingress'));
  assert.ok(!session.selectedComponents.some((c) => c.id === 'grafana'));
  assert.equal(session.openshiftApiHost, '(set)');
  assert.equal(session.gitTokenSet, true);
  assert.equal(session.gitAutoPush, false);
  const blob = JSON.stringify(session);
  assert.ok(!/sha256~|ghp_|oauth-secret|vault-secret|BEGIN CERTIFICATE|BEGIN PRIVATE/i.test(blob));
  assert.equal(session.componentConfigs.update_default_ingress.ingress_tls_crt, '(set)');
});

test('Ask about Default Ingress returns role/playbook and not generic Step 6 docs', () => {
  const data = ingressDevPayload();
  const session = buildAssistantSessionContext({
    data,
    initStep: 'review',
    focusComponent: 'update_default_ingress'
  });
  const result = answerQuestion(
    'What will ADO Bootstrap do for Configure Default Ingress Certificate with the current selections?',
    docs,
    [],
    session
  );
  assert.equal(result.contextual, true);
  assert.match(result.answer, /What is selected \(live Preflight session\)/);
  assert.match(result.answer, /What Bootstrap will do/);
  assert.match(result.answer, /How it works/);
  assert.match(result.answer, /ocp_default_ingress_cert/);
  assert.match(result.answer, /ado-update-default-ingress-cert-bootstrap/);
  assert.match(result.answer, /Environment: dev/);
  assert.ok(!/Let’s walk through installing a new AAP/i.test(result.answer));
  assert.ok(!/Flush pod workspace/i.test(result.answer));
  assert.ok(!/ghp_|sha256~/i.test(result.answer));
});

test('NFS CSI contextual answer names ocp_nfs_storage', () => {
  const data = {
    environment: 'dev',
    components: ['openshift'],
    component_apps: { openshift: [] },
    component_options: { openshift: ['storage_class'] },
    openshift: {
      api_host: 'https://api.example:6443',
      token: 'tok',
      storage_class_nfs: true,
      storage_class_iscsi: false
    },
    component_config: {},
    aap: { enabled: true, vault_password: 'x' },
    git: { auto_push: false }
  };
  const session = buildAssistantSessionContext({
    data,
    initStep: 'configure',
    focusComponent: 'storage_class'
  });
  const result = buildContextualAssistantAnswer(
    'What will ADO Bootstrap do for NFS CSI StorageClass with the current selections?',
    session,
    docs
  );
  assert.ok(result);
  assert.match(result.answer, /ocp_nfs_storage/);
  assert.match(result.answer, /ado-install-nfs-csi-bootstrap/);
});

test('Generate Only vs Controller Apply is stated from execution mode', () => {
  const session = buildAssistantSessionContext({
    data: ingressDevPayload(),
    initStep: 'execution',
    generateOnly: true,
    focusComponent: 'update_default_ingress'
  });
  assert.equal(session.executionMode.id, 'generate_only');
  assert.equal(session.executionMode.appliesController, false);
  const result = buildContextualAssistantAnswer(
    'What is the difference between Generate Only and Controller Apply for the current selections?',
    session,
    docs
  );
  assert.match(result.answer, /Generate Only/);
  assert.match(result.answer, /Applies Contoller objects this run: no/);
  assert.match(result.answer, /bootstrap_apply_aap_configs=false \(forced by Generate Only\/Simulation\)/);
  assert.ok(!/bootstrap_apply_aap_configs=true/.test(result.answer));
});

test('redacted credential guidance when asked about Git token import', () => {
  const session = buildAssistantSessionContext({
    data: {
      ...ingressDevPayload(),
      git: { token: '', auto_push: false }
    },
    initStep: 'path'
  });
  const result = buildContextualAssistantAnswer(
    'What happens when I import a redacted JSON with [redacted] git token?',
    session,
    docs
  );
  assert.match(result.answer, /Redacted JSON imports clear placeholders/);
  assert.equal(session.gitTokenSet, false);
});

test('AAP credential requirements appear in session summary', () => {
  const session = buildAssistantSessionContext({
    data: {
      environment: 'dev',
      components: [],
      aap: { enabled: true, vault_password: '', oauth_token: '', admin_password: '' },
      git: {}
    },
    initStep: 'platforms'
  });
  assert.equal(session.vaultPasswordSet, false);
  assert.equal(session.aapAuthSet, false);
  const result = buildContextualAssistantAnswer(
    'What AAP credentials does Bootstrap need with the current selections?',
    session,
    docs
  );
  assert.match(result.answer, /vault password: missing/);
  assert.match(result.answer, /AAP auth: missing/);
});
