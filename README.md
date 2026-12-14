# ADO Preflight Init

**A guided web UI that turns a set of environment answers into a working ADO bootstrap repository for Ansible Automation Platform (AAP), OpenShift, RHEL, Satellite, and related components.**

Preflight Init collects the same information you would otherwise gather by hand, writes one **preflight JSON** file, and runs the ADO bootstrap playbooks inside the container. The playbooks generate the environment variables, vault files, playbooks, Controller configuration, and (optionally) a Git commit. This README assumes you have never used ADO or this UI before.

This file is the front door. The detailed pages it links to are the same files the in-app **Documentation** workspace and the **ADO Assistant** read, so the three always agree. See [How this documentation is maintained](#how-this-documentation-is-maintained).

For maintainers: [docs/RELEASING.md](docs/RELEASING.md) covers releases and image tags, and [docs/ADO_DEVELOPMENT_MODEL.md](docs/ADO_DEVELOPMENT_MODEL.md) covers the development workflow.

---

## What this UI does

- Asks for the environment name, base domain, target platforms, Git repository, platform connections, and the components you want to automate.
- Writes the answers to a preflight JSON file. The UI and the command line use the same JSON, so a run started in the UI can be repeated from a shell. See [CLI and UI parity](#cli-and-ui-parity).
- Runs `run-ado-scaffolding.yml` from the ADO collection on the pod to generate the bootstrap repository: `group_vars`, vault files, playbooks, and, when AAP is used, Controller objects (organization, inventory, project, job templates, workflows).
- Optionally pushes the generated repository to Git.

It does not replace the ADO roles. The UI is the form and the runner; the automation lives in the ADO collection (`infra.automation_development_office`, bundled with the container).

### What ADO means here

ADO stands for **Automation Development Office**. A generated bootstrap repository is laid out predictably:

- `group_vars/all/<env>/` holds environment variables and vault files.
- `playbooks/<component>/` holds the generated playbooks for the components you selected.
- `configs/controller/`, `configs/job_templates/`, and `configs/workflows/` hold the AAP Controller objects.

---

## Prerequisites

You need:

- Podman on the workstation or jump host that runs the UI.
- A vault password. Bootstrap requires one on every run; there is no default.
- A Git repository for the generated bootstrap content, if you want Controller to sync it or the UI to push to it, plus a token with push rights when auto-push is on.
- Network access from the pod to AAP (when you use AAP), to your Git server, and to any cluster or host you will target.
- For AAP: the AAP hostname and either an OAuth token or admin credentials.
- For OpenShift: the API URL and an API token. The role documentation expects cluster-admin level access. See [OpenShift automation service account token](#openshift-automation-service-account-token).

Disconnected use: choose **Disconnected / Air-gapped** in Step 1. ADO does not mirror content for you. Operator catalogs, images, collections, and execution environments must already be available inside your environment.

---

## Install and start

From a checkout of this repository, with Podman installed:

```bash
./restart_pod.sh
```

The script builds the image `localhost/ado-preflight-init:latest`, replaces the `ado-preflight-init` container, and waits until the UI answers. It prints the URL. By default the UI is published on host port **8099**; the server listens on 8080 inside the container.

| Setting | Effect |
|---|---|
| `PORT=9000 ./restart_pod.sh` | Publish on a different host port. The script refuses to start if the port is in use. |
| `BIND_ADDR=127.0.0.1 ./restart_pod.sh` | Publish on localhost only. The default publishes on every host interface. |
| `ADO_PREFLIGHT_TERMINAL_ENABLED=false` | Server setting that disables the browser Pod Terminal tab (useful on shared deployments). |

Open `http://127.0.0.1:8099` (or the URL the script printed). To view logs: `podman logs -f ado-preflight-init`. To stop: `podman stop ado-preflight-init`.

To run the server from source instead, build the front end and start Node (it listens on `PORT`, default 8080):

```bash
npm install
npm run build
npm start
```

The container build also bakes the dependency collections from `collections/`. To check which UI image and collection set you are actually running, open the question-mark menu in the masthead and choose **Show Collections**.

---

## The six steps

The sidebar entry **GET STARTED → Build Your Automation** opens a six-step wizard. The step names below are the names shown in the UI. Your entries are kept when you move between steps, and opening Documentation or the Assistant never changes the form. Each step has **What does this do?**, **Configuration help**, or **Troubleshooting** links that open the matching documentation or ask the Assistant without losing what you typed.

| Step | Name in the UI | What you do |
|---|---|---|
| 1 | Environment & Platform Selection | Name the environment, choose connectivity, choose Using AAP or Not using AAP, tick target platforms, set the vault password |
| 2 | Git configuration | Point bootstrap at the repository that holds the generated automation |
| 3 | Platform Configuration | Fill in connection details for the platform tabs |
| 4 | Components & Profiles | Pick a profile, then select and configure components |
| 5 | Review & Validate | Check readiness and the execution plan |
| 6 | Bootstrap Execution | Run Bootstrap, watch the console, read the result |

Full reference: [Wizard and navigation](docs/preflight-user-guide/wizard.md).

### Step 1 — Environment & Platform Selection

Four sections: **Environment**, **Deployment Setup**, **Target Platforms**, and **Automation Security**.

- **Environment name** is the primary environment. Generated files go under `group_vars/all/<name>`. **Domain** is the base domain used to derive hostnames. **Additional environments** (presets plus **Other**) become survey choices on the generated Controller job templates.
- **Connectivity** is **Connected** or **Disconnected / Air-gapped**. Disconnected turns off the public Galaxy credential. It does not turn on Skip TLS.
- **Using AAP** applies Controller objects during bootstrap and shows an **AAP** tab in Step 3. **Not using AAP** only generates the playbook repository; no Controller is contacted and the AAP tab is hidden.
- **Target Platforms** are OpenShift, Standalone / RHEL, Satellite, Patching, AWS, and Provisioning. Each one you tick adds a Step 3 tab and unlocks its components in Step 4. Step 4 stays locked until at least one is ticked.
- **Vault password** is required before Bootstrap. It encrypts the generated vault files. Show reveals it and it hides again after 30 seconds.

### Step 2 — Git configuration

The card titled **Git Configuration**. Set the Git provider, repository URL, branch, token, and optional username. The Advanced options cover auto-push, vars-only bootstrap, existing-file handling, and Skip Git TLS certificate verification. Bootstrap clones this repository onto the pod, writes the generated automation into it, and Controller uses it as the project source.

Two defaults worth knowing: auto-push is **on**, and Skip Git TLS verification is **on** (a lab convenience for self-signed Git servers; turn it off for a trusted certificate). There is no Review & Publish panel in the UI. Details for every field are in [Git configuration](docs/preflight-user-guide/git-configuration.md) and [Git Integration](docs/preflight-user-guide/git-integration.md).

### Step 3 — Platform Configuration

A tab bar built from your Step 1 choices: **AAP** (only with Using AAP), **OpenShift**, **RHEL**, **Satellite**, **AWS**, **Patching**, **Provisioning**. Only two tabs hold connection fields:

- **AAP** — hostname, authentication, TLS, organization, inventory, project, and execution environment of an existing AAP.
- **OpenShift** — API URL, token, apps domain, and TLS for the cluster. Every OpenShift component and playbook uses this connection.

The other tabs show a note that those targets are configured through the component catalog in Step 4. When Install AAP is on, there are no tabs. Each tab shows **Ready**, **Attention Needed**, or **Not configured**. Field-by-field help: [Platform configuration](docs/preflight-user-guide/platforms.md).

### Step 4 — Components & Profiles

A profile selector for each target platform plus a searchable component catalog that opens on **Selected** and can switch to **All Components**. Applying a profile selects a curated set of components; you can still change the selection. Open a component to fill in its fields. Each row shows one status:

| Status | Meaning |
|---|---|
| Ready | The UI has a required-field check for this component and every required field is filled |
| Attention Needed | The check found missing or invalid required fields. The row lists them |
| Not validated | The UI has no required-field check for this component yet. It can still be selected and bootstrapped |
| Under Construction | The automation behind it is not wired and its actions stay disabled (no component is in this state today) |

Every component has a guide covering what it installs, prerequisites, required and optional fields with defaults, connected and disconnected requirements, what runs, how to verify, and common errors: see [Component guides](docs/components/README.md) and [Components and profiles](docs/preflight-user-guide/components.md).

### Step 5 — Review & Validate

A review of the effective selection (apps and OpenShift options, not only platform names) and the Bootstrap execution plan. It shows prerequisites and readiness. With Not using AAP the plan shows **Local / No AAP** and hides Controller details. **Continue** opens Step 6 and does not start Bootstrap. Fix any Attention Needed items first.

### Step 6 — Bootstrap Execution

The **ADO Bootstrap Console**. **Run Bootstrap** sends the form payload to the server, which writes the preflight JSON into the pod workspace and runs Ansible. Progress shows in the **Logs** tab and the **Events / Debug** tabs. Completed runs show the returned `RESULT` JSON first, followed by the human-readable ADO Bootstrap Recap.

- **Simulation Mode** (off by default) runs real local scaffolding in a disposable workspace with no Controller apply, no Git push, and no cluster changes, and labels the result **Simulation — Local Generation Only**. A simulated success is not proof that a live run works.
- **Not using AAP:** after Bootstrap succeeds, **Generated Playbooks** lists the playbooks bootstrap produced. Tick the ones to run, use **Options** and **Preview** on each row, then **Run Selected Playbooks**. **Common extra vars** sets `state=present|absent` for all of them, and **Additional ansible-playbook options** adds global flags. Execution stops at the first failed step. The plan exists only while the pod keeps its successful bootstrap context; regenerate after a pod restart.
- **Flush pod workspace** clears the pod's bootstrap clone (form values stay). It does not touch your Git remote or Controller.
- **Workflow preview** lists the Controller workflow steps expected from the current form flags without running anything.
- A failed run shows a failure summary with **Copy failure summary**, **Ask Assistant**, **Troubleshooting**, and **Jump to log**.

Bootstrap does not launch Controller job templates. After a successful live run, push (if auto-push was off), sync the Controller project, and launch the job templates yourself. See [Bootstrap execution and monitoring](docs/preflight-user-guide/bootstrap-execution.md).

---

## Beyond the wizard

### Quick Actions

The sidebar also has focused workspaces: **INSTALL** (Install OpenShift, Install AAP), **CONFIGURE & TOOLS** (Configure OpenShift, Configure AAP), and **ONBOARDING** (Onboard to AAP, Onboard to OpenShift, Onboard to Satellite). Use them for a single day-0 or day-2 job instead of the full wizard. Install AAP and Install OpenShift can skip Step 4. Guides: [Install AAP](docs/preflight-user-guide/install-aap.md), [Install OpenShift](docs/preflight-user-guide/install-openshift.md), [Configure AAP](docs/preflight-user-guide/configure-aap.md), [Configure OpenShift](docs/preflight-user-guide/configure-openshift.md), [Onboarding](docs/preflight-user-guide/onboarding.md).

### Run History

**SUPPORT → Run History** is a sidebar workspace (not a seventh step). It lists retained Bootstrap and playbook runs with Details, Logs, Events, Configuration, Artifacts, and Playbook Executions. Secrets are redacted before they are stored. See [Bootstrap execution and monitoring](docs/preflight-user-guide/bootstrap-execution.md).

### Import and download JSON

The masthead has an **Import JSON** menu and a **Download JSON** menu. Downloads come in three forms: **With Secrets** (a full backup, confirm before saving), **Without Secrets** (secrets replaced by `[redacted]`, safe to share), and **Encrypted** (ansible-vault ciphertext). Downloaded JSON can be reused from the command line. Only selected components are included. See [Toolbar and JSON](docs/preflight-user-guide/toolbar-and-json.md).

### ADO Assistant and Documentation

- **ADO Assistant** (masthead) is an offline search over the bundled documentation. It is not a language model and needs no internet. Answers cite their source, and clicking a source opens the matching section in **Documentation**. Ask it what a step, component, or field does, or start a walkthrough (**Install AAP on OpenShift**, **Not using AAP**). It does not invent settings or commands; when nothing matches it says so. See [Assistant](docs/preflight-user-guide/assistant.md).
- **SUPPORT → Documentation** browses the same files. The masthead question-mark menu also opens **ADO Preflight UI Documentation**, **Show known bugs**, and **Show Collections**.

---

## Interpreting results and troubleshooting

After a successful run, check:

- The status shows complete and the PLAY RECAP has no failures.
- **Repo Tree** and **Generated Configs** (Events / Debug tabs) show the files for the components you selected, and unselected components did not generate directories.
- The Git repository has the generated files on the right branch (when you pushed).
- Vault files are encrypted when encryption is enabled.
- With Using AAP, after a Controller project sync: the organization, inventories, project, credentials, job templates, and workflow templates exist.

Common failures and what to check are in [Troubleshooting](docs/preflight-user-guide/troubleshooting.md) (UI problems) and [docs/troubleshooting](docs/troubleshooting/) (documented ADO issues with symptoms, cause, and fix). The Events / Debug tabs are read-only and redact token-, password-, vault-, and key-like values; **Pod Terminal** opens a shell in the container at `/workspace` unless it is disabled.

---

## Component reference

One guide per catalog component, all in [docs/components](docs/components/README.md). Each page states the implementation status, required and optional fields (with defaults taken from the form), prerequisites, what runs, verification, and common errors. Pages are generated from the form source and the bundled collection, with hand-written prose kept between the generated blocks.

---

## Reference

### CLI and UI parity

The UI and the command line use the same preflight JSON. A run from the generated bootstrap repository looks like:

```bash
ansible-playbook -i localhost, -c local run-ado-scaffolding.yml \
  -e env=prod \
  -e preflight_json=/path/to/ado-preflight-prod.json \
  --vault-password-file /path/outside/repo/vault-pass
```

With **Not using AAP**, Step 6 shows the exact `ansible-playbook` command the pod will run (AAP apply and config generation disabled) and **Additional ansible-playbook options** (`ansible.extra_args`) appends optional flags such as `-e some_var=value` or `--tags bootstrap`.

### Vault password handling

The Vault password never goes into Git and is never kept after a run.

- **Where it lives:** `/run/ado-vault/run-<random>/vault-pass`. `/run/ado-vault` is a memory-backed mount: `--tmpfs` in `restart_pod.sh` and an `emptyDir` with `medium: Memory` in `deploy/preflight.yaml`. If that mount is missing the server uses `/dev/shm/ado-vault-<uid>`, then a container-local temp directory. It never uses `/workspace` or any Git checkout, and refuses to start a run if the directory is inside one. Set `ADO_VAULT_RUNTIME_DIR` to choose another absolute path.
- **Permissions:** the run directory is `0700` and the file is `0600`.
- **How Ansible gets it:** by path only (`--vault-password-file` and `ANSIBLE_VAULT_PASSWORD_FILE`). The password is not in command arguments, logs, Run History, Assistant context or exports.
- **Lifecycle:** Bootstrap creates the file from the form's Vault password and removes it when Bootstrap ends. Run Selected Playbooks is a separate action. The UI sends the password again with that request and the server makes a new file for that run only. Each file is removed on success, failure or cancel. The server also removes leftovers when it starts, and a pod replacement discards the memory volume.
- **Credential gate:** `src/credentialGate.mjs` checks tracked and staged files before every commit and push the server makes. Enable the same check for your own pushes with `git config core.hooksPath .githooks`. Run it by hand with `node src/credentialGateCli.mjs --repo . --profile source`. Reviewed fake fixtures go in `.credential-gate-allow`. In the `repo` profile the gate also refuses plaintext internal topology (hostnames, endpoints, IP addresses and ranges, LDAP base DNs) under `group_vars/` and `configs/` with rule `plaintext-topology`; Bootstrap moves those values into the encrypted vault files, and `src/topologyRules.mjs` mirrors the collection rules in `ado_topology_rules.py`.
- **Still on disk:** the plaintext `ado-preflight-<env>.json` stays in the bootstrap repo directory on the workspace volume. It is git-ignored and the gate blocks it, but it is not encrypted at rest.

### Generated repository layout

The exact directories depend on the selected components.

```text
.
├── ansible.cfg
├── inventory
├── run-ado-scaffolding.yml
├── group_vars/
│   └── all/
│       └── <env>/
│           ├── aap_config_vars.yml
│           ├── aap_vault.yml
│           └── vars_<component>.yml / vault_<component>.yml
├── playbooks/
│   └── <component>/
└── configs/
    ├── controller/
    ├── job_templates/
    └── workflows/
```

### Vault files

Vault files hold secret values such as the AAP password or OAuth token, the Git token, the vault credential password, SSH keys, and component passwords. When vault encryption is enabled, the generated vault files are encrypted with `ansible-vault`. Never commit plaintext vault files.

### Generated Controller objects

With Using AAP, the organization name drives the default names of the generated objects. Job templates, workflow templates, and labels are prefixed with the organization (for example `ADO | RHEL Patch Host`). Bootstrap reuses an organization, inventory, project, vault credential, or execution environment that already exists instead of rewriting it, because every component shares them. Job templates and workflows are generated only for selected components, and workflow nodes for unselected components are pruned before apply.

### Existing-file handling

Step 2 → Advanced → **Existing File Handling** can delete and regenerate the current environment's `group_vars`, the job templates and workflows, or all generated content (`group_vars`, `playbooks`, `configs`) before scaffolding. Use it only when you want stale generated files gone. The options and exact behavior are in [Git configuration](docs/preflight-user-guide/git-configuration.md).

### OpenShift automation service account token

OpenShift automation needs an API token. One way to create a dedicated service account and a long-lived token:

```bash
oc create serviceaccount ansible-sa -n kube-system
oc adm policy add-cluster-role-to-user cluster-admin system:serviceaccount:kube-system:ansible-sa
export TOKEN=$(oc create token ansible-sa -n kube-system --duration=876000h)
```

Paste the token into the OpenShift tab (Step 3). Your cluster policy may cap token lifetimes; use the longest duration it allows. The token is written to the generated vault data, so treat it as a secret.

### Dependency collections

Offline collection tarballs placed under `collections/` are baked into the image by `./restart_pod.sh` (tarballs are gitignored). **Required versions and sha256 pins live in committed `collections/pinned-versions.json`.** A clean checkout does not contain the archives; obtain them with `./scripts/fetch-pinned-collections.sh` (Galaxy) or copy the named files for disconnected builds, then `node scripts/verify-bundled-collections.mjs`. Image/CI builds `COPY collections/` — if an older `infra-aap_utilities-3.5.0.tar.gz` is left beside 4.0.0, `sort -V` can still pick the newest present file, so the pin check fails when stale archives remain. `./scripts/install-collections-local.sh` installs the same set on the host for local CLI use.

### Quick example

Start from a preflight JSON, replace the `CHANGE_ME` values, then **Import JSON**:

| Scenario | File |
|---|---|
| RHEL + Satellite | [examples/preflight-rhel-satellite.example.json](examples/preflight-rhel-satellite.example.json) |
| OpenShift + AAP / Grafana / ACS | [examples/preflight-openshift.example.json](examples/preflight-openshift.example.json) |

### Behavior notes for specific features

**Disconnected Pega.** Select Pega, then configure its local chart and values paths in the Pega tab. These are absolute paths inside the Controller execution environment, not files uploaded from the browser. Stage the charts with all dependencies and preinstall Helm in the EE. Supply mirrored image references and pull secrets in values files and enter the exact allowed registry hosts. Optional local OpenSearch and Pega Backing Services releases deploy before Pega. New database mode is the default: provide a local database chart and matching values; Pega initialization runs only on the first Pega Helm installation. Existing database mode skips database provisioning and requires an initialized schema. Failed releases require inspection before retrying. See [Pega](docs/components/pega.md).

**GitOps and ACM policy generation.** In Dev Spaces, **Generate GitOps files for review** renders a Namespace and CheCluster plus a manual-sync Application. Under ACM, **Generate namespace-label policy** writes a policy and placement bundle with **Inform only** as the default; choosing Enforce changes the generated YAML, not the live cluster. Generated files live under `gitops/<environment>/`, `gitops-applications/`, and `policies/<environment>/`. Review them before registering the Application or applying the policy. Neither option installs anything by itself, and switching modes does not remove older artifacts. See [Dev Spaces](docs/components/devspaces.md) and [ACM](docs/components/acm.md).

**Public Galaxy.** Public Galaxy access is controlled by `aap.galaxy_credentials`: set the public credential entry to `enabled: false` and `attach_to_org: false` for local Hub only operation, and mirror the complete dependency closure into Hub first. Imported JSON keeps its explicit settings, so an older export can re-enable the public source. New defaults leave public Galaxy disabled.

---

## How this documentation is maintained

There is one set of source files. Nothing is copied by hand into the Assistant.

| Source | What it is | Used by |
|---|---|---|
| `README.md` (this file) | The six-step overview | Assistant, Documentation |
| `docs/preflight-user-guide/*.md` | Step, platform, workspace, and troubleshooting guides | Assistant, Documentation, in-app help links |
| `docs/components/*.md` | One guide per catalog component | Assistant, Documentation, component help links |
| `docs/troubleshooting/*.md` | Documented ADO issues | Assistant, Documentation |

In-app help links are listed in `src/uiHelpRegistry.mjs`; each entry names the guide section it opens. Every entry has a matching `<!-- help-id: ... -->` marker in its guide.

The documentation is regenerated and verified on every build; there is nothing to remember to run:

| Build path | What runs |
|---|---|
| `./restart_pod.sh` | `scripts/docs-sync.sh` before the image build: refresh component pages, rebuild the Assistant bundle, then `scripts/check-docs-fresh.mjs`. A failure stops the script and leaves the running container alone. |
| Image build (`Containerfile`) | Rebuilds the bundle from the baked collection tarball, then `check-docs-fresh.mjs --image`. A failure fails the image build. |
| `scripts/check-source-buildable.sh` | `check-docs-fresh.mjs --drift=warn` (read-only) before `npm run build`. |

`check-docs-fresh.mjs` compares SHA-256 hashes. The bundle records one per indexed document, so it fails when a README, guide, or component page changed after the bundle was built, when a new page was never indexed, when the collection tarball on disk is not the one the bundle was built from, when a relative link or anchor is broken, or when a component page names a role that has no README in the bundled collection. On the host it also compares every role README in the bundled collection with the sibling `ado` checkout. A difference means the tarball Preflight runs is behind the ADO source: rebuild and copy the tarball as usual, then rebuild. To proceed anyway, set `ADO_DOCS_ALLOW_COLLECTION_DRIFT=1`.

The same gate checks that each article holds only its own content: one title per page, no section title used twice, no long paragraph repeated in a second document (component pages may repeat their template sentences among themselves), and no document indexed twice. It also builds the article model the viewer renders for every page and fails if that page shows text from another document, drops text from its own, or shows a table or code block as raw markdown. `tests/docs-rendering.test.mjs` renders the real Documentation workspace for the same pages and checks what a reader sees. A server render cannot show what happens when you open one article after another, so `e2e/docs-navigation.spec.mjs` does that in a real browser: it opens every article twice in opposite orders and requires each page to be identical both times and on a fresh load (`PREFLIGHT_BASE_URL=http://127.0.0.1:<port> npx playwright test e2e/docs-navigation.spec.mjs`, with `PW_CHROME_PATH` set when Playwright's own browser is not installed).

A running UI is not updated until it is rebuilt and restarted. The documentation, Assistant, and collection a deployed UI shows are the ones baked into its image.

To run the steps by hand:

```bash
npm run docs:sync                                 # regenerate, then verify (same as restart_pod.sh does)
npm run docs:check                                # verify only; never writes
node scripts/generate-component-docs.mjs --check  # fail if generated blocks are stale
npm run test:unit                                 # includes the documentation alignment and freshness checks
npm run build
```

`scripts/build-assistant-knowledge.py` also refreshes `docs/troubleshooting/ansible-no-log-overrides.md` from a sibling `ado` checkout when one is present. The bundle records the collection filename and SHA-256 and excludes preflight exports and other source files. Documentation is visible to anyone who can open the UI, so keep secrets and live environment values out of it.

### Local tests

```bash
npm install
npm run test:unit                 # node:test under tests/
npm run test:e2e                  # build + Playwright smoke (e2e/); needs: npx playwright install chromium
```

Playwright starts `node server.js` on port 8080. If another process already uses that port, stop it first. Point the tests at an already-running UI with `PREFLIGHT_BASE_URL=http://127.0.0.1:8099 npm run test:e2e` (this skips the web server spawn).
