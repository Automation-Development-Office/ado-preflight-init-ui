---
id: grafana-oidc-inherit-fields
component: grafana
status: source-fixed
keywords: grafana oidc issuer, leftover grafana issuer, grafana different keycloak, grafana inherit rhbk, grafana oidc hostname, grafana oidc realm, grafana discover clients, grafana oidc without selecting rhbk
---

# Grafana OIDC Keycloak connection was locked or incomplete

## Problem

Grafana OIDC Auth needed the same Keycloak discovery experience as OpenShift OAuth and AAP. A leftover issuer, a missing realm, or a configured/external mode switch left the operator with a hostname and no editable realm, so Test Connection and Discover Clients could not run.

## Symptoms

- Grafana OIDC issuer does not match the saved Keycloak hostname and realm
- Grafana login against Keycloak fails while OpenShift OAuth on the same Keycloak works
- Grafana OIDC tab shows a Keycloak hostname and an empty realm
- Keycloak URL and realm cannot be edited
- Test Connection or Discover Clients stay disabled
- Discover Clients or Test Connection keeps a previous result after the Keycloak URL, realm or TLS setting changed
- Grafana OIDC asks the operator to select RHBK just to reuse hostname, realm and administrator credentials

## Root cause

A Grafana-only export can omit `component_config.rhbk` and still keep a leftover issuer such as `https://keycloak.apps.example.test/` with `issuer_manual: true` and no `/realms/` path. The form treated that run as configured Keycloak, filled the hostname from the leftover issuer or `keycloak.<apps_domain>`, left the realm empty, and locked both fields. A saved RHBK export can contain both `hostname` and `realm`; those values are used only when they are present on the current form. Legacy aliases `rhbk_hostname`, `ocp_rhbk_hostname`, `rhbk_realm` and `ocp_rhbk_realm` are read when they are the saved keys. The job still must not invent `Dev`, `Prod`, or a default realm name.

## Resolution

Grafana **OIDC Auth** uses one editable Keycloak connection:

- Keycloak URL
- Realm
- Administrator username
- Administrator password
- Skip TLS verification

Saved RHBK hostname, realm and administrator credentials fill empty fields when they are present, even if RHBK is not selected for this run. Every field stays editable. A leftover issuer without `/realms/` fills the Keycloak URL only. The operator types the realm. Inherited administrator credentials are used only for the matching saved Keycloak host. A different URL needs credentials for that destination.

**Test Connection** and **Discover Clients** stay available and report any missing URL, realm, username or password. **Discover Clients** lists existing clients and does not read secrets. **Use Client** reads that client’s existing secret and fills the client ID, secret and complete realm issuer URL. Pasted client ID, secret and issuer still work without discovery. Discovery does not create, change or rotate Keycloak clients.

Uncheck **Install Grafana** to configure OIDC on an existing Grafana. Selecting Grafana OIDC does not add RHBK to the run.

The job does not invent a realm. Generate fails before contacting Keycloak if the configured realm is blank.

## Simpler

Open Grafana OIDC Auth, confirm or edit the Keycloak URL and realm, then Discover Clients or paste the client values. Do not select RHBK only to reuse that connection.

## Discovery

```text
# Preflight Grafana OIDC issuer must be https://<keycloak hostname>/realms/<realm>
# unless a complete issuer was pasted
# generated vars_grafana.yml oidc.issuer must match the Keycloak hostname and realm
# Grafana OIDC job stdout: "Grafana OIDC will read client ... from Keycloak https://.../realms/..."
```

## Verification

Import the live Grafana JSON. Grafana OIDC Auth shows the leftover Keycloak host, an empty editable realm, and explains that Discover Clients needs Realm. After the realm is entered, Test Connection and Discover Clients can run. With a saved RHBK hostname and realm in the same form, those fields fill in and stay editable. **Use Client** fills the client ID, secret and `https://<keycloak-host>/realms/<realm>`.

## Sources

- ado-preflight-redesign/src/App.jsx
- ado-preflight-redesign/src/GrafanaOidcPanel.jsx
- ado-preflight-redesign/src/grafanaOidc.mjs
- ado-preflight-redesign/src/rhbkClients.mjs
- infra.automation_development_office/roles/grafana_install/README.md
- infra.automation_development_office/roles/bootstrap_generate_env_vars/README.md
