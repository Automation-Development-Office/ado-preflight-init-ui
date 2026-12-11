# C4 — Confirmed credential removal

**Status:** implemented in source — stop for approval.  
**Depends on:** C3 (encrypted authentication downloads).

## Workflow

1. Installation completes  
2. Automatic verification finishes  
3. Operator downloads the encrypted authentication bundle  
4. Operator confirms the archive was saved and successfully decrypted  
5. Operator authorizes removal with the established Vault password  
6. Preflight removes retained authentication files  
7. Cluster Access shows persistent cleanup status  

Credentials are **never** deleted solely because an HTTP download response completed.

## Endpoint

`POST /api/openshift-agent/iso/:id/auth-bundle/remove`

Body:

```json
{
  "password": "<established Vault password>",
  "confirmed": true,
  "acknowledged": true
}
```

(`archiveSavedAndDecrypted: true` is accepted as an alias for `acknowledged`.)

### Gates (server-enforced)

| Requirement | Notes |
|-------------|--------|
| Active credential protection | Bound CP store |
| Password verify | Same scrypt verify + rate limit as download |
| Installation ownership / historical adoption | Same as C3 |
| Secure transport + origin | Same as C3 |
| Explicit confirmation + acknowledgment | Browser claims alone are insufficient without both flags |
| Prior authorized encrypted delivery | `credentialLifecycle.authBundleAuthorizedDeliveryAt` set when the HTTP response **finishes** successfully (not on interrupt; not proof of browser save/decrypt) |
| No active install / monitor / verify / archive op | Per-installation credential lock |
| No arbitrary paths | Allowlist only |

The server **cannot** prove successful decryption. The checkbox is an explicit operator acknowledgment.

## Filesystem allowlist

Relative to `iso-<id>/`:

| Path | Action |
|------|--------|
| `work/auth/kubeconfig` | Delete (regular file only) |
| `work/auth/kubeadmin-password` | Delete (regular file only) |
| `work/auth/*` matching temp archive patterns | Delete known temps only |

Containment: `isInsideRoot`, symlink rejection, regular-file validation, bounded directory reads. Does **not** recursively delete the workspace, follow symlinks, remove CP/Vault hash state, revoke kubeadmin, or claim secure erasure.

Credential-named files outside `work/auth/` are **reported** in `reportedExtraCredentialArtifacts`, not blindly deleted.

## Lifecycle metadata (sanitized)

Persisted on installation `meta.json` (never passwords, archive bytes, or credential values):

```json
{
  "credentialsRemoved": false,
  "credentialLifecycle": {
    "authArtifactsAvailable": true,
    "authBundleAuthorizedDeliveryAt": "ISO-8601|null",
    "operatorCleanupAcknowledgedAt": "ISO-8601|null",
    "cleanupStatus": "none|in_progress|complete|partial|failed",
    "cleanupCompletedAt": "ISO-8601|null",
    "cleanupError": null,
    "removedPaths": [],
    "reportedExtraCredentialArtifacts": []
  }
}
```

On status reads, metadata is reconciled with filesystem presence (including symlink leftovers). Success is never reported while allowlisted credential paths remain.

## Concurrency

Per-installation `withCredentialOp` serializes encrypted archive generation and cleanup. Cleanup sets `cleanupStatus: in_progress` before deletes. Duplicate removal is idempotent when files are already gone. Partial deletes leave `partial` and are safely retryable. Meta writes reuse the C3 unique-tmp + write-chain coordination.

## UI

- Button label: **Download encrypted credentials**
- After download: PatternFly confirmation modal (once per session unless Keep for now)
- Keep for now → **Remove stored credentials** remains available in Cluster Access
- After removal: console URL, install status, verification retained; downloads disabled; not shown as install failure

## Deployment persistence (do not execute here)

| State | Location | Survives restart when |
|-------|----------|------------------------|
| Installation meta + cleanup | `PREFLIGHT_ISO_DIR` / host `ADO_PREFLIGHT_INSTALLATIONS_DIR` | Mounted persistent (see `restart_pod.sh`) |
| Credential-protection hash | `PREFLIGHT_AUTH_DIR` | **Must** be mounted persistently — not yet wired in `restart_pod.sh` (document for C5) |
| Auth files under `work/auth/` | Same installation volume | Until confirmed removal |

### Required environment (secure transport)

Same as C3: `PREFLIGHT_TRUSTED_PROXY_CIDRS`, `PREFLIGHT_ALLOW_PUBLISHED_LOCALHOST` / `PREFLIGHT_BEHIND_TLS_PROXY`, `PREFLIGHT_TRUSTED_ORIGIN` as applicable. Directory modes: auth `0700`, credential files `0600`, meta `0640`.

### Gap for C5

Confirm `PREFLIGHT_AUTH_DIR` host bind-mount (or PVC path) in Podman/`restart_pod.sh` and OpenShift deployment so bind state survives container replacement alongside installations.

## Non-goals

General UI login, plaintext downloads, Pod Terminal restore, automatic deletion of existing real credentials, live installer execution, container rebuild, Git/GHCR, cluster kubeadmin revocation.
