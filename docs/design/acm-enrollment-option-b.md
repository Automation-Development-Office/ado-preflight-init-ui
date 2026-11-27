# ACM enrollment (Option B): design and Phase 1

Status: Milestone 3A Phase 1 (planning, read-only checks and simulation). **Enrollment is not implemented.** Phase 1 changes only `ado-preflight-redesign`: nothing in `infra.ado`, no Bootstrap change, no hub or cluster write, no Git publish. Live enrollment waits for a separate decision on an `infra.ado` role and Bootstrap integration.

Source: `src/acmEnrollment.mjs` (pure planning, prerequisites and simulation), the enrollment checks in `POST /api/openshift/hub-discovery` (`include_enrollment`), and the **ACM enrollment** section of Install OpenShift for Option B. Tests: `tests/acm-enrollment.test.mjs`, `tests/acm-enrollment-endpoint.test.mjs`. Example plans: `node scripts/enrollment-plan-example.mjs [auto|manual|existing|blocked|failure]`.

## 1. Decisions (accepted for 3A)

| Question | Decision |
|---|---|
| ACM installation and lifecycle | ADO owns installation, upgrades and foundational configuration |
| OpenShift GitOps installation and lifecycle | ADO owns operator installation and foundational configuration |
| AutoShift | Owns its GitOps Applications, policy definitions, placements and cluster configuration after enrollment |
| Cluster import | Prefer ACM auto-import where supported; manual import is a separate, explicit fallback. Preflight never switches between them |
| Hub identity | The existing configured hub connection and approved credentials. No other credential is accepted |
| Secrets | Never persisted in Git, previews, exports or logs. In Phase 1 the import credential is not a field anywhere, so there is nothing to leak |
| Existing managed cluster | Verify identity and state. Do not import it again. Do not relabel it |
| Enrollment failure | Report, and preserve existing hub resources. No automatic destructive rollback |
| Option C | Remains blocked |

Ownership rule: ADO bootstraps the management platform; AutoShift manages the desired state of the clusters. Enrollment writes a Namespace, a ManagedCluster (with the ClusterSet label only), a KlusterletAddonConfig and, for auto-import, one Secret. It writes no Application, policy, placement, ManagedClusterSet or binding, and ADO must not reapply anything AutoShift owns.

## 2. Verified import mechanisms

Reviewed 2026-11-25 from the documents below and from the ACM and Open Cluster Management API types. Nothing was invented: what could not be confirmed is in section 3 and is not used to decide anything. Source ids match `ACM_IMPORT_FACTS.sources` in the code.

| Id | Source |
|---|---|
| S1 | multicluster engine docs, "Importing a cluster" (stolostron.github.io/mce-docs/import_cli.html) |
| S2 | stolostron/managedcluster-import-controller, `docs/managedcluster_manual_import.md` |
| S3 | ACM 2.17 Troubleshooting: "Troubleshooting a managed cluster import failure", "auto-import-secret-exists error"; ACM 2.17 clusters guide, importing with the auto import secret |
| S4 | ACM 2.5, multicluster engine: "Importing a cluster" |
| S5 | open-cluster-management-io/api `cluster/v1/types.go` |
| S6 | open-cluster-management.io, ManagedClusterSet concept page |

**Common to both methods (hub side).** A namespace named after the cluster (S1 labels it `cluster.open-cluster-management.io/managedCluster=<name>`). A `ManagedCluster` (`cluster.open-cluster-management.io/v1`) with `spec.hubAcceptsClient: true` (S1, S2, S5). A `KlusterletAddonConfig` (`agent.open-cluster-management.io/v1`) named after the cluster in its namespace (S2). The ClusterSet is the label `cluster.open-cluster-management.io/clusterset`, and adding a cluster to a set needs `managedclustersets/join` access (S6).

**Auto-import** (S1, S3, S4). A Secret named `auto-import-secret` in the cluster namespace, type `Opaque`, in one of two forms:

| Form | `stringData` fields |
|---|---|
| kubeconfig | `kubeconfig` (a kubeconfig whose current context is the cluster to import) |
| server and token | `server` (the API URL), `token` |

The Secret is used once and deleted when the import completes. The 2.17 guide documents an annotation, `managedcluster-import-controller.open-cluster-management.io/keeping-auto-import-secret`, to keep it; enrollment does not set it. If an old `auto-import-secret` is left from a previous import, ACM reports an "auto import secret exists" error (S3).

**Manual import** (S1, S2, S4). After the ManagedCluster exists, the import controller generates a Secret `<cluster>-import` in the cluster namespace with keys `crds.yaml` and `import.yaml`. A person applies `crds.yaml` and then `import.yaml` on the target and checks the pods in `open-cluster-management-agent`; add-on pods appear in `open-cluster-management-agent-addon`. The documentation warns that the import command contains pull secret information that is copied to the imported cluster (S1). No target credential reaches the hub.

**Import controller** (S3): pods labelled `app=managedcluster-import-controller-v2` in `multicluster-engine`. The documentation expects two running.

**Status conditions** on the ManagedCluster (S5, S2, S3): `HubAcceptedManagedCluster`, `ManagedClusterJoined`, `ManagedClusterConditionAvailable`; `HubDeniedManagedCluster` for a denial; `ManagedClusterImportSucceeded` is documented for clusters that have an auto-import secret (S3), so the manual plan does not expect it. `spec.managedClusterClientConfigs[].url` holds the API address the hub knows for the cluster (S5), which is how identity is checked.

### Version-specific behavior

- Both auto-import forms and the manual flow appear in the ACM 2.5 documentation (multicluster engine 2.0) and in 2.17. Preflight treats releases 2.5 to 2.17 as the reviewed range: older is **unsupported**, newer than 2.17 is **unknown** (review it), a release the hub did not report is **unknown**.
- The `keeping-auto-import-secret` annotation appears in the 2.17 guide; the release that introduced it is not confirmed.
- The `autoImportRetry` field appears in the 2.5 template and not in the 2.17 page that was read. It is not relied on and is not in the plan.
- The ACM release comes from the ACM ClusterServiceVersion and the MultiClusterHub status. The import controller and APIs come from the hub itself (section 4), so a hub on an unreviewed release is also checked against what it serves.

## 3. Not verified (and therefore not assumed)

| Item | Handling in Phase 1 |
|---|---|
| Minimum permissions of the target credential for auto-import | The pages reviewed state none. The plan lists the credential, says "not verified", and does not assume cluster-admin. Phase 2 must settle it before a live run |
| KlusterletAddonConfig `spec` for the hub's release | The upstream sample pins an old version string. The plan names the object and says the spec is read from the hub CRD in Phase 2 |
| Labels AutoShift expects on the ManagedCluster besides the ClusterSet label | Enrollment writes only the ClusterSet label. Phase 2 checks the pinned AutoShift revision |
| Release that introduced the keep-secret annotation, and `autoImportRetry` in 2.17 | Not used |
| Klusterlet images a disconnected mirror needs | Cannot be listed. Disconnected stays **unknown** until a person confirms it |
| Whether the verb on `managedclustersets/join` is `create` | The page names the access, not the verb. Shown as the expected RBAC and checked in Phase 2 |

## 4. Read-only checks

`POST /api/openshift/hub-discovery` with `include_enrollment: true` adds GETs only:

- `GET /apis/cluster.open-cluster-management.io/v1` and `GET /apis/agent.open-cluster-management.io/v1` (are `managedclusters` and `klusteletaddonconfigs` served).
- `GET /api/v1/namespaces/<mce namespace>/pods?labelSelector=app%3Dmanagedcluster-import-controller-v2` (the namespace follows the multicluster-engine Subscription, else `multicluster-engine`; names are validated as path segments).
- The multicluster-engine ClusterServiceVersion.
- One **unauthenticated** `GET /version` to the new cluster, `https://api.<cluster>.<base domain>:6443`, from the Preflight server. No `Authorization` header, no cookie, no body: the hub token is never sent to the target. TLS is not verified because the cluster's CA is not trusted yet and nothing secret is sent. The browser names the cluster, not where the server connects: the address is built from a validated name and domain, and only ports in `PREFLIGHT_TARGET_API_PORTS` (default `6443,443`) are probed. This is the view from Preflight, not from the hub.

Hub discovery's existing items (OpenShift, ACM, GitOps, MultiClusterHub, ClusterSets, ManagedClusters) are reused; ManagedClusters now also carry their API addresses and import conditions.

### Preflight states

| State | Meaning |
|---|---|
| ready | Met. `basis` says how: **verified** (read), **derived** (worked out from the form or from what was read) or **attested** (a person confirmed it, labelled "confirmed by you") |
| blocked | Verified, and not met |
| unknown | Could not be read, or cannot be read by Preflight. **Never treated as ready** |
| unsupported | The selected mechanism is not supported by what was discovered. No fallback to the other method |

The overall state is the worst item: blocked, then unsupported, then unknown, then ready. Live enrollment would start only at ready, and in Phase 1 it never starts.

### Prerequisites (what blocks live enrollment)

| Id | Ready when | Blocked / unsupported / unknown when |
|---|---|---|
| `option` | Agent-Based + AutoShift (Option B) | Option C: **blocked**. Option A: **unsupported** (no enrollment) |
| `hub-connection` | The configured connection is usable | No host or token, or the override host differs from Platform Configuration (the token is not sent to another host): blocked |
| `hub-discovery` | The check ran for this hub and this cluster | Not run, stale, hub unreachable: unknown. Token cannot read: blocked |
| `acm-health` | ACM operator Succeeded and MultiClusterHub Running | Either failed: blocked. Unread: unknown |
| `acm-version` | 2.5 to 2.17 | Older: unsupported. Newer or unreported: unknown |
| `import-apis` | `managedclusters` and `klusteletaddonconfigs` served | Not served or 404: blocked. Denied or unreachable: unknown (not "missing") |
| `import-controller` | At least one ready pod with the label | None: blocked. Unread: unknown |
| `import-method` | The three above are ready for the selected method | Worst of the three, and the other method is **not** substituted |
| `cluster-set` | The ManagedClusterSet exists on the hub | Missing: blocked (enrollment never creates one). Unread: unknown |
| `profile-clusterset` | A shipped profile and the ClusterSet agree, or the profile is `custom`, and no unreviewed site1 values would be inherited | Differ, or unreviewed site1 values: blocked. An explicit ClusterSet is preserved in the form and blocks here until it matches or the profile is `custom` |
| `existing-cluster` | Section 5 | Section 5 |
| `target-api` | The new cluster's API answered from Preflight | Name or domain invalid: blocked. No answer: unknown |
| `hub-target-path` | Confirmed by a person | Unknown until confirmed. Preflight cannot see the network between the hub and the target |
| `permissions` | Confirmed by a person | Read denied: blocked. Otherwise unknown: Preflight uses GET only and a permission review is a POST |
| `disconnected-images` | Connected, or Disconnected and confirmed | Disconnected with no mirror entered: blocked. Otherwise unknown until confirmed |

## 5. Existing ManagedCluster detection

Identity is the API address the hub holds (`spec.managedClusterClientConfigs[].url`), the ClusterSet label and the Available condition.

| Found | Result |
|---|---|
| Nothing by name and no other cluster with this API address | ready, `create` |
| Same name, same address, same ClusterSet, Available | ready, `already_enrolled`: every write stage is skipped, it is not imported again |
| Same name, same ClusterSet, but the hub holds no address for it | unknown, `identity_unverified`: not imported again, cannot be shown to be this cluster |
| Same name, different address | blocked, `conflict`: a different cluster |
| Same name, different ClusterSet | blocked, `conflict`: the ClusterSet picks the AutoShift profile, so it is not relabelled |
| Another name with this API address | blocked, `conflict`: a second identity for one cluster |
| Same name, same address and set, not Available (or denied) | blocked, `needs_attention`: not imported again |
| ManagedClusters could not be read | unknown |

## 6. The plan

Deterministic and serializable: the same inputs always give the same plan (keys sorted, no clock, no random value, no secret). `planId` is a short fingerprint of the canonical text. The plan is built from an allowlist of form fields (cluster name, base domain, ClusterSet, profile, import method, Connected/Disconnected, the host's origin only). The token, pull secret, SSH key and trust bundle are never read into it, and `validateEnrollmentPlan` refuses a plan that claims enrollment was performed, claims live execution is available, holds a Secret value, or looks like it contains a credential.

Contents: hub identity and discovered ACM and multicluster engine versions; target cluster and API address; ClusterSet and where it came from; import method and support state; existing-cluster result; required hub and target permissions (marked verifiable by GET or not); Secret references (names and field names only, `valuePresent: false`); ordered stages with what each writes; verification conditions; failure and recovery; ownership; the prerequisite states; sources and the not-verified list.

### Auto-import plan (example)

A healthy example hub. Names and hosts are made up.

```json
{
  "planId": "acm-enroll-c9f947e8",
  "option": "B",
  "simulated": true,
  "enrollmentPerformed": false,
  "hub": {
    "apiHost": "https://api.hub.example.com:6443",
    "identity": {
      "source": "platform-configuration",
      "credentialPersisted": false
    },
    "openshiftVersion": "4.20.5",
    "acm": {
      "channel": "release-2.17",
      "version": "2.17.0",
      "hubVersion": "2.17.0",
      "namespace": "open-cluster-management"
    },
    "mce": {
      "channel": "stable-2.12",
      "version": "2.12.0",
      "namespace": "multicluster-engine"
    },
    "discoveryRead": true
  },
  "target": {
    "clusterName": "edge-1",
    "namespace": "edge-1",
    "apiUrl": "https://api.edge-1.example.com:6443"
  },
  "clusterSet": {
    "name": "managed",
    "origin": "follows-profile",
    "profile": "managed",
    "existsOnHub": true
  },
  "importMethod": {
    "id": "auto",
    "title": "Auto-import (preferred)",
    "supported": "ready",
    "fallback": "none: the other method is never chosen automatically"
  },
  "existingCluster": {
    "outcome": "create",
    "state": "ready"
  },
  "secretReferences": [
    {
      "id": "auto-import-credential",
      "secretName": "auto-import-secret",
      "namespace": "edge-1",
      "type": "Opaque",
      "credentialForms": [
        {
          "id": "kubeconfig",
          "fields": [
            "kubeconfig"
          ]
        },
        {
          "id": "server_token",
          "fields": [
            "server",
            "token"
          ]
        }
      ],
      "suppliedWhen": "at enrollment time, by the operator, from the Vault. Never in this plan, the form, a preview, an export, Git or a log.",
      "valuePresent": false,
      "consumedOnce": true,
      "afterImport": "The import controller deletes it when the import completes, unless it carries the annotation managedcluster-import-controller.open-cluster-management.io/keeping-auto-import-secret. Enrollment does not add that annotation."
    }
  ],
  "stages": [
    "1. verify-prerequisites [read] hub and target",
    "2. create-namespace [create, writes] Namespace/edge-1",
    "3. create-managed-cluster [create, writes] ManagedCluster/edge-1",
    "4. create-klusterlet-addon-config [create, writes] KlusterletAddonConfig/edge-1 in edge-1",
    "5. create-auto-import-secret [create, writes] Secret/auto-import-secret in edge-1",
    "6. verify-conditions [verify] ManagedCluster/edge-1",
    "7. verify-secret-consumed [verify] Secret/auto-import-secret in edge-1",
    "8. handoff [handoff] AutoShift"
  ],
  "verification": {
    "conditions": [
      {
        "type": "HubAcceptedManagedCluster",
        "status": "True",
        "meaning": "The hub accepted the cluster."
      },
      {
        "type": "ManagedClusterJoined",
        "status": "True",
        "meaning": "The klusterlet joined the hub."
      },
      {
        "type": "ManagedClusterConditionAvailable",
        "status": "True",
        "meaning": "The cluster is available to the hub."
      },
      {
        "type": "ManagedClusterImportSucceeded",
        "status": "True",
        "meaning": "The import controller finished the import. Documented for clusters that have an auto-import secret."
      }
    ],
    "failureIndicators": [
      {
        "type": "HubDeniedManagedCluster",
        "status": "True",
        "meaning": "The hub denied the cluster."
      }
    ],
    "clusterSetLabel": {
      "key": "cluster.open-cluster-management.io/clusterset",
      "expected": "managed"
    }
  }
}
```

### Manual import plan (example, differences only)

```json
{
  "planId": "acm-enroll-6dc84e13",
  "importMethod": {
    "id": "manual",
    "title": "Manual import (fallback)",
    "supported": "ready",
    "fallback": "none: the other method is never chosen automatically"
  },
  "secretReferences": [
    {
      "id": "generated-import-files",
      "secretName": "edge-1-import",
      "namespace": "edge-1",
      "keys": [
        "crds.yaml",
        "import.yaml"
      ],
      "suppliedWhen": "generated by the hub import controller after the ManagedCluster exists.",
      "valuePresent": false,
      "warning": "The files contain pull secret information that is copied to the imported cluster. They are never stored by Preflight, exported or logged. Whoever applies them handles them directly."
    }
  ],
  "stages": [
    "1. verify-prerequisites [read] hub and target",
    "2. create-namespace [create, writes] Namespace/edge-1",
    "3. create-managed-cluster [create, writes] ManagedCluster/edge-1",
    "4. create-klusterlet-addon-config [create, writes] KlusterletAddonConfig/edge-1 in edge-1",
    "5. read-import-files [wait] Secret/edge-1-import in edge-1",
    "6. apply-on-target [manual] target cluster",
    "7. verify-conditions [verify] ManagedCluster/edge-1",
    "8. handoff [handoff] AutoShift"
  ],
  "conditions": [
    "HubAcceptedManagedCluster",
    "ManagedClusterJoined",
    "ManagedClusterConditionAvailable"
  ]
}
```

### Failure and recovery

| When | Then |
|---|---|
| A prerequisite is blocked, unsupported or unknown | Do not start. Report which one. No hub resource is touched |
| A create stage fails | Stop. Report the stage and the scrubbed API answer. Leave everything already created |
| The import does not complete | Report the conditions and the import controller state. Leave the ManagedCluster, namespace and add-on configuration for diagnosis |
| An auto-import Secret is left behind | Report it. A person decides whether to delete it. It is not deleted automatically |
| A ManagedCluster already exists | Verify identity and state. Never import it again. Never relabel it |
| Anyone asks for rollback | There is none, and no automatic destructive action. Detaching deletes the ManagedCluster and needs its own explicit approval in a later phase |

## 7. Simulation

`simulateEnrollment(plan, { failAt })` walks the plan and returns what would happen, each line marked `SIMULATED`, with `requestsMade: 0` and `resourcesCreated: 0`. It validates the plan first (an invalid plan is not simulated). It is a pure function: it calls nothing. The tests replace `fetch`, `http`, `https` and the file writers with functions that throw, run the simulation, and check the module has no network, file or process import.

| Scenario | Outcome |
|---|---|
| Every prerequisite ready | `would_complete`: the writes it would make, then "enrollment itself is not available in this phase" |
| Any prerequisite blocked, unsupported or unknown | `would_not_start`: stops at the first stage and names what blocks it |
| Cluster already enrolled | `already_enrolled`: every write skipped |
| `failAt: create-managed-cluster` | `would_fail`: the namespace is preserved, later stages not reached, no rollback |

Example, blocked (no import controller pod, ClusterSet missing, nothing confirmed):

```text
SIMULATION. Nothing was created, changed or imported. No request was made to any hub or cluster, and no Git change was made.
outcome: would_not_start
 1. SIMULATED would_stop           verify-prerequisites
 2. SIMULATED not_reached          create-namespace
 ...
Live enrollment would not start. Fix every blocked, unsupported and unknown prerequisite first.
```

Example, failure injected at `create-managed-cluster`:

```text
outcome: would_fail
 1. SIMULATED would_run            verify-prerequisites
 2. SIMULATED would_create         create-namespace
 3. SIMULATED would_fail           create-managed-cluster
 4. SIMULATED not_reached          create-klusterlet-addon-config
 ...
Enrollment would stop at create-managed-cluster. Everything already created would be left in place. Nothing is rolled back automatically.
```

## 8. The form

Install OpenShift, Option B only (`Agent-Based Installer + AutoShift`), below the hub check: **ACM enrollment (plan and simulation only)**. It says "No enrollment has occurred" at the top, offers **Auto-import (preferred)** or **Manual import (fallback)**, summarizes the hub, ACM release, ClusterSet and new cluster, has **Check enrollment prerequisites** (read only) and the prerequisite list with Ready / Blocked / Unknown / Unsupported, three confirmations for what Preflight cannot check, an expandable **Enrollment plan** with a download, and **Simulate enrollment** with every line marked SIMULATED. Help is in the `?` popovers. There is no credential field. Option A and Option C do not show it.

The form fields are `openshift.agent_installer.autoshift.enrollment_method` (`auto` or `manual`, default `auto`) and `enrollment_attest_hub_path`, `enrollment_attest_permissions`, `enrollment_attest_images` (`true` or empty). They are form choices, not credentials, and they do not change AutoShift values, Step 5, or Option A. **They are not yet consumed by `infra.ado`; the contract is proposed here and is Phase 2's to settle.**

## 9. What Phase 2 would need (not authorized)

1. A decision to authorize an `infra.ado` role for enrollment, its job template and workflow node, and the preflight JSON contract for the fields above. The role belongs beside `ocp_acm` and `ocp_acm_policy` and must follow the shared-primitives rule: look up first, never fail because an object exists.
2. A decision on a permission review: `SelfSubjectAccessReview` is a POST that creates no stored object, but it is not a GET. Until it is authorized, create permissions stay **unknown** unless a person confirms them.
3. The unverified items in section 3, settled against the hub's ACM release.
4. A source for the credential at run time (Vault) and a rule for its lifetime.
5. Status polling bounds and the owner of detach.
6. Disconnected: the klusterlet and add-on image list for the release, added to the Airgap mapping as inferred.

## 10. Security follow-up

The earlier Airgap mapping endpoint could return a posted pull secret and sent it to the companion (see `docs/troubleshooting/airgap-map-response-credentials.md`). The response allowlist stops future exposure; it cannot recall a credential already disclosed. Identify any real pull secret, token or private key that went through that endpoint, a companion, or its logs, and rotate it through your operational process. Enrollment adds no new place for a credential to land: none is collected.
