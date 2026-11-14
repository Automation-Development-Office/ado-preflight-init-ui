---
id: grafana-absent-namespace-stuck
component: grafana
status: source-fixed
keywords: grafana absent, namespace grafana is still present, Terminating, ocp_namespace_advanced_cleanup, state=absent grafana
---

# Grafana absent left namespace grafana Terminating

## Problem

Preflight / Controller Grafana uninstall (`state=absent`) failed because namespace `grafana` was still present after delete.

## Symptoms

- `Namespace grafana is still present after state=absent. No CSV, workload, or finalizer cleanup ran unless ocp_namespace_advanced_cleanup and its authorize flags were set.`
- Debug: `phase=Terminating, finalizers=['kubernetes']`. Advanced cleanup is disabled.
- PLAY is `ADO | Deploy Grafana on OpenShift`. The fail is in `ocp_namespace` before Grafana CR delete runs.

## Root cause

The install playbook deleted the Namespace first. Grafana CR, operator, and related objects were still in that namespace, so Kubernetes kept the `kubernetes` finalizer. `ocp_namespace` no longer sweeps CSVs or strips finalizers on a normal absent (that was deleting copied operator CSVs). A three-second pause was not enough for a draining namespace.

## Resolution

Grafana `state=absent` now deletes the Grafana CR/route/postgres and waits until the CR is gone, then removes the operator subscription and OperatorGroup, then deletes the namespace. `ocp_namespace` waits until the Namespace is gone using its Terminating retries. Advanced CSV cleanup stays off.

Do not set `ocp_namespace_advanced_cleanup=true` to "fix" Grafana uninstall.

Rebuild the collection tarball, restart Preflight, generate/run Grafana absent again. If `grafana` is already Terminating with no remaining Grafana CR, wait for the namespace controller or re-run absent after that rebuild so the longer wait can finish.

## Simpler

Uninstall Grafana by removing the Grafana app first, then the operator, then the namespace. Deleting the namespace first gets stuck.

## Discovery

```text
# Namespace grafana still present after state=absent
# play log: ocp_namespace Fail when namespace remains after delete
# Advanced cleanup before delete: skipping
# Grafana CR delete tasks did not run
```

## Verification

Run Grafana `state=absent` after the collection with instance-before-namespace order. Recap should reach `Remove Grafana instance` before `Delete Grafana namespace`, and namespace `grafana` should be gone.

## Sources

- infra.automation_development_office/roles/bootstrap_generate_playbook_repo/files/playbooks/grafana/ado-deploy-install-bootstrap.yml
- infra.automation_development_office/roles/grafana_install/tasks/delete-grafana-operator.yml
- infra.automation_development_office/roles/ocp_namespace/README.md
