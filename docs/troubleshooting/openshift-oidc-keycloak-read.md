---
id: openshift-oidc-keycloak-read
component: infra.automation_development_office.ocp_oidc_auth
status: source-fixed
keywords: keycloak, rhbk, oauth_rhbk, ocp_oidc_auth, oidc, realm, realm not found, realm does not exist, client not found, client didn't exist, client does not exist, missing client, missing realm, confidential client, verify_ssl, TLS, certificate, self-signed, CERTIFICATE_VERIFY_FAILED, hostname, https, idm-acme, ca.crt, trust
---

# OpenShift OIDC cannot read the Keycloak client

## Problem

`ADO | Configure OAuth/RHBK in OpenShift` (`ocp_oidc_auth`) only **reads** an existing Keycloak realm and confidential client secret. It does not create a realm or a client. TLS verification is on by default. A wrong hostname, untrusted certificate, missing realm, or missing client stops the job before OpenShift OAuth is changed.

## Symptoms

- `Keycloak TLS certificate verification failed`
- `certificate verify failed` or `CERTIFICATE_VERIFY_FAILED` or `self-signed certificate in certificate chain`
- `Keycloak realm '<realm>' does not exist`
- `Realm not found.`
- `Keycloak did not allow user '<user>' to list clients in realm '<realm>' (HTTP 404)`
- `Keycloak client '<id>' not found in realm '<realm>'`
- client not found in realm
- Preflight OAuth / RHBK Keycloak hostname contains `http://`, `https://`, or a trailing `/`

## Root cause

The job talks to Keycloak with the hostname, realm, client ID, and admin credentials from Preflight Step 2 → OAuth / RHBK.

- **TLS (historical gap).** Older builds discovered a CA for the OpenShift oauth-server ConfigMap *after* the Keycloak client-secret HTTPS calls. With cert-manager / IdM ACME (`ClusterIssuer/idm-acme`), Ansible verified against the process trust store only and failed with `CERTIFICATE_VERIFY_FAILED` even though the Keycloak TLS Secret / IdM CA was available on the cluster.
- **TLS (current).** The role discovers a CA trust bundle **before** API calls (explicit `ocp_oidc_auth_ca_pem`, `idm_ca_bundle_pem`, Keycloak Secret `ca.crt` / `tls.crt` intermediates, cert-manager issuer ACME `caBundle`, then default ingress CA). Verification stays on. A leaf-only `tls.crt` is never used as a trust anchor.
- **Realm / client / hostname.** Unchanged: the role does not create realms or clients; hostname is the route host only.

## Resolution

1. Rebuild/ship the collection that includes `ocp_oidc_auth` trust discovery (`resolve_keycloak_trust.yml` + `tls_trust_bundle` filter). Redeploy Preflight / refresh the EE, then **re-run only** Configure OAuth/RHBK (RHBK install can stay as-is if it already succeeded).
2. Confirm Keycloak hostname (host only), realm, and confidential client ID on Preflight Step 2 → OAuth / RHBK.
3. Keep **Verify Keycloak TLS certificate** checked. For IdM ACME, ensure `idm_ca_bundle_pem` is in generated vars and/or the Keycloak TLS Secret has `ca.crt`. Do not uncheck verify for production.
4. If trust still fails, the assert message includes `trust source=…`. Fix that source (Secret `ca.crt`, IdM CA PEM, or `ocp_oidc_auth_ca_pem`) and rerun.

## Simpler

Point OAuth at an existing Keycloak realm and confidential client. Keep TLS verify on. After the collection fix, ADO should pick up the IdM / cert-manager CA automatically for both the Ansible Keycloak calls and the OpenShift oauth-server CA ConfigMap.

## Discovery

```text
# Job stdout: search for
# Keycloak TLS trust source=
# Keycloak TLS certificate verification failed
# Keycloak realm '…' does not exist
# Keycloak client '…' not found in realm
```

On the cluster (read-only):

```bash
oc -n keycloak get secret keycloak-tls-secret -o jsonpath='{.data.ca\.crt}' | base64 -d | openssl x509 -noout -subject
oc get clusterissuer idm-acme -o jsonpath='{.status.conditions[?(@.type=="Ready")].status}{"\n"}'
```

## Verification

Job recap `failed=0`, stdout shows a non-`none` trust source when using a private CA, and OpenShift OAuth gains the Keycloak IdP. Status `source-fixed` until a runtime OAuth retest is recorded.

## Sources

- infra.automation_development_office/roles/ocp_oidc_auth/README.md
- infra.automation_development_office/roles/ocp_oidc_auth/tasks/resolve_keycloak_trust.yml
- infra.automation_development_office/plugins/filter/tls_trust_bundle.py
