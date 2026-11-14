---
keywords: download json, download scrubbed, scrubbed json, import json, export preflight, toolbar, masthead, redacted, secrets, encrypted json, ansible-vault, vault.json
---

# Toolbar and JSON

Masthead actions that import or export the current Preflight form. Plaintext and redacted downloads stay in the browser. Encrypted export/import use the Preflight backend with standard **ansible-vault**.

## Download JSON
<!-- help-id: toolbar.download_json -->

### What is it?
Masthead **Download JSON** menu — three exports of the current wizard (or draft) configuration.

### What does it do?
1. **Download JSON (redacted)** — default. Secrets → `[redacted]`. Safe to share.
2. **Download JSON** — full plaintext including credentials (`*-secrets.json`).
3. **Download Encrypted JSON** — ansible-vault ciphertext (`.vault.json`), including credentials. Preferred for credential backups.

Encrypted export calls `POST /api/json/vault/encrypt`. Reuses the Step 1 Vault password when set (never displayed). If missing, prompts for password + confirmation. Empty passwords are rejected.

### When should I use it?
- Redacted: tickets, Assistant questions, sharing shape without secrets.
- Plaintext: local CLI bootstrap when you control the file.
- Encrypted: backup/restore of a full config; decrypt with `ansible-vault` or **Import Encrypted JSON**.

### What does it change?
Nothing on the pod, Git remote, cluster, or AAP. Local download only. Git **Upload encrypted JSON** is a separate Step 6 action.

## Download Scrubbed JSON
<!-- help-id: toolbar.download_scrubbed_json -->

### What is it?
Same as **Download JSON (redacted)** in the masthead menu (also listed under Bootstrap Execution → Actions).

### What does it do?
`downloadScrubbedJson` → scrubbed payload. **No backend API**.

### When should I use it?
Attach configuration shape without leaking credentials.

## Download Encrypted JSON
<!-- help-id: toolbar.download_encrypted_json -->

### What is it?
Ansible Vault encrypted export of the full Preflight JSON (credentials included).

### What does it do?
Backend runs `ansible-vault encrypt` with a vault-password-file (password never on the CLI argv). File ends in `.vault.json` and is decryptable with the ansible-vault CLI.

### What does it require?
A non-empty Vault password (Step 1 or dialog).

## Import JSON
<!-- help-id: toolbar.import_json -->

### What is it?
Masthead **Import JSON** menu item for plaintext or redacted `ado-preflight-*.json`.

### What does it do?
Opens a file picker, parses JSON, merges/normalizes into wizard state. Does not push Git or run bootstrap. Vault-encrypted files are rejected here — use **Import Encrypted JSON**.

### When should I use it?
Resume a lab, share a non-scrubbed export between operators, or load a known-good baseline before editing.

## Import Encrypted JSON
<!-- help-id: toolbar.import_encrypted_json -->

### What is it?
Decrypt an ansible-vault Preflight file (`.vault.json`) and load it through the normal import pipeline.

### What does it do?
Always prompts for the **file's** Vault password (Step 1 password is not reused). Calls `POST /api/json/vault/decrypt`, validates Preflight JSON shape, then imports. Failed decrypt does not change the current form. Passwords are never logged or returned.

### When should I use it?
Restore an encrypted backup that may have been encrypted with a different Vault password than Step 1.

### Related options
- [Download JSON](#download-json)
- [Download Encrypted JSON](#download-encrypted-json)
- [Import JSON](#import-json)
