/**
 * Nov 13 11:00 → Nov 14 recovery inventory — source + test assertions only.
 * Does NOT claim live OpenShift deployment success.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { installReadyHelpers } from './helpers/installAapDiscovery.mjs';
import {
  AAP_INSTALL_COMPONENT_DEFAULTS,
  resolveAapInstallFlags,
  resolveAapHubFileStorageClass,
  resolveAapPostgresStorageClassResolution,
  assessPostgresStorageCompatibility,
  assessHubFileStorageCompatibility
} from '../src/aapInstallComponents.mjs';
import {
  resolvePreferredOperation,
  buildBootstrapConsoleSummary,
  listInstallAapComponentLabels
} from '../src/executionContext.mjs';
import {
  JSON_DOWNLOAD_MENU_ORDER,
  applyImportedCredentialPipeline,
  buildJsonExportPayload
} from '../src/preflightJsonCredentials.mjs';
import {
  gitPersonalAccessTokenRequirement,
  listRequiredSecretGaps,
  hasConfiguredSecret
} from '../src/preflightSecrets.mjs';
import { operationReviewCanContinue, isInstallConfigureOperation } from '../src/quickOperationRecap.mjs';
import {
  OCP_ACCESS_OPTIONS,
  OCP_STORAGE_OPTIONS,
  OCP_NETWORKING_OPTIONS,
  OCP_ADO_OPERATOR_APPS
} from '../src/openshiftConfigureFlow.mjs';

const require = createRequire(import.meta.url);
const { GIT_FORM_DEFAULTS } = require('../git-tls.js');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const app = readFileSync(join(root, 'src/App.jsx'), 'utf8');
const bar = readFileSync(join(root, 'src/ExecutionSummary.jsx'), 'utf8')
  + readFileSync(join(root, 'src/executionSummary.mjs'), 'utf8');

const classes = [
  { name: 'nfs-csi', provisioner: 'nfs.csi.k8s.io', default: true },
  { name: 'synology-iscsi-storage', provisioner: 'csi.san.synology.com' }
];

test('Quick Actions: dedicated Install AAP / OpenShift / Configure workspaces wired', () => {
  assert.match(app, /openQuickAction\('install-aap'\)/);
  assert.match(app, /openQuickAction\('install-openshift'\)/);
  assert.match(app, /openQuickAction\('configure-openshift'\)/);
  assert.match(app, /openQuickAction\('configure-aap'\)/);
  assert.match(app, /saveQuickActionAndContinueToReview/);
  assert.equal(isInstallConfigureOperation('install-aap'), true);
});

test('Ownership: Install AAP survives null UI focus via payload; EDA off by default', () => {
  const data = {
    pre_installs: { install_aap: true },
    component_config: {
      aap: {
        install_controller: true,
        install_hub: true,
        install_eda: false,
        storage: 'nfs-csi',
        hub_storage_type: 'file'
      }
    },
    openshift: { api_host: 'https://api.ocp-dev.dev.rhlab:6443' },
    environment: 'prod',
    components: [],
    aap: { enabled: false, admin_password: 'a', vault_password: 'v' },
    git: { auto_push: false, token: '' }
  };
  assert.equal(resolvePreferredOperation({ data }), 'install-aap');
  assert.deepEqual(listInstallAapComponentLabels(data), ['Controller', 'Automation Hub']);
  assert.equal(AAP_INSTALL_COMPONENT_DEFAULTS.install_eda, false);
  assert.equal(resolveAapInstallFlags(data.component_config.aap).install_eda, false);
  const summary = buildBootstrapConsoleSummary({ data, activeQuickOperation: null });
  assert.equal(summary.hideFullWizardComponentCount, true);
  assert.match(summary.selectionDetail, /Controller/);
  assert.equal(summary.targetApiHost, 'https://api.ocp-dev.dev.rhlab:6443');
  assert.equal(summary.environmentName, 'prod');
  assert.match(bar, /Environment/);
  assert.match(bar, /Target OpenShift API/);
});

test('Git defaults: auto_push on, skip TLS on; PAT only when auto_push', () => {
  assert.equal(GIT_FORM_DEFAULTS.auto_push, true);
  assert.equal(GIT_FORM_DEFAULTS.skip_tls_verify, true);
  assert.equal(
    gitPersonalAccessTokenRequirement({ git: { auto_push: false, token: '' } }, 'install-aap').required,
    false
  );
  assert.equal(
    gitPersonalAccessTokenRequirement({ git: { auto_push: true, token: '' } }, 'install-aap').required,
    true
  );
});

test('JSON Download: With Secrets first; With Secrets restores PAT', () => {
  assert.equal(JSON_DOWNLOAD_MENU_ORDER[0].includeSecrets, true);
  assert.equal(JSON_DOWNLOAD_MENU_ORDER[1].includeSecrets, false);
  assert.match(app, /Download JSON — With Secrets/);
  assert.match(app, /JSON_EXPORT_WITH_SECRETS_CONFIRM/);
  const withIdx = app.indexOf('Download JSON — With Secrets');
  const withoutIdx = app.indexOf('Download JSON — Without Secrets');
  assert.ok(withIdx > 0 && withoutIdx > withIdx);

  const live = {
    git: { token: 'glpat-INVENTORY', auto_push: true },
    aap: { admin_password: 'a', vault_password: 'v' },
    openshift: { token: 'sha256~t', api_host: 'https://api.example:6443' },
    component_config: {
      aap: {
        storage: 'nfs-csi',
        postgres_storage: 'synology-iscsi-storage',
        hub_storage_type: 'file',
        install_hub: true,
        install_controller: true
      }
    },
    pre_installs: { install_aap: true }
  };
  const file = buildJsonExportPayload(live, { includeSecrets: true });
  const { data } = applyImportedCredentialPipeline({
    defaults: { git: { token: '' }, aap: {}, openshift: {}, component_config: { aap: {} } },
    normalized: file,
    liveBefore: {},
    rawImported: file
  });
  assert.equal(data.git.token, 'glpat-INVENTORY');
  assert.equal(data.component_config.aap.storage, 'nfs-csi');
  assert.equal(data.component_config.aap.postgres_storage, 'synology-iscsi-storage');
});

test('Install AAP storage: Hub file default, Postgres override/fallback, NFS yellow, Hub RWX', () => {
  assert.equal(AAP_INSTALL_COMPONENT_DEFAULTS.hub_storage_type, 'file');
  assert.equal(
    resolveAapHubFileStorageClass({ storage: 'nfs-csi', hub_storage_override: false }),
    'nfs-csi'
  );
  assert.deepEqual(
    resolveAapPostgresStorageClassResolution({
      storage: 'nfs-csi',
      postgres_storage: 'synology-iscsi-storage'
    }),
    { className: 'synology-iscsi-storage', source: 'explicit' }
  );
  assert.deepEqual(
    resolveAapPostgresStorageClassResolution({ storage: 'nfs-csi', postgres_storage: '' }),
    { className: 'nfs-csi', source: 'general' }
  );
  const nfs = assessPostgresStorageCompatibility({
    className: 'nfs-csi',
    storageClasses: classes,
    databaseType: 'managed'
  });
  assert.equal(nfs.status, 'incompatible');
  assert.match(nfs.message, /warning|NFS/i);
  const hub = assessHubFileStorageCompatibility({
    className: 'nfs-csi',
    storageClasses: classes,
    storageType: 'file'
  });
  assert.equal(hub.status, 'likely');
  assert.match(app, /Database Configuration/);
  assert.match(app, /Inherited from General/);
  assert.match(app, /assessHubFileStorageCompatibility/);
});

test('Review ≡ execution readiness for Install AAP', () => {
  const data = {
    environment: 'dev',
    aap: { enabled: false, admin_password: 'a', vault_password: 'v' },
    git: { auto_push: false, token: '' },
    openshift: { api_host: 'https://api.ocp-dev.dev.rhlab:6443', token: 't' },
    pre_installs: { install_aap: true, aap: { install_target: 'openshift' } },
    component_config: {
      aap: {
        namespace: 'aap',
        // Install AAP gate: Discover ran (inventory in the helpers) and a mode is chosen.
        install_mode: 'fresh',
        storage: 'nfs-csi',
        install_controller: true,
        install_hub: true,
        hub_storage_type: 'file',
        database_type: 'managed',
        postgres_storage: 'synology-iscsi-storage',
        postgres_storage_size: '20Gi'
      }
    }
  };
  const helpers = installReadyHelpers(data);
  assert.equal(operationReviewCanContinue('install-aap', data, helpers), true);
  assert.deepEqual(listRequiredSecretGaps(data, { preferredOperation: 'install-aap' }), []);
});

test('Previously working Configure OpenShift options still registered (no deploy claim)', () => {
  const accessIds = OCP_ACCESS_OPTIONS.map((o) => o.id);
  const storageIds = OCP_STORAGE_OPTIONS.map((o) => o.id);
  const netIds = OCP_NETWORKING_OPTIONS.map((o) => o.id);
  const ops = OCP_ADO_OPERATOR_APPS.map((o) => o.id);
  assert.ok(accessIds.includes('admin_htpasswd'));
  assert.ok(netIds.includes('update_default_ingress'));
  assert.ok(storageIds.includes('storage_class') || storageIds.some((id) => /nfs|iscsi|storage/i.test(id)));
  // Storage class option enables NFS CSI / iSCSI drivers in Configure OpenShift UI.
  assert.match(app, /nfs_csi|NFS CSI/);
  assert.match(app, /iscsi_csi|Synology iSCSI|synology-iscsi/);
  assert.ok(ops.includes('cert_manager') || app.includes('cert_manager'));
  assert.ok(existsSync(join(root, 'tests/default-ingress-payload.test.mjs')));
  assert.ok(existsSync(join(root, 'tests/nfs-version-options.test.mjs')));
  assert.ok(existsSync(join(root, 'tests/openshift-configure-flow.test.mjs')));
});

test('Small UI behaviors from Nov 13–14 still in source', () => {
  // Secret Show/Hide remask
  assert.match(app, /SECRET_REVEAL_MS|toggleSecretRevealed|renderSecretTextInput/);
  // Simulation mode on Step 6
  assert.match(app, /Simulation/);
  assert.match(app, /simulationMode/);
  // Minimal footprint decoupled from Hub/EDA
  assert.match(app, /minimal_footprint/);
  assert.match(app, /Minimal footprint/);
  // NFS version options
  assert.match(app, /NFS_VERSION_OPTIONS|nfsVersion|nfsvers/);
  // Hub S3 detect / ListBuckets
  assert.ok(existsSync(join(root, 'src/hubS3SecretDetect.mjs')));
  assert.ok(existsSync(join(root, 'src/hubS3ListBuckets.mjs')));
  assert.match(app, /hubS3Detect|Auto-Detect|ListBuckets|listBuckets/i);
  // Assistant offline
  assert.match(app, /AdoAssistant|assistantOpen|ADO Assistant/);
  assert.ok(existsSync(join(root, 'docs/ADO_ASSISTANT.md')));
  // Persistence of Quick Action id
  assert.match(app, /activeQuickOperation/);
  assert.match(readFileSync(join(root, 'src/wizardDraftStore.mjs'), 'utf8'), /activeQuickOperation/);
  // Red blockers vs yellow warnings (Hub/Postgres)
  assert.match(app, /#c9190b/);
  assert.match(app, /#f0ad4e|#8a6d3b/);
  // MinIO Skip Keycloak TLS
  assert.match(app, /keycloak_verify_ssl|Skip Keycloak TLS|rhbk_verify_ssl/);
  // Failure Ask seeding
  assert.match(app, /buildFailureAssistantAsk|Ask Assistant|assistantSeedAsk/);
  // Console progress freeze / isolation
  assert.ok(existsSync(join(root, 'src/consoleRunProgress.mjs')));
  assert.ok(existsSync(join(root, 'src/bootstrapRunIsolation.mjs')));
});

test('Browser drafts never store plaintext PAT; hasConfiguredSecret rejects placeholders', () => {
  assert.equal(hasConfiguredSecret('[redacted]'), false);
  assert.equal(hasConfiguredSecret('glpat-x'), true);
  assert.match(app, /stripSecretsForBrowserPersistence/);
});

test('Phase 4 forgotten Nov 13–14 UI behaviors still present', () => {
  // Install AAP layout: sections, licensing, component tabs
  assert.match(app, /ado-install-aap-section-title|Database Configuration/);
  assert.match(app, /license_mode/);
  assert.match(app, /rhn_auth_method/);
  assert.match(app, /install_controller|install_hub|install_eda/);
  // Hub S3 Operator contract + discovery UX
  assert.match(app, /hub_s3_endpoint/);
  assert.match(app, /Use Existing Secret/);
  assert.match(app, /Auto-Detect|hubS3Detect|ListBuckets/i);
  assert.ok(existsSync(join(root, 'src/hubS3SecretDetect.mjs')));
  assert.ok(existsSync(join(root, 'src/hubS3ListBuckets.mjs')));
  // Review ≡ Bootstrap readiness (sidebar from real status, not visit)
  const arch = readFileSync(join(root, 'src/wizardArchitecture.mjs'), 'utf8');
  assert.match(arch, /wizardExecutionStepStatus/);
  assert.match(arch, /STEP_STATUS/);
  // Cluster confirm modal was deliberately removed
  assert.doesNotMatch(app, /installTargetConfirmOpen/);
  // Admin/secret flex Show control
  assert.match(app, /ado-secret-input|renderSecretTextInput/);
  // S3 region Advanced for MinIO / resolveHubS3RegionField
  assert.match(
    readFileSync(join(root, 'src/aapInstallComponents.mjs'), 'utf8') + app,
    /resolveHubS3RegionField|HUB_S3_REGION/
  );
  // Docs for Hub/Postgres storage
  assert.ok(existsSync(join(root, 'docs/troubleshooting/aap-hub-file-storage.md')));
  assert.ok(existsSync(join(root, 'docs/troubleshooting/aap-postgres-storage.md')));
  assert.ok(existsSync(join(root, 'docs/troubleshooting/aap-hub-minio-s3.md')));
});
