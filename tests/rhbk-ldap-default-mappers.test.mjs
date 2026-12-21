import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ADO = join(ROOT, '..', 'ado');

test('Preflight RHBK defaults keep optional sync verification off', () => {
  const app = readFileSync(join(ROOT, 'src/App.jsx'), 'utf8');
  assert.match(app, /federation_verify_sync: false/);
  assert.match(app, /data-testid="rhbk-federation-verify-sync"/);
  assert.match(app, /Use detected FreeIPA \/ IdM directory type/);
  assert.match(app, /rhbk-ldap-adopt-detected-vendor/);
});

test('packaged collection playbooks still call federation and mapper roles', () => {
  const federation = join(ADO, 'roles/bootstrap_generate_playbook_repo/files/playbooks/rhbk/ado-realm-bootstrap.yml');
  const mapper = join(ADO, 'roles/bootstrap_generate_playbook_repo/files/playbooks/rhbk/ado-setup-mapper-bootstrap.yml');
  assert.equal(existsSync(federation), true);
  assert.equal(existsSync(mapper), true);
  assert.match(readFileSync(federation, 'utf8'), /infra\.automation_development_office\.rhbk_manage_federation/);
  assert.match(readFileSync(mapper, 'utf8'), /infra\.automation_development_office\.rhbk_setup_mapper/);
  const tasks = readFileSync(join(ADO, 'roles/rhbk_manage_federation/tasks/rhbk_manage_ldap_federation.yml'), 'utf8');
  assert.match(tasks, /remove_unspecified_mappers: false/);
  assert.match(tasks, /rhbk_federation_verify_sync/);
});
