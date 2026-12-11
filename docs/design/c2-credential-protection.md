# C2 — Scoped credential protection (binding and verification)

**Status:** implemented in source — stop for approval before C3.  
**Parent:** Option A + C1 approved.

## What shipped

- Server-side scrypt hash of the Step 1 Vault password (`credential-protection.json`)
- Infrastructure setup-token activation (no general login / sessions)
- Step 1 compact Credential Protection panel
- Change-password (current + new + confirm)
- Infrastructure `credential-protection-reset` and `credential-protection-adopt`
- Server-side gate on `POST /api/openshift-agent/iso/generate`
- Historical installation authorization model (adopt required)
- Transport rules for loopback, published localhost, and explicit TLS-proxy deployments

## Password hashing

| Parameter | Value |
|-----------|-------|
| Algorithm | Node `crypto.scrypt` |
| N | **32768** (evaluated; 2× prior S3a 16384) |
| r | 8 |
| p | 1 |
| keylen | 32 |
| salt | 16 random bytes |
| maxmem | 128 MiB |
| Concurrent scrypt ops | **2** (`SCRYPT_MAX_CONCURRENT`) |
| Password length | 12–256 |

Stored encoding embeds N/r/p so older hashes still verify. N=131072 deferred (too heavy on the Node event loop without workers).

## Persistence

```text
$PREFLIGHT_AUTH_DIR/
  credential-protection.json
  credential-protection-adoptions.json
  setup-token.json
```

Modes `0700` / `0600`, atomic exclusive create on bind, symlink rejection. Never under installation workspaces.

## API contracts

| Method | Path | Notes |
|--------|------|-------|
| GET | `/api/credential-protection/status` | `state`, `bound`, `boundAt` — **no** hash/token |
| POST | `/api/credential-protection/bind` | `{ setupToken, password, confirmPassword }` |
| POST | `/api/credential-protection/change-password` | `{ currentPassword, newPassword, confirmNewPassword }` |
| GET | `/api/credential-protection/install-readiness` | Same gate as ISO generate |

Internal (service, for C3/C4): `verify(req, password)`, `installationCredentialAuthorization(...)`.

No unauthenticated “does this password match?” probe beyond gated operations.

## CLI

```bash
node scripts/preflight-admin.mjs setup-token
node scripts/preflight-admin.mjs credential-protection-reset
node scripts/preflight-admin.mjs credential-protection-adopt <installationId>
```

Passwords are never CLI argv. Reset does **not** delete `work/auth/` files and does **not** auto-bind.

## Historical installations

Existing installs may predate credential protection (for example a recently completed OpenShift install whose `work/auth/` files remain on disk).

| Rule | Behavior |
|------|----------|
| Preserve files | Reset / bind / adopt **never** delete kubeconfig or kubeadmin-password |
| Bind alone | Does **not** authorize historical credential APIs |
| Post-bind installs | `createdAt >= boundAt` → authorized for future C3/C4 |
| Pre-bind installs | Require `credential-protection-adopt <installationId>` after bind |
| After reset | Adoptions cleared; re-bind + re-adopt required before historical credential ops |

Infrastructure administrators with `PREFLIGHT_AUTH_DIR` / exec access can adopt historical installs and thereby authorize protected downloads of those artifacts once C3 exists. That authority must be controlled operationally.

Silent first-visitor binding after reset is forbidden.

## Transport

Sensitive CP operations allow:

1. Direct loopback socket  
2. Direct HTTPS to Node  
3. Podman published HTTP when `Host` + `Origin` are localhost / 127.0.0.1  
4. `PREFLIGHT_BEHIND_TLS_PROXY=1` **and** matching `PREFLIGHT_TRUSTED_ORIGIN` (OpenShift Route TLS termination)

Form “Disable TLS” / `skip_tls_verify` never bypasses these rules. Arbitrary `X-Forwarded-*` is not trusted without the explicit proxy opt-in + trusted origin.

## Explicit non-goals (still deferred)

- Encrypted auth ZIP (C3)  
- Credential removal (C4)  
- General UI login / default-deny / admin sessions  
- OIDC / multi-user RBAC  

## Deployment trust

Preflight remains a trusted-operator application. Network/deployment controls still required for general API access.

Set `PREFLIGHT_AUTH_DIR` to a writable persistent directory (container default under `/workspace/preflight-auth`). Without a writable auth volume, credential protection fails closed.

OpenShift Route deployments must set:

```bash
PREFLIGHT_BEHIND_TLS_PROXY=1
PREFLIGHT_TRUSTED_ORIGIN=https://<preflight-route-host>
```

## Staging recommendations (operator)

1. Rebuild/restart Preflight **8099** only after reviewing this source (user-controlled).  
2. Set persistent `PREFLIGHT_AUTH_DIR` on the volume that survives restart.  
3. Run `node scripts/preflight-admin.mjs setup-token`, activate in Step 1.  
4. Confirm ISO generate is blocked until activation, then succeeds after.  
5. For a historical install: `credential-protection-adopt <id>` before expecting C3 downloads.  
6. Do not publish GHCR until C3–C5 complete.
