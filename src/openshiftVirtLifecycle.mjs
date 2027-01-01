/**
 * OpenShift Virtualization VM lifecycle options for Preflight.
 *
 * Phase 1 offers Single VM (the existing form) and Bulk VM Provisioning.
 * Later options are listed so the catalog can grow without renaming ids.
 * Discovery stays in session state; this module only reads a discovery result
 * when it is passed in. Pure. No I/O.
 */

import { intToIpv4, ipv4ToInt, parseIpv4 } from './nodeConnectivity.mjs';

export const OPENSHIFT_VIRT_PHASE1_OPTIONS = Object.freeze(['single_vm', 'bulk_vm']);

export const OPENSHIFT_VIRT_LATER_OPTIONS = Object.freeze([
  'vm_migration',
  'self_service_provisioning',
  'vm_lifecycle_operations',
  'vm_backup_restore',
  'vm_templates_images',
  'guest_configuration',
  'vm_snapshots_cloning'
]);

export const OPENSHIFT_VIRT_OPTION_LABELS = Object.freeze({
  single_vm: 'Single VM',
  bulk_vm: 'Bulk VM Provisioning',
  vm_migration: 'VM Migration',
  self_service_provisioning: 'Self-Service Provisioning',
  vm_lifecycle_operations: 'VM Lifecycle Operations',
  vm_backup_restore: 'VM Backup & Restore',
  vm_templates_images: 'VM Templates & Images',
  guest_configuration: 'Guest Configuration',
  vm_snapshots_cloning: 'VM Snapshots & Cloning'
});

export const OPENSHIFT_VIRT_SINGLE_PLAYBOOK =
  'playbooks/provision/ado-provision-openshift-virt-vm-bootstrap.yml';

export const OPENSHIFT_VIRT_BULK_PLAYBOOK =
  'playbooks/provision/ado-provision-openshift-virt-vms-bootstrap.yml';

export const OPENSHIFT_VIRT_BULK_DEFAULTS = Object.freeze({
  name_prefix: 'rhel-vm',
  count: 3,
  start_index: 1,
  index_width: 2,
  namespace: '',
  dns_domain: '',
  start_ip: '',
  end_ip: '',
  use_static_ip: true,
  vms: []
});

const DNS_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;

function text(value) {
  return String(value == null ? '' : value).trim();
}

function asInt(value, fallback) {
  const n = Number(value);
  return Number.isInteger(n) ? n : fallback;
}

/** Saved options, or Single VM when an older export has none. */
export function openshiftVirtSelectedOptions(data = {}) {
  const raw = data?.component_options?.openshift_virt;
  if (!Array.isArray(raw)) return ['single_vm'];
  return raw.map(String).filter((id) => OPENSHIFT_VIRT_PHASE1_OPTIONS.includes(id));
}

export function openshiftVirtOptionLabel(option) {
  return OPENSHIFT_VIRT_OPTION_LABELS[option] || option;
}

export function bulkConfigFrom(cfg = {}) {
  const bulk = cfg?.bulk && typeof cfg.bulk === 'object' ? cfg.bulk : {};
  return {
    ...OPENSHIFT_VIRT_BULK_DEFAULTS,
    ...bulk,
    vms: Array.isArray(bulk.vms) ? bulk.vms.map((vm) => ({ ...vm })) : []
  };
}

export function formatVmIndex(index, width) {
  const w = Math.max(1, asInt(width, 2));
  return String(index).padStart(w, '0');
}

export function generatedVmName(prefix, index, width) {
  const base = text(prefix).toLowerCase() || 'rhel-vm';
  return `${base}-${formatVmIndex(index, width)}`;
}

export function hostnameFor(vmName, dnsDomain) {
  const name = text(vmName);
  const domain = text(dnsDomain).replace(/^\.+/, '');
  return domain ? `${name}.${domain}` : name;
}

/** Inclusive IPv4 list. Empty when either end is blank. */
export function expandIpRange(start, end) {
  const startIp = parseIpv4(start);
  const endIp = parseIpv4(end);
  if (!startIp && !endIp) return { ok: true, addresses: [], message: '' };
  if (!startIp || !endIp) {
    return { ok: false, addresses: [], message: 'Enter both a start IP and an end IP, or leave both blank for DHCP.' };
  }
  const startInt = ipv4ToInt(startIp);
  const endInt = ipv4ToInt(endIp);
  if (startInt > endInt) {
    return { ok: false, addresses: [], message: 'The start IP must be less than or equal to the end IP.' };
  }
  const count = endInt - startInt + 1;
  if (count > 256) {
    return { ok: false, addresses: [], message: 'An IP range is limited to 256 addresses.' };
  }
  const addresses = [];
  for (let n = startInt; n <= endInt; n += 1) addresses.push(intToIpv4(n));
  return { ok: true, addresses, message: '' };
}

function sharedFromSingle(cfg = {}) {
  return {
    namespace: text(cfg.namespace) || 'ado-built-vm',
    source_name: text(cfg.source_name) || 'rhel9',
    source_namespace: text(cfg.source_namespace) || 'openshift-virtualization-os-images',
    preference: text(cfg.preference) || 'rhel.9',
    instance_type: text(cfg.instance_type) || 'custom',
    cpu_cores: asInt(cfg.cpu_cores, 2),
    memory: text(cfg.memory) || '4Gi',
    storage_class: text(cfg.storage_class),
    root_disk_size: text(cfg.root_disk_size) || '40Gi',
    network_mode: text(cfg.network_mode).toLowerCase() || 'bridge',
    network_name: text(cfg.network_name) || 'lan',
    multus_network_name: text(cfg.multus_network_name),
    cloud_user: text(cfg.cloud_user) || 'cloud-user',
    ssh_public_key: text(cfg.ssh_public_key),
    prefix_length: asInt(cfg.prefix_length, 24),
    gateway: text(cfg.gateway),
    dns_servers: text(cfg.dns_servers),
    interface_name: text(cfg.interface_name) || 'eth0',
    start: cfg.start !== false
  };
}

/**
 * Build the reviewed VM list from bulk naming and the Single VM shared defaults.
 * Existing per-VM edits are kept when regenerate is false and the list already exists.
 */
export function generateBulkVms(cfg = {}, { regenerate = true } = {}) {
  const bulk = bulkConfigFrom(cfg);
  if (!regenerate && bulk.vms.length > 0) return bulk.vms;
  const shared = sharedFromSingle(cfg);
  const count = Math.max(1, Math.min(50, asInt(bulk.count, 3)));
  const startIndex = Math.max(0, asInt(bulk.start_index, 1));
  const useStatic = bulk.use_static_ip !== false && Boolean(text(bulk.start_ip) || text(bulk.end_ip));
  const range = useStatic ? expandIpRange(bulk.start_ip, bulk.end_ip) : { ok: true, addresses: [] };
  const namespace = text(bulk.namespace) || shared.namespace;
  const vms = [];
  for (let i = 0; i < count; i += 1) {
    const vmName = generatedVmName(bulk.name_prefix, startIndex + i, bulk.index_width);
    vms.push({
      vm_name: vmName,
      hostname: hostnameFor(vmName, bulk.dns_domain),
      namespace,
      static_ip: useStatic && range.ok ? (range.addresses[i] || '') : '',
      source_name: shared.source_name,
      source_namespace: shared.source_namespace,
      preference: shared.preference,
      instance_type: shared.instance_type,
      cpu_cores: shared.cpu_cores,
      memory: shared.memory,
      storage_class: shared.storage_class,
      root_disk_size: shared.root_disk_size,
      network_mode: shared.network_mode,
      network_name: shared.network_name,
      multus_network_name: shared.multus_network_name,
      cloud_user: shared.cloud_user,
      start: shared.start
    });
  }
  return vms;
}

export function applySharedBulkSettings(cfg = {}) {
  const shared = sharedFromSingle(cfg);
  const bulk = bulkConfigFrom(cfg);
  const namespace = text(bulk.namespace) || shared.namespace;
  return bulk.vms.map((vm) => ({
    ...vm,
    namespace,
    hostname: hostnameFor(vm.vm_name, bulk.dns_domain),
    source_name: shared.source_name,
    source_namespace: shared.source_namespace,
    preference: shared.preference,
    instance_type: shared.instance_type,
    cpu_cores: shared.cpu_cores,
    memory: shared.memory,
    storage_class: shared.storage_class,
    root_disk_size: shared.root_disk_size,
    network_mode: shared.network_mode,
    network_name: shared.network_name,
    multus_network_name: shared.multus_network_name,
    cloud_user: shared.cloud_user,
    start: shared.start
  }));
}

export function cloneBulkVm(vms, index) {
  const list = Array.isArray(vms) ? vms.map((vm) => ({ ...vm })) : [];
  const source = list[index];
  if (!source) return list;
  const base = text(source.vm_name) || 'vm';
  let n = 2;
  let name = `${base}-copy`;
  const taken = new Set(list.map((vm) => text(vm.vm_name)));
  while (taken.has(name)) {
    name = `${base}-copy-${n}`;
    n += 1;
  }
  list.splice(index + 1, 0, {
    ...source,
    vm_name: name,
    hostname: name,
    static_ip: ''
  });
  return list;
}

export function removeBulkVm(vms, index) {
  return (Array.isArray(vms) ? vms : []).filter((_, i) => i !== index);
}

function existingVmNames(discovery, namespace) {
  const ns = text(namespace);
  const items = discovery?.perNamespace?.[ns]?.virtualMachines?.items;
  if (!Array.isArray(items)) return [];
  return items.map((vm) => text(vm?.name)).filter(Boolean);
}

function vmQuota(discovery, namespace) {
  return discovery?.perNamespace?.[text(namespace)]?.vmCountLimit || null;
}

/**
 * Problems a person can fix before generating automation.
 * Discovery can list cluster VM names. It cannot prove a static IP is unused
 * outside OpenShift, so IP checks cover the reviewed list and the given range only.
 */
export function validateBulkVms(cfg = {}, discovery = null) {
  const bulk = bulkConfigFrom(cfg);
  const problems = [];
  const notes = [];
  const vms = bulk.vms;
  if (vms.length === 0) {
    problems.push('Generate the VM list and review it before Bootstrap.');
    return { problems, notes };
  }
  if (vms.length > 50) problems.push('Bulk provisioning is limited to 50 VMs in one list.');

  const names = new Map();
  const ips = new Map();
  const namespaces = new Set();
  vms.forEach((vm, index) => {
    const name = text(vm.vm_name);
    const row = `VM ${index + 1}`;
    if (!name) problems.push(`${row}: VM name is required.`);
    else if (!DNS_LABEL.test(name) || name.length > 63) {
      problems.push(`${row}: "${name}" is not a valid Kubernetes name.`);
    }
    if (name) {
      if (names.has(name)) problems.push(`Duplicate VM name "${name}".`);
      names.set(name, index);
    }
    const ns = text(vm.namespace);
    if (!ns) problems.push(`${row}: namespace is required.`);
    else namespaces.add(ns);
    const ip = text(vm.static_ip);
    if (ip) {
      if (!parseIpv4(ip)) problems.push(`${row}: "${ip}" is not a valid IPv4 address.`);
      else if (ips.has(ip)) problems.push(`Overlapping IP ${ip} on "${names.get(name) != null ? name : row}" and another VM.`);
      else ips.set(ip, name || row);
    }
  });

  const useStatic = bulk.use_static_ip !== false && vms.some((vm) => text(vm.static_ip));
  if (useStatic) {
    const range = expandIpRange(bulk.start_ip, bulk.end_ip);
    if (!range.ok) problems.push(range.message);
    else if (range.addresses.length > 0) {
      const allowed = new Set(range.addresses);
      vms.forEach((vm) => {
        const ip = text(vm.static_ip);
        if (ip && parseIpv4(ip) && !allowed.has(ip)) {
          problems.push(`IP ${ip} is outside the start–end range.`);
        }
      });
      if (range.addresses.length < vms.filter((vm) => text(vm.static_ip)).length) {
        problems.push('The IP range has fewer addresses than VMs with a static IP.');
      }
    }
    notes.push(
      'Static IPs come from the range you entered. Discovery can show cluster objects; it cannot prove an address is unused outside OpenShift.'
    );
  }

  namespaces.forEach((ns) => {
    const existing = new Set(existingVmNames(discovery, ns));
    vms.filter((vm) => text(vm.namespace) === ns).forEach((vm) => {
      if (existing.has(text(vm.vm_name))) {
        problems.push(`VM "${vm.vm_name}" already exists in namespace ${ns}.`);
      }
    });
    const quota = vmQuota(discovery, ns);
    if (quota && quota.hard !== undefined && quota.hard !== '') {
      const hard = Number(quota.hard);
      const used = Number(quota.used || 0);
      const adding = vms.filter((vm) => text(vm.namespace) === ns && !existing.has(text(vm.vm_name))).length;
      if (Number.isFinite(hard) && Number.isFinite(used) && used + adding > hard) {
        problems.push(
          `Namespace ${ns} quota ${quota.quota || ''} allows ${hard} VMs; ${used} exist and this list adds ${adding}.`
        );
      }
    }
  });

  const missingStorage = vms.filter((vm) => !text(vm.storage_class));
  if (missingStorage.length) {
    problems.push('Each VM needs a StorageClass. Set it on the Single VM form; bulk uses that shared default.');
  }

  return { problems: [...new Set(problems)], notes };
}

export function bulkReady(cfg = {}, discovery = null) {
  return validateBulkVms(cfg, discovery).problems.length === 0;
}
