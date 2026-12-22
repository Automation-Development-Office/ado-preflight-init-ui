---
id: rhbk-oauth-inherit-fields
component: ado-preflight-ui
status: source-fixed
keywords: inherited from rhbk, oauth hostname, rhbk tab, realm not selected, storage class, install rhbk selected, conflicting keycloak hostname, existing keycloak connection, two keycloak hostnames, blank rhbk realm
---

# RHBK and OpenShift OAuth showed conflicting Keycloak settings

## Problem

The RHBK tab showed fields for options that were not checked, including Realm and Install storage when only Client was selected. The OpenShift OAuth tab also allowed a Keycloak hostname override, so a leftover value could point OAuth at a different Keycloak than the RHBK tab.

## Symptoms

- I should only see realm if realm is selected
- only see storage if install rhbk is selected
- hostname on keycloak tab and oauth don't match
- RHBK tab shows one Keycloak host and OAuth Effective uses another
- Client-only still shows install storage, replicas, TLS, or metrics
- Realm creation fields appear when Realm is unchecked
- ADO | Deploy RHBK Client succeeded, but Configure OAuth/RHBK failed because the client was not found in realm myrealm
- RHBK hostname is a different cluster than the OAuth hostname
- RHBK realm field is blank while OAuth realm is myrealm

## Root cause

RHBK OpenShift install fields were shown whenever Standalone was off, not when **Install RHBK** was checked. OAuth treated `openshift.oauth_rhbk.keycloak_hostname`, realm, and admin values as overrides of the RHBK connection. A leftover OAuth hostname/realm therefore searched a different Keycloak than `ADO | Deploy RHBK Client`. A blank RHBK realm was filled from the environment name (`Dev`) or `myrealm`, so Client-only could create the client in a realm the operator never typed.

## Resolution

On Preflight → RHBK (Keycloak) Options, check only the operations you want. Each checked option reveals its configuration. Unchecked options stay hidden.

Client-only still needs an **Existing Keycloak connection** (hostname, existing realm name, admin credentials). That is not Realm creation and not an install.

When RHBK is selected, OpenShift OAuth inherits that connection. Edit hostname, realm, and admin credentials on the RHBK tab. The OAuth tab keeps IdP name, OpenShift OIDC client ID, mapping method, scopes, TLS verification, and client-secret retrieval. A compact **Inherited from RHBK** line shows the hostname, realm, and admin user because those fields are not repeated on this tab. The longer explanation is on the **Keycloak Configuration** help icon.

When RHBK is not selected, the OAuth tab shows its own Keycloak hostname, realm, and admin fields. Those visible fields replace the inherited summary.

The OpenShift OIDC client ID must be an existing confidential client in that realm. It is not auto-picked from an unrelated client.

Client-only still needs the existing realm name even when Realm creation is unselected. Generate fails before contacting Keycloak if that field is blank.

For a different external Keycloak, leave RHBK unselected and fill the OAuth tab.

## Simpler

Check only the RHBK boxes you need. OAuth uses the same Keycloak as the RHBK tab when RHBK is selected.

## Discovery

```text
# Confirm RHBK options and that OAuth has no leftover connection override
# component_options.rhbk lists only the checked operations
# with RHBK selected, openshift.oauth_rhbk should not keep keycloak_hostname, realm, admin_user, or admin_password
# generated vars_rhbk.yml: rhbk_hostname, rhbk_realm, and openshift_oidc_auth.issuer must share that host and realm
```

## Verification

With only Client checked, Preflight shows Existing Keycloak connection and Client settings. Install storage, replicas, TLS, metrics, exporter, and Realm creation are hidden. The OAuth tab shows a compact Inherited from RHBK line with the RHBK hostname and realm. Generated `rhbk_hostname` / `rhbk_realm` match `openshift_oidc_auth.issuer`.

## Sources

- ado-preflight-ui/src/App.jsx
- ado-preflight-ui/src/rhbkClients.mjs
- infra.automation_development_office/roles/bootstrap_generate_env_vars/README.md
- infra.automation_development_office/roles/rhbk_client/README.md
- infra.automation_development_office/roles/ocp_oidc_auth/README.md
