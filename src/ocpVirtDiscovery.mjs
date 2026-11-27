/**
 * Read-only OpenShift discovery for the OpenShift Virt VM form.
 *
 * Pure parsing only: the server does the GETs, this module turns the lists into
 * the choices the form shows (namespaces, storage classes, network attachments,
 * guest OS images, instance-type profiles). No network access, no secrets.
 *
 * Anything that cannot be detected falls back to typing in the form. Detection
 * never changes a saved value by itself.
 */

/** Namespaces that are never a sensible place for a user VM. */
const SYSTEM_NAMESPACE = /^(kube-|openshift($|-)|default$)/;

export const DEFAULT_OS_IMAGES_NAMESPACE = 'openshift-virtualization-os-images';

export function ocpVirtDiscoveryPaths(sourceNamespace = DEFAULT_OS_IMAGES_NAMESPACE) {
  const ns = encodeURIComponent(String(sourceNamespace || DEFAULT_OS_IMAGES_NAMESPACE).trim());
  return {
    namespaces: '/api/v1/namespaces',
    networkAttachments: '/apis/k8s.cni.cncf.io/v1/network-attachment-definitions',
    dataSources: `/apis/cdi.kubevirt.io/v1beta1/namespaces/${ns}/datasources`,
    instanceTypes: '/apis/instancetype.kubevirt.io/v1beta1/virtualmachineclusterinstancetypes'
  };
}

const items = (list) => (Array.isArray(list?.items) ? list.items : []);
const text = (value) => String(value ?? '').trim();

export function parseNamespaces(list) {
  return items(list)
    .map((item) => text(item?.metadata?.name))
    .filter((name) => name && !SYSTEM_NAMESPACE.test(name))
    .sort((a, b) => a.localeCompare(b));
}

/** NetworkAttachmentDefinitions as `namespace/name`, the form the VM role expects. */
export function parseNetworkAttachments(list) {
  return items(list)
    .map((item) => {
      const namespace = text(item?.metadata?.namespace);
      const name = text(item?.metadata?.name);
      return namespace && name ? { id: `${namespace}/${name}`, namespace, name } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.id.localeCompare(b.id));
}

/* ---------------------------------------------------------------- Guest OS */

export const GUEST_OS_FAMILY = { RHEL: 'rhel', OTHER_LINUX: 'other_linux' };

export const GUEST_OS_FAMILY_LABELS = {
  [GUEST_OS_FAMILY.RHEL]: 'RHEL',
  [GUEST_OS_FAMILY.OTHER_LINUX]: 'Other Linux'
};

/**
 * Windows images are detected so they can be left out. The VM role only does
 * Linux cloud-init (cloud user, SSH key, hostname), so a Windows VM would not
 * be configured correctly.
 */
export function isWindowsImage(name, preference = '') {
  return /^win/i.test(text(name)) || /^windows/i.test(text(preference));
}

export function guestOsFamily(sourceName) {
  return /^rhel/i.test(text(sourceName)) ? GUEST_OS_FAMILY.RHEL : GUEST_OS_FAMILY.OTHER_LINUX;
}

function friendlyImageLabel(name) {
  const n = text(name);
  let m = /^rhel[-_]?(\d+(?:\.\d+)?)$/i.exec(n);
  if (m) return `RHEL ${m[1]}`;
  m = /^centos[-_]?stream[-_]?(\d+)$/i.exec(n);
  if (m) return `CentOS Stream ${m[1]}`;
  if (/^fedora/i.test(n)) return n.replace(/^fedora/i, 'Fedora').replace(/[-_]/g, ' ');
  if (/^ubuntu/i.test(n)) return n.replace(/^ubuntu/i, 'Ubuntu').replace(/[-_]/g, ' ');
  return n;
}

/** Last-resort preference for an image that carries no default-preference label. */
function guessPreference(name) {
  const n = text(name);
  let m = /^rhel[-_]?(\d+)$/i.exec(n);
  if (m) return `rhel.${m[1]}`;
  m = /^centos[-_]?stream[-_]?(\d+)$/i.exec(n);
  if (m) return `centos.stream${m[1]}`;
  if (/^(fedora|ubuntu|opensuse)/i.test(n)) return n.toLowerCase().split(/[-_]/)[0];
  return '';
}

/**
 * ready | not_ready | unknown. A DataSource that reports no Ready condition is
 * unknown, not ready: an object that exists is not evidence the image can boot.
 */
export function dataSourceReadiness(item) {
  const conditions = Array.isArray(item?.status?.conditions) ? item.status.conditions : [];
  const ready = conditions.find((c) => c?.type === 'Ready');
  if (!ready) return 'unknown';
  return ready.status === 'True' ? 'ready' : 'not_ready';
}

/** What a DataSource points at: a PVC, a snapshot, or something this form cannot name. */
export function dataSourceReference(item) {
  const source = item?.spec?.source || item?.status?.source || {};
  const pick = (type, ref) => ({
    type,
    name: text(ref?.name),
    namespace: text(ref?.namespace)
  });
  if (source.pvc) return pick('pvc', source.pvc);
  if (source.snapshot) return pick('snapshot', source.snapshot);
  return { type: 'unknown', name: '', namespace: '' };
}

/**
 * DataSources in the OS-images namespace become Guest OS choices. The cluster's
 * own `instancetype.kubevirt.io/default-preference` label picks the preference.
 */
export function parseGuestOsImages(list) {
  return items(list)
    .map((item) => {
      const name = text(item?.metadata?.name);
      const labels = item?.metadata?.labels || {};
      const preference = text(labels['instancetype.kubevirt.io/default-preference'])
        || guessPreference(name);
      if (!name || isWindowsImage(name, preference)) return null;
      const readiness = dataSourceReadiness(item);
      return {
        id: name,
        family: guestOsFamily(name),
        label: friendlyImageLabel(name),
        preference,
        readiness,
        ready: readiness === 'ready',
        kind: 'DataSource',
        reference: dataSourceReference(item)
      };
    })
    .filter(Boolean)
    .sort((a, b) => {
      if (a.family !== b.family) return a.family === GUEST_OS_FAMILY.RHEL ? -1 : 1;
      return b.label.localeCompare(a.label, undefined, { numeric: true });
    });
}

/** Used when the images cannot be read (same two the Controller survey ships). */
export const STATIC_GUEST_OS_IMAGES = [
  { id: 'rhel10', family: GUEST_OS_FAMILY.RHEL, label: 'RHEL 10', preference: 'rhel.10', ready: true },
  { id: 'rhel9', family: GUEST_OS_FAMILY.RHEL, label: 'RHEL 9', preference: 'rhel.9', ready: true }
];

/** Families that have at least one image, RHEL first. */
export function guestOsFamilies(images) {
  const present = new Set((images || []).map((image) => image.family));
  return [GUEST_OS_FAMILY.RHEL, GUEST_OS_FAMILY.OTHER_LINUX].filter((f) => present.has(f));
}

/* ----------------------------------------------------- Instance type profiles */

const SERIES_LABELS = {
  u: 'General Purpose',
  cx: 'Compute Exclusive',
  d: 'Dedicated vCPU',
  m: 'Memory Intensive',
  n: 'Network',
  o: 'Overcommitted',
  rt: 'Realtime'
};

export function seriesLabel(series) {
  const letters = /^([a-z]+)\d*$/i.exec(text(series));
  const base = letters ? letters[1].toLowerCase() : '';
  const label = SERIES_LABELS[base];
  return label ? `${label} (${base.toUpperCase()} series)` : text(series);
}

function quantityToMiB(value) {
  const m = /^(\d+(?:\.\d+)?)\s*(Ki|Mi|Gi|Ti)?$/.exec(text(value));
  if (!m) return 0;
  const factor = { Ki: 1 / 1024, Mi: 1, Gi: 1024, Ti: 1024 * 1024 }[m[2] || 'Mi'];
  return Number(m[1]) * factor;
}

export function parseInstanceTypes(list) {
  return items(list)
    .map((item) => {
      const name = text(item?.metadata?.name);
      const [series, ...rest] = name.split('.');
      const size = rest.join('.');
      if (!series || !size) return null;
      const cpu = Number(item?.spec?.cpu?.guest) || 0;
      const memory = text(item?.spec?.memory?.guest);
      return { id: name, series, size, cpu, memory, memoryMiB: quantityToMiB(memory) };
    })
    .filter(Boolean)
    .sort((a, b) => a.series.localeCompare(b.series)
      || a.cpu - b.cpu
      || a.memoryMiB - b.memoryMiB
      || a.size.localeCompare(b.size));
}

/** The three sizes the Controller survey ships, used when types cannot be read. */
export const STATIC_INSTANCE_TYPES = [
  { id: 'u1.large', series: 'u1', size: 'large', cpu: 2, memory: '8Gi', memoryMiB: 8192 },
  { id: 'u1.xlarge', series: 'u1', size: 'xlarge', cpu: 4, memory: '16Gi', memoryMiB: 16384 },
  { id: 'u1.2xlarge', series: 'u1', size: '2xlarge', cpu: 8, memory: '32Gi', memoryMiB: 32768 }
];

export function instanceTypeSeriesList(types) {
  return [...new Set((types || []).map((t) => t.series))];
}

export function instanceTypeSizeLabel(type) {
  if (!type) return '';
  const resources = [
    type.cpu ? `${type.cpu} CPU${type.cpu === 1 ? '' : 's'}` : '',
    type.memory ? `${type.memory} memory` : ''
  ].filter(Boolean).join(', ');
  return resources ? `${type.size}: ${resources}` : type.size;
}

/* ------------------------------------------- Other resources (read-only facts) */

const quantityMap = (value) => {
  const out = {};
  Object.entries(value && typeof value === 'object' ? value : {}).slice(0, 40).forEach(([key, quantity]) => {
    out[String(key)] = text(quantity);
  });
  return out;
};

/** StorageClasses with the facts the API states. Capabilities come from StorageProfiles, never from the class. */
export function parseStorageClasses(list) {
  return items(list)
    .map((item) => {
      const name = text(item?.metadata?.name);
      if (!name) return null;
      const annotations = item?.metadata?.annotations || {};
      return {
        name,
        default: text(annotations['storageclass.kubernetes.io/is-default-class']) === 'true'
          || text(annotations['storageclass.beta.kubernetes.io/is-default-class']) === 'true',
        provisioner: text(item?.provisioner),
        volumeBindingMode: text(item?.volumeBindingMode) || 'Immediate',
        allowVolumeExpansion: item?.allowVolumeExpansion === true
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * CDI StorageProfile status: the access and volume modes CDI reports for a class.
 * "Reported" is not "tested". Live migration is never inferred from it.
 */
export function parseStorageProfiles(list) {
  return items(list)
    .map((item) => {
      const name = text(item?.metadata?.name);
      if (!name) return null;
      const sets = Array.isArray(item?.status?.claimPropertySets) ? item.status.claimPropertySets : [];
      const accessModes = [...new Set(sets.flatMap((s) => (Array.isArray(s?.accessModes) ? s.accessModes : [])).map(text))]
        .filter(Boolean).sort();
      const volumeModes = [...new Set(sets.map((s) => text(s?.volumeMode)).filter(Boolean))].sort();
      return {
        name,
        provisioner: text(item?.status?.provisioner),
        cloneStrategy: text(item?.status?.cloneStrategy),
        accessModes,
        volumeModes,
        reported: sets.length > 0
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Namespaced instance types exist, but the VM role only references cluster-wide ones. */
export function parseNamespacedInstanceTypes(list) {
  return items(list)
    .map((item) => {
      const name = text(item?.metadata?.name);
      const namespace = text(item?.metadata?.namespace);
      if (!name || !namespace) return null;
      return {
        id: name,
        namespace,
        cpu: Number(item?.spec?.cpu?.guest) || 0,
        memory: text(item?.spec?.memory?.guest)
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.namespace.localeCompare(b.namespace) || a.id.localeCompare(b.id));
}

export function parsePreferences(list) {
  return items(list)
    .map((item) => {
      const name = text(item?.metadata?.name);
      const namespace = text(item?.metadata?.namespace);
      return name ? { id: name, namespace } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.namespace.localeCompare(b.namespace) || a.id.localeCompare(b.id));
}

export function parsePvcs(list) {
  return items(list)
    .map((item) => {
      const name = text(item?.metadata?.name);
      if (!name) return null;
      return {
        name,
        phase: text(item?.status?.phase) || 'Unknown',
        size: text(item?.status?.capacity?.storage || item?.spec?.resources?.requests?.storage),
        storageClass: text(item?.spec?.storageClassName)
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function parseDataVolumes(list) {
  return items(list)
    .map((item) => {
      const name = text(item?.metadata?.name);
      if (!name) return null;
      const source = item?.spec?.source || {};
      const sourceType = Object.keys(source)[0] || (item?.spec?.sourceRef ? 'sourceRef' : 'unknown');
      return {
        name,
        phase: text(item?.status?.phase) || 'Unknown',
        progress: text(item?.status?.progress),
        sourceType
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** OpenShift VM templates (template.kubevirt.io/type=base). Listed, but the VM role does not use templates. */
export function parseVmTemplates(list) {
  return items(list)
    .map((item) => {
      const name = text(item?.metadata?.name);
      if (!name) return null;
      const annotations = item?.metadata?.annotations || {};
      return {
        name,
        namespace: text(item?.metadata?.namespace),
        displayName: text(annotations['openshift.io/display-name'])
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function parseResourceQuotas(list) {
  return items(list)
    .map((item) => {
      const name = text(item?.metadata?.name);
      if (!name) return null;
      return {
        name,
        hard: quantityMap(item?.status?.hard || item?.spec?.hard),
        used: quantityMap(item?.status?.used)
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function parseLimitRanges(list) {
  return items(list)
    .map((item) => {
      const name = text(item?.metadata?.name);
      if (!name) return null;
      const limits = (Array.isArray(item?.spec?.limits) ? item.spec.limits : []).slice(0, 10).map((limit) => ({
        type: text(limit?.type),
        max: quantityMap(limit?.max),
        min: quantityMap(limit?.min),
        default: quantityMap(limit?.default),
        defaultRequest: quantityMap(limit?.defaultRequest)
      }));
      return { name, limits };
    })
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function parseVirtualMachines(list) {
  return items(list)
    .map((item) => {
      const name = text(item?.metadata?.name);
      if (!name) return null;
      return { name, status: text(item?.status?.printableStatus) || 'Unknown' };
    })
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** `count/virtualmachines.kubevirt.io` from the namespace quotas, when one sets it. */
export function vmCountLimit(quotas) {
  const key = 'count/virtualmachines.kubevirt.io';
  for (const quota of quotas || []) {
    if (quota.hard?.[key] !== undefined) {
      return { hard: quota.hard[key], used: quota.used?.[key] ?? '', quota: quota.name };
    }
  }
  return null;
}

/* ----------------------------------------------------------------- Assemble */

/**
 * @param {object} raw  lists exactly as returned by the cluster (or {items: []})
 * @param {{storageClasses?: object[], errors?: Record<string,string>, sourceNamespace?: string}} extra
 */
export function buildVirtDiscovery(raw = {}, extra = {}) {
  const errors = { ...(extra.errors || {}) };
  const failed = (key) => Boolean(errors[key]);
  const storageClasses = (extra.storageClasses || []).map((sc) => ({
    name: sc.name,
    default: Boolean(sc.default)
  }));
  const networkAttachments = parseNetworkAttachments(raw.networkAttachments);
  const guestOsImages = parseGuestOsImages(raw.dataSources);
  const instanceTypes = parseInstanceTypes(raw.instanceTypes);
  return {
    readOnly: true,
    sourceNamespace: text(extra.sourceNamespace) || DEFAULT_OS_IMAGES_NAMESPACE,
    namespaces: parseNamespaces(raw.namespaces),
    storageClasses,
    networkAttachments,
    guestOsImages,
    instanceTypes,
    // `detected` is false when the list could not be read, so the form can fall
    // back to typing instead of treating "unreadable" as "nothing exists".
    detected: {
      namespaces: !failed('namespaces'),
      storageClasses: !failed('storageClasses'),
      networkAttachments: !failed('networkAttachments'),
      guestOsImages: !failed('guestOsImages') && guestOsImages.length > 0,
      instanceTypes: !failed('instanceTypes') && instanceTypes.length > 0
    },
    errors
  };
}

/** Value present in a detected list? Empty values and undetected lists are never "missing". */
export function valueMissingFromDetected(value, detectedIds, wasDetected) {
  const v = text(value);
  if (!v || !wasDetected) return false;
  return !detectedIds.includes(v);
}
