# S1 Checkpoint A — remaining plaintext closures

Status: source complete for Checkpoint A. **Do not describe Preflight as secure** until S3 authentication and S3c transport enforcement ship.

## Closed in Checkpoint A

| Surface | Action |
|---------|--------|
| `POST /api/openshift-agent/download` | Retired — **410** `plaintext-agent-download-retired` |
| `POST /api/openshift-agent/export-bundle` | Credential-free only (`maskSecrets`); no `pull-secret.json`; `include_secrets: true` → **403** |
| `POST /api/openshift-agent/generate` | HTTP response always `maskSecrets: true` (internal ISO generate still uses live secrets) |
| `exportPreflightPayload` / `buildJsonExportPayload` with `includeSecrets: true` | Throws `plaintext-secret-export-disabled` |
| Installer `auth/` permissions | Created early `0700`; spawn umask `077`; tighten on fail/stop/timeout/complete; symlink reject |
| Interactive Pod Terminal | Remains closed |
| Plaintext kubeconfig / kubeadmin HTTP download | Remains **410** |

## Still open until S3 / S5

### Vault encrypt API transport

`POST /api/json/vault/encrypt` still accepts a **plaintext JSON body** (full form secrets) and returns ciphertext. That body travels over whatever transport the browser uses.

Until S3 (session auth) and S3c (remote HTTPS / trusted proxy):

- Treat Vault encrypt/decrypt as **trusted-admin / loopback only**.
- Do not claim end-to-end secure configuration export.
- S5 should replace or harden this wire (authenticated session + HTTPS; prefer client-side or streaming patterns that avoid logging).

### Unauthenticated API surface

Bootstrap, Install OpenShift generate/monitor, handoff (credential-free), sanitized download, diagnostics, Git, and Vault remain reachable without login until S3b default-deny middleware.

## Baseline security-relevant failures reviewed

| Failure | Finding | Checkpoint A action |
|---------|---------|---------------------|
| `redactSecrets removes sensitive values but keeps non-secrets` | Sensitive **container** keys (e.g. `machine_credential`) collapsed the whole object to a string, so nested leaf asserts saw `undefined` | Fixed: recurse into object values under sensitive keys |
| `full-secret import … redacted placeholders are not valid` | Platforms correctly need attention for redacted vault/oauth; **path** stays complete when `auto_push` is off (intentional PAT rule) | Test corrected; platforms assertion retained as the security gate |
| `Containerfile copies every local module server.js requires` | `./src/*` modules are covered by `COPY src ./src`, but the test required a literal basename match | Test accepts `COPY src` for `./src/…` requires |

## Legacy full-secret JSON files

Import of **historical** plaintext secret-bearing JSON remains possible (merge/hold rules). Creating new plaintext secret downloads is not. Operators should migrate backups to Ansible Vault (S5).
