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
1. **Download JSON — With Secrets** — primary full backup. Includes Git PAT and other credentials after confirmation (`*-secrets.json`). Store securely.
2. **Download JSON — Without Secrets** — secrets → `[redacted]`. Safe to share. Cannot restore credentials into a fresh session alone.
3. **Download Encrypted JSON** — ansible-vault ciphertext (`.vault.json`), including credentials.

Encrypted export calls `POST /api/json/vault/encrypt`. Reuses the Step 1 Vault password when set (never displayed). If missing, prompts for password + confirmation. Empty passwords are rejected.

### When should I use it?
- With Secrets: genuine configuration backup/restore including Git PAT (confirm before download).
- Without Secrets: tickets, Assistant questions, sharing shape without secrets.
- Encrypted: vaulted backup/restore; decrypt with `ansible-vault` or **Import Encrypted JSON**.

### What does it change?
Nothing on the pod, Git remote, cluster, or AAP. Local download only. Git **Upload encrypted JSON** is a separate Step 6 action. Downloads never clear live form credentials.

## Download JSON — Without Secrets
<!-- help-id: toolbar.download_scrubbed_json -->

### What is it?
Safe share / scrubbed export (also listed under Bootstrap Execution → Actions). Formerly labeled Download JSON (redacted) or Download Scrubbed JSON.

### What does it do?
`downloadScrubbedJson` → scrubbed / without secrets payload. Secrets become `[redacted]`. **No backend API**. Importing this file into a session with no live credentials requires re-entering the Git PAT (and other secrets).

### When should I use it?
Attach configuration shape without leaking credentials. Do not use this as a full backup if you need the Git PAT restored later.

## Download JSON — With Secrets
<!-- help-id: toolbar.download_secrets_json -->

### What is it?
Primary full backup of the current form including plaintext credentials (Download JSON with secrets).

### What does it do?
Confirms first, then writes `*-secrets.json` with live Git PAT, OpenShift tokens, and other configured secrets. Does not clear live form state. Importing this file restores credentials into memory (never into browser draft storage).

### When should I use it?
When you need to upload the same JSON later and recover the Git PAT without retyping.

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
Opens a file picker, parses JSON and replaces the working configuration with it (it is not merged with the previous one). The import is a new-configuration boundary: the server review, plan and command previews are forgotten, and a finished run is shown in Step 6 as a previous run (with **View previous run**), not as the state of the imported draft. A run that is still running keeps going and is labelled as an earlier configuration. A token, AAP login or Git token typed for a different cluster, AAP or repository is not carried over; the import message names it. Does not push Git or run bootstrap. Vault-encrypted files are rejected here — use **Import Encrypted JSON**.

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
