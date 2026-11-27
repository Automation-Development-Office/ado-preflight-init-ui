---
keywords: platform configuration, step 3, platform tabs, aap tab, openshift tab, aap hostname, oauth token, admin password, test connection, organization, inventory, project, execution environment, openshift api url, apps domain, api token, skip tls, rhel tab, satellite tab, patching tab, aws tab, provisioning tab, install aap mode
---

# Platform configuration (Step 3)

Step 3 shows one tab for each platform you chose in [Step 1](wizard.md#step-1-environment-platform-selection). Only the **AAP** and **OpenShift** tabs hold connection fields. Everything else is configured in [Step 4 — Components & Profiles](components.md).

## Step 3 tabs
<!-- help-id: platforms.tabs -->

### What is it?
A tab bar built from your Step 1 choices, in this order: **AAP** (only when **Using AAP**), then **OpenShift**, **RHEL**, **Satellite**, **AWS**, **Patching**, **Provisioning**, for each platform you ticked.

### What does it do?
Collects the connection details bootstrap writes into the generated vars. A tab with missing required fields shows an **Attention Needed** button. Click it to jump to the first missing field. A complete tab shows **Ready**. A tab with nothing entered shows **Not configured**. The RHEL, Satellite, Patching, AWS, and Provisioning tabs show no status because they have no connection fields.

### When should I use it?
After Step 1 and Step 2, before Step 4. If no tab appears, go back to Step 1 and choose Using AAP or at least one target platform.

### Special cases
- **Not using AAP** hides the AAP tab. A note explains that bootstrap only generates the playbook repository and that Step 6 will offer **Run Selected Playbooks**.
- **Install AAP** (Quick Action) hides all tabs. Configure the install in the [Install AAP](install-aap.md) workspace.

## AAP tab
<!-- help-id: platform.aap -->

### What is it?
The **General** form for an existing or already installed AAP: connection, authentication, and the Controller resources bootstrap creates or reuses.

### Connection
- **AAP hostname** (required) — for example `aap.example.com`. A status label next to the field shows the result of the last **Test Connection**.
- **Test Connection** — calls the Preflight server (`POST /api/aap-ping`), which checks the Controller ping endpoint. It is disabled until a hostname is entered. It does not create or change anything in AAP.
- **TLS certificate verification** — a checkbox, "Skip TLS certificate verification for self-signed certificates". The default is off (certificates are verified).

### Controller API authentication
- **OAuth token** — preferred. Create a personal access token in the AAP UI (user menu, Tokens) and paste it here.
- **Also configure administrator login credentials** — a checkbox that shows **Admin username** and **Admin password**. Either an OAuth token or an admin password satisfies the requirement; the missing-field message reads "Admin password or OAuth token". Admin credentials are for Controller only. They do not authenticate Automation Hub or Galaxy. Hiding the fields does not clear what you typed.
- Secret fields have a **Show** / **Hide** button and hide again after 30 seconds.

### AAP Resources
- **Organization** (required) — the Controller organization. Bootstrap uses an existing organization as it is and does not rewrite it.
- **Inventory**, **Project** — names for the Controller inventory and project. They follow the organization (`<organization>-inventory`, `<organization>-project`) until you type your own.
- **Execution Environment** — name of the execution environment. When the Hub option to push the EE is on, it becomes a drop-down of the Hub EE name and the default.

### What does it require?
AAP hostname, Organization, and either an OAuth token or an admin password. The vault password is not on this tab; it lives in Step 1 → Automation Security.

### How do I verify it worked?
**Test Connection** reports success and the tab status reads **Ready**. License, Hub, Galaxy, Authentication, and Credentials are not part of Step 3. They live in the **Configure AAP** workspace; see [Configure AAP](configure-aap.md).

## OpenShift tab
<!-- help-id: platform.openshift -->

### What is it?
The connection used by every OpenShift component in Step 4 and by the OpenShift playbooks bootstrap generates.

### What does it do?
Stores four fields:
- **OpenShift API URL** (required) — for example `https://api.cluster.example.com:6443`.
- **OpenShift API Token** (required) — a bearer token. The in-form help shows how to create a service account token with `oc`. Show / Hide applies.
- **OpenShift Apps Domain** — autofilled as `apps.<Domain from Step 1>`. When set, every OpenShift-routed component hostname in Step 4 autofills as `<prefix>.<apps domain>` and stays editable.
- **OpenShift TLS Certificate Verification** — "Skip TLS certificate verification for self-signed certificates". Applies only to this connection.

### When should I use it?
Whenever OpenShift is a target platform. The tab status reads **Ready** once both the API URL and the token are present. It does not contact the cluster; there is no connection test button on this tab.

### What does it change?
Form values only. Cluster-changing work happens when generated playbooks run.

### Where are the OpenShift options?
Cert-manager issuers, Default Ingress certificate, storage classes, OAuth, and similar settings are components in Step 4, under the **OpenShift configuration** category. See the [component guides](../components/README.md).

## RHEL, Satellite, Patching, AWS, and Provisioning tabs
<!-- help-id: platform.other -->

### What is it?
Tabs that confirm the platform is selected. They contain a note instead of fields.

### What does it do?
Nothing on this step. The note says to choose an automation profile and components in Step 4. All connection and day-2 fields for these targets are in the component forms (for example [Satellite](../components/satellite.md), [RHEL](../components/rhel.md), [Provisioning with OpenShift Virtualization](../components/openshift_virt.md)).

### Why is there no status badge?
There is no Step 3 validation for these platforms. Their readiness is shown per component in Step 4.

## Install AAP mode

When **Install AAP** is on (Quick Action), Step 3 has no tabs and Step 4 can be skipped. The install workspace has its own tabs. See [Install AAP](install-aap.md).
