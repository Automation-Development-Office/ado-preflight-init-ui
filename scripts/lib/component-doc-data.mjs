// Source-of-truth extraction for generated component documentation.
//
// Everything here is READ from the code the UI actually runs:
//   - catalog membership / labels / options  -> src/catalogDefinitions.mjs, step4Catalog.mjs, displayNames.mjs
//   - required-field validators              -> src/componentReadiness.mjs
//   - form fields (label, path, UI help)     -> renderTextField(...) calls in src/App.jsx
//   - form defaults                          -> `defaults.component_config` literal in src/App.jsx
//   - what bootstrap generates / runs        -> bundled collection tarball (scripts/lib/collection_facts.py)
//
// Nothing is invented. If a fact cannot be mined, callers must say so.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  openshiftApps, rhelApps, patchingApps, awsApps, provisionApps, satelliteApps,
  simpleComponents, componentOptionDefaults, componentOptionLabels, platformCatalogs, PLATFORM_DETAILS
} from '../../src/catalogDefinitions.mjs';
import {
  OPENSHIFT_CONFIG_OPTIONS, PLATFORM_GROUP_ITEMS, categoryForComponent
} from '../../src/step4Catalog.mjs';
import { CATALOG_COMPONENT_IDS as CATALOG_COMPONENT_IDS_LOCAL, OPENSHIFT_OPTION_KEYS } from '../../src/componentHelp.mjs';
import { shortDisplayName, displayName } from '../../src/displayNames.mjs';
import {
  componentReadiness, componentDescription, hasComponentValidator, UNDER_CONSTRUCTION_COMPONENTS
} from '../../src/componentReadiness.mjs';
import { AAP_INSTALL_COMPONENT_DEFAULTS } from '../../src/aapInstallComponents.mjs';
import { DEFAULT_STIG_CONFIG } from '../../src/stigConfig.mjs';
import { OPENSHIFT_VIRT_FORM_DEFAULTS } from '../../src/openshiftVirtProvisioning.mjs';
import { OPENSHIFT_VIRT_BULK_DEFAULTS } from '../../src/openshiftVirtLifecycle.mjs';
import { CONSOLE_PLUGINS_DEFAULTS } from '../../src/consolePlugins.mjs';
import { rhbkDefaultComponentConfigPatch } from '../../src/rhbkConfigHierarchy.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const APP_JSX = path.join(ROOT, 'src', 'App.jsx');

/** Catalog ids come from the shared runtime module so docs, help links, and UI cannot disagree. */
export { COMPONENT_ID_ALIASES as COMPONENT_ALIASES, CATALOG_COMPONENT_IDS } from '../../src/componentHelp.mjs';
export const catalogComponentIds = () => [...CATALOG_COMPONENT_IDS_LOCAL];

// ---------------------------------------------------------------------------
// Mapping from a UI component id to collection facts. Hand-maintained because
// the UI id and the collection key differ for a few components. The generator
// test verifies every key/playbook named here exists in the bundled tarball.
// ---------------------------------------------------------------------------
export const FACT_MAP = {
  aap: { defaults: 'aap', jt: ['aap', 'aap_hub_harden'] },
  acm: { defaults: 'acm', jt: ['acm'] },
  acs: { defaults: 'acs', jt: ['acs', 'acs_report'] },
  admin_htpasswd: { defaults: 'htpass_admin', jt: ['admin_htpasswd'] },
  alternate_routes: { jt: ['openshift_print_alt_routes', 'openshift_add_alt_routes', 'openshift_add_ingress_with_route'] },
  aws: { defaults: 'aws', jt: [] },
  aws_instance: { defaults: 'ec2_instance', jt: ['ec2_instance'] },
  bookstack: { defaults: 'bookstack', jt: ['bookstack', 'bookstack_oidc'] },
  cert_manager: { defaults: 'cert_manager', jt: ['cert_manager'] },
  compliance: { jt: ['compliance'] },
  console: { jt: ['console'] },
  console_banner: { defaults: 'console_banner', jt: ['console_banner'] },
  dev_hub: { defaults: 'dev_hub', jt: ['dev_hub', 'dev_hub_oidc'] },
  devspaces: { defaults: 'devspaces', jt: ['devspaces'] },
  dirsrv: { defaults: '389ds', jt: ['dirsrv'] },
  discover_routes_print: { jt: ['openshift_discover_routes_print'] },
  ec2_ami_copy: { defaults: 'ec2_ami_copy', jt: ['ec2_ami_copy'] },
  eck: { defaults: 'eck', jt: ['eck'] },
  gitlab: { defaults: 'gitlab', jt: ['gitlab', 'gitlab_standalone'] },
  gitops: { defaults: 'gitops', jt: ['gitops'] },
  grafana: {
    defaults: 'grafana',
    jt: ['grafana', 'grafana_standalone', 'grafana_oidc', 'grafana_email', 'grafana_datasources',
      'grafana_folders', 'grafana_dashboards', 'grafana_alerts', 'grafana_alternate_route']
  },
  idm: {
    jt: ['idm', 'idm_server_install', 'idm_replica_install', 'idm_client_tools', 'idm_dns_install', 'idm_ad_trust_install']
  },
  integrated_image_registry: { defaults: 'integrated_image_registry', jt: ['integrated_image_registry'] },
  jira: { jt: ['jira'] },
  kafka: { defaults: 'kafka', jt: ['kafka'] },
  ldap_auth: { defaults: 'ldap_auth_openshift', jt: ['openshift_ldap_auth'] },
  minio: { defaults: 'minio', jt: ['minio', 'minio_oidc'] },
  mtv: { defaults: 'mtv', jt: ['mtv'] },
  netbox: { defaults: 'netbox', jt: ['netbox', 'netbox_oidc'] },
  oadp: { defaults: 'oadp', jt: ['oadp'] },
  oauth_rhbk: { jt: ['openshift_oauth_rhbk'] },
  ocp_compliance: { defaults: 'ocp_compliance', jt: ['ocp_compliance'] },
  ocp_virtualization: { defaults: 'ocp_virtualization', jt: ['ocp_virtualization'] },
  openshift_virt: { defaults: 'openshift_virt', jt: ['openshift_virt'] },
  patching: { jt: ['patching'] },
  pega: { defaults: 'pega', jt: ['pega'] },
  provision: { jt: [] },
  quay: { defaults: 'quay', jt: ['quay', 'quay_oidc'] },
  rhbk: {
    defaults: 'rhbk',
    jt: ['rhbk', 'rhbk_standalone', 'rhbk_client', 'rhbk_idp', 'rhbk_realm', 'rhbk_federation', 'rhbk_mapper',
      'rhbk_client_scopes', 'rhbk_login_events_exporter']
  },
  rhel: { jt: ['rhel'] },
  rhel_system_roles: { jt: [], jtPrefixes: ['ado-rhel-system-role-'] },
  satellite: {
    jt: ['satellite', 'satellite_server_install', 'satellite_content_view', 'satellite_client_tools',
      'satellite_capsule_install', 'satellite_oidc']
  },
  stig: { jt: ['stig'] },
  storage_class: { jt: ['nfs_csi', 'iscsi_csi'] },
  update_default_ingress: { jt: [], jtNames: ['ado-openshift-update-default-ingress-cert-bootstrap'] },
  update_pull_secret: { jt: ['openshift_update_pull_secret'] },
  zabbix: { defaults: 'zabbix', jt: ['zabbix', 'zabbix_saml'] }
};

// ---------------------------------------------------------------------------
// Collection facts (bundled tarball)
// ---------------------------------------------------------------------------
let cachedFacts = null;
export function loadCollectionFacts() {
  if (cachedFacts) return cachedFacts;
  const script = path.join(ROOT, 'scripts', 'lib', 'collection_facts.py');
  const out = execFileSync('python3', [script], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  cachedFacts = JSON.parse(out);
  return cachedFacts;
}

// ---------------------------------------------------------------------------
// Form defaults: evaluate the `component_config` literal inside `const defaults`
// ---------------------------------------------------------------------------
function matchBrace(text, open) {
  let depth = 0;
  let quote = null;
  for (let i = open; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === '\\') { i += 1; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '\'' || c === '"' || c === '`') { quote = c; continue; }
    if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
      continue;
    }
    if (c === '{') depth += 1;
    else if (c === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function evalDefaultsBlock(marker, { tolerate = [] } = {}) {
  const src = fs.readFileSync(APP_JSX, 'utf8');
  const start = src.indexOf('const defaults = {');
  if (start < 0) throw new Error('Cannot find `const defaults = {` in App.jsx');
  const keyAt = src.indexOf(`\n  ${marker}: {`, start);
  if (keyAt < 0) throw new Error(`Cannot find ${marker} in the defaults literal in App.jsx`);
  const open = src.indexOf('{', keyAt);
  const close = matchBrace(src, open);
  if (open < 0 || close < 0) throw new Error(`Cannot parse ${marker} defaults literal in App.jsx`);
  const literal = src.slice(open, close + 1);
  const known = {
    AAP_INSTALL_COMPONENT_DEFAULTS,
    DEFAULT_STIG_CONFIG,
    OPENSHIFT_VIRT_FORM_DEFAULTS,
    OPENSHIFT_VIRT_BULK_DEFAULTS,
    CONSOLE_PLUGINS_DEFAULTS,
    rhbkDefaultComponentConfigPatch
  };
  const unknown = new Set();
  const scope = new Proxy(known, {
    has: (_t, key) => typeof key === 'string' && !(key in globalThis),
    get: (target, key) => {
      if (key === Symbol.unscopables) return undefined;
      if (key in target) return target[key];
      unknown.add(String(key));
      return () => '';
    }
  });
  // eslint-disable-next-line no-new-func
  const config = new Function('scope', `with (scope) { return (${literal}); }`)(scope);
  const unresolved = [...unknown].filter(name => !tolerate.includes(name));
  if (unresolved.length) {
    throw new Error(
      `${marker} defaults reference identifiers the generator cannot resolve: ${unresolved.join(', ')}. `
      + 'Import them in scripts/lib/component-doc-data.mjs.'
    );
  }
  return JSON.parse(JSON.stringify(config));
}

let cachedDefaults = null;
export function loadFormDefaults() {
  if (!cachedDefaults) cachedDefaults = evalDefaultsBlock('component_config');
  return cachedDefaults;
}

let cachedOpenshiftDefaults = null;
/** defaults.openshift (OpenShift connection + option settings). */
export function loadOpenshiftDefaults() {
  if (!cachedOpenshiftDefaults) {
    cachedOpenshiftDefaults = evalDefaultsBlock('openshift', { tolerate: ['agentInstallerDefaults'] });
  }
  return cachedOpenshiftDefaults;
}

export { OPENSHIFT_OPTION_KEYS } from '../../src/componentHelp.mjs';

// ---------------------------------------------------------------------------
// Form fields: literal renderTextField(label, path, type, help, opts) calls
// ---------------------------------------------------------------------------
function splitTopLevelArgs(text, openParen) {
  const args = [];
  let depth = 0;
  let quote = null;
  let current = '';
  for (let i = openParen + 1; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      current += c;
      if (c === '\\') { current += text[i + 1] || ''; i += 1; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '\'' || c === '"' || c === '`') { quote = c; current += c; continue; }
    if (c === '(' || c === '[' || c === '{') depth += 1;
    if (c === ')' || c === ']' || c === '}') {
      if (depth === 0) { args.push(current.trim()); return args; }
      depth -= 1;
    }
    if (c === ',' && depth === 0) { args.push(current.trim()); current = ''; continue; }
    current += c;
  }
  return args;
}

function literalString(arg) {
  const m = String(arg || '').match(/^(['"`])([\s\S]*)\1$/);
  if (!m) return null;
  if (m[1] === '`' && m[2].includes('${')) return null;
  return m[2]
    .replace(/\\n/g, ' ')
    .replace(/\\(['"`\\])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

let cachedFields = null;
export function loadFormFields() {
  if (cachedFields) return cachedFields;
  const src = fs.readFileSync(APP_JSX, 'utf8');
  const out = [];
  const seen = new Set();
  const collect = (helper, typeFromArgs) => {
    let at = src.indexOf(`${helper}(`);
    while (at >= 0) {
      const open = at + helper.length;
      const prevChars = src.slice(Math.max(0, at - 6), at);
      // Skip the helper's own definition (`const renderTextField = (`).
      if (!/=\s*$/.test(prevChars) && src[open] === '(') {
        const args = splitTopLevelArgs(src, open);
        const label = literalString(args[0]);
        const fieldPath = literalString(args[1]);
        if (label && fieldPath && !seen.has(fieldPath)) {
          seen.add(fieldPath);
          out.push({
            label,
            path: fieldPath,
            type: typeFromArgs(args),
            help: literalString(args[3]) || '',
            required: /required:\s*true/.test(args[4] || '')
          });
        }
      }
      at = src.indexOf(`${helper}(`, at + 10);
    }
  };
  collect('renderTextField', (args) => literalString(args[2]) || 'text');
  collect('renderSelectField', () => 'select');
  cachedFields = out;
  return out;
}

// ---------------------------------------------------------------------------
// Per-component model
// ---------------------------------------------------------------------------
const SECRET_KEY_RE = /password|token|secret|credential|private_key|ssh_key|pull_secret|kubeconfig|api_key|passphrase|_key$|^key$|_crt$|_pem$|tls_crt|tls_key/i;
export const isSecretKey = (key) => {
  const name = String(key || '');
  if (name === 'application_token_mappers') return false;
  return SECRET_KEY_RE.test(name);
};

const GROUP_PLATFORM_LABEL = {
  openshift: 'OpenShift',
  rhel: 'Standalone / RHEL',
  satellite: 'Satellite',
  patching: 'Patching',
  aws: 'AWS',
  provision: 'Provisioning'
};

export function platformsFor(id) {
  const out = [];
  Object.entries(platformCatalogs).forEach(([platform, list]) => {
    if (list.includes(id)) out.push(platform);
  });
  if (OPENSHIFT_CONFIG_OPTIONS.includes(id)) out.push('openshift');
  if (PLATFORM_GROUP_ITEMS.includes(id) && !out.includes(id)) out.push(id);
  return [...new Set(out)];
}

export function platformLabel(platform) {
  return GROUP_PLATFORM_LABEL[platform] || PLATFORM_DETAILS[platform]?.title || platform;
}

/** component_config keys that a component's fields live under. */
export function configKeysFor(id) {
  if (id === 'update_default_ingress') return ['cert_manager'];
  if (id === 'storage_class') return ['storage_class'];
  return [id];
}

function scalarString(value) {
  if (value === '' || value === null || value === undefined) return '';
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  if (typeof value === 'string') return value;
  return '';
}

function flattenDefaults(value, prefix = '', out = []) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    Object.entries(value).forEach(([k, v]) => flattenDefaults(v, prefix ? `${prefix}.${k}` : k, out));
  } else {
    out.push([prefix, value]);
  }
  return out;
}

function jtNamesFor(id, facts) {
  const spec = FACT_MAP[id] || {};
  const names = [];
  (spec.jt || []).forEach(key => (facts.jt_map?.[key] || []).forEach(n => names.push(n)));
  (spec.jtNames || []).forEach(n => names.push(n));
  (spec.jtPrefixes || []).forEach(prefix => {
    Object.keys(facts.jts || {}).filter(n => n.startsWith(prefix)).sort().forEach(n => names.push(n));
  });
  return [...new Set(names)];
}

const GENERIC_ROLES = new Set([
  'bootstrap_resolve_component', 'ocp_namespace', 'ocp_operatorgroups', 'ocp_operator_subscription',
  'ocp_wait_operator', 'ocp_wait_pods', 'ocp_operator_defaults'
]);

export function buildComponentModel(id) {
  const facts = loadCollectionFacts();
  const formDefaults = loadFormDefaults();
  const fields = loadFormFields();
  const spec = FACT_MAP[id] || {};
  const label = shortDisplayName(id);
  const platforms = platformsFor(id);
  const category = categoryForComponent(id);

  // Readiness probe against the real form defaults.
  const probe = {
    component_config: JSON.parse(JSON.stringify(formDefaults)),
    pre_installs: { install_aap: true },
    components: [],
    component_apps: {},
    component_options: {}
  };
  const readiness = componentReadiness(id, probe, { selected: true });
  const validator = hasComponentValidator(id, probe);

  // Form fields that belong to this component.
  const keys = configKeysFor(id);
  let componentFields = fields.filter(f => keys.some(k => f.path.startsWith(`component_config.${k}.`)));
  if (id === 'cert_manager') componentFields = componentFields.filter(f => !/\.ingress_/.test(f.path));
  if (id === 'update_default_ingress') componentFields = componentFields.filter(f => /\.ingress_/.test(f.path));
  if (id === 'aap') {
    componentFields = fields.filter(f => /^component_config\.aap\./.test(f.path));
  }
  const isOpenshiftOption = Object.prototype.hasOwnProperty.call(OPENSHIFT_OPTION_KEYS, id);
  if (isOpenshiftOption) {
    const keyRe = OPENSHIFT_OPTION_KEYS[id];
    componentFields = fields.filter(f => {
      const m = f.path.match(/^openshift\.([a-z0-9_]+)/);
      return m && keyRe.test(m[1]);
    });
  }
  const getDefault = p => p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), { component_config: formDefaults, openshift: loadOpenshiftDefaults() });
  const requiredPaths = new Set((readiness.missingFields || []).map(f => f.path).filter(Boolean));
  componentFields = componentFields.map(f => ({
    ...f,
    secret: f.type === 'password' || (isSecretKey(f.path.split('.').pop()) && typeof getDefault(f.path) !== 'boolean'),
    default: scalarString(getDefault(f.path)),
    requiredNow: requiredPaths.has(f.path) || f.required
  }));

  // Form keys with no literal field row (generic/other renderers): list key + default only.
  const known = new Set(componentFields.map(f => f.path));
  const formKeyRows = [];
  if (isOpenshiftOption) {
    const keyRe = OPENSHIFT_OPTION_KEYS[id];
    flattenDefaults(loadOpenshiftDefaults(), 'openshift').forEach(([p, v]) => {
      const m = p.match(/^openshift\.([a-z0-9_]+)/);
      if (!m || !keyRe.test(m[1]) || known.has(p)) return;
      formKeyRows.push({ path: p, secret: isSecretKey(p.split('.').pop()) && typeof v !== 'boolean', default: scalarString(v) });
    });
  }
  (isOpenshiftOption ? [] : keys).forEach(k => {
    flattenDefaults(formDefaults[k] ?? {}, `component_config.${k}`).forEach(([p, v]) => {
      if (known.has(p)) return;
      if (id === 'update_default_ingress' && !/\.ingress_/.test(p)) return;
      if (id === 'cert_manager' && /\.ingress_/.test(p)) return;
      formKeyRows.push({
        path: p,
        secret: isSecretKey(p.split('.').pop()) && typeof v !== 'boolean',
        default: scalarString(v)
      });
    });
  });

  // Collection facts.
  const defaultsKey = spec.defaults;
  const collectionDefaults = defaultsKey ? (facts.defaults?.[defaultsKey] || {}) : {};
  const jtNames = jtNamesFor(id, facts);
  const jts = jtNames.map(n => ({ file: n, ...(facts.jts?.[n] || { name: '', description: '', playbook: '' }) }));
  const playbooks = new Set(jts.map(j => j.playbook).filter(Boolean));
  (spec.playbookDirs || []).forEach(dir => {
    (facts.playbooks?.[dir] || []).forEach(rel => playbooks.add(`playbooks/${rel}`));
  });
  const roles = new Set();
  [...playbooks].forEach(pb => (facts.playbook_roles?.[pb] || []).forEach(r => {
    if (!GENERIC_ROLES.has(r)) roles.add(r);
  }));

  return {
    id,
    label,
    longName: displayName(id),
    description: componentDescription(id),
    category,
    kind: OPENSHIFT_CONFIG_OPTIONS.includes(id) ? 'option' : (PLATFORM_GROUP_ITEMS.includes(id) ? 'group' : 'app'),
    platforms,
    options: (componentOptionDefaults[id] || []).map(o => ({ id: o, label: componentOptionLabels[o] || o })),
    validator,
    underConstruction: UNDER_CONSTRUCTION_COMPONENTS.has(id),
    requiredLabels: readiness.missing || [],
    readinessStatus: readiness.status,
    fields: componentFields,
    formKeyRows,
    collectionDefaults,
    defaultsKey: defaultsKey || '',
    jts,
    playbooks: [...playbooks].sort(),
    // Roles that ship in the bundled collection (each has a README in the bundle).
    roles: [...roles].filter(r => (facts.roles || []).includes(r)).sort(),
    // Roles a playbook calls that this collection does not ship (no README to link).
    externalRoles: [...roles].filter(r => !(facts.roles || []).includes(r)).sort(),
    collection: facts.tarball || ''
  };
}

export function operatorFacts(model) {
  const d = model.collectionDefaults || {};
  if (!d.operator_name) return null;
  return {
    name: d.operator_name,
    channel: d.operator_channel || '',
    source: d.operator_source || '',
    sourceNamespace: d.operator_source_namespace || '',
    namespace: d.operator_subscription_namespace || d.operator_namespace || d.name_space || ''
  };
}
