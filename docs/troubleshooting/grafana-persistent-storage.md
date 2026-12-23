---
id: grafana-persistent-storage
component: grafana
status: source-fixed
keywords: grafana emptyDir, grafana-pvc, grafana persistent storage, grafana lost dashboards, grafana lost datasources, grafana sqlite, grafana sqlite migration, grafana restricted-v2, grafana ingress enabled, grafana oidc groups scope, grafana invalid_scope
---

# Grafana PVC was Bound but Grafana used emptyDir

## Problem

Grafana Operator v5 created Bound PVC `grafana-pvc`, but the Grafana Deployment volume `grafana-data` stayed `emptyDir` mounted at `/var/lib/grafana`. SQLite dashboards, datasources, and local users lived only in the pod. An OIDC or SMTP restart deleted that data. The Grafana datasource screen then looked empty even after a successful install.

## Symptoms

- PVC `grafana-pvc` is Bound
- `oc get deploy grafana-deployment -n grafana -o jsonpath='{.spec.template.spec.volumes}'` shows `grafana-data` as `emptyDir`
- After a Grafana pod replacement, `/api/datasources` and `/api/search` return empty lists
- Grafana login with Keycloak can fail with `Invalid scopes: openid profile email groups`
- The Grafana CR previously warned about unknown field `spec.ingress.enabled`

## Root cause

Grafana Operator v5.26 `spec.persistentVolumeClaim` creates `grafana-pvc`. The operator Deployment reconciler still defaults `grafana-data` to `emptyDir` unless the Grafana CR overrides that volume. ADO created the PVC and never mounted it.

Related install issues on the same CR:

- Grafana v5 `spec.ingress` supports `metadata` and `spec` only. `enabled` is not a CRD field.
- Grafana Operator on OpenShift runs `grafana-sa` as `restricted-v2`. privileged and anyuid SCC RoleBindings were not required by the running pod.
- Grafana requests `groups` because `oidc.role_map` maps Keycloak groups to Grafana roles. The live client `grafana` did not have the realm `groups` client scope as a default or optional scope, so Keycloak rejected the login request. The realm itself does publish `groups`.

## Resolution

ADO now:

- Creates or reuses `grafana-pvc` with the configured storage class and size
- Overrides CR volume `grafana-data` to `persistentVolumeClaim.claimName: grafana-pvc`
- Uses Recreate so the ReadWriteOnce claim can remount after a restart
- Reuses a compatible existing PVC and refuses an incompatible one
- Never deletes `grafana-pvc`
- Reconciles an existing Grafana install instead of treating it as an error
- Waits through a Grafana restart before inspecting storage
- If emptyDir has no data, remounts `grafana-data` onto `grafana-pvc`
- If emptyDir has data, including SQLite and WAL files, copies that data onto the PVC, verifies it, remounts Grafana, and waits for `/api/health`
- Resumes an interrupted copy from a marker on the PVC
- Does not overwrite unrelated PVC contents
- Keeps PostgreSQL on `grafana-postgres`; SQLite uses the Grafana data PVC
- Stops setting `spec.ingress.enabled` and keeps the ADO OpenShift Route
- Leaves Grafana on `restricted-v2` unless `grafana_install_grant_elevated_scc` is true
- Keeps requesting `groups`. Discovery reports whether that client scope is assigned. Attach happens only when `oidc.attach_groups_scope` is true

Manual copy of `/var/lib/grafana` is not the normal workflow. ADO performs that migration. It stops only when it cannot preserve the data safely, the PVC is incompatible, or verification fails.

Existing live SCC RoleBindings and leftover Route `grafana-alt` are not removed by this source change.

## Discovery

```text
oc get pvc grafana-pvc -n grafana
oc get deploy grafana-deployment -n grafana -o jsonpath='{.spec.template.spec.volumes}'
oc get pod -n grafana -l app=grafana -o jsonpath='{.items[0].metadata.annotations.openshift\.io/scc}'
# Keycloak client default and optional scopes for client grafana
```

## Verification

Source tests assert the generated Grafana CR mounts `grafana-pvc` at `grafana-data`, omits `spec.ingress.enabled`, keeps the `groups` scope, requires explicit attach authorization, remounts emptyDir, and migrates SQLite when present. Runtime verification needs one ADO and Preflight rebuild, then a Grafana install that creates a marker datasource and dashboard, replaces the Grafana pod through OIDC, and confirms those objects remain. Also rerun Install Grafana against an existing healthy instance and against an emptyDir instance.

## Sources

- `ado/roles/grafana_install/tasks/install-grafana-operator.yml`
- `ado/roles/grafana_install/tasks/ensure-grafana-persistence.yml`
- `ado/roles/grafana_install/tasks/migrate-grafana-emptydir.yml`
- `ado/roles/grafana_install/tasks/ensure-grafana-oidc-groups-scope.yml`
