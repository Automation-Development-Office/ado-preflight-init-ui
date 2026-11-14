---
id: openshift-oidc-could-not-create-user
component: infra.automation_development_office.ocp_oidc_auth
status: source-fixed
keywords: Could not create user, mapping method, mappingMethod claim, htpasswd admin, OpenShift login, Keycloak login, OpenshiftDev, add vs claim
---

# OpenShift Keycloak login shows Could not create user

## Problem

Keycloak authentication succeeds, then the OpenShift console shows `Could not create user.` The Keycloak client can be complete (confidential, standard flow, groups/profile/email scopes, correct `oauth-openshift` callback) and still fail here.

## Symptoms

- Could not create user
- Keycloak login form accepted the user, then OpenShift showed an error card
- `admin` or another htpasswd user cannot sign in through Keycloak
- Another Keycloak user (for example `chad`) can sign in on the same cluster

## Root cause

OpenShift OIDC `mappingMethod: claim` creates a *new* User from the Keycloak `preferred_username`. If that username already exists from another identity provider, OpenShift refuses:

- htpasswd IdP already owns User `admin`
- Keycloak user `admin` then cannot be created again under `claim`

This is the same failure `ocp_htpasswd_admin` already avoids by using `add`.

It is not fixed by copying extra Keycloak client checkboxes from a working prod client (service accounts, device grant, CIBA, or a trailing `/*` on the redirect URI). Those are not required for console login.

## Resolution

On Preflight → Step 2 → OAuth / RHBK set **Mapping method** to **add**.

`add` attaches the Keycloak identity to the existing OpenShift user with that name, or creates the user when missing. `claim` only works when that username does not already exist. `lookup` only signs in users that already exist.

Re-run bootstrap so `ADO | Configure OAuth/RHBK in OpenShift` rewrites the IdP, then try the Keycloak login again.

Blank mapping method now defaults to `add`. An explicit `claim` in an imported JSON is still honored.

## Simpler

If htpasswd already created `admin`, Keycloak cannot create another `admin` with mapping method claim. Use add.

## Discovery

```text
# OpenShift OAuth IdP mapping method
oc get oauth cluster -o jsonpath='{range .spec.identityProviders[*]}{.name}{" "}{.type}{" "}{.mappingMethod}{"\n"}{end}'

# Existing users and which IdP owns them
oc get users
oc get identities
```

## Verification

After mapping method is `add`, a Keycloak user whose name already exists as an htpasswd user can sign in. `oc get identities` shows both `htpasswd-admin:<user>` and `Keycloak:<uuid>` pointing at the same User.

## Sources

- infra.automation_development_office/roles/ocp_oidc_auth/README.md
- infra.automation_development_office/roles/ocp_htpasswd_admin/tasks/create-admin-user-htpass.yml
- ado-preflight-ui/src/App.jsx
