/**
 * Fixtures for Install AAP on OpenShift Review tests.
 *
 * Install AAP (OpenShift target) will not pass Review until BOTH are true:
 *   1. Discover ran, so the Review helpers carry an inventory of the target namespace.
 *   2. An Install mode (fresh, resume or clean_reinstall) is selected.
 * Tests that assert some other property of Review (git is advisory, Hub S3, target hints...)
 * must satisfy both honestly, with a real inventory from buildAapInstallDiscoveryInventory,
 * instead of skipping the gate. tests/install-aap-review-gate.test.mjs holds the negative
 * cases (missing inventory, missing mode, unconfirmed clean reinstall).
 */
import { buildAapInstallDiscoveryInventory } from '../../src/aapInstallDiscovery.mjs';

/** Discovery result for a namespace that holds no AAP resources. */
export function cleanInstallInventory({
  apiHost = 'https://api.ocp-dev.dev.rhlab:6443',
  namespace = 'aap'
} = {}) {
  return buildAapInstallDiscoveryInventory({
    apiHost,
    namespace,
    platformList: { items: [] },
    controllerList: { items: [] },
    hubList: { items: [] },
    edaList: { items: [] },
    pvcList: { items: [] },
    secretList: { items: [] },
    podList: { items: [] },
    routeList: { items: [] },
    csvList: { items: [] },
    errors: []
  });
}

/** Clone of the source with an explicit Install mode. */
export function withInstallMode(source, mode = 'fresh') {
  const copy = JSON.parse(JSON.stringify(source));
  copy.component_config = copy.component_config || {};
  copy.component_config.aap = { ...(copy.component_config.aap || {}), install_mode: mode };
  return copy;
}

/**
 * Review helpers carrying a clean discovery inventory for the source's own API host and
 * namespace (the gate compares them for Clean Reinstall).
 */
export function installReadyHelpers(source, helpers = {}) {
  return {
    installAapTarget: () => 'openshift',
    ...helpers,
    aapInstallDiscoveryInventory: cleanInstallInventory({
      apiHost: String(source?.openshift?.api_host || '').trim() || undefined,
      namespace: String(source?.component_config?.aap?.namespace || '').trim() || undefined
    })
  };
}
