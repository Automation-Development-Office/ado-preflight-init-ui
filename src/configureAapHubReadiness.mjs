/**
 * Configure AAP → Hub tab readiness.
 *
 * Reuses wizard platform gaps (Configure AAP auth contract) and registry
 * admission. Mirrors server Hub admission for hostname discovery and
 * publish/EE auth — does not invent a parallel rule set.
 *
 * No banner when nothing Hub-related is selected, or when selected Hub
 * operations already have required settings. Warnings only for missing
 * required fields.
 */

import { ACTION_IDS } from './runPlan.mjs';
import { wizardPlatformConfigGaps } from './wizardArchitecture.mjs';
import {
  evaluateRegistryCredentialAdmission,
  hostKey,
  REGISTRY_CREDENTIAL_AMBIGUOUS_LABEL,
  registryCredentialAdmissionGap
} from './aapSharedToken.mjs';

/** Labels from wizardPlatformConfigGaps that Hub operations need. */
const HUB_CONNECTION_GAP_LABELS = new Set([
  'AAP Hostname URL',
  'Organization Name',
  'Admin password or OAuth token',
  'AAP OAuth token',
  'AAP admin password'
]);

export const HUB_READINESS_EDIT = Object.freeze({
  'AAP Hostname URL': { tab: 'general', field: 'aap.hostname' },
  'Organization Name': { tab: 'general', field: 'aap.organization' },
  'Admin password or OAuth token': { tab: 'general', field: 'aap.oauth_token' },
  'AAP OAuth token': { tab: 'general', field: 'aap.oauth_token' },
  'AAP admin password': { tab: 'general', field: 'aap.admin_password' },
  'Hub hostname': { tab: 'hub', field: 'aap.hub_hostname' },
  'Hub EE source image': { tab: 'hub', field: 'aap.hub_ee_source_image', hubSubTab: 'execution_environment' },
  'Container registry credential': {
    tab: 'hub',
    field: 'aap.container_registry_credential.password',
    hubSubTab: 'execution_environment'
  },
  [REGISTRY_CREDENTIAL_AMBIGUOUS_LABEL]: {
    tab: 'hub',
    field: 'aap.container_registry_credential.password',
    hubSubTab: 'execution_environment'
  }
});

/**
 * Which Hub operations are enabled on the form.
 * @param {object} [aap]
 */
export function selectedConfigureAapHubOperations(aap = {}) {
  const publishAdo = aap?.hub_publish_ado_collection === true;
  const publishPreflight = aap?.hub_publish_preflight_collections === true;
  const pushEe = aap?.hub_push_ee === true;
  return {
    publishAdo,
    publishPreflight,
    pushEe,
    publish: publishAdo || publishPreflight,
    any: publishAdo || publishPreflight || pushEe
  };
}

/**
 * Effective Hub API host: explicit Hub hostname, else General AAP hostname.
 * Same discovery idea as server Hub admission / effectiveGalaxyHubHostname.
 */
export function configureAapHubHostnameResolved(aap = {}, hub = {}) {
  const explicit = hostKey(aap?.hub_hostname || hub?.hostname || '');
  if (explicit) {
    return { hostname: explicit, source: 'hub' };
  }
  const fromGeneral = hostKey(aap?.hostname || '');
  if (fromGeneral) {
    return { hostname: fromGeneral, source: 'general' };
  }
  return { hostname: '', source: 'none' };
}

function pushMissing(list, seen, label, detail = '') {
  const key = String(label || '').trim();
  if (!key || seen.has(key)) return;
  seen.add(key);
  const edit = HUB_READINESS_EDIT[key] || { tab: 'general', field: '' };
  list.push({
    label: key,
    detail: detail || '',
    tab: edit.tab,
    field: edit.field,
    hubSubTab: edit.hubSubTab || null
  });
}

/**
 * Authoritative Hub-tab readiness for Configure AAP.
 *
 * @param {object} data  wizard payload
 * @param {{
 *   registryCredentialAcknowledged?: boolean,
 *   registryCredentialAckFingerprint?: string,
 *   hasConfiguredSecret?: (value: unknown) => boolean
 * }} [options]
 * @returns {{
 *   ready: boolean,
 *   applicable: boolean,
 *   operations: object,
 *   missing: Array<{ label: string, detail: string, tab: string, field: string, hubSubTab: string|null }>,
 *   hubHostname: { hostname: string, source: string }
 * }}
 */
export function evaluateConfigureAapHubReadiness(data = {}, options = {}) {
  const aap = data?.aap || {};
  const operations = selectedConfigureAapHubOperations(aap);
  const hubHostname = configureAapHubHostnameResolved(aap, data?.hub);

  if (!operations.any) {
    return {
      ready: true,
      applicable: false,
      operations,
      missing: [],
      hubHostname
    };
  }

  const missing = [];
  const seen = new Set();

  // Same Configure AAP connection contract as wizard / Review (hostname, org, OAuth|admin).
  // Disable Galaxy setup for this call so optional Galaxy token is not required for Hub publish
  // when Contoller OAuth/admin already satisfies ansible.hub auth.
  const gapSource = {
    ...data,
    aap: {
      ...aap,
      enabled: true,
      galaxy_setup_enabled: false
    }
  };
  const platformGaps = wizardPlatformConfigGaps(gapSource, {
    preferredOperation: 'configure-aap',
    aapAuthWorkflow: 'configure-aap',
    openshiftConnectionMissing: () => [],
    hasConfiguredSecret: options.hasConfiguredSecret
  });
  platformGaps
    .filter((label) => HUB_CONNECTION_GAP_LABELS.has(label))
    .forEach((label) => pushMissing(missing, seen, label));

  // Server Hub admission: Hub hostname required unless discoverable from General.
  if (!hubHostname.hostname) {
    pushMissing(
      missing,
      seen,
      'Hub hostname',
      'Set Hub hostname, or set General → AAP hostname so Hub can default from it.'
    );
  }

  if (operations.pushEe) {
    if (!String(aap.hub_ee_source_image || '').trim()) {
      pushMissing(missing, seen, 'Hub EE source image');
    }
    const includedOperationIds = [ACTION_IDS.hubPushEe];
    const registryAdmission = evaluateRegistryCredentialAdmission(aap, {
      includedOperationIds,
      acknowledged: options.registryCredentialAcknowledged === true,
      ackFingerprint: String(options.registryCredentialAckFingerprint || '').trim()
    });
    if (registryAdmission.block) {
      const gap = registryCredentialAdmissionGap(registryAdmission, aap);
      pushMissing(
        missing,
        seen,
        gap?.label || REGISTRY_CREDENTIAL_AMBIGUOUS_LABEL,
        gap?.message || registryAdmission.message || ''
      );
    }
  }

  return {
    ready: missing.length === 0,
    applicable: true,
    operations,
    missing,
    hubHostname
  };
}
