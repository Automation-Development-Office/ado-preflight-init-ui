---
id: rhbk-ldap-null-username-default-mappers
component: infra.automation_development_office.rhbk_manage_federation
status: source-fixed
keywords: rhbk, keycloak, ldap, federation, username mapper, null username, remove_unspecified_mappers, ldap_user_mappers, IdM, FreeIPA, user import, failed users, rhbk_federation_verify_sync
---

# RHBK LDAP federation import fails with null username after default mappers were deleted

## Problem

LDAP Federation can succeed while user import fails for every eligible directory user. Keycloak logs `User returned from LDAP has null username! Mapped username LDAP attribute: uid`. The provider exists, bind works, and Group Mapping may still create `ldap-group-mapper`.

## Symptoms

- Federation job: provider create/update **ok**
- Keycloak Admin UI: LDAP provider present; mapper list contains only `ldap-group-mapper` or is missing `username`
- User sync: HTTP success or `Could not sync users`, with failed count equal to the eligible user set
- Server log: `User returned from LDAP has null username! Mapped username LDAP attribute: uid ... attributes from LDAP: {krbPrincipalName=[...]}`
- Directory users still have `uid`; Keycloak never received that attribute because the username mapper is gone

## Root cause

`community.general.keycloak_user_federation` defaults `remove_unspecified_mappers` to **true**. ADO created or updated the LDAP provider without supplying mappers. On create, Keycloak first adds its default LDAP user mappers, including `username`. The module then deleted every mapper that was not in the empty desired list.

Without the `username` mapper, Keycloak searches LDAP with `uid` but does not map `uid` onto the username. Import fails with a null username.

A second defect hid repair: generated `ldap_user_mappers: []` plus `meta: end_host` in the mapper role skipped user-mapper creation, and an existing mapper ended the host before later mappers were created.

## Resolution

1. Ship the collection that:
   - sets `remove_unspecified_mappers: false` on federation create and update
   - restores missing Keycloak 26.2 default LDAP user mappers from vendor, LDAP attributes, and edit mode
   - keeps custom mappers, `ldap-group-mapper`, and intentional overrides
   - treats an empty `ldap_user_mappers` list as “restore required defaults”
   - verifies required mapper readiness after federation
   - leaves user synchronization optional (`rhbk_federation_verify_sync`, default false)
2. Regenerate env vars from Preflight. Do not delete the existing federation provider or imported users.
3. Re-run **Configure RHBK LDAP federation** against the existing provider. Confirm `username` and the other default mappers are present.
4. Re-run Group Mapping if needed, then synchronize users. Optional Preflight **Verify user synchronization** fails when `failed` is greater than zero, even if HTTP returned 200.
5. Zero imported users is acceptable for an empty or already synchronized directory when `failed` is 0.

## Discovery

```bash
# Redact credentials. List mapper names on the LDAP provider.
curl -sk -H "Authorization: Bearer $TOKEN" \
  "$KC/admin/realms/$REALM/components?parent=$PROVIDER_ID&type=org.keycloak.storage.ldap.mappers.LDAPStorageMapper" \
  | jq '[.[].name]'
```

Expect `username` in that list. A provider with only `ldap-group-mapper` matches this defect.

```bash
# Generated vault should keep required defaults even when Preflight did not
# collect extra user mappers.
grep -A40 '^ldap_user_mappers:' group_vars/all/<env>/vault_rhbk.yml
```

## Verification

- Keycloak mapper list includes `username` mapped to the provider username LDAP attribute (`uid` for IdM)
- Federation playbook reports provider configuration, mapper readiness, and synchronization as separate outcomes
- Optional sync verification reports `failed=0`
- Eligible directory users import or update
- A second federation run does not recreate the provider or drop custom mappers

## Status

`source-fixed` — unit tests cover mapper derivation, empty extra lists, preserve/repair decisions, and sync failed-count parsing. Runtime verification is pending after the operator packages the collection, rebuilds Preflight, and reruns federation against the existing provider.
