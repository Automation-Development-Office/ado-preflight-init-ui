---
id: gitlab-route-tls
component: infra.automation_development_office.gitlab_install
status: source-fixed
keywords: gitlab, tls, route, edge, cert-manager, issuer, clusterissuer, ingress certificate, existing tls secret, does not terminate tls, certificate secret alone, selected tls certificate
---

# GitLab hostname is not served with the selected TLS certificate

## Problem

GitLab installed, but the OpenShift Route did not terminate TLS with the certificate mode selected in Preflight.

## Symptoms

- The job fails with `GitLab Route for <hostname> is missing or does not terminate TLS`.
- The job fails because the Route does not contain the selected TLS certificate.
- cert-manager was expected, but no issuer was selected.

## Root cause

An OpenShift Route is the TLS endpoint. Creating a Kubernetes TLS Secret does not configure the Route. cert-manager is used only when it is selected. ADO does not select cert-manager because it is installed or because another component uses it.

## Resolution

1. Leave TLS at **OpenShift ingress certificate** unless you need a custom certificate.
2. For cert-manager, choose **cert-manager**, discover issuers, and select an Issuer or ClusterIssuer. If cert-manager is installed in the same Preflight run, GitLab waits for the cert-manager CRD and Certificate readiness.
3. For an existing Secret or a manual PEM, select that mode and provide the Secret or certificate pair.
4. Re-run bootstrap. ADO verifies Route termination and, for custom certificates, copies the certificate onto the Route.

## Discovery

In Preflight, use Step 4 → GitLab → **Discover issuers and TLS secrets**. Discovery lists Issuer, ClusterIssuer, and `kubernetes.io/tls` Secrets. It does not change the TLS mode.

## Verification

Source tests cover TLS discovery and Route verification tasks. Runtime verification needs a collection rebuild and an operator restart of Preflight Init.

## Sources

- `ado/roles/gitlab_install/tasks/configure-gitlab-tls.yml`
- `ado/roles/gitlab_install/tasks/wait-gitlab-ready.yml`
- `ado-preflight-redesign/src/gitlabInstallDiscovery.mjs`
