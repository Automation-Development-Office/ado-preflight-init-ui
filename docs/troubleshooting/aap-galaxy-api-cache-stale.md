---
id: aap-galaxy-api-cache-stale
component: aap
status: resolved
keywords: galaxy cache, ansible-galaxy, galaxy_cache, api.json, Failed to resolve the requested dependencies map, Could not satisfy the following requirements, middleware_automation.keycloak, stale dependency, republish same version, Private Automation Hub, validated, project sync, infra.automation_development_office
---

# AAP Galaxy API cache keeps a stale collection dependency

## Problem

AAP project synchronization can fail with an outdated Ansible collection dependency even after the collection has been corrected, rebuilt, and republished to Automation Hub.

Example:

```text
ERROR! Failed to resolve the requested dependencies map.
Could not satisfy the following requirements:
middleware_automation.keycloak:>=2.0.0
(dependency of infra.automation_development_office:2.1.2)
```

Observed with `infra.automation_development_office` `2.1.2` on AAP 2.6 (OpenShift), sourced from Private Automation Hub validated content. The corrected Hub artifact and version-detail API no longer listed the Keycloak dependency, but the execution environment still used cached Galaxy API metadata.

## Symptoms

- Failed to resolve the requested dependencies map
- Could not satisfy the following requirements
- middleware_automation.keycloak dependency of infra.automation_development_office
- Project sync still fails after republishing the same collection version to Hub
- Clearing Contoller project collection cache does not fix the Galaxy API cache

## Root cause

`ansible-galaxy` keeps a local API response cache:

```text
~/.ansible/galaxy_cache/api.json
```

That cache stores collection metadata from Galaxy / Automation Hub (versions, manifests, dependencies). After a same-version republish, previously cached dependency metadata can still be used. Contoller project collection cache cleanup is a different store and does not replace clearing the Galaxy API cache.

## Resolution

1. Confirm Automation Hub’s version-detail API for the published collection no longer lists the stale dependency.
2. In the execution environment (or host) that runs `ansible-galaxy` during project sync, remove the Galaxy API cache, for example delete `~/.ansible/galaxy_cache/api.json` or the `~/.ansible/galaxy_cache/` directory used by that EE.
3. Re-run the Contoller project sync (or the job that pulls collection requirements).
4. Do not treat “clear project collection cache” as sufficient for this failure mode.

## Simpler

Hub already has the fixed collection, but the EE still remembers the old dependency list in `~/.ansible/galaxy_cache/api.json`. Delete that Galaxy API cache where project sync runs, then sync again.

## Discovery

Match the sync error text to `Failed to resolve the requested dependencies map` and a dependency that Hub no longer declares for that version. Confirm the Hub artifact / version API is already correct. If the EE still resolves the old dependency, inspect `~/.ansible/galaxy_cache/api.json` for the stale requirement (for example `"middleware_automation.keycloak": ">=2.0.0"`).

## Verification

After clearing the Galaxy API cache in the sync EE, project sync completes without requesting the removed dependency. This entry documents that procedure from a confirmed lab case; it does not claim every cluster has already been cleared.

Status resolved: this is the documented operational procedure for stale Galaxy API metadata after a same-version Hub republish.

## Sources

- Observed AAP 2.6 / OpenShift project sync failure against Private Automation Hub validated `infra.automation_development_office:2.1.2`
- Ansible Galaxy local cache path `~/.ansible/galaxy_cache/api.json`
