import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReviewModel } from '../src/reviewModel.mjs';

test('platforms are not apps: openshift apps become items', () => {
  const m = buildReviewModel({
    data: {
      environment: 'dev',
      components: ['openshift'],
      component_apps: { openshift: ['grafana', 'gitlab'] },
      aap: { git_url: 'https://git/x.git', version: '26' },
      git: { auto_push: true }
    }
  });
  const labels = m.items.map(i => i.label);
  assert.ok(labels.includes('Grafana'));
  assert.ok(labels.includes('GitLab'));
  assert.ok(m.overview.platforms.includes('openshift'));
  assert.equal(m.overview.selectedCount, 2);
  assert.equal(m.items.find(i => i.id === 'grafana').category, 'Applications');
  assert.equal(m.overview.aapMode, 'Already have AAP');
  assert.equal(m.executionStatus, 'idle');
});

test('storage_class expands to NFS CSI Storage with live install summary', () => {
  const m = buildReviewModel({
    data: {
      environment: 'DEV',
      components: ['openshift'],
      component_apps: { openshift: [] },
      component_options: { openshift: ['storage_class'] },
      openshift: {
        storage_class_nfs: true,
        install_nfs_during_bootstrap: true,
        nfs_storage_class_name: 'nfs-csi',
        nfs_create_test_pvc: true
      }
    },
    bootstrapStatus: 'running'
  });
  const opt = m.items.find(i => i.id === 'nfs_csi');
  assert.ok(opt, 'expected nfs_csi review item');
  assert.equal(opt.kind, 'option');
  assert.equal(opt.label, 'NFS CSI Storage');
  assert.equal(opt.category, 'OpenShift configuration');
  assert.equal(opt.platform, 'openshift');
  assert.match(opt.configSummary, /Install during Bootstrap: Yes/);
  assert.match(opt.configSummary, /StorageClass: nfs-csi/);
  assert.match(opt.configSummary, /Target: DEV OpenShift/);
  assert.match(opt.configSummary, /Test PVC: Enabled/);
  assert.equal(m.executionStatus, 'running');
});

test('secrets are masked in configSummary', () => {
  const m = buildReviewModel({
    data: {
      components: ['openshift'],
      component_apps: { openshift: ['grafana'] },
      component_config: { grafana: { hostname: 'g.apps.example', admin_password: 'hunter2', oauth_token: '' } }
    }
  });
  const s = m.items[0].configSummary;
  assert.ok(!s.includes('hunter2'));
  assert.ok(s.includes('hostname: g.apps.example'));
  assert.ok(s.includes('admin_password: (set)'));
  assert.ok(s.includes('oauth_token: (empty)'));
});

test('validation issues map to items and readiness', () => {
  const m = buildReviewModel({
    data: {
      components: ['openshift'],
      component_apps: { openshift: ['grafana', 'acm'] },
      component_config: {
        grafana: { admin_password: '' },
        acm: { channel: 'release-2.17' }
      }
    },
    validationIssues: { core: [], components: ['grafana:Admin password'], git: ['Git URL'] }
  });
  assert.equal(m.items.find(i => i.id === 'grafana').validation, 'issue');
  assert.equal(m.items.find(i => i.id === 'acm').validation, 'ok');
  assert.equal(m.readiness.length, 2);
  assert.deepEqual(m.readiness.map(r => r.step), ['components', 'git']);
});

test('Not using AAP hides version in overview', () => {
  const m = buildReviewModel({
    data: {
      components: ['openshift'],
      component_apps: { openshift: ['acm'] },
      aap: { enabled: false, version: '26', git_url: 'https://git/x.git' }
    }
  });
  assert.equal(m.overview.aapMode, 'Not using AAP');
  assert.equal(m.overview.aapVersion, '');
});

test('empty selection yields no items', () => {
  const m = buildReviewModel({ data: {}, bootstrapStatus: 'idle' });
  assert.deepEqual(m.items, []);
  assert.deepEqual(m.readiness, []);
  assert.equal(m.overview.selectedCount, 0);
  assert.equal(m.preview.estimateLabel, 'Expected (estimate)');
});
