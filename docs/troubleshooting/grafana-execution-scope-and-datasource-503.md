---
id: grafana-execution-scope-and-datasource-503
component: grafana
status: source-fixed
keywords: grafana duplicate execution, grafana orchestrate, grafana datasource 503, grafana api user using, grafana oidc restart, grafana unselected smtp, grafana folders, grafana day-2, grafana_orchestrate, 0 of 5 selected, ado-grafana-orchestrate-bootstrap.yml missing
---

# Grafana Without AAP ran install twice and the datasource job hit HTTP 503

## Problem

A Without AAP Grafana run selected Install, OIDC, datasources, and dashboards. Grafana installed and the API became healthy, then the run failed on the independent datasource playbook with `Grafana API answered with HTTP 503` for `/api/user/using/1`.

## Symptoms

- Grafana installation appears twice in the log
- `ado-deploy-bootstrap.yml` runs OIDC, SMTP, datasources, folders, and dashboards even when SMTP and folders were not selected
- Independent OIDC then patches the Grafana CR and deletes Grafana pods
- The next datasource playbook fails at `grafana-manage-datasource.yml` with HTTP 503
- Prometheus itself is reachable
- After the restart, Grafana `/api/health` recovers

## Root cause

The local runner treated every generated `playbooks/grafana/*` file tagged `grafana` as part of Install. That auto-selected the install playbook **and** the legacy full-stack `ado-deploy-bootstrap.yml`. The bundled playbook reinstalled Grafana and ran unselected content steps. The later OIDC child deleted Grafana pods and returned immediately. The datasource module then called Grafana while the route had no ready backend.

Two related ADO defects made that worse:

- The install playbook stored `grafana_install_scope=install` and disabled OIDC with `set_fact`. Those facts survived into later plays of the bundled playbook, so the OIDC and SMTP children reinstalled Grafana instead of only patching config.
- Grafana SQLite data was mounted as `emptyDir` even though the operator created `grafana-pvc`. A pod delete therefore also dropped datasources and dashboards that the earlier playbooks created. Persistence is covered in [Grafana persistent storage](grafana-persistent-storage.md).

The HTTP 503 is an ADO sequencing defect, not a DEV Prometheus outage. Grafana recovered after the restart. The cluster was otherwise ready: operator CSV Succeeded, route admitted, current pod Running.

## Resolution

Without AAP runs the Grafana operations selected in Step 4 as one combined run. That run includes only the child playbooks named in `grafana_selected_options`. Using AAP still uses **ADO | Grafana Workflow** of the same children. Day-2 children stay independently runnable and do not reinstall Grafana. The full-stack CLI playbook `ado-deploy-bootstrap.yml` stays in the collection for backward compatibility and is not a Preflight selectable option. Step 6 shows Step 4 names such as Install Grafana, Configure Datasources, Configure Dashboards, and Configure OIDC.

OIDC and SMTP wait for `/api/health` after deleting Grafana pods. Datasource, folder, dashboard, and alert jobs wait for the same health check before calling the Grafana API. A health timeout still fails the play.

## Related live findings (not changed in this source pass)

- The Grafana CR still sets `spec.ingress.enabled: true`. The Grafana Operator CRD has `spec.ingress` without an `enabled` field, so Kubernetes warns `unknown field "spec.ingress.enabled"`. The live CR stored `ingress: {}`. Deploy still succeeded. Route `grafana` was admitted by ADO, not by that ignored field.
- Install grants both `grafana-privileged-scc` and `grafana-anyuid-scc` to `grafana-sa`. The running Grafana pod used SCC `restricted-v2`, so neither grant was required for the current pod. Do not change those RoleBindings without an explicit security review.
- The operator created Bound PVC `grafana-pvc`, but the Grafana Deployment volume `grafana-data` was `emptyDir`. An OIDC pod delete therefore also drops SQLite datasources and dashboards. After the failed run, Grafana `/api/health` was healthy and the datasource/dashboard lists were empty.
- Grafana OIDC always appends `groups` to the requested scopes. Live Keycloak login failed with `Invalid scopes: openid profile email groups`. That is separate from the HTTP 503.
- Unselected alternate route ran inside the legacy bootstrap playbook and left Route `grafana-alt` in `HostAlreadyClaimed`.

## Discovery

```text
# selected options from the preflight export
# component_options.grafana

# generated Without AAP parent
playbooks/grafana/ado-grafana-orchestrate-bootstrap.yml

# live API after a restart
curl -sk https://grafana.<apps_domain>/api/health
```

## Related Step 6 failure after the orchestrator shipped

Symptoms: Generated Playbooks shows `0 of 5 selected`, independent Grafana children are unchecked, and Bootstrap reports:

```text
Selected automation expected playbooks/grafana/ado-grafana-orchestrate-bootstrap.yml, but it was not present in the generated playbook plan for this selection.
```

Root cause: the parent playbook is catalogued as `app: grafana_orchestrate`. Generation copies a playbook only when its `app` is in the selected-app list. RHBK already adds `rhbk_orchestrate` when RHBK is selected. Grafana generation added the child apps (`grafana`, `grafana_oidc`, …) and never added `grafana_orchestrate`, so the parent never entered the generated repository or `component-run-plan.json`. Step 6 correctly refused to auto-select the children.

Resolution: when Grafana is selected, emit `grafana_orchestrate` the same way RHBK emits `rhbk_orchestrate`. Static import expansion then copies unselected children onto disk as parse-only dependencies. The local plan includes the parent; Step 6 auto-selects it and leaves children unchecked.

## Verification

Source tests cover the live option matrix (`install`, `oidc`, `datasources`, `dashboards`) in both AAP modes and OIDC-only Day-2. Runtime verification needs a collection rebuild, operator restart of Preflight Init, and a new Grafana run. Do not treat this source fix as already deployed.

## Sources

- `ado/roles/bootstrap_generate_playbook_repo/files/playbooks/grafana/ado-grafana-orchestrate-bootstrap.yml`
- `ado/roles/bootstrap_generate_env_vars/tasks/main.yml`
- `ado/roles/grafana_install/tasks/wait-grafana-api-ready.yml`
- `ado-preflight-redesign/src/playbookRunnerMapping.mjs`
