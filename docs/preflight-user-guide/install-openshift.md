---
keywords: install openshift, agent installer, iso, pxe, install-config, disconnected, agent based, autoshift, gitops, installation method, air-gapped
---

# Install OpenShift

Sidebar **INSTALL → Install OpenShift**. Two stages in the workspace (Cluster, then Nodes), then Step 5 Review & Validate and Step 6. Isolated Quick Action draft until Apply to Wizard.

**Preflight prepares and checks installation files here. It does not start the installer or boot machines, and Bootstrap does not install OpenShift.** See [Who installs what](#who-installs-what).

## Install OpenShift workspace
<!-- help-id: qa.install_openshift -->

### What is it?
Agent-based OpenShift install-config builder. It prepares and checks the files the Agent-Based Installer needs, for the **current preflight pod**.

### What does it do?
Edits `openshift.agent_installer` and related fields, and offers these operations (Nodes stage, and again in Step 6). Every one runs on the server, uses `/api/openshift-agent/*`, and starts nothing:

| Operation | What it does |
|---|---|
| **Validate** | Checks the form. A disconnected install also checks the mirror configuration (below). Shows a tiered readiness report |
| **Generate and preview** | Builds `install-config.yaml` and `agent-config.yaml` in memory and shows them. The pull secret, SSH key, trust bundle and proxy credentials are withheld from the preview |
| **Download sanitized files** | A ZIP with hostnames, addresses, MACs, secrets and certificates replaced by placeholders. For review and support, not for installing |
| **Prepare installation bundle** | Writes the real files, an `imageset-config.yaml` and a field manual to a bundle directory in this pod. `install-config.yaml` and `credentials/` hold the pull secret and are readable by the owner only |
| **Start installation** | Not available yet (shown disabled, with the reason) |
| **Monitor installation** | Not available yet (shown disabled, with the reason) |

Validate, Generate, Download and Prepare never run `openshift-install`, never write the install directory and never call Bootstrap. `POST /api/openshift-agent/run` answers `409 agent-install-execution-not-enabled` until a later phase enables it.

### When should I use it?### When should I use it?
Greenfield agent installs. Day-2 cluster options belong in **Configure OpenShift**.

### What happens when I click Apply to Wizard?
Shows a field diff. Does not silently change Install OpenShift flags or platform checkboxes.

### UI-only / deferred
Starting the installer, ISO and PXE generation from the UI, and monitoring are not available in this phase. They need a version-matched `openshift-install`, a job record that survives a restart, and storage for boot images. Direct “install finished” claims are refused by the outcome helpers in `openshiftInstallerFlow.mjs`.

## Who installs what

Three different things are called "installing OpenShift". They are not the same and they do not share a button.

| | What it is | Who runs it | In Preflight today |
|---|---|---|---|
| **Day 1: agent installation** | The Agent-Based Installer (`openshift-install agent create ...`) turns `install-config.yaml` and `agent-config.yaml` into boot media and installs the cluster | `openshift-install` in the preflight pod, or you | Prepare and check the files. Starting it is not available yet |
| **Day 2: AutoShift configuration (Method B)** | After the cluster exists and is imported into ACM, AutoShift configures it with ACM policies and GitOps | ACM and OpenShift GitOps on the hub | Generates values and a plan. Nothing runs |
| **Hub-managed provisioning (Method C)** | The hub provisions the cluster with the Assisted Installer, BMC and SiteConfig | The ACM hub | Blocked at Step 5 |

**ADO Bootstrap is none of these.** Bootstrap generates and applies AAP and component configuration (Controller objects, playbooks, vars). No role in `infra.ado` reads the Install OpenShift flag, so a Bootstrap run never installed OpenShift. Before this change the Step 6 button said "Run OpenShift Install" and started Bootstrap; Step 6 for Install OpenShift now shows the operations above instead, and the Bootstrap console is not shown for it. If you also have Components & Profiles work saved, Install OpenShift still does not run it and does not change it: Step 5 and Step 6 say so. Step 5 asks only for the installer settings, not for a Vault password or a target platform. To run Bootstrap for the saved components, choose **Switch to full Bootstrap**; that is a separate operation.

## Disconnected validation

With **Disconnected** ticked, every installer request carries that choice and the server validates the configuration. These are checks of what you entered. None of them contacts a registry or your network.

| Check | Fails when |
|---|---|
| Mirror mappings | There are none, or a line is malformed |
| Release repositories | `quay.io/openshift-release-dev/ocp-release` or `quay.io/openshift-release-dev/ocp-v4.0-art-dev` is not mapped |
| Exact release | The version names only a minor release (`4.18`). Enter the release you mirrored, for example `4.18.5` |
| Registry trust | No additional trust bundle, and no statement that the registry certificate is publicly trusted. A bundle with a private key, a certificate that cannot be read or one that has expired also fails. A certificate that is not valid yet or expires within 30 days is a warning |
| Pull secret | The `auths` section has no entry with a credential for the mirror registry host and port. The credential is never decoded or tested |

The checkbox "My mirror registry certificate is signed by a publicly trusted CA" records your statement. It is shown as a warning, never as a passed check.

**Verified, not checked.** The readiness report has six tiers: configuration, local artifacts, registry and content, network and infrastructure, installer prerequisites, and execution. Only what Preflight could check from here is **Passed**. Mirror reachability, certificate acceptance, mirrored content, DNS, NTP and node access are **Not checked** (they need network access, and Preflight does not run `oc mirror` or read your registry). `installationReady` and `registryContentVerified` are always false in this phase. A connected installation lists no mirror checks.

**Installer prerequisites** (read only): whether `openshift-install` and `oc` are in the pod, and whether the install directory is writable. The binary version is never matched to the release here. Preflight never downloads the installer at run time.

**YAML compatibility.** The generated YAML is pinned by golden files under `tests/fixtures/openshift-install` (a connected 4.18 and a disconnected 4.18.5 fixture). They record what Preflight writes today. They do not prove the installer accepts it. The release rules Preflight uses, with the Red Hat page each one was read in and the rules that are still Preflight choices, are in `docs/design/openshift-install-contract.md` section 8.

### Release, architecture and installer version

| Field | What it does |
|---|---|
| **OpenShift version** | 4.18 to 4.20 are supported. A newer minor version is allowed with a warning and uses the 4.20 field set. An older one is refused. A disconnected install needs the exact release you mirrored (`4.18.5`) |
| **CPU architecture** | `amd64` (default), `arm64`, `ppc64le` or `s390x`. It is written to `install-config.yaml` and to the imageset. Preflight cannot tell whether the release payload supports it, so a non-amd64 choice carries a warning |
| **openshift-install version (optional)** | The installer you plan to run. Preflight never runs it. A different minor version than the release is an error. Empty is reported as Not checked |

A single node uses `platform: none`, so no VIPs are written and none are required. A multi-node cluster writes `apiVIPs` and `ingressVIPs`.

### Mirror, trust and the imageset

* **Install-time mirror key.** `imageContentSources` (default, the key the Red Hat Agent-based Installer pages show for 4.18 to 4.20) or `imageDigestSources` (accepted by the installer, not verified here for the Agent-based Installer, so it shows a warning).
* **Trust bundle policy.** Automatic writes `additionalTrustBundlePolicy: Always` for a disconnected install that has a trust bundle, and nothing otherwise. That default is a Preflight choice and says so in a warning. Pick `Proxyonly` or `Always` to decide it yourself.
* **Certificates** are read locally: a private key, an unreadable block, a duplicate and an expired certificate are reported. A CA-only bundle cannot be matched to the registry host name without a connection, so that row says **Not checked**. A "publicly trusted" statement stays a warning. Preflight never turns TLS verification off.
* **Imageset.** One builder writes `imageset-config.yaml` for oc-mirror v2 (`mirror.openshift.io/v2alpha1`). A minor version stays a range (`4.20.0` to `4.20.999`, a very large mirror, with a warning). An exact release stays exact. There is no `metadata` and no `storageConfig`.
* **ImageDigestMirrorSet and ImageTagMirrorSet** are an after-install step. oc-mirror writes the ones to apply (`working-dir/cluster-resources`). The files in `post-install/` are previews, never applied, and are not a replacement for them.

### Staging and destination

After **Generate and preview**, the workspace shows two stages and extra preview tabs (`imageset-config.yaml`, `post-install previews`, `manifest.yaml`, `TRANSFER.md`).

| Stage | What it is |
|---|---|
| **Stage 1: connected staging host** | You run `oc mirror` there with `imageset-config.yaml`, then carry the archive across. `TRANSFER.md` lists the content, the commands and the checksums. Preflight runs nothing |
| **Stage 2: disconnected destination** | Lists what must already exist: the mirrored content (**Not checked**), release mappings, registry trust and the pull-secret entry (**Configured** or **Missing**), and the post-install resources (**Pending**) |

Four words, kept apart: **configuration generated** (the files exist), **locally validated** (fields, certificates and the pull secret were checked here), **registry verified** (never, Preflight does not read a registry) and **installation ready** (never, in this phase).

**Prepare installation bundle** writes `install-config.yaml`, `agent-config.yaml`, `imageset-config.yaml`, `TRANSFER.md`, `FIELD_MANUAL.md`, `manifest.yaml`, `post-install/` and `credentials/`. The bundle files are the same text the preview showed, and `manifest.yaml` carries their SHA-256 checksums. It holds no credential. Only `install-config.yaml` and `credentials/` hold your pull secret, both owner-only.

## Installation method and Disconnected

Install OpenShift has one form. **Installation method** and **Disconnected / air-gapped installation** sit at the top of the Target stage.

| Method | What it means today |
|---|---|
| Agent-Based Installer | The existing installer. Nothing changes. This is the default and what every saved profile uses |
| Agent-Based Installer + AutoShift | The same install. AutoShift settings are recorded. Bringing the cluster under AutoShift does not run yet |
| AutoShift-managed provisioning | An existing ACM and GitOps hub provisions the cluster. Settings are recorded. Nothing runs, and Review blocks Continue |

**Disconnected** works with every method. The checkbox starts from the Connected or Disconnected choice in Step 1 and says so ("Following Step 1"). Tick or clear it to override Step 1 for this installation only. The form then says "Set for this installation" and a later Step 1 change does not overwrite your choice. **Use Step 1** removes the override. Saved profiles and imports that have no choice follow Step 1.

Ticking it asks for the mirror registry mappings (Disconnected registry image content sources), an exact release, a trust bundle (or your statement that none is needed) and a pull-secret entry for the mirror. See [Disconnected validation](#disconnected-validation). It does not prove that images are mirrored. Preflight does not run `oc mirror`.

**Mirror mappings.** One line per source, written `source: mirror`, for example `quay.io/openshift-release-dev/ocp-release: registry.example.com:5000/ocp4/openshift4`. The mirror keeps its port and path. The older `- source: X mirrors: Y` and YAML spellings still work. A line with no mirror, or a mirror with `https://`, a tag or a digest, is an error with the line number. Before this fix a mirror was cut at its second colon and a `source: mirror` line could be dropped from the Airgap Architect mapping.

### AutoShift settings

- **ACM hub API host.** Blank uses the OpenShift API host from Platform Configuration, with its token. Enter a value only when the hub is another cluster.
- **AutoShift source.** Git or an OCI registry. A disconnected install cannot use the public repository, so enter an internal Git server or OCI registry. An OCI source needs a pinned version.
- **Values repository.** **Separate repository** is the default, because GitOps and Bootstrap reconcile on different lifecycles. Choose **Reuse the Step 2 Git repository** only on purpose. Files then go under a folder (default `autoshift`) so they cannot mix with Bootstrap files. Preflight never publishes the files into the Bootstrap repository for you. Do not put a username or password in a URL.
- **Mirror CA ConfigMap** (Disconnected). The name of a ConfigMap on the hub that holds your mirror registry CA. The values file names it. The certificate is never copied into the file.
- **ClusterSet and Profile.** The ACM ManagedClusterSet the cluster joins, and the AutoShift profile your values start from. Use `managed-disconnected` with Disconnected.
- **Provisioning by the hub** (AutoShift-managed only). Bare metal only for now. It needs the full OpenShift version (for example 4.20.8), the names of the pull secret and BMC credential Secrets that already exist on the hub, and a BMC address on every node. AWS and vSphere are supported by AutoShift but are not offered here yet.

### What is and is not supported

- AutoShift does not import a cluster that was installed elsewhere. The cluster must be imported into ACM first. That step is not automated.
- AutoShift Day 2 configuration needs a hub on OpenShift 4.20 or later with ACM and OpenShift GitOps. **Check hub** (Step 4, AutoShift methods) reads the hub with GET requests only and shows what it found; see below.
- Preflight generates text, and does nothing else. It does not publish to Git, change the hub, import a cluster, mirror images or install. Review shows what was chosen and what is still missing.

### Generated configuration (Step 4 and Step 5)

For the two AutoShift methods, and for Agent-Based when you set Disconnected on purpose, the form and Review show a preview you can read and download. Nothing is saved.

- **Generated AutoShift values.** `global.yaml`, `clusters/<cluster>.yaml`, a reference Argo CD Application (not applied) and a README that lists the hub Secret names you still create. Agent-Based + AutoShift writes the settings for an existing managed cluster. AutoShift-managed provisioning also writes networking, hosts and `clusterInstall`, with `createCluster: 'false'` so AutoShift ignores it until a person changes that. The files follow AutoShift's own schema at the reviewed commit. They are checked for structure, and the same files render with `helm template` against the pinned AutoShift revision (`npm run check:autoshift-render`, run by a person against a local checkout; Preflight does not run it). Rendering shows the values reach AutoShift's ConfigMaps. It does not show that the policies converge on the hub. Pull secrets, BMC passwords, tokens and trust bundles never go into a file, and generation refuses when it finds one.
- **Airgap mapping.** An oc-mirror ImageSetConfiguration (v2alpha1) with the OpenShift release, the operators you labelled, AutoShift's known dependencies (for example multicluster-engine for Advanced Cluster Management) and, for an OCI source, the AutoShift charts. The preview marks each item **Confirmed** (you typed it, or it is listed in a pinned AutoShift data file), **Inferred** (computed with an AutoShift rule, not checked against a catalog, registry or your hub) or **Incomplete** (needed, and Preflight cannot determine it). A version `4.18` mirrors `4.18.0` to `4.18.999`; `4.18.5` is exact. The structure is checked against the oc-mirror schema; that does not prove a package or channel exists. **Map for Airgap Architect** sends the form to the existing handoff endpoint. The response carries only the imageset, the field manual and the AutoShift content list. It never contains the pull secret, SSH public key, trust bundle or install-config; those come only from the installer files. The companion is sent none of them either. If the companion is configured it fills the imageset and Preflight adds the images the companion cannot write.
- **ACM release.** Preflight never chooses one. Enter the `acm-channel` label that matches the ACM version running on your hub; the multicluster-engine channel is derived from it. If it is blank, ACM is reported Incomplete. A channel that differs from the one the pinned AutoShift revision records (`release-2.17`) is kept and flagged.
- **ClusterSet and profile.** A profile applies to a cluster only if its ClusterSet has the same name (`managed-disconnected` is a ClusterSet as well as a profile). Choosing a profile sets the ClusterSet to match. A ClusterSet you type is kept; clear it to follow the profile again. The `managed-disconnected` profile carries example values for a site called site1 (mirror host, CA, mirrors, tag mirrors, catalogs, release signatures). If your cluster would inherit them and the generated values do not set them, Step 5 and generation block. Choose the `custom` profile, or replace the values in your own values repository and tick **I replaced or reviewed the profile's example values**, which makes it a warning (Preflight cannot check your work). The `managed` and `sbx` profiles carry an `openshift-version` label, which is a warning.
- **Check hub (read only).** Press **Check hub** to read OpenShift, the ACM and OpenShift GitOps operators and channels, the MultiClusterHub, Argo CD, ManagedClusterSets, ManagedClusters and whether your cluster name already exists. It uses the OpenShift API host and token from Platform Configuration, changes nothing and keeps nothing. Results are Pass, Fail, Unknown or Info. A resource the token cannot read, or an API that does not answer, is Unknown, never Ready. The hub check does not enroll a cluster; enrollment is not implemented (`docs/design/acm-enrollment-option-b.md`).
- **ACM enrollment (Agent-Based Installer + AutoShift only).** Below **Check hub** the form shows an **ACM enrollment (plan and simulation only)** section. It says "No enrollment has occurred": Preflight does not import the cluster, create a ManagedCluster, Secret or klusterlet, or change Git. Choose **Auto-import (preferred)**, where you would give the hub a credential for the new cluster when enrollment runs, or **Manual import (fallback)**, where ACM generates files and a person applies them on the new cluster. Preflight never switches from one to the other. Press **Check enrollment prerequisites** to read, with GET requests only, the ACM release and health, the APIs and import controller that import uses, the ClusterSet, any existing ManagedCluster for this cluster name, and whether the new cluster's API answers (one anonymous `GET /version`; the hub token is never sent to it). Each prerequisite is **Ready**, **Blocked** (checked, not met), **Unknown** (could not be read, which is never treated as ready) or **Unsupported**. Preflight cannot see the network between the hub and the new cluster or test whether the hub identity may create resources, so those stay Unknown until you tick the confirmation; they are then shown as "confirmed by you". An existing ManagedCluster is checked by name, API address and ClusterSet and is never imported again. **Enrollment plan** shows the stages, the Secret that would be used (its name, never a value), the conditions that would verify it and what happens on failure: stop, report and keep what exists, with no automatic rollback. **Simulate enrollment** lists what would happen, every line marked SIMULATED, without any request. The plan and simulation contain no credential. AutoShift owns its Applications, policies, placements and cluster configuration after enrollment. Live enrollment is not implemented. Design: `docs/design/acm-enrollment-option-b.md`.
- **Three states.** Generated (the text exists), Mirrored (content is in your registry) and Ready (registry, artifacts and credentials verified). Preflight only ever reaches Generated. It does not run `oc mirror` and does not check your registry.
- **Not carried over.** Each preview lists what it could not map: the operators a profile enables (run AutoShift's `generate-imageset-config.sh` for that), catalog dependencies, the per-policy charts, proxy and kernel arguments, and bonded or mixed network setups. Nothing is guessed.

Design notes and evidence: `docs/design/autoshift-v2-discovery.md`.
