# Quick Actions, Components and Bootstrap: execution scope

Status: **Phase A approved. B0 done (Review ≡ legacy standalone execution). B1 done (pure resolver, not wired in). B2 and C not started.**

## Decisions (approved)

| # | Decision |
|---|---|
| 1 | Keep `aap.standalone_run` working for imports and CLI. The new UI stops writing it only after its replacement is verified. |
| 2 | "Configure AAP only" is an AAP-focused run, not every AAP operation. Include only the AAP operations enabled and configured for the run, plus dependencies. Audit what the role can really include or exclude and do not promise finer scope than the backend enforces. |
| 3 | Session-local `runScope`, pure `resolveRunPlan()`, server re-resolution and a fingerprint check. A mismatch is a 409 that requires review; it never silently rebuilds another plan. The fingerprint is computed from a canonical, sanitized plan, is not authorization, and never enters logs or persisted secrets. |
| 4 | Drop the temporary scope on refresh. |
| 5 | Fix the Review/execution mismatch first (B0). |
| 6 | Triage the Review baseline failures before changing the shared Review gate. Do not edit the baseline to fit new behavior. |

Phase order: **B0** Review fix + triage, **B1** pure resolver, **B2** navigation and scope UI,
**C** server enforcement and Bootstrap integration. OpenShift Virt Phase 3 waits for C.

## Correction to the Phase A report

Section 3, case A said Step 5 omits Galaxy setup in a Components-owned run. That is only
true of the **planned automation chips**. The Step 5 **text plan** does list
`Credentials: Galaxy/Hub (…)`. The finding that stands: components ownership hides
Configure AAP actions from the chips while the same run executes them.

## B0: what changed

Case D below was the confirmed defect: Review said VM would run, the server runs no components.

| | Before | After |
|---|---|---|
| Plan line 1 (standalone + VM) | `Selected components: provision/openshift_virt` beside `Job templates: skipped` | `Selected components: (none)` |
| Owner / button | `components` / **Run Bootstrap** | `configure-aap` / **Run AAP Bootstrap** |
| Planned chips | `openshift_virt` | `galaxy_setup`, `hub_tabs_only` |
| `standalone_run=false`, `hub_update_collection_only=true` | Review: hub-only. Server: full Bootstrap | Both: full Bootstrap |
| Saved component selection | n/a | unchanged (Review works on a copy) |

`src/standaloneRun.mjs` (`isStandaloneRun`, `applyStandaloneRun`) is the single definition,
used by the plan, ownership, planned automation, Review plan view, configure counts,
recap, safety, run state, import navigation, fingerprint identity and `App.jsx` Step 5.

### Server inconsistency found (not changed)

`standalone_run: false` with `hub.update_only: true`: `normalizePreflightPayload` decides about
stripping components **before** it re-applies `hub.update_only`. The written JSON keeps the
components while execution uses hub-only flags (`selectedComponents='hub_update'`, no component
playbooks generated). The UI cannot produce it; a hand-edited or legacy file can. A CLI replay of
that JSON is therefore not identical to the UI run. Pinned by a test. **Decided: fix in Phase C.** Input
stays supported with the existing precedence; output persists the normalized effective configuration;
a CLI replay of the generated JSON must run the same operations. The pinning test is updated then.

### Baseline triage (8 Review-related entries, not 7)

All eight failed for one confirmed reason. Install AAP on OpenShift now requires two steps before
Review lets you continue: the **Discover** inventory, and a selected **Install mode**. The tests'
fixtures set neither. The gate is deliberate (`aapInstallDiscovery.mjs`); the fixtures were stale.

Resolved at the start of B1 (see "B1: baseline" below): fixtures corrected, one real plumbing
defect fixed, the eight identities removed from `tests/baseline/known-failures.json`.

## B1: pure run-plan resolver

`src/runPlan.mjs`: `resolveRunPlan({ data, scope })`. Pure. No I/O, no mutation, no execution.
**Not wired** into Step 5, Step 6, the sidebar or `server.js`. No navigation, no scope prompts.
Tests: `tests/run-plan-resolver.test.mjs` (49).

### B1: baseline

| | Before | After |
|---|---|---|
| Known failures | 17 | 9 |
| Removed | | 8 Review identities (`hub-s3-install-mapping`, `nov13-14-recovery-inventory`, `quick-action-review-nav` x3, `wizard-step-status-icons` x3) |
| New helper | | `tests/helpers/installAapDiscovery.mjs` (real `buildAapInstallDiscoveryInventory`, clean inventory, explicit install mode) |
| New tests | | `tests/install-aap-review-gate.test.mjs` (12): missing inventory, missing mode, unconfirmed `clean_reinstall`, fresh/resume pass |
| Production fix | | Sidebar Review status ignored the Discover inventory (`wizardInitStepStatuses` helper plumbing). Fixed in `wizardArchitecture.mjs` and the `App.jsx` call site |
| Other 9 entries | | untouched |

### Contract

```text
scope = {
  mode: 'wizard' | 'quick-only' | 'quick-plus-selected',   // default 'wizard'
  entry: 'configure-aap' | 'configure-openshift' | 'install-aap' | null,
  includeActions: [operation ids],   // asks for more; cannot enable a disabled setting
  excludeActions: [operation ids]    // temporary skip; saved settings are never changed
}
```

| Plan field | Meaning |
|---|---|
| `scope.requested` / `scope.executable` | What was asked for, and what the engine will really do (engine mode, components, actions, Controller apply, legacy standalone) |
| `engine` | `full`, `standalone` (AAP tabs only), `vars-only`, `install-aap`, `none` |
| `included[]` | Operations that run. Each has `id`, `kind`, `label`, `sources` (`quick-action`, `saved-selection`, `saved-configuration`, `dependency`, `engine-mode`) and, for vars-only, `effect: 'generate-only'` |
| `excluded[]` | Operations that are configured but skipped this run, with `code` (`scope-excluded`, `quick-action-scope`, `engine-mode`, `legacy-standalone`, `aap-disabled`) and `enforcedBy` (`effective-config` or `engine-mode`) |
| `dependencies[]` | Required prerequisites (vault password, AAP connection, Galaxy token, OpenShift connection, component fields, Controller apply) with `satisfied` and `missing` |
| `conflicts[]` | Overlaps and requests that cannot share a run (legacy standalone vs components, install vs components, same operation named twice) |
| `limitations[]` | Where the request is finer than the engine. Each has `requested`, `executable`, `reason`, `evidence` |
| `sideEffects[]` | Effects that cannot be separated from an included operation (`separable: false`) |
| `issues[]` | `error` / `warning` with `edit: { workspace, tab, field }`. Logical targets; B2 maps them to the UI |
| `canExecute` | No error issues and something to run |
| `effectiveData` | Clone of the saved configuration with exclusions applied. **Non-enumerable** because it holds secrets |
| `fingerprint`, `secretSlots` | See "Fingerprint" |

Operation ids: `aap.controller_apply`, `aap.galaxy_setup`, `aap.hub_publish_ado`,
`aap.hub_publish_preflight`, `aap.hub_push_ee`, `aap.gateway_auth`, `aap.onboard`,
`aap.license_attach`, `aap.dedicated_hub_postgres`, `aap.install`, `component:<app>`,
`option:<group>/<option>`.

### Actual operation boundaries (audited in `infra.ado`, read-only)

| Boundary | What the engine really does | Resolver behavior |
|---|---|---|
| Components | All or nothing per run. They need generated playbooks and Controller templates, so they run in `full` mode | Excluding one component is **not** supported: `component-exclusion-unsupported`, it stays included. Skip all of them with a Quick Action `quick-only` run |
| Controller apply | One bundle: organization (create only), inventories, projects, credentials, EE records, job and workflow templates. No per-object flags. Skipped in `standalone`, `vars-only`, `install-aap` | Included as a **dependency** whenever components run. Exclusion while components run: `controller-apply-required-by-components`, it stays |
| Galaxy setup | Own flag (`aap.galaxy_setup_enabled`). Also edits the organization's Galaxy credential list, and in AAP tabs only creates the form organization (name only) when missing. Not separable | Excluding clears the flag in the effective copy. Side effects are listed |
| Hub publish ADO / preflight, Hub EE push, gateway auth, onboarding, license attach, dedicated Hub Postgres | Each has its own flag | Excluding clears that flag in the effective copy (and the legacy `hub.*` copy, which the server would otherwise re-enable) |
| AAP tabs only | Cannot carry components | Components and "Configure AAP only" never share a run. "AAP + VM" is `full` with the Controller bundle as a dependency |
| Vars only | Generates and ends the play; nothing is applied | AAP actions excluded with `engine-mode`. A Quick Action that runs only AAP actions outranks saved vars-only (`vars-only-ignored`) |
| Full AAP install | Skips Controller apply and component generation | Components excluded with `engine-mode`, conflict reported |

"Configure AAP only" includes the AAP actions **enabled in the saved configuration** and nothing
else. It does not add Controller apply (ask for it with `includeActions`). A saved Galaxy setting
does not run in a run that excludes it, and a Quick Action for another area does not run it.

### Legacy input

Same precedence as `server.js` (via `standaloneRun.mjs`): `hub.update_only` defined means
`standalone_run === true || hub.update_only === true`, otherwise `standalone_run` when defined,
otherwise `hub_update_collection_only`. Explicit `hub.publish_ado_collection`,
`hub.publish_preflight_collections` and `hub.push_ee` override the `aap.*` copies. Legacy
standalone always wins over a requested scope. Tested against the real server for all 27
combinations. The known `standalone_run:false` + `hub.update_only:true` inconsistency is **not**
fixed here (Phase C, with the persisted effective configuration).

### Fingerprint (design)

- `fingerprint.structure` = SHA-256 of the canonical plan: engine, included and excluded ids with
  codes, limitation codes, and the sanitized effective configuration. Every secret value
  (a leaf under a key such as password, token, secret, key material) is reduced to set/unset.
  Safe to log. It never changes when only a secret value changes, so it is not an oracle.
- `secretSlots` = the paths of credentials the included operations may use. Credentials used only
  by an excluded operation are dropped (Galaxy token in a run without Galaxy). Unknown secret
  paths are always relevant.
- `bindPlanFingerprint(plan, mac)` returns a keyed tag over structure plus the relevant secret
  values. `mac` is supplied by the caller: an HMAC with a random per-session key that lives in
  memory only (the server holds it; the browser never needs it). A plain hash of a low-entropy
  secret is brute-forceable, so no unkeyed secret-derived value exists anywhere.
- Never persist, export or log the tag. It is a stale-plan detector, not authorization.
- Phase C: a "plan preview" endpoint returns the tag, the run request carries it, the server
  re-resolves from the submitted payload and answers **409** with the changed plan on mismatch.
  It never silently rebuilds and runs a different plan.

### Remaining gaps (reported, not hidden)

1. Not wired: Step 5, Step 6, the sidebar and `server.js` still use the old derivations.
2. Per-operation requirement checks reuse the shared wizard checks. Hub-specific fields (Hub
   hostname, registry) are still validated only by `server.js`. Component-to-component
   dependencies (`platformDependencies.mjs`) are not evaluated.
3. `edit` targets are logical (`workspace`, `tab`, `field`); B2 must map them to real UI.
4. The server counts enabled Galaxy credential entries as AAP tab work even when
   `galaxy_setup_enabled` is false, but the role runs Galaxy only when the flag is true. A saved
   configuration like that passes server validation and does nothing. The resolver reports
   `nothing-to-run`. Server unchanged.
5. The vars-only and full-install interactions rest on the audited role gates; no live run was made.
6. Engine "standalone" is expressed through the legacy flag (`aap.standalone_run`) in
   `effectiveData`. Phase C replaces that translation with `run_scope`.
7. `install-openshift` is not an entry; its execution path is separate.
8. Phase C: fix the legacy hub-only JSON inconsistency (input stays supported, output persists the
   normalized effective configuration, CLI replay runs the same operations); update its pinning test.

## 1. The problem in one sentence

Preflight keeps one saved form. Both Quick Actions and Step 4 write into it,
and Bootstrap runs *whatever the saved form says*. There is no separate notion
of "what this run will do", so Review, validation and execution each derive it
independently and can disagree.

## 2. What exists today

### 2.1 State ownership

| State | Where | Persisted | Meaning |
|---|---|---|---|
| `wizardData` | `App.jsx` | localStorage (secrets stripped), export JSON | Saved configuration **and** Step 4 selection (`components[]`, `component_apps`, `component_options`) |
| `quickAction` + `quickDraft` | `App.jsx` | no | Unsaved edit buffer for one Quick Action workspace. `data = quickDraft` while open |
| `activeQuickOperation` | `App.jsx` | **yes**, in wizard UI state (`persistWizardUiState`) | Which install/configure operation Review (Step 5) is focused on |
| `preferredOperation` | derived: `resolvePreferredOperation` | no | `activeQuickOperation` → `quickAction` → `inferPreferredOperation(data)` |
| `pre_installs.install_aap` / `openshift_agent_enabled` | `wizardData` | yes (export) | Install intent, **saved as config**. `inferPreferredOperation` re-attaches focus from these after refresh |
| `aap.standalone_run` / `hub_update_collection_only` / `hub.update_only` | `wizardData` | yes (export) | "Run AAP tabs only". The only existing run-scope switch |

Important asymmetry: Install intent survives refresh *because it is in the
saved form*. Configure intent survives refresh only because
`activeQuickOperation` is written to UI state. Configure AAP/OpenShift selections
themselves (Galaxy, etc.) are ordinary saved fields.

### 2.2 Navigation

* `saveQuickActionAndContinueToReview` (install/configure ops only):
  `applyQuickDraft` (copies draft **into** `wizardData`) → `applyQuickOperationIntent`
  → `setActiveQuickOperation` → `closeQuickAction()` → `goInit('review')`.
  **No record of the originating workspace or tab.**
* Review "Edit …" buttons call `openQuickAction(preferredOperation)` with no
  tab, so `openQuickAction` falls back to `aapTab || 'general'`. Configure AAP
  → Galaxy → Review → Edit lands on **General**, not Galaxy.
* Review Previous is `initOrder[index-1]`. After a Quick Action it goes to the
  wizard's Step 4, not back to the Quick Action. This is acceptable for the
  Step 4 → Review path but wrong for the Quick Action path.
* "← Back to Wizard" in a Quick Action workspace **discards the unsaved draft**
  (UI text says so). Entered-but-unsaved settings are lost.
* Clicking a wizard step runs `closeQuickAction()` and clears
  `activeQuickOperation` unless `pre_installs` still declares install intent.

### 2.3 Who decides "what will run"

| Consumer | Source of truth it uses |
|---|---|
| Step 5 owner/label | `resolveBootstrapExecutionOwnership` (`src/bootstrapExecutionOwnership.mjs`). Header says *"Label only — does not change which handler runs"* |
| Step 5 planned list | `buildPlannedAutomationSummary` (`src/plannedAutomation.mjs`) |
| Step 5 text plan | `buildBootstrapExecutionPlan` + `resolveLiveBootstrapFlags`, which hand-mirror `server.js` flag logic |
| Step 5 focused gate | `operationReviewCanContinue` / `buildOperationRecap` (install/configure only) |
| Step 6 button gate | `wizardRequirements(...)` + the Galaxy-token hard stop in the Run Bootstrap handler (**client only**) |
| Step 6 request body | `buildPreflightPayload()`. Not operation-aware. It reads the live form and, **only for `standalone_run`**, strips components |
| Server | `normalizePreflightPayload` re-normalizes (and strips components for `standalone_run`), then `handleScaffoldingRequest` validates, writes the **normalized** payload as `ado-preflight-<env>.json`, and runs Ansible |

Six places, no shared resolved plan.

### 2.4 Server enforcement

* The server does **not** receive the client fingerprint (`clientFingerprint` is
  computed in `App.jsx` and never sent). It computes its own
  `runSnapshot.fingerprintDigest` after normalization. There is no
  server-side "stale plan" rejection. The only 409s are *Bootstrap already
  running* and *duplicate Install AAP scope*.
* Galaxy token validation is **client-only**. `server.js` has no equivalent.
  `galaxySetupTokenError` is duplicated in `App.jsx` and `src/profileSelection.mjs`.
* The JSON written for Ansible is the normalized payload. Anything the server
  strips or scopes before that point also reaches the CLI, so a server-applied
  scope keeps **UI ≡ CLI parity**.

## 3. Findings from running the existing modules (synthetic payload, no cluster)

Payload: VM selected (`provision/openshift_virt`), `galaxy_setup_enabled=true`,
Galaxy credential configured, then `resolvePreferredOperation` →
ownership → flags → plan → planned summary.

| Case | owner / button | Step 5 planned list | flags | What would actually run |
|---|---|---|---|---|
| A. VM + Galaxy, Configure AAP focused | `components` / "Run Bootstrap" | **`openshift_virt` only** | `generate_aap_configs=true`, `apply=true` | VM **and** Galaxy setup (Galaxy comes from `aap.*`, always in payload) |
| B. same, no focus | `components` / "Run Bootstrap" | `openshift_virt` only | same | same as A |
| C. Galaxy only, no components | `configure-aap` / "Run AAP Bootstrap" | `controller_apply`, `galaxy_setup` | same | Controller apply + Galaxy |
| D. VM selected + `standalone_run` | `components` / "Run Bootstrap" | **`openshift_virt`** | `hubOnly=true`, `generate_playbooks=false` | **VM will NOT run**. Server strips components. Text plan label says "AAP tabs only" |

Consequences:

1. **A/B: Review omits work that will run.** Galaxy setup executes but is not
   listed, because `components` ownership hides Configure AAP items.
2. **D: Review claims work that will not run.** This is the exact thing the
   brief forbids ("must not claim an excluded component will run").
3. In A, focusing Configure AAP changes nothing about execution: focus is a
   label, and ownership still reports `components`.
4. `quick-action-review-nav` / `wizard-step-status-icons` /
   `nov13-14-recovery-inventory` contain 7 of the 17 baseline failures, all in
   the Review gate (`operationReviewCanContinue`) that Phase C would touch.
   They are pre-existing; they are a risk, not caused by this work.

## 4. Can existing state support the design?

**Partly. Reuse the idea, not the flag.**

| Existing piece | Reusable? | Why |
|---|---|---|
| Payload-time component stripping on client **and** server (`standalone_run`) | **Pattern yes** | Proves exclusion can be applied to a *clone* without touching `wizardData.components`, and that the server re-applies it |
| `standalone_run` flag itself | **No** | Saved config; exported; its setter `setAapStandaloneRun(true)` **destructively clears** saved components and `component_config`; mutually exclusive with components; scope is "AAP tabs only" (skips inventory/project/JT/WT and git push), which is narrower than "AAP configuration without the VM" |
| `activeQuickOperation` | **No** (as scope) | Persisted to localStorage, so a "temporary" scope stored there would survive refresh |
| `reconcileLiveComponentSelection` | **Yes** | Already the single authority for Step 4 selection. Scope resolver should consume its output |
| `resolveBootstrapExecutionOwnership` | **Replace its role** | Only labels; precedence rule "components always win" conflicts with explicit scope |
| `bootstrapExecutionFingerprint`, `buildAcceptedRunSnapshot` | **Yes** | Extend with scope so staleness is detectable |
| `galaxy_setup_enabled` | **Yes, as the Galaxy operation switch** | `infra.ado` already treats it as opt-in; org Galaxy attachments for project sync are kept independent of it (see `CHANGELOG.rst`), so "Galaxy as prerequisite" vs "Galaxy as selected work" is distinguishable |

No `infra.ado` change is required to express "AAP configuration only" or
"AAP plus selected components": both are `components = []` or `components = selected`
with the AAP flags intact (case C already behaves this way).

## 5. Proposed state model

Three separate things, as requested. Nothing below modifies `wizardData.components`.

```text
saved configuration   wizardData (+ quickDraft while editing)   persisted, exported
selected components   wizardData.components / component_apps    persisted, exported (Step 4)
run scope             session-local, never exported             NEW
```

### 5.1 `runScope` (session-local React state, not in `wizardData`, not in localStorage, not in export)

```js
{
  entry: 'wizard' | 'configure-aap' | 'configure-openshift' | 'install-aap' | 'install-openshift',
  mode: 'selected' | 'quick-only' | 'quick-plus-selected',
  origin: { action: 'configure-aap', tab: 'hub' } | null,   // for "Back to Configure AAP"
  choiceMadeFor: '<selection fingerprint>'                  // prevents re-prompting
}
```

`mode` defaults to `selected` (today's behavior, no prompt). `origin` is the
navigation record, kept even when `mode='selected'`.

### 5.2 One pure resolver, shared by client and server

`src/runScope.mjs` (new, pure, no DOM, importable by `server.js` the way the
`ocp*` modules already are):

```js
resolveRunPlan({ data, scope }) -> {
  effectiveData,          // clone: excluded components removed, saved data untouched
  included:  [{ id, kind: 'component' | 'configuration', source }],
  excluded:  [{ id, reason: 'temporarily excluded by run scope' }],
  dependencies: [{ id, requiredBy, satisfied }],   // e.g. AAP Controller for openshift_virt JT
  flags,                  // = resolveLiveBootstrapFlags(effectiveData)
  issues: [{ id, severity, message, fixAction: { action, tab } }],
  fingerprint             // digest of effectiveData + scope
}
```

Step 5 list, Step 5 text plan, Step 5 gate, the Step 6 request, and the server
all call this one function. `resolveLiveBootstrapFlags` stays the flag source
and the hand-mirrored copy inside it is retired in favor of this.

### 5.3 Server contract

The request carries `run_scope: { mode, entry }` (small, no credentials). The
server:

1. Re-resolves from the **normalized payload it received**, not from any
   client-supplied exclusion list.
2. Applies scope to the clone before writing `ado-preflight-<env>.json`
   (so CLI replay of that JSON ≡ the UI run).
3. Runs the same issue checks (Galaxy token, VM fields, dependencies).
4. Rejects `400` on unknown mode or unsatisfied dependency, and `409` when the
   client-sent scope fingerprint does not match the server-resolved one (the
   server-side stale-plan check that does not exist today).
5. Keeps the Self-Service VM policy checks unchanged and runs them against
   `effectiveData`.
6. Never echoes credentials in `run_scope`, logs or summaries.

### 5.4 Where the choice is asked

Only at **Continue to Bootstrap** (Review entry), and only when *both* are true:
a Quick Action configuration is in play **and** Step 4 has selected components
that are not part of that Quick Action. Otherwise no prompt. Once answered it
is keyed by a selection fingerprint, so it is not re-asked until selection or
entry changes. The dialog is the one from the brief
(Configure AAP only / Configure AAP and selected components / Reset choices /
Continue with selection).

## 6. Lifecycle

| Event | Saved config | Step 4 selection | Run scope |
|---|---|---|---|
| Open a Quick Action | unchanged | unchanged | `origin` recorded; `mode` unchanged |
| Save and Continue to Review | draft applied (as today) | unchanged (**stop** silently appending `openshift` to `draft.components` in `openQuickAction('configure-openshift')`; see 7) | prompt if conflict, else `selected`; plan recomputed |
| Review → Previous (from Step 4 path) | unchanged | unchanged | kept |
| Review → "Back to Configure AAP" | unchanged | unchanged | `origin` used to reopen **tab** |
| Switch Quick Action | unchanged | unchanged | `entry`/`origin` replaced; `mode` reset to `selected`; choice invalidated |
| Change Step 4 selection | unchanged | the change | `choiceMadeFor` no longer matches; plan recomputed; prompt again only if a new conflict appears |
| Bootstrap completes | unchanged | unchanged | reset to `selected` |
| Bootstrap fails | unchanged | unchanged | **kept** so Retry reruns the same plan; user can change it |
| Browser refresh | restored (as today) | restored | **dropped**, back to `selected`. Safe default: never resume an excluded-component run silently |
| Import | replaced by file | replaced by file | reset; scope is never in the export |
| Export | scope not written | selection written | n/a |

Stale-plan rule: any change to `effectiveData`, `entry`, or `mode` changes the
resolver fingerprint; the Run button is re-enabled only on a plan computed from
the current inputs, and the server re-checks it.

## 7. Dependencies, overlap and other risks found

* **VM job template needs a Controller.** Model as a `dependency` in the
  resolver (AAP connection, org, project, inventory present), distinct from
  "additional selected work". An AAP-only run must not require VM fields; a VM
  run must not require Galaxy unless `galaxy_setup_enabled=true`.
* **Reverse leak.** A VM-only run with `galaxy_setup_enabled` left `true` from
  earlier work silently performs Galaxy setup today. Scope should list it as
  "configuration action included" so it is visible, and offer to exclude it
  for this run (still not a saved change).
* **Duplicate resources.** AAP JT creation, OpenShift virtualization
  prerequisites and Satellite can be touched by both a Quick Action and a
  component. The resolver should dedupe by operation id (as
  `orderPlannedItemsForExecution` already does for RHBK/OAuth) and report a
  conflict where two sources disagree. No parallel provisioning path.
* `openQuickAction('configure-openshift')` appends `'openshift'` to
  `draft.components`. That is exactly the "silently add" the brief prohibits.
  Phase B should remove it and let the Quick Action's own operation list drive
  scope instead.
* "Back to Wizard discards this draft" conflicts with "never discard entered
  settings". Phase B should at minimum preserve the draft when a Quick Action is
  left to go to Review.
* `setAapStandaloneRun(true)` destroying saved config should be revisited so
  "Run AAP tabs only" can become a `mode` rather than a destructive saved flag.
  Until then its Review output (case D) is wrong and the plan should be fixed
  first because it is a pure label bug, independent of the new feature.

## 8. Decisions needed before Phase B

1. **Replace or keep `standalone_run`?** Recommendation: keep the flag working for
   imports/CLI, stop writing it from the UI, express the same behavior as a
   run-scope mode ("AAP tabs only") in Phase C.
2. **Does "Configure AAP only" mean `components=[]` with full AAP apply
   (org/inventory/project/JT) or only the AAP tabs?** Recommendation:
   full AAP apply for Configure AAP (matches case C and today's
   "Run AAP Bootstrap"); keep "AAP tabs only" as an explicit narrower mode.
3. **Server contract.** Recommendation: `run_scope` in the request,
   server re-resolves and checks a scope fingerprint (new 409), as in 5.3.
4. **Persist scope across refresh?** Recommendation: no (section 6).
5. **Fix case D (Review claims VM runs under `standalone_run`) now,
   as a separate minimal change, before the scope feature?** Recommendation: yes.
6. **The 7 baseline failures in the Review gate.** Triage before Phase C
   touches `operationReviewCanContinue`, or leave and keep comparing by identity?

## 9. Proposed phases

| Phase | Scope | Touches |
|---|---|---|
| B | `origin` record + "Back to Configure AAP → tab"; Review shows entry point and scope; stop silent `openshift` append; preserve draft on the Review path; scope choice dialog at Continue to Bootstrap (UI only, `mode` held in session state) | `App.jsx`, new `src/runScope.mjs` (resolver, Review wiring only) |
| C | Scope-aware validation, one shared plan for Step 5/6, `run_scope` in the request, server re-resolve + fingerprint check, Galaxy token check on the server | `server.js`, `src/runScope.mjs`, `src/bootstrapExecutionPlan.mjs`, `src/plannedAutomation.mjs`, `src/bootstrapExecutionOwnership.mjs` |
| D | Regression tests from the brief, docs, changelog, troubleshooting entry, baseline comparison by identity | `tests/`, `docs/`, `CHANGELOG.md` |

No `infra.ado`, AutoShift/ACM, tarball, image, restart, port 8080/8099, or live
AAP/OpenShift change is needed in any phase as currently scoped.

## 10. Phase B2: navigation, scope choice and preview (UI only, execution still blocked)

B2 connects the B1 resolver to the Quick Action flow. It changes `src/App.jsx` and adds pure
modules. `server.js` and `infra.ado` are untouched. No `run_scope` is sent anywhere.

### State

| State | Where | Persisted / exported / sent |
|---|---|---|
| Saved configuration and Step 4 selection | `wizardData` | As before |
| `runScope` `{entry, mode, choiceMadeFor}` | React state in `App.jsx` | **No.** A refresh drops it. `choiceMadeFor` is a signature of the Step 4 selection (ids only) |
| `reviewOrigin` `{action, aapTab, ocpTab, aapInstallerStage, aapInstallConfigTab, agentInstallerStage}` | React state | **No.** Whitelisted keys, every value must look like a short identifier, so nothing typed into a field can enter |
| Unsaved Quick Action edits (`quickDraftStashRef`) | Memory only | **No.** May hold secrets the user typed. Cleared on import, on clear/reset and on Save |

### Navigation

- Save/Continue from a Quick Action records the origin (action plus tab) and opens Step 5.
- Step 5 **Previous** returns to that Quick Action and tab when there is an origin. Without one it
  is unchanged (Step 4 -> Step 5 -> Previous -> Step 4). Entering Step 5 with the footer **Next**
  clears the origin. Leaving the Review/Bootstrap pair for a wizard step clears origin and scope.
- Step 5/6 **Edit** targets open the Quick Action from the **saved** configuration (no hub-only
  reset, no discard) on the mapped tab.
- Coming back to the same Quick Action uses the saved configuration and the remembered tab; the
  fresh-Configure-AAP hub-only reset is skipped on a return from Review.
- Switching Quick Actions or going through the sidebar keeps unsaved edits (base plus draft,
  re-applied as a difference over the current wizard state; protected paths are never carried,
  like Save). "Back to Wizard" keeps them for Install/Configure actions and discards for others.
- Switching to a different Quick Action drops a scope that belongs to the previous one.

### Scope choice

Asked only at Save/Continue (never when opening), only for Configure AAP and Configure OpenShift,
only when components outside the action are selected, and only once per selection. Choices:
**Quick Action only**, **Quick Action plus selected components**, **Run everything saved (current
behavior)**, **Keep editing**. None of them changes Step 4. Install AAP never asks (the engine
skips components in that mode and the resolver reports it).

### Preview (Step 5)

`RunPlanPreview` shows the requested scope, the scope the engine can execute (and when they
differ), included work, work saved for later, dependencies (the Controller bundle is named, not
hidden behind a component label), conflicts, limitations, unavoidable side effects ("Cannot be
separated"), and problems with Edit buttons. It never reads `effectiveData` or the fingerprint.
"Configure AAP plus selected components" is shown as the full engine (the role cannot do less).

### Execution safety

`scopedExecutionGate` blocks any focused scope (`quick-only`, `quick-plus-selected`) and any scope
that no longer matches the selection (`scope-stale`). It disables **Continue to Bootstrap**, the
Step 6 Run button and returns early from `runBootstrapInsideContainer` (which covers Generate
Only) and `runSelectedPlaybooks`. "Run everything saved (current behavior)" and no scope are not
blocked and use the unchanged legacy path. No UI-only exclusion is placed in a payload.

### Edit target mapping (`mapEditTarget`)

Galaxy token -> Configure AAP -> Galaxy; vault password -> Configure AAP -> Credentials (or Step 1
outside Configure AAP); hostname, organization, admin password, OAuth token -> General; `auth` ->
Authentication; `onboard`/`install` -> General (marked approximate); components -> Step 4 with
the component panel; Git -> Step 2. Anything else falls back to the Quick Action, or Step 3.

### Findings to carry into Phase C

1. Pre-existing silent Step 4 mutators remain (not changed by B2): Configure OpenShift adds the
   `openshift` group through `applyQuickOperationIntent`, `openQuickAction` may add a group for a
   draft, `setAapStandaloneRun(true)` clears components, and a fresh Configure AAP resets hub-only.
   Phase C should either report or remove them.
2. `components` is a protected draft prefix, but `component_apps` is not; a Quick Action draft can
   still change selections through it. B2 did not alter this.
3. Questions to settle before Phase C touches the endpoint:
   - **Galaxy reverse leak:** a VM-only run must not quietly run Galaxy. The resolver models the
     exclusion; the server must enforce it.
   - **Controller apply:** when components run, the whole bundle runs. Step 5 already names it as
     a dependency; the server must agree.
   - **Stale plan:** prefer a server-generated, session-bound review token over a client-held HMAC
     key. The server re-resolves from the submitted payload and answers 409 on mismatch.
   - **`effectiveData`** is not a security boundary. Phase C must state where it may be
     serialized, logged or persisted (nowhere by default).

Tests: `tests/run-scope-b2.test.mjs` (pure behavior plus static wiring checks on `App.jsx`).

## 11. Phase C0: selection integrity (UI/source only)

Step 4 owns the platform and component selection. C0 removes every place where a Quick Action
changed it, or the saved configuration, without the user saying so.

### What changed

| Before | Now |
|---|---|
| Configure OpenShift added `openshift` to `components` on open (draft) and on Save (`applyQuickOperationIntent`) | Neither. Review shows "OpenShift platform selected: no (select OpenShift in Step 4...)" and a warning. Continue is still allowed (the existing contract); the run follows Step 4 |
| Form helpers added `openshift` to `components` when an OpenShift option or operator was enabled, also inside a Quick Action draft | Only in Step 4. A Quick Action draft never writes `components` |
| `applyQuickDraft` applied `component_apps` / `component_options` edits from any draft | Held by default. `selection: 'apply'` only after the user is shown `selectionChanges()` and agrees (modal: "This changes your Step 4 selection"). `component_options.aap` is AAP configuration and saves as before |
| `components`, `component` were the only protected selection paths | Also `platform`, `selected_component_apps` |
| Hub tab "Run AAP tabs only" setter emptied components, component configuration, options and turned Git push off | `setRunAapTabsOnly()` sets the three flags only. The run still drops components through `applyStandaloneRun` on an effective copy; the payload builder is unchanged, so what executes is identical |
| Opening Configure AAP reset the saved hub-only scope (draft and saved) | Never resets. A notice shows the saved scope and the Hub tab changes it. `resetHubOnlyForFreshConfigureAap` stays as an unused compatibility helper |
| Draft rebase silently re-applied or dropped edits | `rebaseQuickDraftWithConflicts`: only fields the user edited; an edit is re-applied only when the saved value did not move; otherwise it is a **conflict**, the saved value stays, and the user chooses "Use my edit" or "Keep saved value" per field. Secrets are never displayed; typed values stay in a memory-only ref |

### Audit of Quick Action paths

Entry (`openQuickAction`, sidebar, Edit, import), stash (`stashOpenQuickDraft`), Back
(`closeQuickAction`), rebase, Save and Continue (`saveQuickActionAndContinueToReview`), onboarding
Save (`confirmApplyQuickAction`), the two form helpers above and the Hub setter. A static test
asserts none of the entry/stash/close/rebase/save functions writes `components`, `component`,
`platform`, `component_apps`, `component_options` or `selected_component_apps`, and that
`openQuickAction` and `closeQuickAction` never call `setWizardData`. Every `applyQuickDraft` call
uses the guard.

### Known remaining behavior (reported, not changed)

- Step 4's own controls still select the platform when you enable an option there (that is Step 4).
- Install AAP's "Uncheck Install AAP" helper still removes `aap` from the draft's component lists;
  with the guard that removal is now a visible selection change instead of a silent one.
- The Configure OpenShift tabs that toggle options and operators edit the selection of the OpenShift
  group by design. They now ask before Step 4 changes.
- Quick-only and quick-plus-selected runs must add the Quick Action's group to the *effective*
  copy (not the saved one). That is C1/C3.
- Not yet verified in a browser. Manual check list for the reviewer: (1) Configure OpenShift with
  OpenShift unselected: open, edit, Continue: Step 4 unchanged, warning in Review. (2) Toggle an
  OpenShift option, Continue: the selection modal lists it; both answers behave. (3) Configure AAP
  with Run AAP tabs only saved: open: still on, notice shown; toggle off then on: components and
  configuration unchanged. (4) Edit Galaxy token in a draft, leave, change the saved token, return:
  conflict list, no values shown. (5) Normal Step 4 -> Step 5 -> Previous unchanged.

## 12. Phase C1: server contract and non-executing preview

Source only. The client does not call it yet. Execution of a focused scope stays blocked.

### Contract (`src/runScopeContract.mjs`)

`POST /api/run-plan/preview` with `{ payload, run_scope? }`.

`run_scope` accepts exactly `mode`, `entry`, `includeActions`, `excludeActions`.

| Rule | Result |
|---|---|
| Key other than those four (including `included`, `excluded`, `plan`, `effectiveData`, `fingerprint`) | 400 `unknown-field`. Results are never accepted from a client |
| `mode` not `wizard`, `quick-only`, `quick-plus-selected` | 400 `unsupported-mode` |
| `entry` not `configure-aap`, `configure-openshift`, `install-aap`, or missing for a Quick Action mode | 400 `unsupported-entry` / `missing-entry` |
| An id that is not a known `aap.*` operation | 400 `unsupported-action` |
| Excluding `component:*` or `option:*` | 400 `unsupported-exclusion` (components run together) |
| Include and exclude the same id; `includeActions` in `wizard`; an include the entry does not invoke | 400 `include-exclude-conflict` / `invalid-combination` |
| Not an object, wrong types, more than 16 ids | 400 `malformed` / `too-many` |

The reply is a whitelist copy: `engine`, `included`, `excluded`, `dependencies`, `conflicts`, `limitations`, `sideEffects`, `issues` (each with an Edit target), `executable` (can the engine honor the scope as asked) and `executionEnabled` (always false for focused scopes). There is no `effectiveData`, `fingerprint` or `secretSlots`. The handler writes nothing and calls no AAP or cluster API. Tests point the form's addresses at a local recorder and compare the private HOME before and after.

Execution endpoints (`/api/bootstrap`, `/simulate`, `/generate-only`, `/api/components/run`, `/api/controller/apply`) call `guardExecutionRunScope`: no `run_scope` is untouched (same object), `wizard` is accepted and removed, a focused scope is a 409 `scoped-execution-not-enabled`, an invalid scope is a 400.

### Operation mapping (`QUICK_ACTION_MAP`)

A Quick Action never adds its group by default. A group stays in the effective copy only if the map lists it and the saved configuration already has something selected in it. A disabled action is never switched on.

| | Configure AAP | Configure OpenShift | Install AAP |
|---|---|---|---|
| Invokes | The AAP actions that are **enabled** in the saved configuration: Galaxy setup, Hub publish (ADO, Preflight), Hub EE push, gateway auth, onboarding, license attach, dedicated Hub Postgres | `component:` and `option:openshift/*` already saved under OpenShift. Their playbooks and Controller templates are generated | `aap.install` |
| Effective copy, quick-only | Components removed. `aap.standalone_run` and `aap.hub_update_collection_only` set in the copy only | Only the OpenShift group kept. Nothing added | Saved configuration as is. The engine skips components, Controller apply and AAP tabs |
| Effective copy, plus selected | Nothing removed, no flag. Engine `full` | Nothing removed. Engine `full` | Not supported |
| Engine | `standalone` alone, `full` with components | `full` | `install-aap` |
| Runs alone | Yes | Yes, with Controller apply | Yes |
| Unavoidable dependency | Controller apply, only when components run with it | Controller apply | None |
| Cannot be separated | Galaxy create and attach. Galaxy and Hub EE share one registry credential. In `standalone` a missing organization is created (name only) | Controller apply covers every generated object, including the shared inventory, project and credentials. Cluster-preparation options change the cluster during Bootstrap | The install changes the target platform. Components, Controller apply and AAP tabs are skipped |
| Limitations | Controller apply cannot be requested on its own. A saved "variables only" does not apply | Nothing saved under OpenShift: nothing to run, blocked, not widened. Needs AAP enabled to apply | Install plus selected components is not executable |

### What Controller apply really does

The B1 text "apply the Controller bundle" read as if existing configuration was only applied. The role creates or updates (`CONTROLLER_APPLY_EFFECTS`, each row cites the role file):

| Object | Behavior |
|---|---|
| Organization | Create-only. Looked up first, never updated |
| Inventories, inventory sources, hosts, groups, labels | Created, or **updated** to the generated values |
| Projects | Created or **updated**, then an SCM sync is started |
| Credentials | Created or **updated**. Secrets are re-sent on every apply (`update_secrets` defaults to true), so a stored secret is overwritten |
| Execution environment records | Created when missing. Existing ones are skipped |
| Job and workflow templates | Created or **updated** |
| `GALAXY_IGNORE_CERTS` | Changed only when the form opted in |
| Generated Git repo | Pushed only when the Git mode is push |

Writing files locally (`generate_aap_configs`) is a separate earlier step that touches no Controller. The four OpenShift cluster-preparation tasks (`admin_htpasswd`, `integrated_image_registry`, `nfs_csi`, `iscsi_csi`) need both the option in `component_options.openshift` and the `openshift.install_*_during_bootstrap` flag (defaults: htpasswd off, the others on). They do not look at `components`.

### The preview follows the server, not the form

`normalizePreflightPayload` prunes the saved app selection. The preview runs the server's own prune on a copy:

- Apps saved under a group that is not selected are dropped by the server. The plan does not claim they run and reports `saved-apps-ignored-by-server`.
- Options saved under a group that is not selected make the server select the group. The plan includes them and reports `group-selected-by-saved-items` with an Edit target to Step 4. **"OpenShift unselected, so OpenShift is excluded" is true only when nothing is saved under OpenShift.**

### Consent refinement (C0)

Superseded (UX fixes): the confirmation dialog and the "What should this run cover?" modal are removed. Saving a Configure OpenShift draft applies only the items the user changed (same three-way computation, `selectionChanges(wizard, draft, { base })`), announces the count in a toast and offers Undo (`revertSelectionChanges`, which restores only items still in the state the save left them in). Draft isolation is unchanged: nothing is applied until the deliberate save. The scope is chosen on Step 5 with `RunScopeSelector`; `resolveScopeOnSave` defaults to `quick-only` and never asks. The server-reviewed plan stays authoritative, and the saved selection is never unselected.

### Remaining work

- C2: server-issued review token. The preview here is not authorization.
- C3: effective payload and execution consistency, legacy hub-only replay, CLI replay equivalence, enabling execution.
- C4: the UI calls the preview and enables Step 6 for scoped runs.
- Browser validation of C0 and B2 is still pending.

## 13. Phase C2: review token

Source only. Focused execution stays blocked. The token is a **stale-plan detector, not authorization**.

### Existing trust and session model (discovery)

| Question | Finding |
|---|---|
| Authenticated user or session? | **None.** No cookie, session store, login, or OAuth proxy in `server.js` or `deploy/preflight.yaml`. The route is edge-TLS and open to anyone who can reach it. The same caller can already start Bootstrap and open the terminal |
| Stable signing key? | **None.** No secret in the Deployment env, no secret manager. Hub discovery already uses a per-session salt held in memory |
| Replicas? | `replicas: 1`, one RWO workspace PVC. Nothing in code enforces it, so the design must fail closed if there were two |
| Bind to a trusted identity? | **Not possible.** A browser-generated id is not authentication and is not used |
| Replay protection without persistent infrastructure? | **Yes, per process.** A per-process key plus an in-memory used-id set. A second process cannot decrypt the token, so it cannot be replayed there |

**Decision.** A token's stated purpose is stale-plan detection, which depends on the scope, the plan, the configuration and the included credentials, not on who asks. That is buildable with a process-local key. Identity binding is **not** provided, and is not claimed. If the application gains authentication, the service already accepts a server-trusted `binding` (tested), and a mismatch fails closed. If you want the token to be unusable by anyone other than the reviewer, authentication must come first; say so before C3.

### Design (`src/reviewToken.mjs`)

- Claims `{v, id, iat, exp, sc, pl, cr, bd}` are sealed with AES-256-GCM. The client cannot read, change or forge them. The tags are not visible even in the token.
- Two keys are derived (HKDF) from 32 random bytes made at process start: one to encrypt, one to MAC. The key is never written, logged or returned, and cannot be set from the environment.
- `sc` is the keyed tag of the canonical scope. `pl` is the keyed tag of the plan structure (engine, included, excluded, limitations, effective configuration with credentials replaced by presence). `cr` is the keyed tag of that structure plus **only the credential values the included operations use** (`plan.secretSlots`, `bindPlanFingerprint`). `bd` is the optional trusted binding.
- Issued only when the plan is executable as asked. Lifetime 10 minutes by default, clamped to 30 to 1800 seconds.

### Verification (`verifyRunScopeReview`, `service.verify`)

| Input | Result |
|---|---|
| Invalid payload or scope, or a token that is not an `rv1.` string | 400 |
| Not decryptable (tampered, other process, restart) | 409 `unrecognized` |
| Past `exp` | 409 `expired` |
| Different scope | 409 `scope-changed` |
| Different selection, configuration or outcome | 409 `plan-changed` |
| Changed credential used by an included operation | 409 `credentials-changed` |
| Credential used only by an excluded operation | Valid |
| Different or missing binding when one was issued, or the reverse | 409 `binding-mismatch` |

The plan is resolved again from the submitted request in the same order as the preview (validate, server selection prune, resolve). A stale answer carries only `code`, `reason` and a message, never a replacement plan or token.

### Replay

- Reusable until expiry through `verify` and the HTTP check. They do not consume.
- `service.consume` verifies and records the token id in the same synchronous step, so concurrent calls cannot both succeed (200 attempts in the test: exactly one). The set is bounded; at the bound it answers 503 instead of evicting an unexpired id.
- Single use is real only inside one process. That is the only process that can read the token. Nothing calls `consume` yet.
- The token is bound to the request it reviewed (scope, plan, configuration, included credentials), not to a transport request.

### Guarantees and limits

- Guarantee: an unexpired token proves the plan **submitted now** matches a plan **this server instance reviewed earlier**. The server compares the payload it receives. It does not independently prove that the underlying saved configuration is unchanged elsewhere, or that no credential used by an included operation changed anywhere except in what was submitted.
- Not guaranteed: who is asking, that the environment is unchanged, or that the user may run it. Holding a token permits nothing. The token is not authentication and not authorization. Execution must validate on its own (C3B).
- A restart invalidates every token (the user reviews again). Two replicas would each reject the other's tokens.
- The tag of a credential is keyed, so a leaked token reveals nothing about a credential, and a changed credential cannot be probed from outside the process.

### Remaining for C3 (see section 14 for what C3A did)

Effective payload and execution consistency in the order: validate, normalize with the compatibility rules, resolve, apply exclusions and dependencies, verify the final payload matches the reviewed plan, persist that exact payload at the authorized boundary. Also: saved options must not reselect an unselected group (preserved, not discarded), and the cluster-prep tasks and Galaxy configuration must be driven by explicit engine flags so an AAP-only or VM-only run cannot trigger them. C3 calls `consume` at the execution boundary.



## 14. Phase C3A: execution consistency (source only)

Review, Bootstrap normalization and a CLI replay must agree about what runs. C3A adds one preparation pipeline and fixes the selection and side-effect rules it needs. It **does not** persist or execute the prepared payload, **does not** consume a token, **does not** enable focused execution and **does not** change Step 6 behavior. `infra.ado` is unchanged.

### Deployment security prerequisite

The current Preflight deployment has **no authenticated user or session** (section 13). Anyone who can reach the application can already use its operational capabilities. The review token does not change that: it is a stale-plan detector, not access control. Before privileged execution is exposed to users who are not trusted, access to Preflight must be restricted by an appropriate authentication or trusted access layer in front of it (for example an OAuth proxy or a network boundary). C3A does not add authentication and does not invent a browser identity.

Review-token responses (`/api/run-plan/preview`, `/api/run-plan/verify-review`) send `Cache-Control: no-store` on every outcome, including 400, 409 and 500. The server does not log request or response bodies for these routes; a test starts the real server and proves no token and no credential reaches its log.

### The canonical pipeline (`resolveScopedPlan` in `src/runScopeContract.mjs`)

| Step | What happens |
|---|---|
| 1 | Validate the payload and `run_scope`. A bad request is a 400 with codes only |
| 2 | Catalog check: the server's prune runs on a copy where every group is selected, so only catalogs and promotion rules apply. Apps in no catalog are reported (`saved-apps-ignored-by-server`) |
| 3 | Resolve with **strict** selection (below). Legacy hub-only flags are normalized, exclusions and dependencies are applied to a copy, cluster-prep flags and hub-only flags are written explicitly. This copy is `plan.effectiveData` |
| 4 | Normalize that copy with the server's own `normalizePreflightPayload` (the one Bootstrap uses) |
| 5 | Resolve the normalized copy again, then normalize it a second time (what a CLI replay does) and resolve that. The engine and the set of included operations must be identical every time |
| 6 | The normalized copy is the final effective payload (`plan.preparedPayload`, non-enumerable, never returned, never written) |

The comparison is of the engine and the set of operations, not of every byte. A second normalization pass legitimately changes derived fields (`platform`, the order of a collection list); those do not change what runs and are not compared. Normalization also treats `component_config.cert_manager.update_default_ingress` as the OpenShift option of that name, so with OpenShift selected the plan mirrors that, and with OpenShift not selected the run copy turns it off.

If step 5 finds a difference, the plan carries the error `execution-plan-drift`, `canExecute` is false and no review token is issued. If normalization throws, the same happens with `drift: ["normalization-failed"]` and the message is never echoed. The preview returns a `preparation` verdict (`normalized`, `consistent`, `replayStable`, `drift` as operation ids). Preview and verification run the same pipeline, so they cannot disagree.

Why resolve first and normalize second: normalization of an AAP-tabs-only payload empties the component selection and configuration. Resolving after it would lose what must be reported as excluded.

### Step 4 selection authority

- `resolveRunPlan({ selection: 'strict' })` (used by the contract) selects a platform group **only** when it is in Step 4 `components` (or `all`). Saved apps or options never select anything. The default `'live'` keeps the Step 4 UI rule (`reconcileLiveComponentSelection`), which the wizard toggles rely on.
- A Quick Action entry selects only its own group (`configure-openshift` selects `openshift`), because choosing the action is the explicit request. Step 4 is not modified.
- Everything saved under a group that is not selected is **parked**: left in the saved configuration, left out of the run copy, and listed as excluded with code `step4-not-selected` and the text "The saved setting is kept."
- The run copy turns off `component_config.cert_manager.update_default_ingress` when OpenShift is not selected. Otherwise the server's second normalization pass turns it into the OpenShift option and group, and a replay would run OpenShift. The saved value is kept. The test shows the historical path reselecting OpenShift on replay.
- `pruneInactiveComponentApps(data, { stepFourAuthoritative: true })` is the same rule for the server prune. It is off by default, so Step 6 is unchanged until C3B.

### Explicit side-effect control

The four OpenShift cluster-preparation options run when the option is saved **and** `openshift.<flag>` is on, in any run mode (verified in `infra.ado`, section 12). They are now explicit operations `cluster:openshift/<option>` (kind `cluster-change`) next to `option:openshift/<option>`.

| Option | Flag | Default | Runs when |
|---|---|---|---|
| `admin_htpasswd` | `install_htpasswd_during_bootstrap` | off | Option included, flag on, engine can carry it |
| `integrated_image_registry` | `install_image_registry_during_bootstrap` | on | same |
| `nfs_csi` | `install_nfs_during_bootstrap` | on | same |
| `iscsi_csi` | `install_iscsi_during_bootstrap` | on | same |

The run copy writes every one of these flags explicitly (true for an included change, false otherwise), so a leftover flag cannot run a change that the plan excludes. Exclusion reasons: `step4-not-selected`, `quick-action-scope`, `engine-mode` (AAP tabs only, full AAP install and variables-only do not carry component options), `scope-excluded` (the client named it). A client may exclude a cluster change by id (`excludeActions`, allowlisted). It cannot include one by id: inclusion follows from the saved, selected option.

| Operation | Controlled by |
|---|---|
| Galaxy setup | `aap.galaxy_setup_enabled` (disabled in the run copy when excluded; credentials cleared by normalization) |
| Controller configuration bundle | Engine: not separable from components or Controller apply. Excluding it while components run is the blocking limitation `controller-apply-required-by-components` |
| `admin_htpasswd`, `integrated_image_registry`, `nfs_csi`, `iscsi_csi` | The four flags above, set explicitly |

Nothing could not be excluded with the current engine, so no new limitation was needed. Controller apply remains the one inseparable operation, and it is already blocked.

### Hub-only flags and CLI replay

Three fields describe "AAP tabs only": `aap.standalone_run`, `aap.hub_update_collection_only` and `hub.update_only`. Today's server normalization contradicts itself whenever `aap.standalone_run` and `hub.update_only` are both written and disagree (6 of 27 combinations in the test): it decides on `standalone_run` (so components are kept or wiped), then a later step overwrites `hub_update_collection_only` from `hub.update_only`. The result says "full run" in one field and "hub only" in another.

Preparation resolves this one way: the narrower run (AAP tabs only) wins, as the resolver already did, a warning `legacy-hub-flags-disagree` says so, and the run copy writes all three fields to the same value. The test covers all 27 combinations: prepared flags equal the plan's engine, the plan is consistent, and the replay engine is the same. Saved flags are never rewritten. Legacy inputs are still accepted unchanged.

### Review token and the final plan

The token binds both the resolved plan and the final prepared plan: its structure tag covers both plan structures and its credential tag covers the credentials in both. A change in what normalization produces, or in a credential that only appears after normalization, makes the review stale. Nothing is consumed.

### Failure modes (unchanged contract, restated for C3B)

| Event | Result |
|---|---|
| Server restart | Every token is invalid. Review again |
| A different replica | Cannot decrypt the token. Review again |
| Expiry | Review again |
| Concurrent execution with one token | Exactly one consumption succeeds per process |
| Retry after a stale review | Never silently retried with a newly generated token |

Consumption is atomic with the decision to accept execution. It **cannot** make downstream AAP or OpenShift operations exactly-once: a crash after consumption may leave the outcome uncertain, and the user must check status before reviewing again.

### Semantic changes (reported, not hidden)

1. **A group saved only through options or apps is no longer reselected in the plan.** Before, a payload with `components: ["provision"]` and openshift options was previewed as running OpenShift (`group-selected-by-saved-items`). Now those items are excluded (`step4-not-selected`). The wizard UI is unaffected (its toggles set the group). The execution endpoints are unchanged in C3A, so a normal Step 6 run still reselects such a group until C3B adopts the prepared payload.
2. **Cluster changes are listed as their own operations**, and side-effect entries now name `cluster:openshift/<option>` instead of `option:openshift/<option>`.
3. **A full AAP install with saved OpenShift options** shows the cluster changes as excluded and writes the flags off in the run copy. Previously the engine would still have run them during that install. **Decided (section 15): this is the intended behavior.**
4. **`saved-apps-ignored-by-server`** now means "in no catalog". Apps under an unselected group are covered by `step4-not-selected`.
5. **Conflicting hub-only flags** run as AAP tabs only, with a warning.

### Not done in C3A

No persistence of the prepared payload, no token consumption, no focused execution, no Step 6 change, no UI change, no `infra.ado` change. Browser validation is part of C4.

### Remaining for C3B

At the authorized execution boundary: prepare, consume the token (atomic with acceptance), persist exactly `plan.preparedPayload`, and start Bootstrap. Saved options stay preserved. Authorize separately.


## 15. Phase C3B-1: canonical preparation and token verification at the execution boundary (source only)

> Superseded in part by section 16: C3B-2 enables focused execution for `POST /api/bootstrap` only. Everything below about the boundary order and persistence still holds.

The same preparation as the preview now sits in front of the Bootstrap engine. A review token is verified and consumed in a fixed order. **Focused execution stays disabled.** Legacy execution needs no token. `infra.ado`, ports 8080 and 8099 and the UI are unchanged.

> The saved configuration is not necessarily the execution configuration. Step 4 and the explicit run scope decide what runs. Saved settings stay available for later runs and never silently enable a component or a cluster change.

### Install AAP decision

Install AAP does not run OpenShift cluster preparation because it was saved earlier.

| Operation | During Install AAP |
|---|---|
| Install AAP | Included |
| `admin_htpasswd` (cluster authentication) | Excluded |
| `integrated_image_registry` | Excluded |
| `nfs_csi` | Excluded |
| `iscsi_csi` | Excluded |

The run copy writes the four `openshift.install_*_during_bootstrap` flags off. The saved options and flags are untouched, so a later OpenShift run still has them. No supported scope combines Install AAP with OpenShift configuration (a Quick Action plus selected components cannot run on the install engine, and is blocked with `selected-components-not-runnable`), so there is nothing to include explicitly yet. Adding such a scope would be a separate decision with its own dependency checks.

### Endpoints

| Endpoint | Shares canonical preparation | Notes |
|---|---|---|
| `POST /api/bootstrap` | **Directly** | `prepareExecution` replaces the old `normalizePreflightPayload(body)` |
| `POST /api/bootstrap/simulate` | **Directly** | Same handler. Simulation's own safety transforms run after preparation and turn the cluster-prep options and flags off |
| `POST /api/bootstrap/generate-only` | **Directly** | Same. Generate Only's own transforms run after preparation |
| Apply AAP Configuration (`apply_only` through the same handler) | **Directly** | Same |
| Existing legacy standalone and hub-only runs | **Directly** | Prepared to one agreed value for the three hub-only flags |
| `POST /api/controller/apply` | **Endpoint-specific** | Applies a manifest that was already generated and published. It reads connection and destination fields only (host, token, project, organization, Git URL and branch), selects nothing and prepares no cluster change. Its own gates stay: explicit approval, artifact continuity, SCM match, playbook readiness. A test shows these fields are identical to the canonical preparation for the same input |
| `POST /api/components/run` | **Endpoint-specific** | Runs already generated playbooks from a component request, not a wizard configuration. Its own validation (every selected step previewed before any mutation, Vault password) stays |
| `POST /api/deploy/openshift` | Not applicable | Deploys this application. It is not a Bootstrap run |
| Git review, publish, project sync | Not applicable | They act on a generated artifact, not on a plan |

Focused scopes on the last two execution routes keep the unconditional C1 guard: they never get focused eligibility from the constant below.

### The boundary, in order

For a **focused scope** (any Quick Action mode, or a wizard scope that names operations to include or exclude; the VM-only run that excludes Galaxy is focused):

| # | Step | Failure | Consumes the token |
|---|---|---|---|
| 1 | Validate the request and `run_scope` | 400 | No |
| 2 | Resolve the final effective payload (same pipeline as the preview) | 400, or 409 `execution-plan-drift` | No |
| 3 | Verify the token against that final payload | 400 malformed, 409 `expired`, `plan-changed`, `scope-changed`, `credentials-changed`, `unrecognized`, `already-used` | No |
| 4 | Validate every execution prerequisite (the handler's own: Vault password, credentials, Git destination, Hub and Keycloak fields, Install scope) | The handler's own 400 or 409 | No |
| 5 | Confirm eligibility (`FOCUSED_EXECUTION_ENABLED` and the endpoint is allowed) | 409 `scoped-execution-not-enabled` | No |
| 6 | **Atomically consume the token** (`commit()`), immediately before the engine starts | 409 | Yes, on success |
| 7 | Hand the exact prepared payload to the engine | | |

A request without a token is a 400 `review-required`. A mismatch never issues a replacement token. A **legacy request** (no scope, or a plain wizard scope) is prepared in step 2 and nothing else: it needs no token, never consumes one, and a token it carries is ignored.

In `handleScaffoldingRequest` step 2 happens where the payload used to be normalized, steps 4 are the handler's existing validations, and step 6 sits after the last one (including the Install AAP duplicate-scope check, which is released if consumption fails) and before `bootstrapRunning = true`. The steps are one synchronous call each, so two requests holding one token cannot both pass step 6 (60 interleaved attempts in the test: one accepted).

### What consuming a token means

Consuming it records that **the server accepted this request for execution**. It does not mean the AAP or OpenShift work succeeded. A job that fails afterward does not give the token back, and the user reviews again. It also cannot make downstream work exactly-once: a crash after consumption leaves the outcome uncertain, and the user must check status before reviewing again. Previewing, opening Step 6, a failed validation and a stale or expired token never consume it.

### Focused execution is still blocked

`FOCUSED_EXECUTION_ENABLED` is a fixed `false` constant in `server.js`, not read from the environment or a request, and `FOCUSED_EXECUTION_ENDPOINTS` is empty. The B2/C1 guard still answers first with 409 `scoped-execution-not-enabled`, and the same constant is checked again in steps 5 and 6. The tests send a valid token with a focused scope to every execution route and show a 409 and an unconsumed token. The guard now also treats a wizard scope with `excludeActions` or `includeActions` as focused. Before, that scope passed the guard and was stripped, so a request previewed as "no Galaxy" would have run with Galaxy.

### Effective payload persistence

- Only the final normalized effective payload is written, through `serializePersistedPayload`, which also removes `run_scope` and `review_token` if a caller left them in. The write was previously `JSON.stringify(data)`; the content is otherwise identical.
- The saved configuration is never modified: the run copy is a clone.
- The prepared payload is returned to the server only. It is non-enumerable on the plan, never in a preview response, never logged, never stored in the browser. A test serializes a plan and finds no `effectiveData`, `preparedPayload` or credential.
- Generate Only and Simulation apply their own safety transforms after preparation, so their persisted payload differs from the prepared one in the ways those modes always did (no Git push, no Controller apply, no cluster-prep options). Their component and option selection replays identically; their cluster-prep options are dropped on purpose.

### Legacy compatibility

All of the following behave as before except the documented semantic changes:

- Requests without `run_scope` or `review_token` are accepted exactly as before, then prepared.
- A real run is rejected as before by each endpoint's own validation. Preparation fails closed (409 `execution-plan-drift`) only when server normalization would change what runs. Across 130 real exports checked once outside the repository (counts only, no values), none did, after two defects were found and fixed: a second normalization pass changed derived fields without changing what runs (no longer compared), and `update_default_ingress` was derived into an option the plan did not name.
- **Semantic changes for legacy runs:** saved options or apps under a group that Step 4 did not select no longer run (the UI sends reconciled selections, so UI runs are unaffected; API and CLI payloads that relied on the old reselect are); Install AAP no longer runs cluster preparation; the three hub-only flags are written to one value.

### Remaining limitations

- `/api/controller/apply` and `/api/components/run` have no focused eligibility. C3B-2 must decide whether either is a focused-scope target.
- Step 4 `components` direct app ids in legacy payloads follow the existing reconcile rule.
- Focused execution, UI wiring (C4) and browser validation remain.


## 16. Phase C3B-2: guarded focused Bootstrap execution, server side only (source only)

The server now accepts a focused scope through **`POST /api/bootstrap` only**, with a server-issued review token. There is no new engine: the existing Bootstrap engine runs the exact payload that was verified. The UI is not wired (C4), Step 6 is unchanged, and `infra.ado` is unchanged.

### Accepted scope matrix

| Scope | `POST /api/bootstrap` | Token |
|---|---|---|
| `quick-only` (Configure AAP, Configure OpenShift) | Accepted | Required |
| `quick-plus-selected` (Configure AAP or OpenShift, plus the Step 4 selection) | Accepted | Required |
| `wizard` with `excludeActions` or `includeActions` (VM-only with Galaxy excluded) | Accepted | Required |
| Plain `wizard`, or no `run_scope` (legacy standalone, hub-only, normal wizard) | Accepted, as before | Not needed. A token it carries is ignored |
| Any scope that is not executable as asked | 409 `scope-not-executable` | No token is issued for it |
| Any focused scope on Generate Only, Simulation, Apply AAP Configuration, Component Run, Controller Apply | 409 `scoped-execution-not-enabled` | Never consumed |

Eligibility comes from the route and the handler's own mode, not from the request. `resolveExecutionEndpoint` derives the label from the route option, then body flags (`simulation`, `_simulation`, `generate_only`, `generateOnly`, `apply_only`, `_applyOnly`) and query, so a body flag moves a request to a **less** permissive label (a Bootstrap body with `simulation: true` is Simulation, so a focused scope on it is a 409). Only a plain Bootstrap request is labeled `bootstrap`. `FOCUSED_EXECUTION_ENABLED` is a fixed `true` constant and `FOCUSED_EXECUTION_ENDPOINTS` is `['bootstrap']`. Neither is read from the environment, a request or a client flag. Component Run and Controller Apply never get focused eligibility: they keep the default guard.

### The server acceptance contract

| # | Step | Failure | Token consumed |
|---|---|---|---|
| 1 | Validate the payload and `run_scope` | 400 | No |
| 2 | Resolve the canonical effective plan (same pipeline as the preview) | 400 | No |
| 3 | Reject a non-executable or drifted plan | 409 `scope-not-executable`, `execution-plan-drift` | No |
| 4 | Verify the server-issued token against the final prepared payload | 400 `review-required` or malformed; 409 `expired`, `plan-changed`, `scope-changed`, `credentials-changed`, `unrecognized`, `already-used` | No |
| 5 | Bootstrap's own prerequisites (Vault password, credentials, Git URL, Hub and Keycloak fields, Install scope, AAP connectivity) | The handler's own 400 | No |
| 6 | **Seal the payload**: confirm it still has the reviewed operations and remember a digest of exactly what will be persisted | 409 `execution-plan-drift` | No |
| 7 | **One synchronous block**: busy check, consume the token, mark Bootstrap running, release admission | 409 busy (`status: 'running'`), or the token failure | Only if this step passes |
| 8 | Respond 202 | | |
| 9 | Persist the sealed payload (a persist guard refuses a payload that differs from the sealed one) | The run fails before the engine starts | Already consumed |
| 10 | Execute through the existing engine | | |

The client never supplies the plan. `included`/`excluded` lists in a request are not read. The token is not a credential: it states that this server issued a plan for this scope, this final payload and these credentials.

### Exact payload handoff

Preparation produces the verified payload. The handler then applies its own execution-time steps (placeholder stripping, selected-app pruning, verbosity). Those are not a second normalization, but they are changes, so step 6 re-resolves the payload that is about to be persisted and compares the engine and operation set with the verified plan. A difference is a 409 `execution-plan-drift` and consumes nothing. The persisted artifact is written through `serializePersistedPayload`, and the persist guard compares it, byte for byte, with the sealed digest. Nothing in `handleScaffoldingRequest` changes `data` between sealing and writing, and a test fails if something does. The tests run the real `preparePayloadForExecution`, `selectedComponentAppsFrom`, `pruneSelectedPayload` and `normalizeVerbosity` over every supported scope to show a real run is not refused by its own guard.

A legacy request is not sealed against a plan: Generate Only and Simulation transform the payload on purpose, and the legacy path has no token to protect.

### Token consumption and concurrency

- A token is consumed only inside `acceptAtBoundary`, after every validation, and only if Bootstrap is not already running. `acceptAtBoundary` has no `await`: it checks `bootstrapRunning`, consumes, and sets `bootstrapRunning = true` in one tick. A test fails if an `await` appears between sealing and the 202.
- Two requests with **different valid tokens** on one runtime: one is accepted, the other gets the existing busy response (409, `status: 'running'`), only the accepted token is consumed, and one execution begins. The loser's token is still valid afterward.
- Two requests with **the same token**: one accepted, the rest `already-used`.
- The handler awaits (imports, AAP connectivity) before it reaches the boundary, and it resets shared run state (`latestLog`, `latestDebug`) first. Before C3B-2 a second request could pass the first busy check, reset that state under the first, and only then be told Bootstrap was busy. `handleScaffoldingRequest` is now a thin admission wrapper: a request is admitted only when Bootstrap is not running and no other request is between entry and acceptance. Admission is released when the run is accepted, on every rejection and on a throw. The busy response and its status are unchanged. This also applies to legacy requests: a second click during preparation now gets the existing busy response instead of racing the first.
- Admission and the boundary check protect the same fact from two sides. The wrapper keeps a second request from touching shared state; the boundary check is the last word on token consumption and holds even if the wrapper were bypassed. A test covers each, and the real wrapper from `server.js` is extracted and run.

### What consuming means

Consuming says the server accepted this request for execution. It is **not** exactly-once execution of AAP or OpenShift work. A job that fails afterward keeps the token consumed, and a crash after consumption leaves the outcome uncertain: check status before reviewing again. Restarting the server (or another replica) invalidates every outstanding token, which is a safe failure: review again.

### Artifacts

Only the final verified effective payload is written, to `ado-preflight-<env>.json` in the protected Bootstrap workspace as before. It keeps the credentials the engine needs and never contains `review_token`, `run_scope`, intermediate `effectiveData`, a preview response or token claims. CLI replay of that file (normalized twice, planned strictly) gives the reviewed operation set for every supported scope.

### Remaining work for C4 (done, see section 17)

- The preview still reports `execution.enabled: false` for focused scopes (`SCOPED_EXECUTION_NOT_ENABLED`) so the unwired UI does not show "can run". C4 flips it when Step 5 and Step 6 are connected, and then sends `run_scope` and `review_token` with the Bootstrap request.
- Step 6 must handle the new responses: `review-required`, `review-stale` with a reason, `execution-plan-drift`, `scope-not-executable` and the busy 409.
- C4 decides what the user sees when a run was accepted and the job later fails (the token is spent).
- Browser validation.

## 17. Phase C4: Step 5 and Step 6 use the server contract

Step 5 and Step 6 now run a focused scope through the server contract of sections 12 to 16. There is no new engine, no `infra.ado` change and no change to what the server accepts. A focused scope is a Quick Action only, a Quick Action plus the Step 4 selection, or the Step 4 selection with some saved actions left out (VM-only). A plain run with no scope behaves as before: no review, no `run_scope`, no token.

### Three kinds of state

| State | Where | Lifetime |
|---|---|---|
| Saved configuration (`wizardData`) | As before | Kept. A scoped run never changes it |
| Run scope (`runScope`) | React memory | Dropped on reload |
| Review (token, expiry, request key) | React memory only | Dropped on reload, expiry, restart or any change that is part of the plan |

The server's resolved plan is the only plan the UI shows for a focused scope. The browser never builds the included or excluded lists, and the request never carries them.

### Step 5

- A focused scope calls `POST /api/run-plan/preview` and shows the answer: requested and executable scope, included and excluded operations, dependencies, conflicts, limitations, side effects, validation issues (with Edit links) and whether execution is supported. A status line above the plan says which: Reviewing, Ready, Unavailable, Stale, Expired.
- Run is possible only when the plan is `executable`, the server says `execution.enabled` for this scope and endpoint, and the token is current and not expired. The preview reports the capability, not UI readiness.
- **Continue to Bootstrap** moves to Step 6. It never starts anything and never consumes the token.
- VM-only is a wizard scope with `excludeActions`. When saved components and the saved AAP actions are both in the plan, Step 5 offers **Leave out** checkboxes (session only). Unchecked by default, so nothing changes unless the user chooses it.
- Previous goes back to the Quick Action tab that started the run, or to Step 4.

### Token lifecycle

| Event | Result |
|---|---|
| Review succeeds | Token held in React memory, with its expiry |
| Step 5 to Step 6 and back, Previous | Kept |
| Change that is part of the plan (verbosity, Git branch, AAP organization, scope) | Review is stale. Run waits for a new review |
| Credential change (for example the Galaxy token) | Stale: `credentials-changed` |
| Change that is not part of the plan (for example a VM name) | Kept. Step 6 checks it with `POST /api/run-plan/verify-review` (does not consume) |
| Expiry, server restart | Run is blocked. Review again |
| Busy response, failed prerequisite | Token kept. The same review can run when the server is free |
| 202 accepted | Token is spent |
| Connection lost after sending | Treated as spent. Outcome unknown |

The token is never put in `localStorage`, `sessionStorage`, a URL, an exported configuration, a log, or a saved Bootstrap payload. Its only use is the single focused `POST /api/bootstrap`.

### Step 6 request

Run sends `POST /api/bootstrap` once, with the reviewed payload, `run_scope` (`mode`, `entry`, `includeActions`, `excludeActions`) and `review_token`. The request is sent **before** the console changes: a refused request (busy, stale, expired, a failed prerequisite) leaves the console and the run status as they were. Doing the POST first also means no status poll can see "no run yet" and report a lost run in the moment before acceptance. This was found by the real-server browser test, which showed "Interrupted" after a refused request; the fix is in the handler, not in the poll. Simulation, Generate Only and Component Run are refused for a focused scope with the existing message. Nothing retries.

Responses the UI handles: `review-required`, `invalid-review-token`, `review-stale` (plan-changed, scope-changed, credentials-changed, expired, already-used, unrecognized), `execution-plan-drift`, `scope-not-executable`, `scoped-execution-not-enabled`, `invalid-run-scope`, busy 409 and the legacy prerequisite errors. Each says what to do. Spent or stale: **Review and retry** goes to Step 5 for a new review.

### What the user sees after Run

A panel on Step 6 (`data-phase`): none, Request accepted, Bootstrap running, Completed successfully, Failed, Outcome unknown. **202 is never shown as success.** Success requires the run's own result with exit code 0. Unknown covers: interrupted, idle after accept, missing exit code, lost connection, run-id mismatch.

### Limits

- Verbosity, Git branch and AAP organization are part of the server's plan tag, so changing them after review needs a new review.
- A page reload during a run loses the focused framing and the token. The existing run status takes over.
- The older "Execution plan" card above the run plan still reads "Full ADO Bootstrap" for a focused scope.
- `/api/bootstrap` clears the publication candidate even for a refused or busy request. This was already true.

### Browser verification

`e2e/focused/` (`npm run test:e2e:focused`, Chrome, a separate free port, synthetic fixtures). Two specs. `focused-run.spec.mjs` runs the built UI against a stub of the review, verify and Bootstrap endpoints that records what it receives (the real server cannot be loaded into the Playwright process, so it runs as a child process); it covers both acceptance scenarios against the final request, plus failed, busy, stale, restart, lost connection, expiry, navigation and memory-only. `focused-real-server.spec.mjs` uses a private copy of the real `server.js`: real review, real token, a real refusal by Bootstrap's own prerequisites (AAP points at loopback port 9, nothing listens). No run is ever started and nothing leaves the machine. Ports 8080 and 8099 are not touched.

### C4 regression fix: AAP focused runs and the retired checkbox

- **Validation follows the run.** Step 5 validates the data the run uses. A plan whose server preview carries no component asks for no target platform (`src/runRequirementsScope.mjs`); Credentials, Vault and operation prerequisites are still checked. A full bootstrap is validated as before.
- **The "Run AAP tabs only" checkbox is retired.** `aap.standalone_run`, `aap.hub_update_collection_only` and `hub.update_only` are still read, written and exported. A saved flag decides only a request with no scope (`resolveRunPlan`); a requested focused scope ignores it and says so (`legacy-standalone-ignored`), and the client clears the flags in a focused request payload. The Hub tab shows a notice with **Clear the saved setting** when one is saved.
- **Previous run versus current request.** A finished run is kept as history (`src/priorRunHistory.mjs`, `PreviousRunHistory`) and no longer sets the Step 6 action or banners for a new review. The current request has its own line, "This request". Unknown outcome, running, busy, stale, expired and credential changes still block. The token and run-id rules are unchanged.
- Tests: `tests/c4-regression-aap-focused.test.mjs`, `e2e/focused/c4-regression.spec.mjs`.

### Step 6 Execution Summary (C4 UI cleanup)

Step 6 shows one status card, the Execution Summary, directly above Workflow Progress. Order: console heading and controls, Planned Automation, Execution Summary, Workflow Progress, logs and results, Previous Run History.

- **Requested scope versus execution.** For a focused run, the requested scope is the server review (`focusedReview.preview`): `engine` gives the operation, `included` the operations in this run, `excluded` the saved items left out. Execution status is the run itself: state, run id, elapsed time, current workflow phase, Controller readiness. Saved configuration is never shown as executed scope. This fixes a presentation defect: the operation, component count and Planned Automation were built from the saved payload, so a "Configure AAP only" run with a saved VM showed "ADO Bootstrap, 1 catalog component" while the server had excluded the VM.
- **When the plan is shown.** While a current review is ready, and for the request it was reviewed for once that request has started. A stale, expired or failed review shows "Review needed" and no plan.
- **Run details** (run id, elapsed or runtime, config fingerprint, Run History link) appear only for the request's own run: not before it starts, not while submitting, and never the earlier run's id. An earlier run appears under **Previous run**.
- **Legacy full Bootstrap** keeps the saved-selection operation and component count and Planned Automation from the saved selection, because that is what it runs.
- **Pure model** in `src/executionSummary.mjs`; `src/ExecutionSummary.jsx` renders text only (no token, payload, credential or log text). `buildReviewedPlannedAutomation` in `src/plannedAutomation.mjs` builds the focused Planned Automation list.
- Tests: `tests/step6-execution-summary.test.mjs`, `e2e/focused/step6-execution-summary.spec.mjs`.
