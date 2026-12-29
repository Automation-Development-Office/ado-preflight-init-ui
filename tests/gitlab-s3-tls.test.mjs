import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';

import { testGitlabS3Connection } from '../src/gitlabS3ConnectionTest.mjs';
import { inspectGitlabStorage } from '../src/gitlabExistingStorage.mjs';
import { gitlabS3CaProblem } from '../src/gitlabObjectStorage.mjs';
import { componentReadiness } from '../src/componentReadiness.mjs';

test('Test Connection verifies by default, trusts a custom CA, and explains skipping', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gitlab-s3-tls-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${dir}/k`, '-out', `${dir}/c`, '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'ignore' });
  const key = fs.readFileSync(`${dir}/k`, 'utf8');
  const cert = fs.readFileSync(`${dir}/c`, 'utf8');
  const server = https.createServer({ key, cert }, (req, res) => res.end());
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const request = { endpoint: `https://127.0.0.1:${server.address().port}`, access_key: 'a', secret_key: 's' };
  try {
    const strict = await testGitlabS3Connection(request);
    assert.equal(strict.ok, false);
    assert.match(strict.message, /Trusted S3 CA certificate/);
    assert.equal((await testGitlabS3Connection({ ...request, ca_cert: cert })).status, 'success');
    const skipped = await testGitlabS3Connection({ ...request, tls_verify: false });
    assert.equal(skipped.status, 'warning');
    assert.match(skipped.message, /cannot skip certificate verification/);
    assert.match((await testGitlabS3Connection({ ...request, ca_cert: cert + key })).message, /private key/);
    assert.match((await testGitlabS3Connection({ ...request, ca_cert: '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----' })).message, /not a valid certificate/);

    const conn = Buffer.from(`endpoint: ${request.endpoint}\naws_access_key_id: a\naws_secret_access_key: s\n`).toString('base64');
    const get = async url => url.endsWith('/configmaps/gitlab-s3-ca')
      ? { ok: true, body: { data: { 's3-ca.crt': cert } } }
      : url.endsWith('/gitlab-object-storage') ? { ok: true, body: { data: { connection: conn } } } : { ok: false, status: 404 };
    const cr = { spec: { chart: { version: '10.7.0' } }, status: { phase: 'Running' } };
    assert.equal((await inspectGitlabStorage({ get, cr })).state, 'valid');
  } finally {
    server.close();
    server.closeAllConnections();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('an invalid CA needs attention', () => {
  assert.equal(gitlabS3CaProblem(''), '');
  const result = componentReadiness('gitlab', { components: ['gitlab'], component_config: { gitlab: { root_password: 'x', object_storage_ca_cert: 'nope' } } }, { selected: true });
  assert.ok(result.missing.includes('Valid S3 CA certificate'));
});
