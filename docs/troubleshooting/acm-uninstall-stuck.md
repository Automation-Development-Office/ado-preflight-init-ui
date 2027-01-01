---
id: acm-uninstall-stuck
component: acm
status: source-fixed
keywords: acm uninstall, acm absent, MultiClusterHub not removed, remaining finalizers, ocp_acm state=absent, AgentServiceConfig, managed clusters, stuck uninstall
---

# ACM uninstall stopped or left MultiClusterHub in place

## Problem

Deploy ACM with `state=absent` stopped before removing ACM, or failed because a hub resource was still present after the wait. Earlier releases cleared stuck finalizers. Current ADO waits for operator-managed cleanup and reports what is still holding the resource.

## Symptoms

- The job fails and says ACM cannot be uninstalled while it still manages clusters.
- The job fails and says ACM cannot be uninstalled while the infrastructure operator is configured.
- The job fails with `MultiClusterHub ... was not removed` and `Remaining finalizers`.
- MultiClusterHub, MultiClusterEngine, or the ACM Subscription is still present after `state=absent`.
- A later `state=present` reports that MultiClusterHub is still uninstalling.

## Error text

```text
ACM cannot be uninstalled while it still manages these clusters:
ManagedCluster prod-east
ADO removed nothing. Detach or delete these clusters in the ACM console, wait until they are gone, then rerun with state=absent.

MultiClusterHub multiclusterhub in namespace open-cluster-management was not removed after 1200 seconds.
Remaining finalizers: finalizer.operator.open-cluster-management.io
ADO did not remove finalizers.
```

## Root cause

ACM owns the cleanup of MultiClusterHub, MultiClusterEngine, ClusterManager, and managed-cluster add-ons. Removing those finalizers lets the objects disappear while controllers and related resources remain. ADO now deletes resources in dependency order and waits. It stops when other managed clusters exist, when `AgentServiceConfig` exists, or when a resource does not finish deleting. External S3 buckets, observability credentials, unrelated operators, and user workload monitoring are left in place. ACM custom resource definitions stay installed.

## Resolution

1. If the job lists managed clusters, detach or delete them in the ACM console, wait until they are gone, then rerun `state=absent`.
2. If the job lists `AgentServiceConfig`, delete that configuration yourself, or set `ocp_acm_absent_remove_agent_service=true` only when you intend to delete its database and image storage, then rerun `state=absent`.
3. If a resource is still present, read the remaining finalizers, conditions, related resources, and warning events in the job log. Confirm the controller for each finalizer is running.
4. Rerun `state=absent`. Resources that are already gone are skipped. A second successful uninstall makes no further changes.
5. Do not clear finalizers to force the uninstall through.
6. After MultiClusterHub is gone, rerun `state=present` if you want ACM installed again. Present finishes an interrupted hub cleanup and does not remove the operator.

## Discovery

```bash
oc get multiclusterhubs.operator.open-cluster-management.io -A
oc get managedclusters.cluster.open-cluster-management.io
oc get agentserviceconfig -A
oc get multiclusterhubs.operator.open-cluster-management.io multiclusterhub -n open-cluster-management -o yaml
oc get pods -n open-cluster-management
```

## Verification

Source level only. Unit tests run the ACM playbook against a simulated cluster: install, uninstall, a second uninstall, reinstall, managed-cluster refusal, credential Secrets kept, stuck diagnostics, partial installs, and supported versions. Using AAP and Without AAP generated playbooks are covered by the generated uninstall tests. Runtime verification on a rebuilt container was **not** done.

## Simpler

ACM uninstall waits for ACM itself to clean up. If something is still there, the job tells you what, including leftover finalizers. Fix that cause and run uninstall again. Do not strip finalizers.
