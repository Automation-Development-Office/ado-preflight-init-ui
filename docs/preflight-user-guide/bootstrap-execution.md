---
keywords: flush workspace, flush collections, run history, workflow preview, run selected playbooks, destructive, /api/workspace/flush
---

# Bootstrap execution and monitoring

## Where things live

- **Wizard Step 6 — Bootstrap Execution** is the **live** console: run Bootstrap, watch logs, flush the workspace, preview the workflow, run selected playbooks. When a run has an ID, use **View in Run History** to open that job’s retained detail.
- **Sidebar Run History** is an AAP Controller-style jobs table of retained Bootstrap and nested playbook executions (**Available**). Each run keeps its own logs, events, redacted configuration, results, and artifacts on the Preflight server volume. Retention is not the same as resuming a live Ansible process after a server restart — interrupted runs are marked interrupted and preserve the last persisted buffers.

## The Execution Summary

Step 6 starts with one **Execution Summary** card above **Workflow Progress**. It shows the run state (Reviewed and ready, Running, Succeeded, Failed, Outcome unknown), the requested scope, the operation, the current phase, the environment, the target AAP or OpenShift API, the run ID, elapsed time (runtime when the server reported one), Controller readiness, and the operations in this run.

- For a reviewed run, the list comes from the server's review. A component that is saved but not part of the run (for example OpenShift Virt VM under **Configure AAP only**) appears under **Saved, not in this run**, not in **Planned Automation**.
- Run ID and elapsed time belong to the current run only. An earlier run is shown under **Previous run**, below the logs.
- After you change the configuration or import another file, Step 6 shows the new draft. A finished earlier run appears as one short note (**Previous run** versus **Current configuration**: environment, operation, status), with **View changes** in words and **View previous run** (read-only, with **Back to current configuration**). Nothing runs until you press Run.
- **Planned Automation** is a plain list of what is in the run, with **Options**, **Preview** and **Explain**.

## Simulation Mode
<!-- help-id: execution.simulation_mode -->

### What is it?
Step 6 checkbox (default **off**, not stored in exported JSON). Runs **real** local Ansible scaffolding inside the Preflight Init container and labels the result **Simulation — Local Generation Only**.

### What does it do?
`POST /api/bootstrap/simulate` forces no Controller apply, no Git push, no Hub publish, and no OpenShift during-bootstrap cluster options. Uses a disposable `/workspace/simulation-runs/<id>/` workdir with a local `file://` git remote. Console shows actual Ansible logs. Artifacts stay on the pod for inspect/download.

### What does it change?
Local generated playbooks, `group_vars`, vault files, and AAP config YAML only. **Does not** deploy or configure AAP, OpenShift, GitLab, or other external systems. **Does not** open Run selected playbooks after success.

### When should I use it?
Demos and dry-runs when Controller/Git/cluster credentials are unavailable or you must not mutate infrastructure.

## Flush pod workspace
<!-- help-id: execution.flush_workspace -->

### What is it?
Destructive cleanup of the **preflight pod** bootstrap clone and local playbook plan. Form values stay.

### What does it do?
Confirms, then `POST /api/workspace/flush` with `wipeCollections: false`. Stops ansible if running; clears `/workspace/bootstrap-sample` and related staged plans. **No image rebuild.** Does not delete your Git remote or Controller objects.

### When should I use it?
Corrupt local clone, stuck partial generate, or start scaffolding fresh on the pod.

### What happens when I click it?
Browser confirm dialog, then flush. Console shows flush status.

### What does it change?
Pod filesystem under the bootstrap workspace. Not OpenShift apps, not AAP orgs.

### How do I verify it worked?
Repo Tree is empty/missing until the next Bootstrap; form fields still populated.

## Flush workspace + collections
<!-- help-id: execution.flush_workspace_collections -->

### What is it?
Same as flush, plus wipe `/workspace/collections` (next bootstrap reinstalls collections — slower).

### What does it do?
`POST /api/workspace/flush` with `wipeCollections: true`. Same confirmations.

## Workflow preview
<!-- help-id: execution.workflow_preview -->

### What is it?
Modal listing expected bootstrap/Controller workflow steps from the current form flags.

### What does it do?
Client-side catalog (`bootstrapWorkflowRows` / `markWorkflowRows`). Does not execute jobs.

## Run selected playbooks
<!-- help-id: execution.run_selected_playbooks -->

### What is it?
Not using AAP path: run generated playbooks inside the pod after a successful Bootstrap.

### What does it do?
`POST /api/components/run` with selected steps. Distinct from Controller JT launch.

### When should I use it?
After Bootstrap succeeds and you are not using Controller to launch jobs.

### What happens when I click it?
Starts local playbook execution in the pod and streams logs into the console. The execution is recorded under the parent Bootstrap run in Run History when available.

## Run History
<!-- help-id: support.run_history -->

### What is it?
Sidebar **Run History** workspace — searchable, filterable jobs table of retained Bootstrap and playbook runs, with a detail workspace (Details, Logs, Events, Configuration, Artifacts, Playbook Executions).

### What does it do?
Reads `GET /api/history/runs` and related endpoints. Data lives under `/var/lib/ado-preflight/history` in the container, backed by a host directory when `restart_pod.sh` started it (default `~/.local/state/ado-preflight-init/history`; set `ADO_PREFLIGHT_HISTORY_DIR` to change it, or `none` to keep history inside the container only). The header under **Run History** says whether history is saved outside the container and survives a rebuild. Secrets are redacted before persistence. Explain Failure seeds the Assistant for failed runs.

### When should I use it?
After a run finishes, to compare earlier runs, download logs, or inspect redacted config. While a run is in progress, prefer Step 6 for the live stream; the history row updates as buffers are flushed.

### What does it change?
Nothing during browse — read-only archive. Changing **Keep N runs** updates retention and may prune oldest **completed** runs (never deletes `running`).

## Reading a failed run

If Bootstrap fails, Step 6 shows **Failed playbook**, **Failed task**, **Failure** and **Exit code**. Some roles report an error through a helper task (for example `handle_error | Show error and stop execution` in `infra.aap_configuration`). Step 6 then shows **Reported by: <task> (error reporter)**, and **Failure** is the underlying exception rather than the start of the `fatal:` line. A task is named as the **Failed task** only when the log proves it (an async job id in the failure that an earlier task started). A failed result that merely sits shortly before the reporter is shown as context, labelled as not confirmed; otherwise the card says the originating task is not identified. Open **Failure diagnostics (redacted)** for the end of the Python traceback and the complete failure output; **Copy failure summary** and **Download diagnostics** carry the same redacted text. Output hidden by Ansible `no_log` is never reconstructed.

## Run History archive
<!-- help-id: feature.run_history_archive -->

### What is it?
Persistent filesystem archive (default **10** runs; configurable **5 / 10 / 25 / 50**) on the Preflight history volume.

### What does it do?
Stores per-run `metadata.json`, `config.redacted.json`, `bootstrap.log`, `events.jsonl`, `result.json`, `generated-playbooks.json`, and nested `playbook-executions/<id>/`. Survives container recreation when the host directory is mounted (the default for `restart_pod.sh`). After a restart or replacement, a run that was still `running` is marked **interrupted** with its last persisted log — success is never fabricated. A corrupt or missing index is rebuilt from the saved run folders at startup and the screen says so. Working directories, vault files and the kubeconfig are never stored in history.
