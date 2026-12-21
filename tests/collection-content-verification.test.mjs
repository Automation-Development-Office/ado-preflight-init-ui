import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseHubCollectionVersionIdentity,
  parseGalaxyDownloadFromStdout,
  formatHubContentStatus,
  verifyHubCollectionContent,
  compareLocalAndHubCollection,
  controllerCollectionContentStatus,
  CONTENT_VERIFICATION,
  HUB_REPOSITORY_ORDER
} from '../src/collectionContentVerification.mjs';

test('Hub repository walk prefers published before validated', () => {
  assert.deepEqual([...HUB_REPOSITORY_ORDER], [
    'published',
    'validated',
    'community',
    'rh-certified'
  ]);
});

test('Hub collection identity requires version and artifact SHA256', () => {
  assert.equal(parseHubCollectionVersionIdentity({ version: '2.1.4' }, 'published'), null);
  const identity = parseHubCollectionVersionIdentity({
    version: '2.1.4',
    namespace: { name: 'infra' },
    name: 'automation_development_office',
    artifact: { sha256: '65A2DD417BF76ED5AF9D9729BC8487E560BFDE6C149558E290C7891F6A2D47A7' }
  }, 'published');
  assert.equal(identity.version, '2.1.4');
  assert.equal(identity.sha256, '65a2dd417bf76ed5af9d9729bc8487e560bfde6c149558e290c7891f6a2d47a7');
  assert.equal(identity.repository, 'published');
});

test('missing Hub identity is Not verified', () => {
  const missing = verifyHubCollectionContent({ actual: null });
  assert.equal(missing.status, CONTENT_VERIFICATION.notVerified);
  assert.equal(formatHubContentStatus(null), CONTENT_VERIFICATION.notVerified);
  assert.equal(controllerCollectionContentStatus(), CONTENT_VERIFICATION.notVerified);
});

test('local tarball vs Hub SHA mismatch is reported without treating version as proof', () => {
  const match = compareLocalAndHubCollection(
    { version: '2.1.4', sha256: '65a2dd41' },
    { version: '2.1.4', sha256: '65a2dd41' }
  );
  assert.equal(match.status, CONTENT_VERIFICATION.verified);
  const mismatch = compareLocalAndHubCollection(
    { version: '2.1.4', sha256: '65a2dd41' },
    { version: '2.1.4', sha256: '43259cf2' }
  );
  assert.equal(mismatch.status, CONTENT_VERIFICATION.mismatch);
  assert.match(mismatch.reason, /differs from Hub/);
});

test('Galaxy download version can be read from project update stdout', () => {
  const parsed = parseGalaxyDownloadFromStdout(`
Starting galaxy collection install process
Process install dependency map
Downloading https://hub.example/api/galaxy/v3/plugin/ansible/content/published/collections/artifacts/infra-automation_development_office-2.1.4.tar.gz
`);
  assert.equal(parsed.version, '2.1.4');
  assert.equal(parsed.repository, 'published');
  assert.equal(parseGalaxyDownloadFromStdout('skipping: [localhost]'), null);
});
