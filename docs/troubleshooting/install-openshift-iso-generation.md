---
keywords: iso, generate iso, agent create image, installation console, openshift-install, bootable iso
status: source-fixed
---

# Install OpenShift — ISO generation (O5.1b)

## Component
Preflight Init — Install OpenShift Step 5 review and Step 6 Installation Console (`/api/openshift-agent/iso/*`).

## Symptoms
- Generate ISO stays disabled or returns a readiness error.
- ISO generation fails in the Installation Console.
- Download ISO is unavailable after a failed or cancelled run.
- Disconnected mode reports missing tools instead of downloading them.

## Error text (examples)
- `A verified OpenShift Installer for this release is not prepared in Preflight.`
- `The form changed after the last review. Return to Review and continue again.`
- `There is not enough free space to generate an ISO.`
- `This installation is Disconnected and required tools are not prepared.`
- `An ISO generation is already running.`

## Root cause
ISO generation requires an exact OpenShift release, a current configuration fingerprint from Step 5, a verified managed `openshift-install` for that release and architecture, enough free disk, and no concurrent generation. Disconnected mode never downloads tools automatically. Full `POST /api/openshift-agent/run` stays separately gated and is not used for ISO creation.

## Resolution
1. On the Install OpenShift form, choose a full release (for example `4.22.24`).
2. Connected: **Download & Prepare** the OpenShift Installer (and preferably `oc`) in Installation Tools. Disconnected: **Upload & Prepare** the matching archives; do not expect Preflight to fetch them.
3. On Step 3 choose Bootable ISO (default). Open Step 5, confirm statuses and the media summary, then **Continue to Installation**.
4. On Step 6, click **Generate ISO**. Wait for Complete, then **Download ISO**.
5. If the form changed after Step 5, return to Review and continue again (stale fingerprint).
6. If storage is insufficient, remove unused managed tools or free disk, then retry with a new installation id (failed runs are not auto-retried onto the same workspace).
7. Use **Remove installation workspace** when the ISO is no longer needed.

## Discovery commands
```bash
# Contract (full install still closed)
curl -sS http://127.0.0.1:<preflight-port>/api/openshift-agent/iso/contract | jq .contract.fullInstallExecutionEnabled

# Tools inventory for the selected release
curl -sS -X POST http://127.0.0.1:<preflight-port>/api/openshift-agent/tools/inventory \
  -H 'Content-Type: application/json' \
  -d '{"release":"4.22.24","disconnected":false}'
```

## Verification
- Step 5 shows a compact review (not a long manual command list).
- Step 6 shows Generate ISO and a console log; Monitor and Verify remain future phases.
- After a successful generation, Download ISO returns an `agent*.iso` with `Cache-Control: no-store`.
- `POST /api/openshift-agent/run` still returns `409 agent-install-execution-not-enabled`.

## Status
source-fixed
