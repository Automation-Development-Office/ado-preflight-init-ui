# C1 — Credential-protection binding, persistence, and recovery

**Status:** approved. Implemented in C2 (`docs/design/c2-credential-protection.md`).  
**Parent:** Option A approval (reuse `aap.vault_password`; no general UI login).

---

## 1. Goal

Establish a **server-side salted verification hash** of the operator’s Vault password so Preflight can authorize encrypted OpenShift authentication downloads and credential removal — without an application login screen.

An unauthenticated browser must **not** be able to:

- claim an unbound instance,
- replace an established hash,
- authorize itself to retrieve installer credentials.

---

## 2. Design summary (proposed)

| Concern | Decision |
|---------|----------|
| Password identity | Same value as Step 1 `aap.vault_password` |
| What is stored | Scrypt verification hash only (`passwordHash.mjs`) |
| Plaintext password on disk | Never, for credential protection |
| Authorization of first bind | Infrastructure one-time **setup token** (reuse S3a token machinery) |
| Bind timing | After Vault password is chosen; **before** any operation that would create/retain installer `auth/` credentials |
| Bind on first download | **Forbidden** |
| Silent bind for historical installs | **Forbidden** |
| Form password change overwrites hash? | **No** |
| Persistence | `PREFLIGHT_AUTH_DIR/credential-protection.json` (instance-scoped) |
| Full-app login / default-deny | **Not used** |
| S3a `admin.json` / login sessions | Remain dormant; not required for this feature |

---

## 3. Threat model (binding)

### Assumptions

- Preflight is a **trusted-operator** tool. Who can reach the UI/API is constrained by deployment and network controls.
- Scoped password protection additionally guards **credential release and removal**, not every automation API.

### Attacks this design must stop

| Attack | Mitigation |
|--------|------------|
| Attacker opens UI, types their own password, “binds,” then downloads kubeconfig encrypted to them | Initial bind requires a **setup token** issued only via infrastructure CLI with access to the auth volume |
| Attacker changes Step 1 Vault password in the browser and expects downloads to use the new value | Bound hash is **immutable** except via authorized change/recovery; download verifies against stored hash |
| Attacker calls bind again after instance is bound | Server returns `already-bound`; exclusive write |
| Attacker hits download with arbitrary password and encrypts with it | Server **verifies** against hash first; only the verified password encrypts the ZIP |
| Missing or corrupt protection state | **Fail closed** — no download, no remove, no new credential-producing installs |

### Out of scope for C1/C2

- Multi-tenant / untrusted Internet exposure without network controls.
- Revoking kubeadmin on the live OpenShift cluster.
- Claiming secure physical erasure of disks/snapshots/backups.

---

## 4. Persistence layout

Reuse `PREFLIGHT_AUTH_DIR` / `ADO_PREFLIGHT_AUTH_DIR` (default `<workRoot>/preflight-auth`), with `safeFs` modes (directory `0700`, files `0600`, reject symlinks).

```text
<PREFLIGHT_AUTH_DIR>/
  credential-protection.json   # bound state (this feature)
  setup-token.json             # pending one-time init token hash (S3a)
  # admin.json                 # S3a login account — unused by Option A UX; leave dormant
```

### `credential-protection.json` (proposed schema)

```json
{
  "version": 1,
  "purpose": "credential-protection",
  "passwordHash": "scrypt$16384$8$1$<salt>$<hash>",
  "boundAt": "2026-12-11T17:00:00.000Z",
  "boundMethod": "setup-token",
  "passwordChangedAt": null
}
```

Rules:

- Store **only** the scrypt string from `hashPassword`.
- Never store plaintext Vault password, setup token plaintext, kubeconfig, or archive keys.
- Corrupt / malformed / wrong `purpose` / missing `scrypt$` prefix → store state `corrupt` → fail closed.
- File created with **exclusive** create (`writeSecureJsonExclusive`) so two concurrent binds cannot both succeed.

### Instance states

| State | Meaning |
|-------|---------|
| `unbound` | No `credential-protection.json` (or file absent) |
| `bound` | Valid hash present |
| `corrupt` | File present but unreadable / invalid → refuse CP operations until infrastructure repair |

Setup-token file remains independent: present only while a token is outstanding for bind (or unused S3a admin init).

---

## 5. Setup token (authorization for bind only)

### Reuse

- `setupToken.mjs` (SHA-256 hash of token, TTL, replace-invalidates-previous).
- `scripts/preflight-admin.mjs setup-token` (stdout plaintext once; never argv passwords).
- Rate limit + Origin check + `authTransportAllowed` on the bind HTTP API (loopback HTTP or remote HTTPS).

### Semantic change vs S3a admin login (for C2 implementation)

Today S3a refuses to issue a setup token when `admin.json` is initialized. For Option A:

- Token issuance for **credential protection** is allowed when CP state is `unbound` (and not `corrupt`).
- Successful **CP bind** consumes/clears the setup-token file.
- Issuing a new token while unbound invalidates the previous token (existing behavior).
- Do **not** require creating `admin.json` or starting a session.
- Do **not** expose a general login page.
- Leave dormant S3a `initializeAdministrator` / login routes unmounted or unused so they cannot create a parallel “admin password” UX by accident. Prefer a dedicated CP bind path.

### Who can issue the token?

Anyone with **infrastructure access** to the Preflight process/volume:

```bash
# examples (operator-run; not part of C1 implementation)
podman exec -it <preflight> node scripts/preflight-admin.mjs setup-token
oc exec -it deploy/ado-preflight -- node scripts/preflight-admin.mjs setup-token
```

That access is the root of trust for claiming the instance. Network-only browsers cannot mint tokens.

---

## 6. Binding workflow (operator UX)

**No new wizard step. No login screen.**

### 6.1 First-time (unbound)

1. Operator configures Step 1 Vault password (Generate or manual) as today.  
2. Infrastructure issues a setup token (CLI above).  
3. Compact **one-time** panel near Step 1 Vault password (or a single dismissible banner that deep-links there):

   - Status: “Credential protection is not active.”  
   - Field: Setup token (paste once).  
   - Field: Confirm Vault password (must match the Step 1 value the operator intends to bind).  
   - Action: **Activate credential protection**.

4. Server:

   - Requires secure transport rules.  
   - Rate-limits attempts.  
   - Validates Origin (non-loopback).  
   - Validates setup token (peek → consume on success).  
   - Validates password policy (same scrypt policy as S3a: length ≥ 12).  
   - Requires `password === confirmPassword`.  
   - Hashes with `hashPassword`; exclusive-write `credential-protection.json`.  
   - Clears setup-token file.  
   - Returns success **without** creating a login session.

5. UI shows: “Credential protection active” (no further prompts in Steps 2–5).

### 6.2 Already bound

- Panel is hidden or read-only status.  
- Changing the Step 1 Vault password field in the form **does not** call bind and **does not** alter the hash.  
- Helper text: downloads and credential removal still require the **bound** Vault password; use Change password (below) if the operator intentionally rotates it.

### 6.3 Bind before protected credentials

Gate **credential-producing** OpenShift install paths (ISO/agent generate → install that writes `work/auth/kubeconfig` and `kubeadmin-password`):

- If CP state ≠ `bound` → refuse start with a clear actionable error: activate credential protection first (setup token + Vault password).  
- Bootstrap, Events, Assistant, Configure AAP/OpenShift, Install AAP, and other flows that do **not** retain installer kubeconfig are **not** blocked by CP unbound.

Rationale: matches “bind before generating protected installation credentials” without turning Preflight into a login wall.

### 6.4 Historical installations (already have `auth/` on disk)

- Do **not** auto-bind.  
- Do **not** allow download until an **authorized** bind completes (setup token).  
- After bind, the **same** bound password authorizes encrypted download of existing artifacts (subject to `credentialsRemoved` and lifecycle rules in C4).  
- UI must explain: existing files stay on disk until the operator downloads and confirms removal; binding does not rewrite cluster credentials.

---

## 7. Verification (download / remove) — contract for C3/C4

Not implemented in C1; fixed here so binding matches later work.

```text
verify(password):
  if state == corrupt → fail closed
  if state == unbound → refuse (no download/remove)
  if !verifyPassword(password, storedHash) → refuse (rate-limited)
  else → authorized; use THIS verified password for ZIP encryption / allow remove
```

- Never encrypt an auth bundle with a password that failed verification.  
- Never accept a “replacement encryption password” distinct from the verified secret.  
- Bound rate limits on verify failures (reuse `rateLimit.mjs`).

---

## 8. Password change (authorized rotation)

When the operator wants the bound secret to match a new Vault password:

### In-product (preferred)

```text
POST /api/credential-protection/change-password
  body: { currentPassword, newPassword, confirmNewPassword }
```

Rules:

- CP must be `bound`.  
- Verify `currentPassword` against stored hash.  
- Policy-check `newPassword`; must match confirm.  
- Write new scrypt hash (atomic replace).  
- No setup token required (knowledge of current password is authorization).  
- Rate-limit failures.  
- Remind operator: Ansible Vault files encrypted with the old password still need the old password; keep a copy.

### Form-only edit is not rotation

Editing `aap.vault_password` in Step 1 without calling change-password leaves the **old** hash in force. Download prompts must ask for the bound password (labeled consistently as the Vault / encryption password established at activation).

---

## 9. Recovery (lost Vault password)

If the bound password is lost, product verification cannot succeed. Recovery is **infrastructure-only** and must not be available to an unauthenticated browser.

### Proposed CLI (C2 implementation detail; design approval now)

```text
node scripts/preflight-admin.mjs credential-protection-reset
```

Behavior:

1. Require execution with access to `PREFLIGHT_AUTH_DIR` (same trust as setup-token).  
2. Delete `credential-protection.json` (and any stale setup-token).  
3. Optionally immediately issue a new setup token (or require a separate `setup-token` command).  
4. Log only that reset occurred — never passwords.  
5. After reset: CP state is `unbound` → credential-producing installs gated again until re-bind; encrypted download/remove refused until re-bind.  
6. **Does not** delete `work/auth/kubeconfig` or kubeadmin-password (operator may still have files on disk; they remain undownloadable via API until rebound, then downloadable with the **new** bound password).  
7. **Does not** change OpenShift cluster credentials.  
8. Document: anyone with volume/exec access can reset — protect that access.

There is **no** in-browser “forgot password” without the setup token path (which itself requires infra).

---

## 10. Fail-closed matrix

| Condition | Bind | Change password | Auth-bundle download | Credential remove | Start credential-producing install |
|-----------|------|-----------------|----------------------|-------------------|------------------------------------|
| `unbound` | Allowed with valid setup token | Refuse | Refuse | Refuse | Refuse |
| `bound` | Refuse (`already-bound`) | Allowed with current password | Allowed after verify | Allowed after verify + lifecycle gates | Allowed |
| `corrupt` | Refuse | Refuse | Refuse | Refuse | Refuse |
| Insecure remote transport | Refuse | Refuse | Refuse | Refuse | N/A (other APIs may differ) |
| Rate limited | Refuse | Refuse | Refuse | Refuse | N/A |

Corrupt repair: infrastructure deletes or replaces the bad file (documented runbook); then treat as unbound and re-bind with setup token. Prefer explicit reset CLI over hand-editing JSON.

---

## 11. API sketch (binding only — C2)

```text
GET  /api/credential-protection/status
  → { state: 'unbound'|'bound'|'corrupt', boundAt?, passwordChangeAvailable? }
  # Never returns hash or whether a guess is “close”

POST /api/credential-protection/bind
  body: { setupToken, password, confirmPassword }
  → 200 { state: 'bound', boundAt } | 4xx codes
  # Consumes setup token; exclusive create; no session cookie

POST /api/credential-protection/change-password
  body: { currentPassword, newPassword, confirmNewPassword }
  → 200 | 4xx
```

Download/remove APIs remain as in the parent architecture (C3/C4).

---

## 12. UX copy principles (human-first)

- Call it **credential protection** activated with the **Vault password**, not “administrator login.”  
- Setup token: “Issued by someone with access to the Preflight host or container — paste it once.”  
- After bind: silent for Steps 2–5.  
- Step 6 download field: “Vault password” / “Encryption password established when credential protection was activated.”  
- After removal: Cluster Access shows credentials removed; download disabled (parent lifecycle).

---

## 13. S3a module reuse (C1 confirmation)

| Module | Use in Option A |
|--------|-----------------|
| `passwordHash.mjs` | Bind, verify, change-password |
| `safeFs.mjs` | Persist CP + setup-token files |
| `setupToken.mjs` | Authorize initial bind (+ recovery re-entry) |
| `rateLimit.mjs` | Bind / verify / change-password |
| `transport.mjs` | Sensitive CP routes |
| `csrf.mjs` / sessions / login middleware | **Not required** for bind or download if using same-site POST + Origin checks; do not mount default-deny |
| `authStore.createAdministrator` / login UI | **Do not use** for this feature |
| `preflight-admin.mjs setup-token` | **Yes** — extend with reset command in C2 |

---

## 14. Deployment trust boundary (standing)

Scoped protection does **not** secure every Preflight API. Operators must still restrict UI/API reachability (localhost, NetworkPolicy, private Route, VPN, allowlists) and prefer HTTPS off-loopback. Binding/download/remove add server-side authorization on those specific operations only.

---

## 15. C1 approval checklist

- [x] Approve setup-token–authorized bind (no bind on first download; no silent historical bind)  
- [x] Approve separate `credential-protection.json` (dormant `admin.json` / no login UI)  
- [x] Approve gate: credential-producing OpenShift installs require `bound`  
- [x] Approve: Step 1 form edits do not overwrite the hash; explicit change-password or infra reset  
- [x] Approve infrastructure `credential-protection-reset` recovery model  
- [x] Approve fail-closed corrupt/unbound behavior  
- [x] Proceed to **C2** (implemented — see `c2-credential-protection.md`)  

Historical adoption (infra CLI) was added in C2 per Option A clarifications.
