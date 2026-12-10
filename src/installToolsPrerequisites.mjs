/**
 * Installer prerequisites derived from the managed tools inventory.
 *
 * One source of truth: the same installTools.inventory() result used by Installation Tools,
 * ISO generation, monitoring and verification. Do not re-discover binaries via PATH or
 * OPENSHIFT_INSTALL_BIN here — that path is legacy and contradicts prepared tools.
 */

function tierStatus(rows) {
  if (rows.some((r) => r.status === 'fail')) return 'fail';
  if (rows.some((r) => r.status === 'not_checked')) return 'not_checked';
  if (rows.some((r) => r.status === 'warn')) return 'warn';
  return 'pass';
}

function toolById(inventory, id) {
  const tools = Array.isArray(inventory?.tools) ? inventory.tools : [];
  return tools.find((tool) => tool.id === id) || null;
}

function installerRow(tool, releaseVersion) {
  const release = String(releaseVersion || inventoryRelease(tool) || '').trim();
  if (!tool || tool.state === 'not_available' || !tool.detected) {
    return {
      id: 'openshift-install',
      label: 'openshift-install for the selected release',
      status: 'fail',
      detail: release
        ? `Not prepared for ${release}. Use Installation Tools → Download & Prepare (connected) or Upload & Prepare (disconnected). Managed binaries live under PREFLIGHT_TOOLS_DIR.`
        : 'Choose an exact OpenShift release, then prepare openshift-install in Installation Tools.'
    };
  }
  const detected = tool.detected;
  if (tool.state === 'architecture_mismatch') {
    return {
      id: 'openshift-install',
      label: 'openshift-install for the selected release',
      status: 'fail',
      detail: `Prepared binary architecture (${detected.architectureLabel || detected.architecture || 'unknown'}) does not match this Preflight runtime. Prepare the matching architecture.`
    };
  }
  if (tool.state === 'version_mismatch' || detected.versionStatus === 'mismatch') {
    return {
      id: 'openshift-install',
      label: 'openshift-install for the selected release',
      status: 'fail',
      detail: detected.versionReason
        || `Prepared ${detected.version || 'installer'} does not match release ${release}. Prepare the exact release installer.`
    };
  }
  if (tool.state === 'verification_failed' || tool.state === 'needs_verification_files') {
    return {
      id: 'openshift-install',
      label: 'openshift-install for the selected release',
      status: 'fail',
      detail: tool.state === 'needs_verification_files'
        ? 'A binary is present but publisher trust is incomplete. Upload sha256sum.txt.gpg (disconnected) or re-run Download & Prepare.'
        : 'The prepared installer failed verification. Do not use it; prepare again from a trusted archive.'
    };
  }
  if ((tool.state === 'available_verified' || tool.state === 'available_image')
    && detected.executable !== false
    && (detected.versionStatus === 'match' || detected.versionStatus === 'compatible')) {
    const where = detected.locationLabel || (tool.state === 'available_image' ? 'Container image / OPENSHIFT_INSTALL_BIN' : 'Prepared in Preflight');
    const trust = detected.trustLabel || detected.trust || (tool.state === 'available_image' ? 'image-provided' : 'verified');
    const managedNote = tool.state === 'available_verified'
      ? 'Exact release match for ISO generation.'
      : 'Matches the selected release. Prefer Download & Prepare into managed storage for durable installs.';
    return {
      id: 'openshift-install',
      label: 'openshift-install for the selected release',
      status: 'pass',
      detail: `${tool.state === 'available_verified' ? 'Prepared' : 'Found'} ${detected.version} (${where}; ${trust}). ${managedNote}`
    };
  }
  if (tool.state === 'downloading' || tool.state === 'uploading' || tool.state === 'verifying') {
    return {
      id: 'openshift-install',
      label: 'openshift-install for the selected release',
      status: 'not_checked',
      detail: 'Preparation is still in progress. Wait for Installation Tools to finish.'
    };
  }
  return {
    id: 'openshift-install',
    label: 'openshift-install for the selected release',
    status: 'fail',
    detail: `Installer state is ${tool.stateLabel || tool.state}. Prepare a verified openshift-install for ${release || 'the selected release'} in Installation Tools.`
  };
}

function inventoryRelease(tool) {
  return tool?.detected?.release || '';
}

function installerVersionRow(tool, releaseVersion) {
  const release = String(releaseVersion || '').trim();
  if (!release) {
    return {
      id: 'installer-version',
      label: 'openshift-install version matches the release',
      status: 'not_checked',
      detail: 'Select an exact release to evaluate installer version matching.'
    };
  }
  if (!tool?.detected) {
    return {
      id: 'installer-version',
      label: 'openshift-install version matches the release',
      status: 'fail',
      detail: `No prepared installer for ${release}. Version matching cannot pass until Installation Tools prepares openshift-install.`
    };
  }
  const detected = tool.detected;
  if (detected.versionStatus === 'match') {
    return {
      id: 'installer-version',
      label: 'openshift-install version matches the release',
      status: 'pass',
      detail: `Prepared ${detected.version} matches release ${release}.`
    };
  }
  if (detected.versionStatus === 'compatible') {
    return {
      id: 'installer-version',
      label: 'openshift-install version matches the release',
      status: 'pass',
      detail: detected.versionReason || `Prepared ${detected.version} is compatible with release ${release}.`
    };
  }
  if (detected.versionStatus === 'mismatch') {
    return {
      id: 'installer-version',
      label: 'openshift-install version matches the release',
      status: 'fail',
      detail: detected.versionReason || `Prepared ${detected.version} does not match release ${release}.`
    };
  }
  return {
    id: 'installer-version',
    label: 'openshift-install version matches the release',
    status: 'not_checked',
    detail: `Release ${release} is set; installer version status is ${detected.versionStatus || 'unknown'}.`
  };
}

function ocRow(tool, releaseVersion) {
  const release = String(releaseVersion || '').trim();
  if (!tool || !tool.detected) {
    return {
      id: 'oc',
      label: 'oc client for the selected release',
      status: 'fail',
      detail: release
        ? `No compatible oc for ${release}. Use Installation Tools to prepare a matching CLI (preferred over the container image oc).`
        : 'Prepare oc in Installation Tools after selecting an exact release.'
    };
  }
  const detected = tool.detected;
  if (tool.state === 'available_verified'
    && (detected.versionStatus === 'match' || detected.versionStatus === 'compatible')
    && detected.executable !== false) {
    return {
      id: 'oc',
      label: 'oc client for the selected release',
      status: 'pass',
      detail: `Prepared ${detected.version} (${detected.locationLabel || 'Prepared in Preflight'}; ${detected.trustLabel || detected.trust || 'verified'}). Preferred over the system image oc.`
    };
  }
  if (tool.state === 'available_image'
    && (detected.versionStatus === 'match' || detected.versionStatus === 'compatible')) {
    return {
      id: 'oc',
      label: 'oc client for the selected release',
      status: 'pass',
      detail: `Using container image oc ${detected.version} at ${detected.locationLabel || '/usr/local/bin/oc'} (compatible with ${release || 'the selected release'}).`
    };
  }
  if (tool.state === 'version_mismatch' || detected.versionStatus === 'mismatch'
    || tool.state === 'architecture_mismatch') {
    const where = detected.locationLabel || (detected.source === 'image' ? 'container image' : 'prepared copy');
    const reason = detected.versionReason
      || `${detected.version || 'oc'} from ${where} is not compatible with ${release || 'the selected release'}.`;
    return {
      id: 'oc',
      label: 'oc client for the selected release',
      status: 'fail',
      detail: `${reason} Prepare a matching CLI in Installation Tools.`
    };
  }
  if (tool.state === 'available_image') {
    return {
      id: 'oc',
      label: 'oc client for the selected release',
      status: 'warn',
      detail: `Container image oc ${detected.version || ''} at ${detected.locationLabel || '/usr/local/bin/oc'} is present, but compatibility with ${release || 'the selected release'} is not confirmed. Prepare a matching CLI in Installation Tools.`
    };
  }
  return {
    id: 'oc',
    label: 'oc client for the selected release',
    status: 'fail',
    detail: `oc state is ${tool.stateLabel || tool.state}. Prepare a compatible CLI in Installation Tools.`
  };
}

/**
 * @param {object|null} inventory Result of installTools.inventory()
 * @param {{ installDirWritable?: boolean|null, releaseVersion?: string }} [options]
 */
export function buildInstallerPrerequisitesFromInventory(inventory, {
  installDirWritable = null,
  releaseVersion = ''
} = {}) {
  const release = String(releaseVersion || inventory?.release || '').trim();
  const installer = toolById(inventory, 'openshift-install');
  const oc = toolById(inventory, 'oc');
  const rows = [
    installerRow(installer, release),
    installerVersionRow(installer, release),
    ocRow(oc, release),
    {
      id: 'install-dir',
      label: 'Install directory writable',
      status: installDirWritable === null ? 'not_checked' : (installDirWritable ? 'pass' : 'fail'),
      detail: installDirWritable === null
        ? 'Not checked.'
        : (installDirWritable ? 'The pod can write installation files.' : 'The pod cannot write the install directory.')
    }
  ];
  return {
    checks: rows,
    status: tierStatus(rows),
    source: 'managed-tools-inventory',
    release
  };
}

/** Capability-aware execution tier rows. Generic /run stays closed; ISO + monitor + verify are live. */
export function buildExecutionReadinessRows({
  prerequisites = null,
  toolsReady = null
} = {}) {
  const installerOk = prerequisites?.checks?.find((row) => row.id === 'openshift-install')?.status === 'pass'
    && prerequisites?.checks?.find((row) => row.id === 'installer-version')?.status === 'pass';
  const ready = toolsReady === true || installerOk;
  return [
    {
      id: 'generate-iso',
      label: 'Generate Agent ISO in Preflight',
      status: ready ? 'pass' : 'fail',
      detail: ready
        ? 'Verified installer is prepared. Use Step 6 → Generate ISO.'
        : 'Prepare a verified openshift-install for the selected release in Installation Tools first.'
    },
    {
      id: 'monitor-install',
      label: 'Monitor installation after boot',
      status: ready ? 'pass' : 'not_checked',
      detail: ready
        ? 'Available on the Installation Console after you download the ISO and boot machines (Start monitoring).'
        : 'Available after tools are prepared and an ISO exists.'
    },
    {
      id: 'verify-cluster',
      label: 'Verify cluster',
      status: ready ? 'pass' : 'not_checked',
      detail: ready
        ? 'Available on the Installation Console after monitoring reports bootstrap complete.'
        : 'Available after tools are prepared and installation monitoring succeeds.'
    },
    {
      id: 'start',
      label: 'Generic installer run endpoint',
      status: 'unavailable',
      detail: 'POST /api/openshift-agent/run stays closed. Use Generate ISO, Start monitoring and Verify on the Installation Console instead of the legacy run endpoint.'
    }
  ];
}
