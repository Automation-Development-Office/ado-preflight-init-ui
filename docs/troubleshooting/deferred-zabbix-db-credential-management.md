---
title: Deferred — Zabbix database credential management
component: zabbix
status: proposed
keywords: zabbix, db_password, credentials, deferred, technical debt
---

# Deferred — Zabbix database credential management

**Status:** proposed (deferred technical debt)  
**Discovery:** RHBK Quay-style database credential work (2026-04)  
**Do not implement in the RHBK / cert-manager acceptance rebuild.**

## Symptoms

Fresh Zabbix installs require the operator to supply `component_config.zabbix.db_password` and `db_root_password` up front. Unlike Quay and RHBK, blank database passwords fail overlay validation instead of generating once or reusing an existing Secret.

## Root cause

`bootstrap_generate_env_vars` overlay still calls `fail_missing_password` for Zabbix database passwords. `ocp_zabbix` does not implement Quay/RHBK-style resolve (supplied → Secret reuse → generate → fail on existing DB without credentials).

## Desired end state (future)

- Guided install: admin (and other app) passwords only; database credentials automatically managed by default.
- Advanced custom database credentials optional.
- Existing Secret reuse; no silent rotation; conflict / missing Secret fails with actionable guidance.
- Same Using AAP / Without AAP behavior.

## Resolution (when scheduled)

Follow `install_rhbk` / `ocp_quay` `resolve_db_credentials` patterns. Update Preflight readiness/Review, overlay validation, and role resolution together. Leave this entry as `proposed` until that work is authorized.

## Verification

Not applicable until implementation is authorized.
