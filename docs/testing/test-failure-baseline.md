# Test failure baseline

The unit suite (`node --test tests/*.test.mjs`) has tests that already fail and are not part of the AutoShift work. This page records which, so a later change can be judged by what it breaks, not by a count.

## Why identity, not count

"17 failures" before and "17 failures" after can hide one test fixed and another broken. A test's identity is `<file>::<name>`; nested subtests join their names with ` > `. Line numbers are not part of it, so editing a test file does not rename its failures.

## How to check

```bash
npm run test:baseline          # runs the suite, compares by identity, exits 1 on a NEW failure
node scripts/compare-test-baseline.mjs --tap run.tap   # compare a TAP file you already have
node scripts/compare-test-baseline.mjs --update        # after a deliberate fix, re-record the baseline
```

The baseline is `tests/baseline/known-failures.json`. It lists each failure with the cause found. A failure that is fixed is reported as "fixed since the baseline" and does not fail the check; re-record it with `--update` so the list stays honest. `--update` keeps the recorded cause of every failure it has already seen and writes `not investigated` for a new one, which a test in `tests/test-baseline.test.mjs` rejects, so a new failure cannot be recorded without a cause.

Existing tests are never edited to make the suite pass. The suite was run on a working tree with uncommitted changes, and the names below are the state at the end of Milestone 2.5. The count matches the 17 reported after Milestone 2. The names from that run were not saved, so equality of names with it cannot be shown. During this milestone two extra failures appeared from a change of mine (a scrubber that rewrote "OpenShift API Token: Available" in the Step 5 recap); they were fixed and are not in the baseline.

## The 17

| Test | Cause |
|---|---|
| `assistant-bundle` · troubleshooting entries do not contain credential material | `aap-install-gateway-without-controller-hub.md` has no `---` front matter with a `status:` line. |
| `componentRunner` · component API requires successful generation, validates preview, and runs asynchronously | The API returned 404 where the test expects 400 (route or validation order). Not investigated further. |
| `git-providers` · wizard gaps require PAT for HTTPS Azure/Gitea hosts but not SSH | The gap list lacks "Git personal access token" for an HTTPS host. |
| `log-redact` · redactSecrets removes sensitive values but keeps non-secrets | The whole `machine_credential` object is redacted, so the nested `ssh_private_key` the test reads is undefined. Safer than the test expects; the test is stale. Present before this milestone. |
| `openshift-virt-provisioning` · Containerfile ships virt orchestrator module only (no parallel env engine) | The Containerfile does not name `openshiftVirtProvisioning.mjs`; it copies `src` whole, so the pattern is stale. |
| `openshiftOidc` · Preflight help documents the exact OpenShift callback, not a trailing wildcard | The help text differs from the string the test matches. |
| `rhbkPlaybookOptions` · RHBK form defaults exporter off and does not auto-check client scopes | `App.jsx` no longer contains the literal `rhbk: ['install', 'standalone', 'realm', 'client'` the test matches. |
| `server-modules` · Containerfile copies every local module server.js requires | The test looks for each module's file name in the Containerfile text and does not find `hubS3SecretDetect.mjs`. The image copies `src` whole, so the check is stricter than the build. |
| `hub-s3-install-mapping` · Install AAP Review blocks incomplete Hub S3; ready when Secret plan complete | Same gate (not individually confirmed). |
| `nov13-14-recovery-inventory` · Review ≡ execution readiness for Install AAP | Same gate (not individually confirmed). |
| `quick-action-review-nav` · Install AAP: invalid config blocks Continue; valid OpenShift config allows it | Same gate. Confirmed: the recap's missing list contains the Discover check for the "valid" fixture. |
| `quick-action-review-nav` · git check alone does not block Continue for any of the four actions | Same gate (not individually confirmed). |
| `quick-action-review-nav` · inline DEV/PROD target hints appear in Review lines (not as blockers) | Same gate (not individually confirmed). |
| `wizard-import-step-status` · full-secret import preserves credentials; redacted placeholders are not valid | Status is `complete` where `needs_attention` is expected. Likely the same gate; not individually confirmed. |
| `wizard-step-status-icons` · all four Quick Actions: Review status tracks operationReviewCanContinue | Same gate (not individually confirmed). |
| `wizard-step-status-icons` · Install AAP focused: Review green when operation ready even if Git empty | Same gate (not individually confirmed). |
| `wizard-step-status-icons` · visited flag is not an input to wizardInitStepStatuses | Same gate (not individually confirmed). |

Nine of the seventeen show the same symptom: Install AAP readiness requires the "Discover existing AAP resources" check and the test fixtures do not set it. One is confirmed from the recap's missing list; the other eight are the same symptom and are not individually confirmed. That is an observation, not a plan. Fixing them is separate work.
