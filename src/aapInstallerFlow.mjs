// Guided Install AAP: Target → Configure → shared Step 5/6 (Bootstrap).
import {
  aapInstallReviewExtraLines,
  aapInstallStorageMissing,
  aapInstallDatabaseMissing
} from './aapInstallComponents.mjs';

export const AAP_INSTALLER_STAGES = [
  { id: 'target', n: '1', title: 'Target' },
  { id: 'configure', n: '2', title: 'Configure' }
];

export const AAP_INSTALL_METHODS = [
  {
    id: 'scaffold',
    title: 'Generate scaffolding',
    summary: 'Run the existing bootstrap job to generate playbooks and vars for this installation.',
    next: 'Scaffolding writes the preflight JSON and generated Ansible into this preflight pod. It does not install AAP by itself. After it succeeds, the install playbooks can run.'
  },
  {
    id: 'playbooks',
    title: 'Run install playbooks',
    summary: 'Execute the generated AAP installation playbooks in this preflight pod.',
    next: 'Playbooks install the OpenShift operator CR or the Standalone RHEL setup. A successful exit means the automation finished, not that AAP is healthy or ready for Controller work.'
  }
];

export function aapInstallMethod(id) {
  return AAP_INSTALL_METHODS.find(method => method.id === id) || AAP_INSTALL_METHODS[0];
}

export function nextAapInstallerStage(stage) {
  const order = AAP_INSTALLER_STAGES.map(item => item.id);
  const index = order.indexOf(stage);
  if (index < 0) return 'target';
  if (index >= order.length - 1) return null; // Configure → shared Step 5
  return order[index + 1];
}

export function previousAapInstallerStage(stage) {
  const order = AAP_INSTALLER_STAGES.map(item => item.id);
  const index = order.indexOf(stage);
  if (index <= 0) return 'target';
  return order[index - 1];
}

function installTarget(source) {
  const raw = String(
    source?.pre_installs?.aap?.install_target
    || source?.component_config?.aap?.install_target
    || 'openshift'
  ).trim().toLowerCase();
  return raw === 'rhel' ? 'rhel' : 'openshift';
}

export function aapInstallReview(source) {
  const target = installTarget(source);
  const cfg = source?.component_config?.aap || {};
  const pre = source?.pre_installs?.aap || {};
  const aap = source?.aap || {};
  const missing = [];
  const lines = [];

  lines.push(target === 'rhel' ? 'Install target: Standalone (RHEL)' : 'Install target: OpenShift');
  lines.push(`AAP version: ${cfg.deployment_version || aap.version || '(empty)'}`);

  if (!String(aap.vault_password || '').trim()) missing.push('Vault password');
  if (!String(aap.admin_password || '').trim()) missing.push('Admin password');

  if (target === 'rhel') {
    const host = String(pre.standalone_hostname || cfg.standalone_hostname || '').trim();
    const sshUser = String(pre.aap_setup_ssh_user || cfg.aap_setup_ssh_user || '').trim();
    const sshPass = String(pre.aap_setup_ssh_password || cfg.aap_setup_ssh_password || '').trim();
    const sshKey = String(pre.aap_setup_ssh_private_key_secret || cfg.aap_setup_ssh_private_key_secret || '').trim();
    lines.push(`RHEL / VM hostname: ${host || '(empty)'}`);
    lines.push(`Database hostname: ${pre.standalone_database_hostname || cfg.standalone_database_hostname || '(same as the VM)'}`);
    lines.push(`Containerized setup: ${pre.aap_setup_containerized === false || cfg.aap_setup_containerized === false ? 'no' : 'yes'}`);
    lines.push(`SSH user: ${sshUser || '(empty)'}`);
    lines.push(`SSH password: ${sshPass ? 'set' : '(empty)'}`);
    lines.push(`SSH private key: ${sshKey ? 'set' : '(empty)'}`);
    if (!host) missing.push('RHEL / VM hostname');
    if (!sshUser) missing.push('SSH user');
    if (!sshPass && !sshKey) missing.push('SSH password or private key');
  } else {
    const apiHost = String(source?.openshift?.api_host || '').trim();
    const token = String(source?.openshift?.token || '').trim();
    lines.push(`OpenShift API host: ${apiHost || '(empty)'}`);
    lines.push(`Namespace: ${cfg.namespace || '(empty)'}`);
    lines.push(`Operator scope: ${cfg.operator_scope || 'all_namespaces'}`);
    lines.push(`Controller replicas: ${cfg.replicas ?? '(default)'}`);
    aapInstallReviewExtraLines(cfg).forEach(line => lines.push(line));
    if (!apiHost) missing.push('OpenShift API host');
    if (!token) missing.push('OpenShift API token');
    if (!String(cfg.namespace || '').trim()) missing.push('Namespace');
    aapInstallStorageMissing(cfg).forEach(item => missing.push(item));
    aapInstallDatabaseMissing(cfg).forEach(item => missing.push(item));
  }

  lines.push(`License mode: ${pre.license_mode || cfg.license_mode || 'none'}`);
  lines.push(`Admin password: ${aap.admin_password ? 'set' : '(empty)'}`);
  lines.push(`Vault password: ${aap.vault_password ? 'set' : '(empty)'}`);

  return {
    target,
    lines,
    missing,
    ready: missing.length === 0
  };
}

export function aapInstallOutcome(kind) {
  if (kind === 'scaffold') {
    return {
      tone: 'scaffold',
      title: 'Scaffolding finished',
      detail: 'Playbooks and vars were generated in this preflight pod. AAP is not installed yet.'
    };
  }
  if (kind === 'playbooks') {
    return {
      tone: 'playbooks',
      title: 'Installation automation finished',
      detail: 'The install playbooks exited successfully. That is not a health check. Confirm the route or service before treating AAP as ready.'
    };
  }
  return {
    tone: 'idle',
    title: 'No installation started',
    detail: 'Choose an operation and confirm before anything runs in this pod.'
  };
}
