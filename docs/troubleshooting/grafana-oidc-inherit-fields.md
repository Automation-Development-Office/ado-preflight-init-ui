---
id: grafana-oidc-inherit-fields
component: grafana
status: source-fixed
keywords: grafana oidc issuer, leftover grafana issuer, grafana different keycloak, grafana inherit rhbk, grafana oidc hostname, grafana oidc realm
---

# Grafana OIDC used a different Keycloak than RHBK / OpenShift OAuth

## Problem

Grafana OIDC Auth was selected with RHBK, but the Grafana job read a leftover issuer or leftover `ocp_rhbk_hostname` and talked to a different Keycloak than `ADO | Deploy RHBK Client` and OpenShift OAuth.

## Symptoms

- Grafana OIDC issuer does not match the RHBK hostname and realm
- Grafana login against Keycloak fails while OpenShift OAuth on the same run works
- Grafana OIDC job looks up the client in realm `Dev` or `myrealm` when the RHBK realm field was blank
- Leftover `https://keycloak...` from an earlier JSON import stays in Grafana OIDC Issuer URL
- Grafana OIDC fetches the client secret from a different host than the RHBK tab

## Root cause

Grafana OIDC used leftover `oidc.issuer` / `ocp_rhbk_hostname` instead of the RHBK connection for this run. A blank RHBK realm was filled from the environment name (`Dev`) or `myrealm`. Mapping method is OpenShift-only and does not apply to Grafana.

## Resolution

When RHBK is selected, Grafana OIDC inherits hostname, realm, and issuer from the RHBK tab. Edit those on Preflight → RHBK. The Grafana OIDC tab shows **Inherited from RHBK**. Typing a different issuer sets a manual override.

When RHBK is not selected, paste Grafana's issuer URL and client secret on the Grafana OIDC tab. The job does not invent a realm.

Client-only still needs the existing realm name. Generate fails before contacting Keycloak if that field is blank.

## Simpler

With RHBK selected, Grafana OIDC uses the same Keycloak as the RHBK tab. Do not leave a leftover issuer from another cluster.

## Discovery

```text
# Preflight Grafana OIDC issuer must be https://<rhbk hostname>/realms/<rhbk realm>
# unless issuer_manual is true
# generated vars_grafana.yml oidc.issuer must match vars_rhbk.yml rhbk_hostname and rhbk_realm
# Grafana OIDC job stdout: "Grafana OIDC will read client ... from Keycloak https://.../realms/..."
```

## Verification

Select Grafana → OIDC Auth and RHBK. The Grafana OIDC tab shows Inherited from RHBK using the RHBK hostname and realm. Generated `oidc.issuer` matches that host and realm. A leftover issuer from another Keycloak is replaced unless you edited the issuer field.

## Sources

- ado-preflight-ui/src/App.jsx
- ado-preflight-ui/src/rhbkClients.mjs
- infra.automation_development_office/roles/grafana_install/README.md
- infra.automation_development_office/roles/bootstrap_generate_env_vars/README.md
