---
keywords: gap analysis, roadmap, stig, virtualization networking, acm, nmstate, multus, under construction, maturity
title: ADO Roadmap Gap Analysis
---

# ADO Roadmap gap analysis
<!-- help-id: support.ado_roadmap_gap_analysis -->

**Last updated:** 2026-11-12  
Companion to the [ADO Product Roadmap](ado-product-roadmap.md). Compares **proposed roadmap capabilities** with **what exists in code today**. Presence of a role, JT seed, or form field is not treated as complete.

## Method

| Evidence used | Evidence not used |
|---------------|-------------------|
| Role README + defaults/tasks in `infra.ado` | Marketing wording alone |
| Preflight UI/server behavior (`ado-preflight-redesign`) | “Folder exists” without wiring |
| Lifecycle / troubleshooting docs with recorded lab status | Simulation Mode as Passed |

Status tags match the roadmap vocabulary.

## Phase 1 — Preflight stability

| Roadmap need | Code today | Gap |
|--------------|------------|-----|
| Component ↔ playbook mapping | `playbookRunnerMapping.mjs`; Step 6 inline runner | Broader regression across all catalog apps; Controller JT alignment |
| Ingress vs cert-manager | Mapping separates `update_default_ingress` from cert-manager deploy | Lab verify ingress-only path; ensure generate seeds stay aligned |
| No-AAP playbook execution | `/api/components/run` + console phase buttons | End-to-end Passed evidence on representative components |
| Persist / reconnect | `/workspace/runs` + startup restore | Document operator expectations; no false “resume mid-play” |
| Run History archive | `runHistoryStore.mjs`, history volume, jobs UI | Field soak: retention prune, orphan interrupt, nested exec UX |
| Vault JSON import/export | `/api/json/vault/encrypt|decrypt` + toolbar menus | Image always has `ansible-vault`; operator docs already started |
| Bootstrap ≠ deploy success | Partial (Simulation labels, some notices) | Consistent recap/UI language everywhere |
| NFS CSI validation | Role `ocp_nfs_storage` + Preflight storage options | Lab Passed row in lifecycle matrix |

## Phase 2 — Component reliability

| Area | Code today | Gap |
|------|------------|-----|
| OpenShift apps | Multiple `install_*` / OCP roles + Preflight catalog | Per-app Passed verification sparse |
| Controller bootstrap | `bootstrap_controller` + shared primitives rules | JT/WF missing when playbooks not in SCM (recorded Failed) |
| Satellite → register → patch | Roles + guides; JT creation Failed in Phase A evidence | Playbook publish/sync before relaunch |
| Dual-mode (AAP vs standalone) | Guides + matrix template | Most rows Not Tested / Failed |
| Disconnected | Hub EE / offline patterns exist | Systematic audit of public deps |

## Phase 3 — STIG automation (ADO)

| Target capability | Code today | Gap |
|-------------------|------------|-----|
| RHEL STIG assess/remediate | `rhel_stig_cac` with `audit`/`prepare`/`remediate`/`verify` modes; OpenSCAP CaC | Product UX for exceptions, backups, unsupported controls |
| Profile selection/tailoring | Preflight STIG profile labels; XCCDF defaults in role | Tailoring UI; documented include/exclude |
| Assessment-only default | Role defaults to `audit`; remediation needs approval | Preflight STIG form defaults to Audit. Not yet proven on a live RHEL host |
| OpenShift STIG/compliance | `ocp_compliance_*` roles | Map which controls are auto vs manual; STIG-specific productization |
| Scheduling / drift / reporting | Controller can schedule generically | ADO-owned evidence retention + drift workflows |
| Disconnected STIG content | Depends on scap-security-guide RPMs from repos | Document mirror/repo requirements |

**Verdict:** Foundation roles exist → roadmap Phase 3 is **Planned** productization, not greenfield invention.

## Phase 4 — OpenShift Virtualization networking (ADO)

| Target capability | Code today | Gap |
|-------------------|------------|-----|
| VM Multus / NAD | `ocp_virtualization` Multus + NAD create-if-missing | Environment profiles; VLAN/localnet matrix; no lab hardcoding |
| Networking orchestrator | `ocp_networking` (NAD/UDN, NMState, policies, MetalLB gates) | Preflight first-class virt-network wizard; approval for NNCP |
| NMState NNCP | `ocp_nmstate_install` | Preview + explicit approve; rollback guidance |
| IP/DNS/gateway with provision | Partial via cloud-init / virt form fields | Unified validation + connectivity checks |
| Safety / approval | Not a dedicated Preflight gate | Must add before disruptive apply |

**Verdict:** Substantial ADO building blocks → Phase 4 is **Planned / partial**, deserving its own milestone track.

## Phase 5 — Deployment outputs (Tabled)

| Target capability | Code today | Gap |
|-------------------|------------|-----|
| ACM policy generation | `ocp_acm_policy` (Inform default, local files) | **No** Preflight Configure-OpenShift deployment-output UI |
| GitOps application helper | `ocp_gitops_application` | Opt-in packaging + ownership guards |
| View equivalent YAML | Not a Preflight feature | Entire UX tabled |
| Kustomize / Tekton | Not in Preflight | Explicitly later / tabled |

**Verdict:** Generation roles must not be mistaken for a shipped Preflight capability. Status remains **Tabled**.

## Under Construction (Preflight UI) — outside numbered phases but tracked

| Feature | Status | Notes |
|---------|--------|-------|
| Generate Catalog Subscriptions | Under Construction | Discover PackageManifests works |
| Apply TLS to all connections | Under Construction | Per-connection Skip TLS works |
| Onboard OpenShift / Satellite Generate Automation | Under Construction | Draft intent |
| Preview Automation (plain English ↔ YAML) | Future direction | Not current build focus |

## Summary

1. **Prioritize Phase 1** — several stability items recently landed in redesign code; treat them as **Implemented but not validated** until lab evidence exists.  
2. **Phase 2** is the reliability grind against the lifecycle matrix.  
3. **STIG** and **Virt networking** are separate ADO milestones with real role foundations and large product gaps.  
4. **ACM/YAML deployment outputs** stay **Tabled** despite `ocp_acm_policy` existing.
