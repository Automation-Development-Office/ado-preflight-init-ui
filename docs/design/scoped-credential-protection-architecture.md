# Scoped credential protection — investigation and revised architecture

**Status:** Option A **approved** for product direction.  
**C1 binding design:** `docs/design/c1-credential-protection-binding.md` — awaiting approval before C2.  
**Direction:** Stop S3b (no application-wide login UI). Protect OpenShift installer credentials and optional future sensitive exports without gating the entire Preflight UI.

---

## 1. Investigation — what the “encryption password” is today

### Identity

The password operators call “encryption password” is **`aap.vault_password`** (Step 1 → Automation Security / Vault password).

| Question | Finding |
|----------|---------|
| Where established? | Browser form: Generate (`vaultPasswordGenerator.mjs` → 48 random bytes, Base64) or manual entry into `aap.vault_password`. |
| When? | Anytime in Step 1 before Bootstrap / Vault JSON encrypt / publish. Not tied to OpenShift install completion. |
| Stored server-side as auth? | **No.** Not hashed into a server auth store. |
| Verified server-side before release? | **No.** |
| Persists across browser refresh? | **No** in draft persistence — `stripSecretsForBrowserPersistence` clears secret leaves (including `vault_password`). Re-entry required after refresh unless imported from a secret-bearing/Vault JSON. |
| Persists across container restart? | Only if present in imported preflight JSON / Vault file the operator reloads — not as a dedicated server credential. |
| Instance-scoped vs export-specific? | **Export/bootstrap-specific key material in the form.** Same value is reused for Ansible Vault encrypt of JSON, Bootstrap vault temp file, and Git publish encrypt. It is **not** an instance authorization credential. |
| Can another browser bypass it? | **Yes for authorization purposes.** Any client that can reach Preflight APIs can call `POST /api/json/vault/encrypt` with **any** password; the server encrypts the supplied payload with that password. That is confidentiality of the archive for whoever knows the password they chose — **not** proof they are the operator who established a prior secret. |
| Can another browser establish a replacement? | Yes — each browser session holds its own form state. There is no server-side “registered” vault password to replace. |

### Critical API behavior

```text
POST /api/json/vault/encrypt
  body: { payload, vault_password }
  → ansible-vault encrypt(payload, vault_password)
```

- Accepts whatever password the caller sends.
- Does **not** compare against a stored hash.
- Therefore: **supplying a password to encrypt an archive is not authorization to read kubeconfig.**

Same pattern for decrypt: password must match the ciphertext; there is still no Preflight identity.

### Related but different: Review tokens

`src/reviewToken.mjs` uses AES-256-GCM for stale-plan detection. Explicitly **not** authorization (“the application has no authenticated identity”). Not a substitute for credential download authorization.

### Installer credential locations (today)

| Location | Contents | Notes |
|----------|----------|-------|
| `<isoRoot>/<installationId>/work/auth/kubeconfig` | Cluster kubeconfig | Primary; HTTP download **410** |
| `…/work/auth/kubeadmin-password` | kubeadmin password | HTTP download **410** |
| Internal verify path | Reads kubeconfig | Must keep working until credentials removed |
| Artifacts / ISO / PXE dirs | Boot media, not cluster auth | Retain |
| Run History / sanitized logs | No kubeconfig by design | Retain |
| Temporary Vault work dirs | Wiped after encrypt | Should stay wiped |

Phase 1/Checkpoint A already: no Pod Terminal, no plaintext downloads, no secret JSON export, restrictive `auth/` modes, HTTP generate masked.

---

## 2. Verdict on “reuse existing encryption password”

**Cannot reuse as-is for authorization.**

To reuse the *same operator-chosen secret* (the Vault password value) for authorizing kubeconfig release, Preflight must **additionally**:

1. **Register** a salted hash of that password in a server-side store when the operator deliberately enables credential protection (or on first successful “bind”), and  
2. **Verify** the password against that hash on download/remove, and  
3. **Refuse** download if no hash is registered or verification fails.

Until (1)–(3) exist, a popup that “asks for the Vault password” and then encrypts with whatever was typed would still allow an attacker to download kubeconfig encrypted to **their** password.

Optional product choice (for approval):

| Option | Description |
|--------|-------------|
| **A — Bind Vault password** | When operator sets/confirms Vault password, also write `credentialProtection.passwordHash` (scrypt) under `PREFLIGHT_AUTH_DIR`. Download/remove verify against that hash. Same password UX. |
| **B — Separate credential-protection password** | Distinct field/popup secret, hashed server-side; Vault password stays Ansible-only. Clearer threat model; slightly more UX. |
| **C — One-time bind at first auth-bundle download** | First download registers the hash from the password entered; later downloads must match. Avoids changing Step 1; first unauthenticated binder still a race on an open Route (same first-user problem unless bind requires a setup token or network trust). |

**Approved:** **Option A** — bind Vault password with infrastructure setup-token authorization for initial bind (see C1). Do not bind on first download.

---

## 3. S3a disposition (do not delete yet)

| S3a module | Reuse for scoped protection? |
|------------|------------------------------|
| `passwordHash.mjs` (scrypt) | **Yes** — hash/verify credential-protection password |
| `safeFs.mjs` / store layout patterns | **Yes** — persistent hash file under `PREFLIGHT_AUTH_DIR` (not install `work/auth/`) |
| `rateLimit.mjs` | **Yes** — bound download/remove attempts |
| `transport.mjs` (loopback / HTTPS for sensitive routes) | **Yes** — protect auth-bundle + remove APIs |
| `sessionStore` / login / setup-token / CSRF for full app | **Not required** for no-login UX; optional later |
| `middleware` default-deny / login UI | **Do not mount** (S3b cancelled) |
| `/api/auth/*` admin login APIs | **Leave dormant** or unused until a future multi-tenant need; do not build UI on them |
| `scripts/preflight-admin.mjs setup-token` | **Yes** — authorize initial CP bind only (not UI login); extend with reset in C2 |

**Do not** mount application-wide default-deny. **Do not** revert Checkpoint A plaintext closures.

---

## 4. Desired experience (approved direction)

- Preflight opens with **no** general login screen.
- Six wizard steps and Quick Actions unchanged.
- Pod Terminal stays removed; plaintext credential downloads stay disabled.
- After install + automatic verification: **Download Encrypted Authentication Bundle**.
- Popup: encryption/credential-protection password (bound secret).
- Server **verifies** password against registered hash, then builds AES-256 encrypted ZIP (`kubeconfig`, `kubeadmin-password`, `README.txt`).
- No plaintext download alternative.
- Same authorization gate reusable later for other sensitive exports.

### Mock-aligned download popup

- Title: Download Authentication Bundle  
- Files listed: kubeconfig, kubeadmin-password, README.txt  
- Field: Encryption password (show/hide, 30s remask pattern)  
- Actions: Cancel / Download encrypted ZIP  

---

## 5. Credential lifecycle (post-download removal)

Server **cannot** know the browser saved or can decrypt the archive. Therefore:

1. Install complete → automatic verification finishes (still needs kubeconfig on disk).  
2. User downloads encrypted bundle (password verified).  
3. Confirmation popup: user checks “I have verified my encrypted authentication bundle.”  
4. **Remove credentials** (authorized again with same password) **or** Keep for now.  
5. On remove: delete `auth/kubeconfig` and `auth/kubeadmin-password` (and any duplicates found); set persistent `credentialsRemoved` on installation meta; disable further downloads; do **not** touch the live OpenShift cluster’s kubeadmin.  
6. Do **not** auto-delete on HTTP response completion.  
7. Block remove while monitor/verify still requires credentials.  
8. Wipe any temp archive buffers after response; no retained encrypted copies.  
9. Persist `credentialsRemoved` across restarts.  
10. Docs: subsequent verify needs separately supplied kubeconfig; no claim of secure SSD/PV wipe.

### Mock-aligned confirmation popup

- Success title: Authentication bundle generated  
- Checkbox required before Remove  
- Keep for now / Remove credentials (destructive)  
- Lists `auth/kubeconfig`, `auth/kubeadmin-password`  

### Retain after removal

| Item | Retain? |
|------|---------|
| Kubeconfig / kubeadmin-password | No |
| Temp auth archives | No |
| Installation history | Yes |
| Verification results / summary | Yes |
| Cluster name / console URL | Yes |
| Sanitized logs | Yes |
| Completion status + `credentialsRemoved` | Yes |

---

## 6. Proposed API shape (when implemented)

```text
POST /api/openshift-agent/iso/:id/auth-bundle/download
  body: { password }
  → 200 application/zip (encrypted) | 401/403

POST /api/openshift-agent/iso/:id/auth-bundle/remove
  body: { password, confirmed: true }
  → 200 { credentialsRemoved: true } | 409 if monitor/verify active
```

Transport: reuse S3a fail-closed rules for these routes (loopback HTTP or HTTPS).  
Crypto for ZIP payload: AES-256-GCM (Node `crypto`) with key derived from verified password (e.g. scrypt/HKDF) — **after** authorization succeeds. Do not treat “encrypt with caller password” alone as auth.

Registration / bind: see **C1** (`c1-credential-protection-binding.md`) — setup token + password + confirm; exclusive `credential-protection.json`; change-password and infra reset defined there.

---

## 7. Deployment / network security (standing)

Without general UI authentication, Preflight remains a **trusted-operator** tool:

- Restrict who can reach the UI and APIs (localhost bind, NetworkPolicy, private Route, VPN, IP allowlists).  
- Prefer HTTPS for any non-loopback exposure.  
- Sensitive credential retrieval **additionally** requires server-side password verification as above.  
- Do not claim the product is multi-tenant safe on an open Route.

Published images that predate Checkpoint A still need trusted-admin-only access until rebuilt.

---

## 8. Roadmap adjustment

| Phase | Status |
|-------|--------|
| S1 plaintext closures | Keep |
| S2 full-app login architecture | **Superseded** for product UX; retain doc as historical |
| S3a modules | **Keep for reuse**; do not drive login UI |
| S3b app-wide login + default-deny | **Cancelled** |
| S3c trusted-proxy (for sensitive download routes) | Still useful; scope to auth-bundle/bind APIs |
| **Scoped auth-bundle + lifecycle** | Option A + lifecycle approved; **C1 binding design** next gate |
| C1 binding / persistence / recovery | **Approved** |
| C2 scoped bind + verify | **Implemented in source** — stop for approval |
| C3 encrypted auth bundle + Step 6 UI | After C2 approval |
| C4 confirmed removal + `credentialsRemoved` | After C3 |
| C5 security regression + runtime acceptance | After C4 |
| S4 naming | Merge into scoped auth-bundle work |
| S5 broader secure exports | Later; same password gate |

---

## 9. Approval checklist

- [x] Accept that Vault password today is **not** authorization; bind+verify required  
- [x] Choose Option **A** for password binding  
- [x] Approve download popup + confirm-then-remove lifecycle  
- [x] Approve retaining S3a crypto/fs/rate-limit/transport; no app-wide login  
- [x] Approve deployment/network trust statement  
- [ ] **C1:** Approve exact bind / persistence / recovery design (`c1-credential-protection-binding.md`)

**No C2+ implementation until C1 is explicitly approved.**
