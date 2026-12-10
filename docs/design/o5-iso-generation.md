# O5.1b — Automated ISO Generation (as built)

Status: source complete. Nothing is deployed. Fixture installers are used in tests. A real ISO is generated only after rebuild and live DEV acceptance.

## Goal

Preflight prepares installation configuration and generates a bootable Agent ISO inside the pod using a verified, exact-release `openshift-install`. The user downloads the ISO and boots machines. Monitoring and cluster verification remain future phases.

O5.1a (tools prepare) remains the prerequisite for live connected ISO generation. O5.2 (monitoring), PXE, BMC/Redfish and O4.5–O4.7 stay out of scope.

## Workflow

```text
Step 5 Review (compact) ──► Step 6 Installation Console
                                 │
                    /api/openshift-agent/iso/*
                                 │
              installIsoService (workspace, lock, spawn, redact, download)
                                 │
              verified managed openshift-install → agent create image
```

| Phase | O5.1b |
|---|---|
| Prepare installation tools | Reuses O5.1a managed tools |
| Generate installation configuration | Reuses validate/generate builders |
| Generate bootable ISO | **Implemented** (`openshift-install agent create image --dir …`) |
| Download ISO and boot machines | Download implemented; boot is operator action |
| Monitor installation | Future (blocked in UI) |
| Verify cluster | Future (blocked in UI) |

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/openshift-agent/iso/contract` | Static contract |
| POST | `/api/openshift-agent/iso/fingerprint` | Configuration hash for stale-review detection |
| POST | `/api/openshift-agent/iso/assess` | Server readiness (validate, installer, storage) |
| POST | `/api/openshift-agent/iso/generate` | Queue async ISO generation (202) |
| GET | `/api/openshift-agent/iso/status/:id` | Job state and redacted log tail |
| POST | `/api/openshift-agent/iso/cancel/:id` | Cancel running generation |
| GET | `/api/openshift-agent/iso/download/:id` | Secure ISO download (`Cache-Control: no-store`) |
| POST | `/api/openshift-agent/iso/cleanup/:id` | Remove the installation workspace |

`POST /api/openshift-agent/run` remains `409 agent-install-execution-not-enabled`. ISO generation does not open that gate.

## Security

- Dedicated workspace under `PREFLIGHT_ISO_DIR` or `<workRoot>/installations/<id>`.
- Unique installation id; never overwrites an existing workspace.
- Credentials and `install-config.yaml` / `agent-config.yaml` written mode `0600`.
- Console logs redacted (`installIsoRedact.mjs`).
- ISO treated as sensitive; download is authenticated only by local Preflight session and `no-store`.
- Installer binary path is never returned in public job JSON.
- Disconnected mode never downloads missing tools or contacts public registries.
- No automatic retry of failed generation.
- One concurrent generation at a time.

## Environment (optional)

| Variable | Purpose |
|---|---|
| `PREFLIGHT_ISO_DIR` | Installation workspace root |
| `PREFLIGHT_ISO_PERSISTENT` | Must be `true` for the UI/API to report durable storage (set by `restart_pod.sh` / OpenShift when a host mount or PVC backs the tree). An absolute `PREFLIGHT_ISO_DIR` alone does **not** imply persistence. |
| `PREFLIGHT_ISO_RESERVE_BYTES` / `PREFLIGHT_ISO_PEAK_BYTES` | Storage precheck overrides |
| `PREFLIGHT_ISO_MAX_BYTES` | Max ISO size served |
| `PREFLIGHT_ISO_TIMEOUT_MS` | Wall-clock kill for the installer |
| `PREFLIGHT_ISO_INSTALLER_PATH` | Test-only fixture installer |
| `PREFLIGHT_TOOLS_DIR` | Managed installation tools root (installer / oc / oc-mirror) |

### Persistence (O5.2.3)

Local Podman: `restart_pod.sh` bind-mounts host state dirs to `/var/lib/ado-preflight/installations` and `/var/lib/ado-preflight/install-tools` (defaults under `~/.local/state/ado-preflight-init/`), separate from Run History. OpenShift: same paths under the workspace PVC (`/workspace/installations`, `/workspace/install-tools`) with `PREFLIGHT_ISO_PERSISTENT=true`. Migrate a live ephemeral workspace with `scripts/migrate-install-workspace.sh` before the first persistent rebuild.

## UI

- **Step 3 (Install OpenShift):** installation method, Installation media (ISO default / PXE), optional Boot artifacts base URL when PXE is selected, then cluster/node fields.
- **Step 5:** compact review (`InstallOpenShiftReview`) — cluster/nodes/tools/infra statuses, read-only media/PXE summary, Edit installation configuration (returns to Step 3), Continue to Installation. Advanced holds legacy wizard detail.
- **Step 6:** installation console (`InstallIsoConsole`) — phases, Generate ISO/PXE, **Check Node Connectivity** (ICMP diagnostic), console log, Download, cleanup. Advanced holds Method A validate/preview/handoff.
