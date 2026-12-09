---
keywords: bootstrap console, step 6, install openshift, stop monitoring, installation progress, execution summary
---

# Install OpenShift — Bootstrap Console (O5.2)

## Component
Preflight Init — shared ADO Bootstrap Console on Step 6 for Install OpenShift.

## Symptoms
- Install OpenShift Step 6 looks like a separate product from Bootstrap / Install AAP / Configure OpenShift.
- Simulation, Workflow preview or Ansible verbosity appear for an OpenShift installation.
- Stop monitoring is mistaken for cancelling the cluster install.
- Duplicate Advanced sections on Step 6.

## Error text (examples)
- (UX) Separate "Install OpenShift" console chrome without Execution Summary / log toolbar.
- Monitoring stopped notice: the cluster installation was not stopped by Preflight.

## Root cause
O5.1b shipped a working ISO console that did not reuse the shared Bootstrap Console components. Ansible-specific controls do not apply to the Agent installer engine.

## Resolution
1. Open Install OpenShift → Review → Continue to Installation.
2. Confirm Step 6 title is **ADO Bootstrap Console** with Install OpenShift in Execution Summary.
3. Use installation stages and the primary toolbar action (Generate ISO / Download ISO / Start or Stop monitoring / Verify).
4. Use Logs expand, search, font size and download for installation output.
5. Treat **Stop monitoring** as detaching Preflight wait-for only.

## Discovery commands
```bash
# Monitoring and verify are enabled on the ISO contract; full /run stays closed
curl -sS http://127.0.0.1:<preflight-port>/api/openshift-agent/iso/contract | jq '.contract|{fullInstallExecutionEnabled,monitoringEnabled,verificationEnabled}'
```

## Verification
- Side-by-side Step 6: standard Bootstrap vs Install OpenShift share card chrome, Execution Summary and Logs console.
- Simulation / Workflow preview / verbosity absent for Install OpenShift.
- One Advanced installation details section.

## Status
source-fixed
