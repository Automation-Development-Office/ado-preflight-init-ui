---
id: openshift-method-compatibility-not-verified
component: ado-preflight-redesign Install OpenShift (release compatibility by installation method)
status: source-fixed
keywords: Compatibility not verified for this release, Not verified, Unsupported, Documented support, Artifact generation validated against documentation, Runtime verified, OpenShift 5.0 AutoShift, ACM managed cluster target, ACM hub platform, MCE hub platform, AutoShift provisioning, Airgap Architect, operator catalog channels, Evidence and limits, hub release not read, method compatibility
---

# Install OpenShift says "Compatibility not verified for this release" for AutoShift or ACM

## Problem

You selected OpenShift 5.0 (the default) with an AutoShift method, and the lines under OpenShift version say "Compatibility not verified for this release" for AutoShift and for ACM managing the cluster. You want to know whether that is an error, and what to do about it.

## Symptoms

- A short block under OpenShift version starts "OpenShift 5.0.3 selected." and lists one line per component the method uses.
- Some lines say "Documented support", the installer line says "Artifact generation validated against documentation", and others say "Compatibility not verified for this release".
- Hub lines say "The hub release has not been read."
- A hub line says "Unsupported (hub 4.19)" and the method section lists it under what is still needed.

## Error text

```text
AutoShift provisioning: Compatibility not verified for this release.
ACM hub platform: Not verified. The hub release has not been read.
AutoShift on the hub: Unsupported (hub 4.19).
```

## Root cause

Not an error. Preflight keeps two separate questions. The first is whether a release exists and whether the Agent-based Installer files were compared with Red Hat documentation. The second is whether AutoShift, ACM, the multicluster engine, OpenShift GitOps and Airgap Architect are documented to work with that release. For OpenShift 5.0 on 2026-12-07:

- ACM and the multicluster engine document 5.0 as a hub platform (Red Hat life cycle data).
- No source read says that ACM manages, or the multicluster engine provisions, a 5.0 target cluster. Hub support is never taken as target support. The ACM support matrix has not been read.
- AutoShift documents a hub on 4.20 or later and names 4.22 as its target. It does not mention 5.0.
- OpenShift GitOps 1.22: Red Hat lists 5.0, the AutoShift documentation lists 4.18 to 4.22. The sources disagree.
- Airgap Architect accepts any release. That is not evidence that it supports one. The operator catalog index and channel names for 5.0 have not been read.

"Not verified" means no source says either way. It does not block planning, previews or generated files. "Unsupported" appears only where a source says so, for example an AutoShift hub older than 4.20.

## Resolution

Nothing to fix for "Not verified". Your selected release is never changed.

1. Choose the method and the release you need. The block is information.
2. Run **Check hub** (AutoShift methods). The hub's own OpenShift, ACM and GitOps releases then replace "The hub release has not been read."
3. Open **Evidence and limits** to see, for each line, the component version, the basis, the source and the date it was read (or "not read").
4. For an "Unsupported" hub line, use a hub the source lists, or choose a different method.
5. To move a line from Not verified to verified, a person records the evidence (a support statement, or a run on a real hub) and one entry in `src/methodCompatibility.mjs` changes. A refreshed release catalog never does that on its own.

## Discovery commands

```bash
# The same answer, offline, from this build (no credential, nothing is changed)
curl -s "http://127.0.0.1:8099/api/openshift-releases/compatibility?method=autoshift&release=5.0.3&hub_openshift=5.0.1" \
  | python3 -c "import json,sys; d=json.load(sys.stdin)['assessment']; [print(c['id'], c['status']) for c in d['components'] if c['applicable']]"
```

## Verification

Selecting the AutoShift-managed method with `5.0.3` shows "AutoShift provisioning: Compatibility not verified for this release." and "ACM managing this cluster: Compatibility not verified for this release." After **Check hub** reads a 5.0 hub, "ACM hub platform: Documented support (hub 5.0)." appears while the cluster lines stay Not verified. Runtime verification on a rebuilt container was **not** done.

## Simpler

Preflight says what it has actually read. If no one has written down that AutoShift works with 5.0, it says "not verified" instead of guessing yes or no.
