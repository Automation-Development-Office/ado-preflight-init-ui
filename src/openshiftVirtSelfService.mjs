/**
 * OpenShift Virt VM — Self Service template policy (form side).
 *
 * The VM form configures two Controller job templates that run the same playbook and
 * role: the Advanced template ("ADO | Provision OpenShift Virt VM", the existing form)
 * and "ADO | Create VM — Self Service". This module owns the Self Service policy that
 * Preflight writes to `component_config.openshift_virt.self_service`. Bootstrap
 * (`bootstrap_generate_env_vars`) turns it into `openshift_virt_self_service_policy`;
 * the playbook enforces it. Keep the shape in step with
 * `normalize_virt_self_service` in the ado collection.
 *
 * Not offered, because the role does not support them: PVC/DataVolume/ISO boot,
 * extra disks, scheduling, start/stop of an existing VM, Windows.
 */

import { sshPublicKeyMessage, sshPublicKeyProblem } from './sshPublicKey.mjs';

export const SELF_SERVICE_JT_SUFFIX = 'Create VM \u2014 Self Service';

export const SELF_SERVICE_SIZE_LABELS = ['Small', 'Medium', 'Large'];

export const SELF_SERVICE_DEFAULT_SIZE_TYPES = {
  Small: 'u1.medium',
  Medium: 'u1.large',
  Large: 'u1.xlarge'
};

const DNS_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;

function text(value) {
  return value === undefined || value === null ? '' : String(value).trim();
}

/** Job template name for an organization, as Bootstrap generates it. */
export function selfServiceJobTemplateName(organization = 'ADO') {
  return `${text(organization) || 'ADO'} | ${SELF_SERVICE_JT_SUFFIX}`;
}

/**
 * Approved defaults come from the VM form, so both templates build the same kind of VM.
 * No passwords: Self Service guests log in with the SSH key.
 */
export function selfServiceDefaultsFromVirtConfig(virt = {}) {
  const mode = text(virt.network_mode).toLowerCase() || 'bridge';
  return {
    storage_class: text(virt.storage_class),
    network_mode: mode,
    multus_network_name: mode === 'masquerade' ? '' : text(virt.multus_network_name),
    root_disk_size: text(virt.root_disk_size),
    source_namespace: text(virt.source_namespace) || 'openshift-virtualization-os-images',
    cloud_user: text(virt.cloud_user) || 'cloud-user',
    ssh_public_key: text(virt.ssh_public_key)
  };
}

function normalizeImages(images) {
  const seen = new Set();
  const out = [];
  for (const item of Array.isArray(images) ? images : []) {
    const id = text(item?.id);
    const preference = text(item?.preference);
    if (!id || !preference || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, label: text(item?.label) || id, preference });
  }
  return out;
}

function normalizeSizes(sizes) {
  const byLabel = new Map();
  for (const item of Array.isArray(sizes) ? sizes : []) {
    const label = text(item?.label);
    if (label && !byLabel.has(label)) {
      byLabel.set(label, { label, instance_type: text(item?.instance_type) });
    }
  }
  return SELF_SERVICE_SIZE_LABELS.map(
    (label) => byLabel.get(label) || { label, instance_type: '' }
  );
}

function normalizeNamespaces(namespaces) {
  const out = [];
  for (const item of Array.isArray(namespaces) ? namespaces : []) {
    const name = text(item);
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

/**
 * Policy shape stored in the preflight JSON. `defaults` always mirrors the VM form.
 */
export function normalizeSelfService(raw, virt = {}) {
  const value = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return {
    enabled: value.enabled === true,
    images: normalizeImages(value.images),
    sizes: normalizeSizes(value.sizes),
    namespaces: normalizeNamespaces(value.namespaces),
    defaults: selfServiceDefaultsFromVirtConfig(virt)
  };
}

/**
 * Starting policy when someone first turns Self Service on. Images are the Linux images
 * the form already offers; sizes use the standard profiles when the cluster has them.
 */
export function startingSelfService(
  virt = {},
  { images = [], instanceTypes = [], instanceTypesDetected = false } = {}
) {
  // Only a list read from the cluster can rule a standard profile out. The built-in fallback
  // list is short and is not evidence that the cluster lacks a profile.
  const available = new Set((instanceTypes || []).map((type) => type.id));
  const checkAgainstCluster = instanceTypesDetected === true && available.size > 0;
  const sizes = SELF_SERVICE_SIZE_LABELS.map((label) => {
    const wanted = SELF_SERVICE_DEFAULT_SIZE_TYPES[label];
    return {
      label,
      instance_type: !checkAgainstCluster || available.has(wanted) ? wanted : ''
    };
  });
  const chosen = (images || []).filter((image) => image.ready !== false).slice(0, 2);
  const namespace = text(virt.namespace);
  return normalizeSelfService(
    {
      enabled: true,
      images: chosen.map((image) => ({
        id: image.id,
        label: image.label || image.id,
        preference: image.preference
      })),
      sizes,
      namespaces: namespace ? [namespace] : []
    },
    virt
  );
}

/**
 * Keep `defaults` equal to the VM form. Call after any change to the openshift_virt
 * config. Does nothing when Self Service has never been configured, so the preflight
 * JSON stays unchanged for everyone who does not use it.
 */
export function syncSelfServiceDefaults(data) {
  const virt = data?.component_config?.openshift_virt;
  if (!virt || typeof virt.self_service !== 'object' || virt.self_service === null) return data;
  virt.self_service = normalizeSelfService(virt.self_service, virt);
  return data;
}

/** Problems that stop the template being generated, and notes the person should read. */
export function validateSelfService(raw, virt = {}) {
  const policy = normalizeSelfService(raw, virt);
  if (!policy.enabled) return { errors: [], warnings: [], policy };

  const errors = [];
  const warnings = [];

  if (!policy.images.length) {
    errors.push('Choose at least one approved operating system image.');
  }
  for (const size of policy.sizes) {
    if (!size.instance_type || size.instance_type === 'custom') {
      errors.push(`Choose a profile for the ${size.label} size. Custom CPU and memory is only in the Advanced template.`);
    }
  }
  if (!policy.namespaces.length) {
    errors.push('Add at least one project (namespace) people may create VMs in.');
  }
  for (const name of policy.namespaces) {
    if (name.length > 63 || !DNS_LABEL.test(name)) {
      errors.push(`Project "${name}" is not a valid namespace name (lowercase letters, numbers and hyphens).`);
    }
  }
  const { defaults } = policy;
  if (!defaults.root_disk_size) {
    errors.push('Set a root disk size in the VM form above. Self Service VMs all use it.');
  }
  if (defaults.network_mode !== 'masquerade' && !defaults.multus_network_name) {
    errors.push('Bridge networking needs a network attachment in the VM form above. Pick one, or use Masquerade.');
  }

  const keyProblem = sshPublicKeyProblem(defaults.ssh_public_key);
  if (keyProblem) errors.push(sshPublicKeyMessage(keyProblem));
  if (!defaults.ssh_public_key) {
    warnings.push('No SSH public key is set in the VM form. Self Service VMs have no passwords, so nobody could log in.');
  }
  if (!defaults.storage_class) {
    warnings.push('No storage class is set. The cluster default storage class will be used.');
  }
  warnings.push('Self Service guests use DHCP for their address. There is no address pool in the policy.');
  return { errors, warnings, policy };
}

/** One line for the form: what the Self Service template will offer. */
export function selfServiceSummary(raw, virt = {}) {
  const policy = normalizeSelfService(raw, virt);
  if (!policy.enabled) return 'Not enabled.';
  return `${policy.images.length} image${policy.images.length === 1 ? '' : 's'}, `
    + `${policy.sizes.filter((s) => s.instance_type).length} sizes, `
    + `${policy.namespaces.length} project${policy.namespaces.length === 1 ? '' : 's'}.`;
}
