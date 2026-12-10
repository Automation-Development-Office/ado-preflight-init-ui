/**
 * Virt provisioning orchestrator: form → Contoller extra_vars.
 * Automation stays in ADO collection / Contoller JT. Preflight only maps + launches.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

const {
  mapOpenshiftVirtFormToAnsibleVars,
  buildOpenshiftVirtEffectiveConfig,
  validateOpenshiftVirtLaunchConfig,
  buildControllerLaunchPayload,
  detectStaleSatelliteDefaults,
  matchesPhaseATarget,
  applyPhaseATargetToVirtConfig,
  stripAuthFromExtraVars,
  readEnvOpenShiftApiHost,
  AUTH_EXTRA_VAR_BLOCKLIST,
  PHASE_A_LAUNCH_TARGET
} = await import('../src/openshiftVirtProvisioning.mjs');

function phaseAForm(overrides = {}, formOverrides = {}) {
  return {
    environment: 'prod',
    additional_environments: ['dev', 'prod'],
    aap: {
      organization: 'DEV',
      project: 'DEV-project',
      hostname: 'https://aap.example.invalid',
      oauth_token: 'token'
    },
    openshift: {
      api_host: 'https://api.cluster.example.com:6443',
      token: 'form-token-must-not-launch',
      skip_tls_verify: true
    },
    component_config: {
      openshift_virt: {
        ...applyPhaseATargetToVirtConfig({}),
        api_host: 'https://api.cluster.example.com:6443',
        api_token: 'form-token-must-not-launch',
        ssh_public_key: 'ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABgQC test@host',
        skip_tls_verify: true,
        ...overrides
      }
    },
    ...formOverrides
  };
}

function makeEnvDir(root, env, host, { legacyVarsOpenShift = false } = {}) {
  const dir = path.join(root, 'group_vars', 'all', env);
  fs.mkdirSync(dir, { recursive: true });
  const varsName = legacyVarsOpenShift ? 'vars_openshift.yml' : 'infra_config_vars.yml';
  fs.writeFileSync(
    path.join(dir, varsName),
    `api_host: ${host}\nhost: ${host}\nverify_ssl: false\n`
  );
  fs.writeFileSync(
    path.join(dir, 'vault_openshift.yml'),
    '$ANSIBLE_VAULT;1.1;AES256\n32363634613964303436303264323363\n'
  );
  return dir;
}

test('form maps VM settings; Step 1 environment becomes Contoller env', () => {
  const vars = mapOpenshiftVirtFormToAnsibleVars(phaseAForm());
  assert.equal(vars.env, 'prod');
  assert.equal(vars.provision_openshift_virt_vm_name, 'ado-rhel9-client');
  assert.equal(vars.provision_openshift_virt_network_mode, 'bridge');
  assert.equal(vars.provision_openshift_virt_multus_network_name, 'ado-built-vm/br-ex-network');
  assert.equal(vars.provision_openshift_virt_memory, '4Gi');
  assert.equal(vars.provision_openshift_virt_api_host, undefined);
  assert.equal(vars.provision_openshift_virt_api_token, undefined);
});

test('missing Step 1 environment blocks launch (no silent default)', () => {
  const form = phaseAForm({}, { environment: '' });
  const validation = validateOpenshiftVirtLaunchConfig(form);
  assert.equal(validation.ok, false);
  assert.ok(validation.errors.some((e) => /Environment Type/i.test(e)));
});

test('auth keys never appear in Contoller launch extra_vars', () => {
  const payload = buildControllerLaunchPayload(phaseAForm());
  assert.equal(payload.launch.extra_vars.env, 'prod');
  for (const key of AUTH_EXTRA_VAR_BLOCKLIST) {
    assert.equal(Object.prototype.hasOwnProperty.call(payload.launch.extra_vars, key), false);
  }
  assert.equal(payload.collectionNotes.authFromStep1EnvironmentFiles, true);
});

test('stale Satellite group_vars are overridden by VM extra_vars only', () => {
  const form = phaseAForm();
  const effective = mapOpenshiftVirtFormToAnsibleVars(form);
  const stale = detectStaleSatelliteDefaults({
    provision_openshift_virt_vm_name: 'satellite-server',
    provision_openshift_virt_memory: '20Gi'
  }, effective);
  assert.ok(stale.warnings.length >= 1);
  const payload = buildControllerLaunchPayload(form, {
    groupVarsSnapshot: { provision_openshift_virt_vm_name: 'satellite-server' }
  });
  assert.equal(payload.launch.extra_vars.provision_openshift_virt_vm_name, 'ado-rhel9-client');
});

test('Phase-A matcher requires env=prod from Step 1', () => {
  assert.equal(matchesPhaseATarget(phaseAForm()).ok, true);
  assert.equal(matchesPhaseATarget(phaseAForm({}, { environment: 'dev' })).ok, false);
});

test('readEnvOpenShiftApiHost uses Step 1 env files; never returns tokens', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-virt-env-'));
  try {
    makeEnvDir(root, 'prod', 'https://api.cluster.example.com:6443');
    makeEnvDir(root, 'dev', 'https://api.dev.example.com:6443');
    const prod = readEnvOpenShiftApiHost(root, 'prod');
    const dev = readEnvOpenShiftApiHost(root, 'dev');
    assert.equal(prod.ok, true);
    assert.equal(prod.apiHost, 'https://api.cluster.example.com:6443');
    assert.equal(prod.sourceFile, 'infra_config_vars.yml');
    assert.equal(dev.apiHost, 'https://api.dev.example.com:6443');
    assert.equal(Object.prototype.hasOwnProperty.call(prod, 'token'), false);

    const missing = readEnvOpenShiftApiHost(root, 'staging');
    assert.equal(missing.ok, false);

    const validation = validateOpenshiftVirtLaunchConfig(phaseAForm(), { repoDir: root });
    assert.equal(validation.ok, true, validation.errors.join('; '));
    assert.equal(validation.effective.summary.apiHost, 'https://api.cluster.example.com:6443');
    assert.ok(validation.warnings.some((w) => /token is ignored/i.test(w)));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('readEnvOpenShiftApiHost falls back to legacy vars_openshift.yml', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-virt-env-legacy-'));
  try {
    makeEnvDir(root, 'prod', 'https://api.cluster.example.com:6443', { legacyVarsOpenShift: true });
    const prod = readEnvOpenShiftApiHost(root, 'prod');
    assert.equal(prod.ok, true);
    assert.equal(prod.sourceFile, 'vars_openshift.yml');
    assert.equal(prod.apiHost, 'https://api.cluster.example.com:6443');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('bridge without Multus is blocked; masquerade is allowed', () => {
  const bad = phaseAForm({ multus_network_name: '', namespace: '' });
  bad.component_config.openshift_virt.multus_network_name = '';
  assert.equal(validateOpenshiftVirtLaunchConfig(bad).ok, false);

  const ok = validateOpenshiftVirtLaunchConfig(phaseAForm({
    network_mode: 'masquerade',
    multus_network_name: '',
    use_static_ip: false,
    static_ip: ''
  }));
  assert.equal(ok.ok, true, ok.errors.join('; '));
});

test('stripAuthFromExtraVars removes host/token/TLS overrides', () => {
  const cleaned = stripAuthFromExtraVars({
    env: 'prod',
    provision_openshift_virt_vm_name: 'ado-rhel9-client',
    provision_openshift_virt_api_host: 'https://evil.example',
    provision_openshift_virt_api_token: 'secret'
  });
  assert.equal(cleaned.env, 'prod');
  assert.equal(cleaned.provision_openshift_virt_api_host, undefined);
  assert.equal(cleaned.provision_openshift_virt_api_token, undefined);
});

test('effective preview exposes Step 1 env + VM settings', () => {
  const effective = buildOpenshiftVirtEffectiveConfig(phaseAForm());
  assert.equal(effective.summary.env, 'prod');
  assert.equal(effective.summary.vmName, PHASE_A_LAUNCH_TARGET.vm_name);
  assert.match(effective.summary.disk, /40Gi/);
});

test('server contracts: scoped JT launch only; no Generate auto-launch; Step 1 env', () => {
  const server = fs.readFileSync(path.join(HERE, '..', 'server.js'), 'utf8');
  assert.match(server, /\/api\/controller\/jobs\/provision-virt\/preview/);
  assert.match(server, /\/api\/controller\/jobs\/provision-virt\/launch/);
  assert.match(server, /Step 1 Environment Type only/);
  assert.doesNotMatch(server, /adoEnvironmentContract/);
  const launchFn = server.slice(
    server.indexOf("app.post('/api/controller/jobs/provision-virt/launch'"),
    server.indexOf("app.get('/api/controller/jobs/:id'")
  );
  assert.match(launchFn, /approve === true/);
  assert.match(server, /Never called from Generate\/Publish\/Sync\/Apply/);
});

test('Containerfile ships virt orchestrator module only (no parallel env engine)', () => {
  const df = fs.readFileSync(path.join(HERE, '..', 'Containerfile'), 'utf8');
  // Runtime image copies the whole src/ tree (includes openshiftVirtProvisioning.mjs).
  assert.match(df, /COPY --chown=1001:0 src \.\/src|COPY src \.\/src/);
  assert.doesNotMatch(df, /adoEnvironmentContract/);
  assert.equal(fs.existsSync(path.join(HERE, '..', 'src', 'openshiftVirtProvisioning.mjs')), true);
  assert.equal(fs.existsSync(path.join(HERE, '..', 'src', 'adoEnvironmentContract.mjs')), false);
});
