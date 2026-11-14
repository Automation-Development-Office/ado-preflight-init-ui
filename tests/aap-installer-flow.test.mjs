import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AAP_INSTALLER_STAGES,
  aapInstallOutcome,
  aapInstallReview,
  nextAapInstallerStage,
  previousAapInstallerStage
} from '../src/aapInstallerFlow.mjs';

test('AAP installer stages are Target then Configure only', () => {
  assert.deepEqual(AAP_INSTALLER_STAGES.map(stage => stage.id), [
    'target', 'configure'
  ]);
  assert.equal(nextAapInstallerStage('target'), 'configure');
  assert.equal(nextAapInstallerStage('configure'), null);
  assert.equal(previousAapInstallerStage('configure'), 'target');
  assert.equal(previousAapInstallerStage('target'), 'target');
});

test('OpenShift review keeps target fields and reports connection gaps', () => {
  const review = aapInstallReview({
    aap: { vault_password: 'vault', admin_password: 'admin', version: '27' },
    openshift: { api_host: '', token: '' },
    pre_installs: { aap: { install_target: 'openshift', license_mode: 'none' } },
    component_config: { aap: { install_target: 'openshift', namespace: '', deployment_version: '2.7' } }
  });
  assert.equal(review.target, 'openshift');
  assert.ok(review.lines.some(line => line.includes('OpenShift')));
  assert.ok(review.missing.includes('OpenShift API host'));
  assert.ok(review.missing.includes('OpenShift API token'));
  assert.ok(review.missing.includes('Namespace'));
  assert.equal(review.ready, false);
});

test('Standalone review keeps RHEL fields and does not require OpenShift API', () => {
  const review = aapInstallReview({
    aap: { vault_password: 'vault', admin_password: 'admin' },
    openshift: { api_host: '', token: '' },
    pre_installs: {
      aap: {
        install_target: 'rhel',
        standalone_hostname: 'aap-vm.example.com',
        aap_setup_ssh_user: 'cloud-user',
        aap_setup_ssh_password: 'secret'
      }
    },
    component_config: {
      aap: {
        install_target: 'rhel',
        standalone_hostname: 'aap-vm.example.com',
        deployment_version: '2.6'
      }
    }
  });
  assert.equal(review.target, 'rhel');
  assert.ok(review.lines.some(line => line.includes('Standalone')));
  assert.ok(review.lines.some(line => line.includes('aap-vm.example.com')));
  assert.equal(review.missing.includes('OpenShift API host'), false);
  assert.equal(review.ready, true);
});

test('switching target in the review source does not invent OpenShift requirements for RHEL', () => {
  const source = {
    aap: { vault_password: 'vault', admin_password: 'admin' },
    openshift: { api_host: 'https://api.example.com:6443', token: 'tok' },
    pre_installs: {
      aap: {
        install_target: 'openshift',
        standalone_hostname: 'kept-vm.example.com',
        aap_setup_ssh_user: 'cloud-user',
        aap_setup_ssh_password: 'secret'
      }
    },
    component_config: {
      aap: {
        install_target: 'openshift',
        namespace: 'aap',
        standalone_hostname: 'kept-vm.example.com',
        deployment_version: '2.7'
      }
    }
  };
  source.pre_installs.aap.install_target = 'rhel';
  source.component_config.aap.install_target = 'rhel';
  const review = aapInstallReview(source);
  assert.equal(review.target, 'rhel');
  assert.ok(review.lines.some(line => line.includes('kept-vm.example.com')));
  assert.equal(review.missing.includes('Namespace'), false);
});

test('scaffold and playbook outcomes are not readiness claims', () => {
  const scaffold = aapInstallOutcome('scaffold');
  assert.match(scaffold.detail, /not installed yet/i);
  const playbooks = aapInstallOutcome('playbooks');
  assert.match(playbooks.title, /automation finished/i);
  assert.match(playbooks.detail, /not a health check/i);
  assert.equal(/AAP is ready/i.test(`${playbooks.title} ${playbooks.detail}`), false);
});
