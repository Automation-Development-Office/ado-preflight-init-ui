---
keywords: persistent installation, PREFLIGHT_ISO_DIR, PREFLIGHT_ISO_PERSISTENT, migrate-install-workspace, restart_pod, PVC, install-tools
status: source-fixed
---

# Install OpenShift — persistent installation workspace (O5.2.3)

## Component
Preflight Init — Agent ISO workspaces, managed installation tools, and `restart_pod.sh` / OpenShift PVC wiring.

## Symptoms
- After `./restart_pod.sh`, Generate ISO / Download ISO / monitoring state is gone.
- UI says the installation workspace is ephemeral even though you intended durable storage.
- `./restart_pod.sh` refuses to replace the container and names installation ids.

## Error text (examples)
- `Refusing to replace ado-preflight-init: unpersisted installation data would be lost.`
- Persistence warning: installation workspaces on this Preflight instance are ephemeral.
- `Refusing to overwrite existing host installation …`

## Root cause
Installation trees default under `/workspace/installations` and tools under `/workspace/install-tools`. On local Podman, `/workspace` is container-local unless bind-mounted. Run History was already host-mounted; installations and tools were not until O5.2.3. Persistence is reported only when `PREFLIGHT_ISO_PERSISTENT=true` is set by the deployment (not merely because `PREFLIGHT_ISO_DIR` is absolute).

## Resolution

### Local Podman (before rebuild)
1. Keep the current container running.
2. Migrate once:
   ```bash
   cd /home/chelliot/openshift/git/github-ado/ado-preflight-redesign
   ./scripts/migrate-install-workspace.sh
   ```
3. Git checkpoint when you choose, then `./restart_pod.sh`.
4. Confirm:
   ```bash
   curl -sS http://127.0.0.1:8099/api/openshift-agent/iso/contract \
     | python3 -c "import sys,json; d=json.load(sys.stdin); c=d.get('contract') or d; print(c.get('persistent'))"
   curl -sS http://127.0.0.1:8099/api/openshift-agent/iso/installations | python3 -m json.tool | head -80
   ```
5. Expect `persistent` true and your `iso-*` id with `iso.ready` true. Monitoring does not auto-start.

Overrides (same pattern as history):
- `ADO_PREFLIGHT_INSTALLATIONS_DIR` — absolute path or `none`
- `ADO_PREFLIGHT_INSTALL_TOOLS_DIR` — absolute path or `none`
- Emergency only: `ADO_PREFLIGHT_ALLOW_DESTROY_INSTALL_WORKSPACE=true`

Defaults: `~/.local/state/ado-preflight-init/installations` and `…/install-tools`.

### OpenShift
Workspace PVC backs `/workspace` (installations, tools, history). Manifests set `PREFLIGHT_ISO_DIR`, `PREFLIGHT_ISO_PERSISTENT=true`, and `PREFLIGHT_TOOLS_DIR`. New claims default to **30 Gi** via `ADO_PREFLIGHT_WORKSPACE_STORAGE` (override at apply time). Do not assume an existing PVC is resized by re-applying the YAML.

## Discovery commands
```bash
podman inspect ado-preflight-init --format '{{range .Mounts}}{{.Destination}} <- {{.Source}}{{"\n"}}{{end}}'
curl -sS http://127.0.0.1:8099/api/openshift-agent/iso/installations | jq '{persistent, ids:[.installations[].installationId]}'
```

## Verification
- Contract `persistent: true` after a mounted restart.
- Same installation id lists after process/container replacement; ISO downloadable.
- Managed tools still resolve without a full re-download when the tools mount is intact.
- Run History remains separate; kubeconfig/password bodies are not in history.

## Status
source-fixed
