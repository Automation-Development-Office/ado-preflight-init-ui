---
id: rhbk-ldap-group-mapping-and-token-mappers
component: infra.automation_development_office.rhbk_setup_mapper
status: source-fixed
keywords: rhbk, keycloak, ldap group mapping, group mapper, claim name, client mappers, application token mappers, target client, ldap-group-mapper, oidc protocol mapper, shared client scopes
---

# RHBK LDAP Group Mapping and Application Token Mappers

- **Component:** RHBK (Keycloak)
- **Status:** source-fixed
- **Area:** Step 4 RHBK options and mapper fields

## Symptoms

- Group Mapper showed Claim Name, Group Path, and Sync Mode values such as `INHERIT`.
- Client Mappers had no target client and ran the LDAP group mapper playbook.
- Selecting a mapper option did not show the LDAP federation provider or application client it needs.

## Root cause

LDAP group mapping and OIDC protocol mapping are different Keycloak objects.

- LDAP Group Mapping (`rhbk_setup_mapper`) attaches `group-ldap-mapper` to an existing LDAP federation provider named by `rhbk_federation_name`.
- Shared Client Scopes (`rhbk_client_scope`) creates a realm scope and an `oidc-group-membership-mapper`.
- Application Token Mappers add protocol mappers to one existing client. The client role already accepted `rhbk_protocol_mappers`, but Preflight Client Mappers previously reused the LDAP mapper playbook.

## Resolution

Step 4 keeps the compact three-column RHBK option grid. Token Mappers nest under Application Clients. Group Mapping nests under LDAP Federation. Configuration uses those parent tabs, with secondary tabs for the selected operations.

- Group Mapping asks for the federation provider name, groups DN, and mapping mode (`READ_ONLY`, `LDAP_ONLY`, `IMPORT`).
- Claim Name is on Shared Client Scopes and Token Mappers.
- Token Mappers require a target client ID and do not create the client.
- A child-only selection opens the parent tab with the child tab active. Parent creation is never implied.
- Identity Provider mappers stay hidden until the collection supports them.

## Verification

Confirm the form fields overlay to `ldap_group_config`, `rhbk_client_mapper_*`, `entra_*`, and `rhbk_application_token_mappers`. Runtime verification waits for the operator rebuild.

## Discovery

```text
component_options.rhbk
component_config.rhbk.federation_name
component_config.rhbk.group_mapper_groups_dn
component_config.rhbk.application_token_mappers
```
