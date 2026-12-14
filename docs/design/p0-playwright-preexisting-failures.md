# Playwright focused-suite failures — evidence (P0 consolidation)

Workers=1 full focused run after StorageClass Redis blocker + collection pin (this consolidation):
**179 passed, 16 failed, 1 skipped** (`/tmp/p0-pw-focused.log`, ~10.5m). Same 16 as the prior broader run — **reproduced, not intermittent**.

P0-A and P0-B focused specs **passed** in the same run (`quick-action-execution-isolation`, `install-aap-retry-lifecycle`). Workflow Progress layout specs **passed**. `step6-execution-summary` focused/failed/history cases **passed**; only the legacy full-Bootstrap card failed.

## Production model (unit evidence)

`tests/execution-summary-complete.test.mjs`:

- `buildExecutionSummary({ kind: 'legacy', status: 'complete' })` → **Complete**
- `status: 'idle'` → **Ready**
- `resolveRunView` complete + matching draft → **current**
- `resolveRunView` complete + `configStale` → **new-run** (console then presents Ready for the draft)

So a Ready label after a stub `outcome: complete` is **not** the production completion mapper inventing idle. It is the console treating that finished run as **not the current draft** (`presentedBootstrapStatus = idle` when `legacyRunHidden`).

Harness `GET /api/bootstrap/result` for complete returns HTTP 200 `{ status: 'complete' }` (`e2e/focused/harnessProcess.mjs`). The UI poller adopts that result. Fingerprint stale checks use `bootstrapExecutionFingerprintDigest`. If the harness digest and `buildPreflightPayload()` diverge, `configStale` becomes true **after** Complete and the card shows Ready.

That is a **harness/view-isolation** interaction, not Ansible/Install AAP Gateway lifecycle. Focused P0 specs that wait on Blocked/Running (Quick Action isolation, Install AAP retry, production-app-smoke) **passed**.

No assertion was weakened. No production status mapping was changed to make these pass.

## All 16 failures (this run — exact messages)

| Spec | Observed | Classification |
|------|----------|----------------|
| `async-failure-reporting.spec.mjs` (2) | `.ado-console-failure-summary` never visible after stub `outcome: failed` (20s) | Stub complete/fail + `legacyRunHidden` presents idle/Ready; failure card is gated on presented failed status. **Not** Install AAP Gateway |
| `c4-regression.spec.mjs` legacy full bootstrap Launch Workflow | After `outcome: complete`, button stayed **Run Bootstrap** (passed through **Running…**). Never Launch Workflow | Same Complete→Ready isolation: console thinks there is no current finished run |
| `import-boundary.spec.mjs` previous run as history | `prior-run-notice` “View changes” resolved but **not visible** (15s click timeout) | Import-boundary UI vs stub; not execution lifecycle |
| `import-boundary.spec.mjs` same-file import (AAP + Local) | Timeout waiting Complete / click | Same isolation family |
| `install-iso.spec.mjs` Generate ISO | Generate control stayed **disabled**; title: install security / credential protection | Install OpenShift fixture/security gate — **unrelated** to AAP utilities pin |
| `install-o53-pxe-airgap.spec.mjs` PXE generate + ISO regression (2) | `install-iso-generate` disabled; title: “Configure credential protection under Installation Security…” | Same Install OpenShift security gate |
| `legacy-run-view.spec.mjs` (3) | `data-state` expected Complete, observed **Ready** after **Running** | Same Complete→Ready; unit model still Complete when status is complete and the run is current |
| `openshift-ux-fixes.spec.mjs` (3) | Apps domain: expected `apps.dev.example.com`, received `apps.dev.dev.example.com` (suggestion + sequential type doubled prefix). Similar prefix/suggestion mismatches on other two | Unrelated UX suggestion helper vs spec typing; not execution lifecycle |
| `step6-execution-summary.spec.mjs` legacy full Bootstrap card | `execution-summary-state` Complete vs **Ready** | Same Complete→Ready |

## Six remaining on targeted re-run (same identities)

`async-failure-reporting` (2), `legacy-run-view` (3), `step6-execution-summary` legacy card.

They **failed again on the full workers=1 run**, so they are **reproducible harness/view defects**, not timing flakes. Production `buildExecutionSummary` still maps `complete`→Complete when the console is showing that run.

## Out of scope this round

Do not skip, lengthen timeouts, or change production `resolveRunView` isolation solely so the stub engine matches. Fix belongs in harness fingerprint identity vs form payload (and separately Install OpenShift fixture security / apps-domain helper), tracked separately from Install AAP Redis StorageClass blocking.
