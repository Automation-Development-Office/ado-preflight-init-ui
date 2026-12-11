# S3a — Authentication foundation (source checkpoint)

**Status:** implemented in source — not a deployable security release.  
**Default-deny for application APIs:** deferred to **S3b**.  
**Trusted-proxy / remote HTTPS deployment:** **S3c**.

## Module architecture

```text
src/auth/
  constants.mjs      timeouts, scrypt params, idle-exempt poll paths
  passwordHash.mjs   crypto.scrypt hash / verify
  safeFs.mjs         0700/0600, atomic write, symlink reject
  authStore.mjs      admin.json + setup-token.json persistence
  setupToken.mjs     issue / validate (hash only at rest)
  sessionStore.mjs   in-memory opaque sessions
  csrf.mjs           session CSRF + Origin checks
  rateLimit.mjs      bounded login/setup limits
  cookies.mjs        Set-Cookie helpers (no extra dependency)
  transport.mjs      loopback / direct HTTPS for /api/auth/*
  middleware.mjs     attachAuth, requireAuth, requireCsrf, defaultDeny (S3b)
  service.mjs        AuthService façade
  routes.mjs         /api/auth/*
  index.mjs          public exports

scripts/preflight-admin.mjs   infrastructure setup-token CLI
```

**Dependency:** none added. Password hashing uses Node.js `crypto.scrypt`.

## Password hashing

| Parameter | Value |
|-----------|-------|
| Algorithm | `scrypt` (Node `crypto.scrypt`) |
| N | 16384 |
| r | 8 |
| p | 1 |
| keylen | 32 bytes |
| salt | 16 random bytes |
| maxmem | 64 MiB |
| Password length | 12–256 characters |
| Encoding | `scrypt$N$r$p$salt$hash` (base64url) |

## Persistence layout

```text
$PREFLIGHT_AUTH_DIR/          # default: /workspace/preflight-auth
  admin.json                  # 0600 — present only when initialized
  setup-token.json            # 0600 — pending token hash only
```

Directory mode `0700`. Not under installation workspaces, Run History, Bootstrap output, `public/`, or Git.

Environment: `PREFLIGHT_AUTH_DIR` or `ADO_PREFLIGHT_AUTH_DIR`.

## Setup-token lifecycle

1. Operator: `node scripts/preflight-admin.mjs setup-token` (`podman exec` / `oc exec`).  
2. CLI prints plaintext token once on stdout; stderr shows expiry only.  
3. Store keeps SHA-256 hash + expiry (default 15 minutes).  
4. New issue overwrites and invalidates the previous token.  
5. `POST /api/auth/setup` validates token, creates `admin.json` exclusively (`O_EXCL`), clears token file.  
6. Concurrent setup cannot create two admins.

## Session lifecycle

- Opaque 256-bit id in HttpOnly `preflight_session` cookie.  
- CSRF in non-HttpOnly `preflight_csrf` (double-submit) + header.  
- Idle 30 minutes; absolute 12 hours.  
- In-memory only — process restart invalidates sessions; `admin.json` persists.  
- Login always mints a new session id (fixation prevention).  
- Logout + revoke-all supported.  
- Max 8 sessions.  
- Monitor/bootstrap poll paths do **not** refresh idle expiry (`isIdleTouchExemptPath`).

## API contracts (`/api/auth`)

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| GET | `/status` | optional | `initialized`, `authenticated`, `setupAvailable` — no filesystem paths |
| GET | `/csrf` | session | current CSRF token |
| POST | `/setup` | setup token | creates admin; sets cookies |
| POST | `/login` | password | sets cookies; rotates session |
| POST | `/logout` | session + CSRF | clears cookies |

Remote cleartext clients receive **403** `insecure-transport` on setup/login (loopback HTTP allowed). Full trusted-proxy model is S3c.

## What S3a does **not** do

- Login/setup UI (S3b)  
- Gate Bootstrap / Install / Vault / Git APIs (S3b)  
- Trusted `X-Forwarded-*` (S3c)  
- Password recovery CLI (S3d)  
- Encrypted auth-bundle download (S4)  

Until S3b+S3c, Preflight must remain restricted to trusted administrators.
