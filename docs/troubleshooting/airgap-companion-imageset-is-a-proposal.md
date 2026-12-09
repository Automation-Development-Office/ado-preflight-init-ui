---
id: airgap-companion-imageset-is-a-proposal
component: ado-preflight-redesign Install OpenShift Airgap mapping (Map for Airgap Architect)
status: source-fixed
keywords: Airgap Architect companion, imageset-config.yaml replaced, companionReview, Companion conflict, companion imageset not used, architecture arm64 changed, release changed, catalog conflict, channel conflict, suggested additions merged, map for airgap architect
---

# The companion's imageset replaced the one Preflight built

## Problem

**Map for Airgap Architect** returned the companion's `imageset-config.yaml` as the file. It could name a different release, architecture, catalog or channel than the form, and nothing compared them.

## Symptoms

- The downloaded imageset names a release, architecture or catalog you did not choose.
- The Install OpenShift preview and the Airgap result show different `imageset-config.yaml` text for the same form.

## Error text

```text
Companion conflict (release): The companion chose stable-4.17 4.17.0 to 4.17.999. The form chose stable-4.18 4.18.5 to 4.18.5. The form's release is used.
The companion imageset was not used: The text uses YAML Preflight does not read (flow style, block scalar, anchor or tag).
```

## Root cause

The map endpoint treated the companion as the author of the imageset and copied its text over Preflight's. Preflight owns the form and the one imageset builder.

## Resolution

Fixed in `ado-preflight-redesign` (source). The companion's imageset is a proposal (`src/companionImageset.mjs`). Preflight reads it, compares it with the form, lists each conflict and keeps the form's value, merges only additions that pass checks, and writes the final file with its own builder. The response has `companionReview` and the form lists it. To change what the file holds, change the form (release, architecture, operators) and map again. A suggestion you do not want can be removed by not selecting it on the form; it is merged only when the companion proposes it.

## Discovery commands

```bash
# What the companion proposed, what conflicted and what was merged (no secrets in this block)
curl -s -X POST http://127.0.0.1:<port>/api/airgap-architect/map -H 'Content-Type: application/json' -d @request.json | jq '.companionReview'
# The Install OpenShift preview for the same form
curl -s -X POST 'http://127.0.0.1:<port>/api/openshift-agent/generate?mask=1' -H 'Content-Type: application/json' -d @agent.json | jq -r '.artifacts.imageset'
```

## Verification

With no additions, the map result's `imagesetConfigYaml` equals the preview's `artifacts.imageset` byte for byte. `companionReview.authoritative` is `preflight`. Each conflict has a matching `Companion conflict (...)` warning. Whether the companion's other content (field manual) suits the site is still yours to read; nothing was mirrored or checked against a registry.

## Simpler

The Airgap companion can suggest things to add. Preflight decides what goes in the file, tells you where the companion disagreed with your form, and never lets it change your release or architecture.
