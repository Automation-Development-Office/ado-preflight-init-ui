/**
 * Step 1 target-platform dependencies (apps + options still selected for a platform).
 * Used to block silent unchecks and explain why a platform stays selected.
 */

export const PLATFORM_TARGET_LABELS = {
  openshift: 'OpenShift',
  rhel: 'Standalone / RHEL',
  satellite: 'Satellite',
  patching: 'Patching',
  aws: 'AWS',
  provision: 'Provisioning'
};

function list(value) {
  return Array.isArray(value) ? value.filter(Boolean) : [];
}

/**
 * @param {object} data wizard form data
 * @param {string} platformId openshift|rhel|satellite|patching|aws|provision
 * @param {(id: string) => string} [labelFor] readable label resolver
 * @returns {{ platformId: string, platformLabel: string, items: Array<{ id: string, kind: string, label: string }> }}
 */
export function platformDependentSelections(data = {}, platformId, labelFor = (id) => id) {
  const apps = list(data?.component_apps?.[platformId]);
  const options = list(data?.component_options?.[platformId]);
  const items = [
    ...apps.map((id) => ({
      id,
      kind: 'app',
      label: labelFor(id) || id
    })),
    ...options.map((id) => ({
      id,
      kind: 'option',
      label: labelFor(id) || id
    }))
  ];
  // De-dupe by id (satellite can appear as both app and option seed).
  const seen = new Set();
  const unique = items.filter((item) => {
    const key = `${item.kind}:${item.id}`;
    if (seen.has(key) || seen.has(item.id)) return false;
    seen.add(key);
    seen.add(item.id);
    return true;
  });
  return {
    platformId,
    platformLabel: PLATFORM_TARGET_LABELS[platformId] || platformId,
    items: unique
  };
}

export function platformHasDependencies(data, platformId) {
  return platformDependentSelections(data, platformId).items.length > 0;
}
