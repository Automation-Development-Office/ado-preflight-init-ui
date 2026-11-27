# ADO Preflight Init — User Guide
<!-- help-id: support.documentation -->

Local, offline documentation for every major Preflight Init control. The root [README](../../README.md), these guides, the [component guides](../components/README.md), and the troubleshooting entries are the only sources. The in-app **Documentation** workspace and the **ADO Assistant** are generated from the same files, so they cannot drift apart. No language model and no internet are required.

### What is the Documentation workspace?
Sidebar **SUPPORT → Documentation** opens a browse/search reader over the same local knowledge bundle the Assistant uses. Links in the form open the matching guide section, and **Show in form** and **Ask Assistant** link back, without changing your entered values.

## Getting started

1. Choose **GET STARTED → Build Your Automation** and walk the six wizard steps: Environment & Platform Selection, Git configuration, Platform Configuration, Components & Profiles, Review & Validate, Bootstrap Execution.
2. Or open a dedicated workspace under **INSTALL**, **CONFIGURE & TOOLS**, or **ONBOARDING**.
3. Use **ADO Assistant** (masthead) to ask what a step, component, or field does.

## Navigation map

| Area | Purpose |
|---|---|
| Steps 1–6 | Full automation bootstrap configuration (see [Wizard and navigation](wizard.md)) |
| Install OpenShift / Install AAP | Guided installers (sequence matters) |
| Configure OpenShift / Configure AAP | Day-2 forms (checkbox → fields) |
| Onboarding | Tenant / resource onboarding (AAP implemented; OpenShift/Satellite shells only) |
| Support | Run History (persistent jobs archive, not a seventh step), Documentation (browse same knowledge as Assistant) |

## Topic guides

- [ADO Product Roadmap](ado-product-roadmap.md) (stability → STIG → Virt networking; ACM outputs **Tabled**)
- [Roadmap gap analysis](ado-roadmap-gap-analysis.md) (code vs planned capabilities)
- [Wizard and navigation](wizard.md) (the six steps)
- [Platform configuration](platforms.md) (Step 3 tabs: AAP and OpenShift fields)
- [Component guides](../components/README.md) (one page per Step 4 component: fields, defaults, prerequisites, what runs, verification)
- [Toolbar and JSON](toolbar-and-json.md)
- [Git Integration](git-integration.md) (scope, Review & Publish, supported vs out of scope)
- [Git configuration](git-configuration.md) (field-level Step 2 help)
- [Install OpenShift](install-openshift.md)
- [Install AAP](install-aap.md)
- [Configure OpenShift](configure-openshift.md)
- [Configure AAP](configure-aap.md)
- [Onboarding](onboarding.md) (Keycloak / tenant Onboard — not managed-host inventory)
- [Components and profiles](components.md)
- [Bootstrap execution and monitoring](bootstrap-execution.md) (Step 6, Simulation Mode, Run History)
- [Assistant](assistant.md)
- [Troubleshooting](troubleshooting.md)

## Lifecycle verification guides (Phase A+)

Dual-mode (AAP Controller vs standalone playbooks). Statuses live in the coverage matrix — Simulation is not Passed.

- [OpenShift Virtualization RHEL 9 provisioning](provision-openshift-virt-rhel9.md)
- [AAP host onboarding](aap-host-onboarding.md)
- [Satellite installation](satellite-installation.md)
- [Satellite host registration](satellite-host-registration.md)
- [Satellite-managed RHEL patching](satellite-managed-rhel-patching.md)
- [Lifecycle test matrix](../coverage/lifecycle-test-matrix.md)
- [Phase A execution plan](../coverage/phase-a-execution-plan.md)

> Assistant/Documentation bundle: rebuild with `python3 scripts/build-assistant-knowledge.py` after you change any guide.

## How entries are written

Each control section answers: what it is, what it does, when to use it, what happens on click, what it changes, requirements, verification, and related options. UI-only or gated features are labeled as such. Secrets are never printed in examples.

## Help IDs

Stable IDs such as `toolbar.download_json` live in `src/uiHelpRegistry.mjs` and as `<!-- help-id: ... -->` markers in these Markdown files. Each registry entry names the guide and section its link opens. When you add a control, update the registry, the matching guide section, and run the coverage and documentation-alignment tests (`npm run test:unit`).

Component guides under `docs/components/` keep generated blocks (between `<!-- generated:begin ... -->` and `<!-- generated:end ... -->`) that `node scripts/generate-component-docs.mjs` refreshes from the form source and the bundled collection. Hand-written prose outside those blocks is preserved. Run the script with `--check` to find stale pages.
