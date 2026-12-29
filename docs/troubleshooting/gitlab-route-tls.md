---
id: gitlab-route-tls
component: infra.automation_development_office.gitlab_install
status: source-fixed
keywords: gitlab, tls, route, edge, cert-manager, issuer, clusterissuer, ingress certificate, existing tls secret, does not terminate tls, certificate secret alone, selected tls certificate, envoyproxy, envoy gateway, gitlab gateway api, openshift routes require global.gatewayapi
---

# GitLab hostname is not served with the selected TLS certificate

## Problem

GitLab installed, but the OpenShift Route did not terminate TLS with the certificate mode selected in Preflight.

## Symptoms

- The job fails with `GitLab Route for <hostname> is missing or does not terminate TLS`.
- The job fails because the Route does not contain the selected TLS certificate.
- GitLab stays unready with an error about `EnvoyProxy` or Gateway API resources.
- cert-manager was expected, but no issuer was selected.

## Root cause

An OpenShift Route is the TLS endpoint. Creating a Kubernetes TLS Secret does not configure the Route. cert-manager is used only when it is selected. ADO does not select cert-manager because it is installed or because another component uses it.

GitLab chart 10 defaults to Gateway API with Envoy and creates no Ingress objects. Earlier ADO releases left that default in place, so OpenShift had nothing to turn into Routes.

## Resolution

1. Leave TLS at **OpenShift ingress certificate** unless you need a custom certificate.
2. For cert-manager, choose **cert-manager**, discover issuers, and select an Issuer or ClusterIssuer. If cert-manager is installed in the same Preflight run, GitLab waits for the cert-manager CRD and Certificate readiness.
3. For an existing Secret or a manual PEM, select that mode and provide the Secret or certificate pair.
4. For Envoy or Gateway API errors, use an ADO collection with this fix. It disables Gateway API and Envoy and enables Ingress. Do not install an ingress controller or Gateway API CRDs for this.
5. Re-run bootstrap. ADO verifies Route termination and, for custom certificates, copies the certificate onto the Route.

## Discovery

In Preflight, use Step 4 → GitLab → **Discover issuers and TLS secrets**. Discovery lists Issuer, ClusterIssuer, and `kubernetes.io/tls` Secrets. It does not change the TLS mode.

## Verification

Source tests cover TLS discovery, Route verification tasks, and Helm-rendered Ingress objects for charts 9.x and 10.x in every TLS mode. Runtime verification needs a collection rebuild and an operator restart of Preflight Init.

## Sources

- `ado/plugins/filter/gitlab_install.py`
- `ado/roles/gitlab_install/tasks/configure-gitlab-tls.yml`
- `ado/roles/gitlab_install/tasks/wait-gitlab-ready.yml`
- `ado-preflight-redesign/src/gitlabInstallDiscovery.mjs`
