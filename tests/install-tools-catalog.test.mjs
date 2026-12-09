import test from 'node:test';
import assert from 'node:assert/strict';
import {
  officialFile,
  workstationDownloads,
  evaluateVersion,
  versionPolicyText,
  runtimeArchitecture,
  releaseKind,
  toolsContract,
  TOOL_IDS
} from '../src/installToolsCatalog.mjs';

test('official download URLs use the exact release and mirror.openshift.com', () => {
  const file = officialFile({ tool: 'openshift-install', release: '4.22.24', architecture: 'amd64' });
  assert.equal(file.file, 'openshift-install-linux-4.22.24.tar.gz');
  assert.match(file.url, /^https:\/\/mirror\.openshift\.com\/pub\/openshift-v4\/x86_64\/clients\/ocp\/4\.22\.24\//);
  assert.equal(officialFile({ tool: 'openshift-install', release: '4.22' }), null);
  assert.equal(officialFile({ tool: 'oc-mirror', release: '4.22.24', os: 'mac' }), null);
});

test('workstation downloads list platforms and never invent a patch', () => {
  const minor = workstationDownloads({ release: '4.22', platform: 'linux-amd64' });
  assert.equal(minor.exact, false);
  assert.ok(minor.tools.every((tool) => tool.available === false));
  const exact = workstationDownloads({ release: '4.22.24', platform: 'linux-amd64' });
  assert.equal(exact.exact, true);
  assert.equal(exact.tools.find((tool) => tool.tool === 'openshift-install').available, true);
});

test('version policy: installer exact, oc and oc-mirror same-minor', () => {
  assert.match(versionPolicyText('openshift-install', '4.22.24'), /Exactly 4\.22\.24/);
  assert.equal(evaluateVersion('openshift-install', '4.22.24', '4.22.24').status, 'match');
  assert.equal(evaluateVersion('openshift-install', '4.22.23', '4.22.24').status, 'mismatch');
  assert.equal(evaluateVersion('oc', '5.0.3', '4.22.24').status, 'mismatch', 'oc 5.0 is not assumed compatible with OpenShift 4.22');
  assert.equal(evaluateVersion('oc', '4.22.1', '4.22.24').status, 'match');
  assert.equal(evaluateVersion('oc', '4.21.1', '4.22.24').status, 'mismatch');
  assert.equal(evaluateVersion('oc-mirror', '4.22.1', '4.22.24').status, 'match');
  assert.equal(evaluateVersion('oc-mirror', '5.0.3', '4.22.24').status, 'mismatch');
});

test('runtime architecture mapping and contract ids are stable', () => {
  assert.equal(runtimeArchitecture({ arch: 'x64' }), 'amd64');
  assert.equal(runtimeArchitecture({ arch: 'arm64' }), 'arm64');
  assert.equal(releaseKind('4.22.24'), 'exact');
  assert.equal(releaseKind('4.22'), 'minor');
  const contract = toolsContract();
  assert.deepEqual(contract.tools.map((tool) => tool.id), [...TOOL_IDS]);
  assert.ok(contract.trustLevels.some((level) => level.id === 'integrity-only' && level.executable === false));
  assert.ok(contract.trustLevels.some((level) => level.id === 'publisher-signed' && level.executable === true));
});
