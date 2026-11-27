---
component: install-aap-postgres
keywords: aap postgres, postgresql storageclass, managed postgres, nfs-csi postgres, synology-iscsi, platform_manifest_overrides database, postgres probe timeout, wait for database, create postgresql users
status: source-fixed
---

# AAP managed PostgreSQL storage (Install AAP)

**Component:** Install AAP → General → Database Configuration  
**Status:** source-fixed (Preflight Init + ADO overlay; verify on next Bootstrap)  
**Applies to:** AAP Operator 2.5+ `AnsibleAutomationPlatform` CR, ADO `install_aap` → `infra.aap_utilities.aap_ocp_install`

## What the Operator actually supports

| Location | Fields |
|----------|--------|
| CR `spec.database` | `postgres_storage_class`, `storage_requirements.requests.storage`, optional `resource_requirements` |
| External DB | `database_secret` (Secret name with connection settings) |

`infra.aap_utilities.aap_ocp_install` has **no** first-class PostgreSQL StorageClass key. ADO maps Preflight fields through:

`component_config.aap.postgres_storage` → `aap_ocp_install_platform.platform_manifest_overrides.spec.database.postgres_storage_class`

**Handoff note (infra.aap_utilities 3.5.0):** `platform_manifest_overrides` is combined at the AnsibleAutomationPlatform *document root*. Database must be nested under `overrides.spec.database`. A bare `{database: ...}` becomes a sibling of `spec`, is recorded in last-applied annotations, and is **dropped** from the live CR (`spec.database` stays empty).

Hub file storage (`file_storage_storage_class`) and Hub S3 (`object_storage_s3_secret`) are **independent**. You can use iSCSI for Postgres and NFS or MinIO for Hub content.

## Topology

A fresh **unified** AAP install normally uses **one managed PostgreSQL** StatefulSet for the platform, with separate logical databases/users for Gateway, Controller, Hub, and EDA. Components do not each require their own Postgres pod.

## Symptoms

- Postgres PVC Bound on `nfs-csi` (or another NFS class).
- Postgres pod Ready but **liveness/readiness probe timeouts** and restarts.
- AAP CR conditions: Failure on **Wait for Database**, **Create PostgreSQL users**, or **Check django users**.
- No AutomationController / AutomationHub CRs yet; Gateway route returns **503**.
- `oc -n <ns> get ansibleautomationplatform -o json | jq '.items[].spec.database'` shows `null`.

## Root cause

1. Preflight only exposed a general / Hub Default Storage Class.
2. When `spec.database` is unset, the Operator uses the **cluster default** StorageClass.
3. If that default is NFS (`nfs-csi`), managed Postgres is unstable under probe load and database initialization fails.

## Resolution (new installs)

1. Install AAP → **General** → **Database Configuration**.
2. Choose **Managed PostgreSQL**.
3. **PostgreSQL StorageClass (Optional)** — leave blank to inherit **General** StorageClass; set a value only to override for Postgres (lab: `synology-iscsi-storage`).
4. Resolution order: explicit override → General → leave unset (Operator/cluster default). ADO never invents a class when both are blank.
5. Set **Database size** (lab: `20Gi`).
6. Configure Hub content separately (NFS file or S3/MinIO).
7. Review shows the **effective** PostgreSQL StorageClass and whether it is explicit, inherited, or unset. Blank override is not a red blocker. An explicit class missing from the cluster Refresh is red. NFS on the effective class is a **yellow** warning.

## Existing Bound PVC (do not auto-migrate)

A Bound PVC **cannot** change StorageClass in place. Preflight does not modify live Postgres PVCs.

Choose deliberately:

- Clean lab reinstall of the AAP namespace / CR after backup if needed, **or**
- Operator-documented migration / restore onto a new PVC.

Diagnostic (read-only):

```bash
(
  echo "===== CLUSTER ====="
  oc whoami --show-server

  echo "===== AAP DATABASE CONFIGURATION ====="
  oc -n aap-chad get ansibleautomationplatform \
    -o json | jq '.items[] | {
      name: .metadata.name,
      database: .spec.database
    }'

  echo "===== POSTGRESQL PODS ====="
  oc -n aap-chad get pods -o wide | grep -Ei 'postgres|NAME'

  echo "===== POSTGRESQL PVCs ====="
  oc -n aap-chad get pvc -o wide

  echo "===== AVAILABLE STORAGE CLASSES ====="
  oc get storageclass
)
```

## Verification

- Review shows `PostgreSQL StorageClass: <block-class>` and `PostgreSQL storage check: compatible` (or an intentional warning you accepted).
- After Bootstrap apply, `spec.database.postgres_storage_class` matches the form.
- New Postgres PVC uses that class (not cluster-default NFS).
- Operator progresses past database user creation; Controller/Hub CRs appear.

## Related

- Hub MinIO/S3: `docs/troubleshooting/aap-hub-minio-s3.md`
- Preflight contract: `AAP_PLATFORM_DATABASE_OPERATOR_CONTRACT` in `src/aapInstallComponents.mjs`
