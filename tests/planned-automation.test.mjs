import test from 'node:test';
import assert from 'node:assert/strict';
import {
  expandStoragePlannedItems,
  buildPlannedAutomationSummary,
  shouldShowPlannedAutomation
} from '../src/plannedAutomation.mjs';

function baseOcp(overrides = {}) {
  return {
    environment: 'dev',
    components: ['openshift'],
    component_apps: {
      openshift: [],
      rhel: [],
      patching: [],
      satellite: [],
      aws: [],
      provision: []
    },
    component_options: {
      openshift: ['storage_class'],
      rhel: [],
      patching: [],
      satellite: [],
      aws: [],
      provision: []
    },
    aap: { enabled: false, hostname: '' },
    openshift: {
      api_host: 'https://api.ocp-dev.dev.rhlab:6443',
      apps_domain: 'apps.ocp-dev.dev.rhlab',
      storage_class_nfs: true,
      storage_class_iscsi: false,
      nfs_include_in_workflow: false,
      install_nfs_during_bootstrap: true
    },
    ...overrides
  };
}

test('NFS CSI only expands to Configure NFS Storage (not generic Storage)', () => {
  const items = expandStoragePlannedItems(baseOcp());
  assert.deepEqual(items.map((i) => i.id), ['nfs_csi']);
  assert.equal(items[0].label, 'Configure NFS Storage');
  assert.equal(items[0].group, 'Storage');
});

test('iSCSI CSI only expands separately from NFS', () => {
  const items = expandStoragePlannedItems(baseOcp({
    openshift: {
      ...baseOcp().openshift,
      storage_class_nfs: false,
      storage_class_iscsi: true
    }
  }));
  assert.deepEqual(items.map((i) => i.id), ['iscsi_csi']);
  assert.match(items[0].label, /iSCSI/i);
});

test('both storage drivers appear as distinct planned items', () => {
  const items = expandStoragePlannedItems(baseOcp({
    openshift: {
      ...baseOcp().openshift,
      storage_class_nfs: true,
      storage_class_iscsi: true
    }
  }));
  assert.deepEqual(items.map((i) => i.id).sort(), ['iscsi_csi', 'nfs_csi']);
});

test('storage_class with no drivers shows Storage class placeholder', () => {
  const items = expandStoragePlannedItems(baseOcp({
    openshift: {
      ...baseOcp().openshift,
      storage_class_nfs: false,
      storage_class_iscsi: false
    }
  }));
  assert.deepEqual(items.map((i) => i.id), ['storage_class']);
  assert.equal(items[0].label, 'Storage class');
});

test('Configure OpenShift summary lists NFS and target API', () => {
  const summary = buildPlannedAutomationSummary({
    data: baseOcp(),
    preferredOperation: 'configure-openshift',
    bootstrapStatus: 'idle',
    bootstrapConfigStale: false
  });
  assert.ok(summary);
  assert.equal(summary.operation.label, 'Configure OpenShift');
  assert.equal(summary.environment, 'dev');
  assert.equal(summary.mode, 'No AAP');
  assert.equal(summary.target, 'https://api.ocp-dev.dev.rhlab:6443');
  assert.equal(summary.statusLabel, 'Not started');
  assert.ok(summary.items.some((i) => i.id === 'nfs_csi' && i.label === 'Configure NFS Storage'));
  assert.match(summary.footnote, /Configure OpenShift/);
  assert.match(summary.footnote, /Pending Bootstrap generation/);
});

test('HTPasswd planned item uses Admin HTPasswd label', () => {
  const summary = buildPlannedAutomationSummary({
    data: baseOcp({
      component_options: {
        ...baseOcp().component_options,
        openshift: ['admin_htpasswd']
      }
    }),
    preferredOperation: 'configure-openshift'
  });
  assert.ok(summary.items.some((i) => i.id === 'admin_htpasswd' && i.label === 'Admin HTPasswd'));
  assert.ok(!summary.items.some((i) => i.id === 'nfs_csi'));
});

test('Configure AAP shows controller + hub publish selections', () => {
  const summary = buildPlannedAutomationSummary({
    data: {
      environment: 'dev',
      components: ['openshift'],
      component_apps: { openshift: [] },
      component_options: { openshift: [] },
      openshift: { api_host: 'https://api.ocp.example:6443' },
      aap: {
        enabled: true,
        hostname: 'https://aap.example.com',
        organization: 'DEV',
        project: 'DEV-project',
        hub_publish_ado_collection: true,
        hub_publish_preflight_collections: false,
        galaxy_setup_enabled: true
      }
    },
    preferredOperation: 'configure-aap'
  });
  assert.equal(summary.operation.label, 'Configure AAP');
  assert.equal(summary.mode, 'AAP');
  assert.equal(summary.platform, 'AAP');
  assert.equal(summary.target, 'https://aap.example.com');
  assert.ok(summary.items.some((i) => i.id === 'controller_apply'));
  assert.ok(summary.items.some((i) => i.id === 'hub_publish_ado'));
  assert.ok(summary.items.some((i) => i.id === 'galaxy_setup'));
  assert.ok(!summary.items.some((i) => i.id === 'hub_publish_preflight'));
});

test('shouldShowPlannedAutomation hides when runnable plan exists and not stale', () => {
  const summary = buildPlannedAutomationSummary({
    data: baseOcp(),
    preferredOperation: 'configure-openshift'
  });
  assert.equal(shouldShowPlannedAutomation({
    summary,
    bootstrapStatus: 'complete',
    bootstrapConfigStale: false,
    hasRunnablePlaybookPlan: true
  }), false);
  assert.equal(shouldShowPlannedAutomation({
    summary,
    bootstrapStatus: 'complete',
    bootstrapConfigStale: true,
    hasRunnablePlaybookPlan: true
  }), true);
  assert.equal(shouldShowPlannedAutomation({
    summary,
    bootstrapStatus: 'idle',
    bootstrapConfigStale: false,
    hasRunnablePlaybookPlan: false
  }), true);
});

test('Install AAP OpenShift target is OpenShift API — never existing AAP Controller URL', () => {
  const summary = buildPlannedAutomationSummary({
    data: {
      environment: 'prod',
      components: [],
      component_apps: {},
      component_options: {},
      pre_installs: {
        install_aap: true,
        aap: { install_target: 'openshift' }
      },
      component_config: {
        aap: {
          install_during_bootstrap: true,
          install_target: 'openshift',
          install_controller: true,
          install_hub: true,
          storage: 'nfs-csi'
        }
      },
      openshift: { api_host: 'https://api.ocp-dev.dev.rhlab:6443' },
      // Lab default / leftover Controller URL — must not become Install target.
      aap: {
        enabled: false,
        hostname: 'https://aap-aap.apps.ocp.prod.rhlab'
      }
    },
    preferredOperation: 'install-aap',
    bootstrapStatus: 'idle',
    bootstrapConfigStale: true
  });
  assert.ok(summary);
  assert.equal(summary.operation.id, 'install-aap');
  assert.equal(summary.platform, 'OpenShift');
  assert.equal(summary.target, 'https://api.ocp-dev.dev.rhlab:6443');
  assert.notEqual(summary.target, 'https://aap-aap.apps.ocp.prod.rhlab');
  assert.equal(summary.mode, 'Install AAP (local generate)');
  // Draft diverged with no submitted run status → not "Not started" wipe wording.
  assert.equal(summary.statusLabel, 'Submitted run (draft changed)');
  assert.ok(summary.items.some((i) => i.id === 'install_aap'));
});

test('Install AAP standalone RHEL target uses standalone hostname', () => {
  const summary = buildPlannedAutomationSummary({
    data: {
      environment: 'dev',
      pre_installs: {
        install_aap: true,
        aap: {
          install_target: 'rhel',
          standalone_hostname: 'aap-vm.example.lab'
        }
      },
      component_config: {
        aap: { install_during_bootstrap: true, install_target: 'rhel' }
      },
      openshift: { api_host: 'https://api.ocp-dev.dev.rhlab:6443' },
      aap: { enabled: false, hostname: 'https://aap-aap.apps.ocp.prod.rhlab' }
    },
    preferredOperation: 'install-aap'
  });
  assert.equal(summary.platform, 'Standalone RHEL');
  assert.equal(summary.target, 'aap-vm.example.lab');
});
