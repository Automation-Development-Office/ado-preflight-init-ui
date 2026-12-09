/**
 * Install OpenShift operations (O1). Pure helpers shared by the panel and the tests.
 *
 * The labels here are the product vocabulary for the agent installer:
 *
 *   Validate / Generate / Download / Prepare installation  work today and start nothing.
 *   Start installation / Monitor installation              are not available yet.
 *
 * Nothing in this file calls the network. Nothing here may call POST /api/bootstrap or
 * POST /api/openshift-agent/run.
 */

export const INSTALL_OPERATIONS = Object.freeze([
  {
    id: 'validate',
    label: 'Validate',
    available: true,
    summary: 'Check the form. For a disconnected install this also checks the mirror configuration.'
  },
  {
    id: 'generate',
    label: 'Generate and preview',
    available: true,
    summary: 'Build install-config.yaml and agent-config.yaml in memory and show them. Secrets are withheld from the preview.'
  },
  {
    id: 'download',
    label: 'Download sanitized files',
    available: true,
    summary: 'Download a ZIP of the YAML with hostnames, addresses, MACs, secrets and certificates replaced by placeholders. It is for review and support, not for installing.'
  },
  {
    id: 'prepare',
    label: 'Prepare installation bundle',
    available: true,
    summary: 'Write the real install-config.yaml, agent-config.yaml, an imageset-config.yaml, TRANSFER.md, a manifest with checksums and a field manual to a bundle directory in this pod. install-config.yaml and credentials/ hold your pull secret and are readable by the owner only. This does not start an installation.'
  },
  {
    id: 'start',
    label: 'Start installation',
    available: false,
    summary: 'Create the boot image and start the installer.'
  },
  {
    id: 'monitor',
    label: 'Monitor installation',
    available: false,
    summary: 'Follow the installer until the cluster is up.'
  }
]);

export const INSTALL_NOT_AVAILABLE_REASON = 'Not available yet. Starting the installer from Preflight needs a version-matched '
  + 'openshift-install, a job record that survives a restart, and a place to keep boot images. Until then, prepare the files here and run the installer yourself.';

const STATUS_LABELS = Object.freeze({
  pass: 'Passed',
  blocked: 'Blocked',
  fail: 'Failed',
  warn: 'Warning',
  not_checked: 'Not checked',
  unavailable: 'Not available',
  info: 'Not used',
  pending: 'Needs action outside Preflight'
});

export function readinessStatusLabel(status) {
  return STATUS_LABELS[status] || 'Not checked';
}

/** The body every /api/openshift-agent/* request sends: the form plus the connected/disconnected choice. */
export function agentRequestBody(config, disconnected) {
  return { ...(config && typeof config === 'object' ? config : {}), disconnected: disconnected === true };
}

/** Turn an error response body (JSON text or plain text) into readable messages. */
export function agentApiErrors(bodyText, status) {
  const raw = String(bodyText || '').trim();
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.errors) && parsed.errors.length) return parsed.errors.map(String);
      if (parsed.error) return [String(parsed.error)];
    } catch {
      // not JSON
    }
    if (!raw.startsWith('<')) return [raw.slice(0, 300)];
  }
  return [`The request failed with status ${status}.`];
}

/** Heading for the validation block. */
export function validationHeadline(result, disconnected) {
  if (!result) return '';
  if (result.valid) {
    return disconnected
      ? 'The configuration checks passed. Registry content and the network were not checked.'
      : 'The configuration checks passed.';
  }
  return 'The configuration has problems to fix.';
}
