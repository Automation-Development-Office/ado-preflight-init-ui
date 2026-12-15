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

/** Full ADO galaxy.yml (+ transitive) set used for dependency satisfaction. */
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

/**
 * Version floors for ADO required deps (from galaxy.yml + Keycloak transitive common).
 * Keep aligned with collections/resolved-dependencies.json / ado galaxy.yml.
 */
export const HUB_ADO_REQUIRED_CONSTRAINTS = Object.freeze({
  'amazon.aws': '>=8.0.0',
  'ansible.posix': '>=1.5.0',
  'community.crypto': '>=2.0.0',
  'community.general': '>=8.0.0',
  'community.grafana': '>=1.5.0',
  'middleware_automation.keycloak': '>=2.0.0',
  'middleware_automation.common': '>=1.2.1',
  'freeipa.ansible_freeipa': '>=1.0.0',
  'infra.aap_configuration': '>=4.6.0',
  'infra.aap_utilities': '>=3.5.0',
  'infra.controller_configuration': '>=2.9.0',
  'infra.rhacs_configuration': '>=2.0.0',
  'kubernetes.core': '>=3.0.0'
});

export function ensureHubPublishRequiredNames(names = []) {
  const next = Array.isArray(names) ? [...names] : [];
  if (next.length === 0) return next;
  for (const required of HUB_PUBLISH_ALWAYS_INCLUDE) {
    if (!next.includes(required)) next.push(required);
  }
  return next;
}

/**
 * Selection-only incomplete warning is retired.
 * Re-export inventory-aware evaluator: without Hub inventory, returns ''
 * (unknown — never claims unselected collections are missing from Hub).
 */
export { hubPreflightSelectionDependencyWarning } from './hubCollectionDependencySatisfaction.mjs';
