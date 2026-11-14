---
component: install-aap-hub-s3
keywords: automation hub minio, hub s3, hub-s3-secret, s3-endpoint, object_storage_s3_secret, configure hub with minio, create s3 secret, detect secret, minio bucket, aap hub s3
status: resolved
---

# Automation Hub on MinIO / S3 (Install AAP)

**Component:** Install AAP → Automation Hub → S3/MinIO  
**Status:** resolved (documented procedure)  
**Applies to:** AAP Operator 2.5+ platform CR (`AnsibleAutomationPlatform`), ADO `install_aap` → `infra.aap_utilities.aap_ocp_install`

## What the Operator actually supports

The Operator does **not** take separate CR fields for S3 endpoint, bucket, region, or access keys.

| Location | Fields |
|----------|--------|
| CR `spec.hub` | `storage_type: S3`, `object_storage_s3_secret: <Secret name>` |
| Kubernetes Secret (same AAP namespace) | `s3-access-key-id`, `s3-secret-access-key`, `s3-bucket-name`, `s3-region`, optional `s3-endpoint` |

There is **no** Operator CR field for a custom S3 CA. Use an `https://` endpoint and cluster trust stores.

ADO Preflight maps:

- `component_config.aap.hub_storage_type` → `aap_ocp_install_hub.storage_type`
- `component_config.aap.hub_s3_secret` → `aap_ocp_install_hub.object_storage_s3_secret`

Form fields `hub_s3_endpoint`, `hub_s3_bucket`, and `hub_s3_region` are written into the Secret via Detect / Copy / Remap — not onto the CR.

## Symptoms

- Hub install fails or Hub cannot store content after Install AAP with S3 selected.
- Review shows Hub S3 secret name but install still points at empty or wrong object storage.
- Detect finds `minio/minio-creds` but Hub cannot use it (wrong key names).
- Detect finds `aap-chad/hub-s3-secret` without `s3-endpoint` (MinIO needs the endpoint key).

## Root cause

1. MinIO root Secrets use `MINIO_ROOT_USER` / `MINIO_ROOT_PASSWORD` — not Hub keys.
2. Secrets are namespaced; Hub can only mount a Secret in the AAP namespace.
3. Endpoint/bucket must be **inside** the Secret; saving them only in JSON does not configure the Operator.

## Preparation (MinIO)

1. Install MinIO on the **same** OpenShift cluster you will install AAP on (do not mix DEV MinIO with PROD API).
2. Create a dedicated bucket (example: `dev-aap-hub`).
3. Note the API route (example: `https://minio-api-minio.apps.ocp-dev.dev.rhlab`).

## Create `hub-s3-secret` (safe oc)

Use a subshell so a failed `oc` cannot exit your interactive shell (`set -e` safe):

```bash
(
  set -euo pipefail
  NS="${AAP_NS:-aap-chad}"
  SECRET_NAME="${HUB_S3_SECRET:-hub-s3-secret}"
  ENDPOINT="${MINIO_ENDPOINT:?set MINIO_ENDPOINT}"
  BUCKET="${MINIO_BUCKET:?set MINIO_BUCKET}"
  REGION="${MINIO_REGION:-us-east-1}"
  ACCESS_KEY="${MINIO_ACCESS_KEY:?set MINIO_ACCESS_KEY}"
  SECRET_KEY="${MINIO_SECRET_KEY:?set MINIO_SECRET_KEY}"
  oc -n "$NS" create secret generic "$SECRET_NAME" \
    --from-literal=s3-access-key-id="$ACCESS_KEY" \
    --from-literal=s3-secret-access-key="$SECRET_KEY" \
    --from-literal=s3-bucket-name="$BUCKET" \
    --from-literal=s3-region="$REGION" \
    --from-literal=s3-endpoint="$ENDPOINT" \
    --dry-run=client -o yaml | oc apply -f -
  oc -n "$NS" get secret "$SECRET_NAME" -o jsonpath='{.data}' >/dev/null
  echo "Secret ${NS}/${SECRET_NAME} applied (values not printed)."
)
```

## Preflight: Detect Secret / Use this Secret

1. Install AAP → General: set OpenShift API + token (target cluster) and AAP namespace.
2. Automation Hub tab → **S3 object storage**.
3. Enter **S3 endpoint**, **bucket**, and **region** (these seed Copy/Remap).
4. **Detect Secret** (read-only: names and key names only).
5. Prefer a **compatible** Secret already in the AAP namespace → **Use this Secret**.
6. If `s3-endpoint` is missing, use **Update Secret (add endpoint)…** (overwrite confirm).
7. If only `minio/minio-creds` exists → **Copy to AAP Namespace…** (remaps MinIO root keys + writes bucket/region/endpoint).

Cross-namespace: Secrets cannot be referenced across namespaces.  
Cross-cluster: Detect uses the configured OpenShift API only — it will not see MinIO Secrets on another cluster.

## Where to enter the endpoint

Install AAP → Automation Hub → **S3 endpoint (MinIO / S3-compatible)**.  
That value becomes Secret key `s3-endpoint` when you Copy/Remap. The Operator reads it from the Secret.

## Review & Validate

Review shows Secret name, endpoint, bucket, region, and notes that the CR only consumes the Secret name. Installation is blocked when Secret name, bucket, region, or endpoint is empty for Hub S3.

## Verification

```bash
(
  set -euo pipefail
  NS="${AAP_NS:-aap-chad}"
  SECRET_NAME="${HUB_S3_SECRET:-hub-s3-secret}"
  oc -n "$NS" get secret "$SECRET_NAME" -o jsonpath='{range $k,$v := .data}{$k}{"\n"}{end}'
)
```

Expect key names (not values): `s3-access-key-id`, `s3-secret-access-key`, `s3-bucket-name`, `s3-region`, `s3-endpoint`.

After Bootstrap generate, confirm group vars include:

```yaml
aap_ocp_install_hub:
  storage_type: S3
  object_storage_s3_secret: hub-s3-secret
```

## Troubleshooting

| Issue | Check |
|-------|--------|
| Secret not detected | API host/token point at the cluster where MinIO/AAP live; namespace is set |
| Compatible but Hub fails | Secret missing `s3-endpoint` for MinIO |
| Wrong cluster | DEV MinIO Secret will not appear when API is PROD |
| Redacted JSON import | Secret **name** may remain; credential values never come from redacted export |

## Related

- Preflight helpers: `src/hubS3SecretDetect.mjs`, `src/aapInstallComponents.mjs`
- ADO overlay: `bootstrap_generate_env_vars` → `aap_ocp_install_hub.object_storage_s3_secret`
- Role: `infra.aap_utilities.aap_ocp_install` platform template `spec.hub`
