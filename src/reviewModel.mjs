/**
 * Step 5 Review & Generate — pure model of what bootstrap would receive.
 * Reads component_apps / component_options (not just components[] platform names).
 */
import { categoryForComponent, OPENSHIFT_CONFIG_OPTIONS, PLATFORM_GROUP_ITEMS } from './step4Catalog.mjs';
import {
  OCP_ACCESS_OPTIONS,
  OCP_NETWORKING_OPTIONS,
  OCP_STORAGE_OPTIONS,
  OCP_ADO_OPERATOR_APPS
} from './openshiftConfigureFlow.mjs';
import { componentReadiness } from './componentReadiness.mjs';
import { displayName } from './displayNames.mjs';
import { rhbkDbPasswordReviewSummary } from './rhbkDbCredentials.mjs';

const GROUPS = ['openshift', 'rhel', 'patching', 'aws', 'provision', 'satellite'];
const SECRET_RE = /pass(word|phrase)?|token|secret|private_?key|credential|api_?key/i;
const HIGHLIGHT_KEYS = ['hostname', 'namespace', 'channel', 'storage_class', 'mode', 'version', 'route', 'realm'];
const MAX_SUMMARY = 6;

const LABELS = new Map([
  ...[...OCP_ACCESS_OPTIONS, ...OCP_NETWORKING_OPTIONS, ...OCP_STORAGE_OPTIONS, ...OCP_ADO_OPERATOR_APPS]
    .map(o => [o.id, o.label])
]);

function labelFor(id) {
  return LABELS.get(id) || displayName(id);
}

const list = v => (Array.isArray(v) ? v.filter(Boolean) : []);

function formatValue(key, value) {
  if (SECRET_RE.test(key)) return String(value ?? '').trim() ? '(set)' : '(empty)';
  const s = String(value);
  return s.length > 40 ? `${s.slice(0, 37)}...` : s;
}

function summarizeConfig(cfg, extraOptions = [], { componentId } = {}) {
  const parts = [];
  if (cfg && typeof cfg === 'object' && !Array.isArray(cfg)) {
    const scalars = Object.entries(cfg).filter(([, v]) => v == null || ['string', 'number', 'boolean'].includes(typeof v));
    const rank = ([k]) => (HIGHLIGHT_KEYS.indexOf(k) >= 0 ? HIGHLIGHT_KEYS.indexOf(k) : SECRET_RE.test(k) ? 50 : 20);
    scalars.sort((a, b) => rank(a) - rank(b));
    for (const [k, v] of scalars) {
      const secret = SECRET_RE.test(k);
      // RHBK db_password: show Automatically managed vs Custom — never treat blank as missing.
      if (componentId === 'rhbk' && (k === 'db_password' || k === 'rhbk_db_password')) continue;
      if (!secret && (v === '' || v == null || v === false)) continue;
      parts.push(`${k}: ${formatValue(k, v)}`);
      if (parts.length >= MAX_SUMMARY) break;
    }
  }
  if (componentId === 'rhbk') {
    const dbSummary = rhbkDbPasswordReviewSummary({
      component_config: { rhbk: cfg },
      component_options: { rhbk: extraOptions }
    });
    if (dbSummary) parts.push(dbSummary);
  }
  if (extraOptions.length) parts.push(`options: ${extraOptions.join(', ')}`);
  return parts.join('; ');
}

function describe(kind, id, platform) {
  if (kind === 'shell') return `${labelFor(platform)} platform automation`;
  if (kind === 'option') return `Configure ${labelFor(id)} on OpenShift`;
  return `Deploy and configure ${labelFor(id)}${platform ? ` on ${platform}` : ''}`;
}

function normalizeIssues(validationIssues) {
  if (!validationIssues) return null;
  const out = [];
  const push = (raw, step) => {
    if (!raw) return;
    if (typeof raw === 'string') out.push({ message: raw, step });
    else if (raw.message) out.push({ ...raw, step: raw.step ?? step });
  };
  if (Array.isArray(validationIssues)) validationIssues.forEach(i => push(i, ''));
  else Object.entries(validationIssues).forEach(([step, v]) => list(v).forEach(i => push(i, step)));
  return out.map(i => ({
    id: i.id || String(i.message).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''),
    message: String(i.message),
    step: i.step ?? '',
    component: i.component
  }));
}

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function matchesIssue(issue, item) {
  if (issue.component) return issue.component === item.id;
  const msg = issue.message.toLowerCase();
  return [item.label, item.id, item.id.replace(/_/g, ' ')].some(t => new RegExp(`\\b${escapeRe(t.toLowerCase())}\\b`).test(msg));
}

export function buildReviewModel({ data, payload, bootstrapStatus = 'idle', validationIssues, readinessHelpers = {} } = {}) {
  const src = payload || data || {};
  const components = list(src.components);
  const apps = src.component_apps || {};
  const options = src.component_options || {};
  const config = src.component_config || {};
  const all = components.includes('all');
  const items = [];
  const seen = new Set();
  const add = (item) => {
    const key = `${item.kind}:${item.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    items.push(item);
  };

  const makeApp = (id, platform) => ({
    id, kind: 'app', label: labelFor(id), category: categoryForComponent(id), platform,
    description: describe('app', id, platform), validation: '', validationMessage: '',
    configSummary: summarizeConfig(config[id], list(options[id]), { componentId: id })
  });

  GROUPS.forEach(group => {
    if (!all && !components.includes(group)) return;
    const groupApps = list(apps[group]);
    groupApps.forEach(id => add(makeApp(id, group)));
    if (group === 'openshift') {
      list(options.openshift).filter(id => OPENSHIFT_CONFIG_OPTIONS.includes(id)).forEach((id) => {
        if (id === 'storage_class') {
          const ocp = src.openshift || {};
          const nfsOn = ocp.storage_class_nfs !== false;
          const iscsiOn = ocp.storage_class_iscsi === true || ocp.storage_class_iscsi === 'true';
          if (nfsOn) {
            const installDuring = ocp.install_nfs_during_bootstrap !== false
              && ocp.install_nfs_during_bootstrap !== 'false';
            const testPvc = ocp.nfs_create_test_pvc === true || ocp.nfs_create_test_pvc === 'true';
            const scName = String(ocp.nfs_storage_class_name || ocp.ocp_nfs_storage_class_name || '').trim();
            const env = String(src.environment || '').trim() || '—';
            add({
              id: 'nfs_csi',
              kind: 'option',
              label: 'NFS CSI Storage',
              category: categoryForComponent('storage_class'),
              platform: 'openshift',
              description: 'Configure NFS CSI storage on OpenShift',
              validation: '',
              validationMessage: '',
              configSummary: [
                `Install during Bootstrap: ${installDuring ? 'Yes' : 'No'}`,
                `StorageClass: ${scName || 'Not set — choose or discover from the target cluster'}`,
                `Target: ${env} OpenShift`,
                `Test PVC: ${testPvc ? 'Enabled' : 'Disabled'}`
              ].join('; ')
            });
          }
          if (iscsiOn) {
            const installDuring = ocp.install_iscsi_during_bootstrap === true
              || ocp.install_iscsi_during_bootstrap === 'true';
            add({
              id: 'iscsi_csi',
              kind: 'option',
              label: 'Synology iSCSI CSI Storage',
              category: categoryForComponent('storage_class'),
              platform: 'openshift',
              description: 'Configure Synology iSCSI CSI storage on OpenShift',
              validation: '',
              validationMessage: '',
              configSummary: [
                `Install during Bootstrap: ${installDuring ? 'Yes' : 'No'}`,
                `StorageClass: ${String(ocp.iscsi_storage_class_name || '(unset)').trim()}`
              ].join('; ')
            });
          }
          if (!nfsOn && !iscsiOn) {
            add({
              id: 'storage_class',
              kind: 'option',
              label: labelFor('storage_class'),
              category: categoryForComponent(id),
              platform: 'openshift',
              description: describe('option', id, group),
              validation: '',
              validationMessage: '',
              configSummary: 'No CSI driver enabled yet'
            });
          }
          return;
        }
        add({
          id,
          kind: 'option',
          label: labelFor(id),
          category: categoryForComponent(id),
          platform: 'openshift',
          description: describe('option', id, group),
          validation: '',
          validationMessage: '',
          configSummary: summarizeConfig(config[id] || config.openshift?.[id])
        });
      });
    } else if (!groupApps.length && PLATFORM_GROUP_ITEMS.includes(group)) {
      add({
        id: group, kind: 'shell', label: labelFor(group), category: categoryForComponent(group), platform: group,
        description: describe('shell', group, group), validation: '', validationMessage: '',
        configSummary: summarizeConfig(config[group])
      });
    }
  });

  // Standalone components (not platform groups) listed directly in components[].
  components.forEach(id => {
    if (id === 'all' || GROUPS.includes(id)) return;
    add(makeApp(id, ''));
  });

  const issues = normalizeIssues(validationIssues);
  items.forEach(item => {
    const readiness = componentReadiness(item.id, src, { selected: true, helpers: readinessHelpers });
    if (readiness.status === 'needs') {
      item.validation = 'issue';
      item.validationMessage = `${readiness.message}: ${readiness.missing.join(', ')}`;
      return;
    }
    if (readiness.status === 'unverified' || readiness.status === 'under_construction') {
      item.validation = readiness.status === 'under_construction' ? 'uc' : 'unverified';
      item.validationMessage = readiness.message || readiness.label;
      if (readiness.scoped) item.validationLabel = readiness.label;
      return;
    }
    const okMessage = readiness.scoped ? [readiness.label, readiness.message].filter(Boolean).join(' — ') : '';
    if (!issues) {
      item.validation = 'ok';
      item.validationMessage = okMessage;
      return;
    }
    const hit = issues.find(i => matchesIssue(i, item));
    item.validation = hit ? 'issue' : 'ok';
    item.validationMessage = hit ? hit.message : okMessage;
  });

  const aap = src.aap || {};
  const aapMode = aap.enabled === false ? 'Not using AAP'
    : src.pre_installs?.install_aap === true ? 'Install AAP' : 'Already have AAP';
  const mode = src.connectivity || src.deployment_mode;
  const connectivitySummary = !mode ? ''
    : mode === 'connected' ? 'Connected'
      : mode === 'disconnected' ? 'Disconnected / air-gapped' : String(mode);
  // Match live Bootstrap: only explicit auto_push === true enables publish.
  const gitPush = src.git?.auto_push === true;
  const platforms = GROUPS.filter(g => components.includes(g)).concat(components.filter(c => c === 'all'));
  const overrides = src.git?.overrides || {};
  const overwrite = Object.entries(overrides).filter(([, v]) => v === true).map(([k]) => k);

  const workflows = [...new Set(items.map(i => i.platform).filter(Boolean))].map(p => `${p} bootstrap workflow`);
  if (aapMode === 'Install AAP') workflows.unshift('Install AAP');

  return {
    overview: {
      environment: src.environment || '',
      domain: src.domain || '',
      extraEnvs: list(src.additional_environments).filter(e => e !== src.environment),
      connectivitySummary,
      aapMode,
      // Never show a version next to "Not using AAP".
      aapVersion: aapMode === 'Not using AAP' ? '' : (aap.version || ''),
      gitUrl: aap.git_url || '',
      gitBranch: aap.git_branch || 'main',
      gitPush,
      platforms,
      selectedCount: items.filter(i => i.kind !== 'shell').length
    },
    items,
    readiness: (issues || []).map(({ id, message, step }) => ({ id, message, step })),
    preview: {
      estimateLabel: 'Expected (estimate)',
      workflows,
      gitPush,
      overridesNote: overwrite.length
        ? `Existing generated files will be overwritten: ${overwrite.join(', ')}`
        : 'Incremental updates only; existing generated files are kept.'
    },
    executionStatus: bootstrapStatus
  };
}
