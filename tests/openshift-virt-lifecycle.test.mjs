import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applySharedBulkSettings,
  bulkConfigFrom,
  cloneBulkVm,
  generateBulkVms,
  openshiftVirtSelectedOptions,
  removeBulkVm,
  validateBulkVms
} from '../src/openshiftVirtLifecycle.mjs';
import { playbookAllowedForSelection } from '../src/playbookRunnerMapping.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const app = fs.readFileSync(path.join(HERE, '..', 'src/App.jsx'), 'utf8');

const single = {
  namespace: 'ado-built-vm',
  source_name: 'rhel9',
  preference: 'rhel.9',
  instance_type: 'custom',
  cpu_cores: 2,
  memory: '4Gi',
  storage_class: 'nfs-storage',
  root_disk_size: '40Gi',
  network_mode: 'bridge',
  cloud_user: 'cloud-user',
  prefix_length: 24,
  bulk: {
    name_prefix: 'rhel-vm',
    count: 3,
    start_index: 1,
    index_width: 2,
    dns_domain: 'vms.example.test',
    start_ip: '192.0.2.10',
    end_ip: '192.0.2.12',
    use_static_ip: true,
    vms: []
  }
};

test('older exports without virt options still mean Single VM', () => {
  assert.deepEqual(openshiftVirtSelectedOptions({}), ['single_vm']);
  assert.deepEqual(
    openshiftVirtSelectedOptions({ component_options: { openshift_virt: ['bulk_vm'] } }),
    ['bulk_vm']
  );
});

test('generated bulk names, hostnames and IPs follow the range', () => {
  const vms = generateBulkVms(single);
  assert.equal(vms.length, 3);
  assert.deepEqual(vms.map((vm) => vm.vm_name), ['rhel-vm-01', 'rhel-vm-02', 'rhel-vm-03']);
  assert.equal(vms[0].hostname, 'rhel-vm-01.vms.example.test');
  assert.deepEqual(vms.map((vm) => vm.static_ip), ['192.0.2.10', '192.0.2.11', '192.0.2.12']);
  assert.equal(vms[0].storage_class, 'nfs-storage');
});

test('validation catches duplicates, overlapping IPs, short ranges and existing VMs', () => {
  const cfg = {
    ...single,
    bulk: {
      ...single.bulk,
      vms: [
        { vm_name: 'rhel-vm-01', namespace: 'ado-built-vm', static_ip: '192.0.2.10', storage_class: 'nfs-storage' },
        { vm_name: 'rhel-vm-01', namespace: 'ado-built-vm', static_ip: '192.0.2.10', storage_class: 'nfs-storage' }
      ]
    }
  };
  const result = validateBulkVms(cfg, {
    perNamespace: {
      'ado-built-vm': {
        virtualMachines: { items: [{ name: 'rhel-vm-01' }] },
        vmCountLimit: { hard: 1, used: 1, quota: 'vms' }
      }
    }
  });
  const joined = result.problems.join(' ');
  assert.match(joined, /Duplicate VM name/);
  assert.match(joined, /Overlapping IP/);
  assert.match(joined, /already exists/);
  assert.match(result.notes.join(' '), /cannot prove/);
});

test('clone keeps unique fields empty and apply-shared does not rename VMs', () => {
  const vms = generateBulkVms(single);
  const cloned = cloneBulkVm(vms, 0);
  assert.equal(cloned[1].vm_name, 'rhel-vm-01-copy');
  assert.equal(cloned[1].static_ip, '');
  const removed = removeBulkVm(cloned, 1);
  assert.equal(removed.length, 3);
  const shared = applySharedBulkSettings({
    ...single,
    storage_class: 'other-sc',
    bulk: { ...single.bulk, vms }
  });
  assert.equal(shared[0].vm_name, 'rhel-vm-01');
  assert.equal(shared[0].storage_class, 'other-sc');
});

test('an empty reviewed list is not ready', () => {
  const result = validateBulkVms({ ...single, bulk: bulkConfigFrom(single) });
  assert.match(result.problems.join(' '), /Generate the VM list/);
});

test('Without AAP offers the bulk playbook only when Bulk VM is selected', () => {
  const bulkPath = 'playbooks/provision/ado-provision-openshift-virt-vms-bootstrap.yml';
  const singlePath = 'playbooks/provision/ado-provision-openshift-virt-vm-bootstrap.yml';
  const both = {
    components: ['provision'],
    component_apps: { provision: ['openshift_virt'] },
    component_options: { openshift_virt: ['single_vm', 'bulk_vm'] }
  };
  const singleOnly = {
    components: ['provision'],
    component_apps: { provision: ['openshift_virt'] }
  };
  assert.equal(playbookAllowedForSelection(bulkPath, both), true);
  assert.equal(playbookAllowedForSelection(singlePath, both), true);
  assert.equal(playbookAllowedForSelection(bulkPath, singleOnly), false);
  assert.equal(playbookAllowedForSelection(singlePath, singleOnly), true);
});

test('the virt form uses Grafana-style options and tabs without renaming the Advanced template', () => {
  assert.match(app, /renderComponentOptions\(\s*'openshift_virt'/);
  assert.match(app, /setActiveOpenshiftVirtDetailTab/);
  assert.match(app, /Bulk VM Provisioning|bulk_vm/);
  assert.match(app, /Provision OpenShift Virt VM/);
  assert.match(app, /Generate VM list/);
  assert.doesNotMatch(app.slice(app.indexOf('const renderOpenshiftVirtConfig'), app.indexOf('const renderProvisionConfig')), /Launch provisioning job/);
});
