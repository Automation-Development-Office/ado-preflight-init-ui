---
keywords: bootstrap console, step 6, install openshift, stop monitoring, installation progress, execution summary, download iso, regenerate iso
status: source-fixed
---

# Install OpenShift — Bootstrap Console (O5.2 / O5.2.2)

## Component
Preflight Init — shared ADO Bootstrap Console on Step 6 for Install OpenShift.

## Symptoms
- Install OpenShift Step 6 looks like a separate product from Bootstrap / Install AAP / Configure OpenShift.
- Simulation, Workflow preview or Ansible verbosity appear for an OpenShift installation.
- Stop monitoring is mistaken for cancelling the cluster install.
- Duplicate Advanced sections on Step 6.
- After a successful ISO generation, Generate ISO stays the primary action and next steps are unclear.
- Installation progress shows fabricated percentages (for example 10%) before machines have booted.
- The ephemeral workspace warning appears more than once.
- After **Download ISO**, the browser tab freezes or goes blank until a refresh (pod still healthy).

## Error text (examples)
- (UX) Separate "Install OpenShift" console chrome without Execution Summary / log toolbar.
- Monitoring stopped notice: the cluster installation was not stopped by Preflight.
- (UX) Generate ISO still primary after `agent.*.iso` is ready.

## Root cause
O5.1b shipped a working ISO console that did not reuse the shared Bootstrap Console components. Ansible-specific controls do not apply to the Agent installer engine. After live ISO generation succeeded, the console still treated generation as the primary action and used Bootstrap-style percent bars for stages that Preflight cannot observe until monitoring starts.

**Download ISO tab freeze:** `downloadIso` used `fetch` + `res.blob()` on a ~1–2 GiB Agent ISO, buffering the entire file in the JavaScript heap. That locks the tab; the Preflight container and monitor process stay up. Fix: stream with a browser `<a download>` (`startBrowserFileDownload`) so the download manager writes to disk.

## Resolution
1. Open Install OpenShift → Review → Continue to Installation.
2. Confirm Step 6 title is **ADO Bootstrap Console** with Install OpenShift in Execution Summary.
3. Generate the ISO. When it completes, confirm the success card (filename, size, architecture), **Next steps**, disk-overwrite warning, and a single ephemeral workspace notice when storage is not durable.
4. **Download ISO** is the primary action until you start a download; then **Start monitoring** is emphasized. Download remains available (completion card, toolbar secondary, or Actions). The browser download bar should appear; the Preflight tab must stay interactive (not freeze until refresh).
5. **Regenerate ISO** is under **Actions** and asks for confirmation. It keeps the installation workspace and concurrency lock.
6. Installation progress lists six stages with lifecycle labels only: Complete, Ready, Waiting, Running, Failed, Pending — no percent bars.
7. Use Logs expand, search, font size and download for installation output.
8. Treat **Stop monitoring** as detaching Preflight wait-for only.

## Discovery commands
```bash
# Monitoring and verify are enabled on the ISO contract; full /run stays closed
curl -sS http://127.0.0.1:<preflight-port>/api/openshift-agent/iso/contract | jq '.contract|{fullInstallExecutionEnabled,monitoringEnabled,verificationEnabled}'
```

## Verification
- Side-by-side Step 6: standard Bootstrap vs Install OpenShift share card chrome, Execution Summary and Logs console.
- Simulation / Workflow preview / verbosity absent for Install OpenShift.
- One Advanced installation details section.
- After ISO ready: success card + Download ISO primary; no Generate ISO primary; one persistence warning; stages show Waiting/Ready without percents.
- Actions includes Regenerate ISO (confirmation) and Download ISO.
- Download ISO: browser streams the file; tab remains usable (no `fetch`+`blob` of the ISO).

## Status
source-fixed
