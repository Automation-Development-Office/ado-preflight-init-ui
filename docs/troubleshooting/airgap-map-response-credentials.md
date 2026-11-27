---
id: airgap-map-response-credentials
component: ado-preflight-redesign Install OpenShift (Map for Airgap Architect, POST /api/airgap-architect/map)
status: source-fixed
keywords: Map for Airgap Architect, /api/airgap-architect/map, airgap handoff, pull secret returned, ssh public key returned, trust bundle returned, architectState, installConfig, install-config.yaml in response, installerPieces, Airgap companion, metadata imageset, v2alpha1, storageConfig, request body is not valid JSON
---

# Airgap mapping response returned installer configuration and credentials

## Problem

The Airgap mapping endpoint is meant to return an oc-mirror ImageSetConfiguration and a field manual. In an older build it also returned everything it was given: the wizard state, `install-config.yaml`, `agent-config.yaml`, and the raw reply of the Airgap Architect companion. A caller that posted a real pull secret got it back, and the same state was sent to the companion.

## Symptoms

- The response of `POST /api/airgap-architect/map` has `architectState`, `installConfig`, `agentConfig`, `additionalManifests` or `remote.body`.
- `installerPieces['install-config.yaml']` holds a `pullSecret`, an `sshKey` or an `additionalTrustBundle`.
- The imageset starts with `metadata:` and `name: ado-preflight-<cluster>` or `name: ado-airgap-<cluster>`.
- A request body that is not valid JSON got an HTML page that quoted a few characters of the body and a stack trace.

## Error text

No error was shown. Current builds list what they withhold and what they changed:

```text
withheld: architectState, installConfig, agentConfig, additionalManifests, installerPieces.install-config.yaml, installerPieces.agent-config.yaml, remote.body
Removed `metadata` from the imageset: oc-mirror v2alpha1 does not define it.
The imageset has top-level field(s) oc-mirror v2alpha1 does not define: storageConfig. oc-mirror v2 takes the destination on the command line. Review before mirroring.
```

## Root cause

1. The handler copied its working objects into the response instead of naming the fields to return.
2. The companion was sent the full wizard state, including the pull secret, SSH public key and trust bundle. It only copies them into an `install-config.yaml` that Preflight then discards.
3. oc-mirror v2alpha1 defines only `apiVersion`, `kind`, `archiveSize` and `mirror`. The Agent-Based hint and the companion wrote `metadata`. The companion also writes `storageConfig`, an oc-mirror v1 field.

## Resolution

Fixed in `ado-preflight-redesign` (source), in `src/airgapMapResponse.mjs` and `server.js`.

- The response is built from named fields only: validity, messages, mode, the imageset, the field manual, the AutoShift content list, a short cluster summary, the companion address reduced to its origin, and the names of the files the companion returned. Installer configuration comes only from `/api/openshift-agent/generate`, which is unchanged.
- Every message and file is scrubbed. A file that still holds a credential is withheld whole. Finally every sensitive value in the request is swept from the response, and the response is refused if one survives.
- The companion receives a state with no pull secret, SSH public key or trust bundle.
- `metadata` is removed from a v2alpha1 imageset. `storageConfig` is reported, not removed.
- A request body that is not valid JSON gets `The request body is not valid JSON.` and nothing from the body.

To check a running Preflight after you rebuild and restart it (never print the values):

1. Press **Map for Airgap Architect**. It still shows the imageset, the AutoShift content list and the field manual.
2. Treat any pull secret or key that an older build returned to a caller or sent to a companion as exposed. Rotate it.

## Discovery

```bash
# Which fields the endpoint returns (names only, from a body without secrets)
curl -s -X POST "$PREFLIGHT/api/airgap-architect/map" -H 'Content-Type: application/json' \
  -d '{"openshift":{"agent_installer":{"cluster_name":"edge-1","openshift_version":"4.20"}}}' | python3 -c 'import json,sys; print(sorted(json.load(sys.stdin)))'
# The regression tests, which post canary credentials straight to the endpoint
node --test tests/airgap-map-endpoint-security.test.mjs
```

## Verification

The key list has no `architectState`, `installConfig` or `agentConfig`, and `withheld` names them. The imageset has no `metadata`. `node --test tests/airgap-map-endpoint-security.test.mjs` passes for the fallback, for a companion, and for a companion that fails or returns credentials.

## Simpler

The mapping used to hand back the whole form, secrets included. It now hands back only the mirror list and the manual. Installer files, which do need your pull secret, still come from the installer page and nowhere else.
