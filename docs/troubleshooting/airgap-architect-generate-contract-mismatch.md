---
id: airgap-architect-generate-contract-mismatch
component: ado-preflight-redesign Install OpenShift Airgap mapping (legacy Map for Airgap Architect)
status: proposed
keywords: Airgap Architect, /api/generate, AIRGAP_ARCHITECT_URL, imageset-config.yaml, install-config, contract mismatch, AG1 discover, legacy handoff
---

# Legacy Map for Airgap Architect /api/generate does not match Architect’s documented generate API

## Problem

Preflight’s **Map for Airgap Architect** still calls `POST {AIRGAP_ARCHITECT_URL}/api/generate` with a credential-free wizard `{ state }` and expects companion files such as `imageset-config.yaml` / `FIELD_MANUAL.md`.

Documented Airgap Architect (backend API base, typically separate from the Architect frontend URL) describes `POST /api/generate` as producing **install-config.yaml / agent-config.yaml from Architect Install state**, not as an imageset handoff from Preflight form state.

## Symptoms

- Map succeeds in **local** mode when `AIRGAP_ARCHITECT_URL` is unset (Preflight imageset builder).
- Map in **remote** mode soft-fails or returns an empty/unusable companion proposal even though Architect is healthy.
- AG1 **Test Connection** (health / ready / build-info) succeeds while Map still cannot enrich installer pieces from `/api/generate`.

## Error text

Typical warnings (wording may vary):

```text
Airgap companion generate returned HTTP …
Local installer pieces still available.
AIRGAP_ARCHITECT_URL unset — using local imageset stub + field manual.
```

## Root cause

Contract drift between Preflight’s historical companion assumption and Architect’s documented generate API. Backend port/host for API calls is also independent of the Architect **frontend** URL operators open in a browser.

## Resolution

**Do not extend or depend on legacy `/api/generate` for AG1.**

1. Use AG1 **Connect/Discover** (`GET /api/airgap-architect/config`, `POST /api/airgap-architect/discover`) for reachability, readiness, and version only.
2. Keep the **local imageset** path (`src/imagesetBuilder.mjs`) as the authoritative Preflight imageset when Map runs.
3. Treat any legacy remote generate result as a non-authoritative proposal at most — never as verified mirroring or installation readiness.
4. AG2+ will inform Architect via mirroring profile APIs; AG3 will consume install-usable artifacts once that export contract is confirmed with Architect maintainers.

## Discovery commands

```bash
# AG1 discovery only (no generate, no mirror run)
curl -s http://127.0.0.1:<preflight>/api/airgap-architect/config | jq .
curl -s -X POST http://127.0.0.1:<preflight>/api/airgap-architect/discover | jq '{status,statusLabel,version,backendOrigin,uiOrigin,installationReady,mirroringVerified}'
```

## Verification

- Discover reports Connected and ready (or a clear failure) without calling `/api/mirroring/**` or `/api/generate`.
- Map without `AIRGAP_ARCHITECT_URL` still returns a Preflight-authored imageset.
- ISO/PXE readiness does not flip solely because Discover succeeded.

## Simpler

Architect health is not the same as a working imageset handoff. Until AG2/AG3, trust Preflight’s local imageset and your existing mirror mappings; use Discover only to confirm Preflight can reach Architect’s **backend** API.
