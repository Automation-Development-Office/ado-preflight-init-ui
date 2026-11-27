/**
 * What Step 4 shows for the OpenShift Virt VM component, decided by Step 1.
 *
 * Step 1 owns how automation executes: Using AAP (`aap.enabled !== false`) or
 * Local / No AAP. Step 4 never offers its own Local/AAP choice. It only reads
 * the Step 1 answer, through the same `aapEnabled()` Review and Bootstrap use.
 *
 * Self Service is a pair of AAP job templates, so its policy form is shown only
 * when Step 1 uses AAP. The saved policy (`component_config.openshift_virt.self_service`)
 * is never changed or deleted by switching modes, so it is still there when the
 * user switches back.
 *
 * Direct VM creation is not part of Step 4. VM creation runs through the
 * provisioning automation (an approved Ansible run, or the AAP job template).
 */

import { aapEnabled } from './bootstrapExecutionPlan.mjs';

/**
 * @param {object} data wizard form data
 * @returns {{
 *   executionMode: 'aap'|'local',
 *   usesAap: boolean,
 *   showSelfServicePolicy: boolean,
 *   showAdvancedTemplateName: boolean,
 *   storedSelfServicePolicy: boolean,
 *   selfServiceNote: string
 * }}
 */
export function virtStep4Mode(data = {}) {
  const usesAap = aapEnabled(data);
  const stored = data?.component_config?.openshift_virt?.self_service;
  const hasStoredPolicy = Boolean(stored && typeof stored === 'object' && !Array.isArray(stored)
    && (stored.enabled === true
      || (Array.isArray(stored.images) && stored.images.length > 0)
      || (Array.isArray(stored.namespaces) && stored.namespaces.length > 0)));
  return {
    executionMode: usesAap ? 'aap' : 'local',
    usesAap,
    showSelfServicePolicy: usesAap,
    showAdvancedTemplateName: usesAap,
    storedSelfServicePolicy: hasStoredPolicy,
    // Only say something in Local mode, and only when there is a saved policy to explain.
    selfServiceNote: !usesAap && hasStoredPolicy
      ? 'A Self Service policy is saved. It applies only when Step 1 uses AAP, and is kept as it is.'
      : ''
  };
}
