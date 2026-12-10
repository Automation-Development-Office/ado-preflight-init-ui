/**
 * O5.1a.1 — tools inventory drives readiness; recommended 4.22 patch default; oc same-minor.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadServerFunctions } from './helpers/serverFunctions.mjs';
import {
  buildInstallHandoff,
  toolsFromInventory,
  buildArtifactInventory
} from '../src/installHandoff.mjs';
import { recommendedDefaultRelease, RECOMMENDED_INSTALL_MINOR } from '../src/openshiftReleaseCatalog.mjs';
import { evaluateVersion } from '../src/installToolsCatalog.mjs';

const server = loadServerFunctions([
  'validateAgentInstaller',
  'generateAgentInstallerFiles',
  'buildAgentInstallHandoff'
]);
const clone = (value) => JSON.parse(JSON.stringify(value));
const plain = clone;
const FIXTURES = new URL('./fixtures/openshift-install/', import.meta.url);
const CONNECTED = JSON.parse(fs.readFileSync(new URL('connected-4.18.input.json', FIXTURES), 'utf8'));
const NOW = new Date('2026-12-08T12:00:00Z');
const BASE = { ...CONNECTED, openshift_version: '4.22.24' };

function inventoryMissing() {
  return {
    tools: [
      { id: 'openshift-install', requirement: 'required', state: 'not_available', stateLabel: 'Not available', detected: null },
      {
        id: 'oc',
        requirement: 'required',
        state: 'available_image',
        stateLabel: 'Available',
        detected: {
          version: '5.0.0',
          versionStatus: 'mismatch',
          versionReason: '5.0.0 is not release 4.22',
          source: 'image',
          locationLabel: '/usr/local/bin/oc'
        }
      },
      { id: 'oc-mirror', requirement: 'optional', state: 'not_available', stateLabel: 'Not available', detected: null }
    ]
  };
}

function inventoryReady() {
  return {
    tools: [
      {
        id: 'openshift-install',
        requirement: 'required',
        state: 'available_verified',
        stateLabel: 'Prepared',
        detected: {
          version: '4.22.24',
          versionStatus: 'match',
          source: 'managed',
          trustLabel: 'Publisher signed',
          locationLabel: 'managed storage'
        }
      },
      {
        id: 'oc',
        requirement: 'required',
        state: 'available_verified',
        stateLabel: 'Prepared',
        detected: {
          version: '4.22.24',
          versionStatus: 'match',
          source: 'managed',
          trustLabel: 'Publisher signed',
          locationLabel: 'managed storage'
        }
      },
      { id: 'oc-mirror', requirement: 'optional', state: 'not_available', stateLabel: 'Not available', detected: null }
    ]
  };
}

test('recommended default is the latest exact 4.22 patch, distinct from latest GA 5.0', () => {
  const recommended = recommendedDefaultRelease(undefined, NOW);
  assert.equal(RECOMMENDED_INSTALL_MINOR, '4.22');
  assert.equal(recommended.minor, '4.22');
  assert.match(recommended.version, /^4\.22\.\d+$/);
  assert.notEqual(recommended.version, '4.22');
  assert.equal(recommended.latestGaMinor, '5.0');
});

test('oc same-minor rejects 5.0 against OpenShift 4.22', () => {
  assert.equal(evaluateVersion('oc', '5.0.0', '4.22.24').status, 'mismatch');
  assert.equal(evaluateVersion('oc', '4.22.1', '4.22.24').status, 'match');
});

test('tools inventory marks installer missing and oc incompatible without inventing Ready', () => {
  const summary = toolsFromInventory(inventoryMissing(), { disconnected: false });
  assert.equal(summary.summaryStatus, 'needs_configuration');
  assert.equal(summary.rows.find((row) => row.toolId === 'openshift-install').status, 'missing');
  assert.match(summary.rows.find((row) => row.toolId === 'oc').statusNote, /Incompatible/);
});

test('verified managed tools are referenced; boot media stays pending_external', () => {
  const items = buildArtifactInventory({
    config: BASE,
    generated: {
      installConfig: 'a: 1',
      agentConfig: 'b: 2',
      artifacts: { checksums: {}, imageset: null, transfer: 't', postInstall: {} }
    },
    disconnected: false,
    prerequisites: null,
    validationOk: true,
    toolsInventory: inventoryReady()
  });
  assert.equal(items.find((item) => item.id === 'tool-openshift-install').status, 'referenced');
  assert.match(items.find((item) => item.id === 'tool-openshift-install').detail, /Installation Console|Generate.*ISO/i);
  assert.equal(items.find((item) => item.id === 'boot-iso').status, 'pending_external');
});

test('handoff summary is compact and lists missing installer attention', () => {
  const validation = plain(server.validateAgentInstaller(clone(BASE), { disconnected: false, now: NOW }));
  assert.equal(validation.valid, true, (validation.errors || []).join('\n'));
  const generated = plain(server.generateAgentInstallerFiles(clone(BASE), { disconnected: false, now: NOW, maskSecrets: true }));
  const handoff = buildInstallHandoff({
    config: validation.config,
    rawInput: BASE,
    validation,
    generated,
    disconnected: false,
    toolsInventory: inventoryMissing()
  });
  assert.equal(handoff.summary.methodLabel, 'Agent-based Installer');
  assert.equal(handoff.summary.release, '4.22.24');
  assert.equal(handoff.summary.connectivity, 'Connected');
  assert.equal(handoff.summary.bootMediaStatus, 'Not created');
  assert.equal(handoff.summary.installationReady, false);
  assert.ok(handoff.summary.attention.some((item) => item.id === 'tool-openshift-install'));
  assert.equal(handoff.tools.status, 'needs_configuration');
  assert.equal(handoff.media.iso.stages.find((stage) => stage.id === 'tools').status, 'pending');
  assert.equal(handoff.media.iso.stages.find((stage) => stage.id === 'created').status, 'pending');

  const ready = plain(server.buildAgentInstallHandoff(clone(BASE), {
    disconnected: false,
    now: NOW,
    toolsInventory: inventoryReady()
  }));
  assert.equal(ready.media.iso.stages.find((stage) => stage.id === 'tools').status, 'done');
  assert.equal(ready.summary.toolsStatus, 'Prepared');
  assert.equal(ready.summary.bootMediaStatus, 'Not created');
  assert.equal(ready.summary.installationReady, false);
});
