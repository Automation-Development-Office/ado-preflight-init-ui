// Browse/search helpers over the SAME documentation bundle the Assistant uses.
// Deterministic text matching only. Not a language model.
import { expandNeedles, isComponentGuidePath } from './assistantKnowledge.mjs';
import { titleCaseIdentifier } from './displayNames.mjs';
import { plainInline, slugifyHeading } from './docSlug.mjs';

export const DOC_CATEGORIES = [
  { id: 'getting-started', title: 'Getting Started' },
  { id: 'platform-guides', title: 'Platform Guides' },
  { id: 'install-onboard', title: 'Install & Onboard' },
  { id: 'components', title: 'Components' },
  { id: 'troubleshooting', title: 'Troubleshooting' },
  { id: 'known-bugs', title: 'Known Bugs' }
];

/** Categories that start collapsed and show counts (avoid dumping 100+ roles). */
export const DOC_COLLAPSIBLE_CATEGORIES = new Set(['components', 'troubleshooting', 'known-bugs']);

/** Categories expanded by default in the Browse tree. */
export const DOC_DEFAULT_EXPANDED = new Set(['getting-started', 'platform-guides', 'install-onboard']);

const META_HEADINGS = /^(what is it\??|what does it do\??|what does it change\??|what does it require\??|when should i use it\??)$/i;
const CALLOUT_HEADINGS = /^(important|warning|note|caution|before .+|tips?|limitation|known issue)/i;
const PROCEDURE_HEADINGS = /^(how (it works|to .+)|steps?|procedure|workflow|execution workflow)/i;

const HELP_ID = /<!--\s*help-id:\s*([^\s]+)\s*-->/i;

/** Friendly labels for well-known Ansible roles (nav + search). Full role name stays on the article. */
const FRIENDLY_ROLE_NAMES = {
  install_grafana: 'Grafana',
  install_gitlab: 'GitLab',
  install_rhbk: 'RHBK (Keycloak)',
  install_quay: 'Quay',
  install_minio: 'MinIO',
  install_zabbix: 'Zabbix',
  install_bookstack: 'BookStack',
  install_netbox: 'NetBox',
  install_aap: 'Ansible Automation Platform',
  install_acs: 'Advanced Cluster Security',
  bookstack_openshift: 'BookStack on OpenShift',
  ocp_gitops: 'OpenShift GitOps',
  ocp_compliance: 'OpenShift Compliance',
  ocp_virtualization: 'OpenShift Virtualization',
  ocp_networking: 'OpenShift Networking',
  ocp_nmstate_install: 'NMState',
  ocp_acm_policy: 'ACM Policy Generation',
  ocp_nfs_storage: 'NFS Storage',
  ocp_iscsi_storage: 'iSCSI Storage',
  rhel_stig_cac: 'RHEL STIG (CaC)',
  aap_configuration: 'AAP Configuration',
  aap_build_ee: 'Build Execution Environment',
  bootstrap_controller: 'Bootstrap Controller',
  bootstrap_generate_env_vars: 'Generate Environment Vars',
  bootstrap_generate_playbook_repo: 'Generate Playbook Repo',
  cert_manager: 'cert-manager',
  acs_report: 'ACS Vulnerability Reports',
  acs_upload_policies: 'ACS Upload Policies',
  rhel_sat_reg: 'Satellite Registration',
  rhel_repos: 'RHEL Repositories',
  capsule_install: 'Satellite Capsule',
  satellite_install: 'Satellite Server',
  idm_server: 'IdM Server',
  idm_client: 'IdM Client',
  mtv: 'Migration Toolkit for Virtualization',
  oadp: 'OADP',
  acm: 'Advanced Cluster Management',
  console: 'OpenShift Console',
  eck: 'Elastic Cloud on Kubernetes',
  kafka: 'Kafka / Strimzi',
  pega: 'Pega',
  jira: 'Jira',
  dirsrv: '389 Directory Server',
  devspaces: 'Dev Spaces',
  dev_hub: 'Developer Hub'
};

const COMPONENT_GUIDE_ALIASES = { elastic: 'eck' };

/** Map Step 4 / form component ids → likely role README stems. */
const COMPONENT_ROLE_ALIASES = {
  grafana: ['install_grafana', 'grafana'],
  gitlab: ['install_gitlab', 'gitlab'],
  rhbk: ['install_rhbk', 'rhbk'],
  quay: ['install_quay', 'quay'],
  minio: ['install_minio', 'minio'],
  zabbix: ['install_zabbix', 'zabbix'],
  bookstack: ['bookstack_openshift', 'install_bookstack', 'bookstack'],
  netbox: ['install_netbox', 'netbox'],
  aap: ['install_aap', 'aap_configuration', 'aap'],
  acs: ['install_acs', 'acs_report', 'acs'],
  gitops: ['ocp_gitops', 'gitops'],
  ocp_compliance: ['ocp_compliance'],
  ocp_virtualization: ['ocp_virtualization'],
  cert_manager: ['cert_manager', 'install_cert_manager'],
  nfs_csi: ['ocp_nfs_storage'],
  iscsi_csi: ['ocp_iscsi_storage'],
  satellite: ['satellite_install', 'rhel_sat_reg', 'capsule_install'],
  idm: ['idm_server', 'idm_client'],
  mtv: ['mtv'],
  oadp: ['oadp'],
  acm: ['acm'],
  console: ['console'],
  eck: ['eck', 'elastic'],
  kafka: ['kafka'],
  pega: ['pega'],
  jira: ['jira'],
  dirsrv: ['dirsrv'],
  devspaces: ['devspaces'],
  dev_hub: ['dev_hub', 'rhdh'],
  compliance: ['compliance', 'ocp_compliance'],
  stig: ['stig'],
  patching: ['patching'],
  ec2_ami_copy: ['ec2_ami_copy'],
  openshift_virt: ['ocp_virtualization', 'openshift_virt']
};

// Lower rank sorts first inside a category. Unlisted docs follow, alphabetically.
const BASENAME_RANK = {
  readme: 0,
  'ado-product-roadmap': 1,
  'ado-roadmap-gap-analysis': 2,
  wizard: 3,
  'toolbar-and-json': 4,
  'bootstrap-execution': 5,
  assistant: 6,
  'install-aap': 0, 'install-openshift': 1, onboarding: 2,
  'configure-aap': 0, 'configure-openshift': 1, 'git-integration': 2, 'git-configuration': 3
};

function normPath(path) {
  return String(path || '').replace(/\\/g, '/');
}

function baseName(path) {
  const parts = normPath(path).split('/');
  return parts[parts.length - 1] || '';
}

function stem(path) {
  return baseName(path).replace(/\.md$/i, '');
}

function dirName(path) {
  const parts = normPath(path).split('/');
  parts.pop();
  return parts.join('/');
}

export function parseFrontmatter(text) {
  const source = String(text || '').replace(/\r\n/g, '\n');
  const match = source.match(/^---\n([\s\S]*?)\n---\n?/);
  const meta = {};
  if (!match) return { meta, body: source };
  match[1].split('\n').forEach(line => {
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (kv) meta[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, '');
  });
  return { meta, body: source.slice(match[0].length) };
}

export function extractHelpId(text) {
  const match = String(text || '').match(HELP_ID);
  return match ? match[1] : '';
}

/** Category id for a bundled document, or '' when it does not belong in Documentation. */
export function categorizeDocument(path, _text) {
  const p = normPath(path).toLowerCase();
  const name = stem(p);
  if (!p || !p.endsWith('.md')) return '';
  if (/\.pytest_cache|\/molecule\/|\/knowledge-sources\/|\/templates\//.test(p)) return '';
  if (/(^|\/)agents\.md$/.test(p)) return '';

  if (/\/docs\/troubleshooting\//.test(p) || name === 'troubleshooting') return 'troubleshooting';
  if (name === 'known-bugs' || name === 'known_bugs') return 'known-bugs';

  const inGuide = /\/preflight-user-guide\//.test(p);
  if (/^install-/.test(name) || name === 'onboarding') return 'install-onboard';
  if (/^configure-/.test(name) || name === 'git-configuration' || name === 'git-integration') {
    return 'platform-guides';
  }
  if (/\/docs\/components\/[^/]+\.md$/.test(p)) return 'components';
  if (name === 'components') return 'components';
  if (/\/roles\/[^/]+\/readme\.md$/.test(p)) return 'components';
  if (/(^|\/)docs\/roles\.md$/.test(p) || /\/docs\/roles\/[^/]+\.md$/.test(p)) return 'components';

  if (inGuide) return 'getting-started';
  // The repository README is the front door the guides link back to.
  if (p === 'ado-preflight-ui/readme.md') return 'getting-started';
  return '';
}

function firstHeading(body) {
  let fenced = false;
  for (const line of String(body || '').split('\n')) {
    if (/^\s*```/.test(line)) { fenced = !fenced; continue; }
    if (fenced) continue;
    const h = line.match(/^#\s+(.+?)\s*#*$/);
    if (h) return h[1].trim();
  }
  return '';
}

function humanize(value) {
  // Acronym-safe title case (never Aap/Acm/Acs). Curated FRIENDLY_ROLE_NAMES win first.
  const raw = String(value || '').trim();
  if (!raw) return '';
  return titleCaseIdentifier(raw.replace(/^(install)_/i, ''));
}

/** Ansible role stem from a roles/.../README.md path, or ''. */
export function ansibleRoleFromPath(path) {
  const match = normPath(path).match(/\/roles\/([^/]+)\/README\.md$/i);
  return match ? match[1] : '';
}

export function friendlyRoleName(role) {
  const key = String(role || '').trim();
  if (!key) return '';
  if (FRIENDLY_ROLE_NAMES[key]) return FRIENDLY_ROLE_NAMES[key];
  return humanize(key);
}

function stripRoleHeading(heading) {
  return String(heading || '')
    .replace(/^Role:\s*/i, '')
    .replace(/^`+|`+$/g, '')
    .replace(/^infra\.automation_development_office\./i, '')
    .replace(/^ado\./i, '')
    .trim();
}

/**
 * Display title for TOC/search. Role READMEs use friendly names
 * (e.g. "Grafana") instead of "Role: infra…grafana".
 */
export function documentTitle(path, text) {
  const { meta, body } = parseFrontmatter(text);
  if (meta.title) return meta.title;
  const role = ansibleRoleFromPath(path);
  if (role) {
    const heading = stripRoleHeading(firstHeading(body).replace(/[`*_]/g, ''));
    // Prefer curated friendly name; fall back to humanized role or cleaned heading.
    if (FRIENDLY_ROLE_NAMES[role]) return FRIENDLY_ROLE_NAMES[role];
    if (heading && !/^infra\./i.test(heading) && heading.toLowerCase() !== role.toLowerCase()) {
      return friendlyRoleName(heading) || heading;
    }
    return friendlyRoleName(role);
  }
  const heading = firstHeading(body).replace(/[`*_]/g, '');
  if (heading) return heading;
  return humanize(stem(path));
}

/** Full Ansible role / FQCN shown in the article header for component READMEs. */
export function documentRoleLabel(path) {
  const role = ansibleRoleFromPath(path);
  if (!role) return '';
  return `infra.ado.${role}`;
}

function clip(value, max = 160) {
  const s = String(value || '');
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

function leadSnippet(body) {
  let fenced = false;
  for (const raw of String(body || '').replace(/<!--[\s\S]*?-->/g, '').split('\n')) {
    const line = raw.trim();
    if (/^```/.test(line)) { fenced = !fenced; continue; }
    if (fenced || !line) continue;
    if (/^(#|\||>|---|\*\*\*|!\[)/.test(line)) continue;
    const text = plainInline(line.replace(/^[-*]\s+/, '').replace(/^\d+[.)]\s+/, ''));
    if (text.length > 20) return clip(text);
  }
  return '';
}

function keywordList(meta) {
  return String(meta.keywords || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
}

export { isComponentGuidePath };

function describe(doc) {
  const categoryId = categorizeDocument(doc.path, doc.text);
  if (!categoryId) return null;
  const { meta, body } = parseFrontmatter(doc.text);
  const roleName = ansibleRoleFromPath(doc.path);
  return {
    path: doc.path,
    text: doc.text,
    body,
    categoryId,
    title: documentTitle(doc.path, doc.text),
    roleName,
    roleLabel: roleName ? documentRoleLabel(doc.path) : '',
    helpId: extractHelpId(body),
    componentId: meta.component || '',
    isGuide: isComponentGuidePath(doc.path),
    keywords: keywordList(meta),
    snippet: leadSnippet(body)
  };
}

/**
 * Describe any bundled document, including ones Browse does not list (maintainer docs such as
 * RELEASING.md). A link inside an article can point at them, and the viewer must open that
 * document, not fall back to the first guide.
 */
export function describeBundledDocument(documents, path) {
  const doc = (Array.isArray(documents) ? documents : []).find(item => item.path === path);
  if (!doc) return null;
  const listed = describe(doc);
  if (listed) return listed;
  const { body } = parseFrontmatter(doc.text);
  return {
    path: doc.path,
    text: doc.text,
    body,
    categoryId: 'reference',
    title: documentTitle(doc.path, doc.text),
    roleName: '',
    roleLabel: '',
    helpId: extractHelpId(body),
    componentId: '',
    isGuide: false,
    keywords: [],
    snippet: leadSnippet(body)
  };
}

function describeAll(documents) {
  return (Array.isArray(documents) ? documents : []).map(describe).filter(Boolean);
}

function byRankThenTitle(a, b) {
  const rankOf = d => (d.isGuide ? -1 : (BASENAME_RANK[stem(d.path).toLowerCase()] ?? 100));
  const ra = rankOf(a);
  const rb = rankOf(b);
  if (ra !== rb) return ra - rb;
  return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
}

/** [{categoryId, title, items:[{path,title,roleName,roleLabel,helpId,keywords,snippet}]}] — only categories with docs. */
export function buildDocsToc(documents) {
  const described = describeAll(documents);
  return DOC_CATEGORIES
    .map(category => {
      const items = described
        .filter(d => d.categoryId === category.id)
        .sort(byRankThenTitle)
        .map(({ path, title, roleName, roleLabel, helpId, componentId, keywords, snippet }) => ({
          path, title, roleName, roleLabel, helpId, componentId, keywords, snippet
        }));
      // A component page and an Ansible role README can share a name ("GitLab"). Two links with the
      // same label would open different articles, so the role README says it is the role.
      const counts = new Map();
      items.forEach(item => counts.set(item.title, (counts.get(item.title) || 0) + 1));
      return {
        categoryId: category.id,
        title: category.title,
        collapsible: DOC_COLLAPSIBLE_CATEGORIES.has(category.id),
        items: items.map(item => (
          counts.get(item.title) > 1 && item.roleName ? { ...item, title: `${item.title} (role ${item.roleName})` } : item
        ))
      };
    })
    .filter(group => group.items.length);
}

function matchSnippet(body, needles) {
  const flat = String(body || '').replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ');
  const lower = flat.toLowerCase();
  let at = -1;
  let hit = '';
  for (const needle of needles) {
    const i = lower.indexOf(needle);
    if (i >= 0 && (at < 0 || i < at)) {
      at = i;
      hit = needle;
    }
  }
  if (at < 0) return '';
  const start = Math.max(0, at - 50);
  const piece = plainInline(flat.slice(start, start + 160));
  return `${start > 0 ? '…' : ''}${piece}${start + 160 < flat.length ? '…' : ''}`;
}

/** Split a string into plain / mark segments for search-term highlighting. */
export function highlightMatches(text, query) {
  const source = String(text || '');
  const q = String(query || '').trim();
  if (!source || q.length < 2) return [{ type: 'text', text: source }];
  const tokens = [...new Set((q.toLowerCase().match(/[a-z0-9_.-]{2,}/g) || [q.toLowerCase()]))]
    .sort((a, b) => b.length - a.length);
  if (!tokens.length) return [{ type: 'text', text: source }];
  const pattern = new RegExp(`(${tokens.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'ig');
  const parts = [];
  let last = 0;
  let m = pattern.exec(source);
  while (m) {
    if (m.index > last) parts.push({ type: 'text', text: source.slice(last, m.index) });
    parts.push({ type: 'mark', text: m[0] });
    last = m.index + m[0].length;
    m = pattern.exec(source);
  }
  if (last < source.length) parts.push({ type: 'text', text: source.slice(last) });
  return parts.length ? parts : [{ type: 'text', text: source }];
}

export { slugifyHeading };

/**
 * Turn raw markdown into a reader-friendly article model without changing meaning.
 * Drops duplicate H1 matching the nav title, softens repetitive meta headings,
 * marks callouts / procedures, and builds an On-this-page outline.
 */
export function prepareArticleView(markdown, articleTitle = '') {
  const blocks = parseDocBlocks(markdown);
  const titleNorm = plainInline(articleTitle).toLowerCase();
  const out = [];
  let lede = '';
  let i = 0;

  // Section ids are DOM ids, React keys and link targets, so each must be unique in an
  // article. The first heading keeps its plain slug (links resolve to it); a repeat gets
  // -2, -3 ... Duplicate ids made React keep stale sections from the previously opened
  // article, which showed other documents' content on top of the one being read.
  const usedIds = new Set();
  const claimId = base => {
    let id = base;
    for (let n = 2; usedIds.has(id); n += 1) id = `${base}-${n}`;
    usedIds.add(id);
    return id;
  };

  // Drop leading H1 that duplicates the article title shown in the chrome.
  if (blocks[0]?.type === 'heading' && blocks[0].level === 1) {
    const h = plainInline(blocks[0].text).toLowerCase();
    if (!titleNorm || h === titleNorm || h.includes(titleNorm) || titleNorm.includes(h)) {
      i = 1;
    }
  }

  // First paragraph after title becomes the lede when present.
  if (blocks[i]?.type === 'paragraph') {
    lede = blocks[i].text;
    i += 1;
  }

  while (i < blocks.length) {
    const b = blocks[i];
    if (b.type === 'heading') {
      const headingText = plainInline(b.text);
      const meta = META_HEADINGS.test(headingText);
      const callout = CALLOUT_HEADINGS.test(headingText);
      const procedure = PROCEDURE_HEADINGS.test(headingText);
      const baseId = slugifyHeading(headingText) || `section-${out.length}`;

      if (meta) {
        // Keep content; render a quieter label instead of another loud H2.
        const section = {
          type: 'section',
          id: '',
          title: headingText.replace(/\?$/, ''),
          quiet: true,
          blocks: []
        };
        i += 1;
        while (i < blocks.length && blocks[i].type !== 'heading') {
          section.blocks.push(blocks[i]);
          i += 1;
        }
        // Merge consecutive meta sections (What is it? + What does it do?) into one card.
        const prev = out[out.length - 1];
        if (prev?.type === 'section' && prev.quiet) {
          prev.blocks.push({ type: 'heading', level: 4, text: section.title });
          prev.blocks.push(...section.blocks);
          if (!/overview|summary/i.test(prev.title)) prev.title = 'Overview';
        } else {
          section.id = claimId(baseId);
          out.push(section);
        }
        continue;
      }

      if (callout) {
        const tone = /warn|caution|before |important/i.test(headingText) ? 'warning' : 'note';
        const section = {
          type: 'callout',
          tone,
          id: claimId(baseId),
          title: headingText,
          blocks: []
        };
        i += 1;
        while (i < blocks.length && blocks[i].type !== 'heading') {
          section.blocks.push(blocks[i]);
          i += 1;
        }
        out.push(section);
        continue;
      }

      const section = {
        type: procedure ? 'procedure' : 'section',
        id: claimId(baseId),
        title: headingText,
        quiet: false,
        blocks: []
      };
      i += 1;
      while (i < blocks.length && blocks[i].type !== 'heading') {
        section.blocks.push(blocks[i]);
        i += 1;
      }
      out.push(section);
      continue;
    }
    out.push(b);
    i += 1;
  }

  const outline = out
    .filter(b => (b.type === 'section' || b.type === 'procedure' || b.type === 'callout') && b.title && !b.quiet)
    .map(b => ({ id: b.id, title: b.title, tone: b.type === 'callout' ? b.tone : '' }));

  return { lede, blocks: out, outline };
}

/** Map a guide path to an in-app navigation target when one exists. */
export function guideNavigationTarget(path) {
  const p = normPath(path).toLowerCase();
  const name = stem(path).toLowerCase();
  if (isComponentGuidePath(path)) return { type: 'component', componentId: name };
  if (/\/docs\/components\/readme\.md$/.test(p)) return { type: 'wizard', step: 'configure' };
  // Role READMEs share the stem "readme"; only the user-guide overview maps to setup.
  if (name === 'readme' && !p.includes('preflight-user-guide')) return null;
  const map = {
    wizard: { type: 'wizard', step: 'setup' },
    readme: { type: 'wizard', step: 'setup' },
    'toolbar-and-json': { type: 'wizard', step: 'setup' },
    'git-configuration': { type: 'wizard', step: 'path' },
    assistant: { type: 'assistant' },
    platforms: { type: 'wizard', step: 'platforms' },
    review: { type: 'wizard', step: 'review' },
    'run-history': { type: 'support', workspace: 'run-history' },
    components: { type: 'wizard', step: 'configure' },
    'bootstrap-execution': { type: 'wizard', step: 'execution' },
    'configure-openshift': { type: 'help', target: 'qa.configure_openshift' },
    'configure-aap': { type: 'help', target: 'qa.configure_aap' },
    'install-openshift': { type: 'help', target: 'qa.install_openshift' },
    'install-aap': { type: 'help', target: 'qa.install_aap' },
    onboarding: { type: 'help', target: 'qa.onboard_aap' },
    troubleshooting: { type: 'docs', category: 'troubleshooting' }
  };
  return map[name] || null;
}

/** Ranked [{path,title,categoryId,score,snippet}]. */
export function searchDocuments(documents, query) {
  const q = String(query || '').trim().toLowerCase();
  if (q.length < 2) return [];
  const raw = new Set((q.match(/[a-z0-9_.-]+/g) || []).filter(w => w.length > 1));
  let needles = [...expandNeedles(q)];
  if (!needles.length) needles = [...raw];
  if (!needles.length) needles = [q];

  return describeAll(documents)
    .map(d => {
      const title = d.title.toLowerCase();
      const path = normPath(d.path).toLowerCase();
      const body = d.body.toLowerCase();
      const help = d.helpId.toLowerCase();
      const keywords = d.keywords.join(' ');
      const role = (d.roleName || '').toLowerCase();
      const roleLabel = (d.roleLabel || '').toLowerCase();
      let score = 0;
      if (title === q) score += 100;
      else if (title.includes(q)) score += 60;
      if (role === q || roleLabel === q) score += 90;
      else if (role.includes(q) || roleLabel.includes(q)) score += 50;
      if (path.includes(q.replace(/\s+/g, '-')) || path.includes(q.replace(/\s+/g, '_'))) score += 25;
      if (body.includes(q)) score += 10;
      needles.forEach(needle => {
        const weight = raw.has(needle) ? 1 : 0.4;
        if (title.includes(needle)) score += 15 * weight;
        if (role.includes(needle) || roleLabel.includes(needle)) score += 12 * weight;
        if (path.includes(needle)) score += 8 * weight;
        if (keywords.includes(needle)) score += 10 * weight;
        if (help && help.includes(needle)) score += 10 * weight;
        if (body.includes(needle)) score += 2 * weight;
      });
      return { d, score: Math.round(score * 10) / 10 };
    })
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || a.d.title.localeCompare(b.d.title))
    .map(({ d, score }) => ({
      path: d.path,
      title: d.title,
      categoryId: d.categoryId,
      roleName: d.roleName || '',
      roleLabel: d.roleLabel || '',
      score,
      snippet: matchSnippet(d.body, needles) || d.snippet
    }));
}

/** Group flat search hits by DOC_CATEGORIES order for the results panel. */
export function groupSearchResults(hits) {
  const list = Array.isArray(hits) ? hits : [];
  return DOC_CATEGORIES
    .map(category => ({
      categoryId: category.id,
      title: category.title,
      items: list.filter(h => h.categoryId === category.id)
    }))
    .filter(group => group.items.length);
}

/**
 * Resolve a Step 4 / form component id to a documentation path in the local bundle.
 * Prefers role README aliases, then title/path text match.
 */
export function findComponentDocument(documents, componentId) {
  const id = String(componentId || '').trim().toLowerCase().replace(/-/g, '_');
  if (!id) return null;
  const all = describeAll(documents).filter(d => d.categoryId === 'components');
  if (!all.length) return null;

  // The UI-oriented component guide wins over the technical role README.
  const guide = all.find(d => d.isGuide && String(d.componentId || '').toLowerCase() === (COMPONENT_GUIDE_ALIASES[id] || id));
  if (guide) {
    return { path: guide.path, title: guide.title, roleName: '', roleLabel: '', categoryId: guide.categoryId, componentId: guide.componentId };
  }

  const aliases = COMPONENT_ROLE_ALIASES[id] || [id];
  for (const alias of aliases) {
    const hit = all.find(d => (d.roleName || '').toLowerCase() === alias.toLowerCase());
    if (hit) return { path: hit.path, title: hit.title, roleName: hit.roleName, roleLabel: hit.roleLabel, categoryId: hit.categoryId };
  }
  for (const alias of aliases) {
    const needle = alias.toLowerCase();
    const hit = all.find(d =>
      (d.roleName || '').toLowerCase().includes(needle)
      || (d.title || '').toLowerCase().includes(needle.replace(/_/g, ' '))
      || normPath(d.path).toLowerCase().includes(`/${needle}/`)
    );
    if (hit) return { path: hit.path, title: hit.title, roleName: hit.roleName, roleLabel: hit.roleLabel, categoryId: hit.categoryId };
  }

  const human = id.replace(/_/g, ' ');
  const loose = all.find(d =>
    (d.title || '').toLowerCase() === human
    || (d.title || '').toLowerCase().includes(human)
  );
  if (loose) return { path: loose.path, title: loose.title, roleName: loose.roleName, roleLabel: loose.roleLabel, categoryId: loose.categoryId };
  return null;
}

/** Short autocomplete suggestions from titles/roles (local text only). */
export function suggestDocQueries(documents, query, limit = 8) {
  const q = String(query || '').trim().toLowerCase();
  if (q.length < 2) return [];
  const hits = searchDocuments(documents, q).slice(0, Math.max(1, limit));
  return hits.map(h => ({
    path: h.path,
    title: h.title,
    categoryId: h.categoryId,
    roleLabel: h.roleLabel || '',
    snippet: h.snippet || ''
  }));
}

function words(value) {
  return new Set((String(value || '').toLowerCase().match(/[a-z0-9_]+/g) || []).filter(w => w.length > 2));
}

/** Other bundled docs that share category, folder, keywords, or title words with `path`. */
export function relatedDocuments(documents, path, limit = 5) {
  const all = describeAll(documents);
  const self = all.find(d => d.path === path);
  if (!self) return [];
  const selfTitle = words(self.title);
  const selfDir = dirName(self.path);
  const selfHelp = self.helpId.split('.')[0];
  return all
    .filter(d => d.path !== self.path)
    .map(d => {
      let score = 0;
      if (d.categoryId === self.categoryId) score += 5;
      if (dirName(d.path) === selfDir) score += 3;
      if (selfHelp && d.helpId && d.helpId.split('.')[0] === selfHelp) score += 4;
      self.keywords.forEach(k => { if (d.keywords.includes(k)) score += 8; });
      words(d.title).forEach(w => { if (selfTitle.has(w)) score += 3; });
      return { d, score };
    })
    .filter(item => item.score > 5)
    .sort((a, b) => b.score - a.score || a.d.title.localeCompare(b.d.title))
    .slice(0, Math.max(0, limit))
    .map(({ d, score }) => ({
      path: d.path, title: d.title, categoryId: d.categoryId, score, snippet: d.snippet
    }));
}

// ---------------------------------------------------------------------------
// Safe markdown -> block/inline tokens. No raw HTML is ever produced: callers
// render tokens as React text nodes, and HTML comments are dropped.
// ---------------------------------------------------------------------------

export function parseDocInlines(value) {
  const input = String(value || '');
  const tokens = [];
  const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\s]+\)|(?:^|(?<=[\s(]))\*[^*\n]+\*(?=$|[\s).,;:]))/g;
  let last = 0;
  let m = pattern.exec(input);
  while (m) {
    if (m.index > last) tokens.push({ type: 'text', text: input.slice(last, m.index) });
    const t = m[0];
    if (t.startsWith('`')) tokens.push({ type: 'code', text: t.slice(1, -1) });
    else if (t.startsWith('**')) tokens.push({ type: 'strong', text: t.slice(2, -2) });
    else if (t.startsWith('[')) {
      const link = t.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      const href = link[2];
      // External links, links to another document (`page.md#section`), and links to a section of this
      // document (`#section`) are real links; the viewer opens documents inside the workspace.
      // Links to files that are not documentation (scripts, examples) stay plain text.
      tokens.push(/^(https?:\/\/|mailto:)/i.test(href) || href.startsWith('#') || /\.md(#|$)/i.test(href)
        ? { type: 'link', text: link[1], href }
        : { type: 'text', text: link[1] });
    } else tokens.push({ type: 'em', text: t.slice(1, -1) });
    last = m.index + t.length;
    m = pattern.exec(input);
  }
  if (last < input.length) tokens.push({ type: 'text', text: input.slice(last) });
  return tokens;
}

/** Table cells. `\|` is a literal pipe inside a cell (GitHub-flavoured Markdown), not a column break. */
function splitRow(line) {
  return line.trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
    .split(/(?<!\\)\|/)
    .map(c => c.trim().replace(/\\\|/g, '|'));
}

const isTableSep = line => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line) && line.includes('-');

/** Blocks: heading | paragraph | list | code | table. */
export function parseDocBlocks(markdown) {
  const { body } = parseFrontmatter(markdown);
  const lines = body.replace(/<!--[\s\S]*?-->/g, '').split('\n');
  const blocks = [];
  let para = [];
  const flush = () => {
    const text = para.join(' ').replace(/\s+/g, ' ').trim();
    para = [];
    if (text) blocks.push({ type: 'paragraph', text });
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fence = line.match(/^\s*```+\s*([\w-]*)/);
    if (fence) {
      flush();
      const code = [];
      i += 1;
      while (i < lines.length && !/^\s*```/.test(lines[i])) { code.push(lines[i]); i += 1; }
      i += 1;
      blocks.push({ type: 'code', lang: fence[1] || '', text: code.join('\n') });
      continue;
    }
    if (!line.trim()) { flush(); i += 1; continue; }
    const heading = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (heading) {
      flush();
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2] });
      i += 1;
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      flush();
      const header = splitRow(line);
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(splitRow(lines[i]));
        i += 1;
      }
      blocks.push({ type: 'table', header, rows });
      continue;
    }
    const item = line.match(/^\s*(?:([-*+])|(\d+)[.)])\s+(.+)$/);
    if (item) {
      flush();
      const ordered = !item[1];
      const items = [];
      while (i < lines.length) {
        const cur = lines[i].match(/^\s*(?:([-*+])|(\d+)[.)])\s+(.+)$/);
        if (!cur || (!cur[1]) !== ordered) break;
        items.push(cur[3].trim());
        i += 1;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { flush(); i += 1; continue; }
    para.push(line.replace(/^\s*>\s?/, '').trim());
    i += 1;
  }
  flush();
  return blocks;
}

/**
 * Resolve a link found inside a bundled document to a bundle path + section.
 * `fromPath` is the bundle path of the document containing the link.
 * Returns { kind:'doc', path, section } | { kind:'section', section } | { kind:'external', href } | null.
 * Pure — used by the Documentation workspace and by the link-integrity test.
 */
export function resolveDocLink(fromPath, href) {
  const raw = String(href || '').trim();
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw) || /^mailto:/i.test(raw)) return { kind: 'external', href: raw };
  if (raw.startsWith('#')) return { kind: 'section', section: decodeURIComponent(raw.slice(1)) };
  const hashAt = raw.indexOf('#');
  const target = hashAt >= 0 ? raw.slice(0, hashAt) : raw;
  const section = hashAt >= 0 ? decodeURIComponent(raw.slice(hashAt + 1)) : '';
  if (!/\.md$/i.test(target)) return null;
  const baseParts = normPath(fromPath).split('/');
  baseParts.pop();
  target.split('/').forEach(part => {
    if (!part || part === '.') return;
    if (part === '..') baseParts.pop();
    else baseParts.push(part);
  });
  return { kind: 'doc', path: baseParts.join('/'), section };
}

/** Heading slugs (ids) a document exposes as link targets. Mirrors prepareArticleView ids. */
export function documentSectionIds(markdown) {
  const ids = new Set();
  const counts = new Map();
  parseDocBlocks(parseFrontmatter(markdown).body).forEach(block => {
    if (block.type === 'heading') {
      const id = slugifyHeading(block.text);
      if (!id) return;
      // The viewer numbers a repeated heading -2, -3 ... (see prepareArticleView).
      const seen = (counts.get(id) || 0) + 1;
      counts.set(id, seen);
      ids.add(seen === 1 ? id : `${id}-${seen}`);
    }
  });
  return ids;
}

/**
 * Where an Assistant source or in-answer link should open in the Documentation workspace.
 * `docPath` is a bundle path; `section` is a heading id (as built by slugifyHeading).
 * Returns the openDocumentation() argument, or `{}` to open the Documentation home.
 */
export function assistantDocTarget(docPath, section = '') {
  const raw = normPath(docPath);
  if (!raw) return {};
  const cleanSection = String(section || '').replace(/^#/, '');
  if (raw.startsWith('infra.automation_development_office/') || raw.includes('/roles/')) {
    return {
      path: raw.startsWith('infra.') ? raw : `infra.automation_development_office/${raw}`,
      category: 'components',
      section: cleanSection
    };
  }
  const path = raw.startsWith('ado-preflight-ui/') ? raw : `ado-preflight-ui/${raw.replace(/^\//, '')}`;
  return { path, category: categorizeDocument(path, '') || 'getting-started', section: cleanSection };
}
