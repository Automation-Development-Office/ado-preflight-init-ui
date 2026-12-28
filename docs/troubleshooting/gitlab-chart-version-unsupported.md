---
id: gitlab-chart-version-unsupported
component: infra.automation_development_office.gitlab_install
status: source-fixed
keywords: gitlab, chart version, 10.3.2, admission webhook, vgitlab.kb.io, spec.chart.version, gitlab operator, discover versions
---

# GitLab install failed because the chart version was not supported

## Problem

Deploy GitLab failed when ADO created the GitLab custom resource. The operator, PostgreSQL, Redis, and object storage steps had already succeeded.

## Symptoms

- The job stops at `Deploy GitLab Custom Resource (Operator/Helm)`.
- The admission webhook `vgitlab.kb.io` returns HTTP 422.
- The message says the chart version is not supported and lists the versions that are supported.

Example:

```text
spec.chart.version: Invalid value: "10.3.2": chart version 10.3.2 not supported; please use one of the following: 10.7.0, 10.6.5, 10.5.13
```

## Root cause

The generated GitLab custom resource requested a fixed chart version. The installed GitLab Operator no longer supported that version. The custom resource definition only checks that the value is a semantic version. The operator webhook is the source of the supported list.

## Resolution

Step 4 → GitLab → Install GitLab has **Chart version**. The default is **Auto-detect supported version**. **Discover Versions** uses the OpenShift API URL, token, and TLS setting already entered for the cluster. It shows the operator version, the installed GitLab chart version, and the versions the operator supports.

Automatic discovery selects the newest supported version for a new installation. An existing GitLab keeps its installed chart version. An explicit version is checked before ADO creates GitLab dependencies. If discovery cannot read the supported list, the run fails and does not guess a version.

Using AAP and Without AAP run the same `gitlab_install` role, so both resolve the chart version the same way.

## Discovery

In Preflight, use Step 4 → GitLab → Install GitLab → **Discover Versions**.

The installed operator answers a server-side dry run of a GitLab custom resource. An unsupported chart version returns the supported list:

```text
chart version 0.0.1 not supported; please use one of the following: 10.7.0, 10.6.5, 10.5.13
```

The custom resource definition does not enumerate those versions. Discovery uses the configured OpenShift API URL, token, and TLS setting. It does not require public internet access. If the operator is not installed yet, Preflight reports that. ADO discovers the versions after the operator is ready and before it creates GitLab resources.

## Verification

Source tests cover a fresh install, an existing install, supported and unsupported explicit versions, a missing operator, and a discovery failure. Runtime verification needs a collection rebuild and an operator restart of Preflight Init. This source fix is not deployed until that happens.

## Sources

- `ado/roles/gitlab_install/tasks/resolve-gitlab-chart-version.yml`
- `ado/plugins/filter/gitlab_chart_version.py`
- `ado-preflight-redesign/src/gitlabChartDiscovery.mjs`
