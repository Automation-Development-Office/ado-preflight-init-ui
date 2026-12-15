#!/usr/bin/env node
/**
 * Fail when a required ADO dependency is missing from the shared packaging paths:
 *   - collections/resolved-dependencies.json (authoritative)
 *   - Preflight Hub selectable list (src/hubPreflightCollections.mjs)
 *   - ado preflight_hub_collections.yml
 *   - install-collections-local.sh / server.js install script
 *   - collections/ pinned tarballs on disk
 *
 * Does not fetch, rebuild images, publish to Hub, or mutate Git.
 */
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PREFLIGHT_HUB_COLLECTION_OPTIONS,
  HUB_ADO_REQUIRED_COLLECTION_DEPS
} from '../src/hubPreflightCollections.mjs';
import { verifyPinnedCollectionArchives } from '../src/collectionBundlePin.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];

function read(rel) {
  return readFileSync(path.join(root, rel), 'utf8');
}

const resolvedPath = path.join(root, 'collections/resolved-dependencies.json');
if (!existsSync(resolvedPath)) {
  problems.push('Missing collections/resolved-dependencies.json');
} else {
  const resolved = JSON.parse(readFileSync(resolvedPath, 'utf8'));
  const byName = Object.fromEntries((resolved.collections || []).map((c) => [c.name, c]));
  for (const name of HUB_ADO_REQUIRED_COLLECTION_DEPS) {
    if (!byName[name]) problems.push(`resolved-dependencies.json missing ADO required ${name}`);
    else if (!existsSync(path.join(root, 'collections', byName[name].filename))) {
      problems.push(`Missing tarball for ${name}: collections/${byName[name].filename}`);
    }
  }
  for (const name of PREFLIGHT_HUB_COLLECTION_OPTIONS) {
    if (!byName[name]) problems.push(`Hub selectable ${name} missing from resolved-dependencies.json`);
    if (!(resolved.hub_publish_names || []).includes(name)) {
      problems.push(`Hub selectable ${name} missing from resolved hub_publish_names`);
    }
  }
  if ((resolved.hub_publish_names || []).length !== PREFLIGHT_HUB_COLLECTION_OPTIONS.length) {
    problems.push(
      `Hub publish count drift: resolved=${(resolved.hub_publish_names || []).length} `
      + `UI=${PREFLIGHT_HUB_COLLECTION_OPTIONS.length}`
    );
  }
}

const hubManifest = path.join(
  root,
  '../ado/roles/bootstrap_generate_playbook_repo/files/preflight_hub_collections.yml'
);
if (!existsSync(hubManifest)) {
  problems.push(`Missing ADO hub manifest at ${hubManifest}`);
} else {
  const text = readFileSync(hubManifest, 'utf8');
  for (const name of ['middleware_automation.keycloak', 'middleware_automation.common']) {
    if (!text.includes(`name: ${name}`)) {
      problems.push(`ADO preflight_hub_collections.yml missing ${name}`);
    }
  }
}

const installLocal = read('scripts/install-collections-local.sh');
const server = read('server.js');
for (const [prefix, label] of [
  ['middleware_automation-common', 'middleware_automation.common'],
  ['middleware_automation-keycloak', 'middleware_automation.keycloak']
]) {
  if (!installLocal.includes(prefix)) {
    problems.push(`install-collections-local.sh missing ${prefix}`);
  }
  if (!server.includes(prefix)) {
    problems.push(`server.js install-collections script missing ${prefix}`);
  }
  if (!PREFLIGHT_HUB_COLLECTION_OPTIONS.includes(label)) {
    problems.push(`UI Hub options missing ${label}`);
  }
}

const pinResult = verifyPinnedCollectionArchives(root);
if (!pinResult.ok) {
  pinResult.problems.forEach((p) => problems.push(p));
}

if (problems.length) {
  console.error('Dependency consistency check FAILED:');
  problems.forEach((p) => console.error(`  - ${p}`));
  process.exit(1);
}

console.log(
  `OK dependency consistency: ${PREFLIGHT_HUB_COLLECTION_OPTIONS.length} Hub selectables, `
  + `${HUB_ADO_REQUIRED_COLLECTION_DEPS.length} ADO required deps, pins verified.`
);
