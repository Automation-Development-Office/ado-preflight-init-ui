# C5A — Deployment preparation and security acceptance

**Status:** source prepared — stop for approval before `./restart_pod.sh`  
**Does not:** rebuild/restart containers, apply OCP manifests, remove real credentials, or mutate Git.

## Persistent credential protection (Podman)

| Host | Container | Env |
|------|-----------|-----|
| `${XDG_STATE_HOME:-$HOME/.local/state}/ado-preflight-init/auth` | `/var/lib/ado-preflight/auth` | `PREFLIGHT_AUTH_DIR`, `ADO_PREFLIGHT_AUTH_DIR`, `PREFLIGHT_AUTH_PERSISTENT=true` |

Override: `ADO_PREFLIGHT_AUTH_DIR=/abs/path` or `none`.

`restart_pod.sh` now:

- Prepares the host auth dir (0770 for rootless Podman GID mapping; app files remain 0600)
- Migrates a one-time container-local store onto an empty host dir (never overwrites existing host store)
- Refuses replace when protection state would be lost
- Post-start: lists `/var/lib/ado-preflight/*` mounts and prints `GET /api/credential-protection/status` **bound/state only** (no hashes/tokens)

## OpenShift deployment

`deploy/preflight.yaml` / `deploy/deploy.sh`:

- `PREFLIGHT_AUTH_DIR=/workspace/preflight-auth` on the existing workspace PVC (restricted SCC, arbitrary UID, GID 0 writable dirs)
- Terminal default **false**
- `PREFLIGHT_BEHIND_TLS_PROXY`, `PREFLIGHT_TRUSTED_ORIGIN`, `PREFLIGHT_TRUSTED_PROXY_CIDRS` for edge Route TLS
- emptyDir memory volume for `/run/ado-vault` only (ephemeral Vault runtime files)

Do not apply to a live cluster from this checkpoint. Set router/SDN CIDRs before production exposure. NetworkPolicy / private Service is recommended so the backend cannot be reached bypassing the Route.

## PXE cancellation race

**Root cause:** `cancel()` waited for the child process `close` **event**, but the async close handler continued appending logs and writing meta afterward. Test teardown `rm -rf` then hit `ENOTEMPTY` on `logs/`.

**Fix:** per-generation `generationSettled` promise + serialized log write chain; `cancel()` awaits settlement (and meta idle) before returning.

## Download delivery evidence

`authBundleAuthorizedDeliveryAt` is set only after the HTTP response **`finish`** event (completed body). Interrupted/`close` without `finish` does not mark delivery. Operator acknowledgment of successful extraction remains mandatory for removal.

## Residual credentials

See `c5a-residual-credential-inventory.md`.

## Dependency notes (AES ZIP)

| Item | Value |
|------|-------|
| Library | `@zip.js/zip.js` **2.25.1** (BSD-3-Clause) |
| Scheme | WinZip AES-256 AE-2 |
| KDF | PBKDF2-HMAC-SHA1 (WinZip AES legacy) — **strong Vault password required**; not a FIPS claim |
| Offline | Vendored via lockfile / `node_modules`; no runtime network for encrypt |
| Extract | 7-Zip, WinZip, p7zip AES builds |

Do not run `npm audit fix --force`. Review `npm audit --omit=dev` findings in the C5A report.

## C5B checklist (user-driven)

See section “Local 8099 runtime acceptance” in the C5A completion report — exact commands, no real credential values in logs.
