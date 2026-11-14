import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { visiblePlatformOptions } from '../src/profileSelection.mjs';

const appJsx = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');

test('RHBK OpenShift options show Install and hide the VM install', () => {
  assert.deepEqual(
    visiblePlatformOptions(
      'rhbk',
      'openshift',
      ['install', 'standalone', 'client', 'client_scopes']
    ),
    ['install', 'client', 'client_scopes']
  );
});

test('RHBK form defaults exporter off and does not auto-check client scopes', () => {
  assert.match(appJsx, /login_events_exporter_enabled: false/);
  assert.match(appJsx, /Optional Keycloak monitoring for login\/logout status/);
  assert.match(appJsx, /Check Install RHBK to deploy Keycloak/);
  assert.match(appJsx, /rhbk: \['install', 'standalone', 'realm', 'client'/);
  assert.doesNotMatch(
    appJsx,
    /component_options\.rhbk\.push\('client_scopes'\)/
  );
});

test('RHBK tab gates install, connection, and OAuth inherit by selection', () => {
  assert.match(appJsx, /Existing Keycloak connection/);
  assert.match(appJsx, /rhbkShowsInstall\(selected\)/);
  assert.match(appJsx, /rhbkShowsExistingConnection\(selected\)/);
  assert.match(appJsx, /Inherited from RHBK/);
  assert.match(appJsx, /Edit the Keycloak connection on the RHBK tab/);
  assert.doesNotMatch(appJsx, /Keycloak hostname \(optional override\)/);
  assert.doesNotMatch(appJsx, /showOpenshiftInstall = !showStandalone/);
});
