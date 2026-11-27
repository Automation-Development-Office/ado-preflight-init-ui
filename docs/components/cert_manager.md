---
title: Certificate Manager
component: cert_manager
keywords: certificate manager, cert_manager, ocp_awspca, ocp_cert_manager, ocp_default_ingress_cert, ocp_routes, openshift
---

# Certificate Manager
<!-- help-id: component.cert_manager -->

Installs cert-manager on OpenShift and, optionally, one certificate issuer (IdM ACME, AWS Private CA, or custom).

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** Certificate Manager (`cert_manager`)
- **Type:** Catalog component · Step 4 category **Operators**
- **Offered under:** OpenShift
- **Readiness badge:** **Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Select **Certificate Manager** to deploy the cert-manager operator. Tick at most one issuer option to also configure it: **IdM ACME**, **AWS PCA**, or **Custom cert**. Leave all unticked for an operator-only install.

Replacing the router's wildcard certificate is a different component: **Configure Default Ingress Certificate** (see [update_default_ingress](update_default_ingress.md)).

## Prerequisites

- OpenShift API URL and token (Step 3 OpenShift tab).
- IdM ACME: the ACME directory URL of your IdM server.
- AWS PCA: the private CA ARN and AWS access keys.
- Custom cert: the certificate and private key PEMs.

<!-- generated:begin required-fields -->
## Required fields

With the default form values this component is **Ready**: no field is missing.
Enabling options can add required fields; the Step 4 badge lists whatever is currently missing.
<!-- generated:end required-fields -->

<!-- generated:begin field-reference -->
## Field reference

Labelled inputs on this component's form, with the help text the UI shows next to them and the form default.

| Field | Preflight JSON path | Default | Required now | Help shown in the UI |
| --- | --- | --- | --- | --- |
| IdM ACME Directory URL | `component_config.cert_manager.idm_acme_directory_url` | — | No | — |
| IdM CA Bundle Path (optional override) | `component_config.cert_manager.idm_ca_bundle_file` | — | No | — |
| AWS PCA Namespace | `component_config.cert_manager.awspca_namespace` | `cert-manager` | No | — |
| AWS PCA Secret Name | `component_config.cert_manager.awspca_secret_name` | — (secret; never shown) | No | — |
| AWS PCA Issuer Name | `component_config.cert_manager.awspca_issuer_name` | `awspca-clusterissuer` | No | — |
| AWS Region | `component_config.cert_manager.awspca_region` | `us-gov-west-1` | No | — |
| AWS PCA ARN | `component_config.cert_manager.awspca_pca_arn` | — | No | — |
| AWS Access Key ID | `component_config.cert_manager.awspca_access_key_id` | — (secret; never shown) | No | — |
| AWS Secret Access Key | `component_config.cert_manager.awspca_secret_access_key` | — (secret; never shown) | No | — |

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `component_config.cert_manager.hostname` | — |
| `component_config.cert_manager.storage` | — |
| `component_config.cert_manager.replicas` | `1` |
| `component_config.cert_manager.mode` | `cert` |
| `component_config.cert_manager.tls_crt` | — (secret; never shown) |
| `component_config.cert_manager.tls_key` | — (secret; never shown) |
| `component_config.cert_manager.idm_ca_bundle_filename` | — |
| `component_config.cert_manager.idm_ca_bundle_content_base64` | — |
| `component_config.cert_manager.update_default_ingress` | `false` |
| `component_config.cert_manager.trust_ca_clusterwide` | `true` |
<!-- generated:end field-reference -->

<!-- generated:begin options -->
## Options

Checkboxes saved under `component_options.cert_manager` in the preflight JSON:

- IdM ACME (`idm_acme`)
- AWS PCA (`aws_pca`)
- Custom cert (`custom`)
<!-- generated:end options -->

<!-- generated:begin collection-defaults -->
## Collection defaults

Values the bundled collection resolves for `cert_manager` (`components_defaults` in the `bootstrap_resolve_component` role) when nothing else sets them. Secrets are never listed.

| Variable | Default |
| --- | --- |
| `acs_central_name` | `central` |
| `acs_namespace` | `stackrox` |
| `cert_manager_root_ca_awspca_cert_file` | `intermediate-ca.crt` |
| `cert_manager_root_ca_awspca_chain_file` | `intermediate-ca.chain.crt` |
| `cert_manager_root_ca_awspca_csr_file` | `intermediate-ca.csr` |
| `cert_manager_root_ca_awspca_domain_cn` | — |
| `cert_manager_root_ca_awspca_enabled` | `false` |
| `cert_manager_root_ca_awspca_key_file` | `intermediate-ca.key` |
| `cert_manager_root_ca_awspca_pca_arn` | — |
| `cert_manager_root_ca_awspca_region` | `us-gov-east-1` |
| `cert_manager_root_ca_awspca_signing_algorithm` | `SHA384WITHRSA` |
| `cert_manager_root_ca_awspca_template_arn` | `arn:aws-us-gov:acm-pca:::template/SubordinateCACertificate_PathLen0/V1` |
| `cert_manager_root_ca_awspca_validity_days` | `365` |
| `cert_manager_root_ca_awspca_workdir` | `/tmp/cert-manager-awspca` |
| `cert_manager_root_ca_is_cluster_issuer` | `true` |
| `cert_manager_root_ca_issuer_name` | `root-ca-issuer` |
| `name_space` | `cert-manager` |
| `operator_channel` | `stable-v1` |
| `operator_csv_contains` | `cert-manager-operator` |
| `operator_deployment_pattern` | `cert-manager-operator-controller-manager` |
| `operator_name` | `openshift-cert-manager-operator` |
| `operator_name_substring` | `cert-manager-operator` |
| `operator_namespace` | `cert-manager-operator` |
| `operator_source` | `redhat-operators` |
| `operator_source_namespace` | `openshift-marketplace` |
| `operator_subscription_namespace` | `cert-manager-operator` |
| `operatorgroup` | `cert-manager-operator` |
| `trust_ca_clusterwide` | `true` |
| `update_default_ingress` | `false` |
<!-- generated:end collection-defaults -->

<!-- generated:begin connectivity -->
## Connected and disconnected

Step 1 **Deployment Connectivity** (`connected` or `disconnected`) is recorded once for the whole run. In this UI it controls whether public Ansible Galaxy can be selected in Step 3; it does not change this component's form.

This component installs the operator `openshift-cert-manager-operator` from channel `stable-v1` using catalog source `redhat-operators` in `openshift-marketplace`, subscribed in namespace `cert-manager-operator`.
On a disconnected cluster that catalog source (and the images it references) must already be mirrored and available; ADO does not mirror content for you.
<!-- generated:end connectivity -->

<!-- generated:begin what-runs -->
## What runs

Controller job templates the bundled collection maps to this component. Bootstrap generates the templates whose map key is part of your selection (options can add keys).

| Job template | Playbook seed | Roles |
| --- | --- | --- |
| ADO \| Configure IDM ACME ClusterIssuer | `playbooks/cert-manager/ado-configure-idm-acme-clusterissuer.yml` | — |
| ADO \| Deploy cert-manager | `playbooks/cert-manager/ado-deploy-and-configure-bootstrap.yml` | `ocp_cert_manager`, `ocp_routes` |
| ADO \| Deploy AWSPCA Cert Manager | `playbooks/cert-manager/ado-install-and-configure-awspca-bootstrap.yml` | `ocp_awspca` |
| ADO \| Update Default Ingress Certificate | `playbooks/cert-manager/ado-update-default-ingress-cert-bootstrap.yml` | `ocp_default_ingress_cert` |

Roles used (collection 2.1.4): `ocp_awspca`, `ocp_cert_manager`, `ocp_default_ingress_cert`, `ocp_routes`. Each role's README is in the bundle: search the role name in **Documentation**.
<!-- generated:end what-runs -->

## What happens on run

**Run Bootstrap** generates the job templates under **What runs**: **Deploy cert-manager** (roles `ocp_cert_manager`, `ocp_routes`), plus **Configure IDM ACME ClusterIssuer** or **Deploy AWSPCA Cert Manager** when you tick those issuers. Nothing is deployed until the job (or generated playbook) runs.

## Verify

- Step 4 badge reads **Ready**. Operator-only is Ready with no extra fields; a ticked issuer adds that issuer's required fields.
- After the job runs: the cert-manager pods are running and, if you chose an issuer, the ClusterIssuer exists.

## Troubleshooting

- **Attention Needed** after ticking an issuer — fill that issuer's fields (ACME URL; AWS ARN and keys; or certificate and key).
- Wildcard router certificate not changing — that is [update_default_ingress](update_default_ingress.md), not this component.
- [Troubleshooting](../preflight-user-guide/troubleshooting.md).

<!-- generated:begin status -->
## Implementation status

**Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
<!-- generated:end status -->
