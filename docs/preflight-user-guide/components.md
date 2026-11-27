---
keywords: components, component_options, profiles, bootstrap profiles, openshift apps, why select component, readiness, ready, attention needed, needs configuration, not validated, under construction, what do ready attention needed and not validated mean, component guides, catalog, selected, all components, search components
---

# Components and profiles

## Component checkboxes
<!-- help-id: components.overview -->

### What is it?
The Step 4 catalog. Each row is one component with a checkbox, a status, and links. The catalog opens on **Selected** and has an **All Components** view, a **Search components...** box, category filters, and bulk select and unselect buttons that act on the current view only.

### What does it do?
Selecting a component adds it to the run. That drives which playbooks, Controller job templates, and workflows bootstrap generates. A **profile** (the drop-down for each target platform) selects a curated set of components at once; you can still change the selection afterwards.

Profiles in this UI:
- **OpenShift:** Core, Platform Essentials, DevSecOps, Virtualization, Compliance, Full Platform.
- **Standalone / RHEL:** AAP, Satellite, Identity / IdM, Monitoring, Patching, STIG / Compliance, Full Platform.
- **Satellite:** Server, Client Satellite Registration, Content view, Capsule, Dynamic inventory, OIDC / Keycloak, Full Satellite.

### When should I use it?
Select only what you will automate. Step 4 is locked until Step 1 has a target platform.

### What happens when I select a component?
The row is marked selected and shows a status. **Edit** opens the component's form. Values you type are kept when you switch components.

### What help is on each row?
Three links: **What does this do?** (asks the ADO Assistant), **Configuration help** (opens the component guide at its field reference), and **Troubleshooting** (opens the guide's troubleshooting section). They never change the form.

### What does it change?
Generated `group_vars`, playbooks, job template seeds, and workflow wiring for the selected components. Existing shared Controller objects (organization, inventory, project, execution environment) are reused, not rewritten.

### Related options
Every component has its own guide: see [Component guides](../components/README.md).

## Readiness status
<!-- help-id: components.readiness -->

### What is it?
The status shown on every Step 4 row and in Step 5: **Ready**, **Attention Needed**, **Not validated**, or **Under Construction**.

### What does it do?
- **Ready** — the UI has a required-field check for this component and every required field is filled.
- **Attention Needed** — the check found missing or invalid required fields. The row lists them; click one to jump to it. These count as required items in Review & Validate.
- **Not validated** — the UI has no required-field check for this component yet. The component can still be selected and bootstrapped; the UI just cannot say it is ready.
- **Under Construction** — the automation behind it is not wired. Its actions stay disabled. No component in the catalog is Under Construction today.

### When should I use it?
Use **Ready** and **Attention Needed** to finish forms before Bootstrap. Treat **Not validated** as "check the component guide", not "disabled".

### What does it change?
Messages only. Whether a component can actually be installed is shown on its guide under **Implementation status**.

