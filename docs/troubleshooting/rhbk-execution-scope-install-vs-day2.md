# RHBK Install must not run Day-2 configuration

**Component:** RHBK (Keycloak)  
**Status:** source-fixed  
**Symptoms:** Selecting Install + Realm still configures LDAP federation, group mapper, or other Day-2 work during Deploy RHBK.

## Root cause

1. `ado-deploy-and-configure-bootstrap.yml` unconditionally included `rhbk_realm`, `rhbk_manage_federation`, and `rhbk_setup_mapper`.
2. Preflight `playbookRunnerMapping` treated realm/federation/mapper as “covered by Install,” so Review hid those as separate operations while Deploy still ran them.
3. Overlay inferred `federation_selected` from populated LDAP fields even when Federation was unchecked.
4. `component_vault.yml.j2` seeded lab LDAP URLs into new vault files.

## Resolution (source)

- Deploy RHBK is install-only.
- Each Step 4 option maps to its playbook/JT.
- Federation playbook does not create a realm unless `rhbk_federation_playbook_include_realm=true` (legacy non-Preflight only).
- Overlay builds `ldap_config` only when Federation is explicitly selected; existing vault LDAP is preserved when unselected.
- Vault seed no longer includes lab LDAP connectionUrl / bindDn / usersDn.
- **Without AAP** runs `playbooks/rhbk/ado-rhbk-orchestrate-bootstrap.yml`, which conditionally `import_playbook`s the same child playbooks Contoller JTs use, driven by `rhbk_selected_options`.
- **Using AAP** keeps `ADO | RHBK Workflow` of individual job templates (preparation-only in Preflight). Same children, different orchestrator.

## Verification

- Install only → roles log has install/operator path; no `rhbk_realm` / federation / mapper.
- Install + Realm → Deploy + manage-realm only; Federation will not execute in Review.
- Rebuild collection into Preflight (`scripts/rebuild-local-ado-collection.sh`), operator restarts 8099, re-run Install + Realm against existing Keycloak for idempotency + scope.
