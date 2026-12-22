---
keywords: configure openshift, day-2, storage class, nfs csi, htpasswd, console banner, oauth rhbk, ldap, catalog operators, deploy preflight, alternate routes, operators, default ingress, ingress certificate, update_default_ingress
---

# Configure OpenShift

Sidebar **CONFIGURE & TOOLS → Configure OpenShift**. Day-2 options and tools — not Install OpenShift.

## Configure OpenShift workspace
<!-- help-id: qa.configure_openshift -->

### What is it?
One-page draft workspace with tabs: **General**, **Access & Security**, **Networking**, **Storage & Registry**, **Operators**, and **Tools**.

### What does it do?
- **General** — API host, token, apps domain, TLS, Test Connection, OpenShift profile apps.
- **Access & Security** — Admin HTPasswd, console banner, LDAP, OAuth/RHBK, update pull secret.
- **Networking** — discover routes, alternate routes, **Configure Default Ingress Certificate** (`update_default_ingress` → role `ocp_default_ingress_cert`).
- **Storage & Registry** — NFS / iSCSI CSI storage class (`ocp_nfs_storage`), integrated image registry.

## Configure Default Ingress Certificate

### What is it?
Day-2 OpenShift option to replace the default IngressController TLS certificate.

### What does it do?
Same contract as Step 4 (see the [component guide](../components/update_default_ingress.md)): PEMs under `component_config.cert_manager`, role `infra.automation_development_office.ocp_default_ingress_cert`, playbook `ado-update-default-ingress-cert-bootstrap.yml`. Does not mutate the cluster until the Controller JT/workflow (or local playbook) runs.

## Storage class (NFS CSI)

### What is it?
Install NFS CSI and/or Synology iSCSI CSI StorageClasses for the cluster.

### What does it do?
Maps to `infra.automation_development_office.ocp_nfs_storage` and sibling iSCSI automation. Require `nfs_server` / `nfs_share` when NFS is enabled.

## CSI chart version
<!-- help-id: openshift.nfs_driver_version -->

### What is it?
**CSI chart version** on Configure OpenShift → Storage & Registry → NFS CSI (`openshift.nfs_driver_version`). It selects which `csi-driver-nfs` Helm chart the collection installs.

### What should I set?
**Do not change this if you do not know what it should be.** Keep the default **`4.11.0`** unless you have a confirmed matching chart to provide. A stale import value such as `3.1.0` breaks bootstrap when that chart is not shipped in the collection.

This is separate from **NFS version** (protocol v3 / v4) on the same panel.
- **Operators** — ADO-supported apps (ACM, GitOps, ACS, cert-manager, Virt, …) are **Available**. Catalog PackageManifest discover + selection/config is **Available**; **Generate Subscriptions / Install** is **Under Construction** until collection Subscription automation exists (`component_config.catalog_operators` stores intent). Optional ACM/YAML **deployment outputs** (view equivalent manifests, downloadable ACM policy packages) are **Tabled** on the [ADO Product Roadmap](ado-product-roadmap.md) — not part of this workspace yet.
- **Tools** — Deploy ADO Preflight Init (namespace/route/image preview, detect existing deployment, confirm modal) plus draft review.

### Saving, Step 4 and the run scope

**Configuration actions selected for execution** is a separate checkbox from the saved options. Unselect **Configure OpenShift** to keep every saved OpenShift option and setting, including OAuth/RHBK, and leave those operations out of later runs. Opening or saving this workspace does not select it again. Unselected OpenShift work does not execute, including a focused **Configure OpenShift only** run, until you select it again. Saved RHBK and OAuth settings stay available for later use and inheritance. Step 5 **Review** shows the same checkbox.

**Save** keeps the draft separate from the wizard while you edit. When you deliberately save, the options you switched on or off in this session are copied to Step 4, and nothing else in Step 4 changes. A line such as "Configuration saved · 2 component selections updated." appears with **Undo**, which puts back only those selections. Opening the Quick Action, switching tabs, and options you did not touch never change Step 4. Leaving without saving changes nothing.

When saved components outside this operation exist (for example a saved OpenShift Virt VM or RHBK), **Save** asks **What should this run cover?** The choices are **Configure OpenShift only**, **Configure OpenShift plus the selected components**, **Run everything saved (current behavior)**, and **Keep editing**. Keep editing leaves the draft open and saves nothing. The same choices stay on Step 5 **Review** so the scope can be changed while looking at the server plan. Nothing is unselected, and the reviewed plan on Step 5 and Step 6 lists what is included and what is left out.

**Configure OpenShift only** does not deploy RHBK, configure the realm, or install cert-manager unless those operations are selected. Saved RHBK TLS, issuer, namespace, Secret name, verification, and IdM CA settings stay available so Configure OpenShift OAuth can trust an existing in-cluster Keycloak.

### One OpenShift connection

Step 3, this workspace and OpenShift Virt use one connection. An explicit setting for an operation wins, then the Step 3 connection. If Step 3 has no API URL but an imported OpenShift Virt connection does, Preflight suggests it and shows whether the token is set, missing or redacted, and whether TLS verification is off. **Use this connection** copies the address (and a real token) to Step 3 and leaves the VM settings alone. If two components point at different clusters you see the choice. Tokens are never shown.

Checking an option selects bootstrap automation — it does **not** mutate the cluster until bootstrap or Deploy runs. Reuses the same form renderers as wizard Step 3. Seeds draft with `openshift` in `components` for UI only; **Apply to Wizard will not silently add** the OpenShift platform checkbox (protected path).

### When should I use it?
Existing cluster day-2. Agent ISO/PXE belongs under Install OpenShift.

## Deploy preflight UI to OpenShift
<!-- help-id: deploy.preflight_ui -->

### What is it?
Builds/pushes the preflight UI image (optional) and applies `deploy/preflight.yaml`.

### What does it do?
`POST /api/deploy/openshift` using OpenShift API host and token from the form. Polls deploy logs/result. Explicit **Review & Deploy** confirmation only; disabled while bootstrap/deploy already running. Tools tab can call `POST /api/openshift/preflight-status` to detect an existing Deployment/Route/PVC.

### What does it change?
Cluster objects for the preflight UI deployment — not ADO app operators.

### What does it require?
OpenShift API host + token.

## OpenShift API Host
<!-- help-id: openshift.api_host -->

### What is it?
The Kubernetes/OpenShift API URL used by Preflight and bootstrap jobs (for example `https://api.cluster.example:6443`).

### What does it do?
Connection tests, operator lookups, Deploy preflight UI, and generated playbooks authenticate to this host.

## OpenShift Apps Domain
<!-- help-id: openshift.apps_domain -->

### What is it?
The cluster apps/routes domain (for example `apps.cluster.example`).

### What does it do?
When set, routed component hostnames autofill as `<prefix>.<apps_domain>` unless you override a hostname manually.

You can type, paste, replace or clear the field. While it is empty and you have not typed a value, Preflight suggests one from the API URL (`https://api.dev.example.com:6443` suggests `apps.dev.example.com`) and shows it as the placeholder. A value you type is yours: changing the API URL, switching tabs, saving the draft or importing never replaces it.

- **Detect from cluster** reads `ingresses.config.openshift.io/cluster` (a read-only GET, with a fallback to the console route host). It needs the API token. If your value differs from the cluster's, Preflight shows the detected domain and **Use detected domain**. It never overwrites what you typed.
- **Reset to suggested** drops your value and goes back to the suggestion.
- The whole domain is checked when you leave the field or save, not while you type.

## OpenShift API Token
<!-- help-id: openshift.token -->

### What is it?
A bearer token (or kubeadmin/service-account token) with rights to manage the namespaces and operators you select.

### What does it do?
Required for Step 3 OpenShift connection, Test Connection, catalog lookups, and Deploy. An empty token shows a red validation error when OpenShift is in scope.

### How do I create one?
You can paste a token you already have, or use **Generate API Token from Kubeconfig** next to Test OpenShift Connection.

Manual `oc` example (8-hour token; do not use multi-year durations):

```bash
# Create service account
oc create serviceaccount ansible-sa \
  -n kube-system

# Assign cluster role
oc adm policy add-cluster-role-to-user \
  cluster-admin \
  system:serviceaccount:kube-system:ansible-sa

# Generate an 8-hour token
oc create token ansible-sa \
  -n kube-system --duration=8h
```

**Administrative privileges:** the example grants `cluster-admin`. Use appropriately scoped RBAC for production.

**Token expiration:** the requested lifetime is 8 hours. The API server decides the actual expiration. The service account and role binding remain after the token expires.

**Generate from kubeconfig:** upload a kubeconfig that already authenticates to the target cluster (any filename — including extensionless `kubeconfig` or `.kube/config`; contents are validated, not the extension). In-memory token or client-certificate-data only — exec plugins and external file paths are rejected. Preflight shows a review of the exact API URL, context, namespace, service account, role, duration, and create/reuse plan. You must confirm that review before any cluster change. Server-side checks reject a mutated review. Embedded `certificate-authority-data` is used when TLS verification is on; insecure TLS from the form or kubeconfig requires explicit approval and is never applied silently. Conflicting same-name ClusterRoleBindings stop the flow. On partial failure, Preflight reports what was already created and does not roll back. The generated token fills the masked OpenShift API Token field and runs Test Connection; use Show for the usual 30-second remask. The kubeconfig is cleared after success, failure, cancel, or close.

## OpenShift TLS Certificate Verification
<!-- help-id: openshift.skip_tls -->

### What is it?
Whether API calls verify the OpenShift API server certificate.

### What does it do?
Enable skip only for lab clusters with self-signed API certs. Production should verify TLS.

## Generate Catalog Subscriptions
<!-- help-id: feature.catalog_subscriptions -->

### What is it?
**Under Construction.** Operators tab action that would generate OpenShift Subscription manifests from selected catalog PackageManifests.

### What does it do today?
Discover PackageManifests and store selection intent in `component_config.catalog_operators`. **Generate Subscriptions / Install** stays disabled until collection Subscription automation exists.

### When should I use it?
Not yet — leave selections for future wiring, or install operators outside Preflight.

### What happens when I click Generate?
Nothing executable. The control must remain non-executable until implemented.

## Cluster APIs used by this workspace

| Endpoint | Purpose |
|----------|---------|
| `POST /api/openshift/ping` | Test Connection |
| `POST /api/openshift/kubeconfig-inspect` | Preview contexts from an uploaded kubeconfig (no persistence) |
| `POST /api/openshift/generate-sa-token` | Mint an SA token via TokenRequest (mutating; confirmation required) |
| `POST /api/openshift/packagemanifests` | Catalog operator discover (ADO-owned packages excluded) |
| `POST /api/openshift/subscriptions` | Installed Subscription warnings |
| `POST /api/openshift/preflight-status` | Detect existing preflight deploy |
| `POST /api/deploy/openshift` | Run `deploy/deploy.sh` |
