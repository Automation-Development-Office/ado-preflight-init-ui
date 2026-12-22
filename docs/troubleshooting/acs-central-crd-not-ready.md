---
id: acs-central-crd-not-ready
component: infra.automation_development_office.ocp_acs
status: source-fixed
keywords: ACS, RHACS, Central, platform.stackrox.io, Failed to find exact match, CRD, ocp_wait_operator, Without AAP, Deploy ACS
---

# ACS Deploy failed because the Central CRD was not ready

## Problem

Deploy ACS created the RHACS operator Subscription and then applied the Central custom resource immediately. On a fresh install the operator and `centrals.platform.stackrox.io` were not ready yet.

## Symptoms

- `Failed to find exact match for platform.stackrox.io/v1alpha1.Central`
- The Deploy ACS playbook fails in about 10 seconds
- Collection install, namespace, Subscription, PVCs, and the admin secret succeed
- Central CR create fails

## Root cause

`playbooks/acs/ado-deploy-and-configure-bootstrap.yml` ran `ocp_acs` immediately after `ocp_operator_subscription`. `ocp_acs` created operand PVCs and then applied `kind: Central` without waiting for CSV Succeeded, the operator Deployment, or the Central CRD.

OLM can finish the operator install successfully after that failure. The error is an ADO sequencing race, not a missing catalog.

## Resolution

The ACS deploy playbook now runs `ocp_wait_operator` after the Subscription. `ocp_acs` waits until the Central CRD exists, `Established` is True, `v1alpha1` is served, and the Central API is discoverable. Operand PVCs, the admin secret, and the Central CR are created only after that wait.

Using AAP and Without AAP use the same playbook.

Retry keeps the existing operator, `stackrox` namespace, PVCs, and `central-admin-htpasswd`. Leave `acs_reinstall` disabled.

## Simpler

Wait for the RHACS operator and the Central CRD before creating Central. A CSV that later reaches Succeeded does not undo a Central apply that ran too early.

## Discovery

Confirm the Subscription, CSV, operator Deployment, and Central CRD in the operator namespace. The ACS operand namespace is `stackrox` unless you overrode it.

```text
oc get subscription,csv,deploy -n openshift-operators | grep rhacs
oc get crd centrals.platform.stackrox.io
oc api-resources --api-group=platform.stackrox.io
oc get pvc,secret,central -n stackrox
```

## Verification

A fresh Deploy ACS run waits for the operator and CRD, then creates Central. A retry with the operator already healthy proceeds without recreating Bound PVCs.

Status remains `source-fixed` until a runtime retry is recorded after the packaged collection is rebuilt.

## See also

- `roles/ocp_acs/README.md` in the ADO collection
- `roles/ocp_wait_operator/README.md`
