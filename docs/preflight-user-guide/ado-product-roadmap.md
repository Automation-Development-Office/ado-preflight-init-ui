---
keywords: roadmap, product roadmap, ado roadmap, preflight stability, stig, virtualization networking, multus, nmstate, acm, gitops, deployment outputs, tabled, phase
title: ADO Product Roadmap
---

# ADO Product Roadmap
<!-- help-id: support.ado_product_roadmap -->

**Last updated:** 2026-11-12  
**Scope:** Automation Development Office (`infra.ado`) and Preflight Init (redesign).  
**Source of truth:** Collection roles, Preflight UI/server behavior, and recorded lab verification — not the mere presence of a form field or role directory.

> This page is a product plan. It does **not** implement STIG, Virtualization networking, ACM, or deployment-output features. Phase 5 (OpenShift deployment outputs) is explicitly **Tabled**.
>
> Status note: a **STIG Hardening** component is available in Step 4 today. See [STIG Hardening](../components/stig.md) for what it does and what is still limited. This page tracks the wider roadmap, not the current form.

## Executive overview

ADO delivers repeatable Ansible automation for OpenShift, AAP, Satellite, RHEL, and related platforms. Preflight Init is the guided form and runner that captures operator intent as preflight JSON and invokes the same bootstrap path as the CLI.

**Near-term priority is Preflight stability and honest execution semantics**, not new platform surface area. After that, ADO work focuses on component reliability, then two first-class ADO initiatives — **STIG automation** and **OpenShift Virtualization networking** — each with its own milestones. Optional ACM / declarative YAML generation remains **tabled** until stability work is complete. Ansible / AAP stays the default deployment method.

## Status vocabulary

| Status | Meaning |
|--------|---------|
| **Implemented and verified** | Code path exists **and** runtime/lab evidence is recorded (see [lifecycle test matrix](../coverage/lifecycle-test-matrix.md)). |
| **Implemented but not validated** | Code exists (UI, generation, and/or role) without sufficient end-to-end verification. |
| **In progress** | Active design or partial wiring; do not treat as ready. |
| **Planned** | Agreed direction; not started or only scaffolding. |
| **Tabled** | Intentionally deferred — do not build until prerequisites clear. |

Do not invent delivery dates, sprint numbers, or completion percentages.

## Current capabilities and maturity (snapshot)

| Area | Maturity (code-grounded) | Notes |
|------|--------------------------|-------|
| Six-step Preflight wizard + dedicated Install/Configure workspaces | Implemented but not validated as a whole | Guided defaults + Advanced; one wizard (not beginner/expert split). |
| Bootstrap generate → Controller apply / Git publish | Implemented but not validated | Lab evidence shows partial Controller object success and JT/playbook gaps ([lifecycle matrix](../coverage/lifecycle-test-matrix.md)). |
| Simulation Mode (local generate only) | Implemented but not validated | Real Ansible scaffolding; not evidence of Passed deployment. |
| Run History (AAP-style jobs table + retention volume) | Implemented but not validated | Filesystem history under `/var/lib/ado-preflight/history`; unit-tested; not process resume after kill. |
| JSON import / redacted & full download | Implemented but not validated | Browser path; scrubbed vs secrets exports. |
| Ansible Vault encrypted JSON import/export | Implemented but not validated | `ansible-vault` via Preflight APIs; distinct from Git upload encrypted JSON. |
| Component catalog readiness badges | Implemented but not validated | Ready / Needs configuration / Not validated / Under Construction. |
| OpenShift apps (Grafana, GitLab, RHBK, …) | Implemented but not validated | Roles + JT seeds; verification per component varies. |
| Default Ingress Certificate vs cert-manager | In progress | Runner mapping corrected in Preflight; full generation/execution still needs regression proof. |
| NFS CSI / storage options | Implemented but not validated | `ocp_nfs_storage` + Preflight storage options; execution evidence incomplete. |
| OpenShift Virtualization VM provision | Implemented but not validated | `ocp_virtualization` + Multus NAD reuse; Phase A virt path was blocked/pruned historically. |
| OpenShift networking orchestrator | Implemented but not validated | `ocp_networking` (NAD/UDN, NMState, policies); Preflight networking UX incomplete for full profiles. |
| RHEL STIG (CaC) | Implemented but not validated | `rhel_stig_cac` assess/remediate; Preflight profile fields exist — not a full STIG product. |
| OpenShift Compliance Operator roles | Implemented but not validated | Install/profile/scan/remediation roles; not full STIG-as-product. |
| ACM policy generation role | Implemented but not validated | `ocp_acm_policy` generates Inform-default bundles locally — **no Preflight deployment-output UI**. |
| Catalog Subscription generate/install | Planned (Under Construction in UI) | Discover works; generate/install not wired. |
| Onboard OpenShift / Satellite “Generate Automation” | Planned (Under Construction) | Draft intent only. |
| ACM / YAML / GitOps deployment outputs in Preflight | **Tabled** | Must not start while Phase 1 is open. |

## Ownership

| Layer | Owns |
|-------|------|
| **`infra.ado` (ADO collection)** | Roles, playbooks, env/group_vars generation, Controller JT/workflow seeds, STIG engines, Virtualization networking automation, ACM/GitOps manifest generation roles. |
| **Preflight Init** | Forms, validation, readiness, bootstrap/orchestration UX, Run History, import/export (including Vault JSON), Documentation workspace, ADO Assistant knowledge bundle. |
| **Shared** | Preflight JSON contract, CLI ≡ UI parity, honest success criteria (generate ≠ deployed), offline/disconnected-friendly defaults. |

Related architecture: [ADO development model](../ADO_DEVELOPMENT_MODEL.md) (bundled), [components](components.md), [bootstrap execution](bootstrap-execution.md), [Git integration](git-integration.md).

## Roadmap initiatives

| Initiative | Project | Priority | Status | Dependencies | Acceptance Criteria |
|---|---|---|---|---|---|
| Phase 1 — Preflight stability | Preflight (+ ADO where mapping/generation wrong) | Highest | In progress | None — blocks later phases | See [Phase 1](#phase-1-preflight-stability-highest-priority) |
| Phase 2 — ADO component reliability | ADO + Preflight | High | Planned / partial | Phase 1 core execution honesty | See [Phase 2](#phase-2-ado-component-reliability) |
| Phase 3 — STIG automation | ADO (primary); Preflight UX | High (after Phase 1–2 foundation) | Planned | Reliable inventory/patching paths; clear assess vs remediate | See [Phase 3](#phase-3-stig-automation-ado) |
| Phase 4 — OpenShift Virtualization networking | ADO (primary); Preflight UX | High (parallel track after Phase 1) | Planned / partial | Working virt provision; OVN-K; explicit approval for disruptive NNCP | See [Phase 4](#phase-4-openshift-virtualization-networking-ado) |
| Phase 5 — OpenShift deployment outputs (ACM/YAML) | ADO + Preflight | Deferred | **Tabled** | Phase 1 complete; ownership rules defined | See [Phase 5](#phase-5-openshift-deployment-outputs-tabled) |

---

## Phase 1 — Preflight stability (Highest Priority)

Complete and validate existing Preflight behavior before adding product surface.

### Goals

- Correct component → playbook mapping across selection, Bootstrap generation, and No-AAP / Controller execution.
- Fix incorrect playbook selection (Default Ingress Certificate versus Cert Manager deploy).
- Reliable No-AAP generated-playbook execution with clear mismatch errors.
- Persistent Bootstrap execution state and browser reconnection (history ≠ process resume).
- AAP-style Run History with per-run logs, events, redacted config, results, and nested playbook executions.
- JSON import/export reliability; Ansible Vault encrypted JSON import/export with safe password handling.
- Step 1–6 workflow consistency; component configuration validation; regression coverage for supported components.
- NFS CSI generation / configuration / execution validation.
- Clear distinction between Bootstrap success and actual deployment success.

### Initiative detail

| Initiative | Project | Priority | Status | Dependencies | Acceptance Criteria |
|---|---|---|---|---|---|
| Component ↔ playbook mapping (selection → generate → run) | Shared | P0 | In progress | Accurate Step 4 selection | Selecting a component offers only matching playbooks; no silent substitute roles |
| Ingress certificate vs cert-manager deploy | Preflight (+ ADO seeds if wrong) | P0 | Implemented but not validated | Mapping tests green | Ingress option runs ingress playbook only; cert-manager deploy only when cert-manager selected |
| No-AAP generated-playbook runner | Preflight | P0 | Implemented but not validated | Mapping | Runner executes selected steps; mismatch surfaces error; success copy does not claim deploy for wrong playbook |
| Bootstrap persist + reconnect | Preflight | P0 | Implemented but not validated | Disk `/workspace/runs` | Tab switch / refresh restores logs; interrupt appends notice; no fabricated complete |
| Run History jobs archive | Preflight | P0 | Implemented but not validated | History volume | Retained runs (5/10/25/50); filters; detail tabs; secrets redacted; active runs not pruned |
| Nested playbook executions under Bootstrap | Preflight | P0 | Implemented but not validated | Run History | Child executions keep independent logs/status |
| JSON import / redacted / full export | Preflight | P0 | Implemented but not validated | — | Round-trip preserves intended fields; scrubbed never invents secrets |
| Vault encrypted JSON import/export | Preflight | P0 | Implemented but not validated | `ansible-vault` in image | `.vault.json` decryptable by CLI; import always prompts; export may reuse Step 1 password without displaying it |
| Step 1–6 consistency + validation | Preflight | P0 | In progress | — | Critical fields validated before Bootstrap; Advanced does not bury where/how automation runs |
| Supported-component regression suite | Shared | P0 | In progress | Phase 1 mappings | Automated tests for mapping/runner; lab matrix rows updated honestly |
| NFS CSI path validation | Shared | P1 | Implemented but not validated | Storage options | Generate + execute + verify StorageClass/driver without claiming Passed prematurely |
| Bootstrap success ≠ deployment success | Shared | P0 | In progress | Recap UX | UI/docs never equate generate/apply scaffolding with app/VM/cluster operational success |

### Risks

- Treating Simulation Mode or Controller “started” as success.
- Shipping JT seeds without workflow wiring or playbook presence in SCM.
- Overwriting prior run logs when starting a new Bootstrap.

---

## Phase 2 — ADO component reliability

Audit and validate existing ADO automation across supported platforms **after** Phase 1 execution honesty is in place.

### Goals

OpenShift install/config and operators; storage / NFS CSI; default ingress certificate; OpenShift profiles; AAP Controller integration; Satellite; RHEL config/provision; patching; dependency management; offline/disconnected support; consistent playbooks and JT/WF seeds.

| Initiative | Project | Priority | Status | Dependencies | Acceptance Criteria |
|---|---|---|---|---|---|
| OpenShift component install/config verification | ADO + Preflight | P1 | Planned | Phase 1 | Matrix row per supported app: Generated → Passed with verification commands |
| Operator lifecycle (OLM) honesty | ADO | P1 | Implemented but not validated | — | “Installed” means documented desired state, not merely Operator Ready where ADO owns the capability |
| Storage / NFS CSI / iSCSI | ADO + Preflight | P1 | Implemented but not validated | Phase 1 NFS | Lab-verified StorageClass bind |
| Default ingress certificate management | ADO + Preflight | P1 | Implemented but not validated | Mapping fix | Ingress update verified on cluster; no accidental cert-manager deploy |
| AAP Controller integration (org/inv/project/JT/WF) | ADO + Preflight | P1 | In progress | Shared bootstrap primitives | Idempotent lookup-before-create; no org PATCH failures; JT ↔ workflow wired |
| Satellite install / register / patch chain | ADO + Preflight | P1 | In progress | Controller project sync | Register + patch JTs exist and succeed on lab client |
| RHEL configuration & provisioning | ADO + Preflight | P1 | Implemented but not validated | Virt / inventory | Documented dual-mode (AAP vs standalone) evidence |
| Patching automation | ADO | P1 | Implemented but not validated | Satellite/register | Patch JT/WF present; host evidence recorded |
| Component dependency management | Shared | P1 | In progress | Resolve component map | Missing deps surfaced in Preflight validation, not silent generate |
| Offline / disconnected defaults | ADO + Preflight | P1 | In progress | Hub/EE mirroring | No unexpected public Galaxy dependency for documented disconnected paths |
| Generated playbooks ≡ Controller JT seeds | ADO | P0 | In progress | Bootstrap seeds | CLI and Controller run the same playbook paths for the same JSON |

### Risks

- Fixing one component by mutating shared org/inventory/project/EE objects.
- Lab-only hardcoding (namespaces, NAD names, orgs) leaking into portable roles.

---

## Phase 3 — STIG automation (ADO)

First-class ADO initiative — **not** buried under generic OpenShift work.

### Existing foundation (do not re-invent blindly)

- `rhel_stig_cac` — DISA STIG Compliance-as-Code via OpenSCAP; modes `audit` (default, no host changes), `prepare`, `remediate` (needs approval, a recovery confirmation, and a controls list), and `verify` (`rhel_stig_cac_mode`).
- Preflight RHEL/STIG profile fields and component groups (`compliance`, `stig`, RHEL 8/9 STIG labels).
- OpenShift Compliance Operator roles (`ocp_compliance_*`) — related but not a full STIG product UX.

### Target capabilities

- RHEL STIG assessment and remediation with profile selection/tailoring.
- OpenShift STIG/compliance assessment where supported.
- Assessment-only vs remediation modes.
- Control-level include/exclude and documented exceptions.
- Pre-remediation backups and impact checks.
- Scheduled compliance via AAP.
- Results, evidence, reporting; drift / recurring validation.
- Integration with Compliance Operator where appropriate.
- Disconnected operation.

**Safety:** Never assume every STIG control is safe to remediate automatically. Separate supported remediation, manual controls, exceptions, and unsupported controls.

| Initiative | Project | Priority | Status | Dependencies | Acceptance Criteria |
|---|---|---|---|---|---|
| RHEL STIG assess/remediate productization | ADO | P1 | Planned | Inventory + EE content | Documented profiles; assess-only default option; remediation gated; reports under known path |
| Preflight STIG UX (modes, exceptions) | Preflight | P1 | Planned | ADO variable contract | Operators select assess vs remediate without knowing XCCDF IDs; Advanced shows real vars |
| OpenShift compliance / STIG-where-supported | ADO | P2 | Planned | Compliance Operator roles | Clear matrix of supported scans vs unsupported controls |
| Scheduling & drift via AAP | ADO | P2 | Planned | Controller schedules/WF | Recurring assess jobs; evidence retained |
| Exception & unsupported-control catalog | ADO | P1 | Planned | — | Explicit lists; no silent skip of failed remediations |

---

## Phase 4 — OpenShift Virtualization networking (ADO)

First-class ADO initiative for repeatable VM networking — **separate** from generic OCP config.

### Existing foundation

- `ocp_virtualization` — VM provision with optional Multus; NAD lookup-before-create (no rewrite of working `spec.config`).
- Preflight virt fields: network mode (pod / bridge / Multus), NAD name, IP/gateway/DNS-related cloud-init inputs.
- `ocp_networking` orchestrator — tenant networks (UDN/CUDN/NAD), NMState NNCP, network policies, MetalLB/egress gates.
- `ocp_nmstate_install` — NMState operator + NNCP application.

### Target capabilities

- NetworkAttachmentDefinition management; Multus secondary networks.
- Bridge and VLAN configuration; OVN-Kubernetes localnet where supported.
- NMState NodeNetworkConfigurationPolicy management.
- VM NIC selection/config; environment network profiles.
- IP/gateway/DNS/interface config integrated with VM provisioning.
- Preflight network validation; connectivity verification.
- Safe changes with preview and **explicit approval** before disruptive apply.
- Disconnected-friendly operation.

Design for scenarios such as VDI VMs needing secondary networks **without hardcoding** lab NAD names, bridges, or namespaces into portable defaults.

| Initiative | Project | Priority | Status | Dependencies | Acceptance Criteria |
|---|---|---|---|---|---|
| NAD / Multus profiles as ADO contract | ADO | P1 | Planned / partial | OVN-K / Multus | Create-or-reuse NAD; never clobber existing working config |
| Bridge / VLAN / localnet support matrix | ADO | P1 | Planned | Cluster CNI capabilities | Documented supported modes; fail fast on unsupported |
| NMState NNCP with approval gate | ADO + Preflight | P0 safety | Planned | Preview UX | No NNCP apply without validation + explicit approve; rollback notes documented |
| Preflight virt network wizard | Preflight | P1 | In progress | ADO vars | Outcome labels map to real vars; Advanced shows NAD/NNCP names |
| Connectivity verification playbooks | ADO | P2 | Planned | Provisioned VM | Post-change ping/DNS checks; failures actionable |
| Disconnected virt networking | ADO | P2 | Planned | Mirrored operators | No public registry requirement for documented path |

### Risks

- NNCP misconfiguration can isolate nodes/VMs — treat as high-impact.
- Lab-specific Multus names (`ado-built-vm/br-ex-network`) must remain examples, not product defaults.

---

## Phase 5 — OpenShift deployment outputs (Tabled)

**Tabled.** Do not implement until Phase 1 stability is complete and ownership rules are agreed.

Optional Configure OpenShift outputs (opt-in only; Ansible/AAP remains default):

- View equivalent OpenShift/Kubernetes YAML for supported components.
- Generate ACM ConfigurationPolicies, Placements, PlacementBindings (default remediation **Inform**).
- Downloadable ACM policy packages.
- Reuse `ocp_acm_policy`, `ocp_gitops_application`, and existing bootstrap policy generation — do not fork parallel generators.
- Environment-specific configs; mark components with no declarative equivalent.
- Prevent conflicting Ansible vs ACM vs GitOps ownership.
- Later optional formats (Kustomize, Tekton) only after ACM path is proven.

| Initiative | Project | Priority | Status | Dependencies | Acceptance Criteria |
|---|---|---|---|---|---|
| Preflight “deployment outputs” workspace | Preflight | Deferred | **Tabled** | Phase 1 done | Opt-in; Inform default; no silent enforce |
| ACM policy package download | ADO + Preflight | Deferred | **Tabled** | `ocp_acm_policy` contract | Generated bundle matches role README; no live apply unless approved |
| Ownership conflict guards | Shared | Deferred | **Tabled** | Component inventory | UI blocks dual owners without explicit choice |
| Kustomize / Tekton outputs | ADO | Deferred | **Tabled** | ACM path | Documented as later optional formats only |

---

## Dependencies and prerequisites (cross-phase)

1. **Phase 1** before claiming new Phase 3–5 UI features.
2. Controller project sync + playbook presence before JT “Passed”.
3. Shared bootstrap primitives (org/inventory/project/EE/vault) remain lookup-then-create.
4. Disconnected customers: no new public internet dependency without documentation and approval.
5. Human-first UX: another Red Hat engineer can operate without an AI assistant.

## Risks and technical considerations

- **Honesty:** Generate / Bootstrap complete ≠ workload deployed.
- **History vs process:** Retained Run History does not resume killed Ansible mid-flight.
- **STIG:** Automatic remediation is inherently incomplete; exceptions must be first-class.
- **Networking:** Prefer preview + approve; never silent NNCP.
- **Tabled ACM outputs:** Existing `ocp_acm_policy` role is generation-only scaffolding — not a Preflight feature commitment.

## Future enhancements (not scheduled)

- Preview Automation toggle (plain English ↔ generated YAML/inventory/workflow) — product direction; not current build focus.
- Broader dual-mode Passed evidence for every catalog component.
- Deeper Assistant troubleshooting entries as defects are source-fixed.

## Related documentation

- [User guide home](README.md)
- [Bootstrap execution & Run History](bootstrap-execution.md)
- [Toolbar & JSON / Vault export](toolbar-and-json.md)
- [Components & readiness](components.md)
- [Configure OpenShift](configure-openshift.md)
- [OpenShift Virt RHEL 9 provisioning](provision-openshift-virt-rhel9.md)
- [Lifecycle test matrix](../coverage/lifecycle-test-matrix.md)
- [Gap analysis (code vs roadmap)](ado-roadmap-gap-analysis.md)
