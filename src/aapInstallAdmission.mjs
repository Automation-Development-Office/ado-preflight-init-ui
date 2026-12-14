/**
 * Install AAP admission — fresh discovery + mode gate for Bootstrap.
 *
 * Pure assessment helpers (no I/O). The server runs OpenShift discovery, then calls
 * {@link assessInstallAapBootstrapAdmission} with that inventory. The browser may also
 * discover for UX, but admission safety never trusts React cache alone.
 */

import {
  assessAapInstallModeGate,
  resolveAapInstallMode
} from './aapInstallDiscovery.mjs';
import { aapInstallDefaultStorageMissing } from './aapInstallStorageReadiness.mjs';

function text(value) {
  return value === undefined || value === null ? '' : String(value).trim();
}

/** True when this Bootstrap payload is a full AAP install onto OpenShift. */
export function isOpenShiftInstallAapPayload(data = {}) {
  if (data?.pre_installs?.install_aap !== true
    && data?.component_config?.aap?.install_during_bootstrap !== true) {
    return false;
  }
  const target = text(
    data?.pre_installs?.aap?.install_target
    || data?.component_config?.aap?.install_target
    || 'openshift'
  ).toLowerCase();
  return target !== 'rhel';
}

/**
 * Non-secret identity of the OpenShift target used for Install AAP discovery.
 * Changing API host, namespace, token presence, or TLS skip invalidates cached discovery.
 */
export function installAapDiscoveryTargetKey(data = {}) {
  const apiHost = text(data?.openshift?.api_host).toLowerCase();
  const ns = text(data?.component_config?.aap?.namespace || 'aap');
  const tokenSet = text(data?.openshift?.token) ? '1' : '0';
  const skipTls = data?.openshift?.skip_tls_verify === false ? '0' : '1';
  return `${apiHost}|${ns}|tok=${tokenSet}|tls=${skipTls}`;
}

/**
 * Assess Install AAP Bootstrap admission against a freshly fetched inventory.
 *
 * @param {{ data?: object, inventory?: object|null, discoverError?: string }} input
 * @returns {{
 *   ok: boolean,
 *   code: string,
 *   status: number,
 *   blockers: string[],
 *   mode: string,
 *   inventoryFlags: object|null
 * }}
 */
export function assessInstallAapBootstrapAdmission({
  data = {},
  inventory = null,
  discoverError = '',
  storageClasses = null,
  storageDiscoveryStatus = '',
  storageDiscoveryError = ''
} = {}) {
  if (!isOpenShiftInstallAapPayload(data)) {
    return {
      ok: true,
      code: '',
      status: 200,
      blockers: [],
      mode: '',
      inventoryFlags: null
    };
  }

  const apiHost = text(data?.openshift?.api_host);
  const token = text(data?.openshift?.token);
  const namespace = text(data?.component_config?.aap?.namespace);
  const missingTarget = [];
  if (!apiHost) missingTarget.push('OpenShift API host');
  if (!token) missingTarget.push('OpenShift API token');
  if (!namespace) missingTarget.push('AAP namespace');
  if (missingTarget.length) {
    return {
      ok: false,
      code: 'install-aap-target-incomplete',
      status: 400,
      blockers: [
        `Install AAP needs ${missingTarget.join(', ')} before discovery and Run.`
      ],
      mode: resolveAapInstallMode(data?.component_config?.aap || {}),
      inventoryFlags: null
    };
  }

  if (discoverError) {
    return {
      ok: false,
      code: 'install-aap-discovery-failed',
      status: 409,
      blockers: [
        `Fresh OpenShift discovery failed: ${discoverError}`,
        'Fix API host, token, TLS, or network access, then retry Run AAP Install.'
      ],
      mode: resolveAapInstallMode(data?.component_config?.aap || {}),
      inventoryFlags: null
    };
  }

  if (!inventory || typeof inventory !== 'object') {
    return {
      ok: false,
      code: 'install-aap-discovery-required',
      status: 409,
      blockers: [
        'Fresh OpenShift discovery did not return an inventory. Retry Run AAP Install.'
      ],
      mode: resolveAapInstallMode(data?.component_config?.aap || {}),
      inventoryFlags: null
    };
  }

  const gate = assessAapInstallModeGate({
    cfg: data?.component_config?.aap || {},
    inventory,
    installTarget: 'openshift'
  });

  if (gate.ok) {
    const storageMissing = aapInstallDefaultStorageMissing(data?.component_config?.aap || {}, {
      storageClasses,
      discoveryRan: storageDiscoveryStatus === 'ok' || Array.isArray(storageClasses),
      discoveryError: storageDiscoveryStatus === 'denied' || storageDiscoveryStatus === 'error'
        ? (storageDiscoveryError || storageDiscoveryStatus)
        : ''
    });
    if (storageMissing.length) {
      return {
        ok: false,
        code: 'install-aap-storage-blocked',
        status: 409,
        blockers: storageMissing,
        mode: gate.mode || resolveAapInstallMode(data?.component_config?.aap || {}),
        inventoryFlags: inventory.flags || null
      };
    }
    return {
      ok: true,
      code: '',
      status: 200,
      blockers: [],
      mode: gate.mode || resolveAapInstallMode(data?.component_config?.aap || {}),
      inventoryFlags: inventory.flags || null
    };
  }

  return {
    ok: false,
    code: 'install-aap-mode-blocked',
    status: 409,
    blockers: Array.isArray(gate.blockers) && gate.blockers.length
      ? gate.blockers
      : ['Install AAP is blocked until Fresh / Resume / Clean Reinstall is safe for this namespace.'],
    mode: gate.mode || resolveAapInstallMode(data?.component_config?.aap || {}),
    inventoryFlags: inventory.flags || null
  };
}

/**
 * HTTP body for a blocked Install AAP admission (never a fabricated Ansible failure).
 */
export function installAapAdmissionBlockedBody(assessment = {}) {
  const blockers = Array.isArray(assessment.blockers) ? assessment.blockers : [];
  return {
    status: 'blocked',
    code: assessment.code || 'install-aap-mode-blocked',
    // Explicitly not a playbook exit — admission never started Ansible.
    exitCode: null,
    error: blockers.length
      ? `Install AAP blocked before execution.\n${blockers.map((b) => `• ${b}`).join('\n')}`
      : 'Install AAP blocked before execution.',
    blockers,
    mode: assessment.mode || '',
    inventoryFlags: assessment.inventoryFlags || null
  };
}

/**
 * Toast / import-status danger (not green success) for admission and other non-import errors.
 */
export function importStatusIsDanger(status = '') {
  const s = String(status || '');
  if (!s) return false;
  if (/^Import failed/i.test(s)) return true;
  if (/^Blocked\b/i.test(s)) return true;
  if (/\bblocked\b/i.test(s)) return true;
  if (/^ERROR:/i.test(s)) return true;
  if (/\bfailed\b/i.test(s) && !/^Import (complete|applied|ok)/i.test(s)) return true;
  if (/^Focused run not started/i.test(s)) return true;
  if (/^Configuration cannot run/i.test(s)) return true;
  if (/^Galaxy API token required/i.test(s)) return true;
  if (/^Bootstrap needs/i.test(s)) return true;
  if (/^Fix OIDC/i.test(s)) return true;
  if (/^NFS Helm chart unavailable/i.test(s)) return true;
  if (/already running/i.test(s)) return true;
  return false;
}
