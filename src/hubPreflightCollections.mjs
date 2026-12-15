/**
 * Configure AAP → Hub → Collections selectable list.
 * Keep in sync with:
 *   - collections/resolved-dependencies.json (hub_publish_names)
 *   - ado/.../preflight_hub_collections.yml (hub_publish: true, excluding ADO itself)
 * Do not hard-code the collection count in UI or tests — use this array length.
 */

export const PREFLIGHT_HUB_COLLECTION_OPTIONS = Object.freeze([
  'kubernetes.core',
  'ansible.eda',
  'redhat.openshift',
  'redhat.satellite',
  'redhat.rhel_idm',
  'redhat.rhel_system_roles',
  'community.general',
  'community.crypto',
  'community.grafana',
  'amazon.aws',
  'community.hashi_vault',
  'community.kubernetes',
  'freeipa.ansible_freeipa',
  'grafana.grafana',
  'ansible.posix',
  'ansible.utils',
  'ansible.controller',
  'awx.awx',
  'infra.controller_configuration',
  'infra.aap_configuration',
  'infra.aap_utilities',
  'infra.rhacs_configuration',
  'ansible.platform',
  'ansible.hub',
  'containers.podman',
  'middleware_automation.keycloak',
  'middleware_automation.common'
]);

/** Always keep these in a non-empty Hub publish selection (ADO playbook deps). */
export const HUB_PUBLISH_ALWAYS_INCLUDE = Object.freeze([
  'community.crypto',
  'middleware_automation.keycloak',
  'middleware_automation.common'
]);

/** Full ADO galaxy.yml (+ transitive) set used for incomplete-selection warnings. */
export const HUB_ADO_REQUIRED_COLLECTION_DEPS = Object.freeze([
  'amazon.aws',
  'ansible.posix',
  'community.crypto',
  'community.general',
  'community.grafana',
  'middleware_automation.keycloak',
  'middleware_automation.common',
  'freeipa.ansible_freeipa',
  'infra.aap_configuration',
  'infra.aap_utilities',
  'infra.controller_configuration',
  'infra.rhacs_configuration',
  'kubernetes.core'
]);

export function ensureHubPublishRequiredNames(names = []) {
  const next = Array.isArray(names) ? [...names] : [];
  if (next.length === 0) return next;
  for (const required of HUB_PUBLISH_ALWAYS_INCLUDE) {
    if (!next.includes(required)) next.push(required);
  }
  return next;
}

export function hubPreflightSelectionDependencyWarning(selectedNames = []) {
  const selected = new Set(Array.isArray(selectedNames) ? selectedNames : []);
  if (selected.size === 0) return '';
  const missing = HUB_ADO_REQUIRED_COLLECTION_DEPS.filter((name) => !selected.has(name));
  if (!missing.length) return '';
  return (
    'Incomplete dependency set for ADO playbooks. Missing: '
    + `${missing.join(', ')}. Select All includes these, or re-select the required collections before publish.`
  );
}
