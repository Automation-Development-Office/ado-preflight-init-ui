---
id: run-history-lost-after-rebuild
component: ado-preflight-redesign Run History
status: source-fixed
keywords: Run History, empty after rebuild, restart_pod.sh, container replaced, history lost, persistence, interrupted run, corrupt index, index rebuilt, ADO_PREFLIGHT_HISTORY_DIR, ADO_PREFLIGHT_HISTORY_ROOT, container-local
---

# Run History is empty after rebuilding the Preflight container

## Problem

After `restart_pod.sh` rebuilt and replaced the Preflight Init container, Run History was empty. The earlier run's ID, log and result were gone, and with them the evidence needed to diagnose a failed run.

## Symptoms

- Run History shows nothing after a rebuild, though runs were retained before.
- The Run History header says **History is stored inside the container** (it survives a browser refresh and a container restart, not a rebuild).
- A run that was active when the container was removed is missing, or (in older builds) still shows as running.

## Error text

```text
Run History is stored inside the container. It survives a browser refresh and a container restart, but not a container rebuild or replacement.
The configured durable history directory is not writable, so Preflight is using container-local storage.
Run History index was unreadable and was rebuilt from N saved run(s).
```

## Root cause

Run History lived on the container filesystem. `restart_pod.sh` replaces the container (`podman rm -f`), so everything under `/var/lib/ado-preflight/history` was discarded. A second defect hid interrupted runs: orphan detection compared process IDs, and the server in a container is always PID 1, so a new container could not tell that a "running" record belonged to the old one.

## Resolution

Fixed in `ado-preflight-redesign` (source): `restart_pod.sh`, `src/runHistoryStore.mjs`, `server.js`, `deploy/preflight.yaml`.

1. `restart_pod.sh` bind-mounts a host directory over `/var/lib/ado-preflight/history`. Default: `~/.local/state/ado-preflight-init/history` (`$XDG_STATE_HOME` is honoured), outside the repository. Set `ADO_PREFLIGHT_HISTORY_DIR` to another absolute path, or to `none` to keep history in the container only. Only sanitized history is stored there: `metadata.json`, `config.redacted.json`, `result.json` (string fields such as `error` pass through the same redaction as the log), the redacted log and events, and `index.json`. `/workspace` (working directories, generated repositories, scratch files), vault files and the kubeconfig are never part of it.
2. The directory is created `0770` and the server writes group read/write (`ADO_PREFLIGHT_HISTORY_GROUP_ACCESS=true`), because rootless Podman maps the container user to a sub-UID that shares your group; group access is what lets the container write there at all. On a typical Fedora account the group is private to you, so you can read and delete the files and nobody else can. If your primary group has other members, `restart_pod.sh` says so, because those users can then read the (redacted) history; use a private primary group or `ADO_PREFLIGHT_HISTORY_DIR=none`. The script already runs with `label=disable` on Fedora, so no SELinux relabel (`:Z`) is applied to your directory. Without the declared bind mount the history stays owner-only (`0700` / `0600`).
3. On OpenShift, `deploy/preflight.yaml` points `ADO_PREFLIGHT_HISTORY_ROOT` at `/workspace/history` on the workspace PVC.
4. Orphans are detected with a per-process boot id. At startup a run still marked running that this server did not start becomes **interrupted** with its last persisted log; a result written just before the process ended is honoured only if it carries a final status and an exit code. A missing, unknown or contradicted status is never recorded as complete.
5. At startup the integrity pass rebuilds a missing or unreadable `index.json` from the run folders (the unreadable file is kept as `index.json.corrupt-<time>`, job numbers keep counting), skips an unreadable run folder without deleting it, drops index entries whose folder is gone, removes leftover temp files and removes run folders older than a day that never received metadata.
6. Step 6 rebuilds the latest finished or interrupted Bootstrap run from Run History when `/workspace/runs` is gone.
7. The Run History header says whether storage is durable, and warns when the declared durable directory could not be used.

Retention is unchanged: keep the newest 5, 10, 25 or 50 finished runs (default 10); a running run is never deleted.

## Discovery

```bash
# Is history durable, and where is it?
curl -s http://127.0.0.1:8099/api/history/settings | jq .storage

# What is on the host? (readable by your user)
ls -la "${XDG_STATE_HOME:-$HOME/.local/state}/ado-preflight-init/history/runs"

# Is the mount present in the running container?
podman inspect ado-preflight-init --format '{{range .Mounts}}{{.Source}} -> {{.Destination}}{{"\n"}}{{end}}'
```

## Verification

Run `restart_pod.sh` twice with the same host directory: Run History lists the same runs after the second rebuild, and a run that was active when the first container was removed is shown as **Interrupted**, not Complete. The header reads "History is saved outside the container and survives a rebuild."

To start clean on purpose: stop the container, remove the host history directory, run `restart_pod.sh`.

## Status

`source-fixed`. Runtime verification on a rebuilt container is pending.
