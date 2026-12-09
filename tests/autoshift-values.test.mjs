import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  AUTOSHIFT_SCHEMA,
  AUTOSHIFT_SCHEMA_REVISION,
  validateClusterValuesDocument,
  validateGlobalValuesDocument
} from '../src/autoshiftSchema.mjs';
import {
  GENERATION_STATEMENT,
  generateAutoshiftValues,
  parseLabelLines,
  scanForSecrets
} from '../src/autoshiftValues.mjs';
import { buildInstallPreviews } from '../src/autoshiftPreview.mjs';
import { toYamlText } from '../src/yamlEmit.mjs';
import {
  disconnectedState,
  applyInstallMethod,
  installMethodRecapLines,
  resolveValuesRepo,
  validateInstallMethod
} from '../src/openshiftInstallMethods.mjs';
import { buildOperationRecap, operationReviewCanContinue } from '../src/quickOperationRecap.mjs';

const PULL_SECRET = '{"auths":{"registry.example.com":{"auth":"c2VjcmV0LXB1bGwtdmFsdWU="}}}';
const PRIVATE_BEGIN = '-----BEGIN ' + 'OPENSSH PRIVATE KEY-----';
const PUBLIC_KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleExampleExampleExampleExample user@example';

function node(index, role = 'master') {
  return {
    hostname: `ocp-${role[0]}${index}`,
    role,
    macAddress: `aa:bb:cc:dd:ee:0${index}`,
    interfaceName: 'eno1',
    networkMode: 'static',
    ipAddress: `10.0.0.1${index}`,
    prefixLength: 24,
    gateway: '10.0.0.1',
    dnsServers: '10.0.0.53',
    bmcIP: `192.168.1.1${index}`,
    diskDevice: '/dev/sda'
  };
}

function source(method, { agent = {}, autoshift = {}, extra = {} } = {}) {
  return {
    deployment_mode: 'disconnected',
    aap: { git_url: 'https://git.example.com/bootstrap.git' },
    openshift: {
      api_host: 'https://api.hub.example.com:6443',
      token: 'sha256~platform-token-value',
      agent_installer: {
        install_method: method,
        cluster_name: 'edge-1',
        base_domain: 'example.com',
        openshift_version: method === 'autoshift' ? '4.20' : '4.20.8',
        machine_network_cidr: '10.0.0.0/24',
        cluster_network_cidr: '10.128.0.0/14',
        cluster_network_host_prefix: 23,
        service_network_cidr: '172.30.0.0/16',
        api_vip: '10.0.0.2',
        ingress_vip: '10.0.0.3',
        pull_secret: PULL_SECRET,
        ssh_public_key: PUBLIC_KEY,
        ntp_sources: '10.0.0.1',
        disconnected_registry: [
          'quay.io/openshift-release-dev/ocp-release: registry.example.com:5000/openshift/release-images',
          'quay.io/openshift-release-dev/ocp-v4.0-art-dev: registry.example.com:5000/openshift/release'
        ].join('\n'),
        nodes: [node(1), node(2), node(3)],
        autoshift: {
          git_repo_url: 'https://git.example.com/autoshiftv2.git',
          values_repo_url: 'https://git.example.com/site-config.git',
          openshift_patch_version: '4.20.8',
          profile: 'managed-disconnected',
          mirror_ca_ref_name: 'site-mirror-ca',
          labels: 'cloudnative-pg: true\ncloudnative-pg-subscription-name: cloudnative-pg\ncloudnative-pg-channel: stable-v1.26',
          ...autoshift
        },
        ...agent
      }
    },
    ...extra
  };
}

const fileMap = (result) => Object.fromEntries(result.files.map((file) => [file.path, file.content]));

// ---- schema ---------------------------------------------------------------------------

test('the schema is pinned to one reviewed upstream commit', () => {
  assert.match(AUTOSHIFT_SCHEMA_REVISION.commit, /^[0-9a-f]{40}$/);
  assert.equal(AUTOSHIFT_SCHEMA_REVISION.repository, 'https://github.com/auto-shift/autoshiftv2.git');
});

test('the schema key lists still match the upstream templates when a checkout is present', (t) => {
  const root = process.env.AUTOSHIFT_SRC || '/tmp/autoshift-src/autoshiftv2';
  const file = `${root}/autoshift/templates/_validate-cluster-install.tpl`;
  if (!fs.existsSync(file)) {
    t.skip(`No AutoShift checkout at ${root}. Set AUTOSHIFT_SRC to compare against upstream.`);
    return;
  }
  const upstream = fs.readFileSync(file, 'utf8');
  for (const key of AUTOSHIFT_SCHEMA.clusterInstall) {
    assert.ok(upstream.includes(`"${key}"`) || upstream.includes(`'${key}'`), `upstream no longer lists clusterInstall.${key}`);
  }
});

test('the validator rejects a key AutoShift does not define', () => {
  const doc = { clusters: { c1: { config: { clusterSet: 'managed', clusterInstall: { createCluster: 'false', inventedKey: 'x' } } } } };
  const result = validateClusterValuesDocument(doc);
  assert.equal(result.ok, false);
  assert.ok(result.issues.some((issue) => /inventedKey/.test(issue.message)));
});

test('the validator rejects an unknown top-level cluster key and a bad global key', () => {
  assert.equal(validateClusterValuesDocument({ clusters: { c1: { bogus: {} } } }).ok, false);
  assert.equal(validateGlobalValuesDocument({ notAChartKey: true }).ok, false);
  assert.equal(validateGlobalValuesDocument({ gitopsNamespace: 'openshift-gitops' }).ok, true);
});

// ---- generation -----------------------------------------------------------------------

test('Agent-Based Installer produces no AutoShift values', () => {
  const result = generateAutoshiftValues(source('agent'));
  assert.equal(result.applicable, false);
  assert.deepEqual(result.files, []);
});

test('Option B writes only what an existing managed cluster needs', () => {
  const result = generateAutoshiftValues(source('agent_autoshift'));
  assert.equal(result.ok, true, result.errors.join('; '));
  const files = fileMap(result);
  assert.ok(files['global.yaml']);
  const cluster = files['clusters/edge-1.yaml'];
  assert.match(cluster, /clusterSet: managed/);
  assert.match(cluster, /already be imported into ACM/);
  assert.doesNotMatch(cluster, /clusterInstall:/);
  assert.doesNotMatch(cluster, /hosts:/);
  assert.match(cluster, /cloudnative-pg-channel: stable-v1\.26/);
  assert.equal(result.execution.published, false);
  assert.equal(result.execution.applied, false);
});

test('Option C adds networking, hosts and an inert clusterInstall', () => {
  const result = generateAutoshiftValues(source('autoshift'));
  assert.equal(result.ok, true, result.errors.join('; '));
  const cluster = fileMap(result)['clusters/edge-1.yaml'];
  assert.match(cluster, /createCluster: 'false'/);
  assert.doesNotMatch(cluster, /createCluster: 'true'/);
  assert.match(cluster, /platform: baremetal/);
  assert.match(cluster, /openshiftVersion: '4\.20\.8'/);
  assert.match(cluster, /controlPlaneAgents: 3/);
  assert.match(cluster, /mastersSchedulable: true/);
  assert.match(cluster, /pullSecretRef:/);
  assert.match(cluster, /bmcCredentialRef:/);
  assert.match(cluster, /bmcIP: '192\.168\.1\.11'/);
});

test('every generated file passes the pinned schema check', () => {
  for (const method of ['agent_autoshift', 'autoshift']) {
    const result = generateAutoshiftValues(source(method));
    assert.equal(result.ok, true);
    assert.equal(result.schema.ok, true, JSON.stringify(result.schema.issues));
    assert.equal(result.schema.revision.commit, AUTOSHIFT_SCHEMA_REVISION.commit);
  }
});

test('an HA cluster states workerAgents because the upstream default is 0', () => {
  const result = generateAutoshiftValues(source('autoshift', {
    agent: { nodes: [node(1), node(2), node(3), node(4, 'worker')] }
  }));
  assert.equal(result.ok, true, result.errors.join('; '));
  assert.match(fileMap(result)['clusters/edge-1.yaml'], /workerAgents: 1/);
});

test('constructs the form cannot express are named, not invented', () => {
  const result = generateAutoshiftValues(source('autoshift', {
    agent: { nodes: [{ ...node(1), bondEnabled: true, secondaryInterfaceName: 'eno2' }, node(2), node(3)] }
  }));
  assert.equal(result.ok, false);
  assert.deepEqual(result.files, []);
  assert.ok(result.errors.some((message) => /bond/i.test(message)));
});

test('generation is blocked when the cluster has more than one mirror host', () => {
  const result = generateAutoshiftValues(source('agent_autoshift', {
    agent: {
      disconnected_registry: 'quay.io/a/b: one.example.com/x\nregistry.redhat.io/c/d: two.example.com/y'
    }
  }));
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((message) => /Mirror registry host differs/.test(message)));
});

test('a malformed mirror mapping stops generation with the parser message', () => {
  const result = generateAutoshiftValues(source('agent_autoshift', {
    agent: { disconnected_registry: 'quay.io/a/b' }
  }));
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((message) => /no mirror/.test(message)));
});

test('output is deterministic', () => {
  const first = generateAutoshiftValues(source('autoshift')).files.map((file) => file.content).join('\n--\n');
  const second = generateAutoshiftValues(source('autoshift')).files.map((file) => file.content).join('\n--\n');
  assert.equal(first, second);
});

test('the YAML writer quotes values that would change meaning and refuses multi-line text', () => {
  const text = toYamlText({ a: 'true', b: '10.0.0.1', c: 'plain-word', d: 5 });
  assert.match(text, /a: 'true'/);
  assert.match(text, /b: '10\.0\.0\.1'/);
  assert.match(text, /c: plain-word/);
  assert.match(text, /d: 5/);
  assert.throws(() => toYamlText({ a: 'line one\nline two' }));
});

test('label lines parse and malformed ones are reported', () => {
  const parsed = parseLabelLines('a: true\nnot a label\nb-channel: stable');
  assert.equal(parsed.labels.a, 'true');
  assert.equal(parsed.labels['b-channel'], 'stable');
  assert.equal(parsed.errors.length, 1);
});

// ---- repository -----------------------------------------------------------------------

test('the values repository is separate by default and never silently the Bootstrap repo', () => {
  const src = source('agent_autoshift', { autoshift: { values_repo_url: '' } });
  const repo = resolveValuesRepo(src);
  assert.equal(repo.mode, 'separate');
  assert.equal(repo.url, '');
  assert.equal(repo.inherited, false);
  const result = generateAutoshiftValues(src);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((message) => /values repository/i.test(message)));
});

test('reusing the Step 2 Git repository is explicit and puts files under a folder', () => {
  const src = source('agent_autoshift', { autoshift: { values_repo_mode: 'bootstrap', values_repo_url: '' } });
  const repo = resolveValuesRepo(src);
  assert.equal(repo.mode, 'bootstrap');
  assert.equal(repo.url, 'https://git.example.com/bootstrap.git');
  assert.equal(repo.inherited, true);
  assert.equal(repo.path, 'autoshift');
  const result = generateAutoshiftValues(src);
  assert.equal(result.ok, true, result.errors.join('; '));
  assert.ok(result.files.some((file) => file.path === 'autoshift/global.yaml'));
  assert.ok(result.files.some((file) => file.path === 'autoshift/clusters/edge-1.yaml'));
  const check = validateInstallMethod(src);
  assert.ok(check.warnings.some((message) => /separate repository/i.test(message)));
});

test('a separate repository with a Step 2 URL set does not touch the Step 2 URL', () => {
  const result = generateAutoshiftValues(source('agent_autoshift'));
  assert.equal(result.repo.shared, false);
  assert.equal(result.repo.url, 'https://git.example.com/site-config.git');
  assert.ok(result.files.every((file) => !file.path.startsWith('autoshift/')));
});

test('a values repository URL with credentials is refused', () => {
  const result = generateAutoshiftValues(source('agent_autoshift', {
    autoshift: { values_repo_url: 'https://user:pw@git.example.com/site.git' }
  }));
  assert.equal(result.ok, false);
});

// ---- secrets --------------------------------------------------------------------------

test('no generated file contains the pull secret, tokens or the hub token', () => {
  for (const method of ['agent_autoshift', 'autoshift']) {
    const result = generateAutoshiftValues(source(method));
    assert.equal(result.ok, true);
    for (const file of result.files) {
      assert.doesNotMatch(file.content, /c2VjcmV0LXB1bGwtdmFsdWU=/, file.path);
      assert.doesNotMatch(file.content, /"auths"/, file.path);
      assert.doesNotMatch(file.content, /sha256~platform-token-value/, file.path);
      assert.deepEqual(scanForSecrets(file.content), [], file.path);
    }
  }
});

test('an additional trust bundle is withheld, not copied', () => {
  const result = generateAutoshiftValues(source('autoshift', {
    agent: { additional_trust_bundle: '-----BEGIN CERTIFICATE-----\nMIIBexample\n-----END CERTIFICATE-----' }
  }));
  assert.equal(result.ok, true, result.errors.join('; '));
  for (const file of result.files) assert.doesNotMatch(file.content, /MIIBexample/);
  assert.ok(result.withheld.some((item) => /trust bundle|CA/i.test(item.label)));
});

test('a private key in the SSH field refuses generation and is never echoed', () => {
  const result = generateAutoshiftValues(source('autoshift', {
    agent: { ssh_public_key: `${PRIVATE_BEGIN}\nb3BlbnNzaC1rZXktdjEAAAAA\n-----END OPENSSH PRIVATE KEY-----` }
  }));
  assert.equal(result.ok, false);
  assert.deepEqual(result.files, []);
  assert.doesNotMatch(JSON.stringify(result), /b3BlbnNzaC1rZXktdjEAAAAA/);
});

test('a secret smuggled into a label line refuses the whole generation', () => {
  const result = generateAutoshiftValues(source('agent_autoshift', {
    autoshift: { labels: 'note: ghp_' + 'a'.repeat(36) }
  }));
  assert.equal(result.ok, false);
  assert.deepEqual(result.files, []);
  assert.doesNotMatch(JSON.stringify(result), new RegExp('ghp_' + 'a'.repeat(36)));
});

test('scanForSecrets recognises the common credential shapes', () => {
  assert.ok(scanForSecrets(PRIVATE_BEGIN).length);
  assert.ok(scanForSecrets('{"auths":{"r":{"auth":"abc"}}}').length);
  assert.ok(scanForSecrets('password: hunter2').length);
  assert.ok(scanForSecrets('https://user:pw@git.example.com/x.git').length);
  assert.deepEqual(scanForSecrets('clusterSet: managed'), []);
});

// ---- no execution ---------------------------------------------------------------------

test('the pure modules do no I/O and run nothing', () => {
  for (const name of [
    'autoshiftSchema', 'autoshiftValues', 'airgapAutoshift', 'autoshiftPreview', 'imageContentSources', 'yamlEmit'
  ]) {
    const text = fs.readFileSync(new URL(`../src/${name}.mjs`, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /from ['"](node:)?(fs|child_process|net|http|https|os)['"]/, name);
    assert.doesNotMatch(text, /\bfetch\(|\bexecSync\b|\bspawn\(/, name);
  }
});

test('generation states that nothing was published, applied, imported or mirrored', () => {
  const result = generateAutoshiftValues(source('agent_autoshift'));
  assert.equal(result.execution.generated, true);
  assert.equal(result.execution.published, false);
  assert.equal(result.execution.applied, false);
  assert.equal(result.execution.statement, GENERATION_STATEMENT);
  for (const file of result.files.filter((entry) => entry.path.endsWith('.yaml'))) {
    assert.match(file.content, /Nothing was published/);
  }
  assert.match(fileMap(result)['README.md'], /Generated is not Mirrored/);
});

test('the Argo CD Application is a reference file, not an applied object', () => {
  const result = generateAutoshiftValues(source('agent_autoshift'));
  const app = fileMap(result)['reference/autoshift-application.reference.yaml'];
  assert.match(app, /Reference only\. Not applied/);
  assert.match(app, /ref: siteValues/);
  assert.match(app, /\$siteValues\/clusters\/edge-1\.yaml/);
});

// ---- Connected / Disconnected ---------------------------------------------------------

test('Step 1 is the initial value for the installation checkbox', () => {
  const disconnected = disconnectedState({ deployment_mode: 'disconnected', openshift: { agent_installer: {} } });
  assert.equal(disconnected.value, true);
  assert.equal(disconnected.explicit, false);
  const connected = disconnectedState({ deployment_mode: 'connected', openshift: { agent_installer: {} } });
  assert.equal(connected.value, false);
  assert.equal(connected.explicit, false);
});

test('an explicit installation choice wins and a later Step 1 change does not overwrite it', () => {
  const base = { deployment_mode: 'disconnected', openshift: { agent_installer: {} } };
  const chosen = { ...base, openshift: { agent_installer: applyInstallMethod({}, { disconnected: false }) } };
  assert.equal(disconnectedState(chosen).value, false);
  assert.equal(disconnectedState(chosen).explicit, true);
  assert.equal(disconnectedState(chosen).differsFromStep1, true);
  const later = { ...chosen, deployment_mode: 'connected' };
  assert.equal(disconnectedState(later).value, false);
  assert.equal(disconnectedState(later).explicit, true);
});

test('"Use Step 1" clears the override so the checkbox follows Step 1 again', () => {
  const chosen = applyInstallMethod({}, { disconnected: true });
  const cleared = applyInstallMethod(chosen, { disconnected: null });
  const state = disconnectedState({ deployment_mode: 'connected', openshift: { agent_installer: cleared } });
  assert.equal(state.explicit, false);
  assert.equal(state.value, false);
});

test('saved profiles and imports with no disconnected key follow Step 1', () => {
  const state = disconnectedState({ deployment_mode: 'disconnected', openshift: { agent_installer: { cluster_name: 'old' } } });
  assert.equal(state.explicit, false);
  assert.equal(state.value, true);
  // The wizard always stores deployment_mode; a bare source with none counts as connected.
  const none = disconnectedState({ openshift: { agent_installer: {} } });
  assert.equal(none.step1, 'connected');
  assert.equal(none.explicit, false);
});

test('the default Agent flow only inherits Step 1 and shows no new recap line', () => {
  const src = source('agent', { agent: { disconnected_registry: '' } });
  assert.deepEqual(installMethodRecapLines(src), []);
  const check = validateInstallMethod(src);
  assert.deepEqual(check.errors, []);
});

// ---- previews and Step 5 --------------------------------------------------------------

test('previews are empty for the default Agent flow', () => {
  assert.deepEqual(buildInstallPreviews(source('agent', { agent: { disconnected_registry: '' } })).previews, []);
});

test('Option B previews show values and the airgap mapping, never Mirrored or Ready', () => {
  const { previews } = buildInstallPreviews(source('agent_autoshift'));
  assert.deepEqual(previews.map((item) => item.id), ['autoshift-values', 'airgap-mapping']);
  const values = previews[0];
  assert.match(values.stateLabel, /not published/);
  assert.match(values.claims, /No ACM enrollment and no AutoShift management has happened/);
  const airgap = previews[1];
  assert.equal(airgap.statuses.generated, true);
  assert.equal(airgap.statuses.mirrored, false);
  assert.equal(airgap.statuses.ready, false);
  assert.match(airgap.stateLabel, /not mirrored/);
});

test('Option C previews say provisioning has not started', () => {
  const { previews } = buildInstallPreviews(source('autoshift'));
  assert.match(previews[0].claims, /No provisioning has started/);
});

test('Step 5 carries the previews and keeps Option C blocked', () => {
  const src = source('autoshift');
  const recap = buildOperationRecap('install-openshift', src);
  assert.ok(recap.previews.some((item) => item.id === 'autoshift-values'));
  assert.ok(recap.previews.some((item) => item.id === 'airgap-mapping'));
  assert.equal(operationReviewCanContinue('install-openshift', src, {}), false, 'Option C must stay blocked at Step 5');
  assert.ok(recap.checks.some((check) => check.id === 'install-method' && !check.ok));
});

test('Step 5 for Option B does not claim enrollment or management', () => {
  const recap = buildOperationRecap('install-openshift', source('agent_autoshift'));
  const text = JSON.stringify(recap);
  assert.doesNotMatch(text, /enrolled in ACM|now managed by AutoShift|mirrored successfully|ready to install/i);
  assert.ok(recap.previews.length >= 1);
  assert.match(text, /Nothing is published, applied, imported into ACM, mirrored or installed/);
});

test('a generation failure surfaces as a Step 5 error and a named check', () => {
  const src = source('agent_autoshift', { agent: { disconnected_registry: 'quay.io/a/b' } });
  const recap = buildOperationRecap('install-openshift', src);
  assert.equal(operationReviewCanContinue('install-openshift', src, {}), false);
  assert.ok(recap.checks.some((check) => !check.ok));
  assert.match(JSON.stringify(recap), /no mirror/);
});

test('Agent-Based Installer recap is unchanged when no method or Disconnected choice is made', () => {
  const recap = buildOperationRecap('install-openshift', source('agent', { agent: { disconnected_registry: '' } }));
  assert.deepEqual(recap.previews, []);
  assert.doesNotMatch(JSON.stringify(recap.lines), /AutoShift/);
});
