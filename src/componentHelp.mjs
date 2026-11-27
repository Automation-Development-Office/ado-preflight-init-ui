// Contextual help resolution for component cards, component forms, and form fields.
// Pure module (no React) so the UI and node --test share one implementation.
//
// Documentation source of truth:
//   docs/components/<id>.md        one page per Step 4 catalog component
//   docs/preflight-user-guide/*.md workflow, platform, Git, execution guides
// The Assistant index is generated from those same files
// (scripts/build-assistant-knowledge.py), so help links and Assistant answers
// cannot drift apart.
import {
  openshiftApps, rhelApps, patchingApps, awsApps, provisionApps, satelliteApps, simpleComponents
} from './catalogDefinitions.mjs';
import { OPENSHIFT_CONFIG_OPTIONS, PLATFORM_GROUP_ITEMS, categoryForComponent } from './step4Catalog.mjs';
import { shortDisplayName } from './displayNames.mjs';
import { componentDescription, componentReadiness } from './componentReadiness.mjs';

/** Bundle path prefix used by the generated Assistant knowledge bundle. */
export const BUNDLE_PREFIX = 'ado-preflight-ui/';

/** Section ids inside every component page (slug of the `##` heading). */
export const COMPONENT_SECTIONS = Object.freeze({
  overview: 'at-a-glance',
  required: 'required-fields',
  fields: 'field-reference',
  options: 'options',
  defaults: 'collection-defaults',
  connectivity: 'connected-and-disconnected',
  runs: 'what-runs',
  verify: 'verify',
  troubleshooting: 'troubleshooting',
  status: 'implementation-status'
});

/** Catalog ids that share another component's page. */
export const COMPONENT_ID_ALIASES = Object.freeze({ elastic: 'eck' });

export const resolveComponentId = id => {
  const key = String(id || '').trim().toLowerCase().replace(/-/g, '_');
  return COMPONENT_ID_ALIASES[key] || key;
};

/** Every Step 4 catalog id that has its own page. Mirrors buildStep4Catalog in App.jsx. */
export const CATALOG_COMPONENT_IDS = Object.freeze(
  [...new Set([
    ...openshiftApps.filter(id => id !== 'openshift'),
    ...OPENSHIFT_CONFIG_OPTIONS,
    ...PLATFORM_GROUP_ITEMS,
    ...rhelApps, ...patchingApps, ...awsApps, ...provisionApps, ...satelliteApps,
    ...simpleComponents
  ])]
    .filter(id => !COMPONENT_ID_ALIASES[id])
    .sort()
);

export const isCatalogComponent = id => CATALOG_COMPONENT_IDS.includes(resolveComponentId(id));

export const componentDocRelativePath = id => `docs/components/${resolveComponentId(id)}.md`;
export const componentDocBundlePath = id => `${BUNDLE_PREFIX}${componentDocRelativePath(id)}`;

/** help-id for a component page. */
export const componentHelpId = id => `component.${resolveComponentId(id)}`;

/** Registry-shaped entry for one catalog component (no hand-written copy to drift). */
export function componentHelpEntry(id) {
  const key = resolveComponentId(id);
  if (!isCatalogComponent(key)) return null;
  const label = shortDisplayName(key);
  return {
    id: componentHelpId(key),
    label,
    locations: ['Step 4 — Components & Profiles'],
    doc: componentDocRelativePath(key),
    section: COMPONENT_SECTIONS.overview,
    summary: `${componentDescription(key)}. Step 4 category: ${categoryForComponent(key)}.`,
    ask: `What does ${label} do in ADO Preflight?`
  };
}

export const componentHelpEntries = () => CATALOG_COMPONENT_IDS.map(componentHelpEntry);

/**
 * Link targets shown on a component card / form.
 * Link text is descriptive on purpose ("What does this do?", not "Docs").
 */
export function componentHelpLinks(id) {
  const key = resolveComponentId(id);
  if (!isCatalogComponent(key)) return [];
  const label = shortDisplayName(key);
  return [
    {
      kind: 'ask',
      text: 'What does this do?',
      title: `Ask the Assistant what ${label} does`,
      ask: `What does ${label} do in ADO Preflight?`
    },
    {
      kind: 'docs',
      text: 'Configuration help',
      title: `Open the ${label} configuration guide`,
      path: componentDocBundlePath(key),
      section: COMPONENT_SECTIONS.fields
    },
    {
      kind: 'docs',
      text: 'Troubleshooting',
      title: `Open ${label} troubleshooting`,
      path: componentDocBundlePath(key),
      section: COMPONENT_SECTIONS.troubleshooting
    }
  ];
}

// ---------------------------------------------------------------------------
// Field-level help
// ---------------------------------------------------------------------------

/** component_config key -> component id whose page documents it. */
function componentIdForConfigKey(key, fieldName = '') {
  if (key === 'cert_manager' && /^ingress_/.test(fieldName)) return 'update_default_ingress';
  if (key === 'elastic') return 'eck';
  return resolveComponentId(key);
}

/** OpenShift option id -> keys under `openshift.` that belong to it. */
export const OPENSHIFT_OPTION_KEYS = {
  admin_htpasswd: /^(admin_|htpasswd_)/,
  console_banner: /^banner_/,
  storage_class: /^(storage_class_|nfs_|iscsi_|install_nfs_|install_iscsi_)/,
  integrated_image_registry: /^(install_image_registry_|integrated_registry_)/,
  oauth_rhbk: /^oauth_rhbk$/,
  ldap_auth: /^ldap_auth$/,
  discover_routes_print: /^discover_routes$/,
  alternate_routes: /^alternate_routes$/,
  update_pull_secret: /^pull_secret_/
};

/** Which OpenShift option documents an `openshift.<key>` form field. */
function openshiftOptionForKey(key) {
  return Object.keys(OPENSHIFT_OPTION_KEYS).find(id => OPENSHIFT_OPTION_KEYS[id].test(key)) || '';
}

const PLATFORM_FIELD_DOCS = [
  { test: /^aap\./, doc: 'docs/preflight-user-guide/platforms.md', section: 'aap-tab', label: 'AAP' },
  { test: /^openshift\./, doc: 'docs/preflight-user-guide/platforms.md', section: 'openshift-tab', label: 'OpenShift' },
  { test: /^git\./, doc: 'docs/preflight-user-guide/git-configuration.md', section: '', label: 'Git' }
];

/**
 * Resolve where a form field is documented.
 * @param {string} fieldPath preflight JSON path, e.g. component_config.grafana.hostname
 * @returns {{ docPath:string, section:string, scope:string, componentId?:string, label:string }|null}
 */
export function fieldHelpTarget(fieldPath) {
  const p = String(fieldPath || '');
  const cm = p.match(/^component_config\.([a-z0-9_]+)\.(.+)$/i);
  if (cm) {
    const id = componentIdForConfigKey(cm[1], cm[2]);
    if (isCatalogComponent(id)) {
      return {
        scope: 'component',
        componentId: id,
        label: shortDisplayName(id),
        docPath: componentDocBundlePath(id),
        section: COMPONENT_SECTIONS.fields
      };
    }
    return null;
  }
  const om = p.match(/^openshift\.([a-z0-9_]+)/i);
  const optionId = om ? openshiftOptionForKey(om[1]) : '';
  if (optionId) {
    return {
      scope: 'component',
      componentId: optionId,
      label: shortDisplayName(optionId),
      docPath: componentDocBundlePath(optionId),
      section: COMPONENT_SECTIONS.fields
    };
  }
  const platform = PLATFORM_FIELD_DOCS.find(item => item.test.test(p));
  if (platform) {
    return {
      scope: 'platform',
      label: platform.label,
      docPath: `${BUNDLE_PREFIX}${platform.doc}`,
      section: platform.section
    };
  }
  return null;
}

const SECRET_PATH_RE = /password|token|secret|credential|private_key|ssh_key|pull_secret|api_key|passphrase|_crt$|_key$|_pem$|^tls_/i;

/** Never show a default for secret-like paths. */
export const isSecretFieldPath = fieldPath => SECRET_PATH_RE.test(String(fieldPath || '').split('.').pop());

/**
 * Help entry for one labelled field.
 * `defaultValue` is shown only when non-empty and not secret.
 */
export function fieldHelpEntry({ label, path, help = '', defaultValue, required = false }) {
  const target = fieldHelpTarget(path);
  const shownDefault = (() => {
    if (isSecretFieldPath(path)) return '';
    if (defaultValue === undefined || defaultValue === null || defaultValue === '') return '';
    if (typeof defaultValue === 'object') return '';
    return String(defaultValue);
  })();
  const scopeLabel = target?.label || 'this form';
  return {
    label,
    summary: help,
    path,
    required: Boolean(required),
    defaultText: shownDefault,
    docPath: target?.docPath || '',
    section: target?.section || '',
    troubleshootingSection: target?.scope === 'component' ? COMPONENT_SECTIONS.troubleshooting : '',
    ask: `What does the "${label}" field do for ${scopeLabel} in ADO Preflight, what are valid values, and what is its default?`
  };
}

/** Component form requirements for the help header (counts only; no secrets). */
export function componentRequirementSummary(id, data) {
  const key = resolveComponentId(id);
  const readiness = componentReadiness(key, data, { selected: true });
  return {
    status: readiness.status,
    label: readiness.label,
    missing: readiness.missing || []
  };
}
