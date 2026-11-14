/**
 * S3/MinIO ListBuckets helpers (no live cluster).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseListBucketsXml,
  preferDiscoveredBucket
} from '../src/hubS3ListBuckets.mjs';

test('parseListBucketsXml extracts unique bucket names', () => {
  const xml = `<?xml version="1.0"?>
<ListAllMyBucketsResult>
  <Buckets>
    <Bucket><Name>dev-aap-hub</Name></Bucket>
    <Bucket><Name>quay</Name></Bucket>
    <Bucket><Name>dev-aap-hub</Name></Bucket>
  </Buckets>
</ListAllMyBucketsResult>`;
  assert.deepEqual(parseListBucketsXml(xml), ['dev-aap-hub', 'quay']);
});

test('preferDiscoveredBucket prioritizes preferred then draft then single', () => {
  assert.equal(
    preferDiscoveredBucket(['a', 'dev-aap-hub', 'c'], 'dev-aap-hub', 'a'),
    'dev-aap-hub'
  );
  assert.equal(
    preferDiscoveredBucket(['a', 'b'], '', 'b'),
    'b'
  );
  assert.equal(preferDiscoveredBucket(['only'], '', ''), 'only');
  assert.equal(preferDiscoveredBucket(['a', 'b'], '', ''), '');
});
