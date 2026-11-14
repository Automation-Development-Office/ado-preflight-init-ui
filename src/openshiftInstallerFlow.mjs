// Labels for the OpenShift agent installer. The job still runs in the preflight pod.

/** Sidebar Install OpenShift: Target (cluster) → Configure (nodes) → shared Step 5. */
export const INSTALLER_STAGES = [
  { id: 'cluster', n: '1', title: 'Target' },
  { id: 'nodes', n: '2', title: 'Configure' }
];

/** Full agent tooling (legacy / ocp-tools) still exposes review + install monitors. */
export const INSTALLER_STAGES_FULL = [
  { id: 'cluster', n: '1', title: 'Target' },
  { id: 'nodes', n: '2', title: 'Configure' },
  { id: 'review', n: '3', title: 'Review' },
  { id: 'install', n: '4', title: 'Install' }
];

export const INSTALL_METHODS = [
  {
    id: 'image',
    title: 'Generate bootable ISO',
    summary: 'Create the agent ISO for booting your cluster nodes.',
    next: 'The existing installer generates an ISO in this preflight pod. You need to make that ISO accessible to your nodes and boot them. Generating the ISO does not install the cluster.',
    action: 'Generate bootable ISO',
    confirm: 'Generate the agent ISO in this preflight pod? This does not boot the nodes or install the cluster.'
  },
  {
    id: 'pxe',
    title: 'Generate PXE boot files',
    summary: 'Prepare network-boot installation artifacts.',
    next: 'The existing installer writes PXE files in this preflight pod. You need to serve those files and boot the nodes from them. Generating PXE files does not install the cluster.',
    action: 'Generate PXE boot files',
    confirm: 'Generate PXE boot files in this preflight pod? This does not boot the nodes or install the cluster.'
  },
  {
    id: 'install',
    title: 'Monitor disconnected installation',
    summary: 'Run the existing installer wait workflow after the nodes have been booted.',
    next: 'This writes PXE files in this preflight pod, then waits for bootstrap and install to finish. It does not boot or provision the machines. Boot the nodes yourself before relying on the wait.',
    action: 'Monitor disconnected installation',
    confirm: 'Start the existing wait workflow in this preflight pod? This does not boot or provision the nodes.'
  }
];

export function installMethod(id) {
  return INSTALL_METHODS.find(method => method.id === id) || INSTALL_METHODS[0];
}

export function nextInstallerStage(stage, { full = false } = {}) {
  const order = (full ? INSTALLER_STAGES_FULL : INSTALLER_STAGES).map(item => item.id);
  const index = order.indexOf(stage);
  if (index < 0) return 'cluster';
  if (index >= order.length - 1) return full ? order[index] : null;
  return order[index + 1];
}

export function previousInstallerStage(stage, { full = false } = {}) {
  const order = (full ? INSTALLER_STAGES_FULL : INSTALLER_STAGES).map(item => item.id);
  const index = order.indexOf(stage);
  if (index <= 0) return 'cluster';
  return order[index - 1];
}

export function errorsForNode(errors, node, index) {
  const label = String(node?.hostname || '').trim();
  const nodeLabel = `Node ${index + 1}`;
  return (errors || []).filter(error => {
    const text = String(error);
    if (text.startsWith(`${nodeLabel} `)) return true;
    if (label && (text.startsWith(`${label} `) || text === `Duplicate hostname: ${label}.`)) return true;
    if (node?.macAddress && text.includes(String(node.macAddress))) return true;
    if (node?.secondaryMacAddress && text.includes(String(node.secondaryMacAddress))) return true;
    if (node?.ipAddress && text.includes(String(node.ipAddress))) return true;
    return false;
  });
}

export function clusterLevelErrors(errors, nodes) {
  const claimed = new Set();
  (nodes || []).forEach((node, index) => {
    errorsForNode(errors, node, index).forEach(error => claimed.add(error));
  });
  return (errors || []).filter(error => !claimed.has(error));
}

export function installOutcome(watch) {
  if (!watch) return null;
  if (watch.error) {
    return {
      tone: 'failed',
      title: 'The job did not start',
      detail: String(watch.error)
    };
  }
  if (watch.running || watch.code === null || watch.code === undefined) {
    return {
      tone: 'running',
      title: 'Running in this preflight pod',
      detail: 'This is the live log from the existing installer. A finished ISO or PXE job is not an installed cluster.'
    };
  }
  const code = Number(watch.code);
  if (code === 127) {
    return {
      tone: 'failed',
      title: 'openshift-install is not in this pod',
      detail: 'The job ended with exit code 127. No installation media was confirmed, and the cluster is not installed.'
    };
  }
  if (code !== 0) {
    return {
      tone: 'failed',
      title: 'The job ended without success',
      detail: `Exit code ${watch.code}. The cluster is not reported as installed.`
    };
  }
  if (watch.action === 'image') {
    return {
      tone: 'media',
      title: 'ISO files were written in this preflight pod',
      detail: 'The cluster is not installed. Make the ISO accessible to the nodes and boot them yourself.'
    };
  }
  if (watch.action === 'pxe') {
    return {
      tone: 'media',
      title: 'PXE files were written in this preflight pod',
      detail: 'The cluster is not installed. Serve these files and boot the nodes yourself.'
    };
  }
  return {
    tone: 'wait',
    title: 'The installer wait finished',
    detail: 'Exit code 0 means openshift-install reported bootstrap and install complete. This pod did not boot or provision the machines.'
  };
}
