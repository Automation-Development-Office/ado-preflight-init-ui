---
id: gitlab-unhealthy-nodes
component: infra.automation_development_office.gitlab_install
status: source-fixed
keywords: gitlab, notready, unreachable node, stuck terminating, openshift infrastructure is not ready, recover stuck pods, gitlab_install_recover_stuck_pods, force-delete
---

# GitLab pods on unhealthy OpenShift nodes

## Problem

A GitLab install stopped because its pods are on a NotReady or unreachable node.

## Symptoms

- The job fails with `OpenShift infrastructure is not ready.` and lists the affected pods and nodes.
- GitLab pods stay Terminating.

## Root cause

An OpenShift node is unhealthy. GitLab installation deploys, configures, and verifies GitLab only. It does not repair nodes or force-delete pods, which can risk data for stateful applications. The earlier recovery option was removed.

## Resolution

1. Ask a cluster administrator to inspect the nodes named in the error.
2. Restore node health through your normal OpenShift procedures.
3. Rerun the GitLab install. It keeps the existing GitLab configuration and data.

## Discovery

```bash
oc describe node <node>
```

## Verification

The rerun passes the node check and GitLab becomes ready.

Source tests cover this check on a simulated cluster. Runtime verification needs a collection rebuild and an operator restart of Preflight Init.

## Sources

- `ado/roles/gitlab_install/tasks/check-gitlab-nodes.yml`
- `ado/plugins/filter/gitlab_install.py`
