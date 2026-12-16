---
keywords: troubleshooting, errors, recovery, safe actions, diagnostics, failure summary, failed playbook, failed task, exit code, bootstrap failed, common failures, vault password missing, git authentication, tls, playbook not found
---

# Troubleshooting (Preflight Init)

For collection and runtime failures, prefer the entries in `docs/troubleshooting/*.md`. Each has Symptoms, Root cause, and Resolution, and the ADO Assistant searches them. This page covers recovery from inside Preflight Init.

## Common failures
<!-- help-id: execution.errors -->

### What is it?
When a Bootstrap run fails, **Step 6 — Bootstrap Execution** shows a failure summary above the console. It lists what the run reported: **Failed playbook**, **Failed task**, **Failure** (the reason), and **Exit code**. A run where only some playbooks failed is labelled **Partial Failure**.

### What can I do from the summary?
- **Copy failure summary** copies the text so you can paste it into a ticket or ask the Assistant.
- **Ask Assistant** sends the failed playbook, task, exit code, and a sanitized reason to the ADO Assistant, which searches the local troubleshooting entries. It never sends tokens or passwords.
- **Troubleshooting** opens this page.
- **Jump to log** scrolls the **Logs** tab to the output.

For a finished or interrupted run, open **Run History** (sidebar, SUPPORT), pick the run, and use **Explain Failure**.

### What should I check first?
| Symptom | Check |
|---|---|
| Run does not start or stops at validation | Step 1 **Vault password** is set. Step 2 Git URL is set when you need a repository. Step 5 shows no **Attention Needed** items. |
| Git clone or push fails | Step 2 token, branch, and **Skip Preflight Git TLS certificate verification**. Use **Test Git Connection** and **Verify Branch** under Git Tools. See [Git configuration](git-configuration.md) and [TLS-001 Git TLS](../troubleshooting/git-tls.md). |
| Contoller project sync fails with Git SSL / self-signed certificate | Preflight Git and Contoller Git TLS are separate. See [TLS-001](../troubleshooting/git-tls.md) and [TLS layers](../troubleshooting/tls-layers.md). |
| Contoller project sync fails on Galaxy / Hub collection install (certificate) | See [TLS-002](../troubleshooting/tls-002-galaxy-ssl.md). |
| Contoller job ImagePullBackOff / EE pull x509 | OpenShift must trust the Hub registry CA. See [TLS-003](../troubleshooting/tls-003-ee-imagepull.md). |
| Controller job fails with "Playbook not found" | The generated playbooks are not on the project's Git branch yet, or the Controller project has not synced. See [preflight Controller playbook SCM](../troubleshooting/preflight-controller-playbook-scm.md) and [Controller SCM credential](../troubleshooting/controller-scm-credential.md). |
| AAP connection test fails | Step 3 AAP tab: hostname, token or admin password, and the TLS checkbox. See [Platform configuration](platforms.md#aap-tab). |
| Collection or Galaxy dependency errors (not TLS) | See [AAP Galaxy API cache stale](../troubleshooting/aap-galaxy-api-cache-stale.md) and [Preflight collection restart](../troubleshooting/preflight-collection-restart.md). |
| A component's playbook fails | Open that component's guide under [Component guides](../components/README.md) and its **Troubleshooting** section. |

### What does it change?
Nothing. These are read-only links and copies. Use **Flush pod workspace** only when you want to discard the pod's local clone (see [Bootstrap execution](bootstrap-execution.md#flush-pod-workspace)).

## Safe actions

| Action | Safe? | Notes |
|---|---|---|
| Download scrubbed JSON | Yes | Redacts secrets |
| Download JSON | Local only | Contains secrets. Do not share it. |
| Flush pod workspace | Destructive to the pod clone | The form is kept; the remote Git repository is untouched |
| Flush + collections | More destructive | The next bootstrap is slower |
| Deploy preflight UI | Changes the cluster | Explicit click |
| Run Bootstrap | Writes the pod (and pushes to Git when auto-push is on) | Needs the vault password |

## Common UI questions

- Download vs scrubbed JSON: [Toolbar and JSON](toolbar-and-json.md)
- What flush deletes: [Bootstrap execution](bootstrap-execution.md)
- Install vs Configure AAP: [Install AAP](install-aap.md) and [Configure AAP](configure-aap.md)
- Git Tools: [Git configuration](git-configuration.md)
- What a status badge means: [Components and profiles](components.md#readiness-status)
