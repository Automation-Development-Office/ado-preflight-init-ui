/**
 * OpenShift Virtualization provisioning — form → Contoller launch extra_vars.
 *
 * Environment comes from Step 1 (`formData.environment`). Do not add a second
 * environment selector here. Auth (API host / token / TLS) comes from
 * group_vars/all/{{ env }}/infra_config_vars.yml + vault_openshift.yml via the
 * playbook's K8S_AUTH_* — never from Contoller extra_vars.
 * (Older trees may still have vars_openshift.yml; prefer infra_config_vars.yml.)
 *
 * Launch extra_vars may override VM settings (and must override stale Satellite
 * leftovers). They must include `env` so Contoller loads the active environment.
 */

import fs from 'node:fs';
import path from 'node:path';
import { resolveOpenshiftVirtConnection } from './openshiftVirtConnection.mjs';
import { sshPublicKeyMessage, sshPublicKeyProblem } from './sshPublicKey.mjs';

export const PROVISION_VIRT_JT_PLAYBOOK =
  'playbooks/provision/ado-provision-openshift-virt-vm-bootstrap.yml';

export const PROVISION_VIRT_JT_NAME_HINT = 'Provision OpenShift Virt VM';

/** Product-facing defaults for first-run RHEL client VMs (not Satellite). */
export const OPENSHIFT_VIRT_FORM_DEFAULTS = {
  api_host: '',
  api_token: '',
  skip_tls_verify: true,
  ssh_public_key: '',
  namespace: 'ado-built-vm',
  vm_name: '',
  hostname: '',
  source_kind: 'DataSource',
  source_name: 'rhel9',
  source_namespace: 'openshift-virtualization-os-images',
  preference: 'rhel.9',
  instance_type: 'custom',
  cpu_cores: 2,
  memory: '4Gi',
  root_disk_size: '40Gi',
  storage_class: '',
  network_mode: 'bridge',
  network_name: 'lan',
  multus_network_name: 'ado-built-vm/br-ex-network',
  use_static_ip: true,
  static_ip: '',
  prefix_length: 24,
  gateway: '',
  dns_servers: '',
  interface_name: 'eth0',
  cloud_user: 'cloud-user',
  enable_root_ssh: false,
  start: true,
  wait_timeout: 3600,
  app_label: ''
};

/** Known collection / env-gen leftovers that must not silently drive a RHEL client launch. */
export const STALE_SATELLITE_MARKERS = {
  provision_openshift_virt_vm_name: ['satellite-server'],
  provision_openshift_virt_hostname: ['satellite-server'],
  provision_openshift_virt_app_label: ['satellite-server'],
  provision_openshift_virt_memory: ['20Gi'],
  provision_openshift_virt_root_disk_size: ['120Gi'],
  provision_openshift_virt_cpu_cores: ['4'],
  provision_openshift_virt_instance_type: ['u1.xlarge'],
  provision_openshift_virt_namespace: ['default']
};

/** Synthetic Phase-A launch fixture (tests / matcher only — not form defaults). */
export const PHASE_A_LAUNCH_TARGET = {
  vm_name: 'ado-rhel9-client',
  namespace: 'ado-built-vm',
  source_name: 'rhel9',
  source_namespace: 'openshift-virtualization-os-images',
  cpu_cores: 2,
  memory: '4Gi',
  root_disk_size: '40Gi',
  storage_class: 'test-storage-class',
  network_mode: 'bridge',
  multus_network_name: 'ado-built-vm/br-ex-network',
  static_ip: '192.0.2.90',
  prefix_length: 24,
  gateway: '192.0.2.1',
  dns_servers: '192.0.2.53',
  use_static_ip: true,
  instance_type: 'custom',
  preference: 'rhel.9'
};

/** Must never appear in Contoller launch extra_vars. */
export const AUTH_EXTRA_VAR_BLOCKLIST = [
  'provision_openshift_virt_api_token',
  'provision_openshift_virt_api_host',
  'provision_openshift_virt_skip_tls_verify',
  'token',
  'openshift_token',
  'api_token',
  'host',
  'api_host',
  'K8S_AUTH_HOST',
  'K8S_AUTH_API_KEY',
  'K8S_AUTH_VERIFY_SSL'
];

/**
 * Values the Controller JT survey accepts for its multiple-choice questions today
 * (ado: bootstrap_controller/files/job_templates/ado-provision-openshift-virt-vm-bootstrap.jt.yml).
 * Controller rejects a launch whose answer is not in the list. Detected cluster
 * values outside it still work through Bootstrap-generated group_vars, so the
 * launch panel only warns. Update this list together with that survey.
 */
export const VIRT_JT_SURVEY_CHOICES = {
  provision_openshift_virt_source_name: ['rhel9', 'rhel10'],
  provision_openshift_virt_preference: ['rhel.9', 'rhel.10'],
  provision_openshift_virt_instance_type: ['u1.large', 'u1.xlarge', 'u1.2xlarge', 'custom'],
  provision_openshift_virt_network_mode: ['bridge', 'multus', 'masquerade']
};

const SURVEY_FIELD_LABELS = {
  provision_openshift_virt_source_name: 'Guest OS image',
  provision_openshift_virt_preference: 'Preference',
  provision_openshift_virt_instance_type: 'Instance type',
  provision_openshift_virt_network_mode: 'Network mode'
};

/** Warnings for launch variables the JT survey would reject. */
export function surveyChoiceWarnings(vars = {}) {
  const warnings = [];
  for (const [key, allowed] of Object.entries(VIRT_JT_SURVEY_CHOICES)) {
    const value = String(vars[key] ?? '').trim();
    if (value && !allowed.includes(value)) {
      warnings.push(
        `${SURVEY_FIELD_LABELS[key]} "${value}" is not in the Controller job template survey `
        + `(${allowed.join(', ')}). Controller will reject a launch with this value. `
        + 'Pick one of those for Launch, or use Bootstrap to apply it.'
      );
    }
  }
  return warnings;
}

function trim(value) {
  return String(value ?? '').trim();
}

function asBool(value, fallback = false) {
  if (value === true || value === false) return value;
  if (value === 'true' || value === 'yes' || value === 'True') return true;
  if (value === 'false' || value === 'no' || value === 'False') return false;
  return fallback;
}

function asInt(value, fallback) {
  const n = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(n) ? n : fallback;
}

export function normalizeDnsServers(value) {
  if (Array.isArray(value)) {
    return value.map((item) => trim(item)).filter(Boolean);
  }
  const raw = trim(value);
  if (!raw) return [];
  return raw.split(/[,\s]+/).map((item) => trim(item)).filter(Boolean);
}

export function stripAuthFromExtraVars(extraVars = {}) {
  const out = { ...extraVars };
  for (const key of AUTH_EXTRA_VAR_BLOCKLIST) {
    delete out[key];
  }
  for (const key of Object.keys(out)) {
    if (/(password|token|secret|passwd|credential)/i.test(key)) {
      delete out[key];
    }
  }
  return out;
}

/** Active env from Step 1 — no silent default. */
export function resolveActiveEnvironment(formData = {}, opts = {}) {
  return trim(opts.env || formData.environment || formData.env) || null;
}

/**
 * Read non-secret OpenShift API host for the Step 1 environment.
 * Matches the provisioning playbook vars_files: infra_config_vars.yml +
 * vault_openshift.yml (not vars_openshift.yml). Falls back to
 * vars_openshift.yml when present for older generated trees.
 * Preview-only; never reads or returns vault tokens.
 */
export function readEnvOpenShiftApiHost(repoDir, envName) {
  const env = trim(envName);
  if (!repoDir || !env) {
    return { ok: false, apiHost: null, error: 'Environment and bootstrap repo are required.' };
  }
  const dir = path.join(repoDir, 'group_vars', 'all', env);
  if (!fs.existsSync(dir)) {
    return {
      ok: false,
      apiHost: null,
      error: `Missing group_vars/all/${env}/ for Step 1 environment "${env}".`
    };
  }
  const preferred = path.join(dir, 'infra_config_vars.yml');
  const legacy = path.join(dir, 'vars_openshift.yml');
  const varsFile = fs.existsSync(preferred) ? preferred : legacy;
  const varsLabel = path.basename(varsFile);
  const vaultFile = path.join(dir, 'vault_openshift.yml');
  if (!fs.existsSync(varsFile)) {
    return {
      ok: false,
      apiHost: null,
      error: `Missing group_vars/all/${env}/infra_config_vars.yml (playbook OpenShift API host).`
    };
  }
  if (!fs.existsSync(vaultFile)) {
    return {
      ok: false,
      apiHost: null,
      error: `Missing group_vars/all/${env}/vault_openshift.yml (encrypted token for K8S_AUTH_*).`
    };
  }
  let apiHost = null;
  try {
    const text = fs.readFileSync(varsFile, 'utf8');
    for (const line of text.split('\n')) {
      const m = line.match(/^(host|api_host):\s*(.+)$/);
      if (!m) continue;
      let value = m[2].trim().replace(/^['"]|['"]$/g, '');
      if (value && !/(password|token|secret)/i.test(m[1])) {
        apiHost = value;
        if (m[1] === 'host') break;
      }
    }
  } catch (err) {
    return { ok: false, apiHost: null, error: err.message || String(err) };
  }
  let vaultEncrypted = false;
  try {
    vaultEncrypted = /\$ANSIBLE_VAULT;/.test(fs.readFileSync(vaultFile, 'utf8'));
  } catch {
    vaultEncrypted = false;
  }
  if (!apiHost) {
    return {
      ok: false,
      apiHost: null,
      error: `group_vars/all/${env}/${varsLabel} has no host/api_host.`
    };
  }
  if (!vaultEncrypted) {
    return {
      ok: false,
      apiHost,
      error: `group_vars/all/${env}/vault_openshift.yml is not Ansible Vault encrypted.`
    };
  }
  return {
    ok: true,
    apiHost,
    vaultEncrypted: true,
    sourceFile: varsLabel,
    error: null
  };
}

export function resolveOpenshiftVirtFormConfig(formData = {}) {
  const raw = {
    ...OPENSHIFT_VIRT_FORM_DEFAULTS,
    ...((formData.component_config || {}).openshift_virt || {})
  };
  // Form OpenShift fields are for Generate / readiness only — not Contoller auth.
  // One rule for the form, preview, readiness check and payload: the shared
  // OpenShift connection when that platform is selected and filled in, otherwise
  // this component's own fields (openshiftVirtConnection.mjs).
  const connection = resolveOpenshiftVirtConnection(formData);
  raw.api_host = connection.apiHost;
  raw.api_token = connection.token;
  raw.skip_tls_verify = connection.skipTlsVerify;
  if (!trim(raw.hostname) && trim(raw.vm_name)) {
    raw.hostname = raw.vm_name;
  }
  if (!trim(raw.app_label) && trim(raw.vm_name)) {
    raw.app_label = raw.vm_name;
  }
  if (trim(raw.network_mode).toLowerCase() === 'bridge' && !trim(raw.multus_network_name)) {
    const ns = trim(raw.namespace) || 'ado-built-vm';
    raw.multus_network_name = `${ns}/br-ex-network`;
  }
  return raw;
}

/**
 * Map form → Contoller extra_vars (env + VM settings only).
 */
export function mapOpenshiftVirtFormToAnsibleVars(formData = {}, opts = {}) {
  const cfg = resolveOpenshiftVirtFormConfig(formData);
  const state = opts.state || 'present';
  const env = resolveActiveEnvironment(formData, opts);
  const useStatic = asBool(cfg.use_static_ip, Boolean(trim(cfg.static_ip)));
  const dns = normalizeDnsServers(cfg.dns_servers);
  const networkMode = trim(cfg.network_mode).toLowerCase() || 'bridge';

  return stripAuthFromExtraVars({
    state,
    ...(env ? { env } : {}),
    labels: [trim((formData.aap || {}).organization) || 'ADO'].filter(Boolean),
    provision_openshift_virt_namespace: trim(cfg.namespace),
    provision_openshift_virt_vm_name: trim(cfg.vm_name),
    provision_openshift_virt_hostname: trim(cfg.hostname) || trim(cfg.vm_name),
    provision_openshift_virt_source_kind: trim(cfg.source_kind) || 'DataSource',
    provision_openshift_virt_source_name: trim(cfg.source_name) || 'rhel9',
    provision_openshift_virt_source_namespace:
      trim(cfg.source_namespace) || 'openshift-virtualization-os-images',
    provision_openshift_virt_preference: trim(cfg.preference) || 'rhel.9',
    provision_openshift_virt_instance_type: trim(cfg.instance_type) || 'custom',
    provision_openshift_virt_cpu_cores: asInt(cfg.cpu_cores, 2),
    provision_openshift_virt_memory: trim(cfg.memory) || '4Gi',
    provision_openshift_virt_root_disk_size: trim(cfg.root_disk_size) || '40Gi',
    provision_openshift_virt_storage_class: trim(cfg.storage_class) || '',
    provision_openshift_virt_network_mode: networkMode,
    provision_openshift_virt_network_name: trim(cfg.network_name) || 'lan',
    provision_openshift_virt_multus_network_name: trim(cfg.multus_network_name),
    provision_openshift_virt_cloud_user: trim(cfg.cloud_user) || 'cloud-user',
    provision_openshift_virt_ssh_public_key: trim(cfg.ssh_public_key),
    // Contoller survey multiplechoice expects lowercase string tokens, not JSON booleans.
    provision_openshift_virt_enable_root_ssh: asBool(cfg.enable_root_ssh, false) ? 'true' : 'false',
    provision_openshift_virt_interface_name: trim(cfg.interface_name) || 'eth0',
    provision_openshift_virt_static_ip: useStatic ? trim(cfg.static_ip) : '',
    provision_openshift_virt_prefix_length: asInt(cfg.prefix_length, 24),
    provision_openshift_virt_gateway: useStatic ? trim(cfg.gateway) : '',
    provision_openshift_virt_dns_servers: useStatic ? dns.join(',') : '',
    provision_openshift_virt_app_label: trim(cfg.app_label) || trim(cfg.vm_name),
    provision_openshift_virt_start: asBool(cfg.start, true) ? 'true' : 'false',
    provision_openshift_virt_wait_timeout: asInt(cfg.wait_timeout, 3600)
  });
}

export function buildOpenshiftVirtEffectiveConfig(formData = {}, opts = {}) {
  const cfg = resolveOpenshiftVirtFormConfig(formData);
  const ansibleVars = mapOpenshiftVirtFormToAnsibleVars(formData, opts);
  const networkMode = ansibleVars.provision_openshift_virt_network_mode;
  const useStatic = Boolean(ansibleVars.provision_openshift_virt_static_ip);
  const env = ansibleVars.env || resolveActiveEnvironment(formData, opts);
  const envHost = opts.envApiHost
    || (opts.repoDir && env ? readEnvOpenShiftApiHost(opts.repoDir, env) : null);

  return {
    summary: {
      env: env || null,
      apiHost: envHost?.apiHost || null,
      apiHostSource: envHost?.ok
        ? `group_vars/all/${env}/${envHost.sourceFile || 'infra_config_vars.yml'} (Step 1 environment)`
        : null,
      authSource: 'group_vars/all/{{ env }}/vault_openshift.yml → K8S_AUTH_*',
      vmName: ansibleVars.provision_openshift_virt_vm_name,
      namespace: ansibleVars.provision_openshift_virt_namespace,
      dataSource: `${ansibleVars.provision_openshift_virt_source_namespace}/${ansibleVars.provision_openshift_virt_source_name}`,
      cpu: ansibleVars.provision_openshift_virt_cpu_cores,
      memory: ansibleVars.provision_openshift_virt_memory,
      disk: `${ansibleVars.provision_openshift_virt_root_disk_size} · ${ansibleVars.provision_openshift_virt_storage_class}`,
      networkMode,
      networkAttachment: networkMode === 'bridge'
        ? ansibleVars.provision_openshift_virt_multus_network_name
        : `pod (${ansibleVars.provision_openshift_virt_network_name || 'default'})`,
      addressing: useStatic
        ? `${ansibleVars.provision_openshift_virt_static_ip}/${ansibleVars.provision_openshift_virt_prefix_length}`
        : 'DHCP / cloud-init default',
      gateway: useStatic ? ansibleVars.provision_openshift_virt_gateway : '',
      dns: useStatic ? ansibleVars.provision_openshift_virt_dns_servers : '',
      sshPublicKeySet: Boolean(ansibleVars.provision_openshift_virt_ssh_public_key)
    },
    form: cfg,
    ansibleVars,
    envHost,
    advancedVariableMap: Object.entries(ansibleVars)
      .filter(([key]) => key === 'env' || key.startsWith('provision_openshift_virt_'))
      .map(([ansible, value]) => ({ ansible, value }))
  };
}

export function validateOpenshiftVirtLaunchConfig(formData = {}, opts = {}) {
  const env = resolveActiveEnvironment(formData, opts);
  const envHost = opts.repoDir && env
    ? readEnvOpenShiftApiHost(opts.repoDir, env)
    : (opts.envApiHost || null);
  const effective = buildOpenshiftVirtEffectiveConfig(formData, {
    ...opts,
    envApiHost: envHost
  });
  const v = effective.ansibleVars;
  const errors = [];
  const warnings = [];

  if (!env) {
    errors.push(
      'Step 1 Environment Type is required. Contoller launch uses that value as env.'
    );
  }
  if (envHost && !envHost.ok) {
    errors.push(envHost.error);
  }

  if (!v.provision_openshift_virt_vm_name) errors.push('VM name is required.');
  if (!v.provision_openshift_virt_namespace) errors.push('Namespace is required.');
  if (!v.provision_openshift_virt_ssh_public_key) {
    errors.push('SSH public key is required so you can reach the VM after it starts.');
  } else {
    const keyProblem = sshPublicKeyProblem(v.provision_openshift_virt_ssh_public_key);
    if (keyProblem) errors.push(sshPublicKeyMessage(keyProblem));
  }
  if (!v.provision_openshift_virt_memory) errors.push('Memory is required.');
  if (!v.provision_openshift_virt_root_disk_size) errors.push('Root disk size is required.');
  if (!v.provision_openshift_virt_storage_class) errors.push('Storage class is required.');

  const mode = v.provision_openshift_virt_network_mode;
  if (!['bridge', 'masquerade', 'pod', 'multus'].includes(mode)) {
    errors.push(`Unsupported network mode: ${mode}`);
  }
  if (mode === 'bridge' || mode === 'multus') {
    if (!v.provision_openshift_virt_multus_network_name) {
      errors.push('Multus NetworkAttachmentDefinition is required for bridge networking.');
    } else if (!v.provision_openshift_virt_multus_network_name.includes('/')) {
      warnings.push(
        'Multus network should usually be namespace/name (example: ado-built-vm/br-ex-network).'
      );
    }
  }
  if (v.provision_openshift_virt_static_ip) {
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(v.provision_openshift_virt_static_ip)) {
      errors.push('Static IP must look like an IPv4 address (example: 192.0.2.90).');
    }
    if (!v.provision_openshift_virt_gateway) {
      warnings.push('Static IP is set without a gateway.');
    }
    if (!v.provision_openshift_virt_dns_servers) {
      warnings.push('Static IP is set without DNS servers.');
    }
  }

  if (trim((formData.component_config || {}).openshift_virt?.api_token)
    || trim((formData.openshift || {}).token)) {
    warnings.push(
      'Form OpenShift token is ignored for Contoller launch. '
      + 'Auth uses the Step 1 environment vault_openshift.yml via K8S_AUTH_*.'
    );
  }

  warnings.push(...surveyChoiceWarnings(v));

  const stale = detectStaleSatelliteDefaults(opts.groupVarsSnapshot || {}, v);
  warnings.push(...stale.warnings);

  for (const key of AUTH_EXTRA_VAR_BLOCKLIST) {
    if (Object.prototype.hasOwnProperty.call(v, key)) {
      errors.push(`Internal error: auth key ${key} must not appear in launch variables.`);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    effective,
    canLaunch: errors.length === 0
  };
}

export function detectStaleSatelliteDefaults(groupVarsSnapshot = {}, effectiveVars = {}) {
  const warnings = [];
  const hits = [];
  for (const [key, badValues] of Object.entries(STALE_SATELLITE_MARKERS)) {
    const found = groupVarsSnapshot[key];
    if (found === undefined || found === null) continue;
    const foundStr = String(found);
    if (badValues.some((bad) => foundStr === String(bad))) {
      const effective = effectiveVars[key];
      hits.push({ key, groupVars: foundStr, effective });
      if (String(effective) !== foundStr) {
        warnings.push(
          `Generated group_vars still has ${key}=${foundStr} (Satellite-oriented leftover). `
          + `Launch will send ${key}=${effective} as Contoller extra_vars so the job does not use the stale value.`
        );
      } else {
        warnings.push(
          `Effective value for ${key} still matches Satellite leftover ${foundStr}. Confirm this is intentional.`
        );
      }
    }
  }
  return { warnings, hits };
}

export function buildControllerLaunchPayload(formData = {}, opts = {}) {
  const validation = validateOpenshiftVirtLaunchConfig(formData, opts);
  const extraVars = stripAuthFromExtraVars({ ...validation.effective.ansibleVars });

  return {
    validation,
    launch: {
      jobTemplatePlaybook: PROVISION_VIRT_JT_PLAYBOOK,
      jobTemplateNameHint: PROVISION_VIRT_JT_NAME_HINT,
      extra_vars: extraVars
    },
    collectionNotes: {
      acceptsNetworkModeOverride: true,
      acceptsMultusNetworkNameOverride: true,
      surveyOmitsNetworkMode: true,
      surveyOmitsMultusNetworkName: true,
      playbookDefaultNetworkMode: 'masquerade',
      playbookDefaultMultus: 'ado-built-vm/br-ex-network',
      envGenSatelliteDefaults: true,
      authFromStep1EnvironmentFiles: true,
      mitigation:
        'Launch extra_vars include Step 1 env + VM settings only. '
        + 'OpenShift auth stays in group_vars/all/{{ env }}/ (ACM pattern).'
    }
  };
}

export function matchesPhaseATarget(formData = {}, opts = {}) {
  const v = mapOpenshiftVirtFormToAnsibleVars(formData, opts);
  const t = PHASE_A_LAUNCH_TARGET;
  const checks = [
    ['env', v.env, 'prod'],
    ['vm_name', v.provision_openshift_virt_vm_name, t.vm_name],
    ['namespace', v.provision_openshift_virt_namespace, t.namespace],
    ['source_name', v.provision_openshift_virt_source_name, t.source_name],
    ['source_namespace', v.provision_openshift_virt_source_namespace, t.source_namespace],
    ['cpu', v.provision_openshift_virt_cpu_cores, t.cpu_cores],
    ['memory', v.provision_openshift_virt_memory, t.memory],
    ['disk', v.provision_openshift_virt_root_disk_size, t.root_disk_size],
    ['storage_class', v.provision_openshift_virt_storage_class, t.storage_class],
    ['network_mode', v.provision_openshift_virt_network_mode, t.network_mode],
    ['multus', v.provision_openshift_virt_multus_network_name, t.multus_network_name],
    ['static_ip', v.provision_openshift_virt_static_ip, t.static_ip],
    ['gateway', v.provision_openshift_virt_gateway, t.gateway],
    ['dns', v.provision_openshift_virt_dns_servers, t.dns_servers]
  ];
  const mismatches = checks
    .filter(([, actual, expected]) => String(actual) !== String(expected))
    .map(([field, actual, expected]) => ({ field, actual, expected }));
  return { ok: mismatches.length === 0, mismatches, effective: v };
}

export function applyPhaseATargetToVirtConfig(existing = {}) {
  return {
    ...OPENSHIFT_VIRT_FORM_DEFAULTS,
    ...existing,
    ...PHASE_A_LAUNCH_TARGET,
    hostname: PHASE_A_LAUNCH_TARGET.vm_name,
    app_label: PHASE_A_LAUNCH_TARGET.vm_name
  };
}
