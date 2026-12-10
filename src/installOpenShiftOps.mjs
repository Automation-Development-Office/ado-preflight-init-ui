/**
 * Install OpenShift Advanced operations helpers.
 *
 * Validate / Generate / Download / Prepare installation work in this panel.
 * Agent ISO generation, monitoring and verification live on the Step 6 Installation Console.
 * The legacy POST /api/openshift-agent/run gate stays closed.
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
    label: 'Generate Agent ISO',
    available: false,
    summary: 'Create the bootable Agent ISO with a prepared openshift-install.'
  },
  {
    id: 'monitor',
    label: 'Monitor installation',
    available: false,
    summary: 'Follow openshift-install wait-for after you boot the machines from the ISO.'
  }
]);

/** Shown next to Advanced actions that belong on the Installation Console instead. */
export const INSTALL_CONSOLE_GUIDANCE = 'Use the Installation Console (Step 6): prepare tools, Generate ISO, Download ISO, '
  + 'Start monitoring after boot, then Verify. The legacy /api/openshift-agent/run endpoint stays closed.';

/** @deprecated Use INSTALL_CONSOLE_GUIDANCE */
export const INSTALL_NOT_AVAILABLE_REASON = INSTALL_CONSOLE_GUIDANCE;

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

/**
 * Start a browser download without buffering the response in JavaScript.
 * Agent ISOs are ~1–2 GiB; fetch()+blob() freezes the tab until the whole file
 * is in memory. An <a download> lets the browser stream to disk instead.
 * Returns false when url is empty or document is unavailable (non-browser).
 */
export function startBrowserFileDownload(url, fileName) {
  const href = String(url || '').trim();
  if (!href) return false;
  if (typeof document === 'undefined' || !document?.body) return false;
  const link = document.createElement('a');
  link.href = href;
  const name = String(fileName || '').trim();
  if (name) link.download = name;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  return true;
}
