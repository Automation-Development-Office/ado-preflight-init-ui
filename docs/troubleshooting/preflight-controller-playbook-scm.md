---
keywords: auto_push, playbook not found, controller project, scm, git, step 0
component: bootstrap_controller
status: proposed
---

# Contoller JT create fails: Playbook not found for project

## Symptoms

- Preflight workspace contains generated playbooks (e.g. `playbooks/rhel/ado-patch-host-bootstrap.yml`).
- Contoller job template apply fails:

```text
Unable to create job_template … Playbook not found for project
```

- Contoller project playbook list lacks the new paths (often only Grafana/scaffolding).

## Root cause

ADO Contoller JT apply validates playbook paths against the **Contoller project SCM tree**
(after project sync), not against the Preflight container workspace alone.

## Preferred fix (Preflight Review & Publish)

1. Generate with Simulation or live bootstrap (`auto_push` off).
2. Open **Review & Publish** (Git Tools or Bootstrap Execution).
3. **Review generated changes** — confirm additive adds (playbooks/JTs), excluded secrets, and no unrelated deletes.
4. **Publish approved changes** after explicit confirmation (Preflight commits/pushes; no force-push).
5. **Sync Contoller project** as a separate action; re-check playbook visibility.
6. Only then approve Contoller bootstrap / JT apply.

Do not hand-stage files from Cursor into the bootstrap clone.

With `git.auto_push=false` (manual git mode) and without Review & Publish:

1. Preflight generates playbooks into the local bootstrap clone.
2. Contoller project still syncs the **remote** git URL/branch/revision.
3. If that revision does not contain the new playbooks, JT create fails.

This is expected collection Contoller behavior, not a false positive from Simulation Mode.

## What auto_push=false does **not** mean

It does not mean Contoller can invent playbooks from the Preflight pod filesystem.
Inventory and Machine credentials can still apply without those playbooks.

It also does **not** mean Contoller apply is skipped. On a live Run Bootstrap with Using AAP enabled, Preflight still passes `apply_aap_configs=true` even when auto-push is off. Contoller may create/update inventory and credentials and then fail JT create with Playbook not found. **Simulation Mode** is the generate-only path that forces Contoller apply off today. A dedicated live “generate only / defer Contoller apply” control is a remaining product gap for the Generate → Review → Publish → Sync → Apply sequence.

## Safe remediation options (choose with operator approval)

| Option | Behavior | Risk |
|--------|----------|------|
| A. Approved push of generated content to the Contoller project branch | Contoller sync sees new playbooks; re-run bootstrap apply | Modifies shared git remote/branch — confirm URL/branch first |
| B. Contoller project already tracks a branch that includes the playbooks | No push needed; sync + re-apply JTs | Requires playbooks published another way |
| C. Split generate vs apply | Generate locally / review diff; push in a dedicated change window; then Contoller-only apply | Operational process, no code change |

**Do not** silently flip `auto_push` to true without confirming:

- Exact git URL (`aap.git_url` / `git.url`)
- Branch (`aap.git_branch`)
- Whether the remote is shared with other orgs/environments

## Lab Step 0 example (Chad)

| Item | Value |
|------|--------|
| Contoller project | `DEV-project` |
| SCM URL | `https://gitlab-git.apps.ocp.prod.rhlab/redhat-lab/bootstrap-sample.git` |
| Branch | `summit-connect` |
| Failure | Patch/Register JT create; workspace had playbooks; Contoller SCM did not |

## `rhel_servers` group

Collection creates Contoller group `rhel_servers` only when RHEL/patching **hosts** are
non-empty (`aap_config_vars.yml.j2`). Empty `hosts: []` → inventory may exist, group omitted.
Do not invent fake hosts to force the group.

## Verification

```bash
# Contoller project playbooks
curl -sk -H "Authorization: Bearer $TOKEN" \
  "$AAP/api/controller/v2/projects/$PROJECT_ID/playbooks/"
```

After SCM contains the paths, re-run bootstrap (idempotent) and confirm JT objects exist
**before** launching any jobs.
