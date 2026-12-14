---
id: aap-install-gateway-without-controller-hub
component: ado-preflight
status: source-fixed
keywords: troubleshooting, aap, install, gateway, without, controller, hub
---

# Install AAP — Gateway/PostgreSQL/Redis up, Controller/Hub missing

**Status:** source-fixed (readiness surfacing) · runtime-observed on DEV  
**Component:** Install AAP / AnsibleAutomationPlatform Operator  
**Cluster (observed):** `https://api.dev.example.com:6443` · namespace `aap`

## Symptoms

- Platform CR `AnsibleAutomationPlatform` exists.
- Pods for Gateway, managed PostgreSQL, and Redis are Running.
- No `AutomationController` or `AutomationHub` CRs.
- Preflight / Bootstrap may have exited 0 for generation/apply while the platform is not Ready.

## Error text (Platform conditions)

```text
Failure=True reason=Failed message=unknown playbook failure
Successful=False
Running=True|False (reconcile loop)
```

Operator manager log (aap-gateway-operator-controller-manager) shows:

```text
EventData.Task: Check django users list for admin user
EventData.FailedTaskPath: .../roles/ansibleautomationplatform/tasks/create_admin_user.yml:3
fatal: ... attempts: 60 ... censored (no_log: true)
```

## Root cause (DEV observation — do not assume for every cluster)

1. **Not a Preflight “Controller/Hub disabled” bug.** Live Platform `spec.controller.disabled=false` and `spec.hub.disabled=false`.
2. **Operator reconciliation stall after Gateway.** Child Controller/Hub CRs are created later in the Platform playbook; failure at Gateway admin user check stops before those CRs appear.
3. **Gateway admin user was never created.** Direct probe of the Gateway API on pod port **8080** returns `ping` 200 with `db_connected=true`, but `admin` + `aap-admin-password` returns `Invalid username/password` (auth_audit: Authentication failed for username: admin). The Operator task at `create_admin_user.yml:3` retries 60 times (`no_log`) and fails.
4. **Envoy proxy has zero listeners.** Service/Route target port **8000** (Envoy) returns empty reply / OpenShift “Application is not available” 503. Envoy admin shows `total_listeners_active: 0` while LDS updates succeed with empty payloads (`POST /v3/discovery:listeners` → 200, 2 bytes). Pod readiness still passes because the API container probes **localhost:8080**.
5. **`spec.database` was missing** because `infra.aap_utilities` (3.5.0 / 4.0.0)
   (`aap_ocp_install` → `build-platform-cr.yml`) merges
   `platform_manifest_overrides` at the CR **document root**. ADO previously
   emitted `{database: {...}}`, which became a sibling of `spec` (visible in
   last-applied) and was pruned by the CRD. PVC then used Operator defaults
   (observed 8Gi on `nfs-csi` while form requested 20Gi / `example-iscsi-storage`).
   **Fixed in ADO source** by nesting overrides as `{spec: {database: {...}}}`.
   Database mis-nesting and Gateway admin-user Failure are **separate** issues;
   fixing the handoff alone does not repair an already-broken Gateway instance.

## Resolution

1. Rebuild Preflight Init (8099) so Bootstrap uses the ADO overlay that emits
   `platform_manifest_overrides.spec.database` (not root `database`).
2. Delete the broken AAP instance resources in the target namespace (Platform CR,
   Gateway/Postgres/Redis workloads, PVCs, instance secrets) — **not** a full
   namespace/Operator/StorageClass wipe unless explicitly approved as a separate
   DEV reset. Then run Install AAP once through the normal Bootstrap path.
3. After apply, confirm live CR has `spec.database.postgres_storage_class` (and
   size under `spec.database.storage_requirements`), not a root-level `database`.
4. Do **not** treat Gateway pods Running alone as success. Wait for Platform
   `Successful=True`, Envoy serving on :8000 (route not OpenShift 503), admin
   login working, and selected Controller/Hub CRs present.

## Discovery commands (read-only)

```bash
oc -n aap get ansibleautomationplatform,automationcontroller,automationhub
oc -n aap get ansibleautomationplatform aap -o jsonpath='{range .status.conditions[*]}{.type}={.status}: {.reason} — {.message}{"\n"}{end}'
oc -n aap get ansibleautomationplatform aap -o json | jq '{root_database: .database, spec_database: .spec.database, last_applied_root_database: (.metadata.annotations["kubectl.kubernetes.io/last-applied-configuration"]|fromjson|has("database"))}'
oc -n aap logs deploy/aap-gateway-operator-controller-manager --tail=200 | grep -E 'FailedTask|fatal|EventData.Task|Check django'
oc -n aap get route,pvc,pods
# Envoy listener count (port-forward Envoy admin 19000): curl -s localhost:19000/stats | grep total_listeners_active
```

## Verification

- Platform `Successful=True` and `Failure` not True.
- `AutomationController` and `AutomationHub` CRs present when selected.
- Preflight readiness assessment `ready: true` (not partial / gateway_ready_children_missing).

## Related

- Forced namespace/Operator/storage finalizer wipe remains a **separate, explicitly approved DEV-only** operation — not part of normal Clean Reinstall.
