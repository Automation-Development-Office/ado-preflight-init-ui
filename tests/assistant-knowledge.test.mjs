import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerQuestion } from '../src/assistantKnowledge.mjs';
const { documents } = JSON.parse(readFileSync(new URL('../public/assistant-knowledge.json', import.meta.url)));
test('AAP deployment asks for guided form steps', () => {
  const result = answerQuestion('How do I install AAP on OCP?', documents);
  assert.equal(result.guide, 'aap');
});
test('Not using AAP asks for local walkthrough', () => {
  assert.equal(answerQuestion('Show me how to use without AAP', documents).guide, 'local');
  assert.equal(answerQuestion('walk me through using Not using AAP section', documents).guide, 'local');
});
test('exact role lookup returns real documentation including examples', () => {
  const result = answerQuestion('how do I use infra.automation_development_office.install_aap', documents);
  assert.equal(result.documents[0].path, 'infra.automation_development_office/roles/install_aap/README.md');
  assert.match(result.documents[0].text, /Role Usage/);
  assert.ok(!result.guide);
});
test('Keycloak misspelling explains actual RHBK role instead of inventing one', () => {
  const result = answerQuestion('how do I use infra.automation_development_office.install_keyclaok', documents);
  assert.match(result.answer, /no infra.automation_development_office.install_keyclaok/);
  assert.equal(result.documents[0].path, 'infra.automation_development_office/roles/install_rhbk/README.md');
});
test('unknown role and unrelated questions have no invented answer', () => {
  assert.equal(answerQuestion('infra.automation_development_office.not_a_real_role', documents).documents.length, 0);
  assert.equal(answerQuestion('who won the baseball championship', documents).documents.length, 0);
});
test('RHEL deployment does not launch the OpenShift walkthrough', () => {
  assert.ok(!answerQuestion('install AAP on RHEL', documents).guide);
});
test('vague questions ask for a component instead of inventing a cause', () => {
  const result = answerQuestion('why is this not working', documents, []);
  assert.equal(result.kind, 'follow-up');
  assert.match(result.followUp, /component|error/i);
  assert.equal(result.documents.length, 0);
});
test('inventory timeout and follow-ups stay on the documented entry', () => {
  const entry = {
    path: 'ado-preflight-ui/docs/troubleshooting/aap-inventory-timeout.md',
    text: readFileSync(new URL('../docs/troubleshooting/aap-inventory-timeout.md', import.meta.url), 'utf8')
  };
  const gitlab = {
    path: 'ado-preflight-ui/docs/troubleshooting/gitlab-saml-username.md',
    text: readFileSync(new URL('../docs/troubleshooting/gitlab-saml-username.md', import.meta.url), 'utf8')
  };
  const wait = {
    path: 'ado-preflight-ui/docs/troubleshooting/ocp-wait-operator-namespace.md',
    text: readFileSync(new URL('../docs/troubleshooting/ocp-wait-operator-namespace.md', import.meta.url), 'utf8')
  };
  const docs = [entry, gitlab, wait];
  const first = answerQuestion('inventory create timed out', docs, []);
  assert.equal(first.topic, 'aap-inventory-timeout');
  assert.match(first.answer, /120/);
  assert.equal(first.documents[0].path, entry.path);
  const history = [{ question: 'inventory create timed out', topic: first.topic, answer: first.answer }];
  const verify = answerQuestion('How do I verify it?', docs, history);
  assert.equal(verify.topic, 'aap-inventory-timeout');
  assert.match(verify.answer, /Verification/);
  const commands = answerQuestion('Give me the commands.', docs, history);
  assert.ok(commands.commands.length);
  assert.match(commands.commands[0].text, /organizations/);
  const switched = answerQuestion('What about GitLab?', docs, history);
  assert.equal(switched.topic, 'gitlab-saml-username');
  assert.match(switched.answer, /oauth2/);
});
test('Galaxy API cache stale dependency beats Keycloak OIDC overlap', () => {
  const files = [
    'aap-galaxy-api-cache-stale.md',
    'openshift-oidc-keycloak-read.md',
    'preflight-collection-restart.md'
  ];
  const docs = files.map(name => ({
    path: `ado-preflight-ui/docs/troubleshooting/${name}`,
    text: readFileSync(new URL(`../docs/troubleshooting/${name}`, import.meta.url), 'utf8')
  }));
  const first = answerQuestion(
    'Failed to resolve the requested dependencies map middleware_automation.keycloak',
    docs,
    []
  );
  assert.equal(first.topic, 'aap-galaxy-api-cache-stale');
  assert.match(first.answer, /galaxy_cache|api\.json/i);
  assert.match(first.answer, /dependencies map/i);
  const history = [{
    question: 'Failed to resolve the requested dependencies map middleware_automation.keycloak',
    topic: first.topic,
    answer: first.answer
  }];
  const follow = answerQuestion('where is the galaxy api cache', docs, history);
  assert.equal(follow.topic, 'aap-galaxy-api-cache-stale');
  assert.match(follow.answer, /galaxy_cache|api\.json/i);
});

test('project inventory vault error stays off the inventory timeout entry', () => {
  const files = ['scm-inventory-sync-vault.md', 'aap-inventory-timeout.md'];
  const docs = files.map(name => ({
    path: `ado-preflight-ui/docs/troubleshooting/${name}`,
    text: readFileSync(new URL(`../docs/troubleshooting/${name}`, import.meta.url), 'utf8')
  }));
  const result = answerQuestion('ERROR! Attempting to decrypt but no vault secrets found', docs, []);
  assert.equal(result.topic, 'scm-inventory-sync-vault');
  assert.match(result.answer, /ADO-inventory/);
  assert.match(result.answer, /ANSIBLE_VARS_ENABLED/);
  const where = answerQuestion('where do I set ANSIBLE_VARS_ENABLED on ADO-inventory', docs, []);
  assert.equal(where.topic, 'scm-inventory-sync-vault');
  assert.match(where.answer, /Source variables/);
});
test('exact operator error outranks a general README', () => {
  const wait = {
    path: 'ado-preflight-ui/docs/troubleshooting/ocp-wait-operator-namespace.md',
    text: readFileSync(new URL('../docs/troubleshooting/ocp-wait-operator-namespace.md', import.meta.url), 'utf8')
  };
  const readme = { path: 'infra.automation_development_office/roles/ocp_virtualization/README.md', text: 'OpenShift virtualization install notes.' };
  const result = answerQuestion("'AnsibleUnicode' object is not callable", [readme, wait], []);
  assert.equal(result.documents[0].path, wait.path);
  assert.match(result.answer, /namespace/);
});
test('virtualization and GitLab username questions hit troubleshooting entries', () => {
  const files = ['ocp-wait-operator-namespace.md', 'gitlab-saml-username.md'];
  const docs = files.map(name => ({
    path: `ado-preflight-ui/docs/troubleshooting/${name}`,
    text: readFileSync(new URL(`../docs/troubleshooting/${name}`, import.meta.url), 'utf8')
  }));
  const virt = answerQuestion('Why is virtualization failing?', docs, []);
  assert.equal(virt.topic, 'ocp-wait-operator-namespace');
  const git = answerQuestion('Why does GitLab keep asking for a username?', docs, []);
  assert.equal(git.topic, 'gitlab-saml-username');
  const simpler = answerQuestion('Explain that in simpler terms.', docs, [{ topic: git.topic }]);
  assert.match(simpler.answer, /SAML|oauth2/i);
});
test('OpenShift OIDC Keycloak TLS, realm, and client errors hit the same entry', () => {
  const entry = {
    path: 'ado-preflight-ui/docs/troubleshooting/openshift-oidc-keycloak-read.md',
    text: readFileSync(
      new URL('../docs/troubleshooting/openshift-oidc-keycloak-read.md', import.meta.url),
      'utf8'
    )
  };
  const other = {
    path: 'ado-preflight-ui/docs/troubleshooting/gitlab-unused-keycloak-client.md',
    text: readFileSync(
      new URL('../docs/troubleshooting/gitlab-unused-keycloak-client.md', import.meta.url),
      'utf8'
    )
  };
  const docs = [entry, other];
  const tls = answerQuestion('Keycloak TLS certificate verification failed', docs, []);
  assert.equal(tls.topic, 'openshift-oidc-keycloak-read');
  assert.match(tls.answer, /Verify Keycloak TLS certificate/);
  const history = [{ question: 'Keycloak TLS certificate verification failed', topic: tls.topic, answer: tls.answer }];
  const follow = answerQuestion('What about a realm that does not exist?', docs, history);
  assert.equal(follow.topic, 'openshift-oidc-keycloak-read');
  assert.match(follow.answer, /does not create/i);
  const client = answerQuestion("Keycloak client 'OpenshiftDev' not found in realm 'myrealm'", docs, []);
  assert.equal(client.topic, 'openshift-oidc-keycloak-read');
  assert.match(client.answer, /confidential client/);
});
test('bundled Ask finds Could not create user mapping-method entry', () => {
  const result = answerQuestion('Could not create user after Keycloak login', documents, []);
  assert.equal(result.topic, 'openshift-oidc-could-not-create-user');
  const follow = answerQuestion('What mapping method should I use?', documents, [
    { question: 'Could not create user after Keycloak login', topic: result.topic, answer: result.answer }
  ]);
  assert.equal(follow.topic, 'openshift-oidc-could-not-create-user');
  assert.match(follow.answer, /add|claim|htpasswd/i);
});

test('bundled Ask finds Could not create user mapping-method entry', () => {
  const result = answerQuestion('Could not create user after Keycloak login', documents, []);
  assert.equal(result.topic, 'openshift-oidc-could-not-create-user');
  const follow = answerQuestion('What mapping method should I use?', documents, [
    { question: 'Could not create user after Keycloak login', topic: result.topic, answer: result.answer }
  ]);
  assert.equal(follow.topic, 'openshift-oidc-could-not-create-user');
  assert.match(follow.answer, /add|claim|htpasswd/i);
});

test('bundled Ask finds RHBK OAuth inherit and checkbox-gated fields', () => {
  const result = answerQuestion('oauth hostname inherited from rhbk', documents, []);
  assert.equal(result.topic, 'rhbk-oauth-inherit-fields');
  const follow = answerQuestion('What about leftover oauth hostname', documents, [
    { question: 'oauth hostname inherited from rhbk', topic: result.topic, answer: result.answer }
  ]);
  assert.equal(follow.topic, 'rhbk-oauth-inherit-fields');
  assert.match(follow.answer, /leftover|inherit|Existing Keycloak connection/i);
});

test('bundled Ask finds RHBK client-only extra playbook entry', () => {
  const result = answerQuestion('I selected only Client and it created all these playbooks', documents, []);
  assert.equal(result.topic, 'rhbk-client-only-playbooks');
  const follow = answerQuestion('What about the login events exporter?', documents, [
    { question: 'I selected only Client and it created all these playbooks', topic: result.topic, answer: result.answer }
  ]);
  assert.equal(follow.topic, 'rhbk-client-only-playbooks');
  assert.match(follow.answer, /optional monitoring|login\/logout|Uncheck if you do not need/i);
});
test('Grafana absent Terminating namespace hits grafana-absent-namespace-stuck', () => {
  const entry = {
    path: 'ado-preflight-ui/docs/troubleshooting/grafana-absent-namespace-stuck.md',
    text: readFileSync(
      new URL('../docs/troubleshooting/grafana-absent-namespace-stuck.md', import.meta.url),
      'utf8'
    )
  };
  const other = {
    path: 'ado-preflight-ui/docs/troubleshooting/ocp-namespace-csv-cleanup.md',
    text: readFileSync(
      new URL('../docs/troubleshooting/ocp-namespace-csv-cleanup.md', import.meta.url),
      'utf8'
    )
  };
  const docs = [entry, other];
  const result = answerQuestion(
    'Namespace grafana is still present after state=absent',
    docs,
    []
  );
  assert.equal(result.topic, 'grafana-absent-namespace-stuck');
  assert.match(result.answer, /then deletes the namespace/i);
  const follow = answerQuestion('How do I verify it?', docs, [
    {
      question: 'Namespace grafana is still present after state=absent',
      topic: result.topic,
      answer: result.answer
    }
  ]);
  assert.equal(follow.topic, 'grafana-absent-namespace-stuck');
  assert.match(follow.answer, /Remove Grafana instance/);
});

test('bundled Ask finds Grafana absent Terminating namespace', () => {
  const result = answerQuestion('Namespace grafana is still present after state=absent', documents, []);
  assert.equal(result.topic, 'grafana-absent-namespace-stuck');
  const follow = answerQuestion('How do I verify it?', documents, [
    {
      question: 'Namespace grafana is still present after state=absent',
      topic: result.topic,
      answer: result.answer
    }
  ]);
  assert.equal(follow.topic, 'grafana-absent-namespace-stuck');
  assert.match(follow.answer, /Remove Grafana instance/);
});

test('bundled Ask finds Grafana generate credential gate on vars_grafana.yml', () => {
  const result = answerQuestion(
    'Grafana generate credential gate vars_grafana.yml jwt bearer_token',
    documents,
    []
  );
  assert.equal(result.topic, 'grafana-vars-plaintext-secrets');
  const follow = answerQuestion('How do I verify it?', documents, [
    {
      question: 'Grafana generate credential gate vars_grafana.yml jwt bearer_token',
      topic: result.topic,
      answer: result.answer
    }
  ]);
  assert.equal(follow.topic, 'grafana-vars-plaintext-secrets');
  assert.match(follow.answer, /credential gate accepts|vault references only/i);
});

test('bundled Ask finds Grafana OIDC leftover issuer inherit', () => {
  const result = answerQuestion('leftover grafana issuer from another keycloak', documents, []);
  assert.equal(result.topic, 'grafana-oidc-inherit-fields');
  const follow = answerQuestion('How do I verify it?', documents, [
    { question: 'leftover grafana issuer from another keycloak', topic: result.topic, answer: result.answer }
  ]);
  assert.equal(follow.topic, 'grafana-oidc-inherit-fields');
  assert.match(follow.answer, /oidc.issuer|Inherited from (saved )?RHBK/i);
});

test('Grafana duplicate execution and datasource 503 hits grafana-execution-scope-and-datasource-503', () => {
  const result = answerQuestion(
    'Grafana API answered with HTTP 503 for url /api/user/using/1',
    documents,
    []
  );
  assert.equal(result.topic, 'grafana-execution-scope-and-datasource-503');
  const follow = answerQuestion('How do I verify it?', documents, [
    {
      question: 'Grafana API answered with HTTP 503 for url /api/user/using/1',
      topic: result.topic,
      answer: result.answer
    }
  ]);
  assert.equal(follow.topic, 'grafana-execution-scope-and-datasource-503');
});

test('Grafana emptyDir PVC persistence hits grafana-persistent-storage', () => {
  const result = answerQuestion(
    'Grafana PVC grafana-pvc is Bound but grafana-data is emptyDir and dashboards disappeared',
    documents,
    []
  );
  assert.equal(result.topic, 'grafana-persistent-storage');
  const follow = answerQuestion('How do I verify it?', documents, [
    {
      question: 'Grafana PVC grafana-pvc is Bound but grafana-data is emptyDir and dashboards disappeared',
      topic: result.topic,
      answer: result.answer
    }
  ]);
  assert.equal(follow.topic, 'grafana-persistent-storage');
  assert.match(follow.answer, /grafana-data|grafana-pvc|emptyDir/i);
});

test('Grafana leftover issuer and different-Keycloak questions hit grafana inherit', () => {
  const entry = {
    path: 'ado-preflight-ui/docs/troubleshooting/grafana-oidc-inherit-fields.md',
    text: readFileSync(
      new URL('../docs/troubleshooting/grafana-oidc-inherit-fields.md', import.meta.url),
      'utf8'
    )
  };
  const other = {
    path: 'ado-preflight-ui/docs/troubleshooting/rhbk-oauth-inherit-fields.md',
    text: readFileSync(
      new URL('../docs/troubleshooting/rhbk-oauth-inherit-fields.md', import.meta.url),
      'utf8'
    )
  };
  const docs = [entry, other];
  const result = answerQuestion('leftover grafana issuer from another keycloak', docs, []);
  assert.equal(result.topic, 'grafana-oidc-inherit-fields');
  assert.match(result.answer, /Inherited from (saved )?RHBK/);
  const follow = answerQuestion('How do I verify it?', docs, [
    { question: 'leftover grafana issuer from another keycloak', topic: result.topic, answer: result.answer }
  ]);
  assert.equal(follow.topic, 'grafana-oidc-inherit-fields');
  assert.match(follow.answer, /oidc.issuer/);
});

test('bundled Ask finds OpenShift OIDC TLS, realm, and missing-client entries', () => {
  const tls = answerQuestion('Keycloak TLS certificate verification failed', documents, []);
  assert.equal(tls.topic, 'openshift-oidc-keycloak-read');
  const follow = answerQuestion('What about a realm that does not exist?', documents, [
    { question: 'Keycloak TLS certificate verification failed', topic: tls.topic, answer: tls.answer }
  ]);
  assert.equal(follow.topic, 'openshift-oidc-keycloak-read');
  assert.match(follow.answer, /does not create/i);
  const missingClient = answerQuestion("client didn't exist in myrealm", documents, []);
  assert.equal(missingClient.topic, 'openshift-oidc-keycloak-read');
  assert.match(missingClient.answer, /does not create/i);
});

test('MinIO OIDC Keycloak client failure hits troubleshooting guide', () => {
  const entry = {
    path: 'ado-preflight-ui/docs/troubleshooting/minio-oidc-keycloak-client.md',
    text: readFileSync(
      new URL('../docs/troubleshooting/minio-oidc-keycloak-client.md', import.meta.url),
      'utf8'
    )
  };
  const audit = {
    path: 'ado-preflight-ui/docs/troubleshooting/ansible-no-log-overrides.md',
    text: readFileSync(
      new URL('../docs/troubleshooting/ansible-no-log-overrides.md', import.meta.url),
      'utf8'
    )
  };
  const docs = [entry, audit];
  const first = answerQuestion(
    'MinIO OIDC failed at rhbk_client Create or update Keycloak client censored no_log exit code 2',
    docs,
    []
  );
  assert.equal(first.topic, 'minio-oidc-keycloak-client');
  assert.match(first.answer, /rhbk_no_log=false/);
  assert.match(first.answer, /does \*\*not\*\* override|does not override|Do \*\*not\*\* use a generic/i);
  assert.match(first.answer, /minio_keycloak_realm|vars_minio|group_vars/i);
  assert.match(first.answer, /sensitive|secret|password|production|Controllers/i);
  const history = [{
    question: 'MinIO OIDC failed at rhbk_client Create or update Keycloak client',
    topic: first.topic,
    answer: first.answer
  }];
  const follow = answerQuestion('How do I disable no_log for rhbk_client?', docs, history);
  assert.match(follow.answer, /rhbk_no_log=false/);
  assert.match(follow.answer, /generic|does not override|Do \*\*not\*\* use/i);
});

test('no_log audit documents confirmed overrides and hardcoded roles', () => {
  const audit = {
    path: 'ado-preflight-ui/docs/troubleshooting/ansible-no-log-overrides.md',
    text: readFileSync(
      new URL('../docs/troubleshooting/ansible-no-log-overrides.md', import.meta.url),
      'utf8'
    )
  };
  const result = answerQuestion(
    'Which ADO roles support debug logging no_log override rhbk_no_log?',
    [audit],
    []
  );
  assert.equal(result.topic, 'ansible-no-log-overrides');
  assert.match(result.answer, /rhbk_no_log/);
  assert.match(result.answer, /Hardcoded|no override/i);
  assert.doesNotMatch(result.answer, /quay_oidc_enabled/);
  assert.match(result.answer, /ado_debug_secrets.*not.*implemented|not implemented/i);
});

test('bundled Ask finds MinIO OIDC and no_log audit guides', () => {
  const minio = answerQuestion(
    'Why does MinIO OIDC fail at Create or update Keycloak client with censored output?',
    documents,
    []
  );
  assert.equal(minio.topic, 'minio-oidc-keycloak-client');
  assert.match(minio.answer, /rhbk_no_log=false/);
  assert.match(minio.answer, /generic|does \*\*not\*\* override|does not override/i);
  const nolog = answerQuestion('Which ADO roles support debug logging no_log override?', documents, []);
  assert.equal(nolog.topic, 'ansible-no-log-overrides');
  assert.match(nolog.answer, /rhbk_no_log/);
  assert.match(nolog.answer, /Hardcoded|no override|not implemented/i);
});

test('a missing bundle is not reported as a search miss', () => {
  const result = answerQuestion('inventory timeout', null, []);
  assert.equal(result.kind, 'unavailable');
  assert.match(result.answer, /not a search miss/);
});
test('NFS CSI questions are answered from the Storage class component page and cite the role README', () => {
  for (const q of ['how do I install NFS CSI', 'nfs storage class', 'example-nfs StorageClass']) {
    const result = answerQuestion(q, documents);
    assert.ok(result.documents.length, `expected docs for: ${q}`);
    assert.equal(result.documents[0].path, 'ado-preflight-ui/docs/components/storage_class.md');
    assert.ok(result.documents[0].section, `citation should name a section for: ${q}`);
    assert.ok(
      result.documents.some(doc => doc.path === 'infra.automation_development_office/roles/ocp_nfs_storage/README.md'),
      `role README should be cited for: ${q}`
    );
    // No stale old-UI navigation text.
    assert.doesNotMatch(result.answer, /OpenShift Options|NFS CSI tab|Core Environment/);
  }
  const role = answerQuestion('infra.automation_development_office.ocp_nfs_storage', documents);
  assert.equal(role.documents[0].path, 'infra.automation_development_office/roles/ocp_nfs_storage/README.md');
});
