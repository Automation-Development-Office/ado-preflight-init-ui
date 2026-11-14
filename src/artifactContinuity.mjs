/**
 * Node-only generation artifact fingerprint / continuity helpers.
 * Keep out of browser bundles (uses fs + crypto).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildAapConfigManifest,
  listScopedFingerprintPaths,
  validateAapConfigManifest
} from './aapConfigManifest.mjs';

/** Walk generated automation paths used for candidate continuity fingerprints. */
export function listGenerationFingerprintPaths(repoDir, manifestFiles = null) {
  if (Array.isArray(manifestFiles)) {
    return listScopedFingerprintPaths(repoDir, manifestFiles);
  }
  // Legacy fallback (pre-manifest artifacts): include entire configs/ tree.
  const roots = ['playbooks', 'configs', 'group_vars'];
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
  return out.sort();
}

/**
 * Stable fingerprint of generated automation content.
 * When an AAP config manifest is provided, configs outside the manifest are
 * excluded so leftover workspace YAML cannot poison Apply continuity.
 */
export function fingerprintGenerationRepo(repoDir, manifestFiles = null) {
  if (!repoDir || !fs.existsSync(repoDir)) {
    return { ok: false, error: 'Repository directory missing', fingerprint: '', paths: [] };
  }
  const paths = listGenerationFingerprintPaths(repoDir, manifestFiles);
  const hash = crypto.createHash('sha256');
  for (const rel of paths) {
    hash.update(rel);
    hash.update('\0');
    try {
      hash.update(fs.readFileSync(path.join(repoDir, rel)));
    } catch {
      hash.update('<unreadable>');
    }
    hash.update('\n');
  }
  return {
    ok: true,
    fingerprint: hash.digest('hex'),
    paths,
    pathCount: paths.length
  };
}

/**
 * Build a generation artifact record for continuity across Review/Publish/Sync/Apply.
 */
export function buildGenerationArtifact({
  repoDir,
  mode = 'generate_only',
  environment = '',
  aapHostname = '',
  organization = '',
  project = '',
  gitUrl = '',
  gitBranch = '',
  selectedComponents = [],
  selectedComponentApps = [],
  id = ''
} = {}) {
  const aapConfigManifest = buildAapConfigManifest({
    repoDir,
    organization,
    environment,
    selectedComponents,
    selectedComponentApps
  });
  const manifestFiles = aapConfigManifest.ok ? aapConfigManifest.files : [];
  const fp = fingerprintGenerationRepo(repoDir, manifestFiles);
  return {
    id: id || crypto.randomUUID(),
    mode,
    repoDir,
    fingerprint: fp.fingerprint,
    pathCount: fp.pathCount || 0,
    createdAt: new Date().toISOString(),
    environment: String(environment || '').trim(),
    aapHostname: String(aapHostname || '').trim().replace(/\/$/, ''),
    organization: String(organization || '').trim(),
    project: String(project || '').trim(),
    gitUrl: String(gitUrl || '').trim(),
    gitBranch: String(gitBranch || '').trim(),
    selectedComponents: [...selectedComponents],
    selectedComponentApps: [...selectedComponentApps],
    aapConfigManifest: aapConfigManifest.ok
      ? {
        version: aapConfigManifest.version,
        organization: aapConfigManifest.organization,
        environment: aapConfigManifest.environment,
        selectedComponents: aapConfigManifest.selectedComponents,
        selectedComponentApps: aapConfigManifest.selectedComponentApps,
        plannedPlaybooks: aapConfigManifest.plannedPlaybooks,
        fingerprint: aapConfigManifest.fingerprint,
        files: aapConfigManifest.files,
        excluded: aapConfigManifest.excluded,
        objects: aapConfigManifest.objects,
        warnings: aapConfigManifest.warnings
      }
      : null,
    aapConfigManifestError: aapConfigManifest.ok ? null : (aapConfigManifest.error || 'manifest failed'),
    publicationCandidateId: null,
    publishedAt: null,
    syncedAt: null,
    appliedAt: null
  };
}

/**
 * Refuse Contoller apply when the on-disk candidate no longer matches the
 * approved generation/publication artifact, or Contoller destination drifted.
 */
export function validateArtifactContinuity(artifact, {
  repoDir = '',
  aapHostname = '',
  organization = '',
  project = '',
  gitUrl = '',
  gitBranch = '',
  requirePublished = false,
  publicationCandidateId = null,
  requireAapConfigManifest = false
} = {}) {
  if (!artifact || !artifact.id || !artifact.fingerprint) {
    return {
      ok: false,
      error: 'No generation artifact to apply.',
      fix: 'Run Generate Only first, then Review & Publish, Sync, and Apply in order.'
    };
  }
  const currentDir = repoDir || artifact.repoDir;
  const manifestFiles = artifact.aapConfigManifest?.files || null;
  const current = fingerprintGenerationRepo(currentDir, manifestFiles);
  if (!current.ok) {
    return {
      ok: false,
      error: current.error || 'Could not fingerprint generated repository.',
      fix: 'Re-run Generate Only so Preflight can rebuild a consistent candidate.'
    };
  }
  if (current.fingerprint !== artifact.fingerprint) {
    return {
      ok: false,
      error: 'Generated automation changed since this candidate was recorded.',
      fix: 'Re-run Generate Only (or refresh Review), then revalidate before Contoller apply.',
      previousFingerprint: artifact.fingerprint,
      currentFingerprint: current.fingerprint
    };
  }
  const norm = (v) => String(v || '').trim().replace(/\/$/, '').toLowerCase();
  if (aapHostname && artifact.aapHostname && norm(aapHostname) !== norm(artifact.aapHostname)) {
    return {
      ok: false,
      error: 'Contoller destination hostname does not match the generation artifact.',
      fix: 'Use the same AAP hostname that was configured when automation was generated, or regenerate.'
    };
  }
  if (organization && artifact.organization && organization !== artifact.organization) {
    return {
      ok: false,
      error: 'Contoller organization does not match the generation artifact.',
      fix: 'Restore the original organization or regenerate for the new destination.'
    };
  }
  if (project && artifact.project && project !== artifact.project) {
    return {
      ok: false,
      error: 'Contoller project does not match the generation artifact.',
      fix: 'Restore the original project or regenerate for the new destination.'
    };
  }
  if (gitUrl && artifact.gitUrl && norm(gitUrl) !== norm(artifact.gitUrl)) {
    return {
      ok: false,
      error: 'Git repository URL does not match the generation artifact.',
      fix: 'Restore the original Project Git Source URL or regenerate.'
    };
  }
  if (gitBranch && artifact.gitBranch && gitBranch !== artifact.gitBranch) {
    return {
      ok: false,
      error: 'Git branch does not match the generation artifact.',
      fix: 'Restore the original branch or regenerate.'
    };
  }
  if (requirePublished && !artifact.publishedAt) {
    return {
      ok: false,
      error: 'Automation has not been published yet.',
      fix: 'Use Review & Publish, then Sync AAP Project, then Apply AAP Configuration.'
    };
  }
  if (
    publicationCandidateId
    && artifact.publicationCandidateId
    && publicationCandidateId !== artifact.publicationCandidateId
  ) {
    return {
      ok: false,
      error: 'Publication candidate ID does not match the generation artifact.',
      fix: 'Refresh Review & Publish and re-approve the current candidate.'
    };
  }
  if (requireAapConfigManifest) {
    const manifestCheck = validateAapConfigManifest(artifact.aapConfigManifest, currentDir);
    if (!manifestCheck.ok) {
      return manifestCheck;
    }
    return {
      ok: true,
      fingerprint: artifact.fingerprint,
      aapConfigManifest: artifact.aapConfigManifest,
      manifestValidation: manifestCheck
    };
  }
  return { ok: true, fingerprint: artifact.fingerprint };
}

export { validateAapConfigManifest, buildAapConfigManifest };
