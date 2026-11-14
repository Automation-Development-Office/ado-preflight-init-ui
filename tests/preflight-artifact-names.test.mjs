import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

import {
  artifactFilename,
  buildArtifactBasename,
  collectArtifactComponents,
  createArtifactSession,
  deriveArtifactComponentSegment,
  deriveArtifactOperation,
  deriveArtifactProfile,
  friendlyArtifactLabel,
  sanitizeFilenameToken,
  uniquifyArtifactBasename,
  utcTimestamp
} from '../src/preflightArtifactNames.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const load = name => JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8'));
const fixedNow = new Date(Date.UTC(2026, 10, 13, 0, 34, 48));

describe('preflight artifact naming', () => {
  it('sanitizes env and uses UTC timestamps', () => {
    assert.equal(sanitizeFilenameToken('PROD Lab'), 'prod-lab');
    assert.equal(utcTimestamp(fixedNow), '20261113-003448');
  });

  it('names Install AAP with no components', () => {
    const payload = load('install-aap-import.json');
    const base = buildArtifactBasename({
      payload,
      preferredOperation: 'install-aap',
      now: fixedNow
    });
    assert.equal(base, 'ado-preflight-prod-aap-no-components-20261113-003448');
    assert.equal(artifactFilename(base, 'json'), `${base}.json`);
    assert.equal(artifactFilename(base, 'secrets-json'), `${base}-secrets.json`);
  });

  it('names single OpenShift option: ingress-certificate', () => {
    const payload = {
      environment: 'dev',
      components: ['openshift'],
      component_apps: { openshift: [] },
      component_options: { openshift: ['update_default_ingress'] },
      selected_component_apps: ['grafana', 'gitlab', 'rhbk']
    };
    assert.deepEqual(collectArtifactComponents(payload), ['update_default_ingress']);
    assert.equal(deriveArtifactProfile(payload), 'openshift');
    assert.equal(deriveArtifactComponentSegment(payload), 'ingress-certificate');
    assert.equal(
      buildArtifactBasename({ payload, now: fixedNow }),
      'ado-preflight-dev-openshift-ingress-certificate-20261113-003448'
    );
  });

  it('names nfs-csi from storage_class + nfs flag', () => {
    const payload = {
      environment: 'dev',
      components: ['openshift'],
      component_apps: { openshift: [] },
      component_options: { openshift: ['storage_class'] },
      openshift: { storage_class_nfs: true, storage_class_iscsi: false }
    };
    assert.equal(
      buildArtifactBasename({ payload, now: fixedNow }),
      'ado-preflight-dev-openshift-nfs-csi-20261113-003448'
    );
  });

  it('joins 2–3 component slugs and uses multi for more', () => {
    const two = {
      environment: 'dev',
      components: ['openshift'],
      component_apps: { openshift: [] },
      component_options: { openshift: ['storage_class', 'update_default_ingress'] },
      openshift: { storage_class_nfs: true }
    };
    assert.equal(
      buildArtifactBasename({ payload: two, now: fixedNow }),
      'ado-preflight-dev-openshift-ingress-certificate-nfs-csi-20261113-003448'
    );

    const many = {
      environment: 'dev',
      components: ['openshift', 'rhel'],
      component_apps: {
        openshift: ['grafana', 'gitlab', 'rhbk', 'acm'],
        rhel: ['idm']
      },
      component_options: { openshift: [] }
    };
    assert.equal(deriveArtifactProfile(many), 'multi-platform');
    assert.equal(deriveArtifactComponentSegment(many), 'multi-5-components');
    assert.equal(
      buildArtifactBasename({ payload: many, now: fixedNow }),
      'ado-preflight-dev-multi-platform-multi-5-components-20261113-003448'
    );
  });

  it('ignores stale selected_component_apps for the filename', () => {
    const payload = {
      environment: 'dev',
      components: ['openshift'],
      component_apps: { openshift: ['grafana'] },
      component_options: { openshift: [] },
      selected_component_apps: ['gitlab', 'rhbk', 'acm', 'acs', 'quay']
    };
    assert.equal(
      buildArtifactBasename({ payload, now: fixedNow }),
      'ado-preflight-dev-openshift-grafana-20261113-003448'
    );
  });

  it('never puts secrets or hostnames in the basename', () => {
    const payload = {
      environment: 'dev',
      components: ['openshift'],
      component_apps: { openshift: ['grafana'] },
      component_config: {
        grafana: { hostname: 'grafana.apps.secret.example', admin_password: 'hunter2' }
      },
      aap: { oauth_token: 'tok-live', hostname: 'https://aap.secret.example' },
      git: { token: 'ghp_live' }
    };
    const base = buildArtifactBasename({ payload, now: fixedNow });
    assert.equal(base, 'ado-preflight-dev-openshift-grafana-20261113-003448');
    assert.ok(!/hunter2|ghp_|tok-live|secret\.example|apps\./i.test(base));
  });

  it('keeps deriveArtifactOperation for Run History labels', () => {
    const payload = load('configure-hub.json');
    assert.equal(deriveArtifactOperation(payload), 'configure-hub');
    assert.match(
      friendlyArtifactLabel({
        operation: 'configure-hub',
        environment: 'prod',
        when: fixedNow
      }),
      /Configure AAP Hub · PROD/
    );
  });

  it('includes simulation before the timestamp', () => {
    const payload = { environment: 'prod', pre_installs: { install_aap: true } };
    const base = buildArtifactBasename({
      payload,
      preferredOperation: 'install-aap',
      simulation: true,
      now: fixedNow
    });
    assert.equal(base, 'ado-preflight-prod-aap-no-components-simulation-20261113-003448');
  });

  it('uses the same basename for redacted and secrets exports', () => {
    const payload = {
      environment: 'dev',
      components: ['openshift'],
      component_apps: { openshift: ['grafana'] }
    };
    const session = createArtifactSession({ payload, now: fixedNow, runId: 'abc123' });
    assert.equal(session.base, 'ado-preflight-dev-openshift-grafana-20261113-003448');
    assert.equal(artifactFilename(session.base, 'json'), `${session.base}.json`);
    assert.equal(artifactFilename(session.base, 'secrets-json'), `${session.base}-secrets.json`);
    const used = new Set([session.base]);
    assert.equal(
      uniquifyArtifactBasename(session.base, { usedNames: used, runId: 'abc123' }),
      `${session.base}-abc123`
    );
  });
});
