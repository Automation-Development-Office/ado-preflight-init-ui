---
id: bootstrap-commit-credential-gate-controller-projects-scm-url
component: infra.automation_development_office.bootstrap_generate_playbook_repo
status: source-fixed
keywords: Generate playbook repo | Commit generated files, CREDENTIAL GATE, refusing to commit or push, plaintext-topology, scm_url, configs/controller_projects.yml, Real credentials must not enter Git, credential-gate-allow, ado_topology.py migrate, No AAP, Local / No AAP, Bootstrap failed, exit code 2, rc 3
---

# Bootstrap fails at "Commit generated files": CREDENTIAL GATE, plaintext-topology, scm_url

## Problem

Bootstrap writes the preflight JSON, the env vars and the vault, scaffolds the playbooks, and then stops at `Commit generated files`. Nothing is pushed. The run is marked failed even though the earlier steps were green.

## Symptoms

- Failed playbook: `Generate Bootstrap Repo and Configure AAP`.
- Failed task: `Generate playbook repo | Commit generated files`. Exit code 2 (the gate itself exits 3).
- Workflow Progress: `Scaffold component playbooks` is red; the first rows are complete.
- Mode is Local / No AAP, or any run that commits before the Controller step.
- The log has `CREDENTIAL GATE: refusing to commit or push` and a line naming `configs/controller_projects.yml: plaintext-topology: scm_url line 7`.

## Error text

```text
CREDENTIAL GATE: refusing to commit or push. Real credentials must not enter Git.
  configs/controller_projects.yml: plaintext-topology: scm_url line 7
Remove these files from the index (git rm --cached), keep secrets in Ansible Vault or the runtime, and list synthetic fixtures in .credential-gate-allow.
plaintext-topology: internal hostnames and endpoints must be Vault-encrypted. Re-run Bootstrap with vault encryption on (it routes them into the vault files), or run ado_topology.py migrate.
```

## Root cause

1. `bootstrap_generate_playbook_repo` renders `configs/controller_projects.yml` from the Git URL of the bootstrap repo. The URL is an internal hostname, so the file holds topology in plaintext.
2. The step that routes Controller config topology into Vault (`topology_freeze_configs.yml`) lived only in the Controller config generation. It runs for AAP-enabled runs, and later than the commit. A No-AAP run never reached it, so the file was committed with the URL in it.
3. The credential gate (`plaintext-topology`, `repo` profile) correctly refused it. The gate was right; the file was wrong.
4. The finding names the file and key only. It never prints the value, so the message looked like a secret problem when it was a hostname.

## Resolution

Fixed in `infra.automation_development_office` `bootstrap_generate_playbook_repo` (source): the role runs the same topology pass right after it renders the file, so the committed `scm_url` is a `{{ vault_topology_cfg_... }}` reference and the value lives in `aap_vault.yml`.

Rebuild the collection and the Preflight Init image, restart 8099, and run Bootstrap again with Vault encryption on (the default). Do not add the file to `.credential-gate-allow`: it holds a real internal hostname, not a synthetic fixture. If Vault encryption or topology routing is turned off, the gate still refuses the file by design.

## Simpler

Bootstrap wrote a file that contains your Git server's address. The safety check refuses to put internal addresses in Git unless they are hidden in the vault. For runs without AAP, the step that hides the address was skipped. It now runs for every run.

## Discovery

```bash
# What would the gate refuse? (run in the generated bootstrap repo)
python3 .githooks/ado_credential_gate.py --repo . --profile repo

# Which generated configs still hold plaintext topology? Names files and keys, never values.
python3 <collection>/roles/bootstrap_generate_env_vars/files/ado_topology.py audit-configs --configs-dir configs

# Is the URL now a reference?
grep -n scm_url configs/controller_projects.yml
```

## Verification

After the fix and a new Bootstrap run:

1. `Commit generated files` is `ok` or `changed`, not `fatal`.
2. `grep -n scm_url configs/controller_projects.yml` shows `{{ vault_topology_cfg_controller_projects__...` and no hostname.
3. The gate command above exits 0.
4. `group_vars/all/<env>/aap_vault.yml` starts with `$ANSIBLE_VAULT`.
