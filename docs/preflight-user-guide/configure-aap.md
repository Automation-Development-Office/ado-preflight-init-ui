---
keywords: configure aap, hub, galaxy, authentication, keycloak, credentials, license, aap tools, difference install configure
---

# Configure AAP

Sidebar **CONFIGURE & TOOLS → Configure AAP**. Day-2 Controller/Hub configuration forms.

## Configure AAP workspace
<!-- help-id: qa.configure_aap -->

### What is it?
Isolated draft with tabs: General, License, Hub, AAP tools, Galaxy, Authentication, Credentials. **Install AAP** and **Onboard** tabs are omitted here (Install AAP has its own workspace; Onboard has its own workspace).

### What does it do?
Edits existing `aap.*` / Hub / Galaxy / auth / credential fields with the same handlers as the wizard. Apply copies eligible fields; does not change `aap.enabled` or install flags.

**Configuration actions selected for execution** is separate from those saved settings. Unselect **Configure AAP** to keep Galaxy, Hub, authentication, license, and onboard settings and leave those operations out of later runs. Opening or saving this workspace does not select it again. Unselected AAP work does not execute, including a focused **Configure AAP only** run, until you select it again. Step 5 **Review** shows the same checkbox.

### Install AAP vs Configure AAP
Install creates a new platform. Configure assumes Controller/Hub already exist (or will after a separate install). See [Install AAP](install-aap.md).

### When should I use it?
Attach license, Hub EE/collections, Galaxy credentials, Keycloak OIDC, vault/machine credentials without opening Install.

## Keycloak OIDC authentication
<!-- help-id: aap.auth.keycloak_oidc -->

Configure AAP → **Authentication** → **Keycloak**. Registers Keycloak as an Automation Gateway sign-in method and maps Keycloak groups to AAP roles. Preflight registers the AAP authenticator only. It does not install or configure Keycloak.

### What must already exist in Keycloak
Preflight cannot create these. Discovery reads them and tells you what is missing.

- A realm and a confidential OIDC client (client authentication on, standard flow on) with a client secret.
- Valid redirect URIs for the AAP host (typically `https://<aap-host>/*`) and the matching web origin.
- A group membership mapper that puts your groups in the token. The claim name goes in **Groups claim**.
- On Keycloak 26+ with lightweight access tokens: an audience mapper (`aud`) and a username mapper on the client.
- The groups you reference in the superuser and organization maps.

### Status
The status line under the checkbox says where the setting stands. It never says Applied unless AAP confirmed it.

| Status | Meaning |
|---|---|
| Configured locally | Saved in Preflight. A required value is missing, so it cannot be applied yet. The line lists what. |
| Ready to apply | Every required value is present and valid. AAP has not been checked, or has no authenticator with this slug yet. |
| Applied | **Check in AAP** read the Gateway and found an authenticator with this slug whose settings match the form. AAP never returns the client secret, so the secret itself is not confirmed. |
| Needs attention | A value is invalid, or AAP holds an authenticator with this slug that differs from the form. The line names the settings that differ. |

**Check in AAP** is a read-only request (`GET /api/gateway/v1/authenticators/?slug=...`). It changes nothing. Editing the form drops the last check, because it no longer describes the form.

### Discover configuration
Enter the Keycloak URL and realm, then **Discover configuration**. An existing configuration pre-fills both from its authorization URL. Discovery reads Keycloak and shows what it found. It never changes Keycloak or AAP. You tick which values to put in the form.

| Value | Source | Needs credentials |
|---|---|---|
| Issuer, authorization URL, access token URL | `/realms/<realm>/.well-known/openid-configuration` | No |
| Realm public key | The realm key set (JWKS), cross-checked with the realm page | No |
| Client ID | Not published. Enter it, or choose from the client list | Administrator |
| Client secret | The client secret endpoint, only if you ask and the account may read it | Administrator with manage-clients |
| Groups claim | Group membership mappers on the client and its default scopes | Administrator |
| Superuser group, organization maps | Not discovered. The groups found are listed for reference | You decide |

Each value is reported as one of:

| Result | Meaning |
|---|---|
| Discovered | Keycloak provided it and nothing contradicts it. |
| Unverified | Provided, but it could not be cross-checked (for example a key set that could not be read), or it points at a different host than the one you entered. |
| Choose one | More than one candidate (several RS256 keys during rotation, several group mappers, several clients). Nothing is chosen for you. |
| Not discovered | Keycloak was asked and does not provide it. |
| Not checked | Not asked. It needs administrator access or your input. |
| Access denied | Keycloak refused this account. |
| Failed | No usable answer: network, TLS or a malformed response. |

A value that differs from what the form already holds is **not** ticked by default, so something you typed is never replaced silently.

**Realm public key.** AAP stores the base64 of the RSA public key (X.509 SubjectPublicKeyInfo), with no PEM header lines. Discovery produces that form from the key set. It is not the TLS certificate and not the client secret, and Preflight keeps the two apart: a public key is never written to the secret field.

**Key rotation.** AAP holds one key. When the realm has several RS256 keys, Preflight uses the one the realm page publishes as active and tells you the others exist. After Keycloak rotates keys, discover again and apply the new key.

### Extended discovery (administrator access)
Optional. Tick **Also inspect clients, groups and mappers**, then give an administrator user name and password, or a short-lived access token.

- Use a least-privilege account: `view-clients` and `query-groups` in the realm-management client. Add `manage-clients` only if you want the client secret read.
- Credentials go to Preflight for that one request and are cleared from the page when the answer arrives. They are not part of the saved configuration, the JSON export or any log.
- Every request is a read (GET). The only POST is the sign-in to Keycloak's token endpoint. Reading the client secret uses GET and does not rotate it.
- If sign-in fails, the public values still appear.

### TLS
Two separate connections use TLS:

1. **Preflight to Keycloak** (discovery). Default: verify the certificate. If Preflight does not trust it, paste the Keycloak CA certificate (public PEM) to verify against it for this check. **Skip verification** is available for a lab you control and is never selected for you.
2. **AAP Gateway to Keycloak** (the token exchange). The box **Skip TLS verification for AAP Gateway → Keycloak** sets `VERIFY_SSL: false` on the authenticator. It is not recommended. New configurations start with verification on.

How the value is read, end to end:

| Where | What happens |
|---|---|
| New form | `verify_ssl` starts as `true` (verify). |
| Saved or imported configuration | Kept as it is. One saved **without** the value is shown as `false` (skip), because that is what it always meant. Preflight never turns verification on for you. |
| Bootstrap and the CLI | The collection (`infra.ado`, `generate_gateway_auth.yml`) reads `verify_ssl` as "is not `true`". Only the JSON boolean `true` verifies. A missing value, `null`, `false`, the string `"true"` or the number `1` all write `VERIFY_SSL: false`. |
| Review (Step 5) | The plan names this in a warning (`keycloak-gateway-tls-off`) and the **TLS verification** row lists *AAP Gateway → Keycloak*. It says when the cause is a missing or unrecognized value rather than a choice. |
| Run log | Step 6 logs one line, `AAP Gateway to Keycloak: verification on` or `off (...)`, and a warning when it is off. |
| Ansible to AAP | A separate connection. The runner passes `controller_validate_certs=false`, so Ansible does not verify the AAP certificate in this runner. That is unchanged and is not the Keycloak setting. |

Nothing in this list changes a saved value. The warnings are visible so a configuration that is skipping verification without anyone having chosen it can be found.

#### Moving Keycloak TLS to verification
Do this in order. Each step can be stopped and undone.

1. **Find where you are.** Open Configure AAP, Authentication, Keycloak. If the box says skip, or Step 5 shows `keycloak-gateway-tls-off`, the gateway is not verifying today.
2. **Get the Keycloak ingress CA certificate** (the public PEM that signed the Keycloak route's certificate). Do not use the client secret or the realm public key: they are different things.
3. **Make the AAP platform trust that CA.** Use the AAP platform's own documented way to add a trusted CA certificate for the Gateway (see the Red Hat Ansible Automation Platform documentation for your version and install method). Preflight cannot do this or see whether it was done.
4. **Prove Keycloak is reachable with verification.** Run **Discover configuration** with **Verify with the Keycloak CA certificate below**. This proves Preflight trusts Keycloak. It does not prove the gateway does (step 3 does that, and step 7 tests it).
5. **Check in AAP** to see the current authenticator and its **TLS verification** setting.
6. **Clear the skip box.** Review and apply with Configure AAP. Step 5 should no longer show `keycloak-gateway-tls-off`. Step 6 logs `verification on`.
7. **Test a real sign-in** through Keycloak from the AAP login page. If it fails with a certificate error, the gateway does not trust the CA yet. Tick the skip box again, apply, and go back to step 3. That is the rollback, and it needs no other change.
8. **Check in AAP** again. **Applied** means every setting AAP returned matches. The client secret is still shown as not confirmed.

Saved configurations are never rewritten by this procedure. Only the box you change is.

A verified discovery does not prove the gateway trusts Keycloak. Preflight cannot see inside the gateway.

### Apply it
Use **Review and apply with Configure AAP** (or **Next**). This is the existing focused Configure AAP run: Step 5 shows the plan, Step 6 runs it, and it applies Gateway authentication without the rest of Bootstrap. It applies every enabled authentication method (Keycloak, LDAP, SAML) together, because Gateway authentication is one operation. The review and token rules are the same as for any focused run. After the run, Step 6 reports what the authentication tasks did: `failed` (naming the Ansible task), `not-reached` (the play failed earlier), `skipped` (Ansible succeeded but said "No gateway_authenticators configured", so nothing was written), `ran`, or `unconfirmed` (the log has no sign either way). A clean exit is never reported as applied. **Check in AAP** to confirm.

#### What Check in AAP can say
It reads one URL (`/api/gateway/v1/authenticators/?slug=...`) and never writes.

| Answer | Meaning | Status |
|---|---|---|
| Matches | AAP has an authenticator with this slug and every setting it returned matches. | **Applied** |
| Differs | AAP has this slug with different settings. Names them, never their values. | **Needs attention** |
| Not found | AAP has no authenticator with this slug. | **Ready to apply** |
| Not all settings returned | AAP returned the authenticator but left out or masked a setting that would have to be compared. | **Ready to apply**, applied status unknown |
| Credentials rejected (401) | The token or password was refused. | **Ready to apply**, applied status unknown |
| No permission (403) | This account may not read authenticators. | **Ready to apply**, applied status unknown |
| API not available (404) | This AAP has no Gateway authenticators API. | **Ready to apply**, applied status unknown |
| Could not be reached | No HTTP answer: network, timeout, or an AAP certificate Preflight does not trust. | **Ready to apply**, applied status unknown |

AAP never returns the client secret, so **the client secret is always shown as not confirmed**, including when the status is **Applied**.

### Operator settings
Discovery refuses ports and addresses the operator has not allowed. It never contacts this host (loopback), link-local or cloud metadata addresses.

| Environment variable | Default | Meaning |
|---|---|---|
| `PREFLIGHT_KEYCLOAK_PORTS` | `443,8443` | Ports discovery may use. |
| `PREFLIGHT_KEYCLOAK_ALLOWED_HOSTS` | (any host) | Comma list of allowed host names. A leading dot allows a domain, for example `.apps.example.com`. |
| `PREFLIGHT_KEYCLOAK_ALLOW_LOOPBACK` | off | Set to `1` only for tests against a local Keycloak. |

### Troubleshooting
See [Troubleshooting](troubleshooting.md#common-failures) and the knowledge entry for Keycloak discovery.
