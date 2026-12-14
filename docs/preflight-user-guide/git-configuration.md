---
keywords: git, repository url, auto-push, vault password, git tools, test connection, check branch, preview output, git diagnostics, scm tool, personal access token, specify username
---

# Git configuration

Always wizard **Step 2**. Primary form is Repository + Authentication only. Advanced settings and tools stay on this step inside expandable sections.

Product boundary, Review & Publish walkthrough, Controller relationship, and **out-of-scope** Git operations: [Git Integration](git-integration.md). This page stays field-level help for Step 2 controls.

## Automation Security (vault)
<!-- help-id: step1.automation_security -->

### What is it?
Step 1 section for `aap.vault_credential_name` and `aap.vault_password`. Same state as Credentials → Vault. Not part of Git authentication.

### What does it do?
Required for every bootstrap encrypt path (Using AAP or not). Used through a temporary file outside the Git checkout and saved as `aap.vault_password` in the preflight JSON. Show/Hide with 30-second remask; scrubbed JSON redacts vault values.

### When should I use it?
Always before Run Bootstrap. Leave Git Step 2 for repository URL, provider, branch, token, and optional username only.

## Repository URL
<!-- help-id: git.repository_url -->

### What is it?
Project Git source used for the bootstrap clone and Controller project SCM (`aap.git_url`).

### What does it do?
Stored in form state. Bootstrap `prepareBootstrapGitRepo` clones or reuses `/workspace/bootstrap-sample` from this URL. Wizard validation requires a non-empty URL.

### When should I use it?
Any bootstrap that needs a playbook repo, Controller sync, or Git push. Local generation still lands on the pod clone; auto-push is optional (Advanced).

### What happens when I change it?
Resets Git connection status to **Not tested**. Does not contact the remote until Bootstrap, an auto-push, or you click **Test Git Connection** or **Verify Branch** under Git Tools.

### What does it change?
Form field only until Bootstrap/push.

## Git provider
<!-- help-id: git.scm_tool -->

### What is it?
Dropdown `scm_tool` under Step 2 → Repository. Supported values: `github`, `gitlab`, `bitbucket`, `gitea`, `azure_repos`. Legacy imports may still carry `other` (shown only for that saved value).

### What does it do?
Selects provider-specific HTTPS username defaults (`oauth2` for GitHub/GitLab/Gitea/Azure Repos, `x-token-auth` for Bitbucket). Clone, commit, push, Review & Publish, and Controller SCM still use the same generic Git workflow. No Azure/Gitea REST APIs.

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
Checkbox `git.auto_push` under **Advanced Git Settings → Repository Updates**. Default **on** for new configurations (`GIT_FORM_DEFAULTS.auto_push` is `true`). Imported JSON that omits `auto_push` uses that same documented default. Explicit `false` in imported or saved JSON stays off. Off for Hub-only / standalone AAP-tab runs by design.

### What does it do?
When true, a live bootstrap may commit and push after scaffolding. When false, work stays on the pod clone until you publish it with your own Git workflow. There is no Review & Publish panel in the current UI.

### When should I use it?
Leave on for unattended publication after live bootstrap. Uncheck it when you want to review the generated files on the pod clone (**Repo Tree**, **Generated Configs** on Step 6) before anything is pushed.

## Review & Publish
<!-- help-id: git.review_publish -->

### What is it?
A staged review-and-publish workflow in the server (`/api/git/review`, `/api/git/publish`). The Preflight Init UI does **not** include the panel today.

### What does it do?
Nothing in the UI. The normal path is: Run Bootstrap with auto-push off, inspect the pod clone on Step 6, then publish with your Git workflow (or leave auto-push on). Design details are in [Git Integration](git-integration.md).

### Safety
Temporary files (`.vault_pass`, `.vault-pass`, `ado-preflight-*.json`, `ado-extra-vars.json`) are never committed by the server push path. The Vault password file is created outside every Git checkout in a memory-backed directory (`/run/ado-vault`), is readable only by the Preflight process, and is removed when the run ends. A credential gate blocks any push that would include a credential file or a literal secret. Internal hostnames, domains, API endpoints and IP addresses are encrypted too: Bootstrap writes them into the Ansible Vault files that the generated repository already uses and leaves a reference under the same variable name. No form field changes and there is no extra step. This needs Vault encryption on (the default) and the Vault password for the run. If a plaintext hostname reaches the push, the gate stops it and names the file and key, never the value.

## Skip Git TLS certificate verification

### What is it?
Checkbox `git.skip_tls_verify` under **Advanced Git Settings → Connection Security**. For Git servers that use a self-signed certificate.

### What does it do?
Skips certificate verification for the clone and push. The shipped default for new configurations is **on** (`GIT_FORM_DEFAULTS.skip_tls_verify` is `true`), so untick it when your Git server has a trusted certificate. Imported JSON with an explicit value keeps that value. See [Git TLS troubleshooting](../troubleshooting/git-tls.md).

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
Shows expected Controller/bootstrap workflow rows from form flags. Does not push Git or run ansible.

## Git Tools — Git Diagnostics
<!-- help-id: git.tools.diagnostics -->

### What is it?
Client-side redacted summary (host, branch, whether token/vault are set, and whether certificate verification is skipped). Never prints token or password values.

### What does it do?
Toggles a diagnostics panel built by `buildGitDiagnostics`.

## Vars-only bootstrap
<!-- help-id: git.vars_only -->

### What is it?
Bootstrap mode that refreshes generated vars without rewriting the full Controller object set (`bootstrap_controller_vars_only` / `git.vars_only` style flags in the form).

### What does it do?
Keeps existing shared Controller org/inventory/project/EE objects in place while updating environment vars and related generated content.

### When should I use it?
When Controller already has the shared primitives and you only need vars/config refresh.

### What happens when I enable it?
Scaffolding passes vars-only extra-vars into the bootstrap chain. Auto-push behavior still follows `git.auto_push` unless Hub-only/standalone disables it.

## Hub-only / standalone collection update
<!-- help-id: git.hub_only -->

### What is it?
Mode for publishing or refreshing `infra.automation_development_office` on Private Automation Hub without a full Git-driven Controller rewrite (`standalone_run` / hub-only flags).

### What does it do?
Forces manual/local git handling for Hub collection update paths so bootstrap does not assume a Controller project sync cycle.

### When should I use it?
Hub content refresh or collection republish without changing Controller job topology.

### What happens when I enable it?
Git auto-push is typically off; Hub publish flags from the AAP form drive the collection update.
