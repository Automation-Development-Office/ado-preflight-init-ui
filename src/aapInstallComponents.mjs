/**
 * Install AAP OpenShift component selection + storage inheritance + validation.
 * Maps to infra.aap_utilities.aap_ocp_install (via ADO env overlay).
 * Do not invent CRD fields the role/templates do not support.
 */

import {
  HUB_S3_DEFAULT_REGION,
  inferHubS3Provider,
  resolveHubS3RegionField
} from './hubS3SecretDetect.mjs';
import {
  assessAapInstallModeGate,
  resolveAapInstallMode,
  scrubAapInstallModeForExport
} from './aapInstallDiscovery.mjs';

export {
  assessAapInstallModeGate,
  resolveAapInstallMode,
  scrubAapInstallModeForExport
};

export const AAP_INSTALL_CONFIG_TABS = [
  { id: 'general', label: 'General' },
  { id: 'controller', label: 'Controller' },
  { id: 'hub', label: 'Automation Hub' },
  { id: 'eda', label: 'EDA' }
];

/** Defaults for new Install AAP OpenShift configs (component_config.aap). */
export const AAP_INSTALL_COMPONENT_DEFAULTS = {
  install_controller: true,
  install_hub: true,
  // EDA optional; Controller + Hub is the default install pair.
  install_eda: false,
  install_lightspeed: false,
  // Thin supported profile when true — does not imply Controller-only.
  minimal_footprint: false,
  storage: '',
  hub_storage_override: false,
  hub_storage_class: '',
  hub_storage_size: '20Gi',
  hub_storage_type: 'file',
  // Hub S3/MinIO — values are written into the Kubernetes Secret (not CR fields).
  // Operator CR only references object_storage_s3_secret (Secret name).
  hub_s3_secret: '',
  hub_s3_bucket: '',
  hub_s3_region: HUB_S3_DEFAULT_REGION,
  hub_s3_endpoint: '',
  // Platform Gateway PostgreSQL (AAP 2.5+ unified: one managed instance, logical DBs).
  // Maps via platform_manifest_overrides.spec.database — not Hub file/S3 storage.
  database_type: 'managed',
  postgres_storage: '',
  postgres_storage_size: '20Gi',
  database_secret: '',
  postgres_requests_cpu: '',
  postgres_requests_memory: '',
  postgres_limits_cpu: '',
  postgres_limits_memory: '',
  controller_projects_persistence: false,
  controller_projects_storage_size: '8Gi',
  eda_replicas: 1,
  replicas: 1,
  // Existing-install handling — never silently delete or reuse incompatible DB state.
  // Empty until Discover runs; Run AAP Install is blocked without a mode when conflicts exist.
  install_mode: '',
  clean_reinstall_confirmed: false,
  clean_reinstall_plan_digest: '',
  clean_reinstall_confirm_api_host: '',
  clean_reinstall_confirm_namespace: '',
  clean_reinstall_confirm_phrase: ''
};

/**
 * Operator CR database contract (AAP 2.5+ AnsibleAutomationPlatform).
 * aap_ocp_install has no first-class postgres StorageClass key — use
 * aap_ocp_install_platform.platform_manifest_overrides.spec.database.
 *
 * Why ``spec`` nesting: infra.aap_utilities 3.5.0+ (including 4.0.0) combines
 * platform_manifest_overrides at the CR *document root*. A bare
 * ``{database: ...}`` becomes a sibling of ``spec`` and is dropped by the CRD.
 */
export const AAP_PLATFORM_DATABASE_OPERATOR_CONTRACT = {
  crPath: 'spec.database',
  aapUtilitiesOverridePath: 'platform_manifest_overrides.spec.database',
  aapUtilitiesCollection: 'infra.aap_utilities',
  aapUtilitiesVersionObserved: '4.0.0',
  aapUtilitiesMergeTask: 'roles/aap_ocp_install/tasks/build-platform-cr.yml',
  managedFields: {
    postgres_storage_class: 'Storage class for the managed PostgreSQL PVC',
    storage_requirements: 'PVC size under requests.storage (and optional limits)',
    resource_requirements: 'Optional CPU/memory for the database container'
  },
  externalFields: {
    database_secret: 'Secret name with external PostgreSQL connection settings'
  },
  topologyNote:
    'Fresh unified AAP installs normally use one managed PostgreSQL StatefulSet '
    + 'for Gateway/Controller/Hub/EDA with separate logical databases and users. '
    + 'They do not each require a separate PostgreSQL pod.',
  preflightMapsTo: {
    database_type: 'managed → omit database_secret; external → set database_secret',
    postgres_storage:
      'optional override → else General storage → else omit postgres_storage_class '
      + '(Operator/cluster default). Maps to platform_manifest_overrides.spec.database.postgres_storage_class',
    postgres_storage_size:
      'platform_manifest_overrides.spec.database.storage_requirements.requests.storage',
    database_secret: 'platform_manifest_overrides.spec.database.database_secret'
  }
};

/**
 * Operator / aap_ocp_install Hub S3 contract (AAP 2.5+ platform CR).
 * Endpoint, bucket, region, and keys live inside the Secret — not on the CR.
 */
export const AAP_HUB_S3_OPERATOR_CONTRACT = {
  crFields: ['storage_type', 'object_storage_s3_secret'],
  secretRequiredKeys: [
    's3-access-key-id',
    's3-secret-access-key',
    's3-bucket-name',
    's3-region'
  ],
  secretOptionalKeys: ['s3-endpoint'],
  tlsNote:
    'No Operator CR field for Hub S3 TLS/CA. Use an https:// endpoint and cluster trust; '
    + 'there is no Preflight field for a custom S3 CA.',
  preflightMapsTo: {
    hub_storage_type: 'aap_ocp_install_hub.storage_type',
    hub_s3_secret: 'aap_ocp_install_hub.object_storage_s3_secret'
  }
};

/**
 * Supported thin Minimal Footprint profile applied by ADO env generation.
 * Only first-class aap_ocp_install keys — not Operator CPU/memory request cuts.
 */
export const AAP_MINIMAL_FOOTPRINT_PROFILE = {
  id: 'aap-ocp-install-thin-replicas',
  applied: [
    'aap_ocp_install_controller.replicas = 1',
    'aap_ocp_install_controller.create_preload_data = false',
    'aap_ocp_install_controller.projects_persistence = false (unless you explicitly enable projects PVC)',
    'aap_ocp_install_eda.replicas = 1 when EDA is installed'
  ],
  notApplied: [
    'Operator default CPU/memory requests and limits are unchanged',
    'Hub worker/content/web replica counts are not first-class aap_ocp_install keys — left to operator defaults',
    'Does not disable Controller, Hub, or EDA'
  ]
};

/**
 * Resolve install flags. Explicit install_* wins.
 * Legacy: minimal_footprint alone (no install_hub/eda keys) still means Hub/EDA off.
 */
export function resolveAapInstallFlags(cfg = {}) {
  const minimal = cfg.minimal_footprint === true;
  const has = (key) => Object.prototype.hasOwnProperty.call(cfg, key)
    && cfg[key] !== undefined
    && cfg[key] !== null
    && cfg[key] !== '';

  const controller = has('install_controller')
    ? cfg.install_controller !== false
    : true;

  let hub;
  if (has('install_hub')) hub = cfg.install_hub !== false;
  else if (minimal) hub = false;
  else hub = true;

  let eda;
  if (has('install_eda')) eda = cfg.install_eda !== false;
  else if (minimal) eda = false;
  // New configs default EDA off; explicit true in JSON still wins via has().
  else eda = false;

  let lightspeed;
  if (has('install_lightspeed')) lightspeed = cfg.install_lightspeed === true;
  else lightspeed = false;

  return {
    minimal_footprint: minimal,
    install_controller: controller,
    install_hub: hub,
    install_eda: eda,
    install_lightspeed: lightspeed
  };
}

/** Whether an Install AAP config tab may be opened for the current flags. */
export function aapInstallTabEnabled(tabId, flags = {}) {
  const id = String(tabId || '').trim();
  if (id === 'general') return true;
  if (id === 'controller') return flags.install_controller === true;
  if (id === 'hub') return flags.install_hub === true;
  if (id === 'eda') return flags.install_eda === true;
  return false;
}

/** Fall back to General when the active tab's component is deselected. */
export function ensureActiveAapInstallTab(tabId, flags = {}) {
  return aapInstallTabEnabled(tabId, flags) ? tabId : 'general';
}

/** At least one platform component must stay selected. */
export function aapInstallHasSelectedComponent(flags = {}) {
  return Boolean(
    flags.install_controller
    || flags.install_hub
    || flags.install_eda
    || flags.install_lightspeed
  );
}

/**
 * Apply a component checkbox change without dropping the last selection.
 * Returns null when the change would leave zero components selected.
 */
export function applyAapInstallFlagChange(flags = {}, key, checked) {
  const next = {
    ...flags,
    [key]: checked === true
  };
  if (!aapInstallHasSelectedComponent(next)) return null;
  return next;
}

/**
 * Effective aap_ocp_install_* values after Minimal Footprint thin profile.
 * Does not change install_* component selection.
 */
export function resolveAapMinimalFootprintSettings(cfg = {}) {
  const flags = resolveAapInstallFlags(cfg);
  const userReplicas = Number(cfg.replicas ?? cfg.controller_replicas ?? 1);
  const userEdaReplicas = Number(cfg.eda_replicas ?? 1);
  const projectsExplicit = cfg.controller_projects_persistence === true;

  if (!flags.minimal_footprint) {
    return {
      active: false,
      controllerReplicas: Number.isFinite(userReplicas) && userReplicas > 0 ? userReplicas : 1,
      edaReplicas: Number.isFinite(userEdaReplicas) && userEdaReplicas > 0 ? userEdaReplicas : 1,
      createPreloadData: true,
      projectsPersistence: projectsExplicit,
      applied: [],
      notApplied: AAP_MINIMAL_FOOTPRINT_PROFILE.notApplied
    };
  }

  return {
    active: true,
    controllerReplicas: 1,
    edaReplicas: 1,
    createPreloadData: false,
    // Explicit projects PVC still allowed; otherwise keep false for the thin profile.
    projectsPersistence: projectsExplicit,
    applied: AAP_MINIMAL_FOOTPRINT_PROFILE.applied,
    notApplied: AAP_MINIMAL_FOOTPRINT_PROFILE.notApplied
  };
}

/** managed | external — default managed for OpenShift platform installs. */
export function resolveAapDatabaseType(cfg = {}) {
  const raw = String(cfg.database_type || 'managed').trim().toLowerCase();
  if (raw === 'external' || raw === 'external_postgres') return 'external';
  return 'managed';
}

/**
 * Explicit PostgreSQL StorageClass override only (may be blank).
 * Does not invent defaults or inherit General.
 */
export function resolveAapPostgresStorageClassExplicit(cfg = {}) {
  return String(
    cfg.postgres_storage
    || cfg.postgres_storage_class
    || ''
  ).trim();
}

/**
 * Effective PostgreSQL StorageClass for Operator CR mapping.
 * Order: explicit override → General AAP StorageClass → unset (Operator/cluster default).
 * Never invents nfs-csi when both are blank.
 *
 * @returns {{ className: string, source: 'explicit'|'general'|'unset' }}
 */
export function resolveAapPostgresStorageClassResolution(cfg = {}) {
  const explicit = resolveAapPostgresStorageClassExplicit(cfg);
  if (explicit) {
    return { className: explicit, source: 'explicit' };
  }
  // General storage only when the user set it — do not use resolveAapDefaultStorageClass
  // (do not invent a StorageClass name for Hub file inheritance).
  const general = String(cfg.storage || '').trim();
  if (general) {
    return { className: general, source: 'general' };
  }
  return { className: '', source: 'unset' };
}

/** Effective PostgreSQL StorageClass name (may be empty). */
export function resolveAapPostgresStorageClass(cfg = {}) {
  return resolveAapPostgresStorageClassResolution(cfg).className;
}

export function resolveAapPostgresStorageSize(cfg = {}) {
  return String(cfg.postgres_storage_size || '20Gi').trim() || '20Gi';
}

export function resolveAapDatabaseSecret(cfg = {}) {
  return String(cfg.database_secret || '').trim();
}

/**
 * Build the database object that belongs under Platform CR ``spec.database``
 * (and under ``platform_manifest_overrides.spec.database`` for aap_utilities).
 * Independent of Hub file/S3 storage.
 * Omits postgres_storage_class when both override and General are blank.
 *
 * @returns {object|null} database override, or null when nothing to emit
 */
export function buildAapPlatformDatabaseOverride(cfg = {}) {
  const type = resolveAapDatabaseType(cfg);
  if (type === 'external') {
    const secret = resolveAapDatabaseSecret(cfg);
    if (!secret) return null;
    return { database_secret: secret };
  }

  const out = {};
  const sc = resolveAapPostgresStorageClass(cfg);
  if (sc) out.postgres_storage_class = sc;

  const size = resolveAapPostgresStorageSize(cfg);
  out.storage_requirements = {
    requests: { storage: size }
  };

  const reqCpu = String(cfg.postgres_requests_cpu || '').trim();
  const reqMem = String(cfg.postgres_requests_memory || '').trim();
  const limCpu = String(cfg.postgres_limits_cpu || '').trim();
  const limMem = String(cfg.postgres_limits_memory || '').trim();
  if (reqCpu || reqMem || limCpu || limMem) {
    const rr = {};
    if (reqCpu || reqMem) {
      rr.requests = {};
      if (reqCpu) rr.requests.cpu = reqCpu;
      if (reqMem) rr.requests.memory = reqMem;
    }
    if (limCpu || limMem) {
      rr.limits = {};
      if (limCpu) rr.limits.cpu = limCpu;
      if (limMem) rr.limits.memory = limMem;
    }
    out.resource_requirements = rr;
  }

  return Object.keys(out).length ? out : null;
}

/**
 * Assess managed PostgreSQL StorageClass suitability.
 * Warns on NFS; does not claim every RWO class is block-backed.
 *
 * @returns {{
 *   status: 'compatible'|'incompatible'|'unknown'|'not_applicable',
 *   className: string,
 *   provisioner: string,
 *   message: string,
 *   requireVerification: boolean
 * }}
 */
export function assessPostgresStorageCompatibility({
  className = '',
  storageClasses = [],
  databaseType = 'managed'
} = {}) {
  if (resolveAapDatabaseType({ database_type: databaseType }) === 'external') {
    return {
      status: 'not_applicable',
      className: '',
      provisioner: '',
      message: 'External PostgreSQL does not use a managed Postgres StorageClass.',
      requireVerification: false
    };
  }
  const name = String(className || '').trim();
  if (!name) {
    return {
      status: 'unset',
      className: '',
      provisioner: '',
      message:
        'PostgreSQL StorageClass override is blank and General StorageClass is blank. '
        + 'ADO leaves spec.database.postgres_storage_class unset so the Operator/cluster default applies. '
        + 'Set General or an optional PostgreSQL override when you need a specific class (prefer block/RWO).',
      requireVerification: false
    };
  }
  const list = Array.isArray(storageClasses) ? storageClasses : [];
  const found = list.find(item => String(item?.name || '').trim() === name) || null;
  const provisioner = String(found?.provisioner || '').trim();
  const hay = `${name} ${provisioner}`;

  if (LIKELY_RWX.test(hay) && !LIKELY_RWO.test(hay)) {
    return {
      status: 'incompatible',
      className: name,
      provisioner,
      message:
        `Managed PostgreSQL prefers block/RWO storage. "${name}"`
        + (provisioner ? ` (provisioner ${provisioner})` : '')
        + ' looks like NFS/shared-file storage. NFS can cause Postgres probe '
        + 'timeouts and locking issues. Prefer an iSCSI or other block StorageClass for PostgreSQL. '
        + 'Hub file content can still use NFS separately. This is a warning, not a blocking error.',
      requireVerification: true
    };
  }
  if (LIKELY_RWO.test(hay)) {
    return {
      status: 'compatible',
      className: name,
      provisioner,
      message:
        `Provisioner/name for "${name}" suggests block/RWO storage suitable for PostgreSQL`
        + (provisioner ? ` (${provisioner})` : '')
        + '. StorageClass APIs do not prove block backing — confirm the CSI driver '
        + 'before production use. Do not change an existing Bound Postgres PVC StorageClass in place.',
      requireVerification: false
    };
  }
  return {
    status: 'unknown',
    className: name,
    provisioner,
    message:
      `Cannot establish block/RWO suitability for "${name}" from the StorageClass API`
      + (provisioner ? ` (provisioner ${provisioner})` : found ? '' : ' — class not in the last cluster Refresh')
      + '. Do not assume RWO merely because the class exists. Prefer a known iSCSI/block class for Postgres.',
    requireVerification: true
  };
}

/** Expected platform install dicts for review/tests (mirrors overlay + role template). */
export function expectedAapOcpInstallComponents(cfg = {}) {
  const flags = resolveAapInstallFlags(cfg);
  const minimal = resolveAapMinimalFootprintSettings(cfg);
  const databaseOverride = buildAapPlatformDatabaseOverride(cfg);
  return {
    aap_ocp_install_controller: {
      install: flags.install_controller,
      replicas: minimal.controllerReplicas,
      create_preload_data: minimal.createPreloadData,
      projects_persistence: minimal.projectsPersistence
    },
    aap_ocp_install_hub: {
      install: flags.install_hub,
      file_storage_storage_class: resolveAapHubFileStorageClass(cfg),
      storage_type: resolveAapHubStorageType(cfg)
    },
    aap_ocp_install_eda: {
      install: flags.install_eda,
      replicas: flags.install_eda ? minimal.edaReplicas : undefined
    },
    aap_ocp_install_platform: {
      // Nest under spec — aap_utilities merges overrides at the CR document root.
      platform_manifest_overrides: databaseOverride
        ? { spec: { database: databaseOverride } }
        : {}
    },
    // Unified platform template sets spec.<component>.disabled: true when install is false.
    platformDisabledWhenInstallFalse: true
  };
}

/** General default Storage Class (empty until discovered or chosen from the target cluster). */
export function resolveAapDefaultStorageClass(cfg = {}) {
  return String(cfg.storage || '').trim();
}

/**
 * Hub file StorageClass for aap_ocp_install_hub.file_storage_storage_class.
 * Override only when hub_storage_override is true and a class is set.
 */
export function resolveAapHubFileStorageClass(cfg = {}) {
  const defaults = resolveAapDefaultStorageClass(cfg);
  if (cfg.hub_storage_override === true) {
    const override = String(cfg.hub_storage_class || '').trim();
    return override || defaults;
  }
  return defaults;
}

export function resolveAapHubStorageSize(cfg = {}) {
  return String(cfg.hub_storage_size || '20Gi').trim() || '20Gi';
}

export function resolveAapHubStorageType(cfg = {}) {
  const raw = String(cfg.hub_storage_type || 'file').trim();
  if (raw === 'S3' || raw === 'azure' || raw === 'file') return raw;
  return 'file';
}

// StorageClass objects do not declare PVC access modes. Heuristics from provisioner/name only.
const LIKELY_RWX = /nfs|efs|azurefile|file\.csi|cifs|smb|cephfs|gluster|lustre|netapp.*nfs|trident.*nfs|synology.*nfs|csi\.k8s\.io\/nfs/i;
const LIKELY_RWO = /iscsi|rbd|ebs|gp2|gp3|disk\.csi|azuredisk|azure-disk|cinder|vsphere.*volume|thin\.csi|hostpath|local-path|local\.csi|synology.*iscsi|block\.csi|csi-disk|aws-ebs/i;

/**
 * True when evidence includes a Bound PVC with ReadWriteMany for the class.
 * Safe nondestructive signal — never invents provisioned volumes.
 *
 * @param {string} className
 * @param {Array<{ storageClassName?: string, accessModes?: string[], phase?: string }>} evidence
 */
export function hasVerifiedHubRwxEvidence(className = '', evidence = []) {
  const name = String(className || '').trim();
  if (!name || !Array.isArray(evidence) || !evidence.length) return false;
  return evidence.some((item) => {
    if (String(item?.storageClassName || '').trim() !== name) return false;
    if (String(item?.phase || '').trim() !== 'Bound') return false;
    const modes = Array.isArray(item?.accessModes) ? item.accessModes : [];
    return modes.some((m) => String(m).trim() === 'ReadWriteMany');
  });
}

/**
 * Assess Hub file-storage StorageClass compatibility.
 * Never claims verified RWX merely because the class exists or looks like NFS.
 * Green/compatible only with Bound RWX PVC evidence (or future authorized probe).
 *
 * @returns {{
 *   status: 'compatible'|'likely'|'incompatible'|'unknown'|'not_applicable',
 *   className: string,
 *   provisioner: string,
 *   message: string,
 *   requireVerification: boolean,
 *   verified: boolean
 * }}
 */
export function assessHubFileStorageCompatibility({
  className = '',
  storageClasses = [],
  storageType = 'file',
  rwxEvidence = []
} = {}) {
  const type = String(storageType || 'file').trim() || 'file';
  if (type !== 'file') {
    return {
      status: 'not_applicable',
      className: String(className || '').trim(),
      provisioner: '',
      message: `Hub storage_type=${type} does not use file StorageClass RWX checks.`,
      requireVerification: false,
      verified: false
    };
  }
  const name = String(className || '').trim();
  if (!name) {
    return {
      status: 'unknown',
      className: '',
      provisioner: '',
      message: 'No StorageClass selected for Hub file storage. Choose a class and Refresh from the cluster when possible.',
      requireVerification: true,
      verified: false
    };
  }
  const list = Array.isArray(storageClasses) ? storageClasses : [];
  const found = list.find(item => String(item?.name || '').trim() === name) || null;
  const provisioner = String(found?.provisioner || '').trim();
  const hay = `${name} ${provisioner}`;

  if (hasVerifiedHubRwxEvidence(name, rwxEvidence)) {
    return {
      status: 'compatible',
      className: name,
      provisioner,
      message:
        `Verified ReadWriteMany: a Bound PVC using StorageClass "${name}" reports accessModes including ReadWriteMany.`
        + (provisioner ? ` (provisioner ${provisioner})` : ''),
      requireVerification: false,
      verified: true
    };
  }

  if (LIKELY_RWO.test(hay) && !LIKELY_RWX.test(hay)) {
    return {
      status: 'incompatible',
      className: name,
      provisioner,
      message:
        `Hub file storage requires ReadWriteMany (RWX). "${name}"`
        + (provisioner ? ` (provisioner ${provisioner})` : '')
        + ' looks like block/RWO storage (for example iSCSI). It cannot substitute for shared Hub file storage. '
        + 'Prefer an NFS/RWX class under General (or Hub Override), or explicitly choose S3/MinIO. '
        + 'ADO does not auto-switch to S3.',
      requireVerification: true,
      verified: false
    };
  }
  if (LIKELY_RWX.test(hay)) {
    return {
      status: 'likely',
      className: name,
      provisioner,
      message:
        `Provisioner/name for "${name}" suggests shared-file (RWX) capability`
        + (provisioner ? ` (${provisioner})` : '')
        + ', but StorageClass APIs do not list access modes. This is not a verified green status — '
        + 'confirm a Bound RWX PVC on this class exists, or authorize a provisioning test, before production Bootstrap.',
      requireVerification: true,
      verified: false
    };
  }
  return {
    status: 'unknown',
    className: name,
    provisioner,
    message:
      `Cannot establish RWX compatibility for "${name}" from the StorageClass API`
      + (provisioner ? ` (provisioner ${provisioner})` : found ? '' : ' — class not in the last cluster Refresh')
      + '. Do not assume RWX merely because the class exists. Prefer a known NFS/RWX class, or choose S3 explicitly.',
    requireVerification: true,
    verified: false
  };
}

/**
 * Human-readable support notes for Review / Assistant (source-backed).
 */
export function aapInstallStorageSupportNotes() {
  return [
    'Default Storage Class (General) is the fallback for Hub file storage when Override is off — not for platform PostgreSQL.',
    'PostgreSQL StorageClass is optional. Resolution: explicit override → General StorageClass → leave unset (Operator/cluster default). Never invent a class when both are blank.',
    'Managed PostgreSQL StorageClass maps to AnsibleAutomationPlatform spec.database.postgres_storage_class via aap_ocp_install_platform.platform_manifest_overrides.spec.database (required nesting for infra.aap_utilities 4.0.0 root merge). Prefer block/RWO StorageClasses when setting a class.',
    'Unified AAP 2.5+ installs normally use one managed PostgreSQL instance with separate logical databases for Gateway/Controller/Hub/EDA — not one Postgres pod per component.',
    'New Install AAP configs default Automation Hub to File Storage (PVC), Override off, size 20Gi, inheriting General StorageClass. S3/MinIO is never auto-selected.',
    'Hub file storage (storage_type=file) maps to aap_ocp_install_hub.file_storage_storage_class and requires ReadWriteMany (for example nfs-csi). RWO/iSCSI is a blocking error for file mode — ADO does not auto-switch to S3.',
    'Hub content storage (file/NFS or S3/MinIO) is independent of PostgreSQL storage. You can use iSCSI for Postgres and NFS or MinIO for Hub content.',
    'StorageClass APIs do not advertise PVC access modes. Heuristic NFS matches are yellow (likely/unverified). Green verified requires Bound RWX PVC evidence. Do not run provisioning tests unless explicitly authorized.',
    'A Bound PostgreSQL PVC cannot change StorageClass in place — do not auto-migrate; choose backup/migration or a clean lab reinstall deliberately.',
    'Controller projects PVC: aap_ocp_install_controller supports projects_persistence and projects_storage_size; projects StorageClass is not a first-class role key.',
    'EDA: aap_ocp_install_eda has no first-class StorageClass field — only install/replicas/eda_manifest_overrides.',
    `Minimal footprint applies: ${AAP_MINIMAL_FOOTPRINT_PROFILE.applied.join('; ')}. Not applied: ${AAP_MINIMAL_FOOTPRINT_PROFILE.notApplied.join('; ')}.`
  ];
}

/**
 * Whether Install AAP needs a file StorageClass from General (or Hub override).
 * Hub S3/azure does not. Controller projects PVC has no first-class StorageClass key.
 */
export function aapInstallNeedsFileStorageClass(cfg = {}) {
  const flags = resolveAapInstallFlags(cfg);
  if (!flags.install_hub) return false;
  return resolveAapHubStorageType(cfg) === 'file';
}

/**
 * Fill Hub file-storage defaults for new Install AAP configs without clobbering
 * an explicit S3/azure selection or saved override/size values.
 *
 * @param {object} cfg component_config.aap
 * @returns {object} mutated cfg (same reference)
 */
export function ensureAapInstallHubStorageDefaults(cfg = {}) {
  if (!cfg || typeof cfg !== 'object') return cfg;
  const flags = resolveAapInstallFlags(cfg);
  if (!flags.install_hub) return cfg;
  if (!Object.prototype.hasOwnProperty.call(cfg, 'hub_storage_type')
    || cfg.hub_storage_type === undefined
    || cfg.hub_storage_type === null
    || String(cfg.hub_storage_type).trim() === '') {
    cfg.hub_storage_type = 'file';
  }
  // Never rewrite an explicit S3/azure choice back to file.
  if (resolveAapHubStorageType(cfg) === 'file') {
    if (cfg.hub_storage_override === undefined || cfg.hub_storage_override === null) {
      cfg.hub_storage_override = false;
    }
    if (!String(cfg.hub_storage_size || '').trim()) {
      cfg.hub_storage_size = '20Gi';
    }
  }
  return cfg;
}

/**
 * Component-aware Install AAP Hub/content storage gaps (labels only — no secret values).
 * Do not require Default Storage Class merely because the field exists.
 * Confirmed incompatible Hub file StorageClass is a red blocker (does not auto-switch to S3).
 * PostgreSQL gaps live in aapInstallDatabaseMissing.
 *
 * @param {object} cfg
 * @param {{ storageClasses?: Array, rwxEvidence?: Array }} [options]
 */
export function aapInstallStorageMissing(cfg = {}, { storageClasses = null, rwxEvidence = null } = {}) {
  const missing = [];
  const flags = resolveAapInstallFlags(cfg);
  const hubType = resolveAapHubStorageType(cfg);

  if (aapInstallNeedsFileStorageClass(cfg)) {
    const rawDefault = String(cfg.storage || '').trim();
    const override = cfg.hub_storage_override === true
      ? String(cfg.hub_storage_class || '').trim()
      : '';
    // Effective class always falls back to nfs-csi in resolve helpers, but Review
    // requires an explicit Default Storage Class (or Hub override) for Hub file mode.
    if (!rawDefault && !override) {
      missing.push('AAP storage class');
    }
    const assessment = assessHubFileStorageCompatibility({
      className: resolveAapHubFileStorageClass(cfg),
      storageClasses: Array.isArray(storageClasses) ? storageClasses : [],
      storageType: 'file',
      rwxEvidence: Array.isArray(rwxEvidence) ? rwxEvidence : []
    });
    if (assessment.status === 'incompatible') {
      missing.push(`Hub file StorageClass incompatible (RWX required): ${assessment.className || '(empty)'}`);
    }
  }

  if (flags.install_hub && hubType === 'S3') {
    if (!String(cfg.hub_s3_secret || '').trim()) {
      missing.push('Hub S3 secret name');
    }
    // Bucket / region / endpoint are stored in the Secret the Operator mounts.
    // Preflight collects them so Copy/Remap can populate the Secret correctly.
    if (!String(cfg.hub_s3_bucket || '').trim()) {
      missing.push('Hub S3 bucket');
    }
    // Region: AWS requires an explicit region. MinIO / S3-compatible use
    // us-east-1 for API signing by default (not a physical placement).
    const regionField = resolveHubS3RegionField({
      endpoint: cfg.hub_s3_endpoint,
      region: cfg.hub_s3_region
    });
    if (regionField.requireExplicit && !String(cfg.hub_s3_region || '').trim()) {
      missing.push('Hub S3 region (AWS)');
    }
    if (!String(cfg.hub_s3_endpoint || '').trim()) {
      missing.push('Hub S3 endpoint (required for MinIO / S3-compatible)');
    }
  }

  return missing;
}

/**
 * Non-blocking Hub file-storage warnings (likely/unverified or unknown RWX).
 * @returns {string[]}
 */
export function aapInstallHubStorageWarnings(cfg = {}, { storageClasses = [], rwxEvidence = [] } = {}) {
  if (!aapInstallNeedsFileStorageClass(cfg)) return [];
  const assessment = assessHubFileStorageCompatibility({
    className: resolveAapHubFileStorageClass(cfg),
    storageClasses,
    storageType: 'file',
    rwxEvidence
  });
  if (assessment.status === 'likely' || assessment.status === 'unknown') {
    return [assessment.message];
  }
  return [];
}

/**
 * Blocking PostgreSQL / Database Configuration gaps for OpenShift Install AAP.
 * Blank PostgreSQL StorageClass override is never a blocker (inherits General or unset).
 * An explicit override that is missing from a refreshed cluster list is a blocker.
 *
 * @param {object} cfg
 * @param {{ storageClasses?: Array<{name?: string}> }} [options]
 */
export function aapInstallDatabaseMissing(cfg = {}, { storageClasses = null } = {}) {
  const missing = [];
  const type = resolveAapDatabaseType(cfg);
  if (type === 'external') {
    if (!resolveAapDatabaseSecret(cfg)) {
      missing.push('External PostgreSQL secret name');
    }
    return missing;
  }
  if (!resolveAapPostgresStorageSize(cfg)) {
    missing.push('PostgreSQL storage size');
  }
  const explicit = resolveAapPostgresStorageClassExplicit(cfg);
  const list = Array.isArray(storageClasses) ? storageClasses : null;
  if (explicit && list && list.length > 0) {
    const found = list.some((item) => String(item?.name || '').trim() === explicit);
    if (!found) {
      missing.push(`PostgreSQL StorageClass "${explicit}" not found on cluster`);
    }
  }
  return missing;
}

/**
 * Blocking Install AAP mode / existing-install gaps (OpenShift only).
 * @param {object} cfg
 * @param {{ inventory?: object|null, installTarget?: string }} [options]
 * @returns {string[]}
 */
export function aapInstallModeMissing(cfg = {}, { inventory = null, installTarget = 'openshift' } = {}) {
  const gate = assessAapInstallModeGate({ cfg, inventory, installTarget });
  return gate.blockers || [];
}

/**
 * Non-blocking Database Configuration warnings (NFS for Postgres, unknown class).
 * NFS on the effective class is yellow — never a red blocker by itself.
 * @returns {string[]}
 */
export function aapInstallDatabaseWarnings(cfg = {}, { storageClasses = [] } = {}) {
  const warnings = [];
  if (resolveAapDatabaseType(cfg) !== 'managed') return warnings;
  const effective = resolveAapPostgresStorageClass(cfg);
  if (!effective) return warnings;
  const assessment = assessPostgresStorageCompatibility({
    className: effective,
    storageClasses,
    databaseType: 'managed'
  });
  if (assessment.status === 'incompatible' || assessment.status === 'unknown') {
    warnings.push(assessment.message);
  }
  return warnings;
}

export function aapInstallReviewExtraLines(cfg = {}, {
  storageClasses = [],
  rwxEvidence = [],
  storageDiscoveryRan = false
} = {}) {
  const flags = resolveAapInstallFlags(cfg);
  const minimal = resolveAapMinimalFootprintSettings(cfg);
  const rawStorage = String(cfg.storage || '').trim();
  const dbType = resolveAapDatabaseType(cfg);
  const lines = [
    `Components: Controller=${flags.install_controller ? 'yes' : 'no'}, Hub=${flags.install_hub ? 'yes' : 'no'}, EDA=${flags.install_eda ? 'yes' : 'no'}`,
    `Minimal footprint: ${minimal.active ? 'yes (thin replicas/preload profile)' : 'no'}`,
    `Default Storage Class: ${rawStorage || '(empty)'}${rawStorage ? '' : ` (effective ${resolveAapDefaultStorageClass(cfg)} when Hub file inherits)`} — Hub file fallback only; not PostgreSQL`,
    `Database type: ${dbType === 'external' ? 'External PostgreSQL' : 'Managed PostgreSQL'}`
  ];
  // Cluster default is separate from the General "Default Storage Class" field.
  // (Keep this inline — aapInstallStorageReadiness imports this module.)
  {
    const list = Array.isArray(storageClasses) ? storageClasses : [];
    const ran = storageDiscoveryRan === true;
    if (ran) {
      const defaults = list.filter((sc) => sc && sc.default === true && String(sc.name || '').trim());
      const names = [...new Set(defaults.map((sc) => String(sc.name).trim()))];
      lines.push(
        `Cluster default StorageClass: ${names[0] || '(none marked)'}`
        + (names.length > 1 ? ` (ambiguous: ${names.join(', ')})` : '')
      );
    }
  }
  if (dbType === 'external') {
    lines.push(`External PostgreSQL secret: ${resolveAapDatabaseSecret(cfg) || '(empty)'}`);
  } else {
    const resolution = resolveAapPostgresStorageClassResolution(cfg);
    const explicit = resolveAapPostgresStorageClassExplicit(cfg);
    if (resolution.source === 'explicit') {
      lines.push(`PostgreSQL StorageClass: ${resolution.className} (explicit override)`);
    } else if (resolution.source === 'general') {
      lines.push(
        `PostgreSQL StorageClass: ${resolution.className} (inherited from General; override blank)`
      );
    } else {
      lines.push(
        'PostgreSQL StorageClass: (unset — Operator/cluster default; override and General both blank)'
      );
    }
    lines.push(`PostgreSQL StorageClass override field: ${explicit || '(blank)'}`);
    lines.push(`PostgreSQL storage size: ${resolveAapPostgresStorageSize(cfg)}`);
    const assessment = assessPostgresStorageCompatibility({
      className: resolution.className,
      storageClasses,
      databaseType: 'managed'
    });
    if (assessment.status !== 'not_applicable') {
      lines.push(`PostgreSQL storage check: ${assessment.status} — ${assessment.message}`);
    }
  }
  lines.push(AAP_PLATFORM_DATABASE_OPERATOR_CONTRACT.topologyNote);
  if (minimal.active) {
    lines.push(`Minimal applies: controller replicas=${minimal.controllerReplicas}, create_preload_data=${minimal.createPreloadData}, projects_persistence=${minimal.projectsPersistence}`);
    if (flags.install_eda) {
      lines.push(`Minimal applies: EDA replicas=${minimal.edaReplicas}`);
    }
    lines.push('Minimal does not change Operator CPU/memory request defaults.');
  }
  if (flags.install_hub) {
    const hubType = resolveAapHubStorageType(cfg);
    lines.push(`Hub storage backend: ${hubType}`);
    if (hubType === 'S3') {
      lines.push(`Hub S3 secret name: ${String(cfg.hub_s3_secret || '').trim() || '(empty)'}`);
      lines.push(`Hub S3 endpoint: ${String(cfg.hub_s3_endpoint || '').trim() || '(empty)'}`);
      lines.push(`Hub S3 bucket: ${String(cfg.hub_s3_bucket || '').trim() || '(empty)'}`);
      lines.push(
        `Hub S3 region: ${resolveHubS3RegionField({
          endpoint: cfg.hub_s3_endpoint,
          region: cfg.hub_s3_region
        }).effectiveRegion}`
        + ` (${inferHubS3Provider({ endpoint: cfg.hub_s3_endpoint })})`
      );
      lines.push(
        'Hub S3 TLS: no Operator CA field — use https:// endpoint + cluster trust '
        + '(see AAP_HUB_S3_OPERATOR_CONTRACT.tlsNote).'
      );
      lines.push(
        'Operator CR consumes only storage_type=S3 + object_storage_s3_secret; '
        + 'bucket/endpoint/keys must be inside that Secret.'
      );
    } else if (hubType === 'azure') {
      lines.push(`Hub Azure secret name: ${String(cfg.hub_azure_secret || '').trim() || '(empty)'}`);
    } else {
      const hubClass = resolveAapHubFileStorageClass(cfg);
      const hubSize = resolveAapHubStorageSize(cfg);
      if (cfg.hub_storage_override === true) {
        lines.push(`Hub file StorageClass: ${hubClass} (override)`);
      } else {
        lines.push(
          `Hub file StorageClass: Inherited from General (${hubClass})`
        );
      }
      lines.push(`Hub file PVC size: ${hubSize}`);
      lines.push(`Hub Override default Storage Class: ${cfg.hub_storage_override === true ? 'yes' : 'no'}`);
      const assessment = assessHubFileStorageCompatibility({
        className: hubClass,
        storageClasses,
        storageType: hubType,
        rwxEvidence
      });
      if (assessment.status !== 'not_applicable') {
        lines.push(
          `Hub storage check: ${assessment.status}`
          + (assessment.verified ? ' (verified RWX)' : '')
          + ` — ${assessment.message}`
        );
      }
    }
  }
  return lines;
}
