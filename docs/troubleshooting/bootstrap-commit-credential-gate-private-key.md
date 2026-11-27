---
id: bootstrap-commit-credential-gate-private-key
component: infra.automation_development_office.bootstrap_generate_playbook_repo
status: source-fixed
keywords: Generate playbook repo | Commit generated files, CREDENTIAL GATE, refusing to commit or push, private-key, private key block, SSH public key, ssh_public_key, OpenShift Virt, vars_openshift_virt.yml, Bootstrap failed, exit code 2, rc 3
---

# Bootstrap fails at "Commit generated files": CREDENTIAL GATE, private-key

## Problem

Bootstrap writes the preflight JSON, the env vars and the playbooks, then stops at `Commit generated files`. Nothing is pushed. Running it again fails the same way until the form value is fixed, so a retry with no change always fails.

## Symptoms

- Failed playbook: `Generate Bootstrap Repo and Configure AAP`.
- Failed task: `Generate playbook repo | Commit generated files`. Exit code 2 (the gate itself exits 3). The run is short, about 40 seconds.
- The log has `CREDENTIAL GATE: refusing to commit or push` and one or more lines ending `private-key: private key block`.
- The files named are `group_vars/all/<env>/vars_<component>.yml` (a plain, not a vault, file) and sometimes `configs/job_templates/...`.
- The usual trigger is the OpenShift Virt form: the file `vars_openshift_virt.yml` is named and the SSH public key field holds a private key.

## Error text

```text
CREDENTIAL GATE: refusing to commit or push. Real credentials must not enter Git.
  group_vars/all/<env>/vars_openshift_virt.yml: private-key: private key block
Remove these files from the index (git rm --cached), keep secrets in Ansible Vault or the runtime, and list synthetic fixtures in .credential-gate-allow.
```

## Root cause

1. A private key (a block that starts with a line of dashes, BEGIN, the key type and PRIVATE KEY) was pasted into a field that Bootstrap writes to a plain `vars_*.yml` file. The common case is the OpenShift Virt `SSH public key` field. The Self Service default key is copied from the same field, so the key appears more than once.
2. Older Preflight builds only checked that the field was not empty, so Step 5 (Review & Validate) passed and the failure came late, inside Bootstrap.
3. The credential gate correctly refused. The gate was right; the field was wrong.
4. The preflight JSON on disk and any download of it hold the field as typed. The run log masks a private key block, a certificate block, an SSH public key line (including `ssh_public_key`) and a username and password inside a URL or registry reference. A log written by an older build still holds the pasted key.

## Resolution

Fixed in `ado-preflight-redesign` (source): Step 5 now shows `SSH public key is a private key` against the OpenShift Virt card and blocks Continue, and the OpenShift Virt launch check and the Self Service check also refuse it. A value that is not a public key line shows `SSH public key is not a public key line`. The message never prints the key.

To get past a run that has already failed:

1. Open the OpenShift Virt form. Replace the SSH public key with the single line from the `.pub` file (`cat ~/.ssh/id_ed25519.pub`). It starts with `ssh-ed25519` or `ssh-rsa`. Never paste the file without `.pub`.
2. Run Bootstrap again. The earlier failed run committed nothing, so there is nothing to clean up in Git.
3. Treat the pasted private key as exposed. Make a new keypair, put the new public key in the form, and remove the old public key from every host's `authorized_keys`. Delete or scrub the old key from the preflight JSON file, any downloaded copies, and any run log written by an older build.
4. The same applies to any other field that gets a private key by mistake. Passwords, tokens and private keys belong in the Vault fields, not in a name, URL or public key field.

Do not add the file to `.credential-gate-allow`. That list is for synthetic test fixtures, and this is a real key.

## Discovery commands

```bash
# Which files the gate refused (never prints the key)
rg -n "CREDENTIAL GATE|private-key" <run-log>.log
# Check a key file is the public half
ssh-keygen -l -f ~/.ssh/id_ed25519.pub
# Run the gate by hand in the generated bootstrap repo
python3 .githooks/ado_credential_gate.py --repo . --profile repo
```

## Verification

Step 5 shows no `SSH public key` problem on the OpenShift Virt card. Bootstrap passes `Commit generated files`. The gate prints no `private-key` finding. `ssh-keygen -l -f` on the key you pasted prints a fingerprint.

## Simpler

The SSH key box wants the public half, the one-line `.pub` file. The private half is a secret and must stay on your machine. Pasting it puts it in files that go into Git, so the safety check stops the run. Paste the `.pub` line and run again. Replace the keypair, because the private one was copied into logs.
