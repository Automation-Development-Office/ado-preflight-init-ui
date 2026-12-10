/**
 * Shared helpers for the Preflight Init Storage Class field.
 *
 * One control shows the current value and discovered cluster classes.
 * Refresh rediscovers options but never clears a non-empty selection.
 */

/**
 * @typedef {{ name?: string, default?: boolean }} StorageClassInfo
 * @typedef {{ name: string, default: boolean, source: 'discovered' | 'current' }} StorageClassOption
 */

/**
 * Build select options. Always includes the current selection so the
 * authoritative value stays visible even when it is not on the cluster list.
 * Discovered classes are never dropped because a value is already selected —
 * the selected name is only used to ensure the option exists, not to filter.
 *
 * @param {{ current?: string, classes?: StorageClassInfo[] | null }} args
 * @returns {StorageClassOption[]}
 */
export function buildStorageClassOptions({ current = '', classes = [] } = {}) {
  const seen = new Set();
  /** @type {StorageClassOption[]} */
  const options = [];

  const add = (name, meta = {}) => {
    const trimmed = String(name || '').trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    options.push({
      name: trimmed,
      default: Boolean(meta.default),
      source: meta.source || 'discovered'
    });
  };

  for (const item of Array.isArray(classes) ? classes : []) {
    if (!item) continue;
    add(item.name, { default: item.default, source: 'discovered' });
  }
  add(current, { source: 'current' });
  return options;
}

/**
 * Filter options for typeahead search. An empty filter returns every option
 * (opening the menu must show the full discovered list even when a value is selected).
 *
 * @param {StorageClassOption[]} options
 * @param {string} filterText
 * @returns {StorageClassOption[]}
 */
export function filterVisibleStorageClassOptions(options = [], filterText = '') {
  const list = Array.isArray(options) ? options : [];
  const query = String(filterText || '').trim().toLowerCase();
  if (!query) return list;
  return list.filter((item) => String(item?.name || '').toLowerCase().includes(query));
}

/**
 * After a successful cluster lookup, keep the current value when set.
 * Only auto-fill when the field is empty.
 *
 * @param {{ current?: string, classes?: StorageClassInfo[] | null }} args
 * @returns {string}
 */
export function resolveStorageClassAfterLookup({ current = '', classes = [] } = {}) {
  const trimmed = String(current || '').trim();
  if (trimmed) return trimmed;
  const list = Array.isArray(classes) ? classes : [];
  const preferred = list.find((item) => item && item.default) || list[0];
  return preferred?.name ? String(preferred.name).trim() : '';
}

/** Heuristic: provisioner/name looks like block/RWO (iSCSI, EBS, etc.). */
const LIKELY_BLOCK_STORAGE = /iscsi|rbd|ebs|gp2|gp3|disk\.csi|azuredisk|azure-disk|cinder|vsphere.*volume|thin\.csi|hostpath|local-path|local\.csi|synology.*iscsi|block\.csi|csi-disk|aws-ebs|san\.synology/i;

/** Heuristic: provisioner/name looks like NFS / shared file (not preferred for Postgres). */
const LIKELY_NFS_FILE = /nfs|efs|azurefile|file\.csi|cifs|smb|cephfs|gluster|lustre|netapp.*nfs|trident.*nfs|synology.*nfs|csi\.k8s\.io\/nfs/i;

/**
 * Prefer a block/RWO-looking StorageClass when the Postgres field is empty.
 * Never overrides a non-empty selection. Does not assume every RWO class is block.
 *
 * @param {{ current?: string, classes?: StorageClassInfo[] | null }} args
 * @returns {string}
 */
export function resolvePostgresStorageClassAfterLookup({ current = '', classes = [] } = {}) {
  const trimmed = String(current || '').trim();
  if (trimmed) return trimmed;
  const list = Array.isArray(classes) ? classes : [];
  const scored = list
    .map((item) => {
      const name = String(item?.name || '').trim();
      if (!name) return null;
      const hay = `${name} ${String(item?.provisioner || '').trim()}`;
      let score = 0;
      if (LIKELY_BLOCK_STORAGE.test(hay) && !LIKELY_NFS_FILE.test(hay)) score += 100;
      if (LIKELY_NFS_FILE.test(hay)) score -= 50;
      if (item?.default) score -= 10; // cluster default is often NFS — deprioritize for Postgres
      return { name, score };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  if (scored.length && scored[0].score > 0) return scored[0].name;
  // No clear block candidate — leave empty so the operator does not inherit NFS by accident.
  return '';
}

/**
 * @param {{ name?: string, provisioner?: string }} item
 * @returns {boolean}
 */
export function storageClassLooksLikeBlock(item = {}) {
  const hay = `${String(item?.name || '')} ${String(item?.provisioner || '')}`;
  return LIKELY_BLOCK_STORAGE.test(hay) && !LIKELY_NFS_FILE.test(hay);
}

/**
 * @param {{ name?: string, provisioner?: string }} item
 * @returns {boolean}
 */
export function storageClassLooksLikeNfs(item = {}) {
  const hay = `${String(item?.name || '')} ${String(item?.provisioner || '')}`;
  return LIKELY_NFS_FILE.test(hay);
}

/**
 * Label shown next to a discovered class in helper text / option labels.
 *
 * @param {StorageClassOption} option
 * @returns {string}
 */
export function labelForStorageClassOption(option) {
  if (!option || !option.name) return '';
  if (option.default) return `${option.name} (cluster default)`;
  if (option.source === 'current') return `${option.name} (selected)`;
  return option.name;
}

/**
 * Helper copy under the field — keeps the current selection obvious.
 *
 * @param {{
 *   classCount?: number,
 *   openshiftLookupReady?: boolean,
 *   hasCurrent?: boolean
 * }} args
 * @returns {string}
 */
export function storageClassFieldHint({
  classCount = 0,
  openshiftLookupReady = false,
  hasCurrent = false
} = {}) {
  if (classCount > 0) {
    return (
      `Available storage classes from the selected OpenShift cluster` +
      ` (${classCount} found). Opening the list shows every discovered class;` +
      ` type to filter or enter a class that is not listed.`
    );
  }
  if (openshiftLookupReady) {
    return hasCurrent
      ? 'Click Refresh to load storage classes from the selected OpenShift cluster. Your current selection stays until you change it.'
      : 'Click Refresh to load storage classes from the selected OpenShift cluster, or type a class name.';
  }
  return (
    'Enter OpenShift API host and token to Refresh storage classes from the cluster,' +
    ' or type a class name.'
  );
}
