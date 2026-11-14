---
id: rhbk-ldap-federation-blank-url
component: infra.automation_development_office.rhbk_manage_federation
status: source-fixed
keywords: rhbk, keycloak, ldap, federation, connectionUrl, bindDn, UnknownError, sync users, FreeIPA, IdM, ipaUniqueID, nsuniqueid, testLDAPConnection, admin token timeout
---

# RHBK LDAP federation shows blank Connection URL / Bind DN or UnknownError on sync

## Problem

Keycloak Admin UI shows an enabled LDAP provider with bind credentials filled, but **Connection URL** and/or **Bind DN** blank. User sync fails with `Could not sync users: UnknownError`. Preflight / Ansible may still report the federation task as **ok**.

A separate failure — master-realm admin token **read timeout** on the realm playbook — is not proof of LDAP failure.

## Symptoms

- Admin UI: Connection URL empty, Bind DN empty, Bind credentials set, provider Enabled
- `Could not sync users: 'UnknownError'`
- Ansible: `rhbk_manage_federation` / Ensure LDAP federation provider exists → **ok**
- Later: `Could not obtain access token from …/realms/master/protocol/openid-connect/token: read operation timed out`
- Live component may show `vendor=rhds`, `uuidLDAPAttribute=nsuniqueid`, `searchScope=1` against a FreeIPA `cn=accounts,…` Users DN

## Root cause

1. **Empty-string wipe in env generation.** Preflight `federation_ldap_url` / `federation_bind_dn` empty strings were written into `ldap_config`, clearing previously good Connection URL / Bind DN while leaving `bindCredential` set.
2. **False success.** The role created/updated the provider from incomplete `ldap_config` and did not call Keycloak `testLDAPConnection` or re-read required fields.
3. **Vendor alone is not FreeIPA.** Keycloak vendor **Red Hat Directory Server (`rhds`)** is correct for 389-DS under FreeIPA, but FreeIPA still needs `ipaUniqueID`, subtree `searchScope=2`, and posix object classes — not RHDS `nsuniqueid` / one-level search.
4. **Admin token timeout** is Keycloak readiness / overload (pod, PostgreSQL), separate from LDAP.

## Resolution

1. Rebuild/ship the collection that includes:
   - `rhbk_ldap_federation.py` + overlay merge that never writes blank URL/DN
   - `rhbk_manage_federation` assert + `testLDAPConnection` (testConnection / testAuthentication)
   - FreeIPA attribute defaults when provider is FreeIPA/IdM or Users DN contains `cn=accounts`
   - Group mapper update (not skip-if-exists) in `rhbk_setup_mapper`
2. Regenerate env vars from Preflight (or confirm `vault_rhbk.yml` `ldap_config` has non-empty `connectionUrl`, `bindDn`, `usersDn`, `bindCredential`).
3. Re-run **only** Configure RHBK LDAP federation (+ mappers). Do **not** reinstall Keycloak.
4. Optional: set `rhbk_federation_verify_sync: true` for a changed-users sync check after connection/bind pass.
5. If realm playbook hits admin-token timeout, check Keycloak pod Ready and PostgreSQL first; retry realm after the API answers.

## Discovery

```bash
# Redact credentials — inspect federation component via Admin API
# (token from master-realm password grant)
curl -sk -H "Authorization: Bearer $TOKEN" \
  "$KC/admin/realms/$REALM/components?type=org.keycloak.storage.UserStorageProvider" \
  | jq '.[] | select(.name=="LDAP") | {name, config: (.config | del(.bindCredential))}'
```

Confirm generated vault (local bootstrap repo):

```bash
# Expect non-empty connectionUrl / bindDn / usersDn (bindCredential present)
grep -A40 '^ldap_config:' group_vars/all/<env>/vault_rhbk.yml
```

## Verification

- Keycloak Admin UI: Connection URL and Bind DN populated; vendor RHDS; UUID attribute `ipaUniqueID` for FreeIPA
- Federation playbook fails loudly if URL/DN/password missing or `testLDAPConnection` fails
- Sync UnknownError cleared after correct FreeIPA attributes + working bind (confirm with a deliberate sync in Admin UI or optional `rhbk_federation_verify_sync`)

## Status

`source-fixed` — local unit tests cover empty-wipe and FreeIPA defaults. Runtime verification pending after collection rebuild and federation playbook re-run (no Keycloak reinstall).
