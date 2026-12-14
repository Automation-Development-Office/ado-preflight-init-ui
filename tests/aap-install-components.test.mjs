/**
 * Install AAP component selection, tabs, minimal footprint, Hub storage checks.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AAP_INSTALL_COMPONENT_DEFAULTS,
  AAP_MINIMAL_FOOTPRINT_PROFILE,
  aapInstallHasSelectedComponent,
  aapInstallTabEnabled,
  applyAapInstallFlagChange,
  assessHubFileStorageCompatibility,
  ensureActiveAapInstallTab,
  expectedAapOcpInstallComponents,
  resolveAapDefaultStorageClass,
  resolveAapHubFileStorageClass,
  resolveAapInstallFlags,
  resolveAapMinimalFootprintSettings,
  aapInstallReviewExtraLines
} from '../src/aapInstallComponents.mjs';
import { aapInstallReview } from '../src/aapInstallerFlow.mjs';

const root = dirname(fileURLToPath(import.meta.url));

test('defaults: Controller+Hub on, EDA off, empty General storage', () => {
  assert.equal(AAP_INSTALL_COMPONENT_DEFAULTS.install_controller, true);
  assert.equal(AAP_INSTALL_COMPONENT_DEFAULTS.install_hub, true);
  assert.equal(AAP_INSTALL_COMPONENT_DEFAULTS.install_eda, false);
  // Storage class is operator-selected / discovered — never a lab default.
  assert.equal(AAP_INSTALL_COMPONENT_DEFAULTS.storage, '');
  assert.equal(AAP_INSTALL_COMPONENT_DEFAULTS.hub_storage_override, false);
  assert.equal(AAP_INSTALL_COMPONENT_DEFAULTS.minimal_footprint, false);
});

test('empty cfg resolves Controller+Hub on and EDA off', () => {
  const flags = resolveAapInstallFlags({});
  assert.equal(flags.install_controller, true);
  assert.equal(flags.install_hub, true);
  assert.equal(flags.install_eda, false);
  assert.equal(flags.install_lightspeed, false);
});

test('explicit false in JSON is preserved (not overwritten by defaults)', () => {
  const flags = resolveAapInstallFlags({
    install_controller: false,
    install_hub: false,
    install_eda: true
  });
  assert.equal(flags.install_controller, false);
  assert.equal(flags.install_hub, false);
  assert.equal(flags.install_eda, true);
});

test('minimal footprint alone (legacy) disables Hub/EDA; explicit install_* wins', () => {
  const legacy = resolveAapInstallFlags({ minimal_footprint: true });
  assert.equal(legacy.install_controller, true);
  assert.equal(legacy.install_hub, false);
  assert.equal(legacy.install_eda, false);

  const both = resolveAapInstallFlags({
    minimal_footprint: true,
    install_controller: true,
    install_hub: true,
    install_eda: false
  });
  assert.equal(both.minimal_footprint, true);
  assert.equal(both.install_hub, true);
  assert.equal(both.install_eda, false);
});

test('component tabs enable only when selected; General always on', () => {
  const hubOnly = {
    install_controller: false,
    install_hub: true,
    install_eda: false
  };
  assert.equal(aapInstallTabEnabled('general', hubOnly), true);
  assert.equal(aapInstallTabEnabled('controller', hubOnly), false);
  assert.equal(aapInstallTabEnabled('hub', hubOnly), true);
  assert.equal(aapInstallTabEnabled('eda', hubOnly), false);

  const controllerOnly = {
    install_controller: true,
    install_hub: false,
    install_eda: false
  };
  assert.equal(aapInstallTabEnabled('controller', controllerOnly), true);
  assert.equal(aapInstallTabEnabled('hub', controllerOnly), false);
  assert.equal(aapInstallTabEnabled('eda', controllerOnly), false);

  const edaOnly = {
    install_controller: false,
    install_hub: false,
    install_eda: true
  };
  assert.equal(aapInstallTabEnabled('eda', edaOnly), true);
  assert.equal(aapInstallTabEnabled('controller', edaOnly), false);
  assert.equal(aapInstallTabEnabled('hub', edaOnly), false);
});

test('deselecting active component tab falls back to General', () => {
  const flags = {
    install_controller: true,
    install_hub: false,
    install_eda: false
  };
  assert.equal(ensureActiveAapInstallTab('hub', flags), 'general');
  assert.equal(ensureActiveAapInstallTab('eda', flags), 'general');
  assert.equal(ensureActiveAapInstallTab('controller', flags), 'controller');
  assert.equal(ensureActiveAapInstallTab('general', flags), 'general');
});

test('at least one component must remain selected', () => {
  const flags = {
    install_controller: true,
    install_hub: false,
    install_eda: false,
    install_lightspeed: false
  };
  assert.equal(aapInstallHasSelectedComponent(flags), true);
  assert.equal(applyAapInstallFlagChange(flags, 'install_controller', false), null);
  const next = applyAapInstallFlagChange(flags, 'install_hub', true);
  assert.ok(next);
  assert.equal(next.install_hub, true);
  assert.equal(next.install_controller, true);
});

test('switching selections preserves draft values in cfg object', () => {
  const cfg = {
    install_controller: true,
    install_hub: true,
    install_eda: false,
    hub_storage_size: '40Gi',
    hub_s3_secret: 'kept-secret',
    eda_replicas: 2,
    replicas: 3
  };
  const hubOff = applyAapInstallFlagChange(resolveAapInstallFlags(cfg), 'install_hub', false);
  assert.ok(hubOff);
  assert.equal(hubOff.install_hub, false);
  // Underlying draft keys remain on cfg (UI keeps them; flags only gate tabs/bootstrap).
  assert.equal(cfg.hub_storage_size, '40Gi');
  assert.equal(cfg.hub_s3_secret, 'kept-secret');
  assert.equal(cfg.eda_replicas, 2);
  assert.equal(cfg.replicas, 3);
});

test('minimal footprint applies thin supported profile without disabling components', () => {
  const cfg = {
    minimal_footprint: true,
    install_controller: true,
    install_hub: true,
    install_eda: true,
    replicas: 3,
    eda_replicas: 2,
    controller_projects_persistence: false
  };
  const flags = resolveAapInstallFlags(cfg);
  assert.equal(flags.install_hub, true);
  assert.equal(flags.install_eda, true);
  const minimal = resolveAapMinimalFootprintSettings(cfg);
  assert.equal(minimal.active, true);
  assert.equal(minimal.controllerReplicas, 1);
  assert.equal(minimal.edaReplicas, 1);
  assert.equal(minimal.createPreloadData, false);
  assert.equal(minimal.projectsPersistence, false);
  assert.ok(minimal.applied.length >= 3);
  assert.ok(minimal.notApplied.some(n => /CPU\/memory/i.test(n)));
  assert.equal(AAP_MINIMAL_FOOTPRINT_PROFILE.id, 'aap-ocp-install-thin-replicas');

  const expected = expectedAapOcpInstallComponents(cfg);
  assert.equal(expected.aap_ocp_install_controller.install, true);
  assert.equal(expected.aap_ocp_install_controller.replicas, 1);
  assert.equal(expected.aap_ocp_install_controller.create_preload_data, false);
  assert.equal(expected.aap_ocp_install_hub.install, true);
  assert.equal(expected.aap_ocp_install_eda.install, true);
  assert.equal(expected.aap_ocp_install_eda.replicas, 1);
  assert.equal(expected.platformDisabledWhenInstallFalse, true);
});

test('disabling Hub or EDA sets install false in expected generated vars', () => {
  const hubOff = expectedAapOcpInstallComponents({
    install_controller: true,
    install_hub: false,
    install_eda: true
  });
  assert.equal(hubOff.aap_ocp_install_hub.install, false);
  assert.equal(hubOff.aap_ocp_install_controller.install, true);
  assert.equal(hubOff.aap_ocp_install_eda.install, true);

  const edaOff = expectedAapOcpInstallComponents({
    install_controller: true,
    install_hub: true,
    install_eda: false
  });
  assert.equal(edaOff.aap_ocp_install_eda.install, false);
  assert.equal(edaOff.aap_ocp_install_hub.install, true);

  const controllerOnly = expectedAapOcpInstallComponents({
    install_controller: true,
    install_hub: false,
    install_eda: false
  });
  assert.deepEqual(
    [
      controllerOnly.aap_ocp_install_controller.install,
      controllerOnly.aap_ocp_install_hub.install,
      controllerOnly.aap_ocp_install_eda.install
    ],
    [true, false, false]
  );
});

test('Hub storage inherits General unless override is set', () => {
  const base = { storage: 'nfs-csi', hub_storage_override: false };
  assert.equal(resolveAapDefaultStorageClass(base), 'nfs-csi');
  assert.equal(resolveAapHubFileStorageClass(base), 'nfs-csi');

  const overridden = {
    storage: 'nfs-csi',
    hub_storage_override: true,
    hub_storage_class: 'example-iscsi-storage'
  };
  assert.equal(resolveAapHubFileStorageClass(overridden), 'example-iscsi-storage');
});

test('Hub storage assessment: NFS heuristic is likely (yellow); RWX evidence is compatible', () => {
  const classes = [
    { name: 'nfs-csi', provisioner: 'nfs.csi.k8s.io' },
    { name: 'example-iscsi-storage', provisioner: 'csi.example-iscsi.example.com' },
    { name: 'mystery-sc', provisioner: 'vendor.example.com/mystery' }
  ];
  const nfs = assessHubFileStorageCompatibility({
    className: 'nfs-csi',
    storageClasses: classes,
    storageType: 'file'
  });
  assert.equal(nfs.status, 'likely');
  assert.equal(nfs.verified, false);
  assert.equal(nfs.requireVerification, true);

  const verified = assessHubFileStorageCompatibility({
    className: 'nfs-csi',
    storageClasses: classes,
    storageType: 'file',
    rwxEvidence: [{
      storageClassName: 'nfs-csi',
      phase: 'Bound',
      accessModes: ['ReadWriteMany']
    }]
  });
  assert.equal(verified.status, 'compatible');
  assert.equal(verified.verified, true);

  const iscsi = assessHubFileStorageCompatibility({
    className: 'example-iscsi-storage',
    storageClasses: classes,
    storageType: 'file'
  });
  assert.equal(iscsi.status, 'incompatible');
  assert.equal(iscsi.requireVerification, true);
  assert.match(iscsi.message, /ReadWriteMany|RWX|iSCSI/i);

  const unknown = assessHubFileStorageCompatibility({
    className: 'mystery-sc',
    storageClasses: classes,
    storageType: 'file'
  });
  assert.equal(unknown.status, 'unknown');
  assert.equal(unknown.requireVerification, true);
  assert.match(unknown.message, /Cannot establish|Do not assume/i);

  const missingFromRefresh = assessHubFileStorageCompatibility({
    className: 'typed-but-not-listed',
    storageClasses: classes,
    storageType: 'file'
  });
  assert.equal(missingFromRefresh.status, 'unknown');
  assert.equal(missingFromRefresh.requireVerification, true);
});

test('JSON round-trip preserves component and storage selections', () => {
  const exported = {
    pre_installs: { install_aap: true },
    component_config: {
      aap: {
        deployment_version: '2.7',
        namespace: 'aap',
        storage: 'nfs-csi',
        minimal_footprint: true,
        install_controller: true,
        install_hub: true,
        install_eda: false,
        hub_storage_override: true,
        hub_storage_class: 'example-iscsi-storage',
        hub_storage_size: '40Gi'
      }
    }
  };
  const roundTrip = JSON.parse(JSON.stringify(exported));
  const cfg = roundTrip.component_config.aap;
  assert.equal(cfg.minimal_footprint, true);
  assert.equal(cfg.install_hub, true);
  assert.equal(cfg.install_eda, false);
  assert.equal(resolveAapHubFileStorageClass(cfg), 'example-iscsi-storage');
});

test('Review lists components, minimal profile, and Hub storage warnings', () => {
  const cfg = {
    namespace: 'aap',
    storage: 'nfs-csi',
    minimal_footprint: true,
    install_controller: true,
    install_hub: true,
    install_eda: false,
    hub_storage_override: true,
    hub_storage_class: 'example-iscsi-storage'
  };
  const review = aapInstallReview({
    pre_installs: { install_aap: true, aap: { install_target: 'openshift' } },
    openshift: { api_host: 'https://api.example:6443', token: 't' },
    aap: { admin_password: 'x', vault_password: 'v' },
    component_config: {
      aap: {
        ...cfg,
        database_type: 'managed',
        postgres_storage: 'example-iscsi-storage',
        postgres_storage_size: '20Gi'
      }
    }
  });
  const blob = review.lines.join('\n');
  assert.match(blob, /Controller=yes/);
  assert.match(blob, /Hub=yes/);
  assert.match(blob, /EDA=no/);
  assert.match(blob, /Minimal footprint: yes/);
  assert.match(blob, /create_preload_data=false/);
  assert.match(blob, /PostgreSQL StorageClass: example-iscsi-storage/);

  const withClasses = aapInstallReviewExtraLines({
    ...cfg,
    postgres_storage: 'example-iscsi-storage'
  }, {
    storageClasses: [
      { name: 'example-iscsi-storage', provisioner: 'csi.example-iscsi.example.com' }
    ]
  }).join('\n');
  assert.match(withClasses, /Hub storage check: incompatible/);
  assert.match(withClasses, /PostgreSQL storage check: compatible/);
});

test('App wires component-aware tabs, General sections, conditional licensing, Advanced wipe', () => {
  const appSrc = readFileSync(join(root, '../src/App.jsx'), 'utf8');
  assert.match(appSrc, /assessHubFileStorageCompatibility/);
  assert.match(appSrc, /Hub storage check:/);
  assert.match(appSrc, /Inherited from General/);
  assert.match(appSrc, /ensureAapInstallHubStorageDefaults/);
  assert.match(appSrc, /single-replica Controller\/EDA/);
  assert.match(appSrc, /reduce Operator CPU\/memory/);
  assert.match(appSrc, /create_preload_data=false/);
  assert.match(appSrc, /aapInstallTabEnabled/);
  assert.match(appSrc, /ensureActiveAapInstallTab/);
  assert.match(appSrc, /applyAapInstallFlagChange/);
  assert.match(appSrc, /AAP Administrator & Vault Credentials/);
  assert.match(appSrc, /renderAapAdministratorAndVaultCredentials/);
  assert.match(appSrc, /Admin Password is required/);
  assert.match(appSrc, /install-aap-admin-password-error/);
  assert.match(appSrc, /renderOpenShiftConnectionTestControls/);
  assert.match(appSrc, /Database Configuration/);
  assert.match(appSrc, /PostgreSQL StorageClass \(Optional\)/);
  assert.match(appSrc, /Leave blank to use the General StorageClass/);
  assert.match(appSrc, /assessPostgresStorageCompatibility/);
  assert.match(appSrc, /resolveAapPostgresStorageClassResolution/);
  assert.match(appSrc, /Advanced Installation Options/);
  assert.match(appSrc, /Wipe stale AAP Postgres/);
  assert.match(appSrc, /ado-install-aap-nav/);
  assert.match(appSrc, /inlineToggle:\s*true/);
  assert.match(appSrc, /Legacy RHN credentials are available under Advanced/);
  // General-only shared fields: credentials appear with includeCredentials, not on Controller/Hub/EDA tabs.
  assert.match(appSrc, /includeCredentials/);
  assert.match(appSrc, /No repeated General fields/);
  // Disabled tabs stay visible.
  assert.match(appSrc, /is-disabled/);
  assert.match(appSrc, /aria-disabled=\{disabled\}/);
  // Admin/Vault password export uses live Install draft; secrets export is explicit.
  assert.match(appSrc, /resolveLiveFormSource/);
  assert.match(appSrc, /stripSecretsForBrowserPersistence/);
  assert.match(appSrc, /Download JSON — With Secrets/);
  assert.match(appSrc, /Download JSON — Without Secrets/);
  assert.match(appSrc, /Download Encrypted JSON/);
  assert.match(appSrc, /ado-secret-input-toggle/);
  assert.match(appSrc, /renderSecretTextInput\(\s*'aap\.vault_password'/);
});
