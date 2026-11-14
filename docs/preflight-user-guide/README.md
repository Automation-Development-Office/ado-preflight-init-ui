# ADO Preflight Init — User Guide
<!-- help-id: support.documentation -->

Local, offline documentation for every major Preflight Init control. The ADO Assistant searches these files together with collection role READMEs and troubleshooting entries. No language model and no internet are required.

### What is the Documentation workspace?
Sidebar **SUPPORT → Documentation** opens a browse/search reader over the same local knowledge bundle the Assistant uses. Ask Assistant and Show in Preflight Init deep-link between docs and the form without changing your entered values.

## Getting started

1. Choose **GET STARTED → Build Your Automation** and walk the six wizard steps.
2. Or open a dedicated workspace under **INSTALL**, **CONFIGURE & TOOLS**, or **ONBOARDING**.
3. Use **ADO Assistant** (masthead) to ask what a button or checkbox does.

## Navigation map

| Area | Purpose |
|---|---|
| Steps 1–6 | Full automation bootstrap configuration |
| Install OpenShift / Install AAP | Guided installers (sequence matters) |
| Configure OpenShift / Configure AAP | Day-2 forms (checkbox → fields) |
| Onboarding | Tenant / resource onboarding (AAP implemented; OpenShift/Satellite shells only) |
| Support | Run History (persistent jobs archive), Documentation (browse same knowledge as Assistant) |

## Topic guides

- [ADO Product Roadmap](ado-product-roadmap.md) (stability → STIG → Virt networking; ACM outputs **Tabled**)
- [Roadmap gap analysis](ado-roadmap-gap-analysis.md) (code vs planned capabilities)
- [Wizard and navigation](wizard.md)
- [Toolbar and JSON](toolbar-and-json.md)
- [Git Integration](git-integration.md) (scope, Review & Publish, supported vs out of scope)
- [Git configuration](git-configuration.md) (field-level Step 2 help)
- [Install OpenShift](install-openshift.md)
- [Install AAP](install-aap.md)
- [Configure OpenShift](configure-openshift.md)
- [Configure AAP](configure-aap.md)
- [Onboarding](onboarding.md) (Keycloak / tenant Onboard — not managed-host inventory)
- [Components and profiles](components.md)
- [Bootstrap execution and monitoring](bootstrap-execution.md)
- [Assistant](assistant.md)
- [Troubleshooting](troubleshooting.md)

## Lifecycle verification guides (Phase A+)

Dual-mode (AAP Contoller vs standalone playbooks). Statuses live in the coverage matrix — Simulation is not Passed.

- [OpenShift Virtualization RHEL 9 provisioning](provision-openshift-virt-rhel9.md)
- [AAP host onboarding](aap-host-onboarding.md)
- [Satellite installation](satellite-installation.md)
- [Satellite host registration](satellite-host-registration.md)
- [Satellite-managed RHEL patching](satellite-managed-rhel-patching.md)
- [Lifecycle test matrix](../coverage/lifecycle-test-matrix.md)
- [Phase A execution plan](../coverage/phase-a-execution-plan.md)

> Assistant/Documentation bundle: rebuild with `python3 scripts/build-assistant-knowledge.py` **after review** (not done in Phase A prep).

## How entries are written

Each control section answers: what it is, what it does, when to use it, what happens on click, what it changes, requirements, verification, and related options. UI-only or gated features are labeled as such. Secrets are never printed in examples.

## Help IDs

Stable IDs such as `toolbar.download_json` live in `src/uiHelpRegistry.mjs` and as `<!-- help-id: ... -->` markers in these Markdown files. When you add a control, update the registry, the matching guide section, and the coverage test.
