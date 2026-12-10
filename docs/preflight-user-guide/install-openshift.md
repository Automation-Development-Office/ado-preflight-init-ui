---
keywords: install openshift, agent installer, iso, pxe, install-config, disconnected, agent based, autoshift, gitops, installation method, air-gapped
---

# Install OpenShift

Sidebar **INSTALL → Install OpenShift**. Two stages in the workspace (Cluster, then Nodes), then Step 5 Review & Validate and Step 6. Isolated Quick Action draft until Apply to Wizard.

**Preflight prepares installation tools, generates configuration and can create a bootable Agent ISO inside the pod. You download the ISO and boot the machines. Monitoring and cluster verification are not available yet. Bootstrap does not install OpenShift.** See [Who installs what](#who-installs-what).

## Install OpenShift workspace
<!-- help-id: qa.install_openshift -->

### What is it?
Agent-based OpenShift install-config builder. It prepares and checks the files the Agent-Based Installer needs, for the **current preflight pod**.

### What does it do?
Edits `openshift.agent_installer` and related fields. On the Cluster stage choose Installation media (Bootable ISO by default, or PXE boot files with an optional Boot artifacts base URL). Step 5 is a compact read-only installation review (Edit installation configuration returns to the Cluster stage). Step 6 is the Installation Console and follows the selected media.

| Step 6 action | What it does |
|---|---|
| **Generate ISO / Generate PXE** | Runs the verified managed `openshift-install agent create image` or `agent create pxe-files` inside Preflight and stores artifacts in a dedicated installation workspace |
| **Check Node Connectivity** | ICMP reachability from the Preflight pod to configured node / rendezvous addresses (or an optional custom range). Diagnostic only — does not interrupt generation or monitoring |
| **Download ISO / PXE archive** | Downloads generated boot media from that workspace |
| **Cancel** | Stops an in-progress media generation |
| **Remove installation workspace** | Deletes the installation id and its artifacts |
| **Monitor / Verify** | Installation monitoring and read-only verify phases |

Advanced on Step 6 still offers Method A validate, preview, sanitized download and handoff bundle. `POST /api/openshift-agent/run` remains `409 agent-install-execution-not-enabled` (full install / wait-for stays closed). ISO generation uses the separate `/api/openshift-agent/iso/*` endpoints.

### When should I use it?### When should I use it?
Greenfield agent installs. Day-2 cluster options belong in **Configure OpenShift**.

### What happens when I click Apply to Wizard?
Shows a field diff. Does not silently change Install OpenShift flags or platform checkboxes.

### UI-only / deferred
BMC/Redfish automation, installation monitoring and cluster verification are not available in this phase. Full `POST /api/openshift-agent/run` stays closed. Direct “install finished” claims are refused by the outcome helpers in `openshiftInstallerFlow.mjs`.

### Nodes: generate, clone, mirror, apply and bond

The node list is a compact inventory built for five or twenty machines: one table row per node, every node collapsed. Each row shows a checkbox, hostname, role, network (DHCP, Static or Bond), the NICs, a status, and the actions **Edit**, **Clone**, **Remove** and a **more actions** menu holding **Mirror previous**. **Edit** opens that node's full editor directly under its row; **Collapse** closes it and keeps what you typed. Ticking a row never opens it. The table always fits its card: on a narrower inventory the Interfaces column is dropped first, then Role and Network move under the hostname, and the actions stay visible. Long names and messages wrap or end in an ellipsis, and nothing scrolls sideways.

The toolbar above the table has three buttons: **Add node** (adds a node with default settings and a free hostname, and opens its editor; it copies nothing from another node. Use **Clone** to copy network and bond settings), **Generate nodes** and **Apply to selected**. The last two open their panel only when you click them. **Select all** and **Clear selection** are in the inventory, above the table.

The quick path is: **Generate nodes**, set the network and bond on one node, **Apply to selected** to the rest, then type only each machine's own MAC address, static IP and disk.

**Row status.** `Ready`, `Needs configuration` (a required value is not entered yet) or `Invalid` (a value was entered but is wrong, for example a bad MAC address, a duplicate hostname or an IP outside the machine network). The status is not a separate check. A moment after you stop typing, Preflight asks the installer's own validator about the node and network fields only (`POST /api/openshift-agent/validate-nodes`) and shows what it reports for each node. That request never carries the pull secret, SSH key, proxy URLs, trust bundle or any other credential; the server drops those even if a client sends them. Full validation, with every setting, stays behind **Validate**. `Checking` means the answer has not arrived yet; `Not checked` means the validation could not be reached.

| Action | What it does | What it never copies |
| --- | --- | --- |
| Generate nodes | Adds control plane nodes and workers with free hostnames (`ocp-m1`, `ocp-w1`, from the patterns you set). Optionally starts from the first node's network, bond, DNS, labels and taints. | MAC addresses, IPs, disks |
| Clone | New node from one node's reusable settings, with a free hostname. The source node is not changed. | Hostname, MAC addresses, static IP, disk |
| Mirror previous | Shows which fields would change, then copies the previous node's reusable settings onto this one. Settings the previous node left empty are skipped. | The destination's hostname, MAC addresses, IP, disk, and its role |
| Apply to selected | Tick nodes, choose a source node and the groups to copy (role, network mode, interface names, bond, prefix/gateway/DNS, labels and taints), preview, apply. A role change is refused when it would leave fewer than three control plane nodes (or break a single node cluster). | Hostname, MAC addresses, static IP, disk |
| Edit / Collapse | Opens the node's editor under its row and closes it again. Nothing is lost. | |
| Remove | Asks before removing the node. | |

Reusable settings are the ones that can be the same on every machine: role, network mode, interface names, bond settings, prefix length, gateway, DNS servers, labels and taints. Everything that names one machine is unique and is typed per node.

**Bonding.** Tick **Bond two NICs** on a node. The bond carries the address (DHCP or static), the two NICs carry none, and the default route leaves through the bond. Choose the bond name, mode and the two interfaces; the first NIC's MAC address is the card's MAC address and the second NIC has its own. Preflight writes this as NMState in `agent-config.yaml`, and validation checks the generated NMState against the form (two distinct ports, no address on a NIC, route through the bond).

| Bond mode | Switch requirement |
| --- | --- |
| `active-backup` | None. The NICs may go to different switches. |
| `802.3ad` (LACP) | The switch ports for both NICs must be one LACP port channel before the host boots. Preflight cannot check the switch. Without it the host can come up with no network. |
| `balance-xor` | Usually a static port channel. |
| `balance-tlb`, `balance-alb` | None. |

`balance-rr` and `broadcast` are accepted when already saved, with a warning that Preflight has not verified them for the Agent-based Installer. Any other mode is an error.

> Behaviour change: Add node now creates a node with defaults and inherits nothing from another node (Clone copies the reusable settings). Mirror previous no longer copies MAC addresses, the second MAC, the disk or a bumped static IP, and Clone no longer copies them or adds `-copy` to the hostname. Copying a MAC produced duplicate-MAC errors.

## Who installs what

Three different things are called "installing OpenShift". They are not the same and they do not share a button.

| | What it is | Who runs it | In Preflight today |
|---|---|---|---|
| **Day 1: agent installation** | The Agent-Based Installer (`openshift-install agent create ...`) turns `install-config.yaml` and `agent-config.yaml` into boot media and installs the cluster | `openshift-install` in the preflight pod, or you | Prepare tools, generate config and ISO in Preflight; you download the ISO and boot machines. Monitoring is not available yet |
| **Day 2: AutoShift configuration (Method B)** | After the cluster exists and is imported into ACM, AutoShift configures it with ACM policies and GitOps | ACM and OpenShift GitOps on the hub | Generates values and a plan. Nothing runs |
| **Hub-managed provisioning (Method C)** | The hub provisions the cluster with the Assisted Installer, BMC and SiteConfig | The ACM hub | Blocked at Step 5 |

**ADO Bootstrap is none of these.** Bootstrap generates and applies AAP and component configuration (Controller objects, playbooks, vars). No role in `infra.ado` reads the Install OpenShift flag, so a Bootstrap run never installed OpenShift. Step 6 for Install OpenShift is the Installation Console (Generate ISO), and the Bootstrap console is not shown for it. If you also have Components & Profiles work saved, Install OpenShift still does not run it and does not change it: Step 5 and Step 6 say so. Step 5 asks only for the installer settings, not for a Vault password or a target platform. To run Bootstrap for the saved components, choose **Switch to full Bootstrap**; that is a separate operation.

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

**Installer prerequisites** (read only): whether `openshift-install` and `oc` are in the pod, and whether the install directory is writable. Use **OpenShift Installation Tools** (below the release and architecture selectors) to prepare a verified installer for a later installation step. Preparing a tool does not generate an ISO and does not start an installation.

**YAML compatibility.** The generated YAML is pinned by golden files under `tests/fixtures/openshift-install` (a connected 4.18 and a disconnected 4.18.5 fixture). They record what Preflight writes today. They do not prove the installer accepts it. The release rules Preflight uses, with the Red Hat page each one was read in and the rules that are still Preflight choices, are in `docs/design/openshift-install-contract.md` section 8.

### Release, architecture and installer version

| Field | What it does |
|---|---|
| **OpenShift version** | A new form starts at the newest minor Preflight has validated (read it on the form, not here: it moves when a release is validated). Choose a **minor** and a **patch** from the lists, or type the exact release yourself. The lists show *Latest stable, validated*, *Preflight-validated*, *Older supported* (4.18 stays) and *Not validated by Preflight*. A release that is not validated is allowed with a warning and uses the nearest earlier field set. One older than the oldest validated release is refused. A saved or imported release is never replaced. A disconnected install needs the exact release you mirrored, and the form never claims a listed release is in your mirror |
| **Latest stable patch** | Connected installs only. Writes the newest patch of the chosen minor into the field, so you can read it. It uses the release catalog shown under the field (bundled or refreshed) |
| **Refresh releases** | Connected installs only, optional. Preflight reads the release list from Red Hat and shows it. It changes the lists and the catalog date, never your selection, and never makes a release "validated". If Red Hat cannot be reached the bundled catalog stays and the form says so |
| **CPU architecture** | `amd64` (default), `arm64`, `ppc64le` or `s390x`. It is written to `install-config.yaml` and to the imageset. Preflight cannot tell whether the release payload supports it, so a non-amd64 choice carries a warning |
| **openshift-install version (optional)** | The installer you plan to run. Preflight never runs it. A different minor version than the release is an error. Empty is reported as Not checked |

A single node uses `platform: none`, so no VIPs are written and none are required. A multi-node cluster writes `apiVIPs` and `ingressVIPs`.

### OpenShift Installation Tools

The **OpenShift Installation Tools** card sits under the release and architecture selectors. It reuses those values and the Connected / Disconnected setting from Step 1. It does not add another wizard step.

| Tool | Connected | Disconnected |
|---|---|---|
| **OpenShift Installer** | Required | Required |
| **OpenShift CLI (oc)** | Required (the container image already includes `oc`; Preflight never overwrites `/usr/local/bin/oc`) | Required |
| **OC Mirror** | Optional | Required when mirroring images |

**Connected.** **Download & Prepare** is the primary action. **Download tools to workstation instead** opens the official Red Hat archive (direct link to `mirror.openshift.com`). **Download & Prepare** downloads the archive into temporary managed storage on demand, checks the Red Hat checksum (preferring the signed `sha256sum.txt.gpg`), extracts only the expected binary, checks its architecture against the Preflight runtime, then reads the version. You must pick an exact release first; Preflight never chooses a patch for you. Nothing is downloaded when you only change the release or open the page.

**Disconnected.** **Download** and **Prepare** are replaced by **Upload**. Provide the original Red Hat archive plus `sha256sum.txt.gpg` from the same directory. An uploaded `sha256sum.txt` alone proves the archive was not damaged; it does not prove who published it, so Preflight will not run that tool until the signed file is present (or your administrator mounts a trusted tools directory). Preflight makes no external network request in disconnected mode.

**Storage.** Managed copies live under a dedicated tools directory (`PREFLIGHT_TOOLS_DIR`, or a temporary directory under the workspace). They are temporary by default. **Remove** deletes only that managed copy. **Clear temporary files** clears incomplete downloads and uploads. System binaries and an administrator-mounted tools directory are never deleted. Free space is checked before download, upload and extraction; a 2 GiB reserve is kept by default.

**Not in this phase.** Preparing a tool does not generate an ISO, start an installation, run `oc-mirror` or open the execution gate.

### Mirror, trust and the imageset

* **Install-time mirror key.** `imageContentSources` (default, the key the Red Hat Agent-based Installer pages show for the validated releases) or `imageDigestSources` (accepted by the installer, not verified here for the Agent-based Installer, so it shows a warning).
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

## Installation readiness and handoff

After **Validate** or **Generate and preview**, the workspace shows one readiness view, built on the server from the same checks and the same installer files as the preview. Each part has its own state, so one answer never hides another:

| State | Meaning |
| --- | --- |
| Ready | Everything Preflight can check for this part passed. |
| Needs configuration | A value in the form is wrong or missing. The cause is listed in that part, beside the field it concerns. |
| Needs external action | The form is fine. Something has to be done outside Preflight (for example creating the boot media). |
| Not verified | Preflight cannot see it from here (DNS, DHCP, NTP, the registry, the machines). It names what to check. It never says Passed. |
| Blocked | The choice is not supported or not safe (an old release, an architecture the installer does not accept, an unknown topology, a private key in the trust bundle), or another part must be fixed first. The part says which. |

The parts are Cluster, Nodes and network, Disconnected registry (only for a disconnected install), Installation files, Bootable ISO, PXE boot files, Handoff bundle, and Start installation (always Blocked: starting an install from Preflight is not available).

**Generated files are not boot media.** `install-config.yaml` and `agent-config.yaml` are text. The ISO or the PXE files are created by `openshift-install agent create image` (or `agent create pxe-files`) on a host you control. The ISO and PXE blocks show four separate stages: configuration generated, tools available, boot artifacts created, verified outside Preflight. Preflight can reach only the first. It does not run the installer, `oc-mirror` or a registry command, and it does not claim an ISO or PXE file name it did not see.

The Handoff bundle is one ZIP built in memory: `HANDOFF.md`, `READINESS.md`, `handoff-manifest.yaml`, the install files, the disconnected files, and `instructions/ISO.md`, `PXE.md` and `DISCONNECTED.md`. By default it holds no credential and `config/install-config.redacted.yaml` has placeholders, so it documents the plan but cannot create boot media. Tick **Include the pull secret, SSH key and registry certificate** to add the real `install-config.yaml` and `credentials/`. The box applies to one download only: it clears afterwards and whenever the form changes, and the file is named `...-with-credentials.zip`. That ZIP holds your pull secret in plain text, so store it like a password, do not mail, commit or share it, and delete it once the boot media is built. Preflight keeps no copy and writes no log of it, but cannot protect the file once it is on your machine. The manifest has no checksum for a file that holds a credential. The button is disabled until the configuration passes.

Some checks catch mistakes the form can hide: a field left blank that the form used to fill in silently, lab example values still on the form, network ranges that overlap (including the Podman default `10.88.0.0/16`), a rendezvous IP that is a VIP or a worker, duplicate MACs or IPs, a repeated bond NIC, and a boot URL that does not start with `http`.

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
- **Provisioning by the hub** (AutoShift-managed only). Bare metal only for now. It needs an exact OpenShift release (for example 4.20.8) chosen in the release selector in Cluster details, the names of the pull secret and BMC credential Secrets that already exist on the hub, and a BMC address on every node. AWS and vSphere are supported by AutoShift but are not offered here yet.

### One release for every method

The release selector in Cluster details is the only place the target release is chosen. Option C (AutoShift-managed provisioning) derives AutoShift's `openshiftVersion` from it and has no release field of its own. Option C needs an exact release, for example `5.0.3`. If the selector holds only a minor (`5.0`), the Option C panel says so and Review is blocked. Preflight does not pick a patch for you and never changes `5.0` to `4.22`.

A profile or import saved before this change may carry its own Option C release. That value is never lost silently:

| What is saved | What you see |
|---|---|
| Only the selector | Nothing extra. The selector release is used |
| Only the earlier Option C release | "Release saved in an earlier Option C field", used as is, with **Use it in the selector** |
| Selector `4.20` and earlier `4.20.8` | The earlier value is used and labelled, as it adds the patch. **Use it in the selector** makes it permanent |
| Both the same | Nothing extra |
| Two different releases | A conflict. Review is blocked and no release is chosen. **Keep selector value** or **Use saved value** resolves it, and the value you do not keep is cleared |

Selecting a release in the selector yourself replaces an earlier Option C value and says so. An imported file that has no selector release gets the form default (4.18) for the selector, so an earlier Option C release of another minor appears as a conflict for you to resolve. Output is unchanged: the same AutoShift files are written as before.

### Node settings Option C cannot carry

The pinned AutoShift schema describes a provisioned cluster's nodes with one interface name, one gateway and one addressing mode. When AutoShift-managed provisioning is selected, the Option C panel names the nodes with bonded interfaces, a mix of DHCP and static addressing, or differing interface names or gateways, and Review blocks. Your nodes are not changed or flattened, and the Agent-Based Installer methods still accept them. Switch method, or change the nodes yourself.

### What is and is not supported

- AutoShift does not import a cluster that was installed elsewhere. The cluster must be imported into ACM first. That step is not automated.
- AutoShift Day 2 configuration needs a hub on OpenShift 4.20 or later with ACM and OpenShift GitOps. **Check hub** (Step 4, AutoShift methods) reads the hub with GET requests only and shows what it found; see below.
- Preflight generates text, and does nothing else. It does not publish to Git, change the hub, import a cluster, mirror images or install. Review shows what was chosen and what is still missing.

### Release compatibility by method

Under **OpenShift version**, a short block names the release you selected and says, for the method you chose, what is known about that release. It never changes the release, and it never says an installation is ready.

| Wording | What it means |
|---|---|
| Artifact generation validated against documentation | Preflight compared the files it writes with the Red Hat documentation for this release. The installer was not run |
| Documented support | Red Hat, or the AutoShift project, states that this release is supported for that component. The wording names which, and it is not a test by Preflight |
| Runtime verified | Someone ran it and recorded the result. Nothing is marked this way yet |
| Compatibility not verified for this release | No source has been read that says either way. It is not a warning that it fails, and planning and previews still work |
| Unsupported | A source says this release cannot be used with that component, for example an AutoShift hub older than 4.20. The method section lists it under what is still needed |

The hub and the new cluster are judged separately. The hub's release is shown only after **Check hub** reads it. Hub support for a release is never taken as proof that ACM can manage a cluster on that release. A newly published release is Not verified until its evidence is added to Preflight. **Evidence and limits** lists, for each line, the component version, the basis, the source and the date it was read, or "not read".

### Generated configuration (Step 4 and Step 5)

For the two AutoShift methods, and for Agent-Based when you set Disconnected on purpose, the form and Review show a preview you can read and download. Nothing is saved.

- **Generated AutoShift values.** `global.yaml`, `clusters/<cluster>.yaml`, a reference Argo CD Application (not applied) and a README that lists the hub Secret names you still create. Agent-Based + AutoShift writes the settings for an existing managed cluster. AutoShift-managed provisioning also writes networking, hosts and `clusterInstall`, with `createCluster: 'false'` so AutoShift ignores it until a person changes that. The files follow AutoShift's own schema at the reviewed commit. They are checked for structure, and the same files render with `helm template` against the pinned AutoShift revision (`npm run check:autoshift-render`, run by a person against a local checkout; Preflight does not run it). Rendering shows the values reach AutoShift's ConfigMaps. It does not show that the policies converge on the hub. Pull secrets, BMC passwords, tokens and trust bundles never go into a file, and generation refuses when it finds one.
- **Airgap mapping.** An oc-mirror ImageSetConfiguration (v2alpha1) with the OpenShift release, the operators you labelled, AutoShift's known dependencies (for example multicluster-engine for Advanced Cluster Management) and, for an OCI source, the AutoShift charts. The preview marks each item **Confirmed** (you typed it, or it is listed in a pinned AutoShift data file), **Inferred** (computed with an AutoShift rule, not checked against a catalog, registry or your hub) or **Incomplete** (needed, and Preflight cannot determine it). A version `4.18` mirrors `4.18.0` to `4.18.999`; `4.18.5` is exact. The structure is checked against the oc-mirror schema; that does not prove a package or channel exists. **Map for Airgap Architect** sends the form to the existing handoff endpoint. The response carries only the imageset, the field manual and the AutoShift content list. It never contains the pull secret, SSH public key, trust bundle or install-config; those come only from the installer files. The companion is sent none of them either. If the companion is configured it fills the imageset and Preflight adds the images the companion cannot write.
- **ACM release.** Preflight never chooses one. Enter the `acm-channel` label that matches the ACM version running on your hub; the multicluster-engine channel is derived from it. If it is blank, ACM is reported Incomplete. A channel that differs from the one the pinned AutoShift revision records (`release-2.17`) is kept and flagged.
- **ClusterSet and profile.** A profile applies to a cluster only if its ClusterSet has the same name (`managed-disconnected` is a ClusterSet as well as a profile). Choosing a profile sets the ClusterSet to match. A ClusterSet you type is kept; clear it to follow the profile again. The `managed-disconnected` profile carries example values for a site called site1 (mirror host, CA, mirrors, tag mirrors, catalogs, release signatures). If your cluster would inherit them and the generated values do not set them, Step 5 and generation block. Choose the `custom` profile, or replace the values in your own values repository and tick **I replaced or reviewed the profile's example values**, which makes it a warning (Preflight cannot check your work). The `managed` and `sbx` profiles carry an `openshift-version` label, which is a warning.
- **What Check hub shows (O4.3).** Separate lines for Hub API connectivity, authentication, the hub's OpenShift release, the installed ACM, multicluster engine and OpenShift GitOps releases, and the required APIs. The hub's OpenShift release is information, not a verdict: 4.20 or newer means AutoShift's documented hub minimum is met, and says nothing about the release you are installing. The last line, "Compatibility with this method", is derived from those releases and your selected release, and a reachable hub does not make it Supported. A fact the token could not read says "not read (permission denied, which does not mean it is missing)". Each result belongs to the hub URL, credential, TLS setting and GitOps namespace it was read with. If you change any of them the result is marked stale and its findings are hidden, even if you change it back, until you press **Check hub** again. Changing the target release recomputes the compatibility line without a new request. The full item list stays under **Details**.
- **Check hub (read only).** Press **Check hub** to read OpenShift, the ACM and OpenShift GitOps operators and channels, the MultiClusterHub, Argo CD, ManagedClusterSets, ManagedClusters and whether your cluster name already exists. It uses the OpenShift API host and token from Platform Configuration, changes nothing and keeps nothing. Results are Pass, Fail, Unknown or Info. A resource the token cannot read, or an API that does not answer, is Unknown, never Ready. The hub check does not enroll a cluster; enrollment is not implemented (`docs/design/acm-enrollment-option-b.md`).
- **ACM enrollment (Agent-Based Installer + AutoShift only).** Below **Check hub** the form shows an **ACM enrollment (plan and simulation only)** section. It says "No enrollment has occurred": Preflight does not import the cluster, create a ManagedCluster, Secret or klusterlet, or change Git. Choose **Auto-import (preferred)**, where you would give the hub a credential for the new cluster when enrollment runs, or **Manual import (fallback)**, where ACM generates files and a person applies them on the new cluster. Preflight never switches from one to the other. Press **Check enrollment prerequisites** to read, with GET requests only, the ACM release and health, the APIs and import controller that import uses, the ClusterSet, any existing ManagedCluster for this cluster name, and whether the new cluster's API answers (one anonymous `GET /version`; the hub token is never sent to it). Each prerequisite is **Ready**, **Blocked** (checked, not met), **Unknown** (could not be read, which is never treated as ready) or **Unsupported**. Preflight cannot see the network between the hub and the new cluster or test whether the hub identity may create resources, so those stay Unknown until you tick the confirmation; they are then shown as "confirmed by you". An existing ManagedCluster is checked by name, API address and ClusterSet and is never imported again. **Enrollment plan** shows the stages, the Secret that would be used (its name, never a value), the conditions that would verify it and what happens on failure: stop, report and keep what exists, with no automatic rollback. **Simulate enrollment** lists what would happen, every line marked SIMULATED, without any request. The plan and simulation contain no credential. AutoShift owns its Applications, policies, placements and cluster configuration after enrollment. Live enrollment is not implemented. Design: `docs/design/acm-enrollment-option-b.md`.
- **Three states.** Generated (the text exists), Mirrored (content is in your registry) and Ready (registry, artifacts and credentials verified). Preflight only ever reaches Generated. It does not run `oc mirror` and does not check your registry.
- **Not carried over.** Each preview lists what it could not map: the operators a profile enables (run AutoShift's `generate-imageset-config.sh` for that), catalog dependencies, the per-policy charts, proxy and kernel arguments, and bonded or mixed network setups. Nothing is guessed.

Design notes and evidence: `docs/design/autoshift-v2-discovery.md`.
