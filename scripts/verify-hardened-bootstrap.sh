#!/usr/bin/env bash
# Disposable hardened-container generation-only bootstrap probe.
# Does not touch ado-preflight-init (:8099) or ado-preflight-ui (:8080).
set -euo pipefail

NAME="${NAME:-ado-preflight-secverify}"
PORT="${PORT:-18199}"
IMG="${IMG:-localhost/ado-preflight-init:latest}"
# Alternate non-root UID within typical rootless podman map (not OpenShift range).
PROBE_UID="${PROBE_UID:-1002}"
BASE="http://127.0.0.1:${PORT}"
PAYLOAD="$(mktemp /tmp/ado-secverify-XXXXXX.json)"
cleanup() {
  rm -f "${PAYLOAD}"
  podman rm -f "${NAME}" >/dev/null 2>&1 || true
}
trap cleanup EXIT

if ! podman image exists "${IMG}"; then
  echo "Image ${IMG} not found. Build redesign image first." >&2
  exit 1
fi

podman rm -f "${NAME}" >/dev/null 2>&1 || true

echo "=== Starting disposable hardened container ${NAME} (uid=${PROBE_UID}:0) ==="
podman run -d \
  --name "${NAME}" \
  --user "${PROBE_UID}:0" \
  --cap-drop=ALL \
  --security-opt no-new-privileges \
  --security-opt label=disable \
  -p "127.0.0.1:${PORT}:8080" \
  "${IMG}" >/dev/null

ready=0
for _ in $(seq 1 30); do
  if curl -fsS -o /dev/null "${BASE}/"; then
    ready=1
    break
  fi
  sleep 1
done
if [[ "${ready}" != "1" ]]; then
  echo "Container did not become ready on ${BASE}" >&2
  podman logs "${NAME}" >&2 || true
  exit 1
fi

echo "=== Security profile ==="
podman inspect "${NAME}" --format \
  'User={{.Config.User}} CapDrop={{json .HostConfig.CapDrop}} Privileged={{.HostConfig.Privileged}} SecurityOpt={{json .HostConfig.SecurityOpt}}'
podman exec "${NAME}" sh -lc 'id; touch /workspace/.w && rm -f /workspace/.w && echo workspace_writable=ok'

# Seed disposable local git (no external network)
podman exec "${NAME}" sh -lc '
set -euo pipefail
rm -rf /tmp/fbv-gen-test.git /tmp/fbv-seed
git init --bare /tmp/fbv-gen-test.git >/dev/null
git clone /tmp/fbv-gen-test.git /tmp/fbv-seed >/dev/null 2>&1
cd /tmp/fbv-seed
git checkout -b main >/dev/null
printf "%s\n" "# hardened probe seed" > README.md
git add README.md
git -c user.email=fbv@example.test -c user.name=fbv commit -m init >/dev/null
git push -u origin main >/dev/null 2>&1
echo git_seed_ok
'

cat > "${PAYLOAD}" <<'EOF'
{
  "environment": "secverify",
  "domain": "fbv.test",
  "components": ["openshift"],
  "component_apps": { "openshift": ["grafana", "cert_manager"] },
  "component_options": { "openshift": [] },
  "component_config": {
    "grafana": {
      "admin_password": "synth-grafana-pass",
      "database_type": "sqlite",
      "hostname": "grafana.apps.fbv.test"
    },
    "cert_manager": {}
  },
  "aap": {
    "enabled": false,
    "git_url": "file:///tmp/fbv-gen-test.git",
    "git_branch": "main",
    "vault_password": "synth-vault-pass-fbv",
    "standalone_run": false,
    "hub_update_collection_only": false,
    "hub_publish_ado_collection": false,
    "hub_publish_preflight_collections": false,
    "hub_push_ee": false,
    "skip_tls_verify": true
  },
  "git": {
    "auto_push": false,
    "vars_only": false,
    "token": "synth-git-token",
    "username": "fbv",
    "skip_tls_verify": true,
    "overrides": {
      "all": true,
      "group_vars_current_env": true,
      "job_and_workflow_templates": true
    }
  },
  "pre_installs": {
    "install_aap": false,
    "attach_aap_license": false,
    "openshift_agent_enabled": false
  },
  "openshift": {
    "api_host": "https://api.fbv.test:6443",
    "token": "synth-oc-token",
    "apps_domain": "apps.fbv.test"
  },
  "vault": { "encrypt": true },
  "ansible": { "verbosity": 0 }
}
EOF
chmod 600 "${PAYLOAD}"

echo "=== POST generation-only /api/bootstrap ==="
http="$(curl -sk -o /tmp/ado-secverify-post.json -w '%{http_code}' \
  -X POST "${BASE}/api/bootstrap" \
  -H 'Content-Type: application/json' \
  --data-binary @"${PAYLOAD}")"
echo "POST ${http} $(cat /tmp/ado-secverify-post.json)"
[[ "${http}" == "202" ]] || exit 1

status=running
for i in $(seq 1 90); do
  code="$(curl -sk -o /tmp/ado-secverify-result.json -w '%{http_code}' "${BASE}/api/bootstrap/result")"
  status="$(python3 -c "import json; print(json.load(open('/tmp/ado-secverify-result.json')).get('status'))")"
  echo "poll ${i} http=${code} status=${status}"
  if [[ "${status}" == "complete" || "${status}" == "failed" ]]; then
    break
  fi
  sleep 5
done

export SECVERIFY_BASE="${BASE}"
python3 - <<'PY'
import json, os, urllib.request

base = os.environ['SECVERIFY_BASE']
result = json.load(open('/tmp/ado-secverify-result.json'))
print('RESULT', {k: result.get(k) for k in [
  'status', 'exitCode', 'autoGitPush', 'selectedComponents',
  'selectedComponentApps', 'bootstrapRuntime'
]})
assert result.get('status') == 'complete', result
assert result.get('exitCode') == 0, result
assert result.get('autoGitPush') is False, result

logs = urllib.request.urlopen(f'{base}/api/logs').read().decode('utf-8', 'replace')
events = urllib.request.urlopen(f'{base}/api/events').read().decode('utf-8', 'replace')
blob = logs + '\n' + events
needles = [
  'synth-vault-pass-fbv', 'synth-grafana-pass', 'synth-oc-token', 'synth-git-token',
  'aap-chad', 'api.ocp.prod', 'api.ocp-dev', 'gitlab-git.apps'
]
leaks = [n for n in needles if n in blob]
assert not leaks, f'secret/infra leak in logs: {leaks}'
assert 'secrets redacted for logs' in blob or '"vault_password": "[redacted]"' in blob
print('log_redaction_ok')
print('no_external_infra_markers_ok')
PY

echo "=== Artifact checks inside container ==="
podman exec "${NAME}" sh -lc '
set -euo pipefail
test -f /workspace/bootstrap-sample/playbooks/grafana/ado-deploy-bootstrap.yml
test -f /workspace/bootstrap-sample/playbooks/cert-manager/ado-deploy-and-configure-bootstrap.yml
test -f /workspace/bootstrap-sample/group_vars/all/secverify/vars_grafana.yml
test -f /workspace/bootstrap-sample/group_vars/all/secverify/vars_cert_manager.yml
test -f /workspace/bootstrap-sample/group_vars/all/secverify/vault_grafana.yml
test -f /workspace/bootstrap-sample/group_vars/all/secverify/vault_cert_manager.yml
head -1 /workspace/bootstrap-sample/group_vars/all/secverify/vault_grafana.yml | grep -q ANSIBLE_VAULT
head -1 /workspace/bootstrap-sample/group_vars/all/secverify/vault_cert_manager.yml | grep -q ANSIBLE_VAULT
grep -q "grafana.apps.fbv.test" /workspace/bootstrap-sample/group_vars/all/secverify/vars_grafana.yml
# On-disk preflight still has real vault password for Ansible (not redacted marker)
python3 - <<PY
import json
p=json.load(open("/workspace/bootstrap-sample/ado-preflight-secverify.json"))
assert p["aap"]["vault_password"] == "synth-vault-pass-fbv"
assert p["aap"]["enabled"] is False
assert p["git"]["auto_push"] is False
print("ondisk_secrets_preserved_for_ansible")
PY
echo artifacts_ok
'

echo "=== PASS hardened generation-only bootstrap ==="
