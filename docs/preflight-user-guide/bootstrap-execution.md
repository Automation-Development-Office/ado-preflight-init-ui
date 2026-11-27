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
Reads `GET /api/history/runs` and related endpoints. Data lives under `/var/lib/ado-preflight/history` (Podman volume). Secrets are redacted before persistence. Explain Failure seeds the Assistant for failed runs.

### When should I use it?
After a run finishes, to compare earlier runs, download logs, or inspect redacted config. While a run is in progress, prefer Step 6 for the live stream; the history row updates as buffers are flushed.

### What does it change?
Nothing during browse — read-only archive. Changing **Keep N runs** updates retention and may prune oldest **completed** runs (never deletes `running`).

## Run History archive
<!-- help-id: feature.run_history_archive -->

### What is it?
Persistent filesystem archive (default **10** runs; configurable **5 / 10 / 25 / 50**) on the Preflight history volume.

### What does it do?
Stores per-run `metadata.json`, `config.redacted.json`, `bootstrap.log`, `events.jsonl`, `result.json`, `generated-playbooks.json`, and nested `playbook-executions/<id>/`. Survives container recreation when the volume is remounted. After restart, orphaned `running` rows are marked **interrupted** from real state — success is never fabricated.
