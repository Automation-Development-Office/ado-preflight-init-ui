/**
 * NFS CSI StorageClass version selector.
 * Values are stored in preflight JSON as openshift.nfs_version.
 * "auto" omits the StorageClass mountOptions nfsvers entry.
 */

export const NFS_VERSION_AUTO = 'auto';

/** @type {{ value: string, label: string, description?: string }[]} */
export const NFS_VERSION_OPTIONS = [
  {
    value: NFS_VERSION_AUTO,
    label: 'Auto (no explicit NFS version)',
    description: 'Omit nfsvers from StorageClass mountOptions; let the CSI driver negotiate.'
  },
  {
    value: '3',
    label: 'NFS v3',
    description: 'Recommended for many Synology DSM exports when NFSv4.1 is unsupported.'
  },
  {
    value: '4.0',
    label: 'NFS v4.0',
    description: 'NFSv4.0 mount option (nfsvers=4.0).'
  },
  {
    value: '4.1',
    label: 'NFS v4.1',
    description: 'NFSv4.1 mount option (nfsvers=4.1). Default for new forms.'
  },
  {
    value: '4.2',
    label: 'NFS v4.2',
    description: 'NFSv4.2 mount option (nfsvers=4.2).'
  }
];

const KNOWN = new Set(NFS_VERSION_OPTIONS.map((o) => o.value));

/**
 * Normalize imported / free-text values to a dropdown value without
 * silently rewriting unknown legacy strings when possible.
 * @param {unknown} raw
 * @param {{ fallback?: string }} [opts]
 * @returns {string}
 */
export function normalizeNfsVersion(raw, opts = {}) {
  const fallback = opts.fallback != null ? String(opts.fallback) : '4.1';
  const s = String(raw ?? '').trim();
  if (!s) return fallback;
  const lower = s.toLowerCase();
  if (lower === 'auto' || lower === 'none' || lower === 'default') return NFS_VERSION_AUTO;
  if (KNOWN.has(s)) return s;
  // Tolerate "nfsvers=3", "NFS v3", "v3", "4", etc.
  const fromMount = lower.replace(/^nfsvers\s*=\s*/, '').trim();
  if (KNOWN.has(fromMount)) return fromMount;
  const stripped = fromMount
    .replace(/^nfs\s*v?/i, '')
    .replace(/^v/, '')
    .trim();
  if (KNOWN.has(stripped)) return stripped;
  if (stripped === '4') return '4.0';
  // Preserve unrecognized saved values so import does not mutate them;
  // UI still shows them via a synthetic option.
  return s;
}

/**
 * @param {string} value
 * @returns {string}
 */
export function labelForNfsVersion(value) {
  const normalized = normalizeNfsVersion(value, { fallback: value || '4.1' });
  const hit = NFS_VERSION_OPTIONS.find((o) => o.value === normalized);
  if (hit) return hit.label;
  return `Custom (${normalized})`;
}

/**
 * Desired StorageClass mountOptions entries for the selected version.
 * Auto → [] (omit nfsvers).
 * @param {unknown} raw
 * @returns {string[]}
 */
export function nfsVersionMountOptions(raw) {
  const v = normalizeNfsVersion(raw, { fallback: NFS_VERSION_AUTO });
  if (v === NFS_VERSION_AUTO) return [];
  return [`nfsvers=${v}`];
}

/**
 * Extract nfsvers=… from an existing StorageClass mountOptions list.
 * @param {unknown} mountOptions
 * @returns {string|null} version string, empty string if no nfsvers, null if unknown
 */
export function nfsversFromMountOptions(mountOptions) {
  const list = Array.isArray(mountOptions) ? mountOptions : [];
  for (const entry of list) {
    const m = String(entry || '').match(/^\s*nfsvers\s*=\s*([^\s]+)\s*$/i);
    if (m) return m[1];
  }
  return list.length === 0 ? '' : null;
}

/**
 * True when desired version would conflict with an existing SC's mountOptions.
 * @param {unknown} desiredVersion
 * @param {unknown} existingMountOptions
 */
export function nfsVersionConflictsWithStorageClass(desiredVersion, existingMountOptions) {
  if (existingMountOptions == null) return false;
  const desired = nfsVersionMountOptions(desiredVersion);
  const existing = Array.isArray(existingMountOptions)
    ? existingMountOptions.map((x) => String(x))
    : [];
  // Compare nfsvers presence/value only (ignore unrelated mount options).
  const desiredVers = desired.map((x) => x.replace(/^nfsvers=/i, '').toLowerCase()).sort();
  const existingVers = [];
  for (const entry of existing) {
    const m = String(entry).match(/^\s*nfsvers\s*=\s*([^\s]+)\s*$/i);
    if (m) existingVers.push(m[1].toLowerCase());
  }
  existingVers.sort();
  if (desiredVers.length === 0 && existingVers.length === 0) return false;
  if (desiredVers.length !== existingVers.length) return true;
  return desiredVers.some((v, i) => v !== existingVers[i]);
}

/**
 * UI helper copy when the operator changes version while reusing a class name.
 */
export function nfsVersionStorageClassConflictMessage({
  storageClassName = '',
  nfsVersion = '',
  existingMountOptions = null
} = {}) {
  const sc = String(storageClassName || '').trim() || 'the StorageClass';
  const desired = nfsVersionMountOptions(nfsVersion);
  const desiredLabel = desired.length ? desired.join(', ') : '(no nfsvers — Auto)';
  if (existingMountOptions != null
    && nfsVersionConflictsWithStorageClass(nfsVersion, existingMountOptions)) {
    const existing = Array.isArray(existingMountOptions)
      ? existingMountOptions.filter((e) => /nfsvers\s*=/i.test(String(e))).join(', ')
      : '';
    return (
      `StorageClass ${sc} already uses ${existing || 'different mount options'}; `
      + `this form requests ${desiredLabel}. `
      + 'ADO will not change mountOptions on an existing StorageClass. '
      + 'Use a new name (for example nfs-csi-v3) or remove the unused class after confirming no PVCs depend on it.'
    );
  }
  return (
    `Changing NFS version does not update mountOptions on an existing StorageClass named ${sc}. `
    + `If ${sc} already exists with a different nfsvers, Bootstrap will fail. `
    + 'Use a new StorageClass name (for example nfs-csi-v3) for the new protocol.'
  );
}
