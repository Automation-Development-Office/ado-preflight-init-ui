/**
 * Git Review & Publish — publication candidate logic.
 * Additive by default; never treats Cursor staging dirs as a source of truth.
 * Secrets are hard-blocked; encrypted vaults are flagged for separate review.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const SECRET_BASENAME_PATTERNS = [
  /^\.vault_pass$/,
  /^\.vault_pass\./,
  /^ado-extra-vars\.json$/,
  /^\.ado-generation-artifact\.json$/,
  /^ado-preflight-.+\.json$/ // plaintext only; .json.vault.yml allowed
];

const SECRET_PATH_FRAGMENTS = [
  '/.vault_pass',
  '/ado-extra-vars.json',
  '/.ado-generation-artifact.json'
];

const PRIVATE_KEY_RE = /BEGIN (?:RSA |OPENSSH |EC |DSA )?PRIVATE KEY/;
const TOKENISH_LITERAL_RE = /\b(glpat-|ghp_|gho_|github_pat_|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+)/;

/** Paths Preflight may publish when generating ADO automation. */
const PUBLISHABLE_PREFIXES = [
  'playbooks/',
  'configs/job_templates/',
  'configs/workflows/',
  'configs/controller/',
  'group_vars/',
  'dashboards/',
  'files/',
  'collections/',
  'roles/'
];

const PUBLISHABLE_BASENAMES = new Set([
  'run-ado-scaffolding.yml',
  '00-controller-bootstrap.yml',
  'ansible.cfg',
  'inventory',
  'collections/requirements.yml',
  'component-run-plan.json',
  '.component-catalog.json',
  '.gitignore'
]);

function normalizeRel(rel) {
  return String(rel || '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function isPlaintextPreflightJson(rel) {
  const base = path.posix.basename(normalizeRel(rel));
  return /^ado-preflight-.+\.json$/.test(base) && !base.endsWith('.json.vault.yml');
}

function isHardBlockedSecretPath(rel) {
  const n = normalizeRel(rel);
  const base = path.posix.basename(n);
  if (base.endsWith('.json.vault.yml')) return false;
  if (SECRET_BASENAME_PATTERNS.some((re) => re.test(base))) return true;
  if (SECRET_PATH_FRAGMENTS.some((frag) => n.endsWith(frag) || n.includes(`${frag}/`))) return true;
  if (isPlaintextPreflightJson(n)) return true;
  return false;
}

function isEncryptedVaultContent(text) {
  return String(text || '').startsWith('$ANSIBLE_VAULT;');
}

function looksLikePublishablePath(rel) {
  const n = normalizeRel(rel);
  if (!n || n.startsWith('.git/')) return false;
  if (PUBLISHABLE_BASENAMES.has(n)) return true;
  return PUBLISHABLE_PREFIXES.some((p) => n.startsWith(p));
}

function scanFileForSecrets(rel, content) {
  const n = normalizeRel(rel);
  const findings = [];
  if (isHardBlockedSecretPath(n)) {
    findings.push({
      path: n,
      severity: 'block',
      reason: 'Temporary or sensitive Preflight working file — never publish'
    });
    return findings;
  }
  const text = String(content || '');
  if (isEncryptedVaultContent(text)) {
    findings.push({
      path: n,
      severity: 'review',
      reason: 'Ansible Vault encrypted — allowed only after explicit review (encryption ≠ approval)'
    });
    return findings;
  }
  if (PRIVATE_KEY_RE.test(text)) {
    findings.push({
      path: n,
      severity: 'block',
      reason: 'Contains a private key block'
    });
  }
  if (TOKENISH_LITERAL_RE.test(text) && !n.includes('vault_')) {
    findings.push({
      path: n,
      severity: 'block',
      reason: 'Looks like a live token or credential literal'
    });
  }
  return findings;
}

function walkFiles(root, { maxEntries = 5000 } = {}) {
  const out = [];
  if (!root || !fs.existsSync(root)) return out;
  const stack = [root];
  while (stack.length && out.length < maxEntries) {
    const current = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === '.ansible') continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        out.push(normalizeRel(path.relative(root, full)));
      }
    }
  }
  return out.sort();
}

function readText(repoDir, rel, maxBytes = 512 * 1024) {
  const full = path.join(repoDir, rel);
  try {
    const buf = fs.readFileSync(full);
    if (buf.length > maxBytes) {
      return buf.subarray(0, maxBytes).toString('utf8');
    }
    return buf.toString('utf8');
  } catch {
    return '';
  }
}

function runGit(args, cwd, env = {}) {
  return execFileSync('git', args, {
    cwd,
    env: { ...process.env, ...env, GIT_TERMINAL_PROMPT: '0' },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 8 * 1024 * 1024
  }).trim();
}

function listRemoteTree(repoDir, ref) {
  try {
    const out = runGit(['ls-tree', '-r', '--name-only', ref], repoDir);
    return out ? out.split('\n').map(normalizeRel).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function fileContentAt(repoDir, ref, rel) {
  try {
    return runGit(['show', `${ref}:${rel}`], repoDir);
  } catch {
    return null;
  }
}

/**
 * Build an additive publication candidate from Preflight's generated repo.
 * Compares local working tree to a base ref (usually origin/<branch> or HEAD).
 */
function buildPublicationCandidate({
  repoDir,
  baseRef = 'HEAD',
  remoteUrl = '',
  branch = '',
  mode = 'additive',
  selectedPaths = null
} = {}) {
  const warnings = [];
  const errors = [];
  if (!repoDir || !fs.existsSync(repoDir)) {
    return {
      ok: false,
      error: 'No generated repository found. Run Bootstrap or Simulation first so Preflight creates the publication candidate.',
      candidate: null
    };
  }
  if (!fs.existsSync(path.join(repoDir, '.git'))) {
    return {
      ok: false,
      error: 'Generated workspace is not a Git repository. Re-run generation through Preflight.',
      candidate: null
    };
  }

  let resolvedBase = baseRef;
  try {
    runGit(['rev-parse', '--verify', baseRef], repoDir);
  } catch {
    try {
      resolvedBase = runGit(['rev-parse', 'HEAD'], repoDir);
      warnings.push(`Base ref ${baseRef} unavailable; comparing against HEAD instead.`);
    } catch (err) {
      return {
        ok: false,
        error: `Cannot resolve Git base revision: ${err.message}`,
        candidate: null
      };
    }
  }

  const remoteFiles = new Set(listRemoteTree(repoDir, resolvedBase).filter(looksLikePublishablePath));
  const localAll = walkFiles(repoDir);
  const localPublishable = localAll.filter(looksLikePublishablePath);
  const localSet = new Set(localPublishable);

  const added = [];
  const modified = [];
  const unchanged = [];
  const excluded = [];
  const blocked = [];
  const vaultReview = [];
  const secretFindings = [];

  for (const rel of localAll) {
    if (isHardBlockedSecretPath(rel)) {
      const finding = {
        path: rel,
        severity: 'block',
        reason: 'Temporary or sensitive Preflight working file — never publish'
      };
      secretFindings.push(finding);
      excluded.push({ path: rel, reason: finding.reason, category: 'secret' });
      blocked.push(rel);
      continue;
    }
  }

  for (const rel of localPublishable) {
    if (blocked.includes(rel)) continue;
    const content = readText(repoDir, rel);
    const findings = scanFileForSecrets(rel, content);
    findings.forEach((f) => secretFindings.push(f));
    if (findings.some((f) => f.severity === 'block')) {
      excluded.push({
        path: rel,
        reason: findings.find((f) => f.severity === 'block').reason,
        category: 'secret'
      });
      blocked.push(rel);
      continue;
    }
    if (findings.some((f) => f.severity === 'review')) {
      vaultReview.push(rel);
    }

    const onRemote = remoteFiles.has(rel);
    if (!onRemote) {
      added.push(rel);
      continue;
    }
    const remoteContent = fileContentAt(repoDir, resolvedBase, rel);
    if (remoteContent === null) {
      added.push(rel);
      continue;
    }
    if (remoteContent === content) {
      unchanged.push(rel);
    } else {
      modified.push(rel);
    }
  }

  // Additive mode: do not propose deleting unrelated remote automation.
  const deleted = [];
  if (mode === 'replace_all') {
    for (const rel of remoteFiles) {
      if (!localSet.has(rel) && !isHardBlockedSecretPath(rel)) {
        deleted.push(rel);
      }
    }
    warnings.push(
      'Replace-all mode proposes deleting remote files missing from the local candidate. Confirm each deletion before publish.'
    );
  } else {
    const skippedDeletes = [...remoteFiles].filter((rel) => !localSet.has(rel)).slice(0, 20);
    if (skippedDeletes.length) {
      warnings.push(
        `Additive publish preserves ${[...remoteFiles].filter((r) => !localSet.has(r)).length} existing remote file(s) not in this generation (for example Grafana/OpenShift automation).`
      );
    }
  }

  const conflicts = modified.map((rel) => ({
    path: rel,
    kind: 'modify',
    message: 'Remote already has this file with different content. Publishing will overwrite it.'
  }));

  // Additive default: select new files only. Modifications stay visible but
  // require explicit selection + overwrite acknowledgement before publish.
  const defaultSelected = new Set(
    added.filter((rel) => !blocked.includes(rel) && !vaultReview.includes(rel))
  );
  if (modified.length) {
    warnings.push(
      `${modified.length} existing remote file(s) differ locally. They are not selected by default — review and acknowledge overwrites before publishing them.`
    );
  }
  // Vault-encrypted files require explicit opt-in.
  vaultReview.forEach((rel) => {
    if (![...added, ...modified].includes(rel)) return;
    warnings.push(`Encrypted vault needs explicit selection: ${rel}`);
  });

  let selected = selectedPaths
    ? selectedPaths.map(normalizeRel).filter((rel) => {
      const allowed = new Set([...added, ...modified, ...vaultReview]);
      return allowed.has(rel) && !blocked.includes(rel);
    })
    : [...defaultSelected];

  // Never allow blocked secrets into selection.
  selected = selected.filter((rel) => !blocked.includes(rel) && !isHardBlockedSecretPath(rel));

  const unsafeSelected = selected.filter((rel) => blocked.includes(rel) || isHardBlockedSecretPath(rel));
  if (unsafeSelected.length) {
    errors.push(`Blocked secret paths cannot be published: ${unsafeSelected.join(', ')}`);
  }

  let baseRevision = '';
  try {
    baseRevision = runGit(['rev-parse', resolvedBase], repoDir);
  } catch {
    baseRevision = '';
  }

  const candidate = {
    id: `pub-${Date.now()}`,
    createdAt: new Date().toISOString(),
    repoDir,
    remoteUrl: String(remoteUrl || ''),
    branch: String(branch || ''),
    baseRef: resolvedBase,
    baseRevision,
    mode: mode === 'replace_all' ? 'replace_all' : 'additive',
    summary: {
      added: added.length,
      modified: modified.length,
      deleted: deleted.length,
      excluded: excluded.length,
      vaultReview: vaultReview.length,
      selected: selected.length,
      conflicts: conflicts.length
    },
    added,
    modified,
    deleted,
    unchanged,
    excluded,
    vaultReview,
    blocked,
    conflicts,
    secretFindings,
    selected,
    warnings,
    errors,
    plainEnglish: buildPlainEnglishSummary({
      remoteUrl,
      branch,
      added,
      modified,
      deleted,
      excluded,
      vaultReview,
      mode
    })
  };

  return {
    ok: errors.length === 0,
    error: errors[0] || null,
    candidate
  };
}

function buildPlainEnglishSummary({
  remoteUrl,
  branch,
  added,
  modified,
  deleted,
  excluded,
  vaultReview,
  mode
}) {
  const lines = [
    `Destination: ${remoteUrl || '(repository not set)'} on branch ${branch || '(branch not set)'}.`,
    mode === 'replace_all'
      ? 'Mode: replace-all (can delete remote files).'
      : 'Mode: additive (keeps existing unrelated automation).',
    `Will add ${added.length} file(s).`,
    `Will update ${modified.length} existing file(s).`,
    deleted.length
      ? `Will delete ${deleted.length} remote file(s) — confirm each one.`
      : 'Will not delete existing remote automation.',
    excluded.length
      ? `Excluding ${excluded.length} temporary/sensitive file(s) from publication.`
      : 'No temporary/sensitive working files selected.',
    vaultReview.length
      ? `${vaultReview.length} encrypted vault file(s) need your explicit review before publish.`
      : 'No encrypted vault files awaiting extra review.'
  ];
  return lines.join(' ');
}

/**
 * Validate a publish request against a candidate. Blocks secrets and unapproved deletes.
 */
function validatePublishRequest(candidate, {
  selectedPaths = null,
  allowDeletes = false,
  acknowledgeVaultPaths = [],
  acknowledgeOverwritePaths = []
} = {}) {
  if (!candidate) {
    return { ok: false, error: 'No publication candidate. Generate automation, then Review & Publish.' };
  }
  const selected = (selectedPaths || candidate.selected || []).map(normalizeRel);
  const ackVault = new Set((acknowledgeVaultPaths || []).map(normalizeRel));
  const ackOverwrite = new Set((acknowledgeOverwritePaths || []).map(normalizeRel));
  const blocked = new Set(candidate.blocked || []);
  const vaultReview = new Set(candidate.vaultReview || []);
  const modified = new Set(candidate.modified || []);
  const deleted = new Set(candidate.deleted || []);

  for (const rel of selected) {
    if (isHardBlockedSecretPath(rel) || blocked.has(rel)) {
      return {
        ok: false,
        error: `Refusing to publish blocked secret or temporary file: ${rel}`,
        fix: 'Leave temporary Preflight files excluded. They cannot be published.'
      };
    }
    if (vaultReview.has(rel) && !ackVault.has(rel)) {
      return {
        ok: false,
        error: `Encrypted vault not acknowledged: ${rel}`,
        fix: 'Open Advanced details, review the vault file, and explicitly include it.'
      };
    }
    if (modified.has(rel) && !ackOverwrite.has(rel)) {
      return {
        ok: false,
        error: `Overwrite not confirmed: ${rel}`,
        fix: 'Confirm overwrites for files that already exist on the remote branch.'
      };
    }
  }

  const deletes = (candidate.deleted || []).filter((rel) => selected.includes(rel) || allowDeletes);
  if (deletes.length && !allowDeletes) {
    return {
      ok: false,
      error: 'Deletes are blocked in additive publish.',
      fix: 'Keep additive mode, or explicitly allow deletions after reviewing each path.'
    };
  }
  if (candidate.mode === 'replace_all' && (candidate.deleted || []).length && !allowDeletes) {
    return {
      ok: false,
      error: 'Replace-all candidate includes deletions that were not approved.',
      fix: 'Confirm deletions or switch back to additive publish.'
    };
  }

  // Only publish paths that are part of the candidate change set.
  const allowed = new Set([
    ...(candidate.added || []),
    ...(candidate.modified || []),
    ...(allowDeletes ? (candidate.deleted || []) : [])
  ]);
  const unknown = selected.filter((rel) => !allowed.has(rel));
  if (unknown.length) {
    return {
      ok: false,
      error: `Selected paths are not part of this candidate: ${unknown.slice(0, 5).join(', ')}`,
      fix: 'Refresh the Review & Publish candidate from Preflight generation.'
    };
  }

  if (!selected.length) {
    return {
      ok: false,
      error: 'No files selected for publication.',
      fix: 'Select at least one generated playbook or job template to publish.'
    };
  }

  return {
    ok: true,
    error: null,
    selected,
    deletes: allowDeletes ? [...deleted].filter((rel) => selected.includes(rel)) : []
  };
}

/**
 * Contoller playbook readiness from JT seeds + Contoller playbook list.
 */
function assessControllerPlaybookReadiness({
  repoDir,
  controllerPlaybooks = [],
  jobTemplateDir = null
} = {}) {
  const jtDir = jobTemplateDir || path.join(repoDir || '', 'configs', 'job_templates');
  const required = [];
  if (jtDir && fs.existsSync(jtDir)) {
    for (const name of fs.readdirSync(jtDir)) {
      if (!name.endsWith('.jt.yml') && !name.endsWith('.yml')) continue;
      const text = fs.readFileSync(path.join(jtDir, name), 'utf8');
      const matches = text.match(/^\s*playbook:\s*(.+)\s*$/gm) || [];
      matches.forEach((line) => {
        const pb = line.replace(/^\s*playbook:\s*/, '').trim().replace(/^['"]|['"]$/g, '');
        if (pb) required.push(pb);
      });
    }
  }
  const unique = [...new Set(required)];
  const onController = new Set((controllerPlaybooks || []).map(normalizeRel));
  const missingOnController = unique.filter((pb) => !onController.has(pb));
  const missingLocally = unique.filter((pb) => repoDir && !fs.existsSync(path.join(repoDir, pb)));

  return {
    requiredPlaybooks: unique,
    missingOnController,
    missingLocally,
    ready: missingOnController.length === 0 && missingLocally.length === 0,
    message: missingOnController.length
      ? `Controller does not yet list ${missingOnController.length} required playbook(s). Publish to Git, sync the Controller project, then re-check.`
      : 'Required playbooks are visible to Controller (or no job templates were found).'
  };
}

function compareControllerScm({
  formGitUrl = '',
  formBranch = '',
  controllerScmUrl = '',
  controllerScmBranch = ''
} = {}) {
  const norm = (u) => String(u || '').trim().replace(/\.git$/i, '').replace(/\/$/, '').toLowerCase();
  const urlMatch = !controllerScmUrl || !formGitUrl || norm(formGitUrl) === norm(controllerScmUrl);
  const branchMatch = !controllerScmBranch
    || !formBranch
    || String(formBranch).trim() === String(controllerScmBranch).trim();
  return {
    urlMatch,
    branchMatch,
    match: urlMatch && branchMatch,
    formGitUrl,
    formBranch,
    controllerScmUrl,
    controllerScmBranch,
    message: urlMatch && branchMatch
      ? 'Controller project SCM matches the Preflight Git destination.'
      : 'Controller project SCM does not match the Preflight publish destination. Fix Git Configuration or the Controller project before publishing playbooks for job templates.'
  };
}

module.exports = {
  SECRET_BASENAME_PATTERNS,
  isHardBlockedSecretPath,
  isEncryptedVaultContent,
  looksLikePublishablePath,
  scanFileForSecrets,
  walkFiles,
  buildPublicationCandidate,
  buildPlainEnglishSummary,
  validatePublishRequest,
  assessControllerPlaybookReadiness,
  compareControllerScm,
  runGit,
  listRemoteTree
};
