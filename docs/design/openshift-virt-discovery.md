# OpenShift Virt VM — Step 4 cleanup and read-only discovery

Status: Phase 1 done (UI cleanup, mode inheritance). Phase 2 implemented in source
(discovery, permission verification, freshness, provenance); awaiting review. Phase 3 not
started. Separate from AutoShift/ACM enrollment.

## 1. Responsibilities (unchanged)

| Step | Owns |
|---|---|
| 1 | Local Ansible vs AAP (`aap.enabled`), environment |
| 3 | OpenShift connection, auth, TLS (`openshift.*`) |
| 4 | VM defaults, discovery, Self Service policy |
| 5 | Review |
| 6 | Bootstrap (one engine) |

Step 4 reads Step 1 through `virtStep4Mode(data)` (`src/openshiftVirtStep4.mjs`), which
wraps the same `aapEnabled()` Review and Bootstrap use. Step 4 has no Local/AAP control
and never writes `aap.enabled`.

## 2. Phase 1 (done)

| Before | After |
|---|---|
| Grey "Provisioning execution (AAP)" panel under the VM form: Load Phase-A, Validate launch preview, Launch provisioning job, Effective configuration, Warnings, Show Ansible variables | Not rendered. `ProvisionVirtLaunchPanel.jsx` and `/api/controller/jobs/provision-virt/{preview,launch}` and `/api/controller/jobs/:id/status` are kept, unreferenced by Step 4 |
| Self Service policy form always visible | Visible only when Step 1 uses AAP. Local mode shows one line only if a saved policy exists. Saved policy is never edited or deleted by a mode switch |
| Intro told the user to validate and launch | Says Preflight configures defaults and does not create the VM; names the Advanced AAP template only in AAP mode |
| "Advanced collection variables" | "Advanced settings" |

Done in Phase 2: A/B/C section layout, the "Discover OpenShift resources" button (was
"Detect"), and the separate "Verify create permissions" action. See section 10.

## 3. What exists today

* Connection: `resolveOpenshiftVirtConnection()` (shared from Step 3 when OpenShift is
  selected and complete, else the VM's own fields). Deselecting OpenShift keeps the VM.
  Validation, preview and the Bootstrap payload already use this one function.
* `POST /api/openshift/virt-discovery`: namespaces, StorageClasses, NADs, DataSources
  (one namespace), `VirtualMachineClusterInstancetype` (fixed `v1beta1`). Per-list failure
  falls back to typing. Pure parsing is in `src/ocpVirtDiscovery.mjs`.
* `POST /api/openshift/virtualization-check`: operator CSV + HyperConverged.
* Both take the token in the request body, use `GET` only, and do not log or return it.
* Results are kept only in React state (`virtDiscovery`, `ocpVirtCheck`), never in the
  preflight JSON.

## 4. Gaps Phase 2 must close

1. **401 and 403 are indistinguishable.** `openshiftApiGetJson` rejects both with one
   message and no status code, so "Access denied" cannot be told from "Unable to verify".
   Needs a typed error (`kind`: `unauthorized`, `forbidden`, `not_found`, `timeout`,
   `network`, `tls`, `server`, `too_large`, `bad_response`) with a fixed, safe message.
   Error text must never include response bodies.
2. **404 is treated as "empty".** For a namespaced list that conflates "CRD not installed"
   with "no objects". Use API discovery (`/apis/<group>`, `/apis/<group>/<version>`) to
   decide `api_missing` first.
3. **Hard-coded API versions** (`instancetype.kubevirt.io/v1beta1`, `cdi.../v1beta1`).
   Pick the served version from group discovery, preferring the group's preferred version.
4. **Stale detection keys on API host only.** A new token or TLS choice on the same host
   leaves old results showing. Use an in-memory connection key (host, TLS flag, short
   token fingerprint computed in the browser and never stored or sent as a key).
5. Missing: HyperConverged/KubeVirt conditions, namespaced instance types, preferences,
   PVC/DataVolume/Template listings, StorageProfile, ResourceQuota, LimitRange, existing
   VMs, permissions, cluster identity.

## 5. Phase 2 API (extend the existing endpoint)

Keep `POST /api/openshift/virt-discovery` (POST only to keep the token out of the URL;
every upstream call is `GET`). Request is unchanged plus optional
`namespace` (a candidate VM namespace) and `vm_name` (for conflict check). Response gains:

```jsonc
{
  "schemaVersion": 2,
  "readOnly": true,
  "apiHost": "https://api…:6443",          // identity, not secret
  "discoveredAt": "ISO-8601",              // `checkedAt` kept for compatibility
  "cluster": { "version": "4.x", "platform": "…" },
  "readiness": {
    "overall": "ready|not_installed|not_ready|unable_to_verify|access_denied",
    "hyperconverged": { "state": "…", "conditions": [{ "type", "status", "reason" }] },
    "kubevirt":       { "state": "…", "conditions": [] },
    "operator":       { "state": "…", "phase": "Succeeded" },
    "apis": [{ "group", "version", "served": true }]
  },
  "resources": {
    "<key>": { "state": "ok|empty|api_missing|access_denied|unavailable", "count": 0, "message": "safe text" }
  },
  "choices": { "namespaces": [], "storageClasses": [], "networkAttachments": [],
               "bootSources": [], "instanceTypes": [], "preferences": [] },
  "info": { "pvcs": [], "dataVolumes": [], "templates": [] },
  "quotas": { "<namespace>": { "resourceQuotas": [], "limitRanges": [] } },
  "existingVms": { "<namespace>": ["name"] },
  "permissions": { "createVm": "unknown|allowed|denied", "basis": "not_verified|…" },
  "verified": ["…"], "unknown": ["…"]
}
```

Rules:

* `ready` only when the HyperConverged `Available` condition is `True` and `Degraded` is
  not `True`. Any failed read is `unable_to_verify` or `access_denied`, never `ready`.
* A boot source is `choices.bootSources[].ready` only when the DataSource `Ready`
  condition is `True` (the current code treats a missing condition as ready; Phase 2
  changes that to unknown). Image type and source reference are shown.
* **Supported boot mechanism = DataSource `sourceRef`** (`ocp_virtualization`
  `source_kind` default). PVCs, DataVolumes and Templates are `info` only, labeled
  "not used by the provisioning role", never selectable.
* StorageClass: name, default flag, provisioner, volumeBindingMode, allowVolumeExpansion.
  StorageProfile access/volume modes shown when readable. RWX, live migration and
  health are reported `unknown` unless a StorageProfile states them.
* NADs: namespace, name, CNI type from `spec.config` when parseable. Not claimed suitable
  for VMs.
* Namespaces: visible is not writable. Writable is `unknown` unless verified (see 6).
* Quotas/limits/VM counts: reported per candidate namespace; unreadable means `unknown`.
  The role's own quota checks are unchanged.
* Results are returned to the browser and kept in memory only. Nothing is written to the
  preflight JSON or to disk, and the token is not echoed.

## 6. Verifying "can create VMs" (Option B approved)

Kubernetes answers "can I create X" only through `SelfSubjectAccessReview` /
`SelfSubjectRulesReview`, both `POST`. They create no persistent object and change no
cluster state, but they are not `GET`.

* **Option A:** GET-only; report `createVm: unknown`. Not chosen.
* **Option B (approved, built):** an explicit, user-clicked "Verify create permissions"
  that sends `SelfSubjectAccessReview` requests. The only allowlisted non-GET path.

Discovery itself stays GET-only: the discovery runners are handed only `get`, never the
access-review method. Tests record the real requests and fail on any other method.

## 7. Form behavior (Phase 2)

* Discovery runs only on click. Not on Step 4 open. Discovering again re-runs it.
* Results never overwrite a field. Discovered values are offered as choices (datalist
  and dropdowns). The only writes are the user's own edits. Provenance is computed at
  render time from the value and the discovered list (`fieldProvenance`), so nothing is
  stored or recorded: **Found on cluster** (value is in the list), **Entered manually**
  (it is not), **Not verified** (discovery has not run), **Could not be read** (that list
  was unreadable or its API is not installed).
* Changing the effective connection (host, token, TLS, CA) hides the results.
* Section A (discover), B (VM defaults), C (AAP Self Service, shown only for AAP).

## 8. Security

Token in request body only, used for the request, never logged or returned. No SSH key
contents logged. Typed safe error messages, no response bodies. Upstream methods are
`GET` only (plus Option B if approved). Tests assert the upstream method set.

## 9. Tests (Phase 2 additions)

Read-only method guard, readiness states, namespace/permission reporting, boot-image
readiness, instance-type group-version discovery, StorageClass/NAD parsing, quota
reporting, 401 vs 403 vs 404 vs timeout, connection inheritance, stale invalidation,
no overwrite of user values, AAP/Local visibility, Advanced and Self Service names.

## 10. Phase 2 as built

### Modules

| Module | Where | Role |
|---|---|---|
| `src/ocpApiTransport.mjs` | server only | `get` and `selfSubjectAccessReview` only. Typed errors with fixed safe messages. Refuses non-approved POST bodies and any path that is not a relative API path |
| `src/ocpVirtApi.mjs` | server only | API discovery (`/apis`, `/apis/<group>/<version>`), per-resource states, `runVirtDiscovery({get})`, `runVirtualizationCheck({get})` |
| `src/ocpVirtPermissions.mjs` | server only | The permission list derived from the provisioning role, SSAR interpretation, conservative summary |
| `src/ocpVirtResourceStates.mjs` | browser safe | States, labels, `cleanNamespaceList` |
| `src/ocpVirtFreshness.mjs` | browser safe | Session-salted connection fingerprint, scope checks |
| `src/ocpVirtDiscovery.mjs` | browser safe | Pure parsers (extended) |
| `src/ocpVirtDiscoveryView.mjs` | browser safe | Provenance, summary rows, readiness and permission view-models |
| `src/OpenshiftVirtDiscoverySection.jsx` | browser | Section A, pure display |

### Endpoints

| Route | Method upstream | Notes |
|---|---|---|
| `POST /api/openshift/virt-discovery` | GET only | Same fields as before, plus optional `namespaces`, `vm_name`. Same five lists and `detected` flags, plus `status`, `resources`, `scope`, `readiness`, `storage`, `instanceTypeDetails`, `otherBootSources`, `perNamespace` |
| `POST /api/openshift/virtualization-check` | GET only | Now also reads KubeVirt and reports whether the VM role's APIs are served |
| `POST /api/openshift/virt-permissions` | GET + SSAR POST | New. Needs `namespaces` (max 5). Never expands to discovered namespaces |

### Resource states (a 404 is never "empty")

`ok`, `empty`, `api_missing` (API discovery was readable and omitted it), `unauthorized`
(401), `access_denied` (403), `unavailable` (timeout, network, TLS, 5xx, or a 404 on a
list whose API exists). Only `ok` and `empty` are answers about the cluster. Overall
status is `complete`, `partial`, `authentication_failed` or `api_unavailable`.

### What the VM role can use

The role boots only from a DataSource `sourceRef` and uses cluster instance types and
preferences only. PVCs, DataVolumes, templates, namespaced instance types and namespaced
preferences are listed under "Other resources found (not used by the provisioning role)"
and are not offered as choices. A DataSource without a `Ready` condition is "not
verified", not ready.

### Permissions checked (per selected namespace)

Read namespace, create namespace (only if missing), read and create VirtualMachine,
`datavolumes/source` create in the boot image namespace (CDI clone authorization), read
and optionally create the network attachment (bridge), read quotas and limit ranges
(optional). Overall is Allowed only when every required check is Allowed. Denied and
Unable to verify are never shown as Allowed.

### Freshness

A result carries a fingerprint of host, TLS flag, token and CA, salted per page load and
held in React state only. It is never saved, exported, logged or sent. Any change hides
the result with a message. Namespace and boot-image-namespace changes are handled
separately (`scopeStatus`): cluster-wide lists stay, namespace-scoped parts are marked as
read for a different namespace.

### Not done

Phase 3 has not been started. Nothing in Bootstrap, `infra.ado` or the provisioning role
changed in Phase 2. CA configuration is part of the freshness fingerprint, but the form
has no CA field today, so it is not yet exercised from the UI.
