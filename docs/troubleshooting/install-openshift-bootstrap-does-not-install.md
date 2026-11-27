---
id: install-openshift-bootstrap-does-not-install
component: ado-preflight-redesign Install OpenShift (Step 6, agent installer)
status: source-fixed
keywords: Run OpenShift Install, Install OpenShift, Bootstrap does not install OpenShift, agent installer, Start installation, agent-install-execution-not-enabled, disconnected validation, mirror registry CA, exact release, Step 6, openshift_agent_enabled
---

# Install OpenShift: Bootstrap ran, but no cluster was installed

## Problem

In an older build Step 6 for Install OpenShift had a button called **Run OpenShift Install**. It started ADO Bootstrap. Bootstrap configures AAP and components; it does not install OpenShift. No cluster was created, and the run could still end with a green recap.

## Symptoms

- Step 6 said "Run OpenShift Install" and Bootstrap finished, but no ISO, no PXE files and no installer process existed.
- A disconnected form with no mirror mappings, no registry CA and a version such as `4.18` passed validation.
- Validate, Generate and Download were not visible in the Install OpenShift workspace.
- Step 5 asked for a Vault password and a target platform before Install OpenShift could continue, and with Components & Profiles also selected Step 6 offered a Bootstrap run instead of the installer files.

## Error text

The old build showed none. Current builds show:

```text
agent-install-execution-not-enabled
A disconnected install needs the mirror registry mappings (Disconnected registry image content sources).
A disconnected install needs the exact release that was mirrored (for example 4.18.5). "4.18" names only a minor version.
A disconnected install needs the mirror registry CA in the additional trust bundle, or a statement that the registry certificate is publicly trusted.
The pull secret has no entry for the mirror registry "registry.example.com:5000". Add one whose name is that host and port.
```

## Root cause

1. The Install OpenShift flag (`pre_installs.openshift_agent_enabled`) is read by Preflight only. No `infra.ado` role reads it, so Bootstrap never installed OpenShift.
2. The real agent installer lives behind `/api/openshift-agent/*`. Its handlers were in stages the Install OpenShift workspace never rendered.
3. The Connected or Disconnected choice stayed in the browser, so the server could not validate the mirror configuration.
4. Step 5 reused the Bootstrap credential and platform checks for this operation, and ownership fell back to Bootstrap when components were selected.

## Resolution

Fixed in `ado-preflight-redesign` (source). Install OpenShift is owned by the agent installer, not by Bootstrap.

- Step 6 shows Validate, Generate and preview, Download sanitized files and Prepare installation bundle. **Start installation** and **Monitor installation** are shown as not available. None of these starts Bootstrap or the installer.
- `POST /api/openshift-agent/run` answers `409 agent-install-execution-not-enabled`.
- With Disconnected ticked, the server checks the mirror mappings, the two release repositories, an exact release, the registry CA and the pull-secret entry for the mirror.
- Step 5 for Install OpenShift checks only the installer's own settings. It does not need a Vault password or a target platform. Saved components are kept, are not part of this operation, and Step 5 and Step 6 say so. **Switch to full Bootstrap** is the explicit way to run Bootstrap for them.

To prepare an installation now:

1. Rebuild and restart Preflight with the fix. Open Install OpenShift.
2. Fill in Cluster and Nodes. For a disconnected install, set the exact release you mirrored, the mirror mappings, the registry CA (or tick that it is publicly trusted) and a pull secret that includes the mirror registry.
3. Press **Validate**, then **Generate and preview**, then **Prepare installation bundle**.
4. Run `openshift-install agent create image` yourself with the bundle files. Preflight does not start it yet.

## Discovery commands

```bash
# Does any role read the flag (expected: no match)
rg -n "openshift_agent|agent_installer" /path/to/ado/roles
# What this pod has for the installer (read only)
curl -s http://127.0.0.1:8099/api/openshift-agent/prerequisites
```

## Verification

Step 6 for Install OpenShift shows the operations panel and no Bootstrap Run button. Validate lists each disconnected check as Passed, Failed or Not checked. Mirror reachability, certificate acceptance and mirrored content stay Not checked, and "installation ready" is never claimed.

## Simpler

Bootstrap sets up AAP and apps. It never installed OpenShift, and an older button made it look as if it did. Install OpenShift now prepares and checks the installation files, and says plainly that starting the installer is not available yet.
