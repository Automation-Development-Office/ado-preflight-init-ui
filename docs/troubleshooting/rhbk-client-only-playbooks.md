---
id: rhbk-client-only-playbooks
component: infra.automation_development_office.rhbk_client
status: source-fixed
keywords: rhbk, client, only client, deploy rhbk, client scopes, login events exporter, install rhbk, monitoring, login logout
---

# Selecting only RHBK Client generated extra playbooks

## Problem

Checking **Client** under RHBK (Keycloak) Options was enough to seed Deploy RHBK, Client Scopes, the login-events exporter, and (when OpenShift OAuth/RHBK was still selected) Configure OAuth. The login-events exporter also defaulted on.

## Symptoms

- selected only Client
- created all these playbooks
- Local / Controller list shows Deploy RHBK, RHBK Client Scopes, RHBK login events exporter after selecting only Client
- Login-events exporter checkbox is checked with no operator request
- A client-only run tries to install Keycloak

## Root cause

Selecting the RHBK app kept the install playbook in the generated set. The client-scopes playbook was tagged as the client app, so Client also seeded scopes. OpenShift OAuth or Grafana OIDC also forced client scopes. The exporter defaulted on and was bundled with the RHBK install selector.

## Resolution

On Preflight → RHBK (Keycloak) Options:

1. Check **Client** only when you want `ADO | Deploy RHBK Client`.
2. Check **Install RHBK (Keycloak)** only when you want to deploy Keycloak. Leave it unchecked for an existing Keycloak.
3. Check **Client Scopes** only when you want that playbook.
4. **Deploy login-events exporter** is optional monitoring for login/logout status and related Keycloak user events. Leave it unchecked if you do not need it.
5. **Configure OAuth/RHBK in OpenShift** is an OpenShift option, not an RHBK Client option. Uncheck it under OpenShift Options if you do not want that playbook.

Regenerate the bootstrap repo so dropped playbooks are removed, then run only the Client playbook.

## Simpler

Client creates a Keycloak client. It does not install Keycloak, add scopes, or turn on login/logout monitoring. Check those boxes only when you want them.

## Discovery

```text
# Confirm RHBK options in the preflight JSON
# component_options.rhbk should be ["client"] for a client-only run
# component_config.rhbk.login_events_exporter_enabled should be false unless you opted in
```

## Verification

After regenerate, the local playbook list for a Client-only run is `ADO | Deploy RHBK Client` (plus shared RHBK API pre_tasks). Deploy RHBK, Client Scopes, and the login-events exporter are absent unless those options are checked.

## Sources

- infra.automation_development_office/roles/bootstrap_generate_env_vars/README.md
- ado-preflight-ui/src/App.jsx
