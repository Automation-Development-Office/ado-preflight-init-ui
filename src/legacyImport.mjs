/**
 * Legacy ADO Preflight JSON compatibility helpers (display/import only).
 * Does not rename Ansible / JSON machine keys.
 */
import { displayName } from './displayNames.mjs';

const PLATFORM_IDS = new Set(['openshift', 'rhel', 'patching', 'aws', 'provision', 'satellite', 'all']);

/** Top-level keys the current form/backend understand (plus common legacy aliases). */
export const KNOWN_TOP_LEVEL_KEYS = new Set([
  'environment',
  'domain',
  'deployment_mode',
  'additional_environments',
  'additional_environments_create_group_vars',
  'components',
  'component',
  'platform',
  'component_apps',
  'component_options',
  'component_config',
  'selected_component_apps',
  'openshift',
  'aap',
  'git',
  'hub',
  'pre_installs',
  'vault',
  'ansible',
  'collections',
  'tools',
  'jira',
  'scm_tool',
  'overwrite_generated',
  'verbosity',
  '_scrubbed',
  '_scrubbed_note',
  '_import_meta'
]);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// Shared import/export/validation for secrets — single source of truth.
export {
  holdLiveSecrets,
  mergeProtectingSecrets,
  isPlaceholderSecret as isRedactedOrEmptySecret,
  hasConfiguredSecret,
  stripSecretPlaceholders,
  listRequiredSecretGaps,
  preparePayloadForExecution
} from './preflightSecrets.mjs';

/**
 * Map legacy shape quirks without deleting unknown keys.
 * Safe to run before normalizeImportedPreflight.
 */
export function preprocessLegacyImport(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Uploaded file must contain a JSON object.');
  }
  const input = JSON.parse(JSON.stringify(raw));
  const translations = [];
  const warnings = [];

  if ((!Array.isArray(input.components) || input.components.length === 0)
    && Array.isArray(input.platform)
    && input.platform.length > 0) {
    input.components = [...input.platform];
    translations.push('Mapped legacy platform[] → components[]');
  }

  if (!input.aap || typeof input.aap !== 'object') input.aap = {};
  if (!input.git || typeof input.git !== 'object') input.git = {};

  // Legacy examples often put the bootstrap repo under git.url
  const gitUrl = String(input.git.url || input.git.repo_url || '').trim();
  const aapGit = String(input.aap.git_url || '').trim();
  if (gitUrl && !aapGit) {
    input.aap.git_url = gitUrl;
    translations.push('Mapped git.url → aap.git_url');
  }
  if (input.git.branch && !input.aap.git_branch) {
    input.aap.git_branch = input.git.branch;
    translations.push('Mapped git.branch → aap.git_branch');
  }
  if (input.scm_tool && !input.git.scm_tool) {
    input.git.scm_tool = input.scm_tool;
    translations.push('Mapped scm_tool → git.scm_tool');
  }

  // Nested hub block is still supported by normalizeImportedPreflight; note it.
  if (input.hub && typeof input.hub === 'object') {
    translations.push('Detected legacy hub{} block (merged into aap.* on normalize)');
  }

  if (input._scrubbed === true) {
    warnings.push('Imported file is scrubbed — existing wizard secrets will be kept where the file has [redacted].');
  }

  if (input.overwrite_generated === true && (!input.git || input.git.overwrite_generated === undefined)) {
    if (!input.git) input.git = {};
    input.git.overwrite_generated = true;
    translations.push('Mapped top-level overwrite_generated → git.overwrite_generated');
  }

  return { input, translations, warnings };
}

/** Re-attach unknown top-level keys after normalization. */
export function preserveUnknownTopLevelKeys(raw, normalized) {
  const out = isPlainObject(normalized) ? { ...normalized } : {};
  const unrecognized = [];
  Object.entries(raw || {}).forEach(([key, value]) => {
    if (KNOWN_TOP_LEVEL_KEYS.has(key)) return;
    if (key.startsWith('_') && key !== '_import_meta') {
      // allow custom underscore keys through
    }
    unrecognized.push(key);
    if (!(key in out)) out[key] = value;
  });
  return { data: out, unrecognized };
}

export function detectConfigFormat(raw) {
  if (!raw || typeof raw !== 'object') return 'invalid';
  if (raw._scrubbed === true) return 'scrubbed';
  const hasInitShellHints = raw.deployment_mode != null || raw.git?.overrides != null;
  const hasLegacyHints = Array.isArray(raw.platform)
    || (raw.git && raw.git.url && !(raw.aap && raw.aap.git_url))
    || raw.hub != null
    || raw.overwrite_generated === true;
  if (hasLegacyHints && !hasInitShellHints) return 'legacy';
  if (hasLegacyHints) return 'legacy-compatible';
  return 'current';
}

function collectSelectedApps(data) {
  const apps = [];
  Object.entries(data?.component_apps || {}).forEach(([platform, list]) => {
    (list || []).forEach(id => {
      if (id && id !== platform) apps.push(id);
    });
  });
  (data?.component_options?.openshift || []).forEach(id => apps.push(id));
  return [...new Set(apps)];
}

function collectPlatforms(data) {
  const platforms = [];
  (data?.components || []).forEach(id => {
    if (PLATFORM_IDS.has(id)) platforms.push(id);
  });
  Object.entries(data?.component_apps || {}).forEach(([platform, list]) => {
    if ((list || []).length && PLATFORM_IDS.has(platform) && !platforms.includes(platform)) {
      platforms.push(platform);
    }
  });
  return platforms;
}

/** Short labels for the import summary card (mockup-style). Full names stay elsewhere. */
const PLATFORM_SUMMARY_LABEL = {
  openshift: 'OpenShift',
  rhel: 'RHEL',
  patching: 'Patching',
  aws: 'AWS',
  provision: 'Provisioning',
  satellite: 'Satellite',
  all: 'All',
  aap: 'AAP'
};

/** Platform labels for the import card — includes AAP when Contoller/AAP is in use. */
function collectPlatformLabels(data) {
  const labels = collectPlatforms(data).map(id => PLATFORM_SUMMARY_LABEL[id] || displayName(id));
  if (data?.aap?.enabled !== false && !labels.includes('AAP')) {
    labels.push('AAP');
  }
  return labels;
}

/**
 * Build a user-facing import summary (no secret values).
 */
export function buildImportSummary({
  raw,
  normalized,
  fileName = '',
  translations = [],
  warnings = [],
  unrecognized = []
} = {}) {
  const platforms = collectPlatforms(normalized);
  const platformLabels = collectPlatformLabels(normalized);
  const components = collectSelectedApps(normalized);
  const format = detectConfigFormat(raw);
  const formatLabel = {
    legacy: 'Legacy ADO Preflight configuration',
    'legacy-compatible': 'Legacy-compatible ADO Preflight configuration',
    scrubbed: 'Scrubbed ADO Preflight configuration',
    current: 'ADO Preflight Init configuration',
    invalid: 'Unrecognized configuration'
  }[format] || 'ADO Preflight configuration';

  const settingsDetails = [];
  if (normalized?.environment) settingsDetails.push(`Environment: ${normalized.environment}`);
  if (normalized?.aap?.enabled === false) settingsDetails.push('Not using AAP');
  else if (normalized?.aap?.hostname) settingsDetails.push('AAP hostname set');
  if (normalized?.git?.auto_push === false) settingsDetails.push('Git auto-push off');
  if (normalized?.openshift?.api_host) settingsDetails.push('OpenShift API set');

  const attention = [...warnings];
  if (unrecognized.length) {
    attention.push(`Unrecognized fields preserved: ${unrecognized.join(', ')}`);
  }
  if (raw?._scrubbed) {
    attention.push('Review credentials — scrubbed values were not applied over existing secrets.');
  }

  const compatibility = attention.length ? 'Review required' : 'Ready';

  return {
    fileName: String(fileName || ''),
    format,
    formatLabel,
    platforms: platforms.map(id => ({ id, label: displayName(id) })),
    platformLabels,
    components: components.map(id => ({ id, label: displayName(id) })),
    componentCount: components.length,
    componentLabels: components.map(displayName),
    /** Card primary value — keep short like the mockup. */
    settingsStatus: 'Imported',
    settingsImported: settingsDetails,
    translations,
    unrecognized,
    warnings: attention,
    compatibility,
    aapEnabled: normalized?.aap?.enabled !== false
  };
}

/** Round-trip helper: export payload should keep unknown keys from the live form state. */
export function exportWithPreservedKeys(payload) {
  return JSON.parse(JSON.stringify(payload || {}));
}
