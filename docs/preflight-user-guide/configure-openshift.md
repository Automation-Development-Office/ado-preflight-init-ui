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
<!-- help-id: component.update_default_ingress -->

### What is it?
Day-2 OpenShift option to replace the default IngressController TLS certificate.

### What does it do?
Same contract as Step 4: PEMs under `component_config.cert_manager`, role `infra.automation_development_office.ocp_default_ingress_cert`, playbook `ado-update-default-ingress-cert-bootstrap.yml`. Does not mutate the cluster until the Contoller JT/workflow (or local playbook) runs.

## Storage class (NFS CSI)
<!-- help-id: component.storage_class -->

### What is it?
Install NFS CSI and/or Synology iSCSI CSI StorageClasses for the cluster.

### What does it do?
Maps to `infra.automation_development_office.ocp_nfs_storage` and sibling iSCSI automation. Require `nfs_server` / `nfs_share` when NFS is enabled.
- **Operators** — ADO-supported apps (ACM, GitOps, ACS, cert-manager, Virt, …) are **Available**. Catalog PackageManifest discover + selection/config is **Available**; **Generate Subscriptions / Install** is **Under Construction** until collection Subscription automation exists (`component_config.catalog_operators` stores intent). Optional ACM/YAML **deployment outputs** (view equivalent manifests, downloadable ACM policy packages) are **Tabled** on the [ADO Product Roadmap](ado-product-roadmap.md) — not part of this workspace yet.
- **Tools** — Deploy ADO Preflight Init (namespace/route/image preview, detect existing deployment, confirm modal) plus draft review.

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

## OpenShift API Token
<!-- help-id: openshift.token -->

### What is it?
A bearer token (or kubeadmin/service-account token) with rights to manage the namespaces and operators you select.

### What does it do?
Required for Step 3 OpenShift connection, Test Connection, catalog lookups, and Deploy. An empty token shows a red validation error when OpenShift is in scope.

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
| `POST /api/openshift/packagemanifests` | Catalog operator discover (ADO-owned packages excluded) |
| `POST /api/openshift/subscriptions` | Installed Subscription warnings |
| `POST /api/openshift/preflight-status` | Detect existing preflight deploy |
| `POST /api/deploy/openshift` | Run `deploy/deploy.sh` |
