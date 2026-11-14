---
keywords: git, review, publish, scope, auto-push, controller, scm, secrets, vault, bootstrap, out of scope
---

# Git Integration
<!-- help-id: git.integration.overview -->

Git is a **supporting integration** for Preflight Init. Preflight Init is an automation initialization and bootstrap application. It uses Git to **safely publish and verify ADO-generated automation** so AAP Contoller (or a standalone clone) can run the same playbooks.

Preflight must **not** become a general-purpose Git client, repository manager, or GitOps platform.

For beginners, publishing should feel like **reviewing and publishing automation**, not operating Git. Experienced engineers can expand technical details (repository, branch, revision, files, Contoller project) without needing Preflight to grow into a Git product.

Related field-level help: [Git configuration](git-configuration.md). Contoller playbook visibility: [preflight Contoller playbook SCM](../troubleshooting/preflight-controller-playbook-scm.md).

## Why Preflight uses Git
<!-- help-id: git.integration.why -->

### What is it?
The path from form answers to runnable automation:

`Configure → Generate Only → Review → Publish → Sync AAP Project → Apply AAP Configuration → Run`

| Layer | Responsibility |
|---|---|
| Preflight Init | Capture intent, generate artifacts, review, approve publish, sync project, apply Contoller config when approved |
| Git integration | Store published playbooks/configs on the project SCM branch Contoller syncs |
| AAP Contoller | Project sync + job templates/workflows that reference those playbooks |
| `infra.ado` collection | Real automation roles and bootstrap generators (source of truth for behavior) |

**Important:** Turning off **Automatically push** only disables Git push. Legacy **Run Bootstrap** with Using AAP still applies Contoller objects. Prefer **Generate Only** for publishable artifacts without Contoller mutation.

### What does it do?
Without published playbooks on the Contoller project SCM, Contoller job templates fail with **Playbook not found** even when generation succeeded on the Preflight pod.

### When should I use it?
Whenever Contoller (or another consumer) must run playbooks that Preflight just generated.

## Beginner walkthrough — publish automation
<!-- help-id: git.integration.beginner -->

1. **Configure** — Step 2 Git Configuration: repository URL, branch, token. Leave **Automatically push** off for interactive use.
2. **Test** — Git Tools → **Test Git Connection** / **Verify Branch** (read-only).
3. **Generate Only** — Bootstrap Console primary action. Writes publishable artifacts on the real pod clone. Never pushes Git, never applies Contoller, never syncs projects, never launches jobs. (Simulation Mode remains a separate disposable test path.)
4. **Review** — Follow the suggested next step → **Review generated changes**. Read the plain-English summary first.
5. **Approve** — Confirm destination repo/branch, selected files, secret exclusions, and any overwrite/vault acknowledgements.
6. **Publish** — **Publish approved changes**. Preflight commits and pushes only the approved set (no force-push).
7. **Sync AAP Project** — Contoller project update only. Confirm playbooks are visible.
8. **Apply AAP Configuration** — Creates/updates inventory, credentials, JTs, workflows. Requires the same generation candidate (fingerprint). Never launches infrastructure jobs.
9. **Run Automation** — Explicit job launch only when you intend to run it.

Legacy **Run Bootstrap** remains under Advanced actions for compatibility; it can still combine generate + optional push + Contoller apply.

Simulation Mode can review local candidates; it blocks publish to the real remote.

## Advanced technical reference
<!-- help-id: git.integration.advanced -->

### Configuration (implemented)

| UI / key | Behavior |
|---|---|
| Repository URL (`aap.git_url`) | Clone/push destination; should match Contoller project SCM |
| Git provider (`scm_tool`) | `github`, `gitlab`, `bitbucket`, `gitea`, `azure_repos` (legacy `other` still imports). Same clone/push workflow; Bitbucket uses bearer auth |
| Branch (`aap.git_branch`) | Single branch used for clone and publish |
| Token / optional username | Auth for HTTPS Git operations |
| Skip TLS verify | Documented TLS escape hatch; prefer trusted CA |
| Auto-push (`git.auto_push`) | Unattended push after live bootstrap. Default **on** for new configurations; explicit `false` in saved/imported JSON is preserved. Uncheck for Review & Publish |
| Existing file handling (`git.overrides.*`) | Incremental (default), replace env vars, replace JT/workflows, or destructive re-clone |

### APIs (implemented)

| Endpoint | Purpose |
|---|---|
| `POST /api/git/test` | Read-only `git ls-remote` connectivity/auth |
| `POST /api/git/verify-branch` | Confirm branch exists (no create/modify) |
| `POST /api/git/review` | Build additive publication candidate from Preflight-generated `repoDir` |
| `GET /api/git/review` | Return current candidate |
| `POST /api/git/publish` | Explicit approve + commit/push selected paths |
| `POST /api/git/discard-candidate` | Drop unpublished candidate |
| `POST /api/controller/project-sync` | Contoller project update only — no JT apply, no job launch |
| `POST /api/bootstrap/generate-only` | Publishable generate on real clone — Contoller apply/push/sync/jobs forced off |
| `POST /api/controller/apply` | Apply Contoller configs after publish+sync guards; dry-run unless `ADO_PREFLIGHT_ALLOW_CONTROLLER_APPLY=true` |
| `GET /api/workflow/state` | Generation artifact + recommended next action |

Core classification/safety logic: `git-publish-review.js`, `src/bootstrapSafety.mjs`, `src/artifactContinuity.mjs`. Push/commit helpers and secret gitignore: `server.js`.

### What generation creates and where it lives

| Mode | Storage |
|---|---|
| Generate Only / live bootstrap | `/workspace/bootstrap-sample` (pod clone of configured Git URL/branch) |
| Simulation | `/workspace/simulation-runs/<id>/bootstrap-sample` (disposable; not the live Contoller SCM until you publish from Generate Only / live generation) |

Typical artifacts: `playbooks/`, `configs/job_templates/`, `configs/workflows/`, `group_vars/`, Contoller seed YAML, plus working files that must never be published (see Security).

### Existing file handling

| Mode | Effect on the **pod clone** |
|---|---|
| Default (all override checkboxes off) | Write/update without wiping folders |
| Replace environment variables | Deletes/regenerates `group_vars/all/<env>` |
| Replace job templates and workflows | Deletes/regenerates `configs/job_templates` and `configs/workflows` |
| Replace all (destructive) | Re-clones and wipes `group_vars`, `playbooks`, `configs` |

**Review & Publish** defaults to **additive** publication against the remote tip: it proposes adds/updates for generated paths and **preserves unrelated remote automation** (for example existing Grafana/OpenShift workflows). Cleanup means preparing a safe publication candidate — not deleting other teams' automation.

### Review & Publish (implemented)
<!-- help-id: git.review_publish -->

1. Builds a candidate from Preflight-generated output only (not an external Cursor staging directory).
2. Shows destination repository/branch, adds/modifies/deletes (deletes not selected by default), excluded secrets, conflicts, Contoller SCM mismatch warnings, and playbook readiness.
3. Requires explicit approval before push; revalidates remote revision; refuses force-push.
4. Encrypted Ansible Vault files require explicit acknowledgement — encryption is **not** automatic approval to publish.

### Contoller relationship (implemented, separately approved)

- Contoller job templates reference playbook paths that must exist on the synced project revision.
- Publish → project sync → verify playbooks → then Contoller bootstrap/apply.
- Project sync does **not** apply job templates or launch VMs/jobs.

## Security and safety
<!-- help-id: git.integration.security -->

### Never published (hard-blocked)

- `.vault_pass` / `.vault_pass.*`
- Plaintext `ado-preflight-*.json`
- `ado-extra-vars.json`
- Content that looks like private keys or live tokens

### Vault files

`$ANSIBLE_VAULT` files may be selected only after explicit review acknowledgement.

### Approval rules

- Secrets cannot be bypassed.
- Overwrites of existing remote files require acknowledgement.
- Additive mode blocks unrelated deletions.
- Publish responses always report `controllerApply: false` and `jobsLaunched: false`.

## Troubleshooting and recovery
<!-- help-id: git.integration.recovery -->

| Symptom | What to do in Preflight |
|---|---|
| Connection/auth failed | Fix URL/token/TLS → Test Git Connection. See Git Diagnostics (redacted). |
| Branch missing | Verify Branch; create the branch **outside** Preflight if needed. |
| Playbook not found on Contoller | Publish approved playbooks → Sync Contoller project → re-check readiness. |
| Remote advanced since review | Refresh Review & Publish; re-approve. No force-push. |
| Bad unpublished candidate | Discard unpublished candidate; regenerate; review again. |
| Accidental auto-push concern | Keep auto-push off; use Review & Publish. |

TLS details: [git-tls troubleshooting](../troubleshooting/git-tls.md).

## Supported vs limited vs planned vs out of scope
<!-- help-id: git.integration.scope -->

### Supported (implemented)

- Configure repository, branch, credentials
- Test connectivity and verify branch (read-only)
- Generate and inspect automation on the pod
- Detect secrets, conflicts, and destructive overwrite risk
- Additive Review & Publish with explicit approval
- Contoller project sync request + playbook readiness hints
- Redacted diagnostics; Simulation Mode (generate without external push/apply)

### Limited (implemented, intentionally shallow)

- Technical file lists / candidate summary (not a full interactive diff viewer)
- Publication “history” = current candidate + last publish result in-session (not a Git log browser)
- Replace-all / deletion-heavy publish (API-capable; UI promotes additive)

### Planned / optional later (not product commitments)

- Richer plain-English ↔ YAML preview experience
- Optional create-branch / pull-request helpers **only if** they stay subordinate to publish-automation
- Deeper Contoller “which JTs are ready” matrix after sync

Mark anything not listed under **Supported** as unavailable until implemented and documented as such.

### Out of scope (will not become Preflight features)

- General repository browsing or file editing as a Git IDE
- Merge conflict resolution UI, rebasing, cherry-picking, interactive rebase
- Managing Git users, permissions, or creating/deleting repositories on the Git server
- Full GitOps lifecycle (Argo CD app-of-apps, multi-repo promotion boards, etc.)
- Force-push, history rewriting, or bypassing secret protection
- Cursor (or any agent) hand-staging commits as a substitute for Review & Publish

## Functionality inventory (docs ↔ code)

| Capability | Status | Primary surface |
|---|---|---|
| Repo/branch/token form | Implemented | Step 2 Git Configuration |
| Auto-push checkbox | Implemented (default off) | Advanced Git Settings |
| Override / destructive local regenerate | Implemented | Advanced → Existing File Handling |
| Test connection / verify branch | Implemented | Git Tools + Branch field |
| Review & Publish UI | Implemented | Git Tools + Bootstrap Execution |
| Secret gitignore + strip on commit | Implemented | `server.js` |
| Additive candidate builder | Implemented | `git-publish-review.js` |
| Contoller project sync button | Implemented | Review & Publish |
| Contoller JT apply / job launch from Git panel | Not in scope here | Separate bootstrap approval |
| Create PR / merge / rebase | Out of scope | — |
| Generic Git browse/edit | Out of scope | — |

## Gaps (documentation vs product)

| Gap | Notes |
|---|---|
| **Live generate still applies Contoller when Using AAP** | `auto_push=false` only skips Git push. Live `/api/bootstrap` still sets `apply_aap_configs=true` when Using AAP. **Simulation** is currently the only generate-only path that forces Contoller apply off. Needed for: Generate → Review → Publish → Sync → Apply as five separate approvals. |
| Live lab publish of Phase-A playbooks | Review/publish workflow implemented; real `summit-connect` publish still requires human approval |
| Contoller sync verified end-to-end after publish | API exists; treat Contoller bootstrap as a separate gate |
| Full unified diff viewer | Candidate lists paths; not a side-by-side GitHub-style diff UI |
| Long-term publish history archive | Not a Git log product — use the Git host for history |
| Beginner copy still mentions “Git” in places | Intent: keep outcome language primary (“publish automation”); refine labels as UX iterates |

When behavior changes, update this guide, [git-configuration.md](git-configuration.md), and rebuild the assistant bundle with `python3 scripts/build-assistant-knowledge.py`.
