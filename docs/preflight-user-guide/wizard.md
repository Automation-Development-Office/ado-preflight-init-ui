---
keywords: wizard, six steps, generate, run bootstrap, review, environment, platforms, configure components, git step, bootstrap execution
---

# Wizard and navigation

## Six steps
<!-- help-id: wizard.overview -->

### What is it?
The **GET STARTED — Build Your Automation** path: Environment & Platform Selection → Git configuration → Platform Configuration → Components & Profiles → Review & Generate → Bootstrap Execution.

### What does it do?
Collects one preflight JSON that the same bootstrap playbook chain understands from UI or CLI. Step 4 (Components & Profiles) locks until a component platform is selected.

### When should I use it?
Full environment bootstrap (multiple platforms/apps). Use Install/Configure/Onboard Quick Actions for focused day-0/day-2 work; Apply to Wizard copies eligible fields back.

### What happens when I click a step?
`goInit` switches `initStep`. Configure is disabled without a platform. Quick Actions close when you return to a wizard step.

### What does it change?
Navigation only until you run Bootstrap or Apply a Quick Action draft.

## Step 1 — Environment & Platform Selection
<!-- help-id: wizard.step1 -->

### What is it?
Environment name, base domain, **Deployment Connectivity** (`connected` | `disconnected`), platform checkboxes, and Automation Security (vault).

### What does it do?
Sets `environment`, `domain`, `deployment_mode` / `connectivity`, `components[]`, and `aap.vault_password`. Disconnected does not enable Skip TLS by itself.

### When should I use it?
At the start of every Init run. Vault is required before Bootstrap.

### What happens when I select platforms?
Unlocks matching Step 3 tabs and Step 4 catalog entries. Install-only paths can skip Step 4.

### What does it change?
Form payload foundations used by every later step and by `buildPreflightPayload()`.

## Step 2 — Git configuration
<!-- help-id: wizard.step2 -->

### What is it?
Project Git source for the bootstrap clone and Contoller SCM. See [Git configuration](git-configuration.md).

### What does it do?
Stores `aap.git_url`, branch, token, optional username, auto-push, and advanced overrides.

### When should I use it?
Any bootstrap that needs a playbook repo, Contoller sync, or Git push.

## Step 3 — Platform Configuration
<!-- help-id: wizard.step3 -->

### What is it?
Platform tab workspace (not a long accordion). Tabs come from Step 1 selections (AAP first when Using AAP).

### What does it do?
Collects connection fields: AAP General (hostname, org, inventory, project, EE, auth, TLS, bootstrap modes, Test connection); OpenShift API host/token/apps domain; other platforms similarly. Install / License / Hub / Galaxy / Credentials / Onboard stay in Quick Action workspaces. Automation profiles are on Step 4.

### When should I use it?
After platforms are selected. Required for connection tests and generated auth vars.

## Step 4 — Components & Profiles
<!-- help-id: wizard.step4 -->

### What is it?
Automation profile selectors plus a searchable component catalog (Selected view by default). See [Components](components.md).

### What does it do?
Applies profiles into `component_apps` / `component_options`, then lets you review and configure selected automation. Readiness badges show Ready / Needs configuration / Not validated / Under Construction.

### When should I use it?
When automating apps or OpenShift options. Locked until a component platform is selected. Install AAP / Install OpenShift can skip this step.

## Step 5 — Review & Generate
<!-- help-id: wizard.step5 -->

### What is it?
Review of the **effective** automation (apps + OpenShift options), not only platform group names. Includes the Bootstrap execution plan — the same resolved flags Step 6 uses for Run Bootstrap.

### What does it do?
Shows readiness, config summaries, and the execution plan. When **Not using AAP** is selected, the plan shows **Local / No AAP** (generate without Contoller apply; local Ansible runner) and **hides** Contoller URL, organization, inventory, project, job templates, and Contoller credentials — even if those fields are still filled from an import. Switching back to Using AAP restores Contoller details without wiping retained settings. Git auto-push is independent of AAP mode. Continue opens Step 6 — it does **not** start Bootstrap.

### When should I use it?
Before Run Bootstrap, to confirm selection, execution mode, and catch Needs configuration gaps.

### What happens when I click Continue?
Navigates to Bootstrap Execution. Scaffolding starts only when you click Run Bootstrap.

## Step 6 — Bootstrap Execution
<!-- help-id: wizard.step6 -->

### What is it?
Live console for Run Bootstrap, logs, flush, workflow preview, and optional local playbook runs. See [Bootstrap execution](bootstrap-execution.md).

### What does it do?
Runs `POST /api/bootstrap` and streams status through `/api/logs` and `/api/bootstrap/result`.

## Global TLS apply to all connections
<!-- help-id: feature.tls_apply_all -->

### What is it?
**Under Construction.** Preference overview for a default Skip TLS setting.

### What does it do today?
Does **not** mutate per-connection Skip TLS flags. Use each platform’s own TLS checkbox until this is implemented and verified.

## Run Bootstrap
<!-- help-id: execution.run_bootstrap -->

### What is it?
Starts scaffolding inside the preflight pod from the current form payload.

### What does it do?
`POST /api/bootstrap` with `buildPreflightPayload()`. Requires vault password. Streams logs via `/api/logs` and result via `/api/bootstrap/result`. May clone/reuse `/workspace/bootstrap-sample`, generate group_vars/playbooks/Controller configs, optionally push Git when `git.auto_push` is on.

### When should I use it?
After Review shows required fields complete and you want generated automation on the pod (and optionally remote Git / Contoller sync).

### What happens when I click it?
Bootstrap status becomes running; console fills with ansible output. Does not launch Contoller JTs by itself.

### What does it change?
Pod workspace clone contents; optional Git push; optional Hub publish flags from the form. Not a cluster install unless selected roles do that in later playbook runs.

### What does it require?
Vault password; Git URL for first clone / Contoller SCM; tokens as needed for push. Galaxy token rules apply when Galaxy setup is enabled.

### How do I verify it worked?
Bootstrap status complete, PLAY RECAP success, Repo Tree / Generated Configs tabs show expected files. Then Contoller project sync if you pushed.

### Related options
- [Flush pod workspace](bootstrap-execution.md#flush-pod-workspace)
- [Run selected playbooks](bootstrap-execution.md#run-selected-playbooks) (Not using AAP)
