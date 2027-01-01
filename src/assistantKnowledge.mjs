// Deterministic documentation lookup. Not a language model.
// Answers come from bundled documents and structured troubleshooting entries.
import {
  buildContextualAssistantAnswer,
  isObservabilityDependencyQuestion,
  observabilitySection,
  sessionRetrievalNeedles
} from './assistantSessionContext.mjs';
import { buildRunHistoryAnswer } from './assistantRunHistory.mjs';
import { plainInline, slugifyHeading } from './docSlug.mjs';

const STOP = new Set([
  'how', 'can', 'the', 'use', 'does', 'what', 'with', 'show', 'readme', 'examples',
  'please', 'want', 'about', 'for', 'ado', 'infra', 'who', 'won', 'and', 'are',
  'any', 'you', 'me', 'my', 'is', 'to', 'of', 'in', 'on', 'an', 'or', 'do', 'get',
  'why', 'this', 'that', 'it', 'fix', 'not', 'working', 'failing', 'failed', 'does',
  'should', 'first', 'give', 'commands', 'command', 'mean', 'explain', 'terms',
  'simpler', 'verify', 'check'
]);

const SYNONYM_GROUPS = [
  ['virtualization', 'virt', 'ocp_virtualization', 'kubevirt', 'cnv', 'ocp_wait_operator', 'csv', 'ansibleunicode'],
  ['gitlab', 'saml', 'oauth2', 'git.username', 'username', 'pat', 'x-token-auth'],
  ['inventory', 'timeout', 'timed', 'request_timeout', 'organizations', 'bootstrap_controller'],
  ['vault', 'ansible_vars_enabled', 'source_vars', 'group_vars', 'decrypt', 'ado-vault', 'ado-inventory'],
  ['devspaces', 'dev spaces', 'devspace', 'dashboard', 'samples', 'sample', 'che', 'ocp_devspaces'],
  ['grafana', 'postgres', 'postgresql', 'sqlite', 'grafana_install', 'grafana_database_type'],
  ['credential', 'set-url', 'git-credentials', 'bearer', 'remote'],
  ['scm', 'source', 'control', 'bootstrap_generate_env_vars'],
  ['tarball', 'restart_pod', 'preflight', 'collection'],
  ['keycloak', 'oauth_rhbk', 'ocp_oidc_auth', 'oidc', 'realm', 'verify_ssl', 'client not found', 'confidential client'],
  ['only client', 'login events exporter', 'login-events exporter', 'install rhbk'],
  ['inherited from rhbk', 'oauth hostname', 'rhbk tab', 'realm not selected', 'grafana oidc issuer', 'leftover grafana issuer'],
  ['grafana absent', 'namespace grafana is still present', 'terminating grafana'],
  ['download json', 'download scrubbed', 'scrubbed json', 'import json', 'flush workspace', 'workflow preview'],
  ['roadmap', 'product roadmap', 'ado roadmap', 'virtualization networking', 'multus', 'nmstate', 'acm policy', 'tabled', 'gap analysis'],
  ['install aap', 'configure aap', 'install openshift', 'configure openshift', 'onboard', 'git configuration', 'git integration', 'auto-push', 'review and publish'],
  ['galaxy cache', 'galaxy_cache', 'api.json', 'dependencies map', 'failed to resolve the requested dependencies map', 'middleware_automation.keycloak'],
  [
    'git_ssl_no_verify', 'awx_task_env', 'git ls-remote', 'controller project synchronization',
    'gitlab certificate', 'github enterprise certificate', 'preflight git works but aap git fails',
    'controller-wide git tls', 'tls-001'
  ],
  [
    'galaxy_ignore_certs', 'ignore ansible galaxy ssl', 'ignore galaxy/hub tls',
    'certificate_verify_failed', 'ansible-galaxy ssl', 'private automation hub ssl', 'tls-002'
  ],
  [
    'imagepullbackoff', 'errimagepull', 'receptor detail', 'additionaltrustedca', 'insecureregistries',
    'x509: certificate signed by unknown authority', 'cri-o', 'ado-ee', 'skopeo push succeeds',
    'execution environment registry', 'tls-003'
  ],
  ['tls layers', 'independent tls', 'trust my internal automation hub certificate', 'controller git ssl'],
  ['ingress', 'ingress certificate', 'default ingress', 'update_default_ingress', 'ocp_default_ingress_cert', 'router', 'wildcard'],
  ['nfs', 'nfs csi', 'nfs-csi', 'ocp_nfs_storage', 'storage class', 'storage_class'],
  ['generate only', 'controller apply', 'simulation mode', 'apply_aap_configs', 'review and publish'],
  ['redacted', '[redacted]', 'scrubbed json', 'placeholder', 'git token', 'vault password']
];

function roleReadme(documents, role) {
  const needle = role.toLowerCase();
  return documents.find(d => d.path.toLowerCase() === `infra.automation_development_office/roles/${needle}/readme.md`)
    || documents.find(d => d.path.toLowerCase().includes(`/roles/${needle}/readme.md`));
}

function isTroubleshootingPath(docPath) {
  return /\/docs\/troubleshooting\/[a-z0-9-]+\.md$/i.test(String(docPath || '').replace(/\\/g, '/'));
}

function normalizedDocPath(docPath) {
  return String(docPath || '').replace(/\\/g, '/');
}

/** docs/components/<id>.md — one maintained page per catalog component (not the README index). */
export function isComponentGuidePath(docPath) {
  const p = normalizedDocPath(docPath);
  return /\/docs\/components\/[^/]+\.md$/i.test(p) && !/\/readme\.md$/i.test(p);
}

/**
 * Documents that describe the current Preflight Init UI: the six-step user guide,
 * the per-component pages, and the root README. All three are the same files the
 * Documentation workspace shows, so the Assistant never keeps a separate copy.
 */
function isUiGuidePath(docPath) {
  const p = normalizedDocPath(docPath);
  return /\/docs\/preflight-user-guide\//i.test(p)
    || /\/docs\/components\/[^/]+\.md$/i.test(p)
    || /^ado-preflight-ui\/README\.md$/i.test(p);
}

// Which component-page section answers which kind of question.
const COMPONENT_SECTION_INTENTS = [
  [/\b(required|mandatory|must (fill|set|enter)|need to (fill|enter|set)|what do i (fill|enter|set))\b/, 'Required fields'],
  [/\b(defaults?(?!\s+ingress)|fields?|settings?|variables?|values?)\b/, 'Field reference'],
  [/\b(options?|toggles?|checkbox(es)?)\b/, 'Options'],
  [/\b(connected|disconnected|air-?gap(ped)?|offline|mirror(ed)?|internet|registry)\b/, 'Connected and disconnected'],
  [/\b(prerequisites?|requirements?|before i|need first)\b/, 'Prerequisites'],
  [/\b(playbooks?|job templates?|roles?|workflow|what runs|which)\b/, 'What runs'],
  [/\b(what happens|when i (click|run)|run bootstrap)\b/, 'What happens on run'],
  [/\b(verify|verified|confirm|did it work|worked|validate)\b/, 'Verify'],
  [/\b(error|errors|fail|fails|failed|failing|trouble|troubleshoot|troubleshooting|problem|stuck|fix)\b/, 'Troubleshooting'],
  [/\b(status|implemented|supported|ready|not validated|under construction)\b/, 'Implementation status'],
  [/\b(what is|what does|purpose|overview|about|install|configure|set ?up)\b/, 'Purpose']
];

function componentTitle(doc) {
  const match = String(doc.text || '').match(/^#\s+(.+)$/m);
  return match ? match[1].trim().toLowerCase() : '';
}

/** True when the question names this component (page id or title), as whole words. */
function componentNamed(doc, question) {
  if (!isComponentGuidePath(doc.path)) return false;
  const stem = normalizedDocPath(doc.path).split('/').pop().replace(/\.md$/i, '').toLowerCase();
  const names = new Set([stem, stem.replace(/[_-]+/g, ' '), componentTitle(doc)].filter(name => name.length > 1));
  const q = String(question || '').toLowerCase().replace(/[_-]+/g, ' ');
  return [...names].some(name => {
    const flat = name.replace(/[_-]+/g, ' ').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z0-9])${flat}($|[^a-z0-9])`).test(q);
  });
}

const ABOUT_ASK = /\b(what (does|is)|tell me about|explain)\b/;
// "What are the fields / settings / options for X" asks for the component page, not a failure report.
const CONFIG_ASK = /\b(fields?|settings?|options?|variables?|parameters?|configuration|configure)\b/;
const ERROR_ASK = /\b(error|errors|fail|fails|failed|failing|broken|not working|cannot|can't|unable|timeout|timed out|denied|invalid|stuck|crash(ed)?)\b/;

function isUiIntentQuestion(question) {
  const q = String(question || '').toLowerCase();
  return (
    /\b(download|import|flush|toolbar|masthead|checkbox|wizard|quick action|git tools?|auto-?push)\b/.test(q)
    || /\bwhat (does|is|happens)\b/.test(q)
    || /\bdifference between\b/.test(q)
    || /\bwalk me through\b/.test(q)
    || /\bconfigure (aap|openshift|git)\b/.test(q)
    || /\binstall (aap|openshift)\b/.test(q)
    || /\bonboard\b/.test(q)
  );
}

function section(text, name) {
  const re = new RegExp(`(?:^|\\n)## ${name}\\s*\\n([\\s\\S]*?)(?=\\n## |$)`, 'i');
  const match = String(text || '').match(re);
  return match ? match[1].trim() : '';
}

function parseFrontmatter(text) {
  const fm = String(text || '').match(/^---\n([\s\S]*?)\n---/);
  const meta = {};
  if (!fm) return meta;
  fm[1].split('\n').forEach(line => {
    const match = line.match(/^([a-z_]+):\s*(.*)$/);
    if (match) meta[match[1]] = match[2].trim();
  });
  return meta;
}

/** Best ## section inside a Preflight user-guide doc for this question. */
export function pickUiGuideSection(doc, question, { fallbackPurpose = false } = {}) {
  if (!doc || !isUiGuidePath(doc.path)) return null;
  const text = String(doc.text || '');
  const q = String(question || '').toLowerCase();
  const parts = text.split(/\n## /).slice(1);
  const named = componentNamed(doc, q);
  const intentHeadings = named
    ? COMPONENT_SECTION_INTENTS.filter(([pattern]) => pattern.test(q)).map(([, heading]) => heading.toLowerCase())
    : [];
  let best = null;
  let bestScore = 0;
  parts.forEach(chunk => {
    const nl = chunk.indexOf('\n');
    const title = (nl >= 0 ? chunk.slice(0, nl) : chunk).trim();
    const body = (nl >= 0 ? chunk.slice(nl + 1) : '').trim();
    const help = body.match(/<!--\s*help-id:\s*([^\s]+)\s*-->/i);
    const hay = `${title}\n${body}`.toLowerCase();
    let score = 0;
    const titleWords = title.toLowerCase().match(/[a-z0-9]+/g) || [];
    titleWords.forEach(word => {
      // Whole-word match only — avoid "all" hitting inside "baseball".
      if (word.length > 2 && !STOP.has(word) && new RegExp(`\\b${word}\\b`, 'i').test(q)) score += 12;
    });
    if (q.includes(title.toLowerCase())) score += 40;
    // On a component page, the question's wording picks the section (first matching intent wins).
    if (named && intentHeadings.length && title.toLowerCase() === intentHeadings[0]) score += 45;
    else if (named && intentHeadings.includes(title.toLowerCase())) score += 20;
    if (help && q.includes(help[1].toLowerCase().replace(/\./g, ' '))) score += 20;
    ['download json — with secrets', 'download json — without secrets', 'download json with secrets',
      'download json without secrets', 'download scrubbed json', 'scrubbed', 'without secrets', 'with secrets',
      'download json', 'import json', 'flush', 'roadmap', 'stig', 'multus', 'acm', 'install aap', 'configure aap',
      'install openshift', 'configure openshift', 'auto-push', 'git diagnostics', 'workflow preview',
      'onboard', 'readiness', 'not validated', 'needs configuration', 'select acm', 'select grafana',
      'select rhbk', 'cert-manager', 'select gitlab']
      .forEach(phrase => {
        if (q.includes(phrase) && hay.includes(phrase)) score += 35;
      });
    // Prefer specific With/Without Secrets sections over the parent Download JSON heading.
    if (q.includes('without secrets') && title.toLowerCase().includes('without secrets')) score += 50;
    if (q.includes('with secrets') && title.toLowerCase().includes('with secrets')
      && !title.toLowerCase().includes('without')) score += 50;
    if ((q.includes('scrubbed') || q.includes('without secrets'))
      && (title.toLowerCase().includes('without secrets') || title.toLowerCase().includes('scrubbed'))) {
      score += 40;
    }
    if (score > bestScore) {
      bestScore = score;
      best = {
        doc,
        title,
        helpId: help ? help[1] : '',
        body,
        score: bestScore,
        meta: parseFrontmatter(text)
      };
    }
  });
  if (best && bestScore >= 12) return best;
  // Asked about a component by name without a section cue: lead with its Purpose.
  if (fallbackPurpose && named) {
    const purpose = parts
      .map(chunk => {
        const nl = chunk.indexOf('\n');
        return {
          title: (nl >= 0 ? chunk.slice(0, nl) : chunk).trim(),
          body: (nl >= 0 ? chunk.slice(nl + 1) : '').trim()
        };
      })
      .find(item => item.title.toLowerCase() === 'purpose');
    if (purpose) {
      return { doc, title: purpose.title, helpId: '', body: purpose.body, score: 12, meta: parseFrontmatter(text) };
    }
  }
  return null;
}

/** A source entry that carries the section to open, so a citation lands on the right heading. */
export function documentWithSection(doc, hit) {
  if (!hit) return doc;
  return { ...doc, section: slugifyHeading(hit.title), sectionTitle: hit.title };
}

const MAX_GUIDE_ANSWER = 2400;

function formatUiGuideAnswer(sectionHit) {
  const full = prose(
    sectionHit.body
      .replace(/<!--[\s\S]*?-->/g, '')
      .trim()
  );
  const clipped = full.length > MAX_GUIDE_ANSWER;
  const cleaned = clipped
    ? `${full.slice(0, MAX_GUIDE_ANSWER).replace(/\n[^\n]*$/, '').trimEnd()}\n\nThis section continues in the source below. Open it for the rest.`
    : full;
  return [
    sectionHit.title,
    cleaned,
    '',
    'This answer is from the Preflight Init documentation (the same files as the Documentation workspace), not a language model.'
  ].join('\n');
}

function prose(body) {
  return String(body || '')
    .replace(/```[a-z]*\n[\s\S]*?```/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function fences(body) {
  return [...String(body || '').matchAll(/```[a-z]*\n([\s\S]*?)```/gi)]
    .map(match => match[1].trim())
    .filter(Boolean);
}

export function parseTroubleshooting(doc) {
  if (!doc || !isTroubleshootingPath(doc.path)) return null;
  const text = String(doc.text || '');
  const fm = text.match(/^---\n([\s\S]*?)\n---/);
  const meta = {};
  if (fm) {
    fm[1].split('\n').forEach(line => {
      const match = line.match(/^([a-z_]+):\s*(.*)$/);
      if (match) meta[match[1]] = match[2].trim();
    });
  }
  const discovery = section(text, 'Discovery');
  const verification = section(text, 'Verification');
  return {
    doc,
    meta,
    problem: section(text, 'Problem'),
    symptoms: section(text, 'Symptoms'),
    cause: section(text, 'Root cause'),
    resolution: section(text, 'Resolution'),
    simpler: section(text, 'Simpler'),
    discovery,
    verification,
    commands: [
      ...fences(discovery).map(textBlock => ({ label: 'Check first', text: textBlock })),
      ...fences(verification).map(textBlock => ({ label: 'Verification', text: textBlock })),
      ...fences(section(text, 'Resolution')).map(textBlock => ({ label: 'Resolution', text: textBlock }))
    ]
  };
}

export function expandNeedles(question) {
  const q = question.toLowerCase().replace(/contoller/g, 'controller');
  const words = q.match(/[a-z0-9_'.]+/g) || [];
  const needles = new Set(words.filter(word => word.length > 2 && !STOP.has(word)));
  // A short term such as "pat" or "che" matches a whole word only. As a substring it fired inside
  // "compatibility" and "check", and pulled the GitLab and Dev Spaces entries into unrelated answers.
  const mentions = (term) => (term.length <= 3 && /^[a-z0-9]+$/.test(term)
    ? new RegExp(`(^|[^a-z0-9])${term}($|[^a-z0-9])`).test(q)
    : q.includes(term));
  SYNONYM_GROUPS.forEach(group => {
    if (group.some(mentions)) group.forEach(term => needles.add(term));
  });
  return needles;
}

function scoreDoc(doc, question, needles, sessionNeedles = new Set()) {
  const path = doc.path.toLowerCase();
  if (path.includes('/molecule/') || path.includes('/extensions/molecule/')) return 0;
  const entry = parseTroubleshooting(doc);
  const uiGuide = isUiGuidePath(path);
  const body = `${path}\n${doc.text || ''}`.toLowerCase();
  let score = 0;
  needles.forEach(needle => {
    if (body.includes(needle)) score += path.includes(needle) ? 8 : 2;
  });
  // Prefer docs for currently selected components over generic wizard guides.
  sessionNeedles.forEach((needle) => {
    if (!needle || needle.length < 3) return;
    if (path.includes(needle)) score += 45;
    else if (body.includes(needle)) score += 12;
  });
  const q = question.toLowerCase();
  const componentSpecificAsk = /ingress|nfs|cert-manager|grafana|gitlab|rhbk|storage class|bootstrap will do|current selection/.test(q);
  if (uiGuide) {
    const meta = parseFrontmatter(doc.text || '');
    const keywords = String(meta.keywords || '').toLowerCase();
    needles.forEach(needle => {
      if (keywords.includes(needle)) score += 30;
    });
    if (isUiIntentQuestion(q) && !componentSpecificAsk) score += 40;
    const sectionHit = pickUiGuideSection(doc, question);
    if (sectionHit) score += sectionHit.score;
    // The page for a component the question names beats generic wizard pages.
    // Connecting to an existing AAP is a Step 3 question, not the AAP install component.
    const connectionAsk = /\b(connect|connecting|connection|api url|token|credentials?|log ?in|oauth)\b/.test(q);
    const aapInstallPage = /\/docs\/components\/aap\.md$/i.test(path);
    if (componentNamed(doc, q) && !(connectionAsk && aapInstallPage)) {
      score += 60;
      // "What does <component> do?" wants the component guide even when a troubleshooting
      // entry or role README mentions the same component name more often.
      if (ABOUT_ASK.test(q) || CONFIG_ASK.test(q)) score += 50;
    }
    if (connectionAsk && /\/platforms\.md$/i.test(path)) score += 60;
    // A question that names a guide by its title ("the Install AAP workspace") wants that guide,
    // not the component page that shares one of its words.
    const guideTitle = String((doc.text || '').match(/^# (.+)$/m)?.[1] || '').trim().toLowerCase();
    if (!isComponentGuidePath(path) && guideTitle.length >= 8 && q.includes(guideTitle)) score += 90;
    // Roadmap pages answer roadmap questions only; they must not outrank the live component page.
    if (/\/(ado-product-roadmap|ado-roadmap-gap-analysis)\.md$/i.test(path)
      && !/\b(roadmap|phase|planned|plan|future|gap|tabled|maturity|priority)\b/.test(q)) {
      score -= 150;
    }
    // Prefer UI guide over loosely related troubleshooting for UI questions —
    // but not when the user asked about a selected component / execution plan.
    if (isUiIntentQuestion(q) && score > 0 && !componentSpecificAsk) score += 50;
    if (componentSpecificAsk && /wizard\.md|bootstrap-execution\.md|assistant\.md/.test(path)) {
      score -= 60;
    }
    return score;
  }
  if (!entry) {
    // Role READMEs matching session components.
    if (path.includes('/roles/') && path.endsWith('readme.md')) {
      sessionNeedles.forEach((needle) => {
        if (needle && path.includes(`/roles/${needle}/`)) score += 80;
      });
    }
    return score;
  }
  const keywords = String(entry.meta.keywords || '').toLowerCase();
  let extra = 0;
  needles.forEach(needle => {
    if (keywords.includes(needle)) extra += 25;
  });
  // Distinctive multi-word error phrases beat single-token overlaps (e.g. keycloak).
  [
    'failed to resolve the requested dependencies map',
    'could not satisfy the following requirements',
    'galaxy_cache',
    'galaxy cache',
    'galaxy api cache',
    'dependencies map',
    'middleware_automation.keycloak',
    'create or update keycloak client',
    'deploy minio oidc',
    'minio oidc',
    'configure hub with minio',
    'automation hub minio',
    'hub-s3-secret',
    'hub s3 secret',
    's3-endpoint',
    'object_storage_s3_secret',
    'create the s3 secret',
    'rhbk_no_log',
    'ansible no_log overrides',
    'disable no_log',
    'hardcoded no_log',
    'git_ssl_no_verify',
    'awx_task_env',
    'git ls-remote',
    'self-signed certificate in certificate chain',
    'unable to get local issuer certificate',
    'preflight can clone git but aap cannot',
    'preflight git works but aap git fails',
    'gitlab project sync self-signed',
    'gitlab project sync self-signed certificate',
    'project sync self-signed',
    'where do i configure controller git ssl',
    'galaxy_ignore_certs',
    'ignore ansible galaxy ssl certificate verification',
    'certificate_verify_failed',
    'ansible-galaxy certificate_verify_failed',
    'failed to connect to galaxy server',
    'error when finding available api versions',
    'imagepullbackoff',
    'receptor detail: error creating pod',
    'error creating pod: container failed to start',
    'x509: certificate signed by unknown authority',
    'additionaltrustedca',
    'insecureregistries',
    'skopeo pushed successfully but my aap job',
    'aap cannot pull my execution environment',
    'how do i trust my internal automation hub certificate',
    'needs object storage',
    'gitlab_install_object_storage_mode',
    'dedicated or external',
    'does not replace s3',
    'does not upgrade or downgrade an existing operator',
    'ado did not approve it',
    'gitlab operator version',
    'install operator only',
    'ado does not upgrade or migrate databases',
    'gitlab root password',
    'gitlab object storage bucket check failed',
    'missing object storage secret',
    's3 dependency failed',
    'replacing gitlab object storage',
    'replacement object storage',
    's3 migration required',
    'openshift infrastructure is not ready',
    'gitlab_install_recover_stuck_pods',
    'does not terminate tls',
    'gitaly on nfs',
    'nfs for gitaly',
    'gitlab_install_allow_unsupported_nfs',
    'gitaly storage',
    'not supported for gitaly',
    'existing gitaly volume',
    'does not contain the selected tls certificate',
    'certificate secret alone does not configure the route'
  ].forEach(phrase => {
    if (q.includes(phrase) && (keywords.includes(phrase) || body.includes(phrase))) extra += 90;
  });
  // Outweigh the generic GitLab synonyms.
  if (/envoyproxy|envoy gateway|gateway api/.test(q) && keywords.includes('envoyproxy')) extra += 300;
  if (/\bnfs\b/.test(q) && /gitaly|gitlab/.test(q) && keywords.includes('gitaly on nfs')) extra += 300;
  if (keywords.includes('gitlab database migration failed')
    && (/max_locks_per_transaction|out of shared memory|gitlab_install_(postgres_(settings|memory)|migration|ready)/.test(q)
      || (/gitlab/.test(q) && /migration|postgres\S* (tuning|settings|memory)|tun\w* (the )?(gitlab )?postgres|shared_buffers|max_connections/.test(q)
        && !/object storage|\bs3\b|bucket/.test(q)))) extra += 300;
  const symptomLines = entry.symptoms.split('\n').map(line => line.replace(/^-\s*/, '').trim()).filter(line => line.length > 12);
  const flatQ = q.replace(/[`'"]/g, '');
  symptomLines.forEach(line => {
    const snippet = line.toLowerCase().replace(/[`'"]/g, '');
    if (snippet.length > 12 && (flatQ.includes(snippet) || snippet.includes(flatQ))) extra += 80;
  });
  if (entry.meta.component && q.includes(String(entry.meta.component).toLowerCase())) extra += 40;
  // Demote troubleshooting when the user clearly asked a Preflight UI question.
  if (isUiIntentQuestion(q) && !componentSpecificAsk) extra -= 30;
  // "What does <thing> do?" is a how-it-works question, not a failure report.
  if ((ABOUT_ASK.test(q) || CONFIG_ASK.test(q)) && !ERROR_ASK.test(q)) extra -= 80;
  if (score === 0 && extra <= 0) return 0;
  return score + extra + 15;
}

function statusLine(entry) {
  const status = entry.meta.status || 'proposed';
  return `Status: ${status}. This is a documented troubleshooting entry, not a guess from a language model.`;
}

function formatEntry(entry, mode) {
  const commands = entry.commands || [];
  const sources = [entry.doc.path];
  if (mode === 'commands') {
    return {
      answer: commands.length
        ? `Commands from the documented entry for ${entry.meta.component || entry.meta.id}.\n\n${statusLine(entry)}`
        : `The troubleshooting entry for ${entry.meta.component || entry.meta.id} does not list commands.\n\n${statusLine(entry)}`,
      commands,
      sources
    };
  }
  if (mode === 'verify') {
    return {
      answer: `Verification\n${prose(entry.verification) || 'This entry does not list a verification step.'}\n\n${statusLine(entry)}`,
      commands: commands.filter(command => command.label === 'Verification'),
      sources
    };
  }
  if (mode === 'check') {
    return {
      answer: `Check first\n${prose(entry.discovery) || 'This entry does not list a discovery step.'}\n\n${statusLine(entry)}`,
      commands: commands.filter(command => command.label === 'Check first'),
      sources
    };
  }
  if (mode === 'fix') {
    return {
      answer: `Resolution\n${prose(entry.resolution) || 'This entry does not list a resolution.'}\n\n${statusLine(entry)}`,
      commands: commands.filter(command => command.label === 'Resolution'),
      sources
    };
  }
  if (mode === 'error') {
    return {
      answer: `Problem\n${entry.symptoms || entry.problem}\n\nLikely cause\n${entry.cause}\n\n${statusLine(entry)}`,
      commands: [],
      sources
    };
  }
  if (mode === 'simpler') {
    return {
      answer: `Simpler\n${entry.simpler || entry.problem}\n\n${statusLine(entry)}`,
      commands: [],
      sources
    };
  }
  if (mode === 'why') {
    return {
      answer: `Problem\n${entry.problem}\n\nLikely cause\n${entry.cause}\n\n${statusLine(entry)}`,
      commands: [],
      sources
    };
  }
  return {
    answer: [
      'Problem',
      entry.problem,
      '',
      'Likely cause',
      entry.cause,
      '',
      'Check first',
      prose(entry.discovery) || 'No discovery step is documented.',
      '',
      'Resolution',
      prose(entry.resolution),
      '',
      'Verification',
      prose(entry.verification),
      '',
      statusLine(entry)
    ].join('\n'),
    commands,
    sources
  };
}

function followIntent(question) {
  const s = question.trim().toLowerCase();
  if (/^what about\b/.test(s)) return { type: 'switch', rest: s.replace(/^what about\s+/, '').trim() };
  if (/give me the commands|\bthe commands\b/.test(s)) return { type: 'commands' };
  if (/how do i verify|verify the fix|verify it/.test(s)) return { type: 'verify' };
  if (/what should i check|check first/.test(s)) return { type: 'check' };
  if (/how do i fix|fix it/.test(s)) return { type: 'fix' };
  if (/what does this error mean|this error/.test(s)) return { type: 'error' };
  if (/simpler terms|explain that|in simpler/.test(s)) return { type: 'simpler' };
  if (/why is this failing|why is it failing/.test(s)) return { type: 'why' };
  return null;
}

function lastTopic(history) {
  for (let i = (history || []).length - 1; i >= 0; i -= 1) {
    if (history[i] && history[i].topic) return history[i].topic;
  }
  return '';
}

function entryById(documents, id) {
  return documents
    .map(parseTroubleshooting)
    .filter(Boolean)
    .find(entry => entry.meta.id === id) || null;
}

function noneAnswer() {
  return {
    kind: 'none',
    topic: '',
    answer: 'I do not have a documented answer for that in the bundled ADO docs or troubleshooting entries. I will not invent a fix. Name a role (for example infra.automation_development_office.ocp_nfs_storage) or paste the error line.',
    documents: [],
    commands: []
  };
}

export const HISTORICAL_ISSUE_LABEL = 'Historical / documented issue';

function fromEntry(entry, mode, extraDocs) {
  const formatted = formatEntry(entry, mode);
  const docs = [entry.doc, ...(extraDocs || []).filter(doc => doc.path !== entry.doc.path)];
  return {
    kind: 'documented',
    topic: entry.meta.id || '',
    answer: formatted.answer,
    documents: docs.slice(0, 3),
    commands: formatted.commands,
    // A troubleshooting entry describes a problem that was found and fixed. It is not a record of
    // a run in this session, and the panel says so.
    label: HISTORICAL_ISSUE_LABEL,
    historical: true
  };
}

// ---------------------------------------------------------------------------
// Questions that come from an open article ("Ask about this guide", "Explain this component").
// The Documentation workspace seeds the Assistant with the article's path. Those asks are
// answered from that one article. Searching on the seed text instead pulls in whatever other
// page shares words with the excerpt, which is how unrelated content ended up in answers.
// ---------------------------------------------------------------------------
const DOC_ASK_HEADER = /^Using the local documentation article "([^"\n]+)" \(([^)\n]+)\)\./;
const DOC_ASK_ARTICLE = /^([^\n]*)\nArticle: (\S+\.md)\s*$/;
const DOC_ASK_CONTEXT_LINE = /^(Using the local documentation article|Ansible role:|Article context:)/;

/** { kind, title, path, instruction } for an article-seeded ask, otherwise null. */
export function parseDocumentAsk(asked) {
  const text = String(asked || '').trim();
  const header = text.match(DOC_ASK_HEADER);
  if (header) {
    const instruction = text.split('\n').filter(line => line && !DOC_ASK_CONTEXT_LINE.test(line)).join(' ').trim();
    return { kind: 'guide', title: header[1], path: header[2], instruction };
  }
  const article = text.match(DOC_ASK_ARTICLE);
  if (article) return { kind: 'component', title: '', path: article[2], instruction: article[1].trim() };
  return null;
}

/** What the transcript shows for the user's turn: a short label, not the seed text. */
export function describeAsk(asked) {
  const ask = parseDocumentAsk(asked);
  if (!ask) return asked;
  return ask.kind === 'guide' ? `Explain “${ask.title}”` : ask.instruction;
}

/** Heading ids a document exposes (same slug rule as the Documentation viewer). */
function headingSlugs(text) {
  const ids = new Set();
  let fenced = false;
  String(text || '').split('\n').forEach(line => {
    if (/^\s*```/.test(line)) { fenced = !fenced; return; }
    const heading = !fenced && line.match(/^#{1,6}\s+(.+?)\s*#*\s*$/);
    if (heading) ids.add(slugifyHeading(plainInline(heading[1])));
  });
  return ids;
}

function docParts(doc) {
  const body = String(doc.text || '').replace(/^---\n[\s\S]*?\n---\n?/, '');
  const [intro, ...rest] = body.split(/\n## /);
  return {
    intro,
    sections: rest.map(chunk => {
      const nl = chunk.indexOf('\n');
      return { title: (nl >= 0 ? chunk.slice(0, nl) : chunk).trim(), body: (nl >= 0 ? chunk.slice(nl + 1) : '').trim() };
    })
  };
}

function answerAboutDocument(ask, docs) {
  const doc = docs.find(item => item.path === ask.path);
  if (!doc) return null;
  const { sections } = docParts(doc);
  if (!sections.length) return null;
  const overview = /^(what is it|purpose|overview|introduction)/i;
  const wantsOverview = /^explain this guide\b/i.test(ask.instruction);
  let hit = !wantsOverview && isUiGuidePath(doc.path)
    ? pickUiGuideSection(doc, ask.instruction, { fallbackPurpose: true })
    : null;
  if (!hit) {
    const chosen = sections.find(item => overview.test(item.title)) || sections[0];
    hit = { doc, title: chosen.title, helpId: '', body: chosen.body, score: 0, meta: {} };
  }
  const others = sections.map(item => item.title).filter(title => title !== hit.title).slice(0, 8);
  const body = others.length ? `${hit.body}\n\nOther sections in this article: ${others.join('; ')}.` : hit.body;
  const anchored = headingSlugs(doc.text).has(slugifyHeading(plainInline(hit.title))) ? documentWithSection(doc, hit) : doc;
  return {
    kind: 'documented',
    topic: hit.helpId || 'document',
    answer: formatUiGuideAnswer({ ...hit, body }),
    documents: [anchored],
    commands: []
  };
}

/** Ranked [{ doc, score }] for a question. Exposed so tests can assert retrieval, not just wording. */
export function rankDocuments(question, documents, sessionContext = null) {
  const needles = expandNeedles(String(question || ''));
  const sessionNeedles = sessionRetrievalNeedles(sessionContext);
  return (documents || [])
    .map(doc => ({ doc, score: scoreDoc(doc, String(question || ''), needles, sessionNeedles) }))
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score);
}

export function answerQuestion(question, documents, history, sessionContext = null) {
  const docs = Array.isArray(documents) ? documents : null;
  if (!docs) {
    return {
      kind: 'unavailable',
      topic: '',
      answer: 'The documentation bundle did not load. This is not a search miss. Rebuild and restart preflight, then ask again.',
      documents: [],
      commands: []
    };
  }
  const asked = String(question || '').trim();
  const q = asked.toLowerCase();
  if (!q) return noneAnswer();

  // An ask seeded from an open article is answered from that article only.
  const documentAsk = parseDocumentAsk(asked);
  if (documentAsk) {
    const fromArticle = answerAboutDocument(documentAsk, docs);
    if (fromArticle) return fromArticle;
  }

  // A question about an earlier run is answered from Run History, never from documentation about a
  // past defect. Zero retained runs says so.
  const runHistoryAnswer = buildRunHistoryAnswer(asked, sessionContext);
  if (runHistoryAnswer) return runHistoryAnswer;

  // Questions about the automatic ACM dependency of OpenShift Virtualization are answered
  // from the component page, with or without a live selection.
  if (isObservabilityDependencyQuestion(asked, sessionContext)) {
    const hit = observabilitySection(docs, 'ocp_virtualization');
    if (hit) {
      const acmHit = observabilitySection(docs, 'acm');
      return {
        kind: 'documented',
        topic: 'multicluster-observability',
        answer: formatUiGuideAnswer(hit),
        documents: [hit, acmHit].filter(Boolean).map(item => documentWithSection(item.doc, item)),
        commands: []
      };
    }
  }

  // Live selection + execution plan first — never confuse with generic Step 6 docs.
  const contextual = buildContextualAssistantAnswer(asked, sessionContext, docs);
  if (contextual) return contextual;

  const intent = followIntent(asked);
  if (intent && intent.type === 'switch') {
    const switched = answerQuestion(intent.rest, docs, []);
    return switched.topic ? switched : { ...switched, topic: switched.topic || '' };
  }
  if (intent) {
    const topic = lastTopic(history);
    const entry = topic ? entryById(docs, topic) : null;
    if (!entry) {
      return {
        kind: 'follow-up',
        topic: topic || '',
        followUp: 'Which component or error should I use? For example ocp_wait_operator, GitLab username, or the inventory timeout.',
        answer: 'I need the previous topic before I can answer that follow-up. I will not guess a component.',
        documents: [],
        commands: []
      };
    }
    return fromEntry(entry, intent.type);
  }

  const requested = q.match(/infra\.(?:ado|automation_development_office)\.([a-z0-9_]+)/)?.[1];
  const alias = { install_keycloak: 'install_rhbk', install_keyclaok: 'install_rhbk' };
  if (requested) {
    const role = alias[requested] || requested;
    const doc = roleReadme(docs, role);
    if (!doc) {
      return {
        kind: 'none',
        topic: '',
        answer: `I cannot find infra.automation_development_office.${requested} in the bundled READMEs. No usage example can be verified for that name.`,
        documents: [],
        commands: []
      };
    }
    const entry = docs.map(parseTroubleshooting).filter(Boolean)
      .find(item => String(item.meta.component || '').endsWith(role));
    return {
      kind: 'documented',
      topic: entry?.meta.id || role,
      answer: requested !== role
        ? `There is no infra.automation_development_office.${requested} role in this bundle. The documented Red Hat Build of Keycloak role is infra.automation_development_office.${role}. Open its README for the variables and examples.`
        : `Here is the bundled README for infra.automation_development_office.${role}. Open the source for its variables and examples. I am not inventing steps beyond that file.`,
      documents: entry ? [doc, entry.doc] : [doc],
      commands: []
    };
  }

  if (/previously generated configuration|stale playbook retry|without aap retry|run selected playbooks again.{0,80}(previously generated|stale|changed)|tls checkbox changed after failed|openshift token replaced.{0,40}(retry|playbook)/.test(q)) {
    const entry = entryById(docs, 'without-aap-stale-playbook-retry');
    if (entry) return fromEntry(entry, 'full');
  }
  if (/not using aap|without aap|no[- ]aap|without ansible automation|local playbooks|run playbooks in (the )?pod|walk me through.*(not using|without) aap|show me how to use without aap|show me how to use not using aap/.test(q)) {
    return {
      kind: 'guide',
      guide: 'local',
      topic: 'not-using-aap',
      answer: 'Let’s walk through Not using AAP: generate the playbook repo in this pod, then run the generated playbooks here (no Controller). Use “Show me” to jump to each form section. After Bootstrap, use each playbook’s Options (state / channel / -e) and Preview ? for a step-through explain.',
      documents: [],
      commands: []
    };
  }
  if (/playbook options|per[- ]playbook|common extra vars|step options|freeform -e/.test(q)) {
    return {
      kind: 'guide',
      guide: 'local',
      topic: 'not-using-aap',
      answer: 'Common extra vars sets state=present|absent for every selected playbook. Each step’s Options overrides state for that playbook only, and can set typed fields (ACM/Virt channel, Virt KubeSecondaryDNS) plus freeform -e. Preview commands, then click ? for a step-through explain.',
      documents: [],
      commands: []
    };
  }
  if (/fleet management|all clusters|acm console|(acm|mce|fleet).*console plug-?in|console plug-?in.*(acm|mce|fleet)|multiclusterhub.*(ui|console)|why.*(acm|fleet).*(not|missing|show)/.test(q)) {
    const doc = roleReadme(docs, 'ocp_acm');
    return {
      kind: 'documented',
      topic: 'ocp_acm',
      answer: 'ACM needs MultiClusterHub Running plus Console plug-ins acm and mce for Fleet Management. infra.automation_development_office.ocp_acm waits for Running and enables those plug-ins by default. If install finds MultiClusterHub Uninstalling from a prior delete, present finishes that hub cleanup first (ocp_acm_heal_stuck_uninstall) and does not remove the operator, then installs. Refresh the console and open Fleet Management (or All Clusters).',
      documents: doc ? [doc] : [],
      commands: []
    };
  }
  // NFS and default-ingress questions are answered from the current component pages,
  // so the wording always matches the form (no copy of the text lives here).
  const grounded = [
    {
      pattern: /nfs[_\s-]?csi|csi[_\s-]?driver[_\s-]?nfs|nfs[_\s-]?storage|synology[_\s-]?nfs|ocp_nfs_storage|install.*nfs|nfs.*storage\s*class|storage\s*class.*nfs/,
      page: 'storage_class',
      role: 'ocp_nfs_storage'
    },
    {
      pattern: /default ingress|ingress certificate|update_default_ingress|ocp_default_ingress_cert|router wildcard|wildcard cert/,
      page: 'update_default_ingress',
      role: 'ocp_default_ingress_cert'
    }
  ];
  for (const item of grounded) {
    if (!item.pattern.test(q)) continue;
    // Gitaly rejecting NFS has its own troubleshooting entry.
    if (item.role === 'ocp_nfs_storage' && q.includes('gitaly')) continue;
    const page = docs.find(doc => isComponentGuidePath(doc.path) && doc.path.toLowerCase().endsWith(`/docs/components/${item.page}.md`));
    const hit = page ? pickUiGuideSection(page, `${item.page.replace(/_/g, ' ')} ${asked}`, { fallbackPurpose: true }) : null;
    if (!hit) continue;
    const readme = roleReadme(docs, item.role);
    return {
      kind: 'documented',
      topic: item.role,
      answer: formatUiGuideAnswer(hit),
      documents: [documentWithSection(page, hit), ...(readme ? [readme] : [])],
      commands: []
    };
  }
  // Walkthrough only when the user asks to be guided — not for "what does / difference" explainers.
  if (
    /\baap\b|automation platform/.test(q)
    && /install|deploy|set ?up/.test(q)
    && !/\brhel\b|standalone|remove|delete|without|not using/.test(q)
    && !/\bwhat (does|is)\b|\bdifference\b|\brun\?|\bexplain\b/.test(q)
  ) {
    return {
      kind: 'guide',
      guide: 'aap',
      topic: 'install-aap',
      answer: 'Let’s walk through installing a new AAP instance on OpenShift. Use “Show me” to follow the existing form.',
      documents: [],
      commands: []
    };
  }

  if (/^(why is this( not working)?|what broke|why is this failing)\b/.test(q) && !lastTopic(history)) {
    return {
      kind: 'follow-up',
      topic: '',
      followUp: 'Which component is failing, or paste the error line? For example virtualization, GitLab username, or inventory timeout.',
      answer: 'I need a component or an error line before I can match a documented issue. I will not pick a cause from a vague question.',
      documents: [],
      commands: []
    };
  }

  const needles = expandNeedles(asked);
  const sessionNeedles = sessionRetrievalNeedles(sessionContext);
  const ranked = docs
    .map(doc => ({ doc, score: scoreDoc(doc, asked, needles, sessionNeedles) }))
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score);
  if (!ranked.length || ranked[0].score < 10) return noneAnswer();

  const topDoc = ranked[0].doc;
  if (isUiGuidePath(topDoc.path)) {
    const sectionHit = pickUiGuideSection(topDoc, asked, { fallbackPurpose: true });
    if (sectionHit) {
      return {
        kind: 'documented',
        topic: sectionHit.helpId || (isComponentGuidePath(topDoc.path) ? 'component-guide' : 'preflight-user-guide'),
        answer: formatUiGuideAnswer(sectionHit),
        documents: [
          documentWithSection(topDoc, sectionHit),
          ...ranked.slice(1, 3).map(item => item.doc)
        ],
        commands: []
      };
    }
  }

  const topEntry = parseTroubleshooting(topDoc);
  if (topEntry && ranked[0].score >= 20) {
    const extras = ranked.slice(1, 3).map(item => item.doc).filter(doc => !isTroubleshootingPath(doc.path));
    return fromEntry(topEntry, 'full', extras);
  }

  const picked = ranked.slice(0, 3).map(item => item.doc);
  return {
    kind: 'documented',
    topic: '',
    answer: 'These bundled documents match your question. Open a source for the exact instructions. I am not adding steps that are not in those files.',
    documents: picked,
    commands: []
  };
}
