import test from 'node:test';
import assert from 'node:assert/strict';
import {
  componentDescription,
  componentReadiness,
  componentRequirementMessages,
  openshiftConnectionMissing,
  FORMERLY_EMPTY_READY_IDS,
  hasComponentValidator
} from '../src/componentReadiness.mjs';

test('unselected components are idle (not Attention Needed)', () => {
  const r = componentReadiness('rhbk', { component_config: { rhbk: {} } }, { selected: false });
  assert.equal(r.status, 'idle');
  assert.equal(r.label, '');
});

test('selected RHBK without admin password needs configuration', () => {
  const r = componentReadiness('rhbk', {
    component_config: { rhbk: { admin_password: '' } }
  }, { selected: true });
  assert.equal(r.status, 'needs');
  assert.equal(r.label, 'Attention Needed');
  assert.ok(r.missing.includes('Admin password'));
  assert.match(r.message, /required field/);
  assert.ok(Array.isArray(r.missingFields));
  assert.equal(r.missingFields[0].path, 'component_config.rhbk.admin_password');
});

test('selected Grafana with password is Ready; postgres adds DB requirement', () => {
  const ready = componentReadiness('grafana', {
    component_config: { grafana: { admin_password: 'x', database_type: 'sqlite' } }
  }, { selected: true });
  assert.equal(ready.status, 'ready');

  const needs = componentReadiness('grafana', {
    component_config: {
      grafana: { admin_password: 'x', database_type: 'postgres', database_provision: true, postgres_password: '' }
    }
  }, { selected: true });
  assert.equal(needs.status, 'needs');
  assert.ok(needs.missing.includes('PostgreSQL password'));
});

test('admin_htpasswd requires a user with name and password', () => {
  const needs = componentReadiness('admin_htpasswd', {
    openshift: { htpasswd_users: [{ name: 'admin', password: '' }] }
  }, { selected: true });
  assert.equal(needs.status, 'needs');

  const ready = componentReadiness('admin_htpasswd', {
    openshift: { htpasswd_users: [{ name: 'admin', password: 'secret' }] }
  }, { selected: true });
  assert.equal(ready.status, 'ready');
});

test('formerly empty Ready checkers are Not validated (selection alone)', () => {
  assert.equal(FORMERLY_EMPTY_READY_IDS.length, 11);
  for (const id of FORMERLY_EMPTY_READY_IDS) {
    const r = componentReadiness(id, { component_config: { [id]: {} }, openshift: {} }, { selected: true });
    assert.equal(r.status, 'unverified', id);
    assert.equal(r.label, 'Not validated', id);
    assert.equal(r.validated, false, id);
    assert.equal(hasComponentValidator(id), false, id);
  }
});

test('unknown apps without checkers are Not validated', () => {
  const unverified = componentReadiness('zabbix', { component_config: { zabbix: {} } }, { selected: true });
  assert.equal(unverified.status, 'unverified');
  assert.equal(unverified.label, 'Not validated');
  assert.equal(unverified.validated, false);
});

test('selection alone never yields Ready without a checker', () => {
  const r = componentReadiness('pega', {}, { selected: true });
  assert.notEqual(r.status, 'ready');
  assert.equal(r.status, 'unverified');
});

test('Not validated does not appear in bootstrap requirement messages', () => {
  const msgs = componentRequirementMessages({
    components: ['openshift'],
    component_apps: { openshift: ['acs', 'gitops', 'mtv'] },
    component_options: { openshift: ['discover_routes_print', 'update_pull_secret'] },
    component_config: {}
  });
  assert.deepEqual(msgs, []);
});

test('ACM Ready without observability; Needs when observability S3 incomplete', () => {
  const ready = componentReadiness('acm', {
    component_config: { acm: { channel: 'release-2.17', observability_enabled: false } }
  }, { selected: true });
  assert.equal(ready.status, 'ready');
  assert.equal(ready.validated, true);

  const needs = componentReadiness('acm', {
    component_config: {
      acm: {
        observability_enabled: true,
        observability_s3_bucket: 'acm',
        observability_s3_endpoint: '',
        observability_s3_access_key: 'ak',
        observability_s3_secret_key: ''
      }
    }
  }, { selected: true });
  assert.equal(needs.status, 'needs');
  assert.ok(needs.missing.includes('Observability S3 endpoint'));
  assert.ok(needs.missing.includes('Observability S3 secret key'));
});

test('cert_manager operator-only is Ready; issuer modes require credentials', () => {
  const operatorOnly = componentReadiness('cert_manager', {
    component_options: { cert_manager: [] },
    component_config: { cert_manager: {} }
  }, { selected: true });
  assert.equal(operatorOnly.status, 'ready');

  const acme = componentReadiness('cert_manager', {
    component_options: { cert_manager: ['idm_acme'] },
    component_config: { cert_manager: { idm_acme_directory_url: '' } }
  }, { selected: true });
  assert.equal(acme.status, 'needs');
  assert.ok(acme.missing.includes('IdM ACME directory URL'));

  const aws = componentReadiness('cert_manager', {
    component_options: { cert_manager: ['aws_pca'] },
    component_config: {
      cert_manager: {
        awspca_pca_arn: 'arn:aws:acm-pca:…',
        awspca_access_key_id: '',
        awspca_secret_access_key: 'sk'
      }
    }
  }, { selected: true });
  assert.equal(aws.status, 'needs');
  assert.ok(aws.missing.includes('AWS access key ID'));

  const custom = componentReadiness('cert_manager', {
    component_options: { cert_manager: ['custom'] },
    component_config: { cert_manager: { tls_crt: 'CERT', tls_key: '' } }
  }, { selected: true });
  assert.equal(custom.status, 'needs');
  assert.ok(custom.missing.includes('TLS private key'));
});

test('update_default_ingress requires cert_manager ingress PEMs', () => {
  const needs = componentReadiness('update_default_ingress', {
    component_config: { cert_manager: { update_default_ingress: true } }
  }, { selected: true });
  assert.equal(needs.status, 'needs');
  assert.ok(needs.missing.includes('Ingress wildcard TLS certificate'));
  assert.ok(needs.missing.includes('Ingress wildcard TLS private key'));
  assert.ok(needs.missing.includes('Ingress issuing CA / chain'));

  const ready = componentReadiness('update_default_ingress', {
    component_config: {
      cert_manager: {
        update_default_ingress: true,
        trust_ca_clusterwide: true,
        ingress_tls_crt: 'CRT',
        ingress_tls_key: 'KEY',
        ingress_ca_crt: 'CA'
      }
    }
  }, { selected: true });
  assert.equal(ready.status, 'ready');

  const noCa = componentReadiness('update_default_ingress', {
    component_config: {
      cert_manager: {
        trust_ca_clusterwide: false,
        ingress_tls_crt: 'CRT',
        ingress_tls_key: 'KEY'
      }
    }
  }, { selected: true });
  assert.equal(noCa.status, 'ready');
});

test('IDM uses component_options; server/AD require credentials; client-only does not', () => {
  const noOpts = componentReadiness('idm', {
    component_options: { idm: [] },
    component_config: { idm: {} }
  }, { selected: true });
  assert.equal(noOpts.status, 'needs');
      assert.ok(noOpts.missing.includes('Select at least one IdM option'));

  const clientOnly = componentReadiness('idm', {
    component_options: { idm: ['idm_client_tools'] },
    component_config: { idm: { hostname: 'idm.example.com' } }
  }, { selected: true });
  assert.equal(clientOnly.status, 'ready');

  const server = componentReadiness('idm', {
    component_options: { idm: ['idm_server_install'] },
    component_config: {
      idm: { hostname: 'idm.example.com', domain: 'example.com', realm: 'EXAMPLE.COM' }
    }
  }, { selected: true });
  assert.equal(server.status, 'needs');
  assert.ok(server.missing.includes('Admin password'));
  assert.ok(server.missing.includes('Directory Manager password'));

  const ad = componentReadiness('idm', {
    component_options: { idm: ['idm_ad_trust_install'] },
    component_config: {
      idm: {
        hostname: 'idm.example.com',
        admin_password: 'ipa',
        ad_domain: 'ad.example.com',
        ad_dc_hostname: 'dc.ad.example.com',
        ad_admin: 'Administrator',
        ad_admin_password: ''
      }
    }
  }, { selected: true });
  assert.equal(ad.status, 'needs');
  assert.ok(ad.missing.includes('AD admin password'));
});

test('AAP install path validates credentials; day-2 AAP is Not validated', () => {
  const day2 = componentReadiness('aap', {
    pre_installs: { install_aap: false },
    component_config: { aap: { namespace: 'aap' } },
    aap: {}
  }, { selected: true });
  assert.equal(day2.status, 'unverified');
  assert.equal(hasComponentValidator('aap', { pre_installs: { install_aap: false } }), false);

  const installNeeds = componentReadiness('aap', {
    pre_installs: { install_aap: true, aap: { install_target: 'openshift' } },
    component_config: { aap: { namespace: 'aap' } },
    openshift: { api_host: '', token: '' },
    aap: { admin_password: '' }
  }, { selected: true });
  assert.equal(installNeeds.status, 'needs');
  assert.ok(installNeeds.missing.includes('AAP admin password'));
  assert.ok(installNeeds.missing.includes('OpenShift API host'));
  assert.ok(installNeeds.missing.includes('OpenShift API token'));

  const installReady = componentReadiness('aap', {
    pre_installs: { install_aap: true, aap: { install_target: 'openshift' } },
    component_config: {
      aap: {
        namespace: 'aap',
        // Hub defaults on with file storage — provide Default Storage Class.
        storage: 'nfs-csi',
        install_hub: true,
        hub_storage_type: 'file',
        database_type: 'managed',
        postgres_storage: 'synology-iscsi-storage',
        postgres_storage_size: '20Gi'
      }
    },
    openshift: { api_host: 'https://api.example:6443', token: 'tok' },
    aap: { admin_password: 'secret' }
  }, { selected: true });
  assert.equal(installReady.status, 'ready');

  const installReadyHubS3 = componentReadiness('aap', {
    pre_installs: { install_aap: true, aap: { install_target: 'openshift' } },
    component_config: {
      aap: {
        namespace: 'aap',
        storage: '',
        install_hub: true,
        hub_storage_type: 'S3',
        hub_s3_secret: 'hub-s3-secret',
        hub_s3_bucket: 'dev-aap-hub',
        hub_s3_region: 'us-east-1',
        hub_s3_endpoint: 'https://minio-api-minio.apps.ocp-dev.dev.rhlab',
        database_type: 'managed',
        postgres_storage: 'synology-iscsi-storage',
        postgres_storage_size: '20Gi'
      }
    },
    openshift: { api_host: 'https://api.example:6443', token: 'tok' },
    aap: { admin_password: 'secret' }
  }, { selected: true });
  assert.equal(installReadyHubS3.status, 'ready');

  const rhelNeeds = componentReadiness('aap', {
    pre_installs: { install_aap: true, aap: { install_target: 'rhel' } },
    component_config: { aap: { standalone_hostname: '', aap_setup_ssh_user: 'root' } },
    aap: { admin_password: 'secret' }
  }, { selected: true });
  assert.equal(rhelNeeds.status, 'needs');
  assert.ok(rhelNeeds.missing.includes('RHEL / VM hostname'));
  assert.ok(rhelNeeds.missing.includes('SSH password or private key'));
});

test('openshiftConnectionMissing when platform selected', () => {
  assert.deepEqual(openshiftConnectionMissing({ components: [] }), []);
  assert.deepEqual(openshiftConnectionMissing({
    components: ['openshift'],
    openshift: { api_host: '', token: '' }
  }), ['OpenShift API URL', 'OpenShift API Token']);
  const missing = openshiftConnectionMissing({
    components: ['openshift'],
    openshift: { api_host: 'https://api.example:6443', token: '' }
  });
  assert.deepEqual(missing, ['OpenShift API Token']);
  assert.deepEqual(openshiftConnectionMissing({
    components: ['openshift'],
    openshift: { api_host: 'https://api.example:6443', token: 'tok' }
  }), []);
});

test('componentRequirementMessages lists selected Needs gaps only', () => {
  const msgs = componentRequirementMessages({
    components: ['openshift'],
    component_apps: { openshift: ['rhbk', 'acm', 'acs'] },
    component_config: {
      rhbk: { admin_password: '' },
      acm: { observability_enabled: true }
    }
  });
  assert.ok(msgs.some(m => m.startsWith('rhbk:')));
  assert.ok(msgs.some(m => m.startsWith('acm:')));
  assert.ok(!msgs.some(m => m.startsWith('acs:')));
});

test('componentDescription covers common apps', () => {
  assert.match(componentDescription('grafana'), /Grafana/);
  assert.match(componentDescription('oauth_rhbk'), /OAuth/);
});
