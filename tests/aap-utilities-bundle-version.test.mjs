/**
 * Preflight must vendor infra.aap_utilities 4.0.0 (gateway-aware install-platform)
 * and must not leave an older 3.5.0 tarball that sort -V could prefer incorrectly
 * when both exist — only 4.0.0 should be present.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { AAP_PLATFORM_DATABASE_OPERATOR_CONTRACT } from '../src/aapInstallComponents.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const collectionsDir = path.join(root, 'collections');

test('bundled infra.aap_utilities is 4.0.0 only', () => {
  const archives = readdirSync(collectionsDir)
    .filter((name) => /^infra-aap_utilities-.*\.tar\.gz$/.test(name))
    .sort();
  assert.deepEqual(archives, ['infra-aap_utilities-4.0.0.tar.gz']);
  assert.equal(
    AAP_PLATFORM_DATABASE_OPERATOR_CONTRACT.aapUtilitiesVersionObserved,
    '4.0.0'
  );
});

test('4.0.0 install-platform includes gateway detection', () => {
  const archive = path.join(collectionsDir, 'infra-aap_utilities-4.0.0.tar.gz');
  assert.ok(existsSync(archive));
  const listing = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' });
  assert.match(listing, /roles\/aap_ocp_install\/tasks\/install-platform\.yml/);
  const body = execFileSync(
    'tar',
    ['-xOf', archive, 'roles/aap_ocp_install/tasks/install-platform.yml'],
    { encoding: 'utf8' }
  );
  assert.match(body, /Check platform API for gateway detection/);
  assert.match(body, /Set gateway-only fact/);
  assert.match(body, /Derive component routes from gateway/);
});
