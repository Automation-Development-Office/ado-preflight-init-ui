/**
 * Kubeconfig inspect + SA TokenRequest generation (security corrections).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { inspectKubeconfig, kubeconfigMatchesApiHost } from '../src/openshiftKubeconfigParse.mjs';
import {
  generateOpenShiftSaToken,
  previewOpenShiftSaTokenPlan,
  buildReviewedTarget,
  classifyRbacPlan,
  DEFAULT_SA_NAME,
  DEFAULT_SA_NAMESPACE,
  DEFAULT_CLUSTER_ROLE,
  bindingName
} from '../src/openshiftSaTokenGenerate.mjs';
import { OPENSHIFT_TOKEN_HELP, OPENSHIFT_TOKEN_HELP_DURATION } from '../src/openshiftTokenHelp.mjs';
import { ERROR_KIND, decodeCertificateAuthorityData } from '../src/ocpApiTransport.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURES = path.join(ROOT, 'tests/fixtures');
const OPENSHIFT_INSTALLER_FIXTURE = fs.readFileSync(
  path.join(FIXTURES, 'openshift-installer-kubeconfig.yaml'),
  'utf8'
);
const NAME_FIRST_FIXTURE = fs.readFileSync(
  path.join(FIXTURES, 'kubeconfig-name-first.yaml'),
  'utf8'
);

const SAMPLE_KUBECONFIG = `apiVersion: v1
kind: Config
current-context: admin
contexts:
- name: admin
  context:
    cluster: lab
    user: admin
clusters:
- name: lab
  cluster:
    server: https://api.ocp-dev.dev.example.com:6443
    insecure-skip-tls-verify: true
users:
- name: admin
  user:
    token: sha256~FAKECANARYOPENSHIFTTOKENFORUITESTONLY012345
`;

const FAKE_CA_PEM = `-----BEGIN CERTIFICATE-----
MIIBkTCB+wIJAKHBfexample0000000000000000000000000000000000000000
-----END CERTIFICATE-----`;

function sampleWithCa() {
  return SAMPLE_KUBECONFIG
    .replace('insecure-skip-tls-verify: true', `certificate-authority-data: ${Buffer.from(FAKE_CA_PEM).toString('base64')}`);
}

function reviewedFor(overrides = {}) {
  return buildReviewedTarget({
    apiHost: 'https://api.ocp-dev.dev.example.com:6443',
    contextName: 'admin',
    namespace: DEFAULT_SA_NAMESPACE,
    serviceAccount: DEFAULT_SA_NAME,
    clusterRole: DEFAULT_CLUSTER_ROLE,
    durationSeconds: 8 * 60 * 60,
    skipTls: true,
    confirmClusterRole: true,
    ...overrides
  });
}

function missingGetTransport(posts = []) {
  return {
    get: async (apiPath) => {
      if (apiPath === `/api/v1/namespaces/${DEFAULT_SA_NAMESPACE}`) {
        return { ok: true, body: { metadata: { name: DEFAULT_SA_NAMESPACE } } };
      }
      if (apiPath.includes('/serviceaccounts/')) {
        return { ok: false, kind: ERROR_KIND.NOT_FOUND, status: 404 };
      }
      if (apiPath.includes('/clusterrolebindings/')) {
        return { ok: false, kind: ERROR_KIND.NOT_FOUND, status: 404 };
      }
      return { ok: false, kind: ERROR_KIND.NOT_FOUND, status: 404 };
    },
    post: async (apiPath, body) => {
      posts.push({ apiPath, body });
      if (apiPath.endsWith('/serviceaccounts')) {
        return { ok: true, body: { metadata: { name: DEFAULT_SA_NAME } } };
      }
      if (apiPath.endsWith('/clusterrolebindings')) {
        return { ok: true, body: { metadata: { name: bindingName(DEFAULT_SA_NAME, DEFAULT_CLUSTER_ROLE) } } };
      }
      if (apiPath.endsWith('/token')) {
        return {
          ok: true,
          body: {
            status: {
              token: 'sha256~GENERATEDFAKETOKENFORUNITTESTONLY999',
              expirationTimestamp: '2099-01-01T00:00:00Z'
            }
          }
        };
      }
      return { ok: false, kind: ERROR_KIND.SERVER, status: 500 };
    }
  };
}

test('inspectKubeconfig accepts embedded token and lists context', () => {
  const result = inspectKubeconfig(SAMPLE_KUBECONFIG);
  assert.equal(result.ok, true);
  assert.equal(result.contextName, 'admin');
  assert.equal(result.insecureSkipTlsSuggested, true);
  assert.equal(result.certificateAuthorityData, '');
});

test('OpenShift installer-style kubeconfig (name sibling after nested maps) inspects cleanly', () => {
  // Matches oc/installer layout: "- cluster:" / "- context:" then sibling "name:".
  assert.doesNotMatch(OPENSHIFT_INSTALLER_FIXTURE, /ocp-dev/);
  const result = inspectKubeconfig(OPENSHIFT_INSTALLER_FIXTURE);
  assert.equal(result.ok, true, result.error || result.code);
  assert.equal(result.contextName, 'admin');
  assert.deepEqual(result.contexts, ['admin']);
  assert.equal(result.clusterName, 'example-test');
  assert.equal(result.userName, 'admin');
  assert.equal(result.server, 'https://api.example.test:6443');
  assert.equal(result.credentials.type, 'client-cert');
  assert.ok(result.certificateAuthorityData);
  assert.equal(result.insecureSkipTlsSuggested, false);
});

test('name-first kubeconfig fixture still inspects', () => {
  const result = inspectKubeconfig(NAME_FIRST_FIXTURE);
  assert.equal(result.ok, true, result.error || result.code);
  assert.equal(result.contextName, 'admin');
  assert.equal(result.credentials.type, 'token');
  assert.equal(result.insecureSkipTlsSuggested, true);
});

test('parser uses js-yaml (not a custom indent stack)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/openshiftKubeconfigParse.mjs'), 'utf8');
  assert.match(src, /from 'js-yaml'|from "js-yaml"/);
  assert.doesNotMatch(src, /function parseSimpleYaml/);
  assert.match(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'), /"js-yaml"/);
});

test('inspectKubeconfig rejects exec plugin and external CA file refs', () => {
  const execRaw = SAMPLE_KUBECONFIG.replace(
    'token: sha256~FAKECANARYOPENSHIFTTOKENFORUITESTONLY012345',
    `exec:
      apiVersion: client.authentication.k8s.io/v1
      command: oc`
  );
  assert.equal(inspectKubeconfig(execRaw).code, 'unsafe-auth');

  const caFile = SAMPLE_KUBECONFIG.replace(
    'insecure-skip-tls-verify: true',
    'certificate-authority: /etc/kubernetes/ca.crt'
  );
  assert.equal(inspectKubeconfig(caFile).code, 'unsafe-ca');
});

test('inspectKubeconfig returns embedded CA data without applying insecure skip automatically', () => {
  const result = inspectKubeconfig(sampleWithCa());
  assert.equal(result.ok, true);
  assert.equal(result.insecureSkipTlsSuggested, false);
  assert.ok(result.certificateAuthorityData);
  assert.ok(decodeCertificateAuthorityData(result.certificateAuthorityData));
});

test('kubeconfigMatchesApiHost normalizes hosts', () => {
  const normalize = (h) => String(h || '').replace(/\/+$/, '').toLowerCase();
  assert.equal(
    kubeconfigMatchesApiHost(
      'https://api.ocp-dev.dev.example.com:6443/',
      'https://api.ocp-dev.dev.example.com:6443',
      normalize
    ).ok,
    true
  );
});

test('generate requires confirmations, reviewed target, and insecure TLS approval', async () => {
  const noMutations = await generateOpenShiftSaToken({
    kubeconfig: SAMPLE_KUBECONFIG,
    apiHost: 'https://api.ocp-dev.dev.example.com:6443',
    confirmMutations: false,
    confirmClusterRole: true,
    confirmInsecureTls: true,
    skipTls: true,
    reviewed: reviewedFor(),
    requireReviewed: true
  });
  assert.equal(noMutations.code, 'confirmation-required');

  const noRole = await generateOpenShiftSaToken({
    kubeconfig: SAMPLE_KUBECONFIG,
    apiHost: 'https://api.ocp-dev.dev.example.com:6443',
    confirmMutations: true,
    confirmClusterRole: false,
    confirmInsecureTls: true,
    skipTls: true,
    reviewed: reviewedFor({ confirmClusterRole: false }),
    requireReviewed: true
  });
  assert.equal(noRole.code, 'privilege-confirmation-required');

  const noInsecure = await generateOpenShiftSaToken({
    kubeconfig: SAMPLE_KUBECONFIG,
    apiHost: 'https://api.ocp-dev.dev.example.com:6443',
    confirmMutations: true,
    confirmClusterRole: true,
    confirmInsecureTls: false,
    skipTls: true,
    reviewed: reviewedFor(),
    requireReviewed: false
  });
  assert.equal(noInsecure.code, 'insecure-tls-confirmation-required');

  const mismatch = await generateOpenShiftSaToken({
    kubeconfig: SAMPLE_KUBECONFIG,
    apiHost: 'https://api.ocp-dev.dev.example.com:6443',
    confirmMutations: true,
    confirmClusterRole: true,
    confirmInsecureTls: true,
    skipTls: true,
    reviewed: reviewedFor({ namespace: 'other-ns' }),
    requireReviewed: true,
    createTransport: () => missingGetTransport()
  });
  assert.equal(mismatch.code, 'review-mismatch');
});

test('generateOpenShiftSaToken creates SA + binding + TokenRequest via transport', async () => {
  const posts = [];
  const result = await generateOpenShiftSaToken({
    kubeconfig: SAMPLE_KUBECONFIG,
    apiHost: 'https://api.ocp-dev.dev.example.com:6443',
    confirmMutations: true,
    confirmClusterRole: true,
    confirmInsecureTls: true,
    skipTls: true,
    duration: '8h',
    reviewed: reviewedFor(),
    createTransport: () => missingGetTransport(posts)
  });

  assert.equal(result.ok, true);
  assert.equal(result.token, 'sha256~GENERATEDFAKETOKENFORUNITTESTONLY999');
  assert.equal(result.created.sa, true);
  assert.equal(result.created.binding, true);
  assert.doesNotMatch(JSON.stringify(result), /FAKECANARY/);
});

test('partial token failure reports resources already created', async () => {
  const transport = {
    get: missingGetTransport().get,
    post: async (apiPath) => {
      if (apiPath.endsWith('/serviceaccounts')) return { ok: true, body: {} };
      if (apiPath.endsWith('/clusterrolebindings')) return { ok: true, body: {} };
      if (apiPath.endsWith('/token')) {
        return { ok: false, kind: ERROR_KIND.FORBIDDEN, status: 403 };
      }
      return { ok: false, kind: ERROR_KIND.SERVER, status: 500 };
    }
  };
  const result = await generateOpenShiftSaToken({
    kubeconfig: SAMPLE_KUBECONFIG,
    apiHost: 'https://api.ocp-dev.dev.example.com:6443',
    confirmMutations: true,
    confirmClusterRole: true,
    confirmInsecureTls: true,
    skipTls: true,
    reviewed: reviewedFor(),
    createTransport: () => transport
  });
  assert.equal(result.ok, false);
  assert.equal(result.failedStage, 'token');
  assert.equal(result.created.sa, true);
  assert.equal(result.created.binding, true);
});

test('divergent existing ClusterRoleBinding stops before mutation', async () => {
  const posts = [];
  const transport = {
    get: async (apiPath) => {
      if (apiPath.includes('/namespaces/') && !apiPath.includes('serviceaccounts')) {
        return { ok: true, body: {} };
      }
      if (apiPath.includes('/serviceaccounts/')) {
        return { ok: true, body: { metadata: { name: DEFAULT_SA_NAME } } };
      }
      if (apiPath.includes('/clusterrolebindings/')) {
        return {
          ok: true,
          body: {
            roleRef: { kind: 'ClusterRole', name: 'view', apiGroup: 'rbac.authorization.k8s.io' },
            subjects: [{ kind: 'ServiceAccount', name: DEFAULT_SA_NAME, namespace: DEFAULT_SA_NAMESPACE }]
          }
        };
      }
      return { ok: false, kind: ERROR_KIND.NOT_FOUND, status: 404 };
    },
    post: async (apiPath, body) => {
      posts.push({ apiPath, body });
      return { ok: true, body: {} };
    }
  };
  const result = await generateOpenShiftSaToken({
    kubeconfig: SAMPLE_KUBECONFIG,
    apiHost: 'https://api.ocp-dev.dev.example.com:6443',
    confirmMutations: true,
    confirmClusterRole: true,
    confirmInsecureTls: true,
    skipTls: true,
    reviewed: reviewedFor(),
    createTransport: () => transport
  });
  assert.equal(result.code, 'binding-conflict');
  assert.equal(result.created.sa, false);
  assert.equal(result.created.binding, false);
  assert.equal(posts.length, 0);
});

test('classifyRbacPlan detects wrong subjects as conflict', () => {
  const plan = classifyRbacPlan({
    saGet: { ok: true },
    crbGet: {
      ok: true,
      body: {
        roleRef: { kind: 'ClusterRole', name: DEFAULT_CLUSTER_ROLE, apiGroup: 'rbac.authorization.k8s.io' },
        subjects: [{ kind: 'ServiceAccount', name: 'other', namespace: DEFAULT_SA_NAMESPACE }]
      }
    },
    saName: DEFAULT_SA_NAME,
    namespace: DEFAULT_SA_NAMESPACE,
    clusterRole: DEFAULT_CLUSTER_ROLE,
    crbName: bindingName(DEFAULT_SA_NAME, DEFAULT_CLUSTER_ROLE)
  });
  assert.equal(plan.code, 'binding-conflict');
});

test('invalid CA data is rejected when TLS verification is required', async () => {
  const raw = SAMPLE_KUBECONFIG.replace(
    'insecure-skip-tls-verify: true',
    'certificate-authority-data: bm90LWEtY2VydA=='
  );
  const result = await generateOpenShiftSaToken({
    kubeconfig: raw,
    apiHost: 'https://api.ocp-dev.dev.example.com:6443',
    confirmMutations: true,
    confirmClusterRole: true,
    confirmInsecureTls: false,
    skipTls: false,
    reviewed: reviewedFor({ skipTls: false }),
    requireReviewed: false,
    createTransport: () => missingGetTransport()
  });
  assert.equal(result.code, 'invalid-ca');
});

test('preview plans create actions without posting', async () => {
  const posts = [];
  const result = await previewOpenShiftSaTokenPlan({
    kubeconfig: SAMPLE_KUBECONFIG,
    apiHost: 'https://api.ocp-dev.dev.example.com:6443',
    confirmClusterRole: true,
    confirmInsecureTls: true,
    skipTls: true,
    createTransport: () => missingGetTransport(posts)
  });
  assert.equal(result.ok, true);
  assert.equal(result.plan.serviceAccount, 'create');
  assert.equal(result.plan.clusterRoleBinding, 'create');
  assert.equal(posts.length, 0);
  assert.equal(result.reviewed.apiHost, 'https://api.ocp-dev.dev.example.com:6443');
});

test('token help uses 8h; App keeps generated token masked', () => {
  assert.equal(OPENSHIFT_TOKEN_HELP_DURATION, '8h');
  assert.doesNotMatch(OPENSHIFT_TOKEN_HELP.commands, /876000/);
  const app = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
  assert.match(app, /setShowOpenShiftToken\(false\)/);
  assert.doesNotMatch(app, /setShowOpenShiftToken\(true\)/);
  const modal = fs.readFileSync(path.join(ROOT, 'src/OpenShiftGenerateTokenModal.jsx'), 'utf8');
  assert.match(modal, /disposeKubeconfig/);
  assert.match(modal, /ocp-generate-token-review/);
  assert.match(modal, /Confirm and generate token/);
  assert.match(modal, /value: '7d'/);
  assert.match(modal, /value: '30d'/);
  assert.match(modal, /useState\('8h'\)/);
  const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  assert.match(server, /\/api\/openshift\/generate-sa-token\/preview/);
  assert.match(server, /sanitizeCreated/);
});

test('file input has no accept and does not use showOpenFilePicker', () => {
  // Content validation only — filename is irrelevant.
  const result = inspectKubeconfig(SAMPLE_KUBECONFIG);
  assert.equal(result.ok, true);

  const modal = fs.readFileSync(path.join(ROOT, 'src/OpenShiftGenerateTokenModal.jsx'), 'utf8');
  assert.doesNotMatch(modal, /showOpenFilePicker/);
  assert.doesNotMatch(modal, /FileUpload/);
  assert.match(modal, /Browse files/);
  assert.match(modal, /fileRef\.current\?\.click\(\)/);
  const input = modal.match(/<input\b[^>]*data-testid="ocp-generate-token-file"[^>]*>/);
  assert.ok(input, 'file input present');
  assert.match(input[0], /type="file"/);
  assert.doesNotMatch(input[0], /\baccept=/);
});
