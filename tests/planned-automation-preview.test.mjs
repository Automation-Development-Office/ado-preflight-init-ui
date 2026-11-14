import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPlannedItemPreviewText,
  plannedItemExecutionPhase
} from '../src/plannedAutomationPreview.mjs';
import { playbookAllowedForSelection } from '../src/playbookRunnerMapping.mjs';
import { redactSecrets, isSensitiveKey } from '../log-redact.js';

test('NFS Install during Bootstrap preview warns about cluster mutation', () => {
  const data = {
    environment: 'dev',
    openshift: {
      api_host: 'https://api.ocp-dev.dev.rhlab:6443',
      install_nfs_during_bootstrap: true,
      nfs_server: '192.168.2.7',
      nfs_share: '/volume1/OpenShiftDev',
      nfs_storage_class_name: 'nfs-csi',
      nfs_create_test_pvc: true
    }
  };
  const phase = plannedItemExecutionPhase('nfs_csi', data);
  assert.equal(phase.runsDuringBootstrap, true);
  assert.match(phase.badge, /Runs during Bootstrap/);
  const text = buildPlannedItemPreviewText({
    item: { id: 'nfs_csi', label: 'Configure NFS Storage' },
    data,
    operationLabel: 'Configure OpenShift'
  });
  assert.match(text, /Planned Automation preview/);
  assert.match(text, /may modify the target cluster/i);
  assert.doesNotMatch(text, /^ansible-playbook /m);
  assert.match(text, /nfs-csi/);
});

test('NFS playbook-only mode does not claim Bootstrap mutation', () => {
  const phase = plannedItemExecutionPhase('nfs_csi', {
    openshift: { install_nfs_during_bootstrap: false }
  });
  assert.equal(phase.runsDuringBootstrap, false);
});

test('stale HTPasswd playbook is not allowed for NFS-only selection', () => {
  const data = {
    component_options: { openshift: ['storage_class', 'nfs_csi'] },
    component_apps: { openshift: [] },
    openshift: { storage_class_nfs: true }
  };
  assert.equal(
    playbookAllowedForSelection(
      'playbooks/openshift/ado-create-htpass-user-bootstrap.yml',
      data,
      { component: 'admin_htpasswd' }
    ),
    false
  );
  assert.equal(
    playbookAllowedForSelection(
      'playbooks/openshift/ado-install-nfs-csi-bootstrap.yml',
      data,
      { component: 'nfs_csi' }
    ),
    true
  );
});

test('bind_credential is redacted in structured and text log paths', () => {
  assert.equal(isSensitiveKey('bind_credential'), true);
  const scrubbed = redactSecrets({
    openshift: {
      ldap_auth: {
        bind_dn: 'cn=Directory Manager',
        bind_credential: 'knuckle01'
      }
    }
  });
  assert.equal(scrubbed.openshift.ldap_auth.bind_credential, '[redacted]');
  assert.equal(scrubbed.openshift.ldap_auth.bind_dn, 'cn=Directory Manager');
});
