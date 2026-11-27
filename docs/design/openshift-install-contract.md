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
| Older than 4.18 | **Refused** with the supported range | The field rules were read for 4.18 to 4.20 only |
| 4.18, 4.19, 4.20 | **Supported** | One profile each, with evidence ids. The three share one install-config shape for the fields Preflight writes |
| Newer than 4.20 | **Unverified**, allowed with a warning | The 4.20 field set is used. Check the install-config parameters for that release |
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
| `additionalTrustBundlePolicy` | Read by the installer from 4.18 (default `Proxyonly`, `Always` allowed). Preflight writes `Always` for a disconnected install with a bundle and nothing for a connected one, unless you choose | Parameter verified. The `Always` default is a Preflight choice (unverified) and is warned. The value spelling is unverified |
| `imageContentSources` vs `imageDigestSources` | The Red Hat Agent-based Installer pages for 4.18 to 4.20 show `imageContentSources`, which stays the default. `imageDigestSources` is accepted by the installer (upstream), is refused together with the other, and is offered as an option with a warning | Default verified. Option unverified for the Agent-based Installer |
| Installer vs mirrored release | You may declare the installer version. Preflight compares. It does not run it | Unverified by design |

### 8.4 One imageset builder (`src/imagesetBuilder.mjs`)

Before O2 three code paths wrote an `ImageSetConfiguration`: `buildBundleImageSet` (wrote `metadata` and `storageConfig` with `skipTLS: true`), `buildOcMirrorImagesetHint` with `imagesetHintToYaml`, and the AutoShift renderer. All three call the builder now. It writes oc-mirror `v2alpha1` only (`apiVersion`, `kind`, `archiveSize`, `mirror`), checks the result with `src/imagesetSchema.mjs` and returns no YAML when the release or architecture is invalid.

* A minor version (`4.20`) stays a range (`4.20.0` to `4.20.999`) with a warning that it is a very large mirror. It is never turned into `4.20.0`. An exact release or a prerelease (`4.19.0-rc.2`) stays exact.
* `architectures` is written only for a non-amd64 cluster (amd64 is the oc-mirror default).
* Catalogs, packages, channels and `defaultChannel` are kept. The AutoShift adapter feeds its operator list in unchanged.
* The preview, the bundle, the airgap handoff and the manifest checksum all use this one result.
* The Airgap companion is given `X.Y.0` for a minor, because it needs a full release. That is stated as a warning.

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

