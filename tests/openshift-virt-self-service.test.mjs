import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SELF_SERVICE_DEFAULT_SIZE_TYPES,
  SELF_SERVICE_SIZE_LABELS,
  normalizeSelfService,
  selfServiceDefaultsFromVirtConfig,
  selfServiceJobTemplateName,
  selfServiceSummary,
  startingSelfService,
  syncSelfServiceDefaults,
  validateSelfService
} from '../src/openshiftVirtSelfService.mjs';
import {
  PROVISION_VIRT_JT_NAME_HINT,
  PROVISION_VIRT_JT_PLAYBOOK
} from '../src/openshiftVirtProvisioning.mjs';
import { STATIC_GUEST_OS_IMAGES, STATIC_INSTANCE_TYPES } from '../src/ocpVirtDiscovery.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ADO_JT_DIR = path.join(HERE, '..', '..', 'ado', 'roles', 'bootstrap_controller', 'files', 'job_templates');

const virt = (changes = {}) => ({
  namespace: 'team-a',
  storage_class: 'rbd',
  network_mode: 'bridge',
  multus_network_name: 'team-a/br-ex',
  root_disk_size: '30Gi',
  source_namespace: 'openshift-virtualization-os-images',
  cloud_user: 'cloud-user',
  ssh_public_key: 'ssh-ed25519 AAAA-example',
  ...changes
});

const complete = (changes = {}) => ({
  enabled: true,
  images: [{ id: 'rhel9', label: 'RHEL 9', preference: 'rhel.9' }],
  sizes: SELF_SERVICE_SIZE_LABELS.map((label) => ({ label, instance_type: SELF_SERVICE_DEFAULT_SIZE_TYPES[label] })),
  namespaces: ['team-a'],
  ...changes
});

test('the template name keeps the Advanced lookup unambiguous', () => {
  assert.equal(selfServiceJobTemplateName('DEV'), 'DEV | Create VM \u2014 Self Service');
  assert.equal(selfServiceJobTemplateName(''), 'ADO | Create VM \u2014 Self Service');
  // Preflight finds the Advanced template by this hint; the Self Service name must not match it.
  assert.equal(selfServiceJobTemplateName('DEV').includes(PROVISION_VIRT_JT_NAME_HINT), false);
});

test('approved defaults come from the VM form and never carry a password', () => {
  const defaults = selfServiceDefaultsFromVirtConfig(virt({ cloud_user_password: 'x', root_password: 'y' }));
  assert.deepEqual(defaults, {
    storage_class: 'rbd',
    network_mode: 'bridge',
    multus_network_name: 'team-a/br-ex',
    root_disk_size: '30Gi',
    source_namespace: 'openshift-virtualization-os-images',
    cloud_user: 'cloud-user',
    ssh_public_key: 'ssh-ed25519 AAAA-example'
  });
  assert.equal(JSON.stringify(defaults).includes('password'), false);
});

test('masquerade has no network attachment and blanks fall back to safe defaults', () => {
  const defaults = selfServiceDefaultsFromVirtConfig({ network_mode: 'Masquerade', multus_network_name: 'a/b' });
  assert.equal(defaults.network_mode, 'masquerade');
  assert.equal(defaults.multus_network_name, '');
  assert.equal(defaults.cloud_user, 'cloud-user');
  assert.equal(defaults.source_namespace, 'openshift-virtualization-os-images');
});

test('normalize keeps the three size labels, drops duplicates and blanks', () => {
  const policy = normalizeSelfService({
    enabled: true,
    images: [{ id: 'rhel9', preference: 'rhel.9' }, { id: 'rhel9', preference: 'rhel.9' }, { id: '', preference: 'x' }, { id: 'a' }],
    sizes: [{ label: 'Medium', instance_type: 'u1.large' }, { label: 'Odd', instance_type: 'u1.small' }],
    namespaces: ['team-a', ' team-a ', '', 'team-b']
  }, virt());
  assert.deepEqual(policy.images.map((i) => i.id), ['rhel9']);
  assert.deepEqual(policy.sizes.map((s) => s.label), SELF_SERVICE_SIZE_LABELS);
  assert.equal(policy.sizes.find((s) => s.label === 'Medium').instance_type, 'u1.large');
  assert.equal(policy.sizes.find((s) => s.label === 'Small').instance_type, '');
  assert.deepEqual(policy.namespaces, ['team-a', 'team-b']);
  assert.equal(policy.enabled, true);
});

test('only an explicit true enables it', () => {
  for (const value of [undefined, false, 'true', 1, null]) {
    assert.equal(normalizeSelfService({ enabled: value }, virt()).enabled, false, String(value));
  }
});

test('policy keys match what the collection normalizer reads', () => {
  const policy = normalizeSelfService(complete(), virt());
  assert.deepEqual(Object.keys(policy).sort(), ['defaults', 'enabled', 'images', 'namespaces', 'sizes']);
  const overlay = path.join(
    HERE, '..', '..', 'ado', 'roles', 'bootstrap_generate_env_vars', 'files', 'overlay_preflight_component_values.py'
  );
  if (!fs.existsSync(overlay)) return; // ado checkout not beside this repo
  const source = fs.readFileSync(overlay, 'utf8');
  const start = source.indexOf('def normalize_virt_self_service');
  const body = source.slice(start, source.indexOf('install_aap = as_bool(', start));
  for (const key of Object.keys(policy.defaults)) {
    assert.ok(body.includes(`"${key}"`), `collection reads defaults.${key}`);
  }
  for (const key of ['images', 'sizes', 'namespaces', 'defaults', 'enabled']) {
    assert.ok(body.includes(`"${key}"`), `collection reads ${key}`);
  }
});

test('first enable seeds ready Linux images, standard sizes and the form namespace', () => {
  const policy = startingSelfService(virt(), { images: STATIC_GUEST_OS_IMAGES, instanceTypes: STATIC_INSTANCE_TYPES });
  assert.equal(policy.enabled, true);
  assert.ok(policy.images.length >= 1 && policy.images.length <= 2);
  assert.deepEqual(policy.namespaces, ['team-a']);
  assert.deepEqual(
    policy.sizes.map((s) => s.instance_type),
    SELF_SERVICE_SIZE_LABELS.map((label) => SELF_SERVICE_DEFAULT_SIZE_TYPES[label])
  );
  assert.deepEqual(validateSelfService(policy, virt()).errors, []);
});

test('first enable leaves a size blank when the cluster does not have the standard profile', () => {
  const policy = startingSelfService(virt(), {
    images: STATIC_GUEST_OS_IMAGES,
    instanceTypes: [{ id: 'u1.large', series: 'u1', size: 'large' }],
    instanceTypesDetected: true
  });
  assert.equal(policy.sizes.find((s) => s.label === 'Medium').instance_type, 'u1.large');
  assert.equal(policy.sizes.find((s) => s.label === 'Small').instance_type, '');
  assert.ok(validateSelfService(policy, virt()).errors.some((e) => /Small size/.test(e)));
});

test('the built-in fallback list never blanks a standard size', () => {
  const policy = startingSelfService(virt(), { images: STATIC_GUEST_OS_IMAGES, instanceTypes: STATIC_INSTANCE_TYPES });
  assert.equal(policy.sizes.every((s) => s.instance_type), true);
});

test('not-ready images are not preselected', () => {
  const policy = startingSelfService(virt(), {
    images: [{ id: 'rhel8', label: 'RHEL 8', preference: 'rhel.8', ready: false }, { id: 'rhel9', label: 'RHEL 9', preference: 'rhel.9', ready: true }],
    instanceTypes: STATIC_INSTANCE_TYPES
  });
  assert.deepEqual(policy.images.map((i) => i.id), ['rhel9']);
});

test('sync leaves the preflight JSON untouched when Self Service was never configured', () => {
  const data = { component_config: { openshift_virt: virt() } };
  const before = JSON.stringify(data);
  syncSelfServiceDefaults(data);
  assert.equal(JSON.stringify(data), before);
  assert.deepEqual(syncSelfServiceDefaults({}), {});
  assert.deepEqual(syncSelfServiceDefaults(null), null);
});

test('sync keeps approved defaults equal to the VM form and keeps the chosen lists', () => {
  const data = { component_config: { openshift_virt: { ...virt(), self_service: complete() } } };
  syncSelfServiceDefaults(data);
  assert.equal(data.component_config.openshift_virt.self_service.defaults.storage_class, 'rbd');
  data.component_config.openshift_virt.storage_class = 'ceph';
  data.component_config.openshift_virt.network_mode = 'masquerade';
  syncSelfServiceDefaults(data);
  const next = data.component_config.openshift_virt.self_service;
  assert.equal(next.defaults.storage_class, 'ceph');
  assert.equal(next.defaults.network_mode, 'masquerade');
  assert.equal(next.defaults.multus_network_name, '');
  assert.deepEqual(next.namespaces, ['team-a']);
  assert.equal(next.images.length, 1);
});

test('a disabled policy has nothing to fix', () => {
  const result = validateSelfService({ enabled: false }, virt());
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
});

test('an incomplete enabled policy lists what is missing', () => {
  const result = validateSelfService({ enabled: true }, virt({ root_disk_size: '', multus_network_name: '' }));
  const text = result.errors.join('\n');
  assert.match(text, /at least one approved operating system image/);
  assert.match(text, /Small size/);
  assert.match(text, /Medium size/);
  assert.match(text, /Large size/);
  assert.match(text, /at least one project/);
  assert.match(text, /root disk size/);
  assert.match(text, /network attachment/);
});

test('custom is refused as a size and invalid project names are named', () => {
  const sizes = SELF_SERVICE_SIZE_LABELS.map((label) => ({ label, instance_type: 'custom' }));
  const result = validateSelfService(complete({ sizes, namespaces: ['Team_A', 'ok-name', `a${'b'.repeat(63)}`] }), virt());
  assert.ok(result.errors.some((e) => /Advanced template/.test(e)));
  assert.ok(result.errors.some((e) => e.includes('"Team_A"')));
  assert.equal(result.errors.some((e) => e.includes('"ok-name"')), false);
  assert.ok(result.errors.some((e) => /abbbb/.test(e)));
});

test('masquerade needs no network attachment', () => {
  const result = validateSelfService(complete(), virt({ network_mode: 'masquerade', multus_network_name: '' }));
  assert.deepEqual(result.errors, []);
});

test('a missing SSH key and storage class are warnings, and DHCP is always stated', () => {
  const result = validateSelfService(complete(), virt({ ssh_public_key: '', storage_class: '' }));
  assert.deepEqual(result.errors, []);
  const text = result.warnings.join('\n');
  assert.match(text, /nobody could log in/);
  assert.match(text, /cluster default storage class/);
  assert.match(text, /DHCP/);
});

test('summary is plain', () => {
  assert.equal(selfServiceSummary({ enabled: false }, virt()), 'Not enabled.');
  assert.equal(selfServiceSummary(complete(), virt()), '1 image, 3 sizes, 1 project.');
});

test('the ado Self Service template matches this form contract', () => {
  const file = path.join(ADO_JT_DIR, 'ado-create-vm-self-service-bootstrap.jt.yml');
  if (!fs.existsSync(file)) return; // ado checkout not beside this repo
  const yaml = fs.readFileSync(file, 'utf8');
  assert.ok(yaml.includes(PROVISION_VIRT_JT_PLAYBOOK), 'same playbook as the Advanced template');
  assert.ok(yaml.includes(`name: ${selfServiceJobTemplateName('ADO')}`));
  assert.match(yaml, /ask_variables_on_launch: false/);
  assert.match(yaml, /ado_vm_template_mode: self_service/);
  const variables = [...yaml.matchAll(/variable: (\S+)/g)].map((m) => m[1]);
  for (const advancedOnly of [
    'provision_openshift_virt_instance_type', 'provision_openshift_virt_cpu_cores', 'provision_openshift_virt_memory',
    'provision_openshift_virt_storage_class', 'provision_openshift_virt_cloud_user_password', 'provision_openshift_virt_static_ip'
  ]) {
    assert.equal(variables.includes(advancedOnly), false, advancedOnly);
  }
  assert.ok(variables.includes('provision_openshift_virt_size'));
});

test('the Advanced launch path still targets the existing Advanced template', () => {
  assert.equal(PROVISION_VIRT_JT_NAME_HINT, 'Provision OpenShift Virt VM');
  assert.equal(PROVISION_VIRT_JT_PLAYBOOK, 'playbooks/provision/ado-provision-openshift-virt-vm-bootstrap.yml');
});

test('the server keeps approved defaults in step when it hydrates the config', () => {
  const server = fs.readFileSync(path.join(HERE, '..', 'server.js'), 'utf8');
  const start = server.indexOf('function hydrateSelectedComponentConfigs(data)');
  const body = server.slice(start, server.indexOf('stampDerivedManualFlags(data);', start));
  assert.ok(body.includes('syncSelfServiceDefaults(data)'));
});

test('the form never stores passwords or custom sizing for Self Service', () => {
  const app = fs.readFileSync(path.join(HERE, '..', 'src', 'App.jsx'), 'utf8');
  const start = app.indexOf('const renderSelfServiceSection');
  const body = app.slice(start, app.indexOf('const renderOpenshiftVirtConfig', start));
  assert.ok(start > 0 && body.length > 500);
  assert.equal(/password|cpu_cores|memory|static_ip/i.test(body), false);
});
