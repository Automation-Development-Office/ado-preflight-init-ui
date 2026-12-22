---
id: acs-central-unsafe-rbac
component: infra.automation_development_office.ocp_acs
status: source-fixed
keywords: ACS, RHACS, Central, UnsafeRBAC, Tainted, Irreconcilable, RHSB-2026-022, KCS 7151037, central-db, Wait for central-db, Wait for central-db pod to be Ready, resources: [], Deploy ACS, OLMv0, role aggregation
---

# ACS Deploy blocked because Central is tainted for unsafe RBAC

## Problem

Deploy ACS can install the RHACS operator, create PVCs and the admin secret, and create the Central custom resource. RHACS Operator 5.0.2 then refuses to reconcile that Central when the default `edit` or `admin` ClusterRole can create `centrals`. No central-db pod is created.

## Symptoms

- Central CR exists in `stackrox`
- `oc get central -n stackrox` shows Progressing True and Available False
- Central conditions include `Tainted=True` with reason `UnsafeRBAC` and `Irreconcilable=True`
- No Deployments or pods exist in `stackrox`
- Older ADO builds fail later with `Wait for central-db pod to be Ready` and `resources: []`

## Root cause

This is cluster RBAC interacting with RHACS 5.0.2, not an ACS operand or storage defect. OLMv0 role aggregation adds operator CRD permissions to the default `edit` and `admin` ClusterRoles. RHSB-2026-022 lists ACS CVE-2026-127925 and points to KCS 7151037. KCS 7151037 Step 3 applies to RHACS Operator 5.0.2: if default `edit` or `admin` can create Central, the operator marks a new CR `Tainted` with reason `UnsafeRBAC` even when a cluster administrator created it.

`Progressing=True` with reason `Reconciling` is normal while the operator is still deploying. `Tainted=True`, reason `UnsafeRBAC`, and `Irreconcilable=True` are terminal.

## Resolution

ADO now inspects Central status during readiness polling and fails immediately with the operator message when a terminal condition is confirmed. ADO does not change cluster RBAC, disable OLM role aggregation, set `IGNORE_UNSAFE_RBAC`, delete Central, or bypass the operator security check.

A cluster administrator must choose the remediation in RHSB-2026-022 and KCS 7151037. Disabling OLMv0 role aggregation is a cluster-wide decision. After RBAC is corrected, review the tainted Central CR and recreate it from a trusted manifest. Changing RBAC does not clear an existing taint.

## Simpler

If Deploy ACS says Central is tainted for unsafe RBAC, the operator is refusing to deploy on purpose. An empty central-db query is the symptom, not the cause.

## Discovery

```text
oc get central -n stackrox -o yaml
oc get csv -n openshift-operators | grep rhacs
oc get clusterrole edit admin -o yaml | grep -A2 centrals
oc get pods,deploy,pvc -n stackrox
```

## Verification

After the diagnostics change, Deploy ACS fails with the operator UnsafeRBAC message instead of an empty central-db query. A healthy Central with `Tainted=False` still waits for central-db Ready.

## See also

- RHSB-2026-022: https://access.redhat.com/security/vulnerabilities/RHSB-2026-022
- KCS 7151037: https://access.redhat.com/kb/7151037
- `roles/ocp_acs/README.md` in the ADO collection
