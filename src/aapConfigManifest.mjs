/**
 * Artifact-scoped Contoller (AAP) configuration selection for Apply.
 *
 * Apply must never fileglob every YAML under configs/ just because leftover
 * files from other environments/components share the bootstrap workspace.
 * Selection is driven by the approved generation artifact manifest:
 * organization + environment + selected components / component-run-plan.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function norm(value) {
  return String(value || '').trim();
}

function fileSha256(absPath) {
  return crypto.createHash('sha256').update(fs.readFileSync(absPath)).digest('hex');
}

function walkYamlFiles(absDir, relBase, out) {
  if (!fs.existsSync(absDir)) return;
  const st = fs.statSync(absDir);
  if (st.isFile()) {
    if (/\.ya?ml$/i.test(relBase)) out.push(relBase.replace(/\\/g, '/'));
    return;
  }
  if (!st.isDirectory()) return;
  for (const name of fs.readdirSync(absDir).sort()) {
    if (name === '.' || name === '..') continue;
    walkYamlFiles(
      path.join(absDir, name),
      relBase ? `${relBase}/${name}` : name,
      out
    );
  }
}

/** All Contoller config YAML paths under configs/ (repo-relative). */
export function listAapConfigPaths(repoDir) {
  const configsRoot = path.join(repoDir, 'configs');
  const out = [];
  walkYamlFiles(configsRoot, 'configs', out);
  return out.sort();
}

/**
 * Extract organization values declared in Contoller YAML without a YAML parser.
 * Matches `organization: NAME` and `lookup_organization: NAME`.
 */
export function extractOrganizations(text) {
  const orgs = new Set();
  const re = /^\s*(?:lookup_)?organization:\s*["']?([^"'#\n]+?)["']?\s*(?:#.*)?$/gm;
  let match = re.exec(text);
  while (match) {
    const value = norm(match[1]);
    if (value && value !== 'null' && value !== '~' && value !== 'None') {
      orgs.add(value);
    }
    match = re.exec(text);
  }
  return [...orgs].sort();
}

/** Extract playbook: paths from JT YAML. */
export function extractPlaybooks(text) {
  const plays = new Set();
  const re = /^\s*playbook:\s*["']?([^"'#\n]+?)["']?\s*(?:#.*)?$/gm;
  let match = re.exec(text);
  while (match) {
    const value = norm(match[1]).replace(/\\/g, '/');
    if (value) plays.add(value);
    match = re.exec(text);
  }
  return [...plays].sort();
}

/**
 * Extract object names from Contoller list YAML.
 * Handles both `- name:` and nested `name:` keys under list items
 * (common when `description:` precedes `name:`).
 * Skips empty placeholders and survey_spec titles (not Contoller API objects).
 */
export function extractObjectNames(text) {
  const names = [];
  // Ignore survey blocks — their `name:` keys are UI labels, not Contoller objects.
  const withoutSurveys = String(text || '').replace(
    /^[ \t]*survey_spec:[\s\S]*?(?=^[ \t]*[a-zA-Z_][a-zA-Z0-9_]*:|\Z)/gm,
    ''
  );
  const re = /^\s*(?:-\s+)?name:\s*(?:(["'])(.*?)\1|([^"'#\n]+?))\s*(?:#.*)?$/gm;
  let match = re.exec(withoutSurveys);
  while (match) {
    const value = norm(match[2] || match[3]);
    if (
      value
      && value !== 'null'
      && value !== '~'
      && value !== 'None'
      && value !== '|'
      && value !== '>'
      && value !== '""'
      && value !== "''"
      && !/ survey$/i.test(value)
    ) {
      names.push(value);
    }
    match = re.exec(withoutSurveys);
  }
  return names;
}

/** Extract unified_job_template references from workflow YAML. */
export function extractUnifiedJobTemplates(text) {
  const names = new Set();
  const re = /^\s*unified_job_template:\s*["']?(.+?)["']?\s*(?:#.*)?$/gm;
  let match = re.exec(text);
  while (match) {
    const value = norm(match[1]);
    if (value) names.add(value);
    match = re.exec(text);
  }
  return [...names].sort();
}

export function readComponentRunPlan(repoDir) {
  const planPath = path.join(repoDir, 'component-run-plan.json');
  if (!fs.existsSync(planPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(planPath, 'utf8'));
  } catch {
    return null;
  }
}

export function selectedPlaybooksFromPlan(plan) {
  if (!plan || !Array.isArray(plan.steps)) return [];
  return plan.steps
    .filter((step) => step && step.available !== false)
    .map((step) => norm(step.playbook || step.id).replace(/\\/g, '/'))
    .filter(Boolean);
}

function classifyConfigPath(rel) {
  const p = rel.replace(/\\/g, '/');
  if (p.startsWith('configs/job_templates/') && p.endsWith('.jt.yml')) {
    return 'job_template';
  }
  if (p.startsWith('configs/workflows/') && (p.endsWith('.wf.yml') || p.endsWith('.yml'))) {
    return 'workflow';
  }
  if (p.includes('/inventories') || p.endsWith('controller_inventories.yml')) {
    return 'inventory';
  }
  if (p.includes('/credentials') || p.endsWith('controller_credentials.yml')) {
    return 'credential';
  }
  if (p.includes('/projects') || p.endsWith('controller_projects.yml')) {
    return 'project';
  }
  if (p.includes('/organizations') || p.endsWith('controller_organizations.yml')) {
    return 'organization';
  }
  if (p.includes('/hosts') || p.endsWith('controller_hosts.yml')) {
    return 'host';
  }
  if (p.includes('/execution_environments') || p.endsWith('controller_execution_environments.yml')) {
    return 'execution_environment';
  }
  if (p.includes('/labels')) return 'label';
  if (p.startsWith('configs/controller/') || /^configs\/controller_[^/]+\.ya?ml$/i.test(p)) {
    return 'controller_shared';
  }
  return 'other';
}

function organizationsCompatible(fileOrgs, targetOrg) {
  if (!targetOrg) return { ok: true, reason: '' };
  if (!fileOrgs.length) return { ok: true, reason: '' };
  const foreign = fileOrgs.filter((org) => org !== targetOrg);
  if (foreign.length) {
    return {
      ok: false,
      reason: `organization mismatch (file=${fileOrgs.join(',')}; artifact=${targetOrg})`
    };
  }
  return { ok: true, reason: '' };
}

/**
 * Decide whether a configs/ file belongs to this generation artifact.
 * Never hard-codes environment or component product names — uses organization,
 * component-run-plan playbooks, and workflow→JT references.
 */
export function decideConfigInclusion(rel, text, {
  organization = '',
  plannedPlaybooks = [],
  includedJobTemplateNames = null
} = {}) {
  const kind = classifyConfigPath(rel);
  const orgs = extractOrganizations(text);
  const orgCheck = organizationsCompatible(orgs, organization);
  if (!orgCheck.ok) {
    return { include: false, kind, organizations: orgs, reason: orgCheck.reason };
  }

  if (kind === 'job_template') {
    const playbooks = extractPlaybooks(text);
    if (plannedPlaybooks.length) {
      const hit = playbooks.some((pb) => plannedPlaybooks.includes(pb));
      if (!hit) {
        return {
          include: false,
          kind,
          organizations: orgs,
          playbooks,
          reason: 'job template playbook not in this generation component-run-plan'
        };
      }
    }
    return {
      include: true,
      kind,
      organizations: orgs,
      playbooks,
      names: extractObjectNames(text),
      reason: 'matches organization and selected playbooks'
    };
  }

  if (kind === 'workflow') {
    const names = extractObjectNames(text);
    const refs = extractUnifiedJobTemplates(text);
    // Empty workflow aggregator (no named workflows) is safe shared noise.
    if (!names.length && !refs.length) {
      return {
        include: true,
        kind,
        organizations: orgs,
        names,
        refs,
        reason: 'empty workflow placeholder for target apply set'
      };
    }
    if (Array.isArray(includedJobTemplateNames)) {
      const allowed = new Set(includedJobTemplateNames);
      const unresolved = refs.filter((ref) => !allowed.has(ref));
      if (refs.length && unresolved.length) {
        return {
          include: false,
          kind,
          organizations: orgs,
          names,
          refs,
          reason: `workflow references job templates outside this artifact (${unresolved.join(', ')})`
        };
      }
      if (!refs.length && names.length && plannedPlaybooks.length) {
        // Named workflows with no JT refs and a plan — exclude unless org-only empty.
        return {
          include: false,
          kind,
          organizations: orgs,
          names,
          refs,
          reason: 'workflow is not linked to this generation\'s job templates'
        };
      }
    }
    return {
      include: true,
      kind,
      organizations: orgs,
      names,
      refs,
      reason: 'matches organization and selected job templates'
    };
  }

  // Shared controller primitives for the target organization (or org-less stubs).
  return {
    include: true,
    kind,
    organizations: orgs,
    names: extractObjectNames(text),
    reason: orgCheck.reason || 'shared Contoller config for artifact organization'
  };
}

/**
 * Build the explicit AAP configuration manifest for a generation artifact.
 */
export function buildAapConfigManifest({
  repoDir,
  organization = '',
  environment = '',
  selectedComponents = [],
  selectedComponentApps = []
} = {}) {
  if (!repoDir || !fs.existsSync(repoDir)) {
    return {
      ok: false,
      error: 'Repository directory missing for AAP config manifest',
      files: [],
      excluded: [],
      fingerprint: ''
    };
  }

  const plan = readComponentRunPlan(repoDir);
  const plannedPlaybooks = selectedPlaybooksFromPlan(plan);
  const allPaths = listAapConfigPaths(repoDir);

  const decisions = [];
  const jobTemplatePass = [];

  // Pass 1: shared + job templates (workflows need JT names).
  for (const rel of allPaths) {
    const kind = classifyConfigPath(rel);
    if (kind === 'workflow') continue;
    const abs = path.join(repoDir, rel);
    let text = '';
    try {
      text = fs.readFileSync(abs, 'utf8');
    } catch {
      decisions.push({
        path: rel,
        include: false,
        kind,
        reason: 'unreadable'
      });
      continue;
    }
    const decision = decideConfigInclusion(rel, text, {
      organization,
      plannedPlaybooks
    });
    const entry = {
      path: rel,
      ...decision,
      sha256: decision.include ? fileSha256(abs) : null
    };
    decisions.push(entry);
    if (decision.include && kind === 'job_template') {
      jobTemplatePass.push(entry);
    }
  }

  const includedJobTemplateNames = jobTemplatePass.flatMap((entry) => entry.names || []);

  // Pass 2: workflows against included JT names.
  for (const rel of allPaths) {
    if (classifyConfigPath(rel) !== 'workflow') continue;
    const abs = path.join(repoDir, rel);
    let text = '';
    try {
      text = fs.readFileSync(abs, 'utf8');
    } catch {
      decisions.push({ path: rel, include: false, kind: 'workflow', reason: 'unreadable' });
      continue;
    }
    const decision = decideConfigInclusion(rel, text, {
      organization,
      plannedPlaybooks,
      includedJobTemplateNames
    });
    decisions.push({
      path: rel,
      ...decision,
      sha256: decision.include ? fileSha256(abs) : null
    });
  }

  const included = decisions.filter((d) => d.include).sort((a, b) => a.path.localeCompare(b.path));
  const excluded = decisions.filter((d) => !d.include).sort((a, b) => a.path.localeCompare(b.path));

  const hash = crypto.createHash('sha256');
  for (const entry of included) {
    hash.update(entry.path);
    hash.update('\0');
    hash.update(entry.sha256 || '');
    hash.update('\n');
  }

  const objects = summarizeManifestObjects(repoDir, included);

  return {
    ok: true,
    version: 1,
    organization: norm(organization),
    environment: norm(environment || plan?.environment || ''),
    selectedComponents: [...selectedComponents],
    selectedComponentApps: [...selectedComponentApps],
    plannedPlaybooks,
    fingerprint: hash.digest('hex'),
    files: included.map((entry) => ({
      path: entry.path,
      kind: entry.kind,
      sha256: entry.sha256,
      organizations: entry.organizations || [],
      names: entry.names || [],
      reason: entry.reason
    })),
    excluded: excluded.map((entry) => ({
      path: entry.path,
      kind: entry.kind,
      organizations: entry.organizations || [],
      names: entry.names || [],
      reason: entry.reason
    })),
    objects,
    warnings: buildManifestWarnings(included, excluded, plannedPlaybooks, organization)
  };
}

function buildManifestWarnings(included, excluded, plannedPlaybooks, organization) {
  const warnings = [];
  if (!organization) {
    warnings.push('Artifact organization is empty — organization filtering is limited.');
  }
  if (!plannedPlaybooks.length) {
    warnings.push(
      'component-run-plan.json has no selected playbooks — job templates are filtered by organization only.'
    );
  }
  const foreign = excluded.filter((e) => /organization mismatch/i.test(e.reason || ''));
  if (foreign.length) {
    warnings.push(
      `${foreign.length} Contoller config file(s) belong to another organization and will not be applied.`
    );
  }
  const orphanJt = excluded.filter((e) => e.kind === 'job_template');
  if (orphanJt.length) {
    warnings.push(
      `${orphanJt.length} job template file(s) are outside this generation's playbook plan and will not be applied.`
    );
  }
  const orphanWf = excluded.filter((e) => e.kind === 'workflow' && /outside this artifact|not linked/i.test(e.reason || ''));
  if (orphanWf.length) {
    warnings.push(
      `${orphanWf.length} workflow file(s) reference automation outside this artifact and will not be applied.`
    );
  }
  if (!included.some((e) => e.kind === 'job_template')) {
    warnings.push('No job templates are included in this Apply manifest.');
  }
  return warnings;
}

export function summarizeManifestObjects(repoDir, includedFiles) {
  const objects = [];
  for (const entry of includedFiles) {
    const abs = path.join(repoDir, entry.path);
    let text = '';
    try {
      text = fs.readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    const names = entry.names?.length ? entry.names : extractObjectNames(text);
    for (const name of names) {
      objects.push({
        type: entry.kind === 'controller_shared' ? classifySharedObject(entry.path) : entry.kind,
        name,
        file: entry.path,
        organization: (entry.organizations && entry.organizations[0]) || null
      });
    }
  }
  // De-dupe by type+name+file
  const seen = new Set();
  return objects.filter((obj) => {
    const key = `${obj.type}|${obj.name}|${obj.file}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function classifySharedObject(rel) {
  const kind = classifyConfigPath(rel);
  if (kind !== 'controller_shared' && kind !== 'other') return kind;
  if (/inventor/i.test(rel)) return 'inventory';
  if (/credential/i.test(rel)) return 'credential';
  if (/project/i.test(rel)) return 'project';
  if (/organization/i.test(rel)) return 'organization';
  if (/host/i.test(rel)) return 'host';
  if (/execution_environment/i.test(rel)) return 'execution_environment';
  if (/label/i.test(rel)) return 'label';
  return 'controller_shared';
}

/**
 * Validate on-disk files against an approved artifact manifest.
 * Refuses missing/altered files. Reports unexpected workspace extras (excluded).
 */
export function validateAapConfigManifest(manifest, repoDir) {
  if (!manifest || !Array.isArray(manifest.files) || !manifest.fingerprint) {
    return {
      ok: false,
      error: 'Generation artifact is missing an AAP configuration manifest.',
      fix: 'Re-run Generate Only so Preflight records the exact Contoller YAML for this selection.'
    };
  }
  if (!repoDir || !fs.existsSync(repoDir)) {
    return {
      ok: false,
      error: 'Bootstrap repository for the approved artifact is missing.',
      fix: 'Restore the Generate Only workspace or re-run Generate Only.'
    };
  }

  const mismatches = [];
  for (const entry of manifest.files) {
    const abs = path.join(repoDir, entry.path);
    if (!fs.existsSync(abs)) {
      mismatches.push({ path: entry.path, problem: 'missing' });
      continue;
    }
    const sha = fileSha256(abs);
    if (entry.sha256 && sha !== entry.sha256) {
      mismatches.push({
        path: entry.path,
        problem: 'altered',
        expected: entry.sha256,
        actual: sha
      });
    }
  }
  if (mismatches.length) {
    return {
      ok: false,
      error: 'Approved AAP configuration files are missing or changed on disk.',
      fix: 'Re-run Generate Only (or restore the approved candidate) before Apply.',
      mismatches
    };
  }

  // Recompute scoped fingerprint — must match approved manifest.
  const rebuilt = buildAapConfigManifest({
    repoDir,
    organization: manifest.organization,
    environment: manifest.environment,
    selectedComponents: manifest.selectedComponents || [],
    selectedComponentApps: manifest.selectedComponentApps || []
  });
  if (!rebuilt.ok) {
    return { ok: false, error: rebuilt.error, fix: 'Re-run Generate Only.' };
  }
  if (rebuilt.fingerprint !== manifest.fingerprint) {
    return {
      ok: false,
      error: 'AAP configuration manifest fingerprint no longer matches the approved artifact.',
      fix: 'Re-run Generate Only so Apply uses a fresh, exact configuration set.',
      previousFingerprint: manifest.fingerprint,
      currentFingerprint: rebuilt.fingerprint,
      newlyExcluded: rebuilt.excluded,
      newlyIncluded: rebuilt.files
    };
  }

  const extras = listAapConfigPaths(repoDir).filter(
    (rel) => !manifest.files.some((f) => f.path === rel)
  );

  return {
    ok: true,
    fingerprint: manifest.fingerprint,
    fileCount: manifest.files.length,
    extras,
    excluded: manifest.excluded || [],
    warnings: [
      ...(manifest.warnings || []),
      ...(extras.length
        ? [`${extras.length} workspace Contoller YAML file(s) are outside the approved manifest and will be quarantined during Apply.`]
        : [])
    ]
  };
}

const QUARANTINE_META = 'manifest.json';

function quarantineMetaPath(quarantineRoot) {
  return path.join(quarantineRoot, QUARANTINE_META);
}

function writeQuarantineMeta(quarantine) {
  if (!quarantine?.quarantineRoot) return;
  const payload = {
    version: 1,
    createdAt: new Date().toISOString(),
    quarantineRoot: quarantine.quarantineRoot,
    moved: quarantine.moved || [],
    kept: quarantine.kept || []
  };
  fs.writeFileSync(
    quarantineMetaPath(quarantine.quarantineRoot),
    `${JSON.stringify(payload, null, 2)}\n`,
    { mode: 0o600 }
  );
}

/**
 * Temporarily move non-manifest configs/ files out of the apply path so the
 * collection's fileglob cannot apply unrelated environments/components.
 * Persists a quarantine manifest so an interrupted Apply can restore later.
 */
export function quarantineNonManifestConfigs(repoDir, manifest, quarantineRoot) {
  const keep = new Set((manifest?.files || []).map((f) => f.path));
  const all = listAapConfigPaths(repoDir);
  const moved = [];
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const root = quarantineRoot || path.join(repoDir, '.ado-apply-quarantine', stamp);
  fs.mkdirSync(root, { recursive: true });

  for (const rel of all) {
    if (keep.has(rel)) continue;
    const abs = path.join(repoDir, rel);
    const dest = path.join(root, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.renameSync(abs, dest);
    moved.push({ from: rel, to: path.relative(repoDir, dest).replace(/\\/g, '/') });
  }

  const result = {
    ok: true,
    quarantineRoot: root,
    moved,
    kept: [...keep].sort()
  };
  writeQuarantineMeta(result);
  return result;
}

export function restoreAapConfigQuarantine(repoDir, quarantine) {
  if (!quarantine?.moved?.length) {
    return { ok: true, restored: [] };
  }
  const restored = [];
  const conflicts = [];
  for (const item of quarantine.moved) {
    const absFrom = path.join(repoDir, item.to);
    const absTo = path.join(repoDir, item.from);
    if (!fs.existsSync(absFrom)) continue;
    if (fs.existsSync(absTo)) {
      // Prefer keeping the live path if somehow recreated; leave quarantined copy.
      conflicts.push(item.from);
      continue;
    }
    fs.mkdirSync(path.dirname(absTo), { recursive: true });
    fs.renameSync(absFrom, absTo);
    restored.push(item.from);
  }
  try {
    if (quarantine.quarantineRoot && fs.existsSync(quarantine.quarantineRoot)) {
      // Remove meta + empty dirs only when every file was restored.
      const remaining = (quarantine.moved || []).filter((item) => (
        fs.existsSync(path.join(repoDir, item.to))
      ));
      if (!remaining.length) {
        fs.rmSync(quarantine.quarantineRoot, { recursive: true, force: true });
      } else {
        writeQuarantineMeta({
          ...quarantine,
          moved: remaining
        });
      }
    }
  } catch {
    // non-fatal — files already restored
  }
  return { ok: true, restored, conflicts };
}

/**
 * Discover incomplete Apply quarantines under a repo (crash / kill mid-Apply).
 */
export function listOrphanedAapConfigQuarantines(repoDir) {
  const base = path.join(repoDir, '.ado-apply-quarantine');
  if (!fs.existsSync(base)) return [];
  const found = [];
  for (const name of fs.readdirSync(base).sort()) {
    const root = path.join(base, name);
    if (!fs.statSync(root).isDirectory()) continue;
    const metaFile = quarantineMetaPath(root);
    if (fs.existsSync(metaFile)) {
      try {
        const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
        if (Array.isArray(meta.moved) && meta.moved.length) {
          found.push({
            quarantineRoot: root,
            moved: meta.moved,
            kept: meta.kept || [],
            createdAt: meta.createdAt || null
          });
          continue;
        }
      } catch {
        // fall through to reconstruct from tree
      }
    }
    // Reconstruct moved list when meta is missing but files remain.
    const moved = [];
    const walk = (abs, rel) => {
      if (!fs.existsSync(abs)) return;
      const st = fs.statSync(abs);
      if (st.isDirectory()) {
        for (const child of fs.readdirSync(abs)) {
          if (child === QUARANTINE_META) continue;
          walk(path.join(abs, child), rel ? `${rel}/${child}` : child);
        }
        return;
      }
      if (!st.isFile()) return;
      const repoRel = rel.replace(/\\/g, '/');
      moved.push({
        from: repoRel,
        to: path.relative(repoDir, abs).replace(/\\/g, '/')
      });
    };
    walk(root, '');
    if (moved.length) {
      found.push({ quarantineRoot: root, moved, kept: [], createdAt: null });
    }
  }
  return found;
}

/**
 * Restore every incomplete Apply quarantine under the repo.
 * Safe to call on server startup and before a new Apply.
 */
export function recoverOrphanedAapConfigQuarantines(repoDir) {
  const orphans = listOrphanedAapConfigQuarantines(repoDir);
  const reports = [];
  for (const orphan of orphans) {
    const result = restoreAapConfigQuarantine(repoDir, orphan);
    reports.push({
      quarantineRoot: orphan.quarantineRoot,
      createdAt: orphan.createdAt,
      restored: result.restored || [],
      conflicts: result.conflicts || []
    });
  }
  return {
    ok: true,
    recovered: reports.length,
    reports
  };
}

/**
 * Human-first Apply preview from an approved manifest (+ optional Contoller existence map).
 * existingByTypeName: { 'job_template:NAME': { id, name, ... }, ... }
 */
export function buildApplyPreview({
  manifest,
  validation = null,
  controllerHostname = '',
  existingByKey = {},
  preserveHints = []
} = {}) {
  const objects = [];
  for (const obj of manifest?.objects || []) {
    const key = `${obj.type}:${obj.name}`;
    const existing = existingByKey[key] || null;
    let action = 'create';
    if (existing) {
      action = 'update'; // idempotent present — may no-op if unchanged
    }
    objects.push({
      ...obj,
      action,
      existingId: existing?.id || null,
      note: existing
        ? 'Already exists on Contoller — Apply will ensure present (idempotent; may update fields).'
        : 'Not found on Contoller — Apply will create it.'
    });
  }

  const created = objects.filter((o) => o.action === 'create');
  const updated = objects.filter((o) => o.action === 'update');
  const preserved = (preserveHints || []).map((item) => ({
    ...item,
    action: 'preserve',
    note: item.note || 'Not in this Apply manifest — left unchanged.'
  }));

  return {
    controller: controllerHostname,
    environment: manifest?.environment || '',
    organization: manifest?.organization || '',
    selectedComponents: manifest?.selectedComponents || [],
    selectedComponentApps: manifest?.selectedComponentApps || [],
    filesToApply: (manifest?.files || []).map((f) => f.path),
    filesExcluded: [
      ...(manifest?.excluded || []).map((f) => ({ path: f.path, reason: f.reason })),
      ...((validation?.extras || []).map((p) => ({
        path: p,
        reason: 'workspace file outside approved manifest (quarantined during Apply)'
      })))
    ],
    objects,
    summary: {
      create: created.length,
      update: updated.length,
      preserve: preserved.length,
      files: (manifest?.files || []).length,
      excludedFiles: (manifest?.excluded || []).length + (validation?.extras || []).length
    },
    create: created,
    update: updated,
    preserve: preserved,
    warnings: [
      ...(manifest?.warnings || []),
      ...(validation?.warnings || []),
      'Apply does not launch job templates or provision infrastructure.',
      'Inventory/credential objects already present are ensured idempotently and are not deleted.'
    ],
    jobsLaunched: false
  };
}

/**
 * Paths that participate in generation continuity fingerprints when a scoped
 * AAP manifest is available: playbooks + group_vars + approved config files only.
 */
export function listScopedFingerprintPaths(repoDir, manifestFiles = []) {
  const roots = ['playbooks', 'group_vars'];
  const out = [];
  const walk = (abs, rel) => {
    if (!fs.existsSync(abs)) return;
    const st = fs.statSync(abs);
    if (st.isDirectory()) {
      for (const name of fs.readdirSync(abs).sort()) {
        if (name === '.' || name === '..') continue;
        walk(path.join(abs, name), rel ? `${rel}/${name}` : name);
      }
      return;
    }
    if (!st.isFile()) return;
    if (/\.(ya?ml|yml|j2)$/i.test(rel) || /requirements\.ya?ml$/i.test(rel)) {
      out.push(rel.replace(/\\/g, '/'));
    }
  };
  for (const root of roots) {
    walk(path.join(repoDir, root), root);
  }
  for (const entry of manifestFiles) {
    const rel = typeof entry === 'string' ? entry : entry.path;
    if (rel) out.push(rel.replace(/\\/g, '/'));
  }
  return [...new Set(out)].sort();
}
