---
id: gitlab-operator-version
component: infra.automation_development_office.gitlab_install
status: source-fixed
keywords: gitlab operator version, pin gitlab operator, gitlab operator installplan, install operator only, does not upgrade or downgrade an existing operator, ado did not approve it, olm experimental, gitlab olm, gitlab_install_operator_requested_version, gitlab_install_operator_only, operator catalog
---

# Choose or pin a GitLab Operator version

## Problem

You want a specific GitLab Operator version, want to install only the operator, or the run refused the requested operator version.

## Symptoms

- The job fails with `is not available in catalog` and lists the available versions.
- The job fails with `ADO does not upgrade or downgrade an existing operator.`
- The job fails with `ADO did not approve it.` for an InstallPlan.
- Preflight reports `Could not read the operator catalogs on this cluster`, `Could not check for an installed GitLab Operator`, or `Operator catalogs are unavailable`.

## Root cause

ADO offers only the versions listed in the operator catalogs configured on the cluster. A pinned version uses manual InstallPlan approval, and ADO approves only the InstallPlan that installs that one GitLab version. Existing operators are never changed.

## Resolution

1. Open Step 4 → GitLab and select **Discover Versions**.
2. Keep **Latest**, or choose a version to pin. If discovery is unavailable, enter the version manually and, when needed, set the catalog and channel under **Advanced Configuration**.
3. If an operator is already installed, select **Keep installed operator**.
4. If ADO refused an InstallPlan, inspect it with the discovery command below before approving anything.
5. To see verified chart versions before configuring GitLab, select **Install Operator Only** under **Advanced Configuration** and run. Then return to the same form, select **Continue to GitLab settings**, discover versions again, and run again.

The chart shown from the catalog before installation is an example only. Operator and chart versions are independent choices.

Upstream limitation: GitLab's operator bundle says installation using OLM is considered experimental and that GitLab does not support issues related to instances deployed using OLM.

## Discovery

```bash
oc get packagemanifest gitlab-operator-kubernetes -n openshift-marketplace -o yaml
oc get subscription,csv,installplan -n gitlab-system
```

## Verification

The job output names the operator version. For a pinned version, the subscription shows `installPlanApproval: Manual` and the requested `startingCSV`.

Source tests run the playbook against a simulated cluster. Runtime verification needs a collection rebuild and an operator restart of Preflight Init.

## Sources

- `ado/plugins/filter/gitlab_operator.py`
- `ado/roles/gitlab_install/tasks/resolve-gitlab-olm-operator.yml`
- `ado/roles/gitlab_install/tasks/install-gitlab-olm-operator.yml`
- `ado/roles/gitlab_install/tasks/report-gitlab-operator.yml`
- `ado-preflight-redesign/src/gitlabChartDiscovery.mjs`
