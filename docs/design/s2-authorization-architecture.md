# S2 — Preflight single-administrator authentication (approved design)

**Status:** architecture **approved**. S3a foundation implemented in source (see `s3a-authentication-foundation.md`).  
**Depends on:** S1 Checkpoint A plaintext closures.  
**Unlocks:** S3b–S3d → S4 encrypted auth download → S5 secure exports.

## Approved product decisions

| Setting | Direction |
|---------|-----------|
| Administrator model | Single administrator per instance |
| External identity provider | Not required (optional OIDC later) |
| Installation capability tokens | **Not required** |
| Initial setup | **Infrastructure-authorized one-time setup token** |
| Password hashing | Argon2id or scrypt (vetted implementation) |
| Idle session timeout | 30 minutes |
| Absolute session timeout | 12 hours |
| Container restart | Require login again |
| Administrator account persistence | Yes |
| Password recovery | Infrastructure CLI only |
| Remote access | HTTPS required |
| Direct loopback HTTP | Allowed with warning |
| Authentication disable switch | **None** |
| Interactive browser shell | Permanently removed |
| Session vs long jobs | Session expiry must **not** stop install/Bootstrap; user re-logins and resumes monitoring |

## Mandatory correction — secure initial setup

Do **not** allow the first unauthenticated browser visitor to claim an uninitialized instance.

### Problem

A Route-exposed Preflight with an open “choose a password” setup screen can be claimed by whoever arrives first.

### Required flow

1. Infrastructure admin runs a **local CLI** inside the container (`podman exec` / `oc exec`).  
2. CLI issues a cryptographically random **setup token** (display once to that admin).  
3. Browser Setup screen requires: setup token + administrator password + confirm.  
4. Successful initialize consumes the token atomically and creates the admin hash.

### Setup token requirements

- Store **only the token hash** server-side.  
- Default expiry **15 minutes**.  
- Never expose via unauthenticated API, logs, Git, images, browser storage, or exports.  
- Display only to the CLI invoker.  
- Single-use; consume atomically on successful init.  
- Issuing a new token invalidates previous tokens.  
- Prevent concurrent setup from creating multiple admins.  
- Rate-limit setup; apply transport security.  
- Disable setup after successful initialization.  
- Empty, missing, unreadable, or corrupted auth store → **locked**, never open access.

### Setup UI (conceptual)

```text
Administrator initialization required
This instance has not been configured. Infrastructure administrator authorization is required.

One-time setup token: [                    ]
Administrator password: [                    ]
Confirm password:       [                    ]
[ Initialize Preflight ]
```

### Login UI (conceptual)

```text
ADO Preflight Init
Infrastructure and automation initialization

Administrator sign in
Username: admin
Password: [                    ]
[ Sign in ]

Standalone authentication · No external identity provider required
```

## Sessions

- Opaque server-managed session ids.  
- HttpOnly cookie; SameSite; Secure when HTTPS.  
- Rotate session id on authentication.  
- Logout + server-side revocation.  
- Idle 30m / absolute 12h.  
- Re-login after container restart (session store not required to survive restart).  
- Admin credential hash **does** persist across restarts.  
- CSRF + Origin validation on state-changing requests.  
- Fail closed on auth store errors.

## API protection (S3b)

Default-deny middleware. Unauthenticated allowlist only:

- Setup / login endpoints (narrow)  
- Required static assets  
- Minimal health/version probes (no secrets)

Protect every other API (including GET downloads, logs, diagnostics, history, Git, Vault, install, WebSocket upgrades, streaming).

## Transport (S3c)

| Client | Policy |
|--------|--------|
| Proven loopback only | HTTP allowed with UI warning |
| Remote | HTTPS required |
| OpenShift Route / Podman port-forward | Explicit trusted-proxy config; validate forwarding headers only from trusted proxies; no spoofing; no Disable-TLS bypass; no automatic remote HTTP fallback |

Do not infer browser locality solely from the backend socket address.

## Recovery (S3d)

Infrastructure-only CLI. Do **not** delete `admin.hash` and reopen unrestricted browser setup. Revoke sessions; use secure init boundary or interactive local password replacement. Never pass passwords as CLI argv.

## Persistence / upgrade

Auth state lives with installation workspace persistence. Upgrades from unauthenticated builds enter **locked initialization**. Preserve workspaces/history. No silent default credentials.

## Explicit non-goals (baseline)

- Installation-scoped capability tokens  
- Multi-administrator RBAC  
- Mandatory IdP  
- Claiming the product is secure before S3c  

## Implementation order (after Checkpoint A approval)

| Step | Work |
|------|------|
| S3a | Auth store, Argon2id/scrypt, sessions, rate limits, CSRF, setup-token CLI |
| S3b | Default-deny middleware + PatternFly login/setup UI |
| S3c | Remote HTTPS + trusted proxy |
| S3d | Recovery CLI + deployment docs (source only; do not execute deploy) |
| S4 | Encrypted auth-bundle (session-authenticated) |
| S5 | Secure configuration exports (replace vault plaintext wire) |
