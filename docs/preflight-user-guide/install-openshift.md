---
keywords: install openshift, agent installer, iso, pxe, install-config, disconnected, agent based
---

# Install OpenShift

Sidebar **INSTALL → Install OpenShift**. Guided stages (Cluster → Nodes → Review → Install & Monitor). Isolated Quick Action draft until Apply to Wizard.

## Install OpenShift workspace
<!-- help-id: qa.install_openshift -->

### What is it?
Agent-based OpenShift install-config builder and media/monitor actions for the **current preflight pod**.

### What does it do?
Edits `openshift.agent_installer` and related fields. Can call existing agent APIs: validate, generate, download, run (image/pxe/install/wait) under `/api/openshift-agent/*`. Generating ISO/PXE success is **media**, not a finished cluster. Disconnected wait success does not mean this pod booted the nodes.

### When should I use it?
Greenfield agent installs. Day-2 cluster options belong in **Configure OpenShift**.

### What happens when I click Apply to Wizard?
Shows a field diff. Does not silently change Install OpenShift flags or platform checkboxes.

### UI-only / deferred
Download ISO/PXE from the UI may still depend on backend support; follow on-screen status. Direct “install finished” claims are refused by the outcome helpers in `openshiftInstallerFlow.mjs`.
