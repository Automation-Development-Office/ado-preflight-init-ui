# AutoShift v2 in Install OpenShift: discovery report

Status: milestone 1 (discovery and Installation Method UI). No generation, publishing,
mirroring or execution exists yet. Nothing here changes `infra.ado`.

Upstream checked: <https://github.com/auto-shift/autoshiftv2> at commit `afa72330`
(2026-11-25). `https://auto-shift.github.io/` returned 404, so the repository's `docs/`
folder is the evidence.

## 1. What AutoShift v2 is

AutoShift is Day 2 configuration for OpenShift. It runs ACM policies through OpenShift GitOps
on a hub and its managed clusters (`AGENTS.md`, `docs/architecture.md`). It is not an
installer. Its one installation feature, cluster-install, provisions a cluster from a hub that
is already running AutoShift.

### Verified provisioning methods (`docs/cluster-install.md`)

| Platform | `clusterInstall.platform` | Mechanism | Policy |
|---|---|---|---|
| Bare metal | `baremetal` (default) | ACM Assisted Installer + SiteConfig operator. The hub reaches each node by its BMC (Redfish virtual media) | `policy-cluster-install-siteconfig` |
| AWS | `aws` | Hive `ClusterDeployment`, installer-provisioned | `policy-cluster-install-aws` |
| vSphere | `vmware` | Hive `ClusterDeployment`, installer-provisioned | `policy-cluster-install-vmware` |

Shared policies run first: `policy-cluster-install-prereqs`, `policy-cluster-install-secrets`.
Hub prerequisites: clusterset labels `cluster-install: 'true'` and
`acm-enable-provisioning: 'true'`, and source Secrets already in a namespace such as
`cluster-install-secrets`. A hub needs OpenShift 4.20 or later with GitOps
(`docs/quickstart.md`).

### Delivery (`docs/quickstart.md`, `docs/releases.md`, `autoshift/values/global.yaml`)

- **Git mode.** `autoshiftGitRepo` and `autoshiftGitBranchTag`. Argo CD renders the policies,
  through the PolicyGenerator plugin.
- **OCI mode.** `autoshiftOciRepo` (for example `oci://quay.io/autoshift/policies`) plus a
  pinned `autoshiftOciVersion`. Prerendered Helm charts, no plugin.
- **External values repository** (`docs/external-values-repo.md`). Recommended for production.
  A multi-source Argo CD Application takes values from your repo and charts from AutoShift.
- Bootstrap order matters. Install ACM first, then OpenShift GitOps (`docs/quickstart.md`).

### Values schema (not interchangeable with install-config or agent-config)

Values files are `global.yaml`, `clustersets/<set>.yaml` and `clusters/<cluster>.yaml`, deep
merged by Helm. Per-cluster provisioning lives under `clusters.<name>.config`:

```text
networking:      clusterNetwork, machineNetwork, serviceNetwork, interfaces, routes, dns
hosts:           <short-name>: role, bmcIP, bmcPrefix, bootMACAddress, primaryMac,
                 rootDeviceHints, interfaces[], networking
disconnected:    mirrorRegistry{host, path, releaseImage, ca|caRef, mirrors[], tagMirrors[]},
                 useIDMS, disableDefaultCatalogs, catalogs[], releaseSignatures[]
clusterInstall:  createCluster, platform, baseDomain, openshiftVersion (x.y.z), cpuArch,
                 controlPlaneAgents, workerAgents, apiVip, ingressVip, pullSecretRef,
                 bmcCredentialRef, secretSourceNamespace, sshPublicKey|sshPublicKeyRef, ntpSources
```

Differences from the Agent-Based Installer that stop a straight copy:

- Secrets are **references** to Secrets or ConfigMaps on the hub, not inline values.
- OpenShift version must be the full `x.y.z`, or a `clusterImageSet`.
- Bare metal needs a BMC address per host. The Agent-Based form has no such field.
- Mirrors are `mirror` paths under `mirrorRegistry.host`, not full image references.
- Labels are written into values files only. Never put `autoshift.io/*` on a ManagedCluster
  by hand (`AGENTS.md`).

### Disconnected (`docs/disconnected.md`, `docs/releases.md`)

- AutoShift configures clusters to use a mirror you provide. It does not mirror.
- `scripts/generate-imageset-config.sh <values files>` writes an `ImageSetConfiguration` for
  `oc mirror --v2`. `make generate-imageset` writes the full release set. Both set
  `graph: true`.
- `scripts/oc-mirror-to-values.sh` prints `releaseSignatures` and mirror entries from
  oc-mirror's output.
- Bootstrapping AutoShift offline needs a hand-made `CatalogSource` and mirror sets before the
  two bootstrap charts, and charts from an internal Git server or from OCI copied to the mirror.
- Bare metal disconnected also needs RHCOS ISOs hosted where the hub can reach them
  (`config.acm.provisioning.osImages`).

### Not supported by upstream (or not documented)

| Wanted | Finding |
|---|---|
| Enroll a cluster that was installed elsewhere | No AutoShift mechanism or doc. Policies act on `ManagedCluster`s, so the cluster must first be imported into ACM (ACM-native, not AutoShift). `config.clusterSet` can then assign it |
| Install through the Agent-Based Installer from AutoShift | Not a method. AutoShift installs bare metal through Assisted Installer and SiteConfig, not agent ISOs |
| Provision from a hub that does not run AutoShift | The cluster-install policies live in AutoShift. A hub needs it first |

## 2. What Preflight already has

All paths are in `ado-preflight-redesign`. Line numbers are as of this milestone.

| Area | Where | Notes |
|---|---|---|
| Install OpenShift form | `src/App.jsx` `renderAgentInstallerConfig` (workspace) | Target and Configure stages. State is `data.openshift.agent_installer` |
| Defaults | `agentInstallerDefaults` in `App.jsx`, `normalizeAgentInstaller` in `server.js` | Server keeps unknown keys, so new fields survive save and import |
| Shared platform values | `data.openshift.api_host`, `.token`, `.apps_domain` | Install OpenShift shows none of them today. Hub inheritance reads these |
| Git | `data.aap.git_url`, `data.git.*` (Step 2) | Install OpenShift collects none. Values repo inherits `aap.git_url` |
| Agent endpoints | `server.js` `/api/openshift-agent/{validate,generate,download,run,export-bundle}` | Validation and YAML generation are in `server.js` |
| Airgap handoff | `server.js` `POST /api/airgap-architect/map`, `mapPreflightAgentToArchitectState` | Posts to `${AIRGAP_ARCHITECT_URL}/api/generate`. **No UI caller today** |
| Companion | `../ado-airgap-architect` (`lib/generate.js`) | Writes `imageset-config.yaml` and `FIELD_MANUAL.md`. Supports `operators.selected`. `additionalImages` is always empty |
| Mirroring | none | `oc mirror` appears only as text in generated files. Nothing runs it |
| Disconnected | `agent_installer.disconnected_registry` (imageContentSources), `data.deployment_mode` (Step 1) | `deployment_mode` is not read by the installer |
| ACM and GitOps | `component_config.acm` (observability only), `component_config.gitops` (hostname, storage) | Nothing registers a hub or a clusterset |
| Review (Step 5) | `src/quickOperationRecap.mjs` `buildOperationRecap` | Shallow checks. Does not call the server validator |
| Execution (Step 6) | `POST /api/bootstrap`, label from `bootstrapExecutionOwnership.mjs` | Install OpenShift does not call `/api/openshift-agent/run`. That endpoint has no live UI path |
| Assistant docs | `docs/preflight-user-guide/*.md`, `npm run docs:sync` | Every registry `doc` needs a matching `help-id` marker |

### Discrepancies found

1. `CHANGELOG.md` mentions "Map to Airgap Architect" buttons. `App.jsx` has no call to
   `/api/airgap-architect/map`. The handoff is server-side only.
2. The mirror-source parser in the airgap mapping expects `source:`/`mirrors:` keywords, but
   the form's `disconnected_registry` format is `source: mirror` per line. A form value in the
   documented format yields empty `mirroring.sources`.
3. The mapping drops DNS servers, labels, taints, kernel arguments, and any registry
   credential, FQDN or operator list.
4. Step 1 already has a Connected or Disconnected radio (`deployment_mode`). The new
   Disconnected checkbox is separate, as requested. The two can disagree. Decide in a later
   milestone whether Step 1 should seed the checkbox.
5. `docs/preflight-user-guide/install-openshift.md` described the retired four-stage layout.

## 3. Decisions in this milestone

- **State.** New keys under `openshift.agent_installer`: `install_method`
  (`agent` | `agent_autoshift` | `autoshift`, absent means `agent`), `disconnected` (boolean) and
  an `autoshift` object. Per node: `bmcIP`. Existing configs are valid unchanged.
- **One form.** The Agent-Based fields stay. AutoShift fields appear only when needed.
- **Inheritance.** The ACM hub defaults to Platform Configuration `openshift.api_host` and its
  token. A local value overrides it. If Platform Configuration has no host, the field is
  required locally. The values repository defaults to Step 2's Project Git Source URL.
- **Honest capability.** AutoShift supports bare metal, AWS and vSphere. This form enables bare
  metal only, because only its fields are collected. AWS and vSphere are listed as "not
  available yet".
- **Method B is not automatic enrollment.** The form says the cluster must be imported into
  ACM first, and that this step is not automated.
- **Review.** Method C is blocked at Step 5 ("records the settings only"). Method B passes
  through and states that enrollment does not run. No path says installed, mirrored or managed.
- **Secrets.** The AutoShift section holds names and URLs only. Repository URLs with a
  username and password are refused. Pull secret and BMC credentials are Secret **names** on
  the hub.

## 4. Gaps and open questions for the next milestones

1. **Hub validation.** There is no check that the hub runs 4.20+ with ACM, GitOps and the
   `cluster-install` labels. Needs a read-only connection test.
2. **Execution of enrollment (B).** Requires an ACM import step. Needs a decision on the
   mechanism (ManagedCluster plus auto-import Secret, or klusterlet manifests) and approval.
3. **Execution of provisioning (C).** Needs publishing values to Git, then reading hub status
   (`ClusterInstance`, `AgentClusterInstall`). Not in `infra.ado` today. Needs approval.
4. **Airgap Architect for AutoShift.** The companion has no operator list for ACM, GitOps or
   AutoShift charts. Options: send `operators.selected` plus AutoShift's own
   `generate-imageset-config.sh` output, or add AutoShift awareness to the companion.
5. **Mirroring.** Nothing runs `oc mirror`. "Mirrored" and "Ready to install" cannot be shown
   until something verifies registry contents.
6. **AWS and vSphere.** Need credential Secret names, region, networks, datastore and so on.
7. **Per-cluster values file.** Generation must map form fields to the values schema above,
   not copy `install-config.yaml`. Needs a reviewed field map.
8. **Version.** AutoShift needs `x.y.z`. The form collects `x.y`. This milestone adds a
   conditional `OpenShift version (x.y.z)` field for method C.
9. **Preflight JSON and CLI parity.** Any bootstrap-side behavior must live in `infra.ado`.
   That repository is out of scope until approved.

## 5. Milestone 2: values generation and Airgap mapping

Decisions accepted before this milestone: the values repository is separate by default (Step 2 Git is an explicit option); Option C stays visible and blocked at Step 5; Airgap uses the existing companion with no second mirroring engine; Option B enrollment will use ACM `ManagedCluster` import later, with its own review. This milestone generates text only.

### 5.1 Pinned upstream

Schema and generator facts come from `auto-shift/autoshiftv2` commit `afa72330a2d9e09cc51dbd2ebed96345e0f863bc` (reviewed 2026-11-25). The key lists in `src/autoshiftSchema.mjs` are copied from `_validate-cluster-install.tpl` and `_validate-disconnected.tpl`. `tests/autoshift-values.test.mjs` re-reads the template when a checkout exists at `AUTOSHIFT_SRC` or `/tmp/autoshift-src/autoshiftv2`, and skips otherwise. Moving the pin means re-reading those templates and `scripts/generate-imageset-config.sh`.

### 5.2 What is generated

| File | Method | Notes |
|---|---|---|
| `global.yaml` | B, C | `gitopsNamespace`, `policyGenerator`, `excludePolicies` |
| `clusters/<name>.yaml` | B | `clusterSet`, `versionTag`, `disconnected`, labels |
| `clusters/<name>.yaml` | C | B plus `networking`, `hosts`, `clusterInstall` with `createCluster: 'false'` |
| `reference/autoshift-application.reference.yaml` | B, C | Multi-source Argo CD Application (`ref: siteValues`). Reference only |
| `README.md` | B, C | Hub Secret and ConfigMap names to create, what was not done |

Upstream only validates `clusterInstall` when `createCluster == 'true'`, so the generated file is inert. `workerAgents` is written explicitly because the template defaults to 0. Pull secret, BMC credentials and trust bundle are never written; a CA is referenced by a hub ConfigMap name (`mirror_ca_ref_name`).

### 5.3 What the form cannot express (reported, not guessed)

Bonded or mixed static/DHCP interfaces, differing interface names or gateways across nodes, hostnames that are not short names, more than one mirror host, proxy, kernel arguments, boot artifacts URL, node labels and taints, extra mirrors per source, and `disconnected.catalogs` (the form does not know the mirror layout).

### 5.4 Airgap mapping and the companion

`scripts/generate-imageset-config.sh` needs `oc`, `jq`, `yq` and registry access, so Preflight cannot run it. `src/airgapAutoshift.mjs` mirrors its documented rules: operators from the `<op>-subscription-name` labels, catalog index per source, AutoShift OCI charts in `additionalImages`, and the `known-dependencies` and `known-additional-images` tables.

Companion gaps (the companion repository is not changed; Preflight works around them):

- `additionalImages` is always `[]`. Preflight replaces that single list after the companion returns, and warns when it cannot.
- Bare operator names carry no channel. Preflight sends `operators.selected` catalog objects with channels.
- No dependency resolution. Only the two known dependencies are added.
- No `tagMirrors` or ITMS.
- A source with no mirror is dropped. AutoShift treats it as the same path on the mirror host.

Not enumerated, and reported in the preview: operators that a profile or custom values file enables, dependencies declared inside live catalogs, and the per-policy OCI charts. The preview gives the upstream generator command for those.

### 5.5 Mirror parser defect

Two parsers read `disconnected_registry`. The install-config one cut a mirror at its second colon (`registry.example.com:5000/ocp4/x` became `registry.example.com`), and the Airgap one matched only `source:` and `mirrors:` keywords, so the documented `source: mirror` line produced no mapping. `src/imageContentSources.mjs` is now the only parser.

### 5.6 Connected / Disconnected

Step 1 is the initial value. `agent_installer.disconnected` is an explicit override that always wins and is deleted by "Use Step 1". Absent means follow Step 1. The wizard always stores `deployment_mode`; a bare source with none counts as connected.

### 5.7 Open for the next milestone

- Option B enrollment through ACM `ManagedCluster` import (auto-import Secret). Needs hub credentials, idempotency and an approved place in `infra.ado`.
- Option C execution: publish values, set `createCluster` and watch `ClusterInstance` status.
- Publishing values to the chosen repository, including the Step 2 folder case.
- Mirrored and Ready: something has to read the registry. Nothing does.
- Policy convergence. The values render (5.8), but the PolicyGenerator policies use ACM hub templates that only evaluate on a hub, so nothing here shows they converge.

## 5.8 Milestone 2.5: hardening and compatibility

Source changes only. `infra.ado`, the Bootstrap engine, AAP, OpenShift and ACM are untouched, nothing was installed, mirrored or pushed, and the existing Agent-Based Installer flow is unchanged.

### SSH public key in run logs

`ssh_public_key` was printed in the run log with the rest of the preflight JSON. It is not a private credential, but it has no place in operational logs. `log-redact.js` now masks it in both views (structured and text) and masks any OpenSSH public key line wherever it appears. The preflight JSON on disk, the generated installer configuration and the AutoShift values keep using it. While there, a second pass now runs over the whole log view, so a username and password inside a URL or a registry reference, a private key block and a trust bundle are masked even when pasted into a field with an innocent name. Tests: `tests/log-redact-ssh.test.mjs`.

### Helm render of the generated values

`scripts/validate-autoshift-render.mjs` (`npm run check:autoshift-render`) renders the generated files with `helm template` against a local checkout of the pinned revision (`afa72330`, `AUTOSHIFT_CHECKOUT`, default `/tmp/autoshift-src/autoshiftv2`). It uses the same value files in the same order as the reference Application, then renders the two child charts (`cluster-config-maps`, `cluster-labels`) with the `valuesObject` the Application carries, and compares the rendered ConfigMaps with the generated values. It never installs, never runs `helm dependency update` and never contacts a cluster, registry or Git. The top-level chart and the two child charts declare no dependencies.

| Case | Result |
|---|---|
| Option B connected and disconnected | Renders. `managed-cluster-config.<cluster>` equals the generated `config`. Labels arrive under the `autoshift.io/` prefix. |
| Option C connected and disconnected | Renders. Same equality, including `clusterInstall`. |
| Option C with `createCluster: 'true'` | Renders. The upstream cluster-install validators run only in this case, and they accept the generated values. |
| Negative control (adds `clusterInstall.bogusKey`) | Rejected by the upstream validator, naming `bogusKey`. This proves the validator is live and the pass above is meaningful. |

No generated key, nesting, type or value had to change to render, and no schema mapping was invented. A failure is reported with its stage and the exact upstream message, classified as generated values, upstream dependency or tooling (`classifyFailure`).

What the render does not prove: the PolicyGenerator policies (`cluster-install`, `disconnected-mirror`) use ACM hub templates and cannot be rendered offline. The values reach the ConfigMaps; whether the policies converge is not shown.

Two findings from the render, both now surfaced in generation instead of left to be discovered:

1. **A profile only applies to a cluster whose ClusterSet names it.** Each shipped profile file defines one clusterset named after the profile (`managed-disconnected.yaml` defines `managed-disconnected`), and the cluster inherits it through its own `clusterSet`. The M2 defaults paired profile `managed-disconnected` with ClusterSet `managed`, so the cluster inherited nothing from the profile. Step 5 now warns when they differ. Defaults are not changed.
2. **The `managed-disconnected` profile carries example values for a site called site1**: mirror host `registry.site1.example.com:8443`, CA ConfigMap `site1-mirror-ca`, labels `openshift-version` 4.22.18 and `openshift-upgrade-channel` stable-4.22, operator catalog tag `v4.22`, placeholder release signatures. AutoShift merges the cluster, then its clusterset, then the global config (`policy-rendered-config-maps.yaml`), so a key the cluster file sets wins and a key it does not set falls through to the profile. When the cluster inherits that profile, generation lists this under "Not carried over". The earlier advice to "take the catalogs from the profile" was wrong and was replaced.

### ImageSetConfiguration

`src/imagesetSchema.mjs` checks the generated document against the oc-mirror v2alpha1 types, copied from `openshift/oc-mirror` `main` at `8e70d5e7a064c6da25fdc0d8194f56ee24e71a08` (`internal/pkg/api/v2alpha1`: `type_config.go`, `type_config_include.go`, `type_platform.go`, `register.go`). oc-mirror was not run and no image was fetched. The check proves field names and value types, not that a package, channel or image exists.

Defects found and fixed in `src/airgapAutoshift.mjs`:

| Defect | Fix |
|---|---|
| `X.Y` produced `X.Y.0` to `X.Y.0` | Upstream rule: `X.Y` mirrors `X.Y.0` to `X.Y.999`; `X.Y.Z` is exact. |
| `metadata: {name}` in the document | oc-mirror v2alpha1 defines only `apiVersion` and `kind` (`TypeMeta`). Removed. The name moved to a header comment. |
| No MCE channel, no `defaultChannel` | `multicluster-engine` channel derived from the ACM channel with the upstream `get_acm_mce_channels` rule (`release-2.M` gives `stable-2.M-5` below 2.17, else `stable-2.M`). `defaultChannel` is the first channel, as upstream writes it. `archiveSize: 4` and `helm: {}` added. |
| `vault` chart component ignored | `vault: 'true'` adds the two images in `known-additional-images.json`. |
| No indication of what was verified | Every artifact, image and gap carries a status (below). |

The Agent-Based Installer imageset hint in `server.js` (`buildOcMirrorImagesetHint`) wrote the same `metadata`. Milestone 2.6 removed it (section 5.9). O2 then removed the three separate generators: the document is built by `src/imagesetBuilder.mjs` for the Agent-Based hint, the installation bundle, the Step 6 preview and this AutoShift mapping. `buildImageSetDocument` in `src/airgapAutoshift.mjs` is now an adapter that passes its operators and release to the builder. The generated YAML is the same as before for AutoShift, and gains `architectures` for a non-amd64 cluster. See `docs/design/openshift-install-contract.md` section 8.

**ACM release.** Preflight never writes an ACM release. The channel comes only from the `acm-channel` label you enter. Without it ACM is reported incomplete and no MCE channel is derived. With it, a warning says the channel must match the ACM version on the hub, which Preflight has not read. The pinned AutoShift revision records ACM 2.17 (`versions.yaml`, `acm-channel: release-2.17` in its hub files). A different channel gets a second warning naming that, and is kept as typed. The earlier `release-2.14` was only a test fixture and a value in upstream's reference documentation; it was never emitted by default.

**Confirmed, inferred, incomplete.**

| Status | Meaning | Examples |
|---|---|---|
| Confirmed | Typed by you, or listed verbatim in a pinned upstream data file | Operator and channel from your labels, `known-additional-images.json` entries, an exact `X.Y.Z` |
| Inferred | Computed with an upstream rule, not checked against a catalog, registry or the hub | Catalog index tag `v<minor>`, the MCE channel, an `X.Y` range, OCI chart names |
| Incomplete | Needed, and Preflight cannot determine it | Channels left to the catalog default, other catalog dependencies, per-policy charts, CloudNativePG default images, operators a profile enables, catalog verification |

### Security validation

`src/secretGuard.mjs` holds one detector (`scanForSecrets`) and one message scrubber (`scrubMessage`). `tests/autoshift-artifact-security.test.mjs` puts canary secrets (private key, certificate, pull secret, Git, GitLab and OpenShift tokens, a JWT, URL and registry credentials, a BMC password, an opaque blob) into every field a person could paste one into, runs every generator, and fails if a canary appears in any file, preview, error, warning, note, recap line or imageset.

Defects found and fixed:

- Validation messages quoted what was typed (mirror lines, label names, host and interface names). They are now scrubbed, and a message never prints a value that looks secret.
- A reference-name field (BMC credential reference, pull secret reference, namespaces, Mirror CA) accepted any text and wrote it into a file as a name. They now must have the shape of a Kubernetes name, and the error does not show the value.
- Operator, channel and catalog names from Labels now must be valid names before they reach the imageset.
- The Airgap mapping echoed a Git URL with credentials as an artifact name, and the values result carried the repository URL. Both are withheld, and the mapping refuses to return any content that contains a secret.
- The Step 5 recap quoted fields such as cluster name, base domain and URLs without scrubbing.

Not changed, and for you to decide: a repository path that is syntactically valid cannot be told from a token, so an opaque blob used as a mirror path component is accepted. The Airgap mapping endpoint returned the installer configuration and echoed a posted pull secret; Milestone 2.6 closed that (section 5.9).

### Test failure baseline

17 tests fail today, none from AutoShift work. `tests/baseline/known-failures.json` records each by identity (`<file>::<name>`) with its cause, `docs/testing/test-failure-baseline.md` explains it, and `npm run test:baseline` compares a run by identity, so one failure fixed and another introduced is not hidden by an unchanged count.

### Open for Milestone 3

See section 5.9, "Open for Milestone 3A and 3B".

## 5.9 Milestone 2.6: security and hub discovery

Source only. No `infra.ado` change, no Bootstrap change, no cluster contact other than the read-only check a person starts, no enrollment.

### Airgap mapping response allowlist

`POST /api/airgap-architect/map` now builds its response from named fields (`src/airgapMapResponse.mjs`). It returns: `valid`, `errors`, `warnings`, `mode`, `role`, `companion` and `architectUrl` (origin only), an `architect` summary, `imagesetHint`, `imagesetConfigYaml`, `fieldManual`, `autoshiftAirgap`, `installerPieces` (only `imageset-config.yaml` and `FIELD_MANUAL.md`), `remote` (status and file names), `remoteDiffSummary` and `withheld`. It no longer returns `architectState`, `installConfig`, `agentConfig`, `additionalManifests` or the companion's file bodies.

| Material | Mapping response | Logs | Authorized installer artifacts |
|---|---|---|---|
| Pull secret | never | never | yes (`/api/openshift-agent/generate`) |
| Additional trust bundle | never | never | yes |
| SSH public key | never | never (redacted) | yes |
| Private key, token, password | never | never | not applicable |

Three layers: only named fields are copied; every message and file is scrubbed and a file that still holds a credential is withheld whole; every sensitive value the caller submitted is swept from the response, and the response is refused if one survives. The companion is sent a state with an empty pull secret placeholder, no SSH key and no trust bundle: it copies them into an `install-config.yaml` that Preflight discards. The Agent-Based workflow and the installer artifact generator are not changed. `tests/airgap-map-endpoint-security.test.mjs` starts the real server on a free port (never 8080 or 8099) and posts canary values straight to the endpoint with no companion, a working companion, a companion with a URL carrying credentials, a failing companion and an unreachable one.

Found on the way: Express's default JSON error page quoted about ten characters of a malformed body and a stack trace. All endpoints now answer `The request body is not valid JSON.` with status 400.

### Read-only hub discovery

`POST /api/openshift/hub-discovery` (`src/hubDiscovery.mjs`) uses the effective OpenShift connection: the AutoShift hub override host when set, else the Platform Configuration host, with the Platform Configuration token and TLS setting. A token is never sent to a host other than the Platform Configuration host. It makes GET requests only, creates and changes nothing, and does not keep the token.

It reads: ClusterVersion; the ACM and OpenShift GitOps Subscriptions and their ClusterServiceVersions (channel, installed version); the MultiClusterHub; the `acm-cli-downloads` Deployment; the Argo CD instance; ApplicationSets (is AutoShift deployed); ManagedClusterSets; ManagedClusters; and, for the target cluster name, whether it already exists and its ClusterSet label.

Each read ends in one of: ok, absent (404), denied (401, 403, rejected token), unreachable. Each item is pass, fail, unknown or info. The overall result is `ready`, `not_ready`, `incomplete`, `permission_denied` or `unreachable`. A verified failure outranks unknown. Unknown is never ready. The ACM channel and the GitOps channel you typed are compared with what the hub reports. Facts come from the pinned AutoShift revision: hub OpenShift at least 4.20, package `advanced-cluster-management`, package `openshift-gitops-operator`, `acm-cli-downloads` gating the GitOps install.

The Install OpenShift form shows it as **Check hub** (read only, started by a button, never on render).

### Profile and ClusterSet

A cluster inherits a profile only when its ClusterSet names it. Choosing a shipped profile now sets the ClusterSet to the same name. A ClusterSet you typed is kept, and clearing it hands it back to the profile. Saved values are not rewritten on load.

The `managed-disconnected` profile carries site1 values (mirror host, CA ConfigMap, mirrors, tag mirrors, catalogs, release signatures, version labels). The `managed` and `sbx` profiles carry `openshift-version: '4.22.18'`. The table is in `src/autoshiftProfileDefaults.mjs` and a test compares it with the pinned files. If the cluster would inherit site infrastructure the generated values do not set, Step 5 and generation block. A checkbox, **I replaced or reviewed the profile's example values**, turns the block into a warning and is recorded as a person's statement, not as a check. A version label inherited from `managed` or `sbx` is a warning. The upstream chart and profiles are not rewritten. Catalogs, tag mirrors and release signatures are never written by Preflight, so a cluster in `managed-disconnected` always needs the checkbox or the `custom` profile.

### Agent-Based imageset

`metadata` is removed from the local Agent-Based imageset hint, and from companion output (`stripUnsupportedImageSetMetadata`). The v2alpha1 supported paths are kept. The companion's `storageConfig` (an oc-mirror v1 field) is reported as a warning, not removed. Catalog and policy dependency provenance warnings are unchanged: Preflight still does not claim complete mirroring.

### Enrollment design

`docs/design/acm-enrollment-option-b.md`. Design only.

### Open for Milestone 3A and 3B

- 3A, ACM enrollment through unified Bootstrap, with explicit approval, a preview and a verification step. Requires the design in `acm-enrollment-option-b.md` to be accepted, including who owns the credentials.
- 3B, AutoShift provisioning, only after BMC credentials, Secret references, hub prerequisites and the actual provisioning resources are validated.
- Before either: decide which resources AutoShift owns (everything under the `autoshift-policies` ApplicationSet and its policies reconciles continuously) and which stay with ADO and Ansible. See the ownership table in the enrollment design.
- The catalogs are not read. A read-only check would turn many inferred and incomplete items into confirmed ones.
- Per-policy OCI charts and profile-enabled operators need the upstream generator run on the revision you deploy.

## 5.10 Milestone 3A, Phase 1: ACM enrollment planning

Planning, read-only checks and simulation for Option B only. Nothing is enrolled, and `infra.ado` is not changed. The mechanisms (auto-import Secret and its two credential forms, the generated `<cluster>-import` Secret for manual import, the ManagedCluster conditions, version behavior), what could not be verified, the prerequisite table, the plan schema with examples, the simulation and the Phase 2 requirements are in `docs/design/acm-enrollment-option-b.md`. Ownership is decided: ADO owns ACM and OpenShift GitOps; AutoShift owns its Applications, policies, placements and cluster configuration after enrollment. Option C remains blocked.
