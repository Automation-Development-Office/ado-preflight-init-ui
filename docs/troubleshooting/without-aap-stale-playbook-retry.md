---
id: without-aap-stale-playbook-retry
component: ado-preflight-redesign Without AAP playbook retry
status: source-fixed
keywords: without aap retry, Run Selected Playbooks Again, previously generated configuration, configuration changed since this run, stale playbook retry, TLS checkbox changed after failed execution, OpenShift token replaced, generated vault, missing current configuration
---

# Without AAP retry ran previously generated configuration

Focused OpenShift OAuth must execute the configured Keycloak connection. HTTP 401 during CA discovery is an expired or invalid OpenShift token, not a missing certificate. HTTP 403 is insufficient permission. TLS verification is never turned off automatically.

## Problem

After a failed Without AAP playbook run, changing TLS, realm, or OpenShift credentials left **Run Selected Playbooks Again** authorized. Retry reused the earlier generated vars and Vault.

## Symptoms

- TLS checkbox saved as unchecked, retry still executed the previous `ocp_rhbk_verify_ssl: true` artifacts.
- OAuth realm `rhdev` configured in Preflight, retry still used generated files from the earlier run.
- A newly saved OpenShift token did not reach the Vault used by retry.

## Error text

The later job often failed as a TLS or Keycloak error because it still used the old generated values.

## Root cause

The execution digest ignored TLS, realm, and secret values. Historical results stayed visible, and the retry path treated those results as authorization to run the old artifacts.

## Resolution

1. Review and regenerate after any committed configuration change. The existing primary button returns to review and generation. There is no extra Run button.
2. Unchanged configuration may still retry the generated playbooks.
3. The server rejects playbook preview and run when the current configuration does not match the last generation identity.

## Discovery

```text
# Server: POST /api/components/run without the current preflight, or with a
# changed token / TLS / realm, returns 409 Configuration has changed
```

## Verification

Same configuration retry stays allowed. A TLS, realm, or token edit requires fresh review and generation. Status `source-fixed` until a runtime retry is recorded.

## Sources

- `src/bootstrapConfigIdentity.mjs`
- `server.js` `/api/components/run`
