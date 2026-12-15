/**
 * AAP OAuth + Galaxy API token acquisition URL mappings.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildAapOauthTokenUrl,
  buildGalaxyApiTokenUrl,
  classifyAapVersion,
  galaxyApiTokenRequired
} from '../src/aapTokenAcquisition.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = fs.readFileSync(path.join(root, 'src/App.jsx'), 'utf8');

test('classifyAapVersion maps 2.4 / 2.5 / 2.6+ / unknown', () => {
  assert.equal(classifyAapVersion('2.4'), 'controller-2.4');
  assert.equal(classifyAapVersion('2.5.0'), 'gateway-2.5');
  assert.equal(classifyAapVersion('2.6'), 'gateway-2.6-plus');
  assert.equal(classifyAapVersion('2.7'), 'gateway-2.6-plus');
  assert.equal(classifyAapVersion(''), 'gateway');
});

test('AAP OAuth token URLs by version', () => {
  assert.equal(
    buildAapOauthTokenUrl({ hostname: 'aap.example.com', version: '2.4' }).url,
    'https://aap.example.com/#/users'
  );
  assert.equal(
    buildAapOauthTokenUrl({ hostname: 'https://aap.example.com/', version: '2.5' }).url,
    'https://aap.example.com/access/users'
  );
  assert.equal(
    buildAapOauthTokenUrl({ hostname: 'https://aap.example.com', version: '2.6' }).url,
    'https://aap.example.com/access/api-tokens'
  );
  assert.equal(
    buildAapOauthTokenUrl({ hostname: 'https://aap.example.com', version: '2.7' }).url,
    'https://aap.example.com/access/api-tokens'
  );
  assert.equal(buildAapOauthTokenUrl({ hostname: '' }), null);
});

test('Galaxy API token URLs distinguish private Hub, Red Hat console, and community', () => {
  const privateGw = buildGalaxyApiTokenUrl({
    hubHostname: 'aap-hub.apps.example.com',
    aapHostname: 'aap.apps.example.com',
    version: '2.7'
  });
  assert.equal(privateGw.url, 'https://aap-hub.apps.example.com/content/token');
  assert.equal(privateGw.kind, 'private-hub-gateway');

  const classic = buildGalaxyApiTokenUrl({
    hubHostname: 'hub.example.com',
    version: '2.4'
  });
  assert.equal(classic.url, 'https://hub.example.com/ui/token');

  const rh = buildGalaxyApiTokenUrl({ serverHint: 'redhat' });
  assert.equal(rh.url, 'https://console.redhat.com/ansible/automation-hub/token');

  const community = buildGalaxyApiTokenUrl({ serverHint: 'community' });
  assert.equal(community.url, null);
  assert.match(community.instruction, /does not require/i);
});

test('Galaxy API token is required only when Galaxy setup needs a token', () => {
  assert.equal(galaxyApiTokenRequired({ galaxy_setup_enabled: false }), false);
  assert.equal(galaxyApiTokenRequired({
    galaxy_setup_enabled: true,
    hostname: 'https://aap.example.com',
    galaxy_hub_token: '',
    galaxy_credentials: []
  }), true);
  assert.equal(galaxyApiTokenRequired({
    galaxy_setup_enabled: true,
    hostname: 'https://aap.example.com',
    galaxy_hub_token: 'tok',
    galaxy_credentials: []
  }), false);
  assert.equal(galaxyApiTokenRequired({
    galaxy_setup_enabled: true,
    hostname: 'https://aap.example.com',
    galaxy_hub_token: '',
    galaxy_credentials: [{ enabled: true, token: 'per-cred' }]
  }), false);
  assert.equal(galaxyApiTokenRequired({
    galaxy_setup_enabled: true,
    hostname: 'https://aap.example.com',
    oauth_token: 'inherited-oauth',
    galaxy_hub_token: '',
    galaxy_credentials: []
  }), false);
});

test('App wires Get AAP OAuth token and Get Galaxy API token without new wizard steps', () => {
  assert.match(app, /get-aap-oauth-token/);
  assert.match(app, /get-galaxy-api-token/);
  assert.match(app, /manage-aap-oauth-tokens/);
  assert.match(app, /buildAapOauthTokenUrl/);
  assert.match(app, /buildGalaxyApiTokenUrl/);
  assert.match(app, /galaxyApiTokenRequired/);
  assert.doesNotMatch(app, /focused-run-review-primary/);
});
