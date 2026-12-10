import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  AUTOSHIFT_PROVISION_PLATFORMS,
  INSTALL_METHODS_OCP,
  INSTALL_METHOD_AGENT,
  INSTALL_METHOD_AGENT_AUTOSHIFT,
  INSTALL_METHOD_AUTOSHIFT,
  INSTALL_METHOD_AIRGAPPED,
  applyInstallMethod,
  disconnectedState,
  preflightToolsDisconnected,
  installMethodOf,
  installMethodRecapLines,
  isDisconnected,
  normalizeAutoshift,
  resolveAutoshiftHub,
  resolveChartSource,
  resolveValuesRepo,
  urlHasCredentials,
  usesAutoshift,
  validateInstallMethod
} from '../src/openshiftInstallMethods.mjs';
import {
  buildOperationRecap,
  operationReviewCanContinue
} from '../src/quickOperationRecap.mjs';

const SECRET_PULL = '{"auths":{"registry.example.com":{"auth":"c2VjcmV0LXB1bGwtdmFsdWU="}}}';

function nodes(count = 3, { bmc = false } = {}) {
  return Array.from({ length: count }, (_, index) => ({
    id: `n${index}`,
    hostname: `ocp-m${index + 1}`,
    role: 'master',
    macAddress: `00:00:00:00:00:0${index + 1}`,
    interfaceName: 'eno1',
    ...(bmc ? { bmcIP: `192.168.1.1${index}` } : {})
  }));
}

function source(agent = {}, extra = {}) {
  return {
    environment: 'dev',
    domain: 'dev.example.com',
    openshift: {
      api_host: 'https://api.hub.example.com:6443',
      token: 'sha256~platform-token-value',
      agent_installer: {
        cluster_name: 'ocp-dev',
        base_domain: 'dev.example.com',
        openshift_version: '4.20',
        pull_secret: SECRET_PULL,
        ssh_public_key: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExample user@example',
        disconnected_registry: '',
        additional_trust_bundle: '',
        nodes: nodes(),
        ...agent
      }
    },
    aap: { git_url: 'https://git.example.com/site/bootstrap.git' },
    ...extra
  };
}

const goodAutoshift = {
  provision_platform: 'baremetal',
  openshift_patch_version: '4.20.8',
  values_repo_url: 'https://git.example.com/site/autoshift-values.git'
};

test('the four installation methods are offered in a fixed order', () => {
  assert.deepEqual(
    INSTALL_METHODS_OCP.map((method) => method.id),
    [INSTALL_METHOD_AGENT, INSTALL_METHOD_AGENT_AUTOSHIFT, INSTALL_METHOD_AUTOSHIFT, 'airgapped']
  );
  assert.equal(INSTALL_METHODS_OCP[0].title, 'Agent-Based Installer');
  assert.equal(INSTALL_METHODS_OCP[0].needsHub, false);
  assert.equal(INSTALL_METHODS_OCP[1].usesAgentInstaller, true);
  assert.equal(INSTALL_METHODS_OCP[2].usesAgentInstaller, false);
  assert.equal(INSTALL_METHODS_OCP[3].title, 'Air-Gapped Installation');
  assert.equal(INSTALL_METHODS_OCP[3].usesAgentInstaller, true);
  assert.equal(INSTALL_METHODS_OCP[3].forcesDisconnected, true);
});

test('absent or unknown method is the existing Agent-Based Installer', () => {
  assert.equal(installMethodOf(undefined), INSTALL_METHOD_AGENT);
  assert.equal(installMethodOf({}), INSTALL_METHOD_AGENT);
  assert.equal(installMethodOf({ install_method: 'something-else' }), INSTALL_METHOD_AGENT);
  assert.equal(installMethodOf({ install_method: INSTALL_METHOD_AUTOSHIFT }), INSTALL_METHOD_AUTOSHIFT);
  assert.equal(isDisconnected({}), false);
});

test('backward compatibility: an existing installer config has no errors and no extra recap lines', () => {
  const legacy = source();
  const result = validateInstallMethod(legacy);
  assert.equal(result.method, INSTALL_METHOD_AGENT);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.missing, []);
  assert.equal(result.execution.available, true);
  assert.deepEqual(installMethodRecapLines(legacy), []);

  const recap = buildOperationRecap('install-openshift', legacy, {});
  assert.ok(!recap.lines.some((line) => /Installation method|Disconnected:/.test(line)));
  assert.ok(!recap.checks.some((check) => check.id === 'install-method'));
});

test('backward compatibility: the default method adds nothing to the existing recap prerequisites', () => {
  const legacy = source({ pull_secret: '' });
  const recap = buildOperationRecap('install-openshift', legacy, {});
  assert.ok(recap.missing.includes('Pull secret'));
  assert.ok(!recap.missing.some((label) => /AutoShift|ACM hub|BMC|ClusterSet/.test(label)));
});

test('Disconnected works on its own with the default method', () => {
  const off = validateInstallMethod(source({ disconnected: false }));
  assert.deepEqual(off.errors, []);

  const on = validateInstallMethod(source({ disconnected: true }));
  assert.equal(on.method, INSTALL_METHOD_AGENT);
  assert.ok(on.missing.includes('Mirror registry image content sources'));
  assert.ok(on.notes.some((note) => /does not run oc-mirror/.test(note)));
  assert.equal(on.execution.available, true);

  const filled = validateInstallMethod(source({
    disconnected: true,
    disconnected_registry: 'quay.io/openshift-release-dev/ocp-release: registry.example.com:5000/ocp4/openshift4',
    additional_trust_bundle: '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----'
  }));
  assert.deepEqual(filled.errors, []);
  assert.deepEqual(filled.warnings, []);
});

test('Disconnected is independent of every installation method', () => {
  for (const method of [INSTALL_METHOD_AGENT, INSTALL_METHOD_AGENT_AUTOSHIFT, INSTALL_METHOD_AUTOSHIFT]) {
    for (const disconnected of [false, true]) {
      const result = validateInstallMethod(source({
        install_method: method,
        disconnected,
        autoshift: { ...goodAutoshift, git_repo_url: 'https://git.example.com/autoshift.git' },
        nodes: nodes(3, { bmc: true }),
        disconnected_registry: disconnected ? 'a: registry.example.com:5000/x' : ''
      }));
      assert.equal(result.method, method);
      assert.equal(result.disconnected, disconnected);
      assert.equal(
        result.missing.includes('Mirror registry image content sources'),
        false,
        `${method} disconnected=${disconnected}`
      );
    }
  }
});

test('Disconnected with AutoShift needs an internal Git server and warns about the profile', () => {
  const result = validateInstallMethod(source({
    install_method: INSTALL_METHOD_AGENT_AUTOSHIFT,
    disconnected: true,
    disconnected_registry: 'a: registry.example.com:5000/x',
    autoshift: { git_repo_url: '' }
  }));
  assert.ok(result.missing.includes('AutoShift Git repository'));
  assert.ok(result.warnings.some((warning) => /managed-disconnected/.test(warning)));

  const connected = validateInstallMethod(source({
    install_method: INSTALL_METHOD_AGENT_AUTOSHIFT,
    disconnected: false
  }));
  assert.ok(!connected.missing.includes('AutoShift Git repository'));
  assert.ok(connected.notes.some((note) => /github\.com\/auto-shift\/autoshiftv2/.test(note)));
});

test('switching method keeps every other field and the AutoShift section', () => {
  let agent = {
    cluster_name: 'prod-1',
    nodes: nodes(3, { bmc: true }),
    pull_secret: SECRET_PULL,
    disconnected_registry: 'a: b'
  };
  agent = applyInstallMethod(agent, { install_method: INSTALL_METHOD_AUTOSHIFT });
  agent.autoshift.cluster_set = 'edge';
  agent.autoshift.git_repo_url = 'https://git.example.com/autoshift.git';

  const back = applyInstallMethod(agent, { install_method: INSTALL_METHOD_AGENT });
  assert.equal(back.install_method, INSTALL_METHOD_AGENT);
  assert.equal(back.cluster_name, 'prod-1');
  assert.equal(back.pull_secret, SECRET_PULL);
  assert.equal(back.nodes.length, 3);
  assert.equal(back.nodes[0].bmcIP, '192.168.1.10');
  assert.equal(back.autoshift.cluster_set, 'edge');
  assert.equal(back.autoshift.git_repo_url, 'https://git.example.com/autoshift.git');

  const again = applyInstallMethod(back, { install_method: INSTALL_METHOD_AGENT_AUTOSHIFT });
  assert.equal(again.autoshift.cluster_set, 'edge');
  assert.equal(again.autoshift.git_repo_url, 'https://git.example.com/autoshift.git');
});

test('changing Disconnected does not touch the method, and the reverse', () => {
  const start = applyInstallMethod({ cluster_name: 'x' }, { install_method: INSTALL_METHOD_AUTOSHIFT });
  const withDisconnected = applyInstallMethod(start, { disconnected: true });
  assert.equal(withDisconnected.install_method, INSTALL_METHOD_AUTOSHIFT);
  assert.equal(withDisconnected.disconnected, true);
  const switched = applyInstallMethod(withDisconnected, { install_method: INSTALL_METHOD_AGENT });
  assert.equal(switched.disconnected, true);
  assert.equal(applyInstallMethod({}, { install_method: 'bogus' }).install_method, INSTALL_METHOD_AGENT);
});

test('applyInstallMethod does not add an AutoShift section for the default method', () => {
  const agent = applyInstallMethod({ cluster_name: 'x' }, { disconnected: true });
  assert.equal(agent.autoshift, undefined);
  assert.equal(agent.install_method, undefined);
});

test('the ACM hub inherits Platform Configuration and a local value overrides it', () => {
  const inherited = resolveAutoshiftHub(source({ install_method: INSTALL_METHOD_AGENT_AUTOSHIFT }));
  assert.deepEqual(inherited, {
    apiHost: 'https://api.hub.example.com:6443',
    inherited: true,
    sharedAvailable: true
  });

  const local = resolveAutoshiftHub(source({
    install_method: INSTALL_METHOD_AGENT_AUTOSHIFT,
    autoshift: { hub_api_host: 'https://api.other.example.com:6443' }
  }));
  assert.equal(local.apiHost, 'https://api.other.example.com:6443');
  assert.equal(local.inherited, false);
});

test('without a shared connection the hub must be entered locally', () => {
  const data = source({ install_method: INSTALL_METHOD_AGENT_AUTOSHIFT });
  data.openshift.api_host = '';
  const hub = resolveAutoshiftHub(data);
  assert.equal(hub.sharedAvailable, false);
  assert.equal(hub.apiHost, '');
  const result = validateInstallMethod(data);
  assert.ok(result.missing.includes('ACM hub API host'));

  data.openshift.agent_installer.autoshift = { hub_api_host: 'https://api.hub.example.com:6443' };
  assert.ok(!validateInstallMethod(data).missing.includes('ACM hub API host'));
});

test('the hub token is never copied into the AutoShift section', () => {
  const data = source({ install_method: INSTALL_METHOD_AGENT_AUTOSHIFT });
  const applied = applyInstallMethod(data.openshift.agent_installer, { disconnected: true });
  const dump = JSON.stringify(applied);
  assert.ok(!dump.includes('platform-token-value'));
  assert.ok(!dump.includes('sha256~'));
});

test('the values repository is separate by default and reuses Step 2 Git only when chosen', () => {
  // Milestone 2 decision: GitOps and Bootstrap have different lifecycles, so AutoShift
  // values never silently land in the Bootstrap repository.
  const data = source({ install_method: INSTALL_METHOD_AGENT_AUTOSHIFT });
  assert.deepEqual(resolveValuesRepo(data), { url: '', mode: 'separate', inherited: false, path: '' });
  assert.ok(validateInstallMethod(data).missing.includes('AutoShift values repository'));

  data.openshift.agent_installer.autoshift = { values_repo_url: 'https://git.example.com/site/site-config.git' };
  assert.equal(resolveValuesRepo(data).mode, 'separate');
  assert.equal(resolveValuesRepo(data).url, 'https://git.example.com/site/site-config.git');
  assert.ok(!validateInstallMethod(data).missing.includes('AutoShift values repository'));

  data.openshift.agent_installer.autoshift = { values_repo_mode: 'bootstrap' };
  assert.deepEqual(resolveValuesRepo(data), {
    url: 'https://git.example.com/site/bootstrap.git',
    mode: 'bootstrap',
    inherited: true,
    path: 'autoshift'
  });
  assert.ok(validateInstallMethod(data).warnings.some((line) => /separate repository is the default/.test(line)));

  const none = source({ install_method: INSTALL_METHOD_AGENT_AUTOSHIFT, autoshift: { values_repo_mode: 'bootstrap' } });
  none.aap = {};
  assert.ok(validateInstallMethod(none).missing.includes('AutoShift values repository'));
});

test('AutoShift-specific required fields are reported by name', () => {
  const result = validateInstallMethod(source({
    install_method: INSTALL_METHOD_AGENT_AUTOSHIFT,
    autoshift: {
      gitops_namespace: '',
      values_repo_branch: '',
      cluster_set: 'Not Valid!',
      version_tag: 'bad tag'
    }
  }));
  for (const label of ['GitOps namespace', 'Values repository branch', 'ClusterSet', 'Version tag']) {
    assert.ok(result.missing.includes(label), `missing ${label}: ${result.missing}`);
  }
});

test('OCI source needs an oci:// path and a pinned version', () => {
  const bad = validateInstallMethod(source({
    install_method: INSTALL_METHOD_AGENT_AUTOSHIFT,
    autoshift: { source_mode: 'oci', oci_repo: 'registry.example.com/autoshift', oci_version: '' }
  }));
  assert.ok(bad.missing.includes('AutoShift OCI repository'));
  assert.ok(bad.missing.includes('AutoShift OCI version'));

  const good = validateInstallMethod(source({
    install_method: INSTALL_METHOD_AGENT_AUTOSHIFT,
    autoshift: { source_mode: 'oci', oci_repo: 'oci://registry.example.com/autoshift/policies', oci_version: '0.0.5' }
  }));
  assert.ok(!good.missing.includes('AutoShift OCI repository'));
  assert.ok(!good.missing.includes('AutoShift OCI version'));
  assert.equal(resolveChartSource({ install_method: INSTALL_METHOD_AGENT_AUTOSHIFT, autoshift: { source_mode: 'oci', oci_repo: 'oci://r/p', oci_version: '1' } }).mode, 'oci');
});

test('credentials in a repository URL are refused and never echoed', () => {
  assert.equal(urlHasCredentials('https://deploy:ghp_supersecret@git.example.com/a.git'), true);
  assert.equal(urlHasCredentials('https://git.example.com/a.git'), false);
  assert.equal(urlHasCredentials('git@github.com:org/repo.git'), false);

  const result = validateInstallMethod(source({
    install_method: INSTALL_METHOD_AGENT_AUTOSHIFT,
    autoshift: {
      git_repo_url: 'https://deploy:ghp_supersecret@git.example.com/a.git',
      values_repo_url: 'https://user:hunter2@git.example.com/v.git'
    }
  }));
  assert.ok(result.missing.includes('AutoShift Git repository'));
  assert.ok(result.missing.includes('AutoShift values repository'));
  const everything = JSON.stringify(result) + installMethodRecapLines(source({
    install_method: INSTALL_METHOD_AGENT_AUTOSHIFT,
    autoshift: { git_repo_url: 'https://git.example.com/a.git' }
  })).join('\n');
  assert.ok(!everything.includes('ghp_supersecret'));
  assert.ok(!everything.includes('hunter2'));
});

test('normalizeAutoshift keeps only known keys, so stray secrets are not carried', () => {
  const cleaned = normalizeAutoshift({ cluster_set: 'edge', password: 'p', token: 't', bmc_password: 'x' });
  assert.equal(cleaned.cluster_set, 'edge');
  assert.ok(!('password' in cleaned));
  assert.ok(!('token' in cleaned));
  assert.ok(!('bmc_password' in cleaned));
  assert.equal(normalizeAutoshift(null).source_mode, 'git');
  assert.equal(normalizeAutoshift({ source_mode: 'bogus' }).source_mode, 'git');
});

test('Agent + AutoShift installs as today and states the enrollment gap', () => {
  const result = validateInstallMethod(source({ install_method: INSTALL_METHOD_AGENT_AUTOSHIFT }));
  assert.equal(result.execution.available, true);
  assert.match(result.execution.reason, /enrollment step does not run yet/);
  assert.ok(result.notes.some((note) => /does not import a cluster/.test(note)));
  assert.ok(!result.missing.includes('Node BMC address'));
  assert.ok(!result.missing.includes('OpenShift version (x.y.z)'));
});

test('AutoShift-managed provisioning is bare metal only in this build', () => {
  const enabled = AUTOSHIFT_PROVISION_PLATFORMS.filter((item) => item.enabled).map((item) => item.id);
  assert.deepEqual(enabled, ['baremetal']);
  assert.ok(AUTOSHIFT_PROVISION_PLATFORMS.find((item) => item.id === 'aws').reason);
  assert.ok(AUTOSHIFT_PROVISION_PLATFORMS.find((item) => item.id === 'vmware').reason);

  for (const platform of ['aws', 'vmware']) {
    const result = validateInstallMethod(source({
      install_method: INSTALL_METHOD_AUTOSHIFT,
      autoshift: { ...goodAutoshift, provision_platform: platform },
      nodes: nodes(3, { bmc: true })
    }));
    assert.ok(result.missing.includes('Provisioning platform'), platform);
    assert.ok(result.errors.some((error) => /not available in this build/.test(error)));
  }

  const unknown = validateInstallMethod(source({
    install_method: INSTALL_METHOD_AUTOSHIFT,
    autoshift: { ...goodAutoshift, provision_platform: 'azure' },
    nodes: nodes(3, { bmc: true })
  }));
  assert.ok(unknown.errors.some((error) => /not one AutoShift supports/.test(error)));
});

test('AutoShift-managed bare metal needs a full version, BMC addresses and secret names', () => {
  const result = validateInstallMethod(source({
    install_method: INSTALL_METHOD_AUTOSHIFT,
    autoshift: { openshift_patch_version: '4.20', pull_secret_ref: '', bmc_credential_ref: '', secret_source_namespace: '' }
  }));
  for (const label of [
    'OpenShift version (x.y.z)', 'Pull secret reference', 'BMC credential reference',
    'Secret source namespace', 'Node BMC address'
  ]) {
    assert.ok(result.missing.includes(label), `${label}: ${result.missing}`);
  }
  assert.ok(result.errors.some((error) => /ocp-m1, ocp-m2, ocp-m3/.test(error)));

  const mismatch = validateInstallMethod(source({
    install_method: INSTALL_METHOD_AUTOSHIFT,
    autoshift: { ...goodAutoshift, openshift_patch_version: '4.21.1' },
    nodes: nodes(3, { bmc: true })
  }));
  // O4.3: a legacy Option C value that disagrees with the selector is a conflict to resolve.
  assert.ok(mismatch.errors.some((error) => /selector says 4\.20 but an earlier Option C setting says 4\.21\.1/.test(error)));
  assert.ok(mismatch.missing.includes('OpenShift release conflict'));

  const good = validateInstallMethod(source({
    install_method: INSTALL_METHOD_AUTOSHIFT,
    autoshift: goodAutoshift,
    nodes: nodes(3, { bmc: true })
  }));
  assert.deepEqual(good.errors, []);
});

test('bare-metal provisioning accepts one or three control-plane nodes only', () => {
  const two = validateInstallMethod(source({
    install_method: INSTALL_METHOD_AUTOSHIFT,
    autoshift: goodAutoshift,
    nodes: nodes(2, { bmc: true })
  }));
  assert.ok(two.missing.includes('Control-plane node count'));
  const sno = validateInstallMethod(source({
    install_method: INSTALL_METHOD_AUTOSHIFT,
    autoshift: goodAutoshift,
    topology: 'sno',
    nodes: nodes(1, { bmc: true })
  }));
  assert.ok(!sno.missing.includes('Control-plane node count'));
});

test('AutoShift-managed provisioning never reports that it can run yet', () => {
  const result = validateInstallMethod(source({
    install_method: INSTALL_METHOD_AUTOSHIFT,
    autoshift: goodAutoshift,
    nodes: nodes(3, { bmc: true })
  }));
  assert.deepEqual(result.errors, []);
  assert.equal(result.execution.available, false);
  assert.match(result.execution.reason, /does not run from Preflight yet/);
});

test('Step 5 recap: method B passes through, method C is blocked', () => {
  const ready = {
    install_method: INSTALL_METHOD_AGENT_AUTOSHIFT,
    autoshift: goodAutoshift,
    nodes: nodes(3, { bmc: true })
  };
  const b = buildOperationRecap('install-openshift', source(ready), {});
  assert.ok(b.lines.some((line) => /Installation method: Agent-Based Installer \+ AutoShift/.test(line)));
  assert.ok(b.lines.some((line) => /ACM hub API host: https:\/\/api\.hub\.example\.com:6443 \(from Platform Configuration\)/.test(line)));
  assert.ok(b.lines.some((line) => /Nothing is published, applied, imported into ACM, mirrored or installed/.test(line)));
  assert.ok(!b.checks.some((check) => check.id === 'install-method'));

  const c = buildOperationRecap('install-openshift', source({ ...ready, install_method: INSTALL_METHOD_AUTOSHIFT }), {});
  const gate = c.checks.find((check) => check.id === 'install-method');
  assert.ok(gate);
  assert.equal(gate.ok, false);
  assert.equal(gate.severity, 'error');
  assert.match(gate.fix, /records the settings only/);
  assert.equal(
    operationReviewCanContinue('install-openshift', source({ ...ready, install_method: INSTALL_METHOD_AUTOSHIFT }), {}),
    false
  );
});

test('Step 5 recap lists the AutoShift fields that are still missing', () => {
  const recap = buildOperationRecap('install-openshift', source({
    install_method: INSTALL_METHOD_AUTOSHIFT,
    autoshift: { openshift_patch_version: '' }
  }), {});
  assert.ok(recap.missing.includes('OpenShift version (x.y.z)'));
  assert.ok(recap.missing.includes('Node BMC address'));
  const install = recap.checks.find((check) => check.id === 'install-ocp');
  assert.equal(install.ok, false);
});

test('Step 5 recap never prints the pull secret, hub token or SSH key values', () => {
  const recap = buildOperationRecap('install-openshift', source({
    install_method: INSTALL_METHOD_AGENT_AUTOSHIFT,
    disconnected: true
  }), {});
  const text = recap.lines.join('\n');
  assert.ok(!text.includes('c2VjcmV0LXB1bGwtdmFsdWU='));
  assert.ok(!text.includes('platform-token-value'));
  assert.ok(!text.includes('AAAAC3NzaC1lZDI1NTE5'));
});

test('generation and simulation stay untouched: the module does no I/O and the handler makes no calls', () => {
  const moduleSource = fs.readFileSync(new URL('../src/openshiftInstallMethods.mjs', import.meta.url), 'utf8');
  assert.ok(!/\bimport\b[^;]*\b(fs|child_process|http|https|net)\b/.test(moduleSource));
  assert.ok(!/\bfetch\s*\(/.test(moduleSource));
  assert.ok(!/\bspawn\s*\(|\bexec\s*\(/.test(moduleSource));

  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const start = app.indexOf('const setInstallMethod = (patch) => {');
  assert.ok(start > 0, 'setInstallMethod exists');
  const body = app.slice(start, app.indexOf('const setAgentNode = ', start));
  assert.ok(!/fetch\s*\(|\/api\//.test(body), 'changing the method calls no endpoint');
  assert.match(body, /applyInstallMethod\(/);
});

test('server install generation does not read the new fields; only the airgap handoff does', () => {
  const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  for (const key of ['install_method', 'bmcIP']) {
    assert.ok(!server.includes(key), `server.js must not reference ${key}`);
  }
  // AutoShift is read in one place: the Airgap Architect handoff (plus its require block).
  const start = server.indexOf('async function mapAirgapArchitectHandoff');
  const end = server.indexOf('function intToIp', start);
  assert.ok(start > 0 && end > start);
  const outside = (server.slice(0, start) + server.slice(end))
    .split('\n')
    .filter((line) => /autoshift/i.test(line))
    .filter((line) => !/airgapAutoshift|buildAutoshiftAirgapMap|renderAutoshiftImageSet|companionOperatorSelection|mergeAdditionalImages/.test(line));
  assert.deepEqual(outside, []);
  // Unknown keys survive normalization, so a saved profile keeps them.
  assert.match(server, /function normalizeAgentInstaller\(input\) \{\s*const data = JSON\.parse\(JSON\.stringify\(input \|\| \{\}\)\);/);
});

test('the form wires the section, the checkbox and the conditional fields', () => {
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /renderInstallMethodSection\(config\)/);
  assert.match(app, /data-testid="install-method-section"/);
  assert.match(app, /data-testid="autoshift-section"/);
  assert.match(app, /data-testid="autoshift-provisioning"/);
  assert.match(app, /data-testid="install-airgapped-note"/);
  assert.match(app, /id="agent-install-disconnected"/);
  assert.match(app, /data-testid="install-target-disconnected"/);
  assert.match(app, /usesAutoshift\(cfg\) && \(/);
  assert.match(app, /method === INSTALL_METHOD_AIRGAPPED/);
  assert.match(app, /method === INSTALL_METHOD_AUTOSHIFT && \(/);
  assert.match(app, /installMethodOf\(config\) === INSTALL_METHOD_AUTOSHIFT/);
  assert.match(app, /'bmcIP', openshiftHelp\.autoshiftBmcAddress/);
  for (const key of ['installMethod', 'installDisconnected', 'autoshiftHub', 'autoshiftSource', 'autoshiftPlatform']) {
    assert.match(app, new RegExp(`${key}:`), `help text ${key}`);
  }
  assert.match(app, /setInstallMethod\(\{ disconnected: value \}\)/);
  assert.match(app, /registry: true/);
});

test('every AutoShift field uses a ? popover, not a standing paragraph', () => {
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const start = app.indexOf('const renderInstallMethodSection = (cfg) => {');
  const end = app.indexOf('const renderAgentNodeField = ', start);
  const section = app.slice(start, end);
  assert.ok(!/<p[ >]/.test(section), 'no <p> paragraphs in the section');
  const helped = (section.match(/openshiftHelp\.(autoshift|install)\w+/g) || []).length;
  assert.ok(helped >= 14, `expected help on the fields, found ${helped}`);
  // Every field helper takes a help argument.
  assert.ok(!/autoField\('[^']+', '[^']+'\)/.test(section), 'autoField without help');
});

test('O5.3B: Air-Gapped Installation forces target disconnected and reuses Agent engine', () => {
  assert.equal(usesAutoshift({ install_method: INSTALL_METHOD_AIRGAPPED }), false);
  const applied = applyInstallMethod({ cluster_name: 'air' }, { install_method: INSTALL_METHOD_AIRGAPPED });
  assert.equal(applied.install_method, INSTALL_METHOD_AIRGAPPED);
  assert.equal(applied.disconnected, true);
  const state = disconnectedState({
    deployment_mode: 'connected',
    openshift: { agent_installer: applied }
  });
  assert.equal(state.value, true);
  assert.equal(state.forcedByMethod, true);
  assert.equal(state.step1, 'connected');
  // Tools follow Step 1 only — Air-Gapped must not force Upload & Prepare.
  assert.equal(preflightToolsDisconnected({
    deployment_mode: 'connected',
    openshift: { agent_installer: applied }
  }), false);
  assert.equal(preflightToolsDisconnected({
    deployment_mode: 'disconnected',
    openshift: { agent_installer: applied }
  }), true);

  const missingMirror = validateInstallMethod({
    deployment_mode: 'connected',
    openshift: { agent_installer: applied }
  });
  assert.equal(missingMirror.method, INSTALL_METHOD_AIRGAPPED);
  assert.ok(missingMirror.errors.some((item) => /mirror registry mappings/i.test(item)));
  assert.equal(missingMirror.execution.available, true);

  const withMirror = validateInstallMethod({
    deployment_mode: 'connected',
    openshift: {
      agent_installer: {
        ...applied,
        disconnected_registry: '- source: quay.io/openshift\n  mirrors:\n  - registry.example.com/ocp'
      }
    }
  });
  assert.deepEqual(withMirror.errors, []);

  const left = applyInstallMethod(applied, { install_method: INSTALL_METHOD_AGENT });
  assert.equal(left.install_method, INSTALL_METHOD_AGENT);
  assert.equal(Object.prototype.hasOwnProperty.call(left, 'disconnected'), false);
});

test('O5.3B: Installation Tools panel uses Preflight connectivity, not target disconnected', () => {
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /preflightToolsDisconnected/);
  assert.match(
    app,
    /InstallToolsPanel[\s\S]*?disconnected=\{Boolean\(preflightToolsDisconnected\(data\)\)\}/
  );
  assert.doesNotMatch(
    app,
    /InstallToolsPanel[\s\S]*?disconnected=\{Boolean\(disconnectedState\(data\)\.value\)\}/
  );
});

test('O5.3B: legacy agent + disconnected boolean keeps working without Air-Gapped method', () => {
  const legacy = disconnectedState({
    deployment_mode: 'connected',
    openshift: { agent_installer: { install_method: INSTALL_METHOD_AGENT, disconnected: true } }
  });
  assert.equal(legacy.value, true);
  assert.equal(legacy.explicit, true);
  assert.equal(legacy.forcedByMethod, false);
});

test('O5.3B: AutoShift still supports explicit target disconnected independently of Step 1', () => {
  const agent = applyInstallMethod(
    { install_method: INSTALL_METHOD_AGENT_AUTOSHIFT },
    { install_method: INSTALL_METHOD_AGENT_AUTOSHIFT, disconnected: true }
  );
  assert.equal(usesAutoshift(agent), true);
  const state = disconnectedState({
    deployment_mode: 'connected',
    openshift: { agent_installer: agent }
  });
  assert.equal(state.value, true);
  assert.equal(state.forcedByMethod, false);
});
