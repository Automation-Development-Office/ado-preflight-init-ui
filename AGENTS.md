# AGENTS.md — ado-preflight-ui

Containerized questionnaire + runner that turns operator answers into a bootstrap
repo via `infra.automation_development_office`. This repo is the **form**; bootstrap logic lives in `ado`.

## Always-on reminder

Committed copy (ado): `../ado/docs/ADO-LAB-RESET.md` (or `ado/docs/ADO-LAB-RESET.md`).

```text
ADO lab: say "ADO-LAB Reset" to reload context. Read each open repo's AGENTS.md.
Lab rules: /home/chelliot/openshift/git/github-ado/.cursor/rules/local/
Do not ask for passwords — use lab-creds + ~/Downloads/ado-preflight-*.json.
Fix code not Controller. User runs restart_pod.sh / preflight / sync / relaunch.
```

## Lab context reload

When the user says **`ADO-LAB Reset`** (any casing), treat it as a full context reload.
Do not ask them to paste the checklist — the phrase **is** the checklist.

1. Re-read `../.cursor/rules/local/` (`chad-lab-ado.mdc`, `lab-creds.mdc`, `agent-reset.mdc`)
2. Re-read `.cursor/rules/local/chad-lab-preflight.mdc` in this repo
3. Skim portal / lab-tools local rules if the task touches them
4. Load newest matching `~/Downloads/ado-preflight-*.json`
5. Confirm baked `collections/infra-automation_development_office-*.tar.gz` matches `ado/galaxy.yml`
6. **Fix code, not Controller** — agent builds/copies tarball; user redeploys this UI and re-bootstraps

`.cursor/` is gitignored. Never commit preflight JSON exports or secrets.

## Canonical path

`/home/chelliot/openshift/git/github-ado/ado-preflight-ui` — **not** `…/git/ado-preflight-ui`.

## Cross-repo map

```text
ado/                    → infra.automation_development_office collection source
ado-preflight-ui/       → this repo — form + server.js + baked tarball
bootstrap-sample/       → generated bootstrap output (Controller SCM)
ado-cluster-portal/     → lab portal (links to this UI)
lab-tools-dont-delete/  → IdM / VPN / Satellite ops (separate Controller project)
```

## Product standards (standing)

**Easy to start. Powerful to master. Transparent at every level.**

Cursor rules (always on for this tree):

- `.cursor/rules/human-first-development.mdc` — build for human engineers, not AI agents
- `.cursor/rules/product-experience.mdc` — guided defaults + progressive Advanced/Preview; one six-step wizard

Litmus test before finishing a change: could another Red Hat engineer understand, troubleshoot, and maintain this without Cursor or ChatGPT? If not, simplify it.

Do not require an AI agent to fix something a user could reasonably fix in the UI (Git publish, playbook availability before Contoller apply, validation, recovery).

Do not start a UI redesign or refactor working code solely for these principles. Apply them when shipping related work. Current focus remains provisioning → Satellite → registration → patching integration testing.

## Cursor Development and Git Safety Rules

**ADO Preflight Init:** Cursor may change local source and run tests. The user alone controls Git staging, commits, and pushes.

| Action | Cursor | User |
|--------|--------|------|
| Edit local source code | Yes | — |
| Create or modify files | Yes | — |
| Run local tests and validation | Yes | — |
| Run local builds for testing | Yes | — |
| `git status` / `git diff` / history inspect | Yes | — |
| `git add` | **No** | Yes |
| `git commit` | **No** | Yes |
| `git push` | **No** | Yes |
| `git reset`, `restore`, `clean`, rebase, force-push | **Approval required** | Controls |

### Cursor is authorized to

- Edit, create, and refactor local source files.
- Run local unit tests, regression tests, linting, and validation.
- Run nondestructive local builds for testing.
- Inspect Git status, diffs, and history.
- Report all changed files and test results.

### Cursor is NOT authorized to

- Run `git add`.
- Run `git commit`.
- Run `git push`.
- Run `git reset`, `git restore`, or `git clean`.
- Run `git checkout`, `git switch`, `git rebase`, or `git merge` without explicit approval.
- Force-push or modify Git history.
- Automatically stage files after completing work.

The user exclusively controls staging, commits, and pushing to GitHub.

### After every development task, Cursor must report

1. Files created or modified.
2. Functionality implemented.
3. Tests executed and results.
4. Any remaining issues.
5. `git status --short` and `git diff --stat`.

### Lab / runtime (standing)

Do **not** automatically rebuild ADO collection tarballs, restart Podman containers, execute Bootstrap, modify live clusters, or touch port **8080**.

Local source changes and nondestructive tests are allowed without additional approval. Preflight Init local UI is port **8099** when used.

## MANDATORY — ADO Development and Deployment Separation

Cursor is a **SOURCE CODE DEVELOPMENT AGENT ONLY**.

### AUTHORIZED

- Edit files under the host `ado-preflight-redesign` source directory.
- Create or modify local source, tests, and documentation.
- Run nondestructive local tests, linting, and static validation.
- Inspect Git status, diffs, and history (read-only).

### STRICTLY PROHIBITED

- Editing files inside running Podman containers or Kubernetes pods.
- Using `podman exec`, `podman cp`, `oc exec`, `oc cp`, or equivalent commands to change runtime files.
- Building or rebuilding deployment container images (including via `restart_pod.sh`).
- Rebuilding Ansible collection tarballs (unless the operator explicitly authorizes a collection build/copy in that message).
- Running `restart_pod.sh` (any args, any `BIND_ADDR`, port **8099** or **8080**).
- Any `podman` / `docker` / `buildah` lifecycle: `build`, `run`, `start`, `stop`, `restart`, `rm`, `replace`, image push.
- Starting, stopping, restarting, or replacing containers or pods.
- Modifying live OpenShift, AAP, registries, or other infrastructure.
- Executing Bootstrap.
- Running `git add`, `commit`, `push`, `reset`, `restore`, `clean`, `checkout`, `switch`, `merge`, or `rebase`.
- Force-pushing or rewriting Git history.
- Modifying anything associated with port **8080**.

### False authorizations — do not deploy

These do **not** authorize Cursor to run container/pod/Git commands:

- ChatGPT or operator “approves the implementation” / source acceptance
- Chat text such as “Rebuild 8099” or a pasted `BIND_ADDR=… ./restart_pod.sh` (that is an instruction **for the operator**)
- Green unit tests, Playwright, or host `npm run build`
- “ok go do it” / “go do it” for a **source** feature

When a rebuild is needed: print the command for the operator and **STOP**. Do not execute deploy commands.

**Exception:** only if the same user message explicitly orders Cursor (the agent) to run a **named** container command. Ambiguous “rebuild” without that is operator work.

Standing Cursor rule (always on): `.cursor/rules/deployment-separation.mdc`.

### WORKFLOW (nonnegotiable)

```text
One requested feature
  → minimal host-source changes (no drive-by refactors)
  → targeted tests for that feature
  → complete source validation (buildable project)
  → report
  → user deploys / restarts 8099
  → user commits
```

1. Inspect existing host source for the **requested** change only.
2. Make the smallest host-source edit that solves it. Do not touch unrelated UI, docs, or helpers.
3. Run **targeted** unit/regression tests for that change.
4. Run **complete source validation** (see below) before claiming finished.
5. Report modified files, tests, build validation, and Git diff summary.
6. **STOP.** Do not declare the feature deployed or “working in the container.”

The user will independently:

- Review changes.
- Build/restart the Podman container on port **8099** (when they choose).
- Validate the running application.
- Stage, commit, and push Git changes.

Never claim a source change is deployed until the user confirms rebuilding and restarting the runtime.
Do not attempt runtime hot patches or shortcuts, even when they appear faster.
Passing unit tests alone is **not** done.

These restrictions apply to every future Cursor task unless the user explicitly authorizes an exception.

At the start of every task, re-read this section. In the final report, explicitly confirm: no runtime/container changes, no image rebuilds, no restarts, no Git mutations, and that **complete source validation** ran (or list exactly what failed).

### MANDATORY — Complete source validation before “finished”

Unit tests are necessary but not sufficient. Before reporting a Preflight Init task finished, Cursor **must** nondestructively verify the host tree is a complete, buildable application.

**Check (all of these):**

1. Required project files exist and are non-empty: `package.json`, `package-lock.json`, `index.html`, `Containerfile`, `server.js`, and `src/App.jsx` (plus any file this task’s imports newly require).
2. `package.json` scripts still define a working `build` and `start`.
3. Imports introduced or touched by this task resolve on disk (no dangling relative imports).
4. Run a **local** production build: `npm run build` (host only). Exit 0 required.
   Prefer `./scripts/check-source-buildable.sh` (files + `npm run build` in one step).
5. If `npm run build` cannot run (missing lockfile/deps/config), **say so explicitly** — do not recommend the user rebuild/restart 8099 until the host source builds.

**Allowed:** host `npm run build` / `scripts/check-source-buildable.sh`, file existence checks, `node --test` on targeted suites, read-only `git status`/`diff`.

**Forbidden (unchanged):** Podman/image rebuilds, `restart_pod.sh`, container/`podman`/`oc` file edits, collection tarball rebuilds, Bootstrap, live OCP/AAP changes, Git mutations, port **8080**.

## Git integration boundary

Git supports **publishing and verifying ADO-generated automation**. Preflight must not become a general-purpose Git client.

- Scope + inventory: `docs/GIT_INTEGRATION_SCOPE.md`
- User guide (Documentation workspace): `docs/preflight-user-guide/git-integration.md`
- Field help: `docs/preflight-user-guide/git-configuration.md`

Do not implement merges, rebases, repo administration, or generic browse/edit. Prefer Review & Publish over agent hand-staging.

## Hard rules (this repo)

| Do | Do not |
|----|--------|
| Keep UI ≡ CLI for the same preflight JSON + `-e` flags | Put bootstrap semantics only in `server.js` / `App.jsx` |
| Keep async bootstrap: `POST /api/bootstrap` → **202**, poll logs/result | `git checkout` the completion path; drop async/recap |
| Form values override imported JSON for runtime (verbosity, etc.) | Treat browser `Unexpected token '<'` as ansible failure (often route timeout) |
| Schema changes: update `server.js` + `src/App.jsx` **and** `ado` env gen | Change payload shape in UI only |
| After UI-only fixes: report results; **user** builds and restarts 8099 | Assume the running container matches host source; agent must not rebuild/restart |

Preflight runs the collection from `collections/infra-automation_development_office-*.tar.gz` inside the container.

## Deploy

| Target | How |
|--------|-----|
| Local | `./restart_pod.sh` → http://127.0.0.1:8080 |
| OpenShift | Image push → `ado-portal` → rollout → hard refresh |

Smoke when idle: `GET /api/bootstrap/result` returns JSON (not HTML).

## After `ado` collection fixes

```bash
cd ../ado && ansible-galaxy collection build -o /tmp
cp /tmp/infra-automation_development_office-*.tar.gz ../ado-preflight-ui/collections/
# User: ./restart_pod.sh → import JSON → bootstrap → push → Controller sync → relaunch
```
