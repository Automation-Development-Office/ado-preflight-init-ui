# C3 — Encrypted OpenShift authentication bundle

**Status:** implemented in source — stop for approval.  
**Depends on:** C2 (conditionally accepted; transport + hashing + monitor race addressed below).

## C2 acceptance corrections

### Transport security

Host/`Origin` alone no longer establish localhost trust. Credential-protection sensitive routes allow:

| Mode | Requirements |
|------|----------------|
| `loopback` | Direct socket peer is loopback |
| `direct-https` | TLS terminated at Node (`req.secure`) |
| `published-localhost` | `PREFLIGHT_ALLOW_PUBLISHED_LOCALHOST=1` **and** peer ∈ `PREFLIGHT_TRUSTED_PROXY_CIDRS` **and** Host is localhost/127.0.0.1 **and** Origin matches that host |
| `trusted-tls-proxy` | `PREFLIGHT_BEHIND_TLS_PROXY=1` **and** `PREFLIGHT_TRUSTED_ORIGIN` **and** peer ∈ `PREFLIGHT_TRUSTED_PROXY_CIDRS` **and** Origin matches; if `X-Forwarded-Proto` is present it must be `https` (honored only for trusted peers) |

Spoofed `X-Forwarded-*` from untrusted peers is ignored/rejected. Wizard Disable TLS does not affect these gates.

#### Example deployments (do not execute here)

```bash
# Local Node bound to loopback — no extra env
node server.js   # clients hit 127.0.0.1; peer is loopback

# Podman publish (host loopback only) + trust the CNI gateway range
podman run --name preflight -p 127.0.0.1:8099:8080 \
  -e PREFLIGHT_ALLOW_PUBLISHED_LOCALHOST=1 \
  -e PREFLIGHT_TRUSTED_PROXY_CIDRS=10.88.0.0/16 \
  ...

# OpenShift Route (TLS at router)
# PREFLIGHT_BEHIND_TLS_PROXY=1
# PREFLIGHT_TRUSTED_ORIGIN=https://ado-preflight.apps.example.com
# PREFLIGHT_TRUSTED_PROXY_CIDRS=<router/ingress SDN CIDR(s)>
```

### Password hashing benchmarks (this host)

Node `v22.22.2`, sequential scrypt `r=8,p=1,keylen=32`:

| N | Approx memory | Median latency |
|---|---------------|----------------|
| 16384 | ~16 MiB | ~31 ms |
| **32768** | **~32 MiB** | **~64 ms** |
| 65536 | ~64 MiB | ~118 ms |
| 131072 | ~128 MiB | ~241 ms |

Concurrent two× N=32768 ≈ 74 ms wall time with `SCRYPT_MAX_CONCURRENT=2`.

**Why not N=131072 as default:** ~4× latency and ~128 MiB per hash; with concurrency 2 that is ~256 MiB peak on small Preflight pods, plus rate-limited verify already multiplies cost under attack. Encoded hashes embed N, so raising later remains possible without breaking existing binds. **Default stays N=32768** (stronger than original S3a 16384; not silently weakened).

### Monitoring rename race

**Root cause (production):** `writeMeta` used a fixed `meta.json.tmp` path. Concurrent writers (monitor close + heartbeat/status paths) could rename/unlink the shared temp so a peer hit `ENOENT` on rename.

**Fix:** unique temp names per write + per-installation write chain serialization. Focused concurrent `_writeMeta` stress test added. Isolated re-run of `stop monitoring cancels phase advancement` ×10 passed before and after; full-suite flake class addressed at the filesystem layer (not sleeps/skips).

## Encryption dependency

| Field | Value |
|-------|-------|
| Library | `@zip.js/zip.js` |
| Pinned version | **2.25.1** |
| License | BSD-3-Clause |
| Maintenance | Active (multi-million weekly downloads; 2026 releases) |
| Advisories | No zip.js-specific advisory in `npm audit` at pin time (repo has unrelated transitive advisories) |
| Scheme | WinZip **AES-256 AE-2** (`encryptionStrength: 3`) |
| KDF | PBKDF2-HMAC-SHA1 per WinZip AES (library implementation) |
| Offline | npm pack / vendored `node_modules` — no runtime network |
| Extract tools | 7-Zip, WinZip, p7zip AES builds; not legacy `unzip` ZipCrypto-only |
| Limits | 512 KiB/file, 1 MiB total, max 2 concurrent archive builds |
| FIPS | **No claim** |

Rejected: ZipCrypto, Info-ZIP `zip -e`, hand-rolled crypto.

## Endpoint

`POST /api/openshift-agent/iso/:id/auth-bundle`  
Body: `{ password }`  
Success: `200 application/zip` with `Cache-Control: no-store`, sanitized `Content-Disposition` filename `cluster-name-auth-YYYYMMDD.zip`.

Gates: CP bound + password verify + install authorization/adoption + auth files present + monitor/verify not requiring exclusive use + secure transport.

## UI

Step 6 `ClusterAccessPanel` + `AuthBundleDownloadModal` (local password state only).

## Non-goals (still C4+)

Credential deletion, general login, Pod Terminal, plaintext downloads, GHCR, live rebuild.
