# Bootstrap Console and Execution Workflow Assessment

**Status:** Track A UI approved and implemented (2026-12-11). Git engine changes deferred.  
**Preserves:** Current source changes; paused AG1 plan.  
**Does not:** Redesign the six-step wizard, Quick Actions, or create a second execution engine. Does not modify the Bootstrap collection or playbooks.

**Evidence run:** `ado-preflight-dev-openshift-admin-htpasswd-console-banner-20261211-203441.log` — playbook-only success (`POST /api/components/run`), two `PLAY RECAP` blocks, exit 0.

---

## 1. Current execution behavior

| Phase | API | What runs |
|-------|-----|-----------|
| Generate | `POST /api/bootstrap` | Preflight JSON, env/vault, scaffold playbooks; optional Git push; Controller apply only if Using AAP |
| Local execute | `POST /api/components/run` | Selected generated playbooks in the pod — no Git push, no Controller |
| Publish (explicit) | Git Review & Publish APIs | Operator-approved push |
| Controller | Using AAP | JT/WF apply, sync, workflow launch |

---

## 2. Workflow Progress — state bugs (authoritative outcome)

### 2a. Complete + Success + In progress simultaneously

**Root cause:** `workflowBadge` maps `partial` → `"In progress"` when any active row is `done` but not every active row is `done` (`App.jsx` ~26816–26829). `workflowActiveRows` keeps `pending` rows (not only `skipped`). After a finished playbook run, generation + execute are `done`, but `bs-cluster-prep` / `bs-git` stay `pending` → badge stays **In progress** while Execution Summary and the result line correctly say Complete / Success.

**Classification:** UI state bug.

### 2b. Irrelevant stages as unfinished work

Rows come from `buildBootstrapSteps()` + form flags (`clusterPrepDuringBootstrap`, `gitAutoPush`), not from the actual execution plan for this run. Bootstrap “OpenShift cluster prep” is a different path from “Run Selected Playbooks.” Local HTPasswd/banner success does not mark `bs-cluster-prep` done (`markWorkflowRows` never promotes external steps from playbook `PLAY RECAP`).

**Classification:** Existing design limitation + UX defect. Presentation must follow the **actual execution plan** for both AAP and No AAP; same panel chrome, different stage list.

---

## 3. Git integration independence

| Finding | Verdict |
|---------|---------|
| Docs (`wizard.md`) | Git auto-push is independent of AAP |
| Bootstrap engine (`server.js` `autoGitPush`) | Not gated on `aap.enabled === false` |
| Hub-only / Simulation / Generate Only | Force push off (intentional) |
| `/api/components/run` | Never pushes (intentional today) |
| Workflow Progress showing Git as Not started | Misleading when stage is inapplicable or already completed via another path — not proof Git is AAP-tied |

**Do not** auto-push on every playbook re-run. Respect `git.auto_push`, destination, environment, operator intent; never push plaintext credentials. Include Git push in the progress sequence **when applicable**, independently of AAP.

### Git behavior matrix

| Action | No AAP + auto_push | No AAP + Review & Publish | Using AAP + auto_push | Playbook re-run |
|--------|--------------------|---------------------------|-----------------------|-----------------|
| Generate automation / vars / vault | Yes | Yes | Yes | No (uses existing) |
| Unattended Git push | Yes (Bootstrap) | No (explicit) | Yes (Bootstrap) | **No** |
| Controller JT / WF / sync | No | No | Yes | No |
| Local playbook execute | Yes | Yes | Optional / Controller | Yes |

---

## 4. Workflow preview

`ControllerWorkflowPreview` is Bootstrap + Controller oriented. No AAP still exposes a Controller tab and Controller-framed copy even when the graph is empty. Preview should show the **actual planned execution** for the selected mode (generate → optional Git → playbooks for No AAP; plus Controller stages for Using AAP). Preserve server-authoritative plans and review-token protections.

---

## 5. Execution results / recap

| Capability | Exists | In Execution Summary? |
|------------|--------|------------------------|
| Full logs | Yes | Logs tab only |
| Playbook pass/fail counts | `parsePlaybookRunCounts` | Result line under Workflow Progress |
| Aggregate RECAP failed/unreachable | `parsePlayRecapTotals` | Failure diagnostics |
| Per-playbook ok/changed/failed/skipped/runtime/exit | Not assembled | **Gap** |

Keep full Ansible logs. Add concise per-playbook outcomes to Execution Summary without inventing success when evidence is missing. Keep Summary and Workflow Progress **complementary** (Summary = what/outcome/targets; Progress = stage sequence).

---

## 6. Confirmed regressions vs limitations

| Item | Verdict |
|------|---------|
| Simultaneous Complete / Success / In progress | **Bug** |
| Cluster prep / Git as Not started after local success | **Limitation + UX defect** |
| No AAP disables Bootstrap Git push | **Not confirmed** |
| Playbook re-run does not push | **Limitation / intentional** |
| Preview Controller-heavy on No AAP | **Limitation** |
| Summary lacks per-playbook recaps | **Gap** |
| Progress panel visual clutter | **UX defect** (see §8) |

---

## 7. Proposed corrections (tracks)

### Track A — UI (recommended first)

1. Fix overall status so it matches authoritative execution outcome (never **In progress** after successful completion).
2. Derive visible stages from the actual execution plan (same presentation for AAP and No AAP; different stage membership).
3. Include Git push when applicable, independent of AAP.
4. Workflow Progress **visual cleanup** (§8).
5. Mode-accurate Workflow preview.
6. Per-playbook recaps in Execution Summary from existing parsers.

### Track B — Git / docs (separate approval)

1. Smoke-verify Bootstrap No AAP + `auto_push`.
2. Document the matrix; surface Review & Publish when generate left unpublished changes.
3. Do not push on every `/api/components/run`.

### Out of scope

No wizard/Quick Actions redesign; no second execution engine; no collection/playbook changes for this work.

---

## 8. Additional requirement — Workflow Progress UI cleanup

### Current layout problems (source)

CSS in `src/init-shell.css` (`.ado-workflow-panel` / `.ado-workflow-list`) and markup in `App.jsx` (~31787–31870) produce:

- Fixed-height list with **internal scrollbar** inside an already scrollable Step 6 page.
- **Two-column** stage grid — execution order unclear.
- Per-stage **miniature progress bars** + floating **percentages** under each label.
- Large horizontal whitespace between label and status.
- Redundant signals: checkmark + percent + mini-bar + status text.
- Badge can say **In progress** after a completed run (§2a).

### Requirements (approved direction — not yet implemented)

| Requirement | Notes |
|-------------|--------|
| Remove fixed-height internal scrolling | Panel height grows with content |
| Expand naturally | No nested scroll for the stage list |
| Single-column execution sequence | Order = top → bottom |
| One overall progress bar | Completed applicable / total applicable |
| No per-stage percentages or mini-bars | Stages are Complete / Running / Pending / Failed / Skipped |
| Align icon, label, status | Consistent scan line |
| PatternFly + existing theme | Light and dark (`.ado-init-app.is-dark`) |
| No text clipping / horizontal overflow | Wrap or truncate with title tooltip if needed |
| Only applicable stages | From actual execution plan |
| Git push when applicable | Independent of AAP; correct order |
| Authoritative overall status | Never In progress after success |
| No fabricated percentages | Overall bar = completed stages / applicable stages only |
| Keep collapsible header | Existing chevron panel |
| Complementary to Execution Summary | Do not duplicate Summary fields |
| Same presentation AAP and No AAP | Workflow determines which stages appear |

### Proposed layout — Complete (No AAP example)

```text
▾ Workflow Progress                          [Complete]
Local / No AAP · 2 playbooks passed · 0 failed · 1m 7s
████████████████████████████████████████  (100%)
4 of 4 applicable stages completed

✓  Write Preflight JSON                      Complete
✓  Generate environment variables and Vault  Complete
✓  Generate component playbooks              Complete
✓  Execute selected playbooks                Complete
```

*(Reference mock: operator-provided “Suggested replacement” — Complete + In progress states.)*

### Proposed layout — In progress (No AAP example)

```text
▾ Workflow Progress                       [In progress]
Local / No AAP · Executing automation
████████████████░░░░░░░░░░░░░░░░░░░░░░  (50%)
2 of 4 stages completed

✓  Write Preflight JSON                      Complete
✓  Generate environment variables and Vault  Complete
◌  Generate component playbooks              Running
○  Execute selected playbooks                Pending
```

Git push appears in sequence when the plan includes it (e.g. after generate, before or after execute per server plan — do not invent order; use execution plan).

### Proposed layout — Failed (illustrative)

```text
▾ Workflow Progress                           [Failed]
Local / No AAP · 1 playbook passed · 1 failed · 42s
████████████████████░░░░░░░░░░░░░░░░░░  (partial)
2 of 4 applicable stages completed · 1 failed

✓  Write Preflight JSON                      Complete
✓  Generate environment variables and Vault  Complete
✓  Generate component playbooks              Complete
!  Execute selected playbooks                Failed
```

Failed stage uses Failed status (and existing failure summary / Logs). Overall badge = Failed or Partial Failure per existing `consoleResultLabel` rules — not In progress.

### Using AAP (same chrome, different stages)

Example membership when plan includes Controller:

```text
Write Preflight JSON
Generate environment variables and Vault
Generate component playbooks
Generate Controller JT and workflow seeds   (when Using AAP)
Apply Controller objects                    (when Using AAP)
Git push bootstrap repo                     (when auto_push / publish plan)
Controller project sync                     (when Using AAP + push/sync)
Execute / launch …                          (mode-specific)
```

Omit stages the plan does not run. Do not show Controller rows for No AAP. Do not show Bootstrap “cluster prep” when cluster changes are owned by selected playbooks for that run.

### Screenshot deliverables (when implementing)

Produce PatternFly-consistent screenshots (light + dark preferred) for:

1. **Running** — one Running stage, overall In progress, overall bar partial.
2. **Completed** — all applicable Complete, overall Complete, bar full.
3. **Failed** — failed stage marked, overall Failed, no In progress badge.

Store under `docs/design/` (e.g. `docs/design/p0-screenshots/workflow-progress-*.png`) when implementation is approved — **not before**.

### Implementation notes (for later — not now)

- Prefer CSS + markup changes to `.ado-workflow-*` in `init-shell.css` / `App.jsx`; reuse PatternFly `Progress` for the single overall bar if it fits without fighting the shell.
- Drive `N of M` and overall bar from applicable row states only (`done` / `failed` / `running` / `pending` / `skipped`).
- Fix badge logic in the same change set as the visual cleanup so Complete cannot show In progress.
- Install ISO progress (`InstallIsoConsole.jsx`) shares some classes — scope Bootstrap Console first; do not silently restyle Install OpenShift unless explicitly included.

---

## 9. Dynamic Workflow Progress model (summary)

```text
Execution Summary  →  operation, mode, targets, runtime, per-playbook recaps
Workflow Progress  →  ordered applicable stages + one overall bar + authoritative badge
```

Stages are derived from the execution plan. Presentation is identical for AAP and No AAP.

---

## 10. Stop for approval

No implementation. Ready for agreement on:

1. Track A UI first: badge fix + applicable stages + **§8 visual cleanup**.
2. Mode-accurate preview + Summary per-playbook recaps.
3. Git matrix docs / Review & Publish surfacing (Track B) without playbook-rerun auto-push.

**Consistent rule:** The workflow determines which stages appear; the presentation stays the same across AAP and No AAP.
