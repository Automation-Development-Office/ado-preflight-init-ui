/**
 * Grafana OIDC must keep saved RHBK configuration through normalize/prune
 * without selecting RHBK. Generated vars are checked against the sibling overlay.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { loadServerFunctions } from './helpers/serverFunctions.mjs';
import { resolveRunPlan } from '../src/runPlan.mjs';
import { playbookAllowedForSelection } from '../src/playbookRunnerMapping.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OVERLAY = path.join(
  HERE, '..', '..', 'ado', 'roles', 'bootstrap_generate_env_vars', 'files',
  'overlay_preflight_component_values.py'
);

const serverFns = loadServerFunctions([
  'pruneInactiveComponentApps',
  'normalizePreflightPayload',
  'pruneSelectedPayload',
  'selectedComponentAppsFrom'
]);

const ADMIN = 'CANARY-grafana-supporting-admin';
const SECRET = 'CANARY-grafana-supporting-secret';

function wizard({ aapEnabled = true, skipTls = true } = {}) {
  return {
    environment: 'dev',
    aap: {
      enabled: aapEnabled,
      hostname: aapEnabled ? 'https://aap.example' : '',
      organization: 'DEV',
      admin_password: 'CANARY-admin',
      vault_password: 'CANARY-vault',
      galaxy_setup_enabled: false
    },
    openshift: {
      api_host: 'https://api.ocp.example:6443',
      token: 'CANARY-ocp',
      apps_domain: 'apps.ocp.example',
      skip_tls_verify: skipTls
    },
    git: { auto_push: false, vars_only: false, branch: 'main', token: 'CANARY-git' },
    components: ['openshift'],
    component_apps: {
      openshift: ['grafana'], rhel: [], patching: [], aws: [], provision: [], satellite: []
    },
    component_options: { grafana: ['oidc'] },
    component_config: {
      grafana: {
        hostname: 'grafana.apps.ocp.example',
        admin_password: 'grafana-admin',
        oidc: {
          enabled: true,
          keycloak_url: 'https://keycloak.apps.ocp.example',
          realm: 'rhdev',
          client_id: 'grafana-client',
          client_secret: SECRET,
          skip_tls_verify: skipTls,
          verify_ssl: !skipTls
        }
      },
      rhbk: {
        hostname: 'keycloak.apps.ocp.example',
        realm: 'rhdev',
        admin_user: 'admin',
        admin_password: ADMIN,
        skip_tls_verify: skipTls
      }
    }
  };
}

function runOverlay(preflight) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'grafana-oidc-overlay-'));
  const envDir = path.join(tmp, 'env');
  fs.mkdirSync(envDir);
  const jsonPath = path.join(tmp, 'preflight.json');
  fs.writeFileSync(jsonPath, JSON.stringify(preflight));
  const result = spawnSync('python3', [OVERLAY], {
    env: {
      ...process.env,
      ADO_PREFLIGHT_JSON: jsonPath,
      ADO_ENV_DIR: envDir,
      ADO_SELECTED_COMPONENTS: JSON.stringify(['grafana'])
    },
    encoding: 'utf8'
  });
  return { result, envDir, tmp };
}

test('normalize and prune keep supporting RHBK without selecting it', () => {
  const data = wizard();
  const plan = resolveRunPlan({ data, scope: { mode: 'wizard' }, selection: 'strict' });
  const copy = JSON.parse(JSON.stringify(plan.effectiveData));
  serverFns.pruneInactiveComponentApps(copy);
  serverFns.normalizePreflightPayload(copy);
  const apps = serverFns.selectedComponentAppsFrom(copy);
  serverFns.pruneSelectedPayload(copy, apps);
  assert.ok(!apps.includes('rhbk'));
  assert.equal(copy.component_config.rhbk.realm, 'rhdev');
  assert.equal(copy.component_config.rhbk.admin_password, ADMIN);
  assert.equal(copy.component_options.rhbk, undefined);
  assert.equal(
    playbookAllowedForSelection('playbooks/rhbk/ado-deploy-client-bootstrap.yml', copy),
    false
  );
});

test('generated vars inherit saved RHBK and Grafana TLS in Using AAP and Without AAP', () => {
  if (!fs.existsSync(OVERLAY)) {
    assert.fail(`sibling collection overlay missing: ${OVERLAY}`);
  }
  for (const aapEnabled of [true, false]) {
    const { result, envDir, tmp } = runOverlay(wizard({ aapEnabled, skipTls: true }));
    try {
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const grafanaText = fs.readFileSync(path.join(envDir, 'vars_grafana.yml'), 'utf8');
      assert.match(grafanaText, /issuer:\s*https:\/\/keycloak\.apps\.ocp\.example\/realms\/rhdev/);
      assert.match(grafanaText, /verify_ssl:\s*false/);
      assert.match(grafanaText, /skip_tls_verify:\s*true/);
      assert.doesNotMatch(grafanaText, new RegExp(ADMIN));
      const rhbkText = fs.readFileSync(path.join(envDir, 'vars_rhbk.yml'), 'utf8');
      assert.match(rhbkText, /rhbk_hostname:\s*keycloak\.apps\.ocp\.example/);
      assert.match(rhbkText, /rhbk_realm:\s*rhdev/);
      const vaultText = fs.readFileSync(path.join(envDir, 'vault_rhbk.yml'), 'utf8');
      assert.match(vaultText, new RegExp(ADMIN));
      assert.doesNotMatch(grafanaText, /rhbk_clients:/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
});

test('manual Grafana OIDC keeps the pasted issuer when RHBK is not selected', () => {
  if (!fs.existsSync(OVERLAY)) {
    assert.fail(`sibling collection overlay missing: ${OVERLAY}`);
  }
  const data = wizard();
  delete data.component_config.rhbk;
  data.component_config.grafana.oidc = {
    enabled: true,
    issuer_manual: true,
    client_id: 'grafana-client',
    client_secret: SECRET,
    issuer: 'https://sso.corp.example.test/realms/corp',
    issuer_manual: true,
    skip_tls_verify: false,
    verify_ssl: true
  };
  const { result, envDir, tmp } = runOverlay(data);
  try {
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const grafanaText = fs.readFileSync(path.join(envDir, 'vars_grafana.yml'), 'utf8');
    assert.match(grafanaText, /issuer:\s*https:\/\/sso\.corp\.example\.test\/realms\/corp/);
    assert.match(grafanaText, /verify_ssl:\s*true/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
