---
title: Configure Default Ingress Certificate
component: update_default_ingress
keywords: configure default ingress certificate, update_default_ingress, ocp_default_ingress_cert, openshift
---

# Configure Default Ingress Certificate
<!-- help-id: component.update_default_ingress -->

Replaces the OpenShift default IngressController certificate (the router wildcard for the apps domain) with a certificate you supply.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** Configure Default Ingress Certificate (`update_default_ingress`)
- **Type:** OpenShift configuration option · Step 4 category **OpenShift configuration**
- **Offered under:** OpenShift
- **Readiness badge:** **Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Select **Configure Default Ingress Certificate** to make `*.apps.<domain>` routes present a certificate you provide. The `ocp_default_ingress_cert` role replaces the default IngressController certificate and can trust the issuing CA cluster-wide through `Proxy/cluster` `trustedCA`.

It is separate from installing the cert-manager operator or configuring an issuer ([cert_manager](cert_manager.md)). The PEM values are stored under `component_config.cert_manager` (`ingress_tls_crt`, `ingress_tls_key`, `ingress_ca_crt`).

## Prerequisites

- OpenShift API URL and token (Step 3 OpenShift tab).
- A PEM certificate and private key for the wildcard (or SAN) certificate, and the issuing CA PEM when you trust the CA cluster-wide.

<!-- generated:begin required-fields -->
## Required fields

With the default form values the Step 4 validator reports these fields as missing (**Attention Needed**).
Enabling options can add more; the badge always lists the current gaps.

- Ingress wildcard TLS certificate
- Ingress wildcard TLS private key
- Ingress issuing CA / chain
<!-- generated:end required-fields -->

<!-- generated:begin field-reference -->
## Field reference

No labelled text inputs for this component were found in the form source.

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `component_config.cert_manager.ingress_tls_crt` | — (secret; never shown) |
| `component_config.cert_manager.ingress_tls_key` | — (secret; never shown) |
| `component_config.cert_manager.ingress_ca_crt` | — (secret; never shown) |
<!-- generated:end field-reference -->

<!-- generated:begin connectivity -->
## Connected and disconnected

Step 1 **Deployment Connectivity** (`connected` or `disconnected`) is recorded once for the whole run. In this UI it controls whether public Ansible Galaxy can be selected in Step 3; it does not change this component's form.

No operator subscription is recorded for this component in the collection defaults. Check the role README for any image, package, or content sources it needs.
<!-- generated:end connectivity -->

<!-- generated:begin what-runs -->
## What runs

Controller job templates the bundled collection maps to this component. Bootstrap generates the templates whose map key is part of your selection (options can add keys).

| Job template | Playbook seed | Roles |
| --- | --- | --- |
| ADO \| Update Default Ingress Certificate | `playbooks/cert-manager/ado-update-default-ingress-cert-bootstrap.yml` | `ocp_default_ingress_cert` |

Roles used (collection 2.1.4): `ocp_default_ingress_cert`. Each role's README is in the bundle: search the role name in **Documentation**.
<!-- generated:end what-runs -->

## What happens on run

Selecting the option keeps `cert_manager` in the selected apps so Bootstrap generates the **Update Default Ingress Certificate** job template (`ado-openshift-update-default-ingress-cert-bootstrap`) and its playbook seed.

| Action | Effect |
|---|---|
| Run Bootstrap with Simulation Mode | Generates files only. Nothing in Controller or OpenShift changes. |
| Run Bootstrap with Using AAP | Generates files and applies the Controller objects, including this job template. |
| The job template (or generated playbook) runs | The cluster certificate changes. This is the only step that touches OpenShift. |

## Verify

- Step 4 badge reads **Ready** (certificate, key, and CA present).
- After the job runs: a route under the apps domain presents the certificate you supplied.
- If you trusted the CA cluster-wide: `Proxy/cluster` `trustedCA` points at the ConfigMap the role created.

## Troubleshooting

- **Attention Needed: Ingress wildcard TLS certificate / private key / issuing CA** — paste the PEM text into the three fields.
- Routes still show the old certificate — the job template has not run yet. Bootstrap only generates it.
- See [Configure OpenShift](../preflight-user-guide/configure-openshift.md#configure-default-ingress-certificate) and [Troubleshooting](../preflight-user-guide/troubleshooting.md).

<!-- generated:begin status -->
## Implementation status

**Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
<!-- generated:end status -->
