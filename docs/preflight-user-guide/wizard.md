---
keywords: wizard, six steps, generate, run bootstrap, review, validate, environment, platforms, configure components, git step, bootstrap execution, using aap, not using aap, connectivity, disconnected, vault password, target platforms, additional environments
---

# Wizard and navigation

The sidebar **GET STARTED → Build Your Automation** wizard has six steps. The step names below are the names shown in the UI.

| Step | Name in the UI | What you do |
|---|---|---|
| 1 | Environment & Platform Selection | Name the environment, choose connectivity, choose Using AAP or Not using AAP, tick target platforms, set the vault password |
| 2 | Git configuration | Point bootstrap at the repository that holds the generated automation |
| 3 | Platform Configuration | Fill in connection details for the platform tabs (AAP, OpenShift) |
| 4 | Components & Profiles | Pick a profile, then select and configure components |
| 5 | Review & Validate | Check readiness and the execution plan |
| 6 | Bootstrap Execution | Run Bootstrap, watch the console, read the result |

**Run History** is not a seventh step. It is a sidebar workspace under **SUPPORT** that keeps earlier Bootstrap runs. See [Run History](bootstrap-execution.md#run-history).

## Six steps
<!-- help-id: wizard.overview -->

### What is it?
The path that collects one preflight JSON. The UI and the command line both feed that same JSON to the same bootstrap playbook chain.

### What does it do?
Step 1 to Step 5 collect and check settings. Step 6 is the only step that runs anything. For Install OpenShift, Step 6 does not run Bootstrap: it offers the agent installer operations (validate, generate, download, prepare) and starts nothing; see [Install OpenShift](install-openshift.md#who-installs-what). Step 4 stays locked until Step 1 has at least one target platform selected. Install AAP and Install OpenShift (Quick Actions) can skip Step 4.

### When should I use it?
For a full environment bootstrap with several platforms or apps. Use the Quick Actions (Install, Configure, Onboard) for focused day-0 or day-2 work.

### What happens when I click a step?
The wizard switches to that step. Your entries are kept. Opening Documentation or the ADO Assistant from any step does not change the form.

### What does it change?
Navigation only, until you click **Run Bootstrap** on Step 6.

## Step 1 — Environment & Platform Selection
<!-- help-id: wizard.step1 -->

### What is it?
The first form. It has four sections: **Environment**, **Deployment Setup**, **Target Platforms**, and **Automation Security**.

### What does it do?
Sets the environment name and domain, connectivity, whether AAP is used, which platforms are targeted, and the vault credential used to encrypt generated secrets.

### When should I use it?
At the start of every run. The vault password is required before Bootstrap.

### What happens when I select platforms?
Each selected platform adds a tab on Step 3 and unlocks its components on Step 4.

### What does it change?
The base of the preflight JSON used by every later step.

### Environment
<!-- help-id: step1.environment -->
**Environment name** is the primary environment. Generated files go under `group_vars/all/<name>`. **Domain** is the base domain used to derive hostnames.

### Additional environments
<!-- help-id: step1.additional_environments -->
Presets (`prod`, `dev`, and others) plus **Other** for custom names. They become survey choices on the generated Controller job templates. The primary environment is always included and cannot be unticked. The option to generate group_vars for additional environments copies the primary environment's `group_vars/all/<primary>` into each other name. Leave it off to keep them as survey choices only.

### Deployment Setup
<!-- help-id: step1.deployment_setup -->
**Connectivity** is **Connected** or **Disconnected / Air-gapped**. Choosing Disconnected turns off the public Galaxy credential. It does not turn on Skip TLS. Certificate verification is a separate setting on each connection.

### Using AAP or Not using AAP
<!-- help-id: step1.aap_mode -->
- **Using AAP** — bootstrap applies Controller objects (inventory, project, job templates, workflows) and Step 3 shows an **AAP** tab.
- **Not using AAP** — bootstrap only generates the playbook repository. No Controller is contacted and the Step 3 AAP tab is hidden. After Bootstrap succeeds on Step 6, the console offers **Run Selected Playbooks** so you can run the generated playbooks from the pod.

Install AAP and Install OpenShift are Quick Actions, not choices here. See [Install AAP](install-aap.md).

### Target Platforms
<!-- help-id: step1.target_platforms -->
Checkboxes for OpenShift, Standalone / RHEL, Satellite, Patching, AWS, and Provisioning. A platform that is not ticked has no Step 3 tab and no Step 4 components. Step 4 locks until at least one is ticked.

### Automation Security
<!-- help-id: step1.automation_security -->
**Vault credential name** names the Controller vault credential. **Vault password** is required for every Bootstrap run. It is used to encrypt generated vault files and to run selected playbooks. Preflight keeps it in a temporary file outside the Git checkout only while a run is in progress, and removes the file when the run finishes, fails or is cancelled. There is no default value. Show reveals the field and it hides again after 30 seconds. **Generate** fills the field with 48 random bytes from the browser's secure random generator, Base64-encoded to 64 characters (the same as `openssl rand -base64 48`), and keeps it masked. If a password is already set, Generate asks before replacing it. Files already encrypted with the old password still need that old password, so keep a copy first.

The **TLS / Certificate Verification** summary lists the Skip TLS setting of each connection. Under **Advanced**, one checkbox sets Skip TLS on every connection at once (see [Global TLS apply to all connections](#global-tls-apply-to-all-connections)).

## Step 2 — Git configuration
<!-- help-id: wizard.step2 -->

### What is it?
The card titled **Git Configuration**. See [Git configuration](git-configuration.md) for each field.

### What does it do?
Stores the Git provider, repository URL, branch, token, optional username, and the Advanced options (auto-push, vars-only, TLS skip). Bootstrap clones this repository onto the pod, writes generated automation into it, and Controller uses it as the project source.

### When should I use it?
Any run that needs a playbook repository, a Controller project sync, or a Git push.

## Step 3 — Platform Configuration
<!-- help-id: wizard.step3 -->

### What is it?
A tab workspace for the platforms chosen in Step 1. See [Platform configuration](platforms.md) for each tab.

### What does it do?
Only two tabs hold connection fields: **AAP** (hostname, authentication, TLS, organization, inventory, project, execution environment) and **OpenShift** (API URL, token, apps domain, TLS). The **RHEL**, **Satellite**, **Patching**, **AWS**, and **Provisioning** tabs show a note that those targets are configured through the component catalog in Step 4. When Install AAP is on, there are no tabs.

### When should I use it?
After Step 1. The AAP and OpenShift connection tests need these fields.

## Step 4 — Components & Profiles
<!-- help-id: wizard.step4 -->

### What is it?
A profile selector per target platform, plus a searchable component catalog. The catalog opens on **Selected** and can switch to **All Components**. See [Components and profiles](components.md) and the [component guides](../components/README.md).

### What does it do?
Applying a profile selects a set of components. You then open each component to set its fields. Each row shows **Ready**, **Attention Needed**, **Not validated**, or **Under Construction**, and links to **What does this do?**, **Configuration help**, and **Troubleshooting**.

### When should I use it?
When automating apps or OpenShift options. Install AAP and Install OpenShift can skip it.

## Step 5 — Review & Validate
<!-- help-id: wizard.step5 -->

### What is it?
A review of the effective selection (apps and OpenShift options, not only platform names) and the Bootstrap execution plan. Step 6 uses the same resolved flags.

### What does it do?
Shows prerequisites, readiness, and the plan. With **Not using AAP**, the plan shows **Local / No AAP** and hides Controller URL, organization, inventory, project, job templates, and credentials, even when those fields were imported. Switching back to Using AAP restores them. Git auto-push is independent of the AAP choice.

### When should I use it?
Before **Run Bootstrap**, to confirm the selection and fix any Attention Needed items.

### What happens when I click Continue?
The wizard opens Step 6. It does not start Bootstrap.

## Step 6 — Bootstrap Execution
<!-- help-id: wizard.step6 -->

### What is it?
The **ADO Bootstrap Console**: Run Bootstrap, Simulation Mode, live Logs, Events / Debug tabs, flush, workflow preview, and Run Selected Playbooks. See [Bootstrap execution](bootstrap-execution.md).

### What does it do?
Runs `POST /api/bootstrap` and follows progress through `/api/logs` and `/api/bootstrap/result`. A failed run shows a failure summary with **Copy failure summary**, **Ask Assistant**, **Troubleshooting**, and **Jump to log**.

## Global TLS apply to all connections
<!-- help-id: feature.tls_apply_all -->

### What is it?
One checkbox, **Skip TLS verify on all connections**, under Advanced in the TLS / Certificate Verification summary in Step 1.

### What does it do?
Checking it sets **Skip TLS verify** to **yes** on every connection in the summary: AAP / Controller API, OpenShift API, Git, Existing Keycloak, LDAP Federation, IdM, and AAP Gateway → Keycloak when Keycloak sign-in is enabled. Unchecking it sets them all to **no**. The table updates at once and the values are saved in the form like any other field.

Each connection keeps its own checkbox in its own form (Configure AAP → General, Configure OpenShift → General, Step 2 → Git configuration, RHBK Existing Keycloak connection, RHBK LDAP Federation, IdM platform configuration, Configure AAP → Authentication). Changing one of those afterwards wins over the global checkbox. When the connections differ, the global checkbox shows a mixed state. Clicking it from the mixed state sets them all to yes, and clicking again sets them all to no. When every Skip TLS setting is off, Preflight and generated automation verify certificates. LDAP Federation Skip TLS applies to LDAPS and StartTLS. Plain `ldap://` is not encrypted and is not reported as certificate-verified.

Skipping verification makes Preflight and Controller trust any certificate. Leave it off for a connection that has a valid certificate.

## Run Bootstrap
<!-- help-id: execution.run_bootstrap -->

### What is it?
Starts scaffolding on the pod from the current form payload.

### What does it do?
Calls `POST /api/bootstrap` with the payload built from the form. It needs the vault password. It may clone or reuse `/workspace/bootstrap-sample`, generate `group_vars`, playbooks, and Controller configuration, and push to Git when auto-push is on.

### When should I use it?
After Step 5 shows no Attention Needed items.

### What happens when I click it?
The status changes to running and the console fills with Ansible output. It does not launch Controller job templates.

### What does it change?
Files in the pod workspace. Optionally a Git push and Hub publish, when those options are set. It does not install anything on a cluster unless a later playbook run does.

### What does it require?
The vault password, a Git URL for the first clone and for Controller sync, and Git credentials when pushing.

### How do I verify it worked?
The status shows complete, the PLAY RECAP shows no failures, and **Repo Tree** and **Generated Configs** show the expected files. If you pushed, run a Controller project sync next.

### Related options
- [Flush pod workspace](bootstrap-execution.md#flush-pod-workspace)
- [Run selected playbooks](bootstrap-execution.md#run-selected-playbooks) (Not using AAP)
