# Install OpenShift: the installation contract (O1)

Status: O1 implemented in source. Not deployed. Starting the installer from Preflight stays disabled.

## 1. What was wrong

| Claim in the UI | What actually happened |
|---|---|
| Step 6 button "Run OpenShift Install" | `POST /api/bootstrap`. Bootstrap writes AAP and component configuration. No role in `infra.ado` reads `pre_installs.openshift_agent_enabled` or `openshift.agent_installer`, so nothing installed OpenShift |
| The workspace "does" validate, generate and run | The Validate, Generate, Preview, Download, Export and Run handlers existed in `App.jsx` but sat behind the non-workspace stages, which `renderInstallRunPanel({workspace:true})` never renders. They were unreachable |
| Disconnected install | The Disconnected choice stayed in the browser. `/api/openshift-agent/validate` never learned the mode, so a disconnected form with no mirror, no trust and a minor version was "valid" |

## 2. Execution ownership

| | Before | After |
|---|---|---|
| Owner for `install-openshift` | Bootstrap (`executable: true`, "Run OpenShift Install") | The agent installer (`executable: false`, `agentInstall: true`, "Start installation") |
| Step 6 | The Bootstrap console and its Run button | `InstallOpenShiftOperations`: Validate, Generate and preview, Download sanitized files, Prepare installation bundle. Start installation and Monitor installation are shown disabled with the reason |
| `runBootstrapInsideContainer` | Ran Bootstrap | Refuses an Install OpenShift owner before it changes state or sends a request |
| `POST /api/openshift-agent/run` | Wrote the install directory and ran `openshift-install` | `409 agent-install-execution-not-enabled` before anything is written. The gate is the constant `AGENT_INSTALL_EXECUTION` in `src/agentInstallChecks.mjs`; no request field, environment variable or UI flag can turn it on |
| Components & Profiles also selected (O1.1) | O1: ownership fell through to `components` and the Bootstrap run started, silently | Install OpenShift stays the owner. Saved components are kept, not run and not changed. `savedComponentsExcluded` drives a notice on Step 5 and Step 6. **Switch to full Bootstrap** is an explicit button that turns only the Install OpenShift flags off, after which the saved components own the run as a separate operation |
| Install AAP, Configure AAP, Configure OpenShift, components | Bootstrap | Unchanged |

Bootstrap is unchanged. `bootstrapRunState` still accepts a payload that only carries the flag (a legacy API client); the UI no longer offers that run.

### Three meanings of "install"

* **Day 1, agent installation.** `openshift-install agent create ...`. Preflight prepares and checks the files. Starting it is O5.
* **Day 2, AutoShift configuration (Method B).** ACM policies and GitOps configure a cluster that already exists and is imported into ACM. Generate and plan only.
* **Method C, hub-managed provisioning.** The hub provisions with the Assisted Installer, BMC and SiteConfig. Blocked at Step 5.

## 3. Server contract

All under `/api/openshift-agent/`. The request body is the installer form plus `disconnected: true|false`. The validator never reads `disconnected` from the form data on its own: the route passes it as an option, so existing callers (airgap handoff, sanitize-profile) behave as before.

| Route | Change |
|---|---|
| `POST validate` | Runs the disconnected checks when `disconnected` is true. Returns `readiness` |
| `POST generate` | `?mask=1` withholds `pullSecret`, `sshKey`, the trust bundle and proxy credentials. Returns `readiness` on success. A failure no longer returns the normalized `config` (it held the pull secret and key) |
| `POST download`, `download-sanitized` | Disconnected checks apply to the real input. The sanitized pass skips content checks because it validates placeholders |
| `POST export-bundle` | Disconnected checks apply. `install-config.yaml` is now `0600` (it embeds the pull secret); it was `0640` |
| `POST sanitize-profile` | A failure no longer returns `config` |
| `GET prerequisites` (new) | Read only: `openshift-install` and `oc` present, install directory writable. Never executes anything, never claims a version match |
| `POST run` | Gated, see section 2 |

### Disconnected configuration checks (`src/agentInstallChecks.mjs`)

Pure functions, no I/O except `node:crypto` parsing certificates already in the request. They check what was entered: mirror mappings, the two release repositories, an exact release (`x.y.z` or `x.y.z-suffix`), a trust bundle that parses and is not expired (or an explicit "publicly trusted" statement, shown as a warning), and a pull-secret `auths` key with a credential for each mirror host and port. They never decode, copy or return a credential, and never echo certificate text.

### Readiness tiers

Configuration, local artifacts, registry and content, network and infrastructure, installer prerequisites, execution. Each row is `pass`, `fail`, `warn`, `not_checked`, `unavailable` or `info`. Anything that needs the network is `not_checked`. `registryContentVerified` and `installationReady` are always `false`.

## 4. Compatibility questions (answered in O2)

O1 listed seven open questions about the generated YAML and changed none of them. O2 answered each one against Red Hat documentation or upstream source, changed the output where the source was clear, and recorded what could not be verified. The answers and their evidence are in section 8. The golden YAML under `tests/fixtures/openshift-install/` still pins what Preflight writes. It is **not** evidence that the installer accepts it. The evidence is the table in section 8.

## 5. What O1 does not do

* (Resolved in O2) The Agent-Based imageset hint, the bundle imageset and the AutoShift imageset were three generators. They are one builder now. See section 8.
* No `oc-mirror` run, no registry read, no ISO or PXE generation.
* No durable job record, no installer binary provisioning, no boot image storage (O5).
* (Resolved in O1.1) Step 5 used to apply two Bootstrap-era gates to this operation: a Vault password and "at least one target platform". See section 7.
* AutoShift Method C stays blocked.

## 6. Tests

* `tests/openshift-install-o1.test.mjs`: real `server.js` functions with golden YAML, disconnected checks, masking, ownership, static wiring.
* `tests/openshift-install-o1-endpoints.test.mjs`: the real server on a free port with a fake `openshift-install` that records any execution.
* `e2e/focused/install-openshift.spec.mjs`: browser, through the passthrough harness. Asserts no request reaches `POST /api/bootstrap` or `POST /api/openshift-agent/run`.
* Set `UPDATE_O1_FIXTURES=1` to rewrite the golden files, then read the diff.

## 7. O1.1: Step 5 validation and ownership

Root causes:

1. `buildOperationRecap` added `listRequiredSecretGaps` to the Install OpenShift review. That list always contains the Vault password (and the Git token when auto-push is on), so Continue stayed disabled without one. `filterReadinessForOperation` also passed the Bootstrap issue list (target platform, Platform for ..., token messages) through for this operation, and Step 5 drew the Bootstrap execution plan and run plan ("Vault password missing", "Nothing can run with this scope").
2. `resolveBootstrapExecutionOwnership` honored Install OpenShift only when no component was selected. With components, it fell through to `components` and Step 6 offered the legacy Bootstrap run, so a user preparing an installation could start a different execution.

Rules now:

* Install OpenShift Step 5 uses the installer's own requirements only: environment, cluster name, base domain, pull secret, SSH public key, installation method and the disconnected mirror checks. Vault password, AAP, Git and existing-cluster token credentials are not asked for and cannot block Continue. The Bootstrap execution plan and run plan are not shown. The recap lists what is **Not checked here** (registry reachability, certificates, mirrored content, DNS, NTP, node access); Step 6 reports them as Not checked.
* A configuration error (for example a disconnected install with no mirror mappings) blocks Continue. A check that Preflight cannot make is never a pass and never a block.
* Install OpenShift is dedicated. Saved components are excluded with a visible notice. Nothing clears or edits them.
* AutoShift hub-managed provisioning still blocks Step 5 (the Step 6 panel prepares agent files only).
* Unchanged: `listRequiredSecretGaps`, `/api/bootstrap` (including its own Vault password check), the C4 review token and focused runs, full Bootstrap, and the constant execution gate.

Tests: `tests/install-openshift-o11.test.mjs`, `e2e/focused/install-openshift-ownership.spec.mjs`.

## 8. O2: release, registry, trust and image mirroring configuration

O2 is configuration, validation and artifact generation. It does not run `oc mirror`, copy an image, read a registry, run `openshift-install` or make a network call. Install execution is still closed.

### 8.1 What the output means

| Word | Meaning |
|---|---|
| **Configuration generated** | Preflight wrote the files from your form |
| **Locally validated** | Preflight checked fields, certificates and the pull secret it holds. No network |
| **Registry verified** | Someone read the registry. Preflight never does. Always false |
| **Installation ready** | Always false. Needs mirrored content, trust accepted by the registry, reachable nodes and an installer run |

### 8.2 Supported release and architecture matrix (`src/openshiftReleaseMatrix.mjs`)

| Release | Status | Notes |
|---|---|---|
| Older than 4.18 | **Refused** with the validated list | The field rules were read for 4.18 to 5.0 only |
| 4.18, 4.19, 4.20, 4.21, 4.22, 5.0 | **Validated** | One profile each, with evidence ids (retrieved 2026-12-07 for 4.21, 4.22 and 5.0). They share one install-config shape for the fields Preflight writes: Red Hat's parameter pages for 4.21, 4.22 and 5.0 were compared with 4.20 and none of those fields changed. "Validated" means the generated files were compared with Red Hat documentation. `openshift-install` and `oc-mirror` were not run |
| Newer than 5.0, or a minor with no profile | **Unverified**, allowed with a warning | The nearest earlier profile is used. Check the install-config parameters for that release |
| 5.0.0 on `s390x` | Validated, with a **warning** | Red Hat documents a known Agent-based Installer issue on IBM Z (RHEL KVM) in 5.0.0, resolved in 5.0.1 |
| 5.0 on a non-`amd64` architecture | Validated, with a **note** | oc-mirror v2 for 5.0 deprecates `mirror.platform.architectures` in favour of `platforms`. Preflight still writes `architectures`, which is accepted. The two are mutually exclusive and `platforms` needs a registry that supports sparse manifests |
| Which release is the default, which are listed | **The release catalog**, not this table | `docs/design/openshift-release-catalog.md`. The catalog lists releases and support dates. It can never make a release validated |
| Not a release (`latest`, `abc`) | Refused | |

| Architecture | Status |
|---|---|
| `amd64` | Default. The only one run end to end in this lab |
| `arm64`, `ppc64le`, `s390x` | Accepted by the installer and by oc-mirror. Written to `install-config.yaml` (`compute` and `controlPlane`) and to the imageset. Warned: Preflight cannot tell whether the release payload supports it |
| anything else | Refused with the four valid values |

The installer version (`installer_version`, optional) is a value you declare. Preflight never runs `openshift-install`. A different minor version than the release is an error. A different patch is a warning. Empty is reported as Not checked.

### 8.3 Evidence (retrieved 2026-11-27)

Verified rules were read in the pages below. Unverified rules are Preflight choices and are listed in every manifest under `compatibility.unverified_rules`.

| Id | Source |
|---|---|
| `rh-418-abi-install`, `rh-419-abi-install`, `rh-420-abi-install` | Red Hat, Agent-based Installer, installing with customizations (4.18, 4.19, 4.20) |
| `rh-418-abi-prepare` | Red Hat 4.18, preparing to install: supported architectures, validation list |
| `rh-418-abi-params`, `rh-420-abi-params` | Red Hat, installation configuration parameters |
| `rh-418-ocmirror-v2` | Red Hat 4.18, disconnected environments, oc-mirror plugin v2 |
| `rh-418-relnotes-installer` | Red Hat 4.18 release notes (OCPBUGS-42670, OCPBUGS-45630) |
| `rh-418-custom-pki` | Red Hat 4.18, configuring a custom PKI |
| `upstream-installer-6235` | openshift/installer pull request 6235 (`imageDigestSources`) |
| `upstream-ocmirror-types` | openshift/oc-mirror `internal/pkg/api/v2alpha1` |

| Question from O1 | Answer | Status |
|---|---|---|
| `apiVIP` vs `apiVIPs` | The baremetal platform takes `apiVIPs` and `ingressVIPs` (lists). O1 wrote `apiVIP` beside `ingressVIPs`. Both are plural now | Verified |
| SNO | Single node sets `platform: none`, with no VIPs. O1 wrote `baremetal` with VIPs. Fixed. The rendezvous IP is still required | Verified |
| Empty `platform` | Written as `{}` (the YAML writer wrote a bare key, which is null). `platform.none` needs `{}` | Local fix |
| Architecture | `amd64`, `arm64`, `ppc64le`, `s390x`, one value for all pools | Verified |
| `additionalTrustBundlePolicy` | Read by the installer from 4.18 (default `Proxyonly`, `Always` allowed). Preflight writes it only when the form chooses a value (O2.1; before, a disconnected install with a bundle got `Always` automatically) | Parameter verified. Choosing `Always` for a case is a decision that is Preflight's to ask for and not to make. The value spelling is unverified |
| `imageContentSources` vs `imageDigestSources` | The Red Hat Agent-based Installer pages for 4.18 to 5.0 show `imageContentSources`, which stays the default. `imageDigestSources` is accepted by the installer (upstream), is refused together with the other, and is offered as an option with a warning | Default verified. Option unverified for the Agent-based Installer |
| Installer vs mirrored release | You may declare the installer version. Preflight compares. It does not run it | Unverified by design |

### 8.4 One imageset builder (`src/imagesetBuilder.mjs`)

Before O2 three code paths wrote an `ImageSetConfiguration`: `buildBundleImageSet` (wrote `metadata` and `storageConfig` with `skipTLS: true`), `buildOcMirrorImagesetHint` with `imagesetHintToYaml`, and the AutoShift renderer. All three call the builder now. It writes oc-mirror `v2alpha1` only (`apiVersion`, `kind`, `archiveSize`, `mirror`), checks the result with `src/imagesetSchema.mjs` and returns no YAML when the release or architecture is invalid.

* A minor version (`4.20`) is a planning value. O2 expanded it to `4.20.0` to `4.20.999`; **O2.1 removed that**: it asked oc-mirror for hundreds of releases, most of which do not exist. Section 9.1 has the replacement. An exact release or a prerelease (`4.19.0-rc.2`) stays exact.
* `architectures` is written only for a non-amd64 cluster (amd64 is the oc-mirror default).
* Catalogs, packages, channels and `defaultChannel` are kept. The AutoShift adapter feeds its operator list in unchanged.
* The preview, the bundle, the airgap handoff and the manifest checksum all use this one result.
* The Airgap companion is given `X.Y.0` for a minor, because it needs a full release. That is stated as a warning, and nothing the companion writes about the release is used (section 9.2).

### 8.5 Registry and mirror mappings (`src/registryMirrorConfig.mjs`)

Release repositories (`ocp-release`, `ocp-v4.0-art-dev`), operator catalogs (index repositories) and other content are classified. Host, port and path are kept. A mirror equal to its source is an error; a mirror on a public registry and release repositories split across registries are warnings.

| Resource | When | Written by |
|---|---|---|
| `imageContentSources` (default) or `imageDigestSources` (option) | Install time, in `install-config.yaml` | Preflight |
| `ImageDigestMirrorSet`, `ImageTagMirrorSet` | After the cluster is up | **oc-mirror writes the ones to apply** (`working-dir/cluster-resources`). Red Hat says not to change their spec fields |
| Previews under `post-install/` | Never applied | Preflight, for review. Catalog mappings preview as ITMS, content mappings as IDMS. Release repositories are install-time only |

The previews are in `post-install/`, not `manifests/`, because the installer copies `manifests/` into the install directory.

### 8.6 Trust (`src/registryTrust.mjs`)

* Certificates are parsed locally (`node:crypto`). A private key, an unreadable block, a duplicate, an expired or not-yet-valid certificate and an empty bundle are reported without echoing the text.
* A leaf certificate that does not name the registry host is an error. A CA-only bundle is **Not checked**: whether the registry certificate was issued by it needs a TLS connection.
* "Publicly trusted" stays a warning. TLS verification is never turned off in any artifact (`tls_verification: never disabled` in the manifest).

### 8.7 Staging and destination

| Stage | Where | Preflight's part |
|---|---|---|
| Staging | Connected host | Writes `imageset-config.yaml` and `TRANSFER.md` (content inventory, `oc mirror` commands, checksums). Runs nothing |
| Destination | Disconnected side | Writes `install-config.yaml`, `agent-config.yaml`. Lists what must already exist: mirrored content (Not checked), release mappings, registry trust, pull-secret entry (Configured or Missing), and the post-install resources (Pending) |

### 8.8 Artifact set and manifest

`assembleInstallArtifacts` (`src/installArtifacts.mjs`) builds everything from one validated configuration: Step 5 review, the workspace preview tabs, the bundle, the imageset, the post-install previews, `TRANSFER.md` and the airgap mapping.

```text
bundle/
  install-config.yaml      0600, holds the pull secret
  agent-config.yaml
  imageset-config.yaml
  TRANSFER.md
  FIELD_MANUAL.md
  manifest.yaml            no credentials
  manifests/               kernel arguments, copied by the installer
  post-install/            previews only, never applied
  credentials/pull-secret.json   0600
```

`manifest.yaml` keeps `apiVersion: ado.infra/v1`, `kind: OpenShiftDisconnectedInstallBundle` and `schema_version: 1`, which the infra.ado bundle validator requires, and adds `preflight_artifact_format: 2`, `formats`, `release` (version, channel, range, architecture, support), `mirror`, `trust` (counts, dates, SHA-256 fingerprints), `staging`, `destination.requires` and `compatibility`. It never holds a pull secret, key, token or certificate text.

### 8.9 Tests

`tests/openshift-install-o2.test.mjs` (matrix, install YAML, mirror, trust, imageset, artifacts, credentials, boundaries), `tests/openshift-install-o2-bundle.test.mjs` (real server: bundle equals preview, handoff equals preview), `e2e/focused/install-openshift-o2.spec.mjs` (browser). Goldens under `tests/fixtures/openshift-install/` changed in O2: `apiVIPs`, `platform: {}`, and `additionalTrustBundlePolicy: Always` for the disconnected fixture.

### 8.10 What O2 does not do

* No oc-mirror run, no registry read, no mirrored-content check, no installer run, no ISO or PXE generation. Installer execution stays closed.
* No operator selection on the Agent form. The imageset carries operators only from the AutoShift mapping.
* No HTTP-side validation that a catalog tag exists, that a channel exists or that the payload supports the architecture.
* The installer and `oc` binaries are not matched to the release (O5).

## 9. O2.1: configuration safety before O3

Three O2 choices were too confident. O2.1 changes them without redesigning O2. Nothing here runs oc-mirror, reads a registry or starts the installer.

### 9.1 Release range safety (`src/imagesetBuilder.mjs`, `resolveMirrorRelease`)

| Form | Kind | Executable imageset | What Preflight writes |
|---|---|---|---|
| `4.18.5` | exact | Yes | `minVersion` and `maxVersion` both `4.18.5` |
| `4.18.5` with **Highest release to mirror** `4.18.8` | bounded | Yes | `4.18.5` to `4.18.8` as written. More than 10 releases is a warning with the count |
| `4.18` | minor | **No** | A planning file that says `PLANNING ONLY`. No `minVersion`, no `maxVersion` |
| a bad range (`4.18.8` to `4.18.5`, two minors, a minor as the lowest, a non-release as the highest) | invalid | No | An error and no file |

* The new optional form field is `openshift_version_max` ("Highest release to mirror"). Empty means one exact release. It needs a full release in **OpenShift version** and the same minor version.
* A minor has no executable plan. The message names what is missing (a full release) and how to supply it (enter `4.18.5`, or also set the highest release). Preflight never guesses a range.
* **Saved configurations are kept, never rewritten.** A connected form that only names `4.18` still opens and validates, with a warning, a `release-plan` readiness row ("Not checked") and the planning file in place of the imageset. A disconnected form with a minor is blocked by the existing exact-release check. Export of the installation bundle is refused, because `infra.ado` requires `imageset-config.yaml` in the bundle. The manifest records `release.executable: false` and lists no staging file or oc-mirror command it did not write. An Option B (Agent plus AutoShift) form with a disconnected minor blocks the AutoShift preview for the same reason.
* AutoShift Option C takes its release from the AutoShift patch version and is unchanged.

### 9.2 Airgap companion ownership (`src/companionImageset.mjs`)

`buildImageSet` stays the only writer of the imageset. Before O2.1 the map endpoint replaced the imageset with the companion's text, so the downloaded file could name a different release, architecture, catalog or channel than the form.

1. The companion's `imageset-config.yaml` is read by a strict reader for block-style YAML. Flow collections, anchors, tags, block scalars, repeated keys and another API version make it **unreadable**, which is reported and ignored.
2. It is compared with Preflight's validated selection. A different release, architecture, catalog or channel is a **conflict**. The form's value stays, the conflict is listed.
3. What the companion adds (an operator package, an additional image) that passes name and reference checks is a **suggested addition**. A channel the form left open on purpose (AutoShift leaves the ACM channel open) is not filled in. A credential-shaped value discards the proposal.
4. Additions are merged into the validated selection and the final file is regenerated by `buildImageSet` (Agent-Based) or `renderAutoshiftImageSet` (AutoShift, itself built on the same builder). The companion's text is never the file.
5. The response carries `companionReview` (`status`, `conflicts`, `ignored`, `suggested`, `merged`, `notMerged`, `unsupportedTopLevel`, `authoritative: preflight`) and `releasePlan`. The Airgap result in the form lists them.

With no executable release, nothing is merged and the companion's release is reported as a conflict. The AutoShift Method C execution restriction and the closed installer gate (`/api/openshift-agent/run` answers 409) are unchanged.

### 9.3 Unverified compatibility defaults

| Choice | O2 | O2.1 |
|---|---|---|
| `additionalTrustBundlePolicy: Always` | Written automatically for a disconnected install with a bundle | Written only when the form chooses it. Otherwise omitted, the installer default applies, and readiness shows **Decision needed**. The old automatic value is named in the warning so a saved configuration is not a surprise |
| `imageDigestSources` | Opt-in, warned | Unchanged, and now also a `not_checked` readiness row and a manifest `mirror.unverified` entry |
| IDMS and ITMS files | "Preview" | Labelled `PREVIEW, NOT VALIDATED` in the file; manifest `post_install.validated: false`, `api_version_status: unverified` |
| Mirror repository paths | Taken as typed | `mirror-layout` is a `not_checked` readiness row and a manifest entry |
| What local checks prove | Implied | The manifest `validation` block: scope "structure and local consistency only", what it proves, and what it does not (a registry holds the content, a release payload is usable, the cluster accepts the files) |

The golden `disconnected-4.18.5.install-config.yaml` lost its `additionalTrustBundlePolicy: "Always"` line. Nothing else in it changed.

### 9.4 Tests

`tests/openshift-install-o21.test.mjs` (release resolver and builder, legacy saved forms through the real server, bounded range, bundle refusal, trust, mirror and manifest labels, the companion reader and review, and the real endpoint against a fake companion including AutoShift conflicts), the updated `tests/openshift-install-o2.test.mjs`, `tests/airgap-imageset-hardening.test.mjs`, `tests/airgap-map-endpoint-security.test.mjs`, and `e2e/focused/install-openshift-o2.spec.mjs` (the minor planning view and the bounded range).

### 9.5 Compatibility gaps that remain

* Whether `Always`, `imageDigestSources` or the preview API versions suit a particular cluster is still not checked. The form asks, and the files say so.
* The strict YAML reader is deliberately narrow. A companion that starts writing flow style gets its proposal ignored (reported), not guessed.
* Preflight does not check that a release or range exists in the update graph.
* A saved Option B disconnected form that only names a minor now blocks the AutoShift preview until a release is entered.

## 10. O3: installation readiness and handoff

O3 adds no second installer engine. `src/installHandoff.mjs` is pure (it imports only `node:crypto` and `./yamlEmit.mjs`) and assembles what already exists: the `validateAgentInstaller` result, the O1 readiness and prerequisites, the O2 artifact builders in `src/installArtifacts.mjs`, and the generated install files. `server.js` gains `buildAgentInstallHandoff` and `buildAgentHandoffBundle`; the validate and generate responses gain an additive `handoff` key; `POST /api/openshift-agent/handoff-bundle` returns the ZIP. `POST /api/openshift-agent/run` is unchanged and still answers 409.

### 10.1 Capabilities and states

Capabilities: `cluster`, `nodes`, `disconnected` (disconnected installs only), `artifacts`, `iso`, `pxe`, `bundle`, `execution`. Dependencies: `artifacts` needs `cluster`, `nodes`, `disconnected`; `iso`, `pxe` and `bundle` need `artifacts`. A dependency in `needs_configuration` or `blocked` makes the dependent `blocked` with `blockedBy`.

State from rows, worst first: any `blocked` row is `blocked`; else any `fail` is `needs_configuration`; else any `pending` is `needs_external_action`; else any `not_checked` is `not_verified`; else `ready`. `warn` and `info` rows never change a state (see 10.6 for what makes a row `blocked`). `execution` is always `blocked`. Row statuses: `blocked`, `fail`, `warn`, `pending`, `not_checked`, `pass`, `info`, `unavailable`. Artifact statuses: `generated`, `referenced`, `missing`, `pending_external`. `installationReady` is always false and `bootMediaCreated` is always false.

### 10.2 Routing and extra checks

`routeIssue` maps each validator message to a capability by pattern (node, then disconnected, else cluster). Extra checks read the raw request: a field the builder silently defaulted is a `fail`; a value equal to the form's lab example (`FORM_EXAMPLE_VALUES`, kept equal to the `App.jsx` defaults by a test) is a `warn`; machine, cluster, service and Podman networks must not overlap; the VIPs must differ from each other and from a node; the rendezvous IP must be a control plane node (a worker owner fails, all-static control planes with no owner fail, DHCP control planes are `not_checked`); disk hints must start with `/dev/`; BMC settings are format-checked and reported as information, because the Agent installer does not use them. DNS, DHCP, NTP, TCP 8090 and node power are always `not_checked`, and DNS lists the records expected.

A validator defect found on the way: a static node whose address was the rendezvous IP reported "Duplicate IP", because the validator seeded its address set with the rendezvous IP. It now seeds only the VIPs and adds the error "Rendezvous IP must not be the API or ingress VIP".

### 10.3 Bundle

Files: `HANDOFF.md`, `READINESS.md`, `handoff-manifest.yaml` (kind `OpenShiftInstallationHandoff`, with sha256 of each file, no secret), `install-artifacts-manifest.yaml`, `config/install-config.yaml` (with credentials) or `config/install-config.redacted.yaml`, `config/agent-config.yaml`, `config/openshift/*`, `mirror/*` (disconnected), `trust/additional-trust-bundle.pem` and `credentials/*` (only with `include_secrets`), and `instructions/ISO.md`, `PXE.md`, `DISCONNECTED.md`. A form that is invalid or not complete is refused with errors only. Nothing is written to the pod and no process starts. Existing export payload keys are unchanged.

### 10.4 Tests

`tests/openshift-install-o3.test.mjs`, `tests/openshift-install-o3-endpoints.test.mjs`, `e2e/focused/install-handoff.spec.mjs`.

### 10.5 What O3 does not do

It does not run `openshift-install` or `oc-mirror`, read a registry, resolve DNS, reach a BMC or node, or create an ISO or PXE file. Whether the installer binary matches the release is still declared, not verified.

### 10.6 O3.1: precedence, the readiness contract and the credentials ZIP

**Precedence.** `blocked > needs_configuration > needs_external_action > not_verified > ready`, exported as `STATE_PRECEDENCE` and `stateFromRows`. A row is `blocked` (not `fail`) when no edit of a value inside the current choice can fix it: a release older than the supported range, an architecture the installer does not accept, a topology other than `ha` or `sno`, a private key in the trust bundle. A capability also becomes `blocked` when a capability it depends on is `blocked` or `needs_configuration`; `blockedBy` lists those, and the new `ownState` is the state its own rows gave before that cascade. `execution` stays `blocked` until O5.

**Contract.** `READINESS_CONTRACT` (version `READINESS_CONTRACT_VERSION`, also in `handoff.contractVersion` and `handoff-manifest.yaml` as `readiness_contract_version`) publishes the capability ids and order, the state ids and precedence, the row statuses and artifact statuses, the structural row ids of each capability, the codes of validator messages (`issueCodes`) and one dynamic pattern (`file-manifest-*`). Rules: ids are kebab-case; an id never contains an index, a node name or message text; several nodes with the same problem share one row (`count` says how many); a message without a code is reported as `<capability>-other-issue`, and a test fails if a known validator message lands there; an id may be added, but removing or renaming one needs a new version. Labels, details and summaries are display text and are not part of the contract. The manifest lists each capability's rows as `id` and `status` only, so a program such as the O4 ACM adapter reads the model without interpreting wording. Tests: `tests/openshift-install-o31.test.mjs`.

**Credentials ZIP.**
- Credentials are a per-request choice: only the JSON boolean `true` includes them (a string, a number or a saved value does not). The UI clears the box after every download and whenever the form changes.
- The file is named `<cluster>-installation-handoff-with-credentials.zip` or `...-no-credentials.zip`, and the response carries `X-Preflight-Credentials: included|withheld`, `Cache-Control: no-store`, `Pragma: no-cache` and `X-Content-Type-Options: nosniff`.
- No checksum is recorded for a file that holds a credential (`config/install-config.yaml`, `credentials/pull-secret.json`): the handoff manifest, the artifact inventory sent to the browser, and the O2 manifest and `TRANSFER.md` inside the ZIP leave it out (`sha256_withheld: true`), because a checksum would let anyone who can guess a low-entropy secret confirm the guess. The redacted copy that a withheld ZIP ships keeps its checksum, which is accurate. The checksum that `infra.ado` verifies in the on-disk bundle written by Prepare, and the one in the Step 6 preview manifest, are unchanged (`withholdInstallConfigChecksum` is off by default).
- `HANDOFF.md` opens with a banner when credentials are included; the UI shows a warning while the box is ticked and a notice after the download.
- Nothing is kept: no file, no cache, no log line. An unexpected exception returns fixed text, never its own message (a JSON parse error quotes its input), and a body that is not JSON gets the existing fixed answer. Tests: `tests/openshift-install-o31-endpoints.test.mjs` look for the credentials in the server's home, install and bundle directories and in the server log.
- Preflight cannot protect the ZIP after it is downloaded. The banner and the UI say so.

