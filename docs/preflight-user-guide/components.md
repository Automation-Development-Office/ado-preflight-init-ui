---
keywords: components, component_options, profiles, bootstrap profiles, openshift apps, why select component, readiness, ready, needs configuration, not validated, what do ready needs configuration and not validated mean, acm, grafana, rhbk, cert-manager, gitlab, default ingress, ingress certificate, update_default_ingress, nfs csi, storage class, what happens when i select
---

# Components and profiles

## Component checkboxes
<!-- help-id: components.overview -->

### What is it?
Platform and application selections under Step 1 / Step 3 / Step 4 (`components`, `component_apps`, `component_options`).

### What does it do?
Drives which playbooks, Contoller job templates, and workflows bootstrap generates. Profiles (`BootstrapProfiles`) apply curated app sets per platform group.

### When should I use it?
Select only platforms you will automate. Empty selection blocks Step 4 and fails validation unless Install AAP alone is checked.

### What happens when I select a component?
The catalog marks it selected, opens its configuration tab when available, and shows a readiness badge. Values persist across tab switches. Selection alone never means Ready unless a validator exists and passes.

### What does it change?
Generated `group_vars`, playbooks, JT seeds, and workflow wiring for selected apps. Existing Contoller shared org/inventory/project/EE objects are left alone when already present.

### Related options
See role READMEs under `infra.automation_development_office/roles/*/README.md` in the Assistant for variable-level detail.

## Readiness status
<!-- help-id: components.readiness -->

### What is it?
Step 4 / Review badges: **Ready**, **Needs configuration**, **Not validated**, **Under Construction**.

### What does it do?
- **Ready** — a field validator exists and required fields passed.
- **Needs configuration** — validator found missing or invalid required settings. These can block wizard “components” requirements.
- **Not validated** — no reliable validator yet. The component remains usable; the UI cannot certify readiness.
- **Under Construction** — backend automation is not wired; actions stay non-executable.

### When should I use it?
Use Ready/Needs to finish forms before Bootstrap. Treat Not validated as “proceed carefully,” not “disabled.”

### What does it change?
Display and review messaging only. Bootstrap blockers stay tied to verified `needs` requirements and wizard-level checks (vault, Git URL, platform auth), not to Not validated alone.

## Advanced Cluster Management (ACM)
<!-- help-id: component.acm -->

### What is it?
OpenShift app selection for Advanced Cluster Management.

### What does it do?
Includes ACM install automation in the generated bootstrap (role/JT wiring from `infra.ado`). Optional Multicluster Observability needs S3 bucket, endpoint, access key, and secret key — the payload build rejects incomplete observability settings.

### When should I use it?
When this cluster should run ACM. Enable observability only when Thanos/object storage is ready.

### What happens when I select ACM?
Catalog status becomes Ready for operator-only defaults, or Needs configuration when observability is on without S3 fields. Policy-mode field validation is still incomplete (tracked gap).

### What automation does it affect?
ACM-related Contoller job templates / workflow nodes generated for the OpenShift component set. See the `acm` role README in the collection bundle for variables.

## Grafana
<!-- help-id: component.grafana -->

### What is it?
OpenShift app selection for Grafana.

### What does it do?
Generates Grafana install/configure automation via `infra.ado.install_grafana` (and related bootstrap seeds).

### When should I use it?
When Grafana should be deployed or reconfigured by ADO bootstrap.

### What happens when I select Grafana?
Opens the Grafana form. **Ready** requires an admin password (or API key). Postgres and OIDC add further required fields when those modes are enabled.

## RHBK (Keycloak)
<!-- help-id: component.rhbk -->

### What is it?
OpenShift app selection for Red Hat Build of Keycloak.

### What does it do?
Generates RHBK automation via `infra.ado.install_rhbk`.

### When should I use it?
When Keycloak/RHBK should be installed or configured by ADO, including as an IdP for other apps.

### What happens when I select RHBK?
Opens the RHBK form. **Ready** requires the admin password (or standalone admin password in standalone mode).

## cert-manager
<!-- help-id: component.cert_manager -->

### What is it?
OpenShift app selection for cert-manager.

### What does it do?
Deploys cert-manager. Optionally configures one issuer: IdM ACME, AWS PCA, or custom PEMs. Router wildcard certificates use the separate **Default Ingress Cert** OpenShift option.

### When should I use it?
When cluster certificate automation should be installed. Leave issuers unchecked for operator-only.

### What happens when I select cert-manager?
Operator-only can be **Ready**. Selecting an issuer requires that issuer’s fields (ACME directory URL; AWS ARN + keys; or custom cert/key).

## Configure Default Ingress Certificate
<!-- help-id: component.update_default_ingress -->

### What is it?
OpenShift Networking option (`update_default_ingress`) that replaces the cluster’s default IngressController / router wildcard TLS certificate (`*.apps.<domain>`).

### What does it do?
Uses `infra.automation_development_office.ocp_default_ingress_cert` via Bootstrap playbook seed `playbooks/cert-manager/ado-update-default-ingress-cert-bootstrap.yml` and Contoller JT `ado-openshift-update-default-ingress-cert-bootstrap` (wired in the cert-manager workflow). PEM material is stored under `component_config.cert_manager` as `ingress_tls_crt`, `ingress_tls_key`, and optional `ingress_ca_crt` (when trust CA cluster-wide is enabled).

### When should I use it?
When the OpenShift apps domain should present a known wildcard (or SAN) certificate you supply — separate from installing the cert-manager operator or configuring issuers.

### What happens when I select Configure Default Ingress Certificate?
Step 4 marks the option selected, opens the Default Ingress Cert form, and keeps `cert_manager` in `component_apps` so Bootstrap can generate the related workflow node. **Ready** requires the TLS certificate and private key PEMs (and CA PEM when trust CA is on). Selecting the option alone does **not** change the cluster until Contoller (or local playbook) runs that JT after Git publish + project sync.

### Generate Only vs live Bootstrap vs cluster apply
- **Generate Only / Simulation** — writes playbooks, `group_vars`, and Contoller YAML artifacts; does not apply Contoller objects or change OpenShift.
- **Live Bootstrap with Using AAP** — generates artifacts and applies Contoller inventory/project/JT/workflow objects (even when Git auto-push is off).
- **Cluster certificate change** — happens when the Update Default Ingress Certificate job/workflow runs against the OpenShift API (after publish/sync), not merely because Step 6 finished scaffolding.

### How do I verify?
Confirm an `*.apps.<domain>` route presents the uploaded certificate. If trust CA was enabled, confirm `Proxy/cluster` trustedCA points at the ConfigMap created by the role.

## Storage class / NFS CSI
<!-- help-id: component.storage_class -->

### What is it?
OpenShift Storage option that installs NFS CSI (`infra.automation_development_office.ocp_nfs_storage`) and/or Synology iSCSI CSI from the Storage class form.

### What does it do?
Bootstrap expands enabled drivers to `component_options` tokens `nfs_csi` / `iscsi_csi`. Contoller / local playbook: `playbooks/openshift/ado-install-nfs-csi-bootstrap.yml`.

### What happens when I select Storage class?
Configure NFS server/share (and optional StorageClass name). App PVC fields only look up an existing StorageClass after the driver is installed.

## GitLab
<!-- help-id: component.gitlab -->

### What is it?
OpenShift app selection for GitLab.

### What does it do?
Generates GitLab automation via `infra.ado.install_gitlab`.

### When should I use it?
When GitLab should be deployed or reconfigured by ADO bootstrap.

### What happens when I select GitLab?
Opens the GitLab form. **Ready** requires a root/admin password.
