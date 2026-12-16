---
id: tls-002
component: AAP Controller project sync / Galaxy TLS
status: resolved
keywords: TLS-002, GALAXY_IGNORE_CERTS, Ignore Ansible Galaxy SSL Certificate Verification, Ignore Galaxy/Hub TLS certificate verification, ansible-galaxy SSL, Galaxy certificate error, Automation Hub certificate, CERTIFICATE_VERIFY_FAILED, collection install failed, Galaxy API versions, Private Automation Hub SSL, Project sync collection failure, collections/requirements.yml, Galaxy dependency resolution, ignore_galaxy_cert, Failed to connect to Galaxy server, Failed to get available versions from Galaxy server, Error when finding available api versions, self-signed certificate in certificate chain, ansible.cfg ignore_certs
---

# TLS-002 — AAP project synchronization fails downloading Galaxy collections

## Problem

AAP Controller successfully accesses the Git repository but fails during project synchronization when installing collections from Private Automation Hub or another configured Galaxy repository.

This commonly happens when Automation Hub uses an internal or self-signed certificate.

## Symptoms

- `SSL: CERTIFICATE_VERIFY_FAILED`
- `certificate verify failed: self-signed certificate in certificate chain`
- `Failed to connect to Galaxy server`
- `Failed to get available versions from Galaxy server`
- `ansible-galaxy collection install failed`
- `ERROR! Error when finding available api versions`
- Git checkout succeeded; failure occurs during collection installation
- Example Hub endpoints (hostnames vary):

```text
https://aap.example.com/api/galaxy/content/published/api/
https://aap.example.com/api/galaxy/content/validated/api/
https://aap.example.com/api/galaxy/content/community/api/
https://aap.example.com/api/galaxy/content/rh-certified/api/
```

## Error text

```text
SSL: CERTIFICATE_VERIFY_FAILED
certificate verify failed: self-signed certificate in certificate chain
Failed to connect to Galaxy server
Failed to get available versions from Galaxy server
ansible-galaxy collection install failed
ERROR! Error when finding available api versions
```

## Root cause

The `ansible-galaxy` process that resolves collection dependencies does not trust the certificate authority used by the configured Automation Hub or Galaxy server.

This is **independent** of:

- Preflight API TLS verification (`aap.skip_tls_verify`)
- Git TLS verification (Preflight or Contoller — TLS-001)
- Skopeo registry TLS verification
- OpenShift container registry trust (TLS-003)

A successful collection publication from Preflight does **not** prove Contoller can download those collections.

See also [Independent TLS verification layers](tls-layers.md).

## Affected environments

- Private Automation Hub with internal or self-signed certificates
- Disconnected labs that publish collections to Hub and sync Contoller projects with `collections/requirements.yml`
- Contoller project updates that run `ansible-galaxy collection install`

## Discovery

1. Navigate to **AAP → Projects** and open the failed project synchronization output.
2. Confirm the Git checkout succeeded.
3. Look for errors during collection installation (not `git ls-remote`).
4. Confirm the project's `collections/requirements.yml` exists.
5. Verify the organization's Galaxy credentials reference the correct repositories.
6. Identify the specific Galaxy endpoint producing the certificate error.

```text
# Distinguish Git TLS failure (TLS-001) from Galaxy TLS (this entry)
# Git failure: git ls-remote / SSL certificate problem during clone
# Galaxy failure: ansible-galaxy / CERTIFICATE_VERIFY_FAILED / Galaxy API versions
```

## Resolution

### Recommended secure resolution

Install the internal CA certificate chain using the supported AAP certificate trust configuration for your deployment type and version.

Ensure the certificate is trusted by the project synchronization environment that runs `ansible-galaxy`.

### Alternative resolution — DEV and disconnected labs

**Prefer CA trust.** Ignoring Galaxy SSL weakens protection against untrusted Galaxy endpoints.

**Option A — Contoller UI (lab):**

1. Navigate to **AAP → Settings → Automation Execution → Jobs**.
2. Enable **Ignore Ansible Galaxy SSL Certificate Verification**.

Corresponding Contoller setting:

```json
{
  "GALAXY_IGNORE_CERTS": true
}
```

**Option B — Preflight:**

1. Open **Configure AAP → Galaxy** (credentials / Hub settings).
2. Enable **Ignore Galaxy/Hub TLS certificate verification (Controller jobs + project ansible.cfg)** (`aap.ignore_galaxy_cert`).
3. Off (default): Contoller project collection installs and generated `ansible.cfg` verify Hub/Galaxy TLS (`GALAXY_IGNORE_CERTS=false`).
4. On: sets `ansible_dispatch_ignore_galaxy_cert` so bootstrap can patch Contoller jobs settings and write `[galaxy] ignore_certs = True` in the playbook repo. Use for lab Hubs with self-signed certificates.

Do **not** confuse this with `GIT_SSL_NO_VERIFY` (TLS-001) or OpenShift `insecureRegistries` (TLS-003).

## Related issue — Missing collection dependencies (not TLS)

If certificate verification succeeds but the project then fails with:

```text
Failed to resolve the requested dependencies map
```

or requirements such as:

```text
middleware_automation.keycloak:>=2.0.0
```

this is a **dependency availability / cache** problem, not a TLS problem.

Check that required collection versions and transitive dependencies are published to repositories reachable through the organization's Galaxy credentials.

For ADO:

- Use the authoritative resolved dependency manifest
- Use Preflight **Check installed collections** on the Hub tab
- See [AAP Galaxy API cache keeps a stale collection dependency](aap-galaxy-api-cache-stale.md)

Do **not** recommend disabling dependency resolution to work around missing collections.

## Preflight configuration

| Setting | UI location | Field | Effect |
|---------|-------------|-------|--------|
| Ignore Galaxy/Hub TLS certificate verification | Configure AAP → Galaxy | `aap.ignore_galaxy_cert` | Contoller jobs + project `ansible.cfg` Galaxy cert ignore (lab) |
| Skip TLS for AAP API | Configure AAP → General | `aap.skip_tls_verify` | Contoller API from Preflight only — does not fix Galaxy download TLS |
| Check installed collections | Configure AAP → Hub → Collections | read-only inventory | Confirms what Hub already has; does not change TLS |

## Verification

1. Save the Contoller / Preflight setting.
2. Synchronize the affected project again.
3. Confirm `ansible-galaxy` can access the configured Hub repositories.
4. Confirm collection installation and dependency resolution complete.
5. Confirm overall project synchronization succeeds.

## Security considerations

Ignoring Galaxy SSL certificate verification weakens protection against untrusted or impersonated Galaxy endpoints. Prefer trusted CA configuration for production and regulated environments.

The ADO Assistant does **not** apply Contoller security configuration changes.

## Simpler

Git sync worked, but collection install failed because Contoller does not trust the Hub certificate. Trust the Hub CA, or (lab only) enable Ignore Galaxy SSL / Preflight `ignore_galaxy_cert`. That is not the same as Git TLS bypass.

## Related

- [Independent TLS verification layers](tls-layers.md)
- [TLS-001 — Controller Git project sync](git-tls.md)
- [AAP Galaxy API cache stale](aap-galaxy-api-cache-stale.md)
