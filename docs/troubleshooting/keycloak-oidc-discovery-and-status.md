---
id: keycloak-oidc-discovery-and-status
component: Keycloak OIDC discovery
status: source-fixed
keywords: Keycloak OIDC, Discover configuration, discovery, well-known, openid-configuration, JWKS, realm public key, PUBLIC_KEY, client secret, groups claim, Configured locally, Ready to apply, Applied, Needs attention, Check in AAP, certificate, self signed, CA certificate, skip TLS verify, VERIFY_SSL, ambiguous key, key rotation, access denied, manage-clients, not an allowed discovery destination, inherited from RHBK, Also read the client secret, Configure AAP Authentication, Workflow Progress
---

# Keycloak OIDC: discovery results and status in Configure AAP

## Problem

Filling in the Keycloak OIDC authenticator by hand meant copying the authorization URL, token URL and realm public key out of Keycloak, and the old Fetch button read the realm page from any address the browser named. The page also described a retired "Standalone AAP run" checkbox and told you to keep Skip TLS verify checked.

## Symptoms

- Keycloak OIDC discovery fails with a certificate error.
- **Discover configuration** reports Failed with "Preflight does not trust the Keycloak certificate".
- Keycloak OIDC status never shows Applied.
- Keycloak discovery says not an allowed discovery destination.
- Keycloak Realm public key row says Choose one.
- The Realm public key row says **Choose one**, or **Unverified**.
- Client ID, Client secret or Groups claim say **Not checked**, **Not discovered** or **Access denied**.
- The status line says **Configured locally**, **Ready to apply** or **Needs attention** and never **Applied**.
- "That address is not an allowed discovery destination."
- Check in AAP says **Applied status unknown** (credentials rejected, no permission, API not available, could not be reached, or not all settings returned).
- Step 5 shows a warning `keycloak-gateway-tls-off` although nobody chose to skip verification.
- A focused run finished with exit code 0 and Step 6 says Gateway authentication was **skipped**.
- After a run, sign-in through Keycloak fails with a certificate error although discovery worked.

## Error text

```text
Preflight does not trust the Keycloak certificate. Provide the Keycloak CA certificate, or (lab only) skip verification for this check.
Keycloak answered that this was not found. Check the URL and the realm name.
That address is not an allowed discovery destination.
Port 9000 is not an allowed Keycloak port (443, 8443).
Keycloak refused: the account is not allowed to read this.
This account cannot read client secrets. Reading a secret needs the manage-clients role. Enter the secret yourself.
The realm publishes no RSA RS256 signing key. AAP needs one.
2 RS256 signing keys exist and the realm page did not say which is active. Choose one.
AAP has an authenticator with this slug that differs: Realm public key.
AAP rejected the credentials (HTTP 401).
AAP refused this account permission to read authenticators (HTTP 403).
The saved Keycloak configuration has no TLS verification setting, and the collection reads that as "do not verify".
Gateway authentication was requested, but Ansible skipped it ("No gateway_authenticators configured").
```

## Root cause

These are expected answers, not defects. Each one names a real condition:

1. **Certificate.** Discovery runs from the Preflight server. It verifies Keycloak's certificate by default, and a lab ingress certificate is usually signed by a CA the server does not trust.
2. **Not found.** The realm name or URL is wrong. A legacy Keycloak serves realms under `/auth`.
3. **Destination.** Discovery connects only to https hosts on the ports the operator allows (`PREFLIGHT_KEYCLOAK_PORTS`, default 443 and 8443), optionally only to `PREFLIGHT_KEYCLOAK_ALLOWED_HOSTS`. It never connects to this host, link-local or cloud metadata addresses.
4. **Several keys.** During key rotation a realm publishes more than one RS256 signing key and AAP holds one. If the realm page does not name the active key, Preflight does not guess.
5. **Client ID, secret, groups claim.** None of them is public. They need administrator discovery. The secret also needs the `manage-clients` role and must be asked for.
6. **Never Applied.** Applied means AAP confirmed it. Only **Check in AAP** can produce it, and only when AAP was read and returned every setting that is compared. A refused credential, a missing permission, an unavailable API, an unreachable AAP or a masked setting leaves the status at Ready to apply with "Applied status unknown" and the reason. The client secret is never confirmed.
7. **Gateway TLS.** Discovery TLS (Preflight to Keycloak) and the gateway setting (AAP Gateway to Keycloak, `VERIFY_SSL`) are separate. A verified discovery does not prove the gateway trusts Keycloak. The collection reads `verify_ssl` as "is not `true`", so a saved configuration without the value skips verification. Preflight shows that in Review and the run log, and keeps the saved value.
8. **Skipped run.** Gateway authentication is a few tasks in the one Bootstrap play. If Ansible skips them the exit code is still 0. Step 6 reads the log and says so.

## Resolution

Fixed in `ado-preflight-redesign` (source): `src/keycloakDiscovery.mjs`, `src/keycloakTransport.mjs`, `src/keycloakDiscoveryReview.mjs`, `src/keycloakAuthStatus.mjs`, `src/KeycloakDiscoveryPanel.jsx` and `server.js`.

- Certificate: choose **Verify with the Keycloak CA certificate below** and paste the CA (public PEM). Use **Skip verification** only on a lab you control.
- Several keys: choose one in the row, or discover again after the realm page names the active key.
- Groups claim, client list: when the discovery URL matches the configured RHBK host, Preflight reuses the RHBK administrator credentials and shows that source. For a different Keycloak host, inherited credentials are not sent; enter credentials for that instance. Tick **Also read the client secret** only if you want the secret (`manage-clients`). Reading does not rotate it. If the secret was not requested, the Client secret row says how to request it.
- Gateway certificate: follow "Moving Keycloak TLS to verification" in the Configure AAP guide (trust the Keycloak ingress CA in the AAP platform first, then clear **Skip TLS verification for AAP Gateway → Keycloak**, then test a sign-in; ticking the box again is the rollback).
- Applied status unknown: fix the named cause (credentials, an account that may read authenticators, the AAP address and certificate), then **Check in AAP** again.
- Applied: use **Review and apply with Configure AAP**, then **Check in AAP**.

Preflight does not create or change a Keycloak client, group or mapper, does not rotate a secret, and does not change AAP while discovering or checking. Administrator credentials are used for one request and are cleared from the page when the answer arrives.

## Discovery

```bash
# What Keycloak publishes (no credentials). Compare with the table in Preflight.
curl -s https://KEYCLOAK/realms/REALM/.well-known/openid-configuration | python3 -m json.tool | head -20
# The key set. Look for kty RSA, use sig, alg RS256.
curl -s https://KEYCLOAK/realms/REALM/protocol/openid-connect/certs | python3 -m json.tool | head -40
# The regression tests
node --test tests/keycloak-discovery.test.mjs tests/keycloak-transport.test.mjs tests/keycloak-auth-status.test.mjs tests/keycloak-discovery-endpoint.test.mjs tests/keycloak-gateway-execution.test.mjs tests/keycloak-focused-run.test.mjs
```

## Verification

Discover configuration shows the authorization URL, token URL and realm public key as **Discovered**. The status line reads **Ready to apply** when every required value is present. After the focused Configure AAP run, **Check in AAP** turns it to **Applied**. A client secret is never shown as confirmed, because AAP does not return it.

## Simpler

Type the Keycloak address and the realm. Preflight reads the public settings and shows them. You tick what to keep. Applied appears only after AAP itself says so.
