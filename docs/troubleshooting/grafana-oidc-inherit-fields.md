---
id: grafana-oidc-inherit-fields
component: grafana
status: source-fixed
keywords: grafana oidc issuer, leftover grafana issuer, grafana different keycloak, grafana inherit rhbk, grafana oidc hostname, grafana oidc realm, grafana discover clients, grafana oidc without selecting rhbk
---

# Grafana OIDC used a different Keycloak than RHBK / OpenShift OAuth

## Problem

Grafana OIDC Auth was selected with RHBK, but the Grafana job read a leftover issuer or leftover `ocp_rhbk_hostname` and talked to a different Keycloak than `ADO | Deploy RHBK Client` and OpenShift OAuth. Grafana OIDC also required RHBK to be selected for execution before it could reuse that Keycloak configuration.

## Symptoms

- Grafana OIDC issuer does not match the saved Keycloak hostname and realm
- Grafana login against Keycloak fails while OpenShift OAuth on the same Keycloak works
- Grafana OIDC job looks up the client in realm `Dev` or `myrealm` when the RHBK realm field was blank
- Leftover `https://keycloak...` from an earlier JSON import stays in Grafana OIDC Issuer URL
- Grafana OIDC asks the operator to select RHBK just to reuse hostname, realm and administrator credentials
- Discover Clients or Test Connection keeps a previous result after the Keycloak URL, realm or TLS setting changed

## Root cause

Grafana OIDC used leftover `oidc.issuer` / `ocp_rhbk_hostname` instead of the saved Keycloak connection. A blank RHBK realm was filled from the environment name (`Dev`) or `myrealm`. Mapping method is OpenShift-only and does not apply to Grafana. Execution-scope pruning also dropped saved RHBK configuration when RHBK was not selected, so Grafana could not reuse it.

## Resolution

Grafana **OIDC Auth** has three Keycloak modes:

- **Use configured Keycloak / RHBK** reuses the saved RHBK hostname, realm and administrator credentials. RHBK does not need to be selected for this run. The Grafana OIDC tab shows **Inherited from saved RHBK configuration**.
- **Use external Keycloak** takes a different URL, realm and administrator credentials. Inherited RHBK credentials are not sent to a different host.
- **Manual OIDC configuration** keeps the pasted client ID, secret and issuer URL.

**Test Connection** and **Discover Clients** reuse the same read-only Keycloak discovery used by Configure OpenShift OAuth and Configure AAP. Selecting a discovered client fills the Grafana client ID and issuer URL. **Allow retrieval of existing client secret** is opt-in. Discovery does not create, change or rotate Keycloak clients. A missing or incompatible redirect URI is reported; Preflight does not edit Keycloak.

Typing a different issuer sets a manual override. Changing the Keycloak URL, realm, TLS setting or administrator credentials clears the previous discovery result.

Uncheck **Install Grafana** to configure OIDC on an existing Grafana. Selecting Grafana OIDC does not add RHBK to the run.

The job does not invent a realm. Generate fails before contacting Keycloak if the configured realm is blank.

## Simpler

Use the saved Keycloak configuration on Grafana OIDC. Do not select RHBK only to reuse that connection, and do not leave a leftover issuer from another cluster.

## Discovery

```text
# Preflight Grafana OIDC issuer must be https://<keycloak hostname>/realms/<realm>
# unless issuer_manual is true or Manual OIDC configuration is selected
# generated vars_grafana.yml oidc.issuer must match the saved Keycloak hostname and realm
# Grafana OIDC job stdout: "Grafana OIDC will read client ... from Keycloak https://.../realms/..."
```

## Verification

Select Grafana → OIDC Auth without selecting RHBK. With a saved RHBK hostname and realm, the Grafana OIDC tab shows Inherited from saved RHBK configuration. Generated `oidc.issuer` matches that host and realm. **Discover Clients** lists the existing client and reports whether a redirect URI covers `https://<grafana-host>/login/generic_oauth`. A leftover issuer from another Keycloak is replaced unless you edited the issuer field or chose Manual OIDC configuration.

## Sources

- ado-preflight-ui/src/App.jsx
- ado-preflight-ui/src/GrafanaOidcPanel.jsx
- ado-preflight-ui/src/grafanaOidc.mjs
- ado-preflight-ui/src/rhbkClients.mjs
- infra.automation_development_office/roles/grafana_install/README.md
- infra.automation_development_office/roles/bootstrap_generate_env_vars/README.md
