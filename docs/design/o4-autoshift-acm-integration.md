# O4 — AutoShift / ACM integration: discovery and architecture

Status: **O4.1 discovery and architecture. Nothing in this document is implemented.**
Reviewed 2026-12-07. Author scope: read-only discovery. No runtime, Git, `infra.ado` or
`ado-preflight-ui` change was made, and no installer, `oc-mirror`, Bootstrap or enrollment ran.

O4 connects the AutoShift / ACM planning code that already exists to the Install OpenShift
workflow. It does not add an installation engine, a second form, or a second readiness model.
Execution stays disabled (`AGENT_INSTALL_EXECUTION`, `/api/openshift-agent/run` returns 409). O5
(execution lifecycle) is a later, separately approved phase.

Companion documents: `autoshift-v2-discovery.md` (AutoShift facts and gaps),
`acm-enrollment-option-b.md` (enrollment prerequisites and plan), `openshift-install-contract.md`
(O3.1 readiness contract), `openshift-release-catalog.md` (release catalog).

## 1. What exists today

Status words: **Implemented** (works, tested), **Reusable** (a pure module another surface can
call), **Not in the UI**, **Missing**.

| Capability | Where | State |
|---|---|---|
| Method choice A / B / C, disconnected override, AutoShift settings | `src/openshiftInstallMethods.mjs`, `renderInstallMethodSection` in `App.jsx` | Implemented, reusable, in the UI. Stored under `openshift.agent_installer`. |
| Method validation (`validateInstallMethod`) | same | Implemented. Runs in the browser only. The server does not call it. |
| AutoShift values (global, clusterset, cluster file; `createCluster: 'false'`; schema pinned) | `autoshiftValues.mjs`, `autoshiftSchema.mjs`, `autoshiftProfileDefaults.mjs`, `autoshiftPreview.mjs` | Implemented, reusable, shown as previews and downloads. Text only. Browser only. |
| Helm render check of generated values | `npm run check:autoshift-render` | Implemented (developer script, pinned revision). |
| Read-only hub discovery (OpenShift, ACM, GitOps, MultiClusterHub, Argo CD, ClusterSets, ManagedClusters) | `hubDiscovery.mjs`, `POST /api/openshift/hub-discovery` | Implemented, GET only, in the UI ("Check hub"). |
| ACM enrollment plan, prerequisites, simulation (Option B) | `acmEnrollment.mjs` | Implemented, reusable, in the UI. Planning and simulation only. |
| Method C bare-metal values (hosts, BMC addresses, networking, VIPs, Secret references) | `autoshiftValues.mjs` `buildBareMetalConfig` | Implemented. Generated only. The step is blocked: "records the settings only". |
| Airgap handoff for AutoShift (operators, charts, extra images, imageset) | `airgapAutoshift.mjs`, `POST /api/airgap-architect/map` | Implemented (server and UI). Companion gaps are listed in `COMPANION_GAPS`. |
| O3.1 readiness contract (8 capabilities, states, row ids, issue codes) | `installHandoff.mjs` `READINESS_CONTRACT` | Implemented. **Agent installer only.** It has no AutoShift or ACM input. |
| Handoff bundle (YAML, ZIP, TRANSFER.md, manifest, field manual) | `installHandoff.mjs`, `/api/openshift-agent/handoff-bundle`, `/export-bundle` | Implemented. Agent installer artifacts only. |
| C4 execution authorization / installer execution gate | `agentInstallChecks.mjs` `AGENT_INSTALL_EXECUTION`, `server.js` | Implemented. Unchanged by O4. |
| Release catalog | `openshiftReleaseCatalog.mjs` | Implemented. Default 5.0. Says nothing about AutoShift, ACM or Airgap Architect. |
| Live enrollment, `createCluster`, publish to Git, read hub status, mirror checks | none | **Missing**, and not authorized. |
| AutoShift / ACM rows in the readiness model and in the handoff bundle | none | **Missing.** This is the core O4 gap. |

Where each piece lives is the main finding. The AutoShift and ACM logic is pure and sound, but it
sits beside the readiness model instead of inside it. Step 5 and the bundle describe the Agent
installer only, even when Option B or C is selected.

### Duplicated or disconnected configuration found

1. **OpenShift version typed twice.** Option C has its own `openshift_patch_version` (x.y.z) next to
   the release picker. The release catalog already resolves an exact release for the Agent
   installer. The two can disagree (only a prefix check exists).
2. **Hub discovery says PASS for any hub at or above 4.20.** That is a lower bound only. AutoShift
   was run on 4.22 (see section 2). A 5.0 hub passes without any evidence.
3. **`validateInstallMethod` and the values generator run only in the browser.** A saved profile
   or imported JSON is never reviewed on the server, so Step 5 cannot rely on it for a readiness
   report that must match the bundle.
4. **Bonds and mixed addressing** are refused for Option C (AutoShift describes one interface
   layout). That is correct, but nothing tells the user in the Node Inventory view.
5. **Pinned AutoShift revision is 29 commits behind** upstream HEAD (`afa72330` vs `33f3ee78`,
   2026-12-07). The diff against the cluster-install validator and values examples is additive
   (ACM provisioning map validation, project onboarding). No key Preflight writes was removed. It
   still needs a re-pin review before O4 ships values.

## 2. Release compatibility (5.0 included)

Rules applied: the release catalog stays the source of release facts. Each method has its own
compatibility assessment. Agent-based installer artifact validation proves nothing about AutoShift
or ACM. A selected release is never silently changed.

Evidence used, all read on 2026-12-07:

- Red Hat Product Life Cycles API, `openshift_compatibility` field (hub platform compatibility).
- AutoShift upstream HEAD `33f3ee78`: `README.md`, `versions.yaml`, `docs/quickstart.md`,
  `docs/cluster-install.md`, the cluster-install validators.
- ACM 2.17 and ACM 5.0 "Clusters" guide on docs.redhat.com (single-page text compared).
- Companion `../ado-airgap-architect` source.

| Component | OpenShift 5.0 | Basis |
|---|---|---|
| Agent-based installer artifacts | Documentation-validated only. Not tested against a real install. | Release catalog. Unchanged. |
| ACM 2.17 as the hub operator | Hub platform: **supported** (lists 4.20, 4.21, 4.22, 5.0). | Red Hat lifecycle API. |
| ACM 5.0 (GA 2026-11-06) as the hub operator | Hub platform: **supported** (lists 4.22, 5.0). | Red Hat lifecycle API. |
| multicluster engine 2.17 / 5.0 | Hub platform: **supported** (same lists). | Red Hat lifecycle API. |
| ACM / MCE managing a **5.0 target cluster** (import, provisioning) | **Not verified.** The lifecycle API gives hub platforms only. The ACM support matrix article (7142376) did not render without a browser session. | No source read. |
| OpenShift GitOps 1.22 | Lifecycle API lists 4.18–5.0. AutoShift's README lists 4.18–4.22 for the same release. **Conflicting statements.** | Two sources disagree. Treat as Not verified for 5.0. |
| AutoShift hub on 5.0 | **Not verified.** AutoShift targets exactly OpenShift 4.22, ACM 2.17, GitOps 1.22 (`versions.yaml`). Quickstart says "4.20+" for the hub. No mention of 5.0 anywhere in docs or values. | AutoShift repo. |
| AutoShift provisioning a 5.0 cluster (Option C) | **Not verified.** `openshiftVersion` is a free string (no 4.x gate in the validators), so nothing rejects 5.0. All examples use 4.22.x. A ClusterImageSet and an RHCOS ISO entry in the hub `osImages` list are required for each release. | AutoShift repo. |
| AutoShift 4.22.x profile defaults (`managed`, `sbx`) | Carry `openshift-version: '4.22.18'`. Already warned by Preflight. They are upstream profile facts. | Existing behavior. |
| ACM 5.0 import mechanism | The ACM 5.0 Clusters guide differs from 2.17 by about 49 words (version labels and unrelated text). The import chapter (`auto-import-secret`, `ManagedCluster`, `KlusterletAddonConfig`, `hubAcceptsClient`) is unchanged in wording. This suggests, but does not prove, the same flow. | Text comparison only. |
| Preflight ACM reviewed range | 2.5–2.17. ACM 5.0 is "newer", so it reports `unknown`. That is the correct behavior until reviewed. | `acmEnrollment.mjs`. |
| Airgap Architect companion | Permissive. It takes `selectedChannel` and a patch version from the request, builds `stable-<channel>` and `redhat-operator-index:v<channel>`, and has no version list (its own default is 4.16). It will not reject 5.0. Whether `redhat-operator-index:v5.0` and the AutoShift operator channels exist was **not verified** (registry access needs credentials). | Companion source. |
| ACM / MCE operator channel naming for 5.0 | **Not verified.** Preflight derives the MCE channel from `release-2.M` (`stable-2.M-5`). ACM is now numbered 5.0. The rule cannot be applied to it. | `airgapAutoshift.mjs`. |

**Result.** For a 5.0 selection, O4 reports *Not verified* for AutoShift and for ACM managing a
5.0 target, and *Supported as a hub platform* for ACM, MCE and GitOps where Red Hat data says so.
Nothing is reported *Unsupported* for 5.0, because no source says it is. The user's selected
release is never changed. Release 4.20–4.22 stay the releases AutoShift has actually been run on;
that fact becomes data (section 6), not prose.

## 3. Shared configuration reuse

One value, one owner. Method panels never ask again for a value another step already holds.

| Value | Owner | Agent (A) | Enroll (B) | Provision (C) | Note |
|---|---|---|---|---|---|
| Cluster name, base domain | Cluster step | yes | yes | yes | Becomes the AutoShift cluster key (lowercase DNS label). |
| Release | Release catalog / picker | yes | yes (hub release check) | yes | **Remove `openshift_patch_version`**; Option C resolves the exact release from the picker. A patch-level choice stays in the picker. |
| Topology (SNO, compact, full) | Cluster step | yes | yes | yes | C supports 1 or 3 control-plane nodes only. |
| Machine, cluster, service networks | Cluster step | yes | no (cluster already exists) | yes | C maps to `networking`. |
| API / ingress VIPs | Cluster step | yes | no | yes (multi-node) | |
| Nodes: hostname, role, MAC, disk, IP, gateway, DNS | Node Inventory | yes | no | yes | C needs one interface layout. |
| NIC / bond | Node Inventory | yes | no | **bonds not mapped** | Blocking, explained in the Node Inventory view. |
| BMC address | Node Inventory (`bmcIP`) | optional (power control) | no | **required** | Already shared. |
| BMC username / password | Hub Secret, not Preflight | no | no | name of an existing hub Secret | Never in values or Git. |
| Connected / disconnected | Step 1, with the existing install override | yes | yes | yes | |
| Registry mirror mappings, trust | Disconnected section | yes | yes | yes | C uses a hub ConfigMap reference for the CA. |
| Pull secret | Platform Configuration | yes (bundle only) | no | name of an existing hub Secret | Never in values or Git. |
| Hub API host and token | Platform Configuration (`openshift.api_host`) | n/a | yes | yes | Token never copied. |
| Values repository, branch, path | Method panel (separate repo is the default) | n/a | yes | yes | Step 2 Git is an explicit choice only. |
| AutoShift chart source, GitOps namespace, ClusterSet, profile | Method panel | n/a | yes | yes | Method-specific. |
| Import method, attestations | Method panel (Option B) | n/a | yes | n/a | Method-specific. |

Method-specific only: ClusterSet and profile, values repository, chart source (Git or OCI),
version tag, excluded policies, labels, import method and attestations (B), platform and Secret
names (C).

## 4. Readiness integration (design)

Constraints taken from O3.1 and kept verbatim:

- States `ready | needs_configuration | needs_external_action | not_verified | blocked`.
- Precedence `blocked > needs_configuration > needs_external_action > not_verified > ready`.
- Row statuses unchanged. `warn` and `info` never change a state.
- Existing row ids and capability ids never change. **`READINESS_CONTRACT` v1 is not edited.**
- `installationReady` stays `false`. Generated is not verified; verified is not executed.

### Adapter shape

A new pure module `src/acmReadiness.mjs` exports `ACM_READINESS_CONTRACT` (its own version,
starting at 1) and `buildAcmReadiness(source, { discovery, plan })`. It returns capability objects
in the same shape `buildInstallHandoff` already returns, using the same state and row vocabulary
and the same precedence function (exported from `installHandoff.mjs`, not copied). Capability ids
are namespaced so they cannot collide with the eight Agent ids:

| Capability id | Applies to | Meaning |
|---|---|---|
| `acm-method` | B, C | The method's own configuration is complete and release facts are known. |
| `acm-hub` | B, C | Hub connectivity, ACM/MCE, operators, APIs, permissions (read-only evidence). |
| `acm-values` | B, C | AutoShift values generated, schema valid, no secrets, example values reviewed. |
| `acm-enrollment` | B | Existing-cluster enrollment plan and prerequisites. |
| `acm-provisioning` | C | Bare-metal provisioning inputs, BMC, mirror, release image. |
| `acm-handoff` | B, C | Artifacts exist for a person to apply. |

For A the adapter returns nothing and the Agent readiness is byte-for-byte unchanged. For C the
Agent capabilities `artifacts`, `iso`, `pxe`, `bundle` are marked **not applicable** (a new flag on
the capability, not a new state) and drop out of precedence; `cluster`, `nodes` and `disconnected`
still apply. The overall state remains the worst applicable capability.

### Row mapping

Evidence basis is carried on every row: `verified` (read-only request answered), `derived`
(computed from the form), `attested` (the person confirmed it), `none`.

| Requirement | Row id (new) | Status rules |
|---|---|---|
| ACM hub connectivity | `hub-reachable` | pass: discovery answered. blocked: no hub host configured. fail: unreachable or permission denied. not_checked: "Check hub" not run. |
| ACM / MCE compatible | `hub-acm-version` | pass: inside the reviewed range. not_checked: not read. pending/not_verified: newer than the reviewed range (including ACM 5.0). blocked: older than the documented minimum. |
| Required operators and APIs | `hub-operators`, `hub-import-apis` | From existing `hubDiscovery` items (`acm-operator`, `gitops-operator`, `multiclusterhub`, CRDs). |
| Required permissions | `hub-permissions` | Read-only checks cannot prove create rights. Verified `denied` → fail. Otherwise **attested** → not_verified (never ready). |
| Existing cluster enrollment | `enroll-target`, `enroll-import-method`, `enroll-existing-cluster` | Existing prerequisite ids map one to one. `unknown` → not_checked. `unsupported` → blocked. `attested` → not_verified. |
| Bare-metal provisioning | `prov-platform`, `prov-nodes`, `prov-release-image` | `prov-platform`: blocked for AWS/vSphere. `prov-nodes`: fail on bonds, mixed addressing, node count not 1 or 3. `prov-release-image`: not_verified (ClusterImageSet and RHCOS ISO entry on the hub are not readable by the current probes). |
| BMC configuration | `prov-bmc-address`, `prov-bmc-secret` | Address from Node Inventory (fail if missing). Secret is name only: not_verified until the hub Secret is read (read-only GET of existence is a possible Phase). |
| Release compatibility | `release-method-compat` | See section 2. `supported` → pass. `not_verified` → not_verified with the component list in the detail. `unsupported` → blocked. Never changes the selected release. |
| Disconnected prerequisites | `disc-mirror-refs`, `disc-mirror-ca`, `disc-images` | Reuse the existing `disconnected` capability rows. New rows only for hub-side items (CA ConfigMap name, klusterlet and add-on images, AutoShift charts reachable). Content in the mirror is never claimed: not_verified. |
| AutoShift values generation | `values-generated`, `values-schema`, `values-no-secrets`, `values-profile-examples` | Derived. `values-generated` pass means the file exists, not that anything is applied. Profile example values with no review → blocked, as today. |
| Git repository configuration | `values-repo-url`, `values-repo-separate`, `values-repo-no-credentials` | fail on missing URL or an embedded credential. warn when reusing the Bootstrap repository. |
| Handoff artifacts | `handoff-values-files`, `handoff-enrollment-plan`, `handoff-secrets-list`, `handoff-not-done` | pass when generated. State of the capability is `needs_external_action` until a person applies them. |

Honest ceilings: `acm-hub` cannot exceed `not_verified` while permissions or the network path are
attested; `acm-handoff` is `needs_external_action` by design; `acm-provisioning` is
`not_verified` because the hub-side image and Secrets are not read. Only `acm-values` can reach
`ready`, and "ready" there means "the files are valid text", stated in its label.

### Issue codes

Validator messages from `validateInstallMethod`, `generateAutoshiftValues` and
`evaluateEnrollmentPrerequisites` get stable codes in a new `ACM_ISSUE_CODES` table (same
approach as `ISSUE_CODES`). A message with no code is reported under `<capability>-other-issue`.

## 5. Security boundaries (unchanged, enforced in O4)

- No pull secret, BMC credential, API token or private key in generated values, plans, readiness
  rows, bundles, logs or the Assistant. Existing `secretGuard` scrubbing applies to every new
  string. New tests plant canaries in every input and scan every output.
- AutoShift values go to a **separate repository by default**. Reusing the Step 2 repository is
  an explicit choice and uses a sub-folder. Nothing is written into the Bootstrap repository.
- No automatic Git push. No `createCluster: 'true'`. No infrastructure change, no cluster
  creation, no enrollment, no installer, no `oc-mirror`.
- Hub access stays GET only through the existing discovery endpoint. The browser never supplies a
  repository path or Git URL to be fetched or cloned (AGENTS.md).
- C4 authorization and the installer execution gate are not touched. `/api/openshift-agent/run`
  keeps returning 409.

## 6. Architecture and UI proposal

### Method selection (Install OpenShift)

Keep the existing three-way choice at the top of the Install OpenShift section. Rename for
clarity only: "Agent-Based Installer", "Agent-Based Installer, then enroll in ACM / AutoShift"
(B), "Provision from an ACM hub with AutoShift" (C). The choice is stored where it is today.

### What is reused

All of: cluster step, release picker, Node Inventory, disconnected section, validation rows,
Step 5 review, bundle download. No new wizard step.

### Method panels (inside the one Install OpenShift section)

- **A** unchanged.
- **B** adds one panel "ACM and AutoShift" below the cluster form: hub (inherited from Platform
  Configuration), values repository, ClusterSet and profile, import method, "Check hub".
- **C** adds the same panel plus "Provisioning by the hub" (platform, Secret names). The
  patch-version field is removed; the release comes from the picker.
- Advanced items (chart source, version tag, labels, excluded policies) stay collapsed.

### Readiness presentation

One readiness block per installation, driven by the chosen method:

- A: the eight existing capabilities.
- B: the eight plus the ACM group.
- C: cluster, nodes, disconnected, plus the ACM group. Not-applicable Agent capabilities are
  shown collapsed as "Not used by this method".

The ACM group lists `acm-method`, `acm-hub`, `acm-values`, and `acm-enrollment` or
`acm-provisioning`, and `acm-handoff`. Every row shows its evidence basis (Verified, Derived,
Attested, Not checked). The "Generated, not applied" sentence stays on every artifact.

### Artifact preview and handoff

Add an "ACM handoff" section to the existing handoff bundle, only for B and C:
`acm/values/*.yaml`, `acm/enrollment-plan.json` (B), `acm/secrets-needed.md` (names only),
`acm/README.md` ("Not done" list), and manifest entries with checksums. A and the existing
bundle content do not change. Downloads reuse the existing sanitized-download path.

### Step 5 and Step 6

- Step 5 (Review): shows method, hub, release compatibility result, values repository, and the
  readiness summary for the method. Option C is no longer a bare "blocked"; it shows exactly
  which rows block, and a clear line that execution is unavailable.
- Step 6 (Operations): the same operations (Validate, Generate, Download, Prepare bundle). Start
  and Monitor remain unavailable. No new execution control.

### Assistant knowledge

One troubleshooting entry per verified source-level fact, written when implemented, covering:
Not verified for 5.0, hub says PASS above 4.20, values generated is not applied, enrollment
attestations. Rebuild the assistant bundle with the existing script and confirm a retrieval and
one follow-up. No entries now.

## 7. Phased implementation plan

Each phase is small, independently testable, and needs your approval before it starts. None
touches C4, the execution gate, `infra.ado` or `ado-preflight-ui`.

### O4.2 — Method compatibility data and release reporting

- Reuse: `openshiftReleaseCatalog.mjs`, `hubDiscovery.mjs`, `acmEnrollment.mjs` facts.
- New: `src/methodCompatibility.mjs` (data and a pure `assessMethodRelease(method, release,
  hub?)`), listing each component, its state (`supported`, `not_verified`, `unsupported`), basis,
  source, reviewed date.
- API: `GET /api/openshift-releases/compatibility` (read-only, no network).
- UI: one line under the release picker for B and C. Hub check says "inside the range AutoShift
  has run on (4.20–4.22)" and "not verified" above it.
- Security: no new input. Output is static data.
- Tests: 5.0 is `not_verified` for AutoShift and for ACM managing 5.0, never `unsupported`; hub
  platform rows read the reviewed data; selected release never changes; Playwright shows the
  line for B and C only.
- Acceptance: choosing 5.0 with B or C shows "Not verified" with reasons, and nothing blocks.

### O4.3 — Shared configuration cleanup

- Reuse: Release picker, Node Inventory, `autoshiftValues.mjs`.
- New: none. Change `buildBareMetalConfig` and `validateInstallMethod` to read the exact release
  from the picker; keep an imported `openshift_patch_version` as a read-only legacy value with a
  warning.
- UI: remove the duplicate field. Explain bond and mixed-address limits in the Node Inventory
  view when C is selected.
- Tests: existing O2, O4 values and Playwright specs updated. Imported JSON still loads.
- Acceptance: the user enters the release once.

### O4.4 — Server-side method validation and readiness adapter

- Reuse: `validateInstallMethod`, `generateAutoshiftValues`, `evaluateEnrollmentPrerequisites`,
  `buildEnrollmentPlan`, the precedence helper in `installHandoff.mjs`.
- New: `src/acmReadiness.mjs` with `ACM_READINESS_CONTRACT` and `ACM_ISSUE_CODES`. Export the
  precedence helper (no behavior change).
- API (as built, see section 12): a separate `POST /api/openshift-agent/acm-readiness`. `/validate`
  and `/handoff-bundle` are not extended, so the Method A responses stay byte-identical. The request
  carries form state only. Hub probes still come from the existing hub-discovery endpoint.
- Security: canary tests on inputs and outputs; the response is allowlisted and scrubbed.
- Tests: contract tests (ids stable, precedence, no secret), per-row mapping tests, A is
  unchanged (snapshot of the existing readiness), C marks Agent artifacts not applicable.
- Acceptance: the same readiness object appears in the UI, the report and the bundle.

### O4.5 — Readiness UI and Step 5

- Reuse: existing readiness components, Step 5 summary.
- New: ACM group component and "Not used by this method" collapse.
- UI: method-aware Step 5. Evidence basis labels.
- Tests: Playwright for A, B, C in connected and disconnected modes; a disabled "Start" stays
  disabled.
- Acceptance: Option C Step 5 lists specific blockers, not a generic block.

### O4.6 — ACM handoff artifacts in the bundle

- Reuse: `buildHandoffBundle`, `autoshiftValues.mjs`, `serializePlan`.
- New: bundle section builder for `acm/` files; manifest and checksum entries; "Not done" README.
- API: extend `/handoff-bundle` and `/export-bundle`.
- Security: same scanning as the current bundle; no credential in any file.
- Tests: bundle for A byte-identical to today; B and C contain the expected files and checksums;
  canary scan; downloaded ZIP round trip.
- Acceptance: a person can apply the handoff without Preflight.

### O4.7 — AutoShift pin review and companion alignment

- Re-pin the AutoShift revision (reviewing the 29-commit diff), re-run `check:autoshift-render`,
  update the schema file. Record whether ACM 5.0 / `release-5.0` channel naming can be verified;
  if not, keep the MCE channel derivation warning.
- Verify Airgap Architect's own release and channel support for 5.0 against the real service, or
  report it Not verified.
- Tests: render check, schema tests, airgap map tests with a 5.0 selection.

### Optional (not required for O4)

- Read-only existence check of the pull secret, BMC and CA objects on the hub (GET).
- Show the hub's ClusterImageSets and `osImages` to confirm a release image.
- AWS and vSphere provisioning fields.
- Bond mapping for Option C.
- Live enrollment and publish (these are O5 and need an `infra.ado` decision).

## 8. Blockers and decisions

Genuine blockers for the later phases (none blocks O4.2):

1. **Compatibility cannot be established for 5.0** for AutoShift, and for ACM managing a 5.0
   target. O4 will report Not verified. A runtime test on a real hub is the only way to close
   this and is out of scope.
2. **The ACM 2.17 support matrix** (access.redhat.com article 7142376) did not render without a
   browser session. If you can supply it, O4.2 can record the managed-cluster rows.
3. **Contract versioning.** The design leaves `READINESS_CONTRACT` v1 alone and adds a second
   contract. If you prefer one merged contract, that is v2 and needs a deliberate bump.
4. **Not-applicable capabilities.** A new flag (not a state) is needed for C. Please confirm.
5. **Live enrollment and publish** remain blocked by the existing `infra.ado` decision.

Optional improvements are listed at the end of section 7.

## 9. Baseline

Full focused Playwright suite, 2026-12-07, before any O4 change: **127 passed, 1 skipped,
0 failed** (5.3 minutes). The skipped test is the AAP-only cert-manager Assistant case, skipped by
its own `test.skip(aap, …)`.

## 10. O4.2 as built: method-specific release compatibility

Status: source complete. Nothing here is readiness, and nothing is deployed.

**Model.** `src/methodCompatibility.mjs` (`assessMethodCompatibility`) takes the method, the selected release, an optional hub (OpenShift, ACM, MCE and GitOps releases, each optional) and the disconnected flag. It returns one finding per component: `agent_installer_artifacts`, `acm_hub`, `acm_target`, `mce_hub`, `mce_target`, `autoshift_hub`, `autoshift_target`, `gitops_hub`, `airgap_architect`, `operator_catalog`. Components that a method does not use carry `applicable: false` and a reason (the applicability flag, not a state). Hub components are judged against the hub release and target components against the selected release, independently.

**Finding.** Component, component version or pinned revision, the OpenShift release judged, status, basis, evidence list (title, URL, basis, date checked or `null` for "not read"), limitation, and a suggested readiness state and row status. Statuses: `documented_support`, `documentation_validated`, `runtime_verified`, `not_verified`, `unsupported`. Bases: `vendor_documentation`, `upstream_project_documentation`, `preflight_documentation_comparison`, `runtime_verification`, `preflight_scope`, `none`. `runtime_verified` has no entry yet.

**Evidence recorded (read 2026-12-07).**

| Finding | Source |
|---|---|
| ACM, MCE and GitOps hub platform lists | Red Hat Product Life Cycles API (`openshift_compatibility`) |
| AutoShift hub minimum 4.20; targets OpenShift 4.22, ACM 2.17, GitOps 1.22 | AutoShift `quickstart.md`, `versions.yaml`, `README.md` at upstream `33f3ee78` (Preflight still pins `afa72330`; re-pin is O4.7) |
| Agent-based Installer artifacts | `RELEASE_PROFILES` and their Red Hat documentation evidence |
| ACM and MCE managing or provisioning a target | **Not read.** The ACM support matrix (article 7142376) is recorded as missing evidence |
| Airgap Architect companion, operator catalog and channels | **Not read.** The companion accepts any release, which is not evidence |

**Rules that follow.**

- `unsupported` needs an authoritative source: AutoShift's documented 4.20 hub minimum, a vendor list for the exact product release (installed release known) that starts above the hub, or Preflight's existing 4.18 floor for installer files.
- A product release that was only assumed from AutoShift's pin is never a finding about the hub. A hub below its list becomes `not_verified` until the installed ACM release is read.
- A newer release than a list, or a gap inside it, is `not_verified`. A second source that disagrees (GitOps 1.22 lists 5.0 for Red Hat, and 4.18 to 4.22 for AutoShift) makes the finding `not_verified`.
- A target is never inferred from hub support. A permissive parser or schema is never evidence.
- Nothing reads the release catalog. A refreshed catalog cannot promote a release.

**Reusable result (for O4.4).** `COMPATIBILITY_CONTRACT` (version 1) lists component ids, statuses, bases, roles and the suggested readiness state and row status per status (`unsupported` is `blocked` / `blocked`, `not_verified` is `not_verified` / `not_checked`, supported statuses are `ready` / `pass`). `summary.state` applies the unchanged O3.1 precedence. `summary.installationReady` is always `false`. `READINESS_CONTRACT` v1 is not edited. `GET /api/openshift-releases/compatibility` returns the same result offline for scripts and tests.

**UI.** One compact block under the OpenShift version selector (`data-testid="method-compatibility"`), with an **Evidence and limits** disclosure. No new step, panel or selector. `validateInstallMethod(source, { compatibility })` turns an authoritative `unsupported` (other than the installer-files finding, which the release validator already owns) into a "still needed" error. Without an assessment, behavior is unchanged.

**Remaining verification.** ACM and MCE managed-cluster support (support matrix), AutoShift on a 5.0 hub and provisioning a 5.0 cluster, the GitOps 1.22 range for 5.0, Airgap Architect and operator catalog index for 5.0, and ACM 5.0 channel naming. Each stays `not_verified` until a source is read or a runtime check is recorded, and then one entry in `methodCompatibility.mjs` changes.

## 11. O4.3 as built: shared configuration and Hub findings

Status: source complete. Nothing is deployed, and nothing here is readiness.

**One release.** `src/targetRelease.mjs` (`resolveTargetRelease`) is the only reader of the target release. The selector (`openshift.agent_installer.openshift_version`) is authoritative. The legacy `autoshift.openshift_patch_version` key stays in `AUTOSHIFT_DEFAULTS` and `normalizeAutoshift`, is never shown as a field, and is read only for old saves and imports. Relationships: `none`, `shared_only`, `matching`, `legacy_refines` (selector minor, legacy exact patch of the same minor: legacy used and labelled), `legacy_only`, `conflict` (neither value is used, `derivedPatchVersion` is empty). Statuses: `exact`, `minor_only`, `not_exact`, `invalid`, `missing`, `conflict`. `generateAutoshiftValues` and the Airgap map read `derivedPatchVersion` / `exact`; `clusterInstall.openshiftVersion` is unchanged and a legacy-only file and its new-form equivalent produce identical values files. Option C requires an exact release; a minor is never resolved to a patch and 5.0 is never rewritten to 4.22. `resolveReleaseConflict`, `adoptLegacyRelease` and `setSharedRelease` are the only functions that clear the legacy value, and each is called only from a user action. A value that is not a release is described and never repeated in a message, plan or Airgap map.

**Hub findings.** `buildHubFindings` (in `src/hubDiscovery.mjs`) turns the existing read-only probes into `findings`, `HUB_FINDINGS_CONTRACT` version 1: `connectivity` (reachable, unreachable, not_checked), `authentication` (authenticated, denied, not_established, not_checked), `openshift`, `acm`, `mce`, `gitops` (each with `state`: read, installed, subscribed, absent or not_read, plus an installed `version` only when an installed CSV was read and `healthy` when known) and `requiredApis` (met, not_met, incomplete). A denied or unreachable probe gives `not_read`, never `absent`. The multicluster engine is discovered from its package and installed CSV; no Secret is read. The `openshift-version` item changed from PASS to INFO at 4.20 or newer, because a hub release is not a compatibility result. Compatibility is not part of the report: `hubFactsFromReport` hands the findings' installed versions to `assessMethodCompatibility`, and `hubCompatibilityLine` shows the result.

**Provenance (for O4.4).**

| Fact | Provenance | Where it comes from |
|---|---|---|
| Hub API connectivity, authentication, hub OpenShift, ACM, MCE, GitOps releases, required APIs | Discovered | Read-only GET probes, this request, by the server |
| Target release, AutoShift `openshiftVersion` | Derived | The selector (and a legacy value) through `resolveTargetRelease` |
| Method compatibility for hub and target components | Derived | `assessMethodCompatibility` from the discovered hub releases and the derived target release, plus recorded evidence |
| Network path from hub to the new cluster, hub identity permissions to create resources, mirror content | Attested | A person ticks a statement; Preflight cannot read it |
| ACM managing, or MCE provisioning, a target release; AutoShift provisioning on that release; any `runtime_verified` result | Unverified | No source read, or no run recorded |

**Browser input is not evidence.** The browser sends the connection and gets a report. A client-supplied `findings`, `hub` or compatibility value on `POST /api/openshift/hub-discovery` is ignored (`tests/hub-findings-endpoint.test.mjs`). O4.4 must run its own discovery or use a server-held result, and call `assessMethodCompatibility` itself; it must not consume a report the browser posts back.

**Freshness.** `src/hubDiscoveryFreshness.mjs`. A check stores a fingerprint of the connection that produced it: normalized host, an in-memory two-pass digest of the credential (never the token, never sent or persisted), the TLS-skip flag and the GitOps namespace. If the form differs, the check is stale: `hubCheckFreshness` returns no check, the UI shows which setting changed and withholds the findings, and `markHubCheckStale` drops the report. A stale check stays stale if the old value is restored, so another explicit Check hub is required. The target cluster name and labels are not part of the connection. Changing the target release does not touch the check; compatibility is recomputed from the stored facts. A check has no time-based expiry yet, and O4.4 should record when it was read.

**Option C node limits.** `src/optionCNodeLimits.mjs` returns `bonded-interfaces`, `mixed-addressing`, and, for all-static inventories, `different-interface-names` and `different-gateways`, each with the node names. `validateInstallMethod` blocks Option C on them and the Option C panel lists them. Nothing reads them for Method A or B, and no function writes a node: switching methods keeps the node list and the Agent-Based artifacts byte for byte.

**Remaining verification.** Unchanged from section 10, plus live checks of `Check hub` against a real hub (MCE discovery, denied and partial results), which were tested here only with a fake HTTPS API.

## 12. O4.4 as built: server-authoritative ACM validation and readiness

Status: source complete. Nothing is deployed. No UI changed. A passing readiness is not an installation.

### 12.1 Architecture

```text
browser form state ──► POST /api/openshift-agent/acm-readiness ──► pickAcmReadinessRequest (allowlist)
                                                                      │
        Check hub (explicit, existing handler) ──► hubEvidenceStore ──┤ lookup(connection, gitopsNamespace)
                                                                      ▼
                                                           buildAcmReadiness (pure, no network)
                                                                      │
                  validateInstallMethod · generateAutoshiftValues · resolveTargetRelease ·
                  assessMethodCompatibility · optionCNodeLimits · evaluateEnrollmentPrerequisites ·
                  buildEnrollmentPlan · validateEnrollmentPlan · simulateEnrollment
                                                                      ▼
                                                        AcmReadiness (ACM_READINESS_CONTRACT v1)
```

- **No second validator.** `buildAcmReadiness` only calls the modules above and routes their messages to rows. `ACM_ISSUE_CODES` is a table of `{code, pattern, capability, row, blocking}`. A message that matches no entry lands on `acm-method-other-issue`. The tests assert that no known validator message does (a 32-case broken battery across four modes and both methods).
- **Why a separate endpoint.** `/validate` does not carry the hub or Git fields, and extending it risked changing the Method A bytes. `/validate` and `/handoff-bundle` are untouched.
- **Network.** The readiness endpoint makes no outbound request. Only the existing `POST /api/openshift/hub-discovery` talks to a hub, and only when the person presses Check hub.

Modules added: `src/hubEvidence.mjs`, `src/acmReadiness.mjs`, `src/acmReadinessRequest.mjs`. Modified: `server.js` (store, two routes, the discovery handler records its result) and `src/acmEnrollment.mjs` (below). `READINESS_CONTRACT` v1 and `src/installHandoff.mjs` are unchanged.

**Defect fixed on the way.** `enrollmentInputsFromForm` honoured only `agent.disconnected === true` and ignored Step 1, so a Disconnected installation reported "Connected. No mirror is needed." for Method B. It now uses `disconnectedState(data).value`, the same reader as the rest of the form.

### 12.2 Endpoints

`POST /api/openshift-agent/acm-readiness`, `Content-Type: application/json`, `Cache-Control: no-store`.

Request: the form state, as `{deployment_mode | connectivity, openshift:{api_host, token, skip_tls_verify, agent_installer}, aap:{git_url}, git:{url}}`. `agent_installer` carries `install_method` (`agent_autoshift` or `autoshift`; anything else is Method A and the response is `applicable:false`), the cluster fields in `ACM_REQUEST_AGENT_FIELDS`, `nodes[]` (at most 64, the node validation fields plus `bmcIP`), `autoshift` (the `AUTOSHIFT_DEFAULTS` keys, which include the attestations) and the boolean `disconnected`. Everything else is dropped and counted.

- Not accepted, by construction: any validation result, compatibility claim, readiness state, finding or evidence record (there is no field for one); the pull secret; BMC user names and passwords; paths and Git URLs for the server to fetch (a Git URL is text that is checked and written to the values file).
- Bounds: string caps of 4096, 20000 and 100000; `skip_tls_verify` defaults to true and only an explicit `false` turns verification on; `disconnected` is honoured only as a boolean.
- Responses: `200 {readiness, request:{ignoredFieldCount}}`; `400 {error:'Send the form state as a JSON object.'}` for a non-object body; `500` with fixed text (`The ACM readiness could not be calculated.`) and no detail.

`GET /api/openshift-agent/acm-readiness/contract` returns `{contract: ACM_READINESS_CONTRACT + issueCodes[{code, blocking}], evidence: HUB_EVIDENCE_CONTRACT}`. Static, no form state.

`POST /api/openshift/hub-discovery` is unchanged except that it records its result in the evidence store, `checkedAt` is the recorded server time, and the response gains `evidence:{recorded, maxAgeSeconds}`.

`POST /api/openshift-agent/run` stays hard-gated (409 `agent-install-execution-not-enabled`).

### 12.3 Hub evidence

| Rule | Value |
|---|---|
| Written by | The hub-discovery handler only. The time is the server clock. |
| Keyed by | The hub origin. Eight entries at most; the oldest is evicted. |
| Bound to | Hub origin, credential, TLS verification setting, GitOps namespace. |
| Credential | Held only as an HMAC-SHA256 under a random per-process key. Never returned, never persisted. |
| Stored report | Scrubbed. Secret-named keys dropped. Only `overall, items, findings, hub, comparisons, enrollmentFacts` kept. No raw Hub response, no token. |
| Freshness | 900 seconds by default. `PREFLIGHT_HUB_EVIDENCE_MAX_AGE_SECONDS`, clamped to 60–3600. |
| Lifetime | In process memory. Lost on restart. Not shared between replicas. |

States: `fresh` (read in full, this connection, in time), `partial` (some of OpenShift, ACM, MCE, GitOps, the required APIs or authentication were not read), `unavailable` (the hub did not answer), `permission_denied` (the credential was refused), `stale` (`reason: expired` or `connection_changed`; the report is withheld), `missing` (no check). Only `fresh` and `partial` supply facts, and a fact not read is "not read", never "absent": a failed read is not proof of absence. A changed credential reveals nothing, not even the check time.

A target-release-only change recomputes compatibility from the held hub facts with no discovery. `enrollmentDiscovery()` withholds the target-API probe when its address differs from the address now derived.

### 12.4 `ACM_READINESS_CONTRACT` v1

States and precedence are the O3.1 ones: `blocked > needs_configuration > needs_external_action > not_verified > ready`, through the same `stateFromRows`. No new state. A row has a stable `id`, `status`, an explanation and an evidence basis: **Verified** (read by the server from current evidence), **Derived** (form, shared validators, bundled documentation), **Attested** (a person said so; never becomes pass) and **Not checked**.

| Capability | Applies | Can reach | Rows |
|---|---|---|---|
| `acm-method` | B, C | Ready | `method-selected`, `method-cluster-identity`, `method-ssh-key`, `method-gitops-namespace`, `method-chart-source`, `method-clusterset`, `method-autoshift-options`, `release-selected`, `release-conflict`, `release-exact`, `disc-mirror-refs`, `disc-mirror-ca`, `disc-mirror-content`, `acm-method-other-issue` |
| `acm-hub` | B, C | Not verified | `hub-configured`, `hub-evidence`, `hub-reachable`, `hub-authenticated`, `hub-openshift-release`, `hub-acm`, `hub-multiclusterhub`, `hub-mce`, `hub-gitops`, `hub-argocd`, `hub-apis`, `hub-permissions`; dynamic `compat-<componentId>` |
| `acm-values` | B, C | **Ready** | `values-generated`, `values-schema`, `values-no-secrets`, `values-profile-examples`, `values-repo-url`, `values-repo-separate`, `values-repo-no-credentials`, `values-repo-path`, `values-not-carried` |
| `acm-enrollment` | B | Not verified | `enroll-plan`, `enroll-simulation`; dynamic `enroll-<prerequisite id>` |
| `acm-provisioning` | C | Not verified | `prov-platform`, `prov-topology`, `prov-nodes`, `prov-node-limits`, `prov-bmc-address`, `prov-bmc-reachable`, `prov-secret-refs`, `prov-secrets-exist`, `prov-release-image`, `prov-mirror-content`, `prov-permissions` |
| `acm-handoff` | B, C | Needs external action | `handoff-values-files`, `handoff-enrollment-plan` (B), `handoff-secrets-list`, `handoff-publish`, `handoff-enroll` (B), `handoff-provision` (C), `handoff-not-done` |

Not applicable capabilities carry `applicable:false`, `state:null` and a reason. Blocking codes (state `blocked`): `ACM_VALUES_SECRET`, `ACM_VALUES_REPO_CREDENTIALS`, `ACM_CHART_REPO_CREDENTIALS`, `ACM_PROVISION_PLATFORM`, and a hub below the documented minimum. Missing hub host or token is `needs_configuration`, not `blocked`. This refines section 10's table.

Never verified: BMC reachability, BMC credentials, Secret existence, mirror content, provisioning or create permissions, managed-cluster support for a target release. Preflight does not contact a BMC and does not read a Secret. `handoff-secrets-list` repeats only valid Kubernetes names.

Statements the result must keep true: valid configuration is not verified infrastructure; documented Hub support is not managed-cluster support; a generated values file is not applied; a configured Git repository is not published; a configured BMC address is not reachable; a configured mirror is not verified content; a simulation is not an enrolled cluster.

Result fields: `format, kind:'AcmReadiness', contractVersion, statePrecedence, applicable, method, mode, release{selected, exact, status, relationship, source, conflict, message}, hubEvidence, compatibility, capabilities[], agentCapabilities, summary, external, unverified, enrollment (B), limits`. `summary` holds `state, stateLabel, valuesReady, externalActions, notVerifiedChecks, evidence.counts, headline` and the fixed flags `installationReady:false, enrollmentPerformed:false, provisioningStarted:false, valuesPublished:false, valuesApplied:false, executionEnabled`.

### 12.5 Method A isolation

`buildAcmReadiness` returns `applicable:false` for Method A. `mergeAgentAndAcmReadiness` returns the same handoff object for A, unchanged. For B and C, `agentCapabilities` marks the Agent-only capabilities (ISO, PXE, bundle, artifacts) not applicable; Method A ids, artifacts and ZIP are not touched.

### 12.6 Known limitations

- The evidence store is in memory, per process. A restart or a second replica needs a new Check hub.
- No managed-cluster evidence is recorded, so the target compatibility rows stay Not verified.
- No BMC, Secret, mirror or permission verification exists. `hub-permissions` is attested only, for B.
- Live verification against a real hub was not done. Only a fake HTTPS hub was used.
- The O4.3 caveat remains: an imported legacy configuration without a release selector does not yet tell a saved 4.18 from the injected default.

### 12.7 Contract for O4.5 (UI)

O4.5 should only render `readiness` as returned. It should call the endpoint with the current form state, show each capability and row with its status and evidence basis, show `hubEvidence.state` and `reason` with a Check hub action, and show `summary.headline`. It must not recompute a state, derive a pass from `valuesReady`, or treat any of the `summary` flags as true. The UI may use the contract endpoint to label rows. It must call the endpoint again after a form change and after Check hub; a target-release change needs no new Check hub.

