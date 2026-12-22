---
id: grafana-vars-plaintext-secrets
component: grafana
status: source-fixed
keywords: grafana credential gate, vars_grafana.yml, bearer_token, oidc client_secret, jwt token pattern, grafana vault
---

# Grafana generate failed the credential gate

## Problem

Bootstrap generated Grafana variables, then the credential gate refused to commit `group_vars/all/<env>/vars_grafana.yml`. Installation did not start. Git push was blocked.

## Symptoms

- `CREDENTIAL GATE: refusing to commit or push`
- `vars_grafana.yml: jwt: token pattern`
- `literal-secret` findings on `client_secret` and `bearer_token`
- Grafana install, datasources and dashboards never ran

## Root cause

Overlay treated nested Grafana objects as public values. Admin password and API key were vaulted, but `oidc.client_secret` and Prometheus `bearer_token` stayed in plaintext copies under `oidc`, `datasources`, `component_config.grafana` and `components_env.grafana`.

## Resolution

Generate vaults those nested credentials into `vault_grafana.yml` and writes `{{ vault_grafana_* }}` references in `vars_grafana.yml`. Grafana playbooks load `vault_grafana.yml`, so install, OIDC, email and datasource jobs still receive the resolved values. The credential gate is unchanged.

## Simpler

Keep Grafana secrets in Vault. Do not paste bearer tokens or client secrets into `vars_grafana.yml`.

## Discovery

```text
# generated vars_grafana.yml must not contain a JWT or a literal client_secret / bearer_token
# vault_grafana.yml holds vault_grafana_oidc_client_secret and vault_grafana_ds_<n>_bearer_token
```

## Verification

Generate Grafana with a datasource bearer token and an OIDC client secret. The credential gate accepts the generated repository. `vars_grafana.yml` contains vault references only.

## Sources

- infra.automation_development_office/roles/bootstrap_generate_env_vars/files/overlay_preflight_component_values.py
- infra.automation_development_office/roles/bootstrap_generate_playbook_repo/files/ado_credential_gate.py
- ado-preflight-ui/docs/components/grafana.md
