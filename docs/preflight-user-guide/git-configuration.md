---
keywords: git, repository url, auto-push, vault password, git tools, test connection, check branch, preview output, git diagnostics, scm tool, personal access token, specify username
---

# Git configuration

Always wizard **Step 2**. Primary form is Repository + Authentication only. Advanced settings and tools stay on this step inside expandable sections.

Product boundary, Review & Publish walkthrough, Contoller relationship, and **out-of-scope** Git operations: [Git Integration](git-integration.md). This page stays field-level help for Step 2 controls.

## Automation Security (vault)
<!-- help-id: step1.automation_security -->

### What is it?
Step 1 section for `aap.vault_credential_name` and `aap.vault_password`. Same state as Credentials → Vault. Not part of Git authentication.

### What does it do?
Required for every bootstrap encrypt path (Using AAP or not). Written to `.vault_pass` and preflight JSON. Show/Hide with 30-second remask; scrubbed JSON redacts vault values.

### When should I use it?
Always before Run Bootstrap. Leave Git Step 2 for repository URL, provider, branch, token, and optional username only.

## Repository URL
<!-- help-id: git.repository_url -->

### What is it?
Project Git source used for the bootstrap clone and Contoller project SCM (`aap.git_url`).

### What does it do?
Stored in form state. Bootstrap `prepareBootstrapGitRepo` clones or reuses `/workspace/bootstrap-sample` from this URL. Wizard validation requires a non-empty URL.

### When should I use it?
Any bootstrap that needs a playbook repo, Contoller sync, or Git push. Local generation still lands on the pod clone; auto-push is optional (Advanced).

### What happens when I change it?
Resets Git connection status to **Not tested**. Does not contact the remote until Bootstrap, encrypt-push, or an approved Test Connection API (not shipped yet).

### What does it change?
Form field only until Bootstrap/push.

## Git provider
<!-- help-id: git.scm_tool -->

### What is it?
Dropdown `scm_tool` under Step 2 → Repository. Supported values: `github`, `gitlab`, `bitbucket`, `gitea`, `azure_repos`. Legacy imports may still carry `other` (shown only for that saved value).

### What does it do?
Selects provider-specific HTTPS username defaults (`oauth2` for GitHub/GitLab/Gitea/Azure Repos, `x-token-auth` for Bitbucket). Clone, commit, push, Review & Publish, and Contoller SCM still use the same generic Git workflow. No Azure/Gitea REST APIs.

### When should I use it?
Choose the host that matches your bootstrap repository. Keep the repository URL editable for on-prem Azure DevOps Server or other HTTPS/SSH remotes.

## Specify Git username
<!-- help-id: git.specify_username -->

### What is it?
Optional checkbox. When off, the username field is hidden and provider defaults apply (`oauth2` / Bitbucket `x-token-auth`). When on, the existing `git.username` field is shown. Gitea usually needs an explicit account username with a personal access token. Azure Repos HTTPS accepts any username with a PAT.

### What does it do?
Does not invent payload keys. Unchecking with a stored username asks before stashing/clearing the effective username so imports are not silently erased.

## Automatically push generated automation to Git
<!-- help-id: git.auto_push -->

### What is it?
Checkbox `git.auto_push` under **Advanced Git Settings → Repository Updates**. Default **on** for new configurations. Imported or saved JSON with an explicit `false` stays off. Off for Hub-only / standalone AAP-tab runs by design.

### What does it do?
When true, a live bootstrap may commit and push after scaffolding. When false, work stays on the pod clone until **Review & Publish**.

### When should I use it?
Leave on for unattended publication after live bootstrap. Uncheck and use **Review & Publish** when you want an explicit approval before push.

## Review & Publish
<!-- help-id: git.review_publish -->

### What is it?
Human-operated publication workflow on Git Configuration (Git Tools) and Bootstrap Execution. Uses Preflight-generated output only.

### What does it do?
1. **Review generated changes** — builds an additive publication candidate (add / modify / excluded secrets; preserves unrelated remote automation).
2. Shows destination repository/branch, conflicts, secret scan, Contoller SCM mismatch, and playbook readiness.
3. Requires explicit approval before **Publish approved changes** (no force-push).
4. Optional **Sync Contoller project** afterward — never applies Contoller bootstrap or launches jobs.
5. **Discard unpublished candidate** clears the review without touching the remote.

### When should I use it?
After Simulation or live generation when Contoller job templates need playbooks on the Git project.

### Safety
Temporary files (`.vault_pass`, `ado-preflight-*.json`, `ado-extra-vars.json`) are never publishable. Encrypted vaults require explicit acknowledgement. Additive mode is the default.

## Git Tools — Test Git Connection
<!-- help-id: git.tools.test_connection -->

### What is it?
Read-only `POST /api/git/test` (`git ls-remote`) using the form repository URL, branch, and token.

### What does it do?
Verifies reachability and authentication. Never commits, pushes, or creates branches.

## Git Tools — Verify Branch
<!-- help-id: git.tools.check_branch -->

### What is it?
Read-only `POST /api/git/verify-branch` (same ls-remote path). Also available beside the Branch field.

### What does it do?
Confirms the configured branch exists. Never creates or modifies branches.

## Advanced — Existing File Handling

Options map to `git.overrides.*` and cause the pod clone to **delete then regenerate** folders before scaffolding:

| UI label | Key | Behavior |
|----------|-----|----------|
| Replace existing environment variables | `group_vars_current_env` | `rm -rf group_vars/all/<env>` then regenerate |
| Replace existing job templates and workflows | `job_and_workflow_templates` | `rm -rf configs/job_templates configs/workflows` then regenerate |
| Replace all generated content | `all` / `overwrite_generated` | Re-clone + wipe `group_vars`, `playbooks`, and `configs` |

Disabled when **Vars / Vault files only** is on (vars for the current env are always regenerated), or when **Replace all** already covers a narrower scope.

## Git Tools — Preview Output
<!-- help-id: git.tools.preview_output -->

### What is it?
Opens the existing **Workflow preview** modal (same as Bootstrap Execution).

### What does it do?
Shows expected Contoller/bootstrap workflow rows from form flags. Does not push Git or run ansible.

## Git Tools — Git Diagnostics
<!-- help-id: git.tools.diagnostics -->

### What is it?
Client-side redacted summary (host, branch, whether token/vault are set, and whether certificate verification is skipped). Never prints token or password values.

### What does it do?
Toggles a diagnostics panel built by `buildGitDiagnostics`.

## Vars-only bootstrap
<!-- help-id: git.vars_only -->

### What is it?
Bootstrap mode that refreshes generated vars without rewriting the full Contoller object set (`bootstrap_controller_vars_only` / `git.vars_only` style flags in the form).

### What does it do?
Keeps existing shared Contoller org/inventory/project/EE objects in place while updating environment vars and related generated content.

### When should I use it?
When Contoller already has the shared primitives and you only need vars/config refresh.

### What happens when I enable it?
Scaffolding passes vars-only extra-vars into the bootstrap chain. Auto-push behavior still follows `git.auto_push` unless Hub-only/standalone disables it.

## Hub-only / standalone collection update
<!-- help-id: git.hub_only -->

### What is it?
Mode for publishing or refreshing `infra.automation_development_office` on Private Automation Hub without a full Git-driven Contoller rewrite (`standalone_run` / hub-only flags).

### What does it do?
Forces manual/local git handling for Hub collection update paths so bootstrap does not assume a Contoller project sync cycle.

### When should I use it?
Hub content refresh or collection republish without changing Contoller job topology.

### What happens when I enable it?
Git auto-push is typically off; Hub publish flags from the AAP form drive the collection update.
