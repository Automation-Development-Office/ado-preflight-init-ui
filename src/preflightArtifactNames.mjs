/**
 * User-facing Preflight artifact names (downloads, logs, Run History labels).
 * Does not change Bootstrap pod input paths (still ado-preflight-<env>.json).
 *
 * JSON download basename:
 *   ado-preflight-{environment}-{profile}-{component}-{YYYYMMDD-HHMMSS}
 * Derived from the CURRENT Step 4 selection — never a stale import snapshot.
 */

import {
  detectQuickOperations,
  preferredConfigureAapTab
} from './importQuickOperation.mjs';
import {
  PLATFORM_GROUPS,
  liveSelectedApps,
  liveSelectedOptions,
  reconcileLiveComponentSelection
} from './effectiveSelection.mjs';

const OPERATION_SLUGS = {
  'install-aap': 'install-aap',
  'install-openshift': 'install-openshift',
  'configure-aap': 'configure-aap',
  'configure-hub': 'configure-hub',
  'configure-openshift': 'configure-openshift',
  bootstrap: 'bootstrap'
};

const OPERATION_FRIENDLY = {
  'install-aap': 'Install AAP',
  'install-openshift': 'Install OpenShift',
  'configure-aap': 'Configure AAP',
  'configure-hub': 'Configure AAP Hub',
  'configure-openshift': 'Configure OpenShift',
  bootstrap: 'Bootstrap'
};

/** Readable filename slugs for known option / app ids. */
const COMPONENT_FILENAME_SLUGS = {
  update_default_ingress: 'ingress-certificate',
  nfs_csi: 'nfs-csi',
  iscsi_csi: 'iscsi-csi',
  storage_class: 'storage-class',
  discover_routes_print: 'discover-routes',
  alternate_routes: 'additional-routes',
  update_pull_secret: 'pull-secret',
  integrated_image_registry: 'image-registry',
  admin_htpasswd: 'admin-htpasswd',
  console_banner: 'console-banner',
  ldap_auth: 'ldap-auth',
  oauth_rhbk: 'oauth-rhbk',
  rhel_system_roles: 'rhel-system-roles',
  openshift_virt: 'openshift-virt',
  ec2_ami_copy: 'ec2-ami-copy',
  cert_manager: 'cert-manager',
  dev_hub: 'dev-hub'
};

export function sanitizeFilenameToken(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/_/g, '-')
    .replace(/[^a-z0-9.-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** UTC stamp: YYYYMMDD-HHmmss */
export function utcTimestamp(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const pad = n => String(n).padStart(2, '0');
  return [
    d.getUTCFullYear(),
    pad(d.getUTCMonth() + 1),
    pad(d.getUTCDate()),
    '-',
    pad(d.getUTCHours()),
    pad(d.getUTCMinutes()),
    pad(d.getUTCSeconds())
  ].join('');
}

/** Short collision / tracking id (not the primary filename). */
export function shortRunId(seed = Math.random()) {
  const n = Math.floor((Number(seed) % 1) * 0xffffff);
  return n.toString(16).padStart(6, '0');
}

function truthy(value) {
  return value === true || value === 'true' || value === 1 || value === '1';
}

function selectedAppCount(payload = {}) {
  let count = 0;
  Object.values(payload.component_apps || {}).forEach(list => {
    if (Array.isArray(list)) count += list.filter(Boolean).length;
  });
  const components = Array.isArray(payload.components) ? payload.components : [];
  if (components.includes('all')) return Math.max(count, 2);
  components.forEach(id => {
    if (id && id !== 'all' && id !== 'aap' && id !== 'openshift') count += 1;
  });
  return count;
}

/**
 * Derive the operation slug from configuration (and optional focused sidebar op).
 * Used for Run History labels — not the JSON download basename profile.
 */
export function deriveArtifactOperation(payload = {}, { preferredOperation = null } = {}) {
  const preferred = String(preferredOperation || '').trim();
  if (preferred === 'install-aap') return 'install-aap';
  if (preferred === 'install-openshift') return 'install-openshift';
  if (preferred === 'configure-openshift') return 'configure-openshift';
  if (preferred === 'configure-aap') {
    return preferredConfigureAapTab(payload) === 'hub' ? 'configure-hub' : 'configure-aap';
  }

  const ops = detectQuickOperations(payload);
  if (ops.length === 1) {
    if (ops[0] === 'configure-aap' && preferredConfigureAapTab(payload) === 'hub') {
      return 'configure-hub';
    }
    return ops[0];
  }
  if (ops.length > 1) return 'bootstrap';

  if (selectedAppCount(payload) > 1 || truthy(payload?.components?.includes?.('all'))) {
    return 'bootstrap';
  }
  return 'bootstrap';
}

export function operationFriendlyName(operation) {
  return OPERATION_FRIENDLY[operation] || OPERATION_FRIENDLY.bootstrap;
}

export function componentFilenameSlug(id) {
  const key = String(id || '').trim();
  if (!key) return '';
  if (COMPONENT_FILENAME_SLUGS[key]) return COMPONENT_FILENAME_SLUGS[key];
  return sanitizeFilenameToken(key);
}

/**
 * Current Step 4 selection units for filenames (apps + options).
 * Expands storage_class into nfs-csi / iscsi-csi; drops cert_manager when
 * ingress-certificate is selected (auto-added dependency).
 * Never reads hostnames, tokens, or other secret field values.
 */
export function collectArtifactComponents(payload = {}) {
  const live = reconcileLiveComponentSelection(payload);
  const apps = liveSelectedApps(live);
  const options = liveSelectedOptions(live).map((o) => o.id);
  const ids = [];

  const push = (id) => {
    if (!id || PLATFORM_GROUPS.includes(id) || id === 'all' || id === 'aap') return;
    if (!ids.includes(id)) ids.push(id);
  };

  apps.forEach(push);

  options.forEach((id) => {
    if (id === 'storage_class') {
      const nfsOn = live.openshift?.storage_class_nfs !== false;
      const iscsiOn = !!live.openshift?.storage_class_iscsi;
      if (nfsOn) push('nfs_csi');
      if (iscsiOn) push('iscsi_csi');
      if (!nfsOn && !iscsiOn) push('storage_class');
      return;
    }
    push(id);
  });

  // Ingress option implies cert_manager in the form — name the user-facing choice only.
  if (ids.includes('update_default_ingress')) {
    const filtered = ids.filter((id) => id !== 'cert_manager');
    ids.length = 0;
    ids.push(...filtered);
  }

  return ids;
}

export function collectArtifactPlatforms(payload = {}) {
  const live = reconcileLiveComponentSelection(payload);
  const components = Array.isArray(live.components) ? live.components : [];
  if (components.includes('all')) return [...PLATFORM_GROUPS];

  const platforms = [];
  PLATFORM_GROUPS.forEach((group) => {
    const apps = Array.isArray(live.component_apps?.[group]) ? live.component_apps[group] : [];
    const opts = Array.isArray(live.component_options?.[group]) ? live.component_options[group] : [];
    if (apps.length || opts.length || components.includes(group)) {
      if (apps.length || opts.length) platforms.push(group);
    }
  });
  return platforms;
}

/**
 * Profile segment: platform category, multi-platform, or aap when install/hub-only.
 * Never emits "custom".
 */
export function deriveArtifactProfile(payload = {}, { preferredOperation = null } = {}) {
  const platforms = collectArtifactPlatforms(payload);
  if (platforms.length > 1) return 'multi-platform';
  if (platforms.length === 1) return sanitizeFilenameToken(platforms[0]) || 'openshift';

  const operation = deriveArtifactOperation(payload, { preferredOperation });
  if (operation === 'install-aap' || operation === 'configure-aap' || operation === 'configure-hub') {
    return 'aap';
  }
  if (operation === 'install-openshift' || operation === 'configure-openshift') {
    return 'openshift';
  }
  if (truthy(payload?.pre_installs?.install_aap)) return 'aap';
  return 'aap';
}

export function deriveArtifactComponentSegment(payload = {}) {
  const ids = collectArtifactComponents(payload);
  if (ids.length === 0) return 'no-components';
  const slugs = [...new Set(ids.map(componentFilenameSlug).filter(Boolean))].sort();
  if (slugs.length === 0) return 'no-components';
  if (slugs.length > 3) return `multi-${slugs.length}-components`;
  return slugs.join('-');
}

/**
 * Build the shared basename without extension:
 * ado-preflight-{env}-{profile}-{component}[-simulation]-{YYYYMMDD-HHmmss}[-collisionId]
 */
export function buildArtifactBasename({
  payload = {},
  preferredOperation = null,
  simulation = false,
  now = new Date(),
  collisionId = '',
  includeCollisionId = false
} = {}) {
  const env = sanitizeFilenameToken(payload?.environment) || 'env';
  const profile = deriveArtifactProfile(payload, { preferredOperation });
  const component = deriveArtifactComponentSegment(payload);
  const stamp = utcTimestamp(now);
  const parts = ['ado-preflight', env, profile, component];
  if (simulation) parts.push('simulation');
  parts.push(stamp);
  if (includeCollisionId || collisionId) {
    parts.push(sanitizeFilenameToken(collisionId) || shortRunId());
  }
  return parts.join('-');
}

/**
 * @param {'json'|'log'|'result'|'secrets-json'|'vault-json'} kind
 */
export function artifactFilename(basename, kind = 'json') {
  const base = String(basename || 'ado-preflight-env-aap-no-components')
    .replace(/\.(json|log|vault\.json|secrets\.json)$/i, '');
  if (kind === 'log') return `${base}.log`;
  if (kind === 'result') return `${base}-result.json`;
  if (kind === 'secrets-json') return `${base}-secrets.json`;
  if (kind === 'vault-json') return `${base}.vault.json`;
  return `${base}.json`;
}

/**
 * Create a session object reused across related downloads for one execution.
 */
export function createArtifactSession({
  payload,
  preferredOperation = null,
  simulation = false,
  now = new Date(),
  runId = shortRunId()
} = {}) {
  const operation = deriveArtifactOperation(payload, { preferredOperation });
  const environment = sanitizeFilenameToken(payload?.environment) || 'env';
  const base = buildArtifactBasename({
    payload,
    preferredOperation,
    simulation,
    now,
    collisionId: '',
    includeCollisionId: false
  });
  return {
    base,
    operation,
    environment,
    profile: deriveArtifactProfile(payload, { preferredOperation }),
    componentSegment: deriveArtifactComponentSegment(payload),
    simulation: !!simulation,
    runId,
    startedAt: now instanceof Date ? now.toISOString() : new Date(now).toISOString()
  };
}

/** If two sessions would collide on basename, append the short run id. */
export function uniquifyArtifactBasename(base, { usedNames = new Set(), runId = '' } = {}) {
  if (!usedNames.has(base)) return base;
  const id = sanitizeFilenameToken(runId) || shortRunId();
  return `${base}-${id}`;
}

/**
 * Friendly Run History / UI label, e.g. "Install AAP · PROD · Nov 11, 2:30 PM".
 */
export function friendlyArtifactLabel({
  operation = 'bootstrap',
  environment = '',
  when = new Date(),
  simulation = false
} = {}) {
  const op = operationFriendlyName(operation);
  const env = String(environment || 'env').trim().toUpperCase() || 'ENV';
  const d = when instanceof Date ? when : new Date(when);
  const datePart = Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    });
  const head = simulation ? `${op} (Simulation)` : op;
  return [head, env, datePart].filter(Boolean).join(' · ');
}

// Keep OPERATION_SLUGS referenced so unknown ops stay documented for maintainers.
void OPERATION_SLUGS;
