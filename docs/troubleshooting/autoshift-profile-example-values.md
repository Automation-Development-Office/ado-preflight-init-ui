---
id: autoshift-profile-example-values
component: ado-preflight-redesign Install OpenShift (AutoShift profile and ClusterSet)
status: source-fixed
keywords: AutoShift, managed-disconnected, profile, ClusterSet, site1, registry.site1.example.com, site1-mirror-ca, example values for another site, Profile example values, openshift-version 4.22.18, releaseSignatures, inherited values, Review & Validate blocked
---

# AutoShift cluster would inherit example values for another site

## Problem

AutoShift merges a cluster's values, then its ClusterSet's, then the global defaults. The first one that sets a key wins. A key the generated cluster file does not set therefore comes from the shipped profile. The `managed-disconnected` profile ships example values for a site called site1, and the `managed` and `sbx` profiles ship `openshift-version: '4.22.18'`.

## Symptoms

- Review & Validate or **Generate AutoShift values** stops with `Profile example values`.
- The generated README or the "Not carried over" list names `profile values this cluster inherits`.
- Before this fix: the default ClusterSet `managed` was paired with profile `managed-disconnected`, so the cluster inherited nothing from the profile you chose, and the warning `ClusterSet "managed" is not defined by the "managed-disconnected" profile` appeared.

## Error text

```text
The "managed-disconnected" profile ships example values for another site (site1) that this cluster would inherit because its ClusterSet is "managed-disconnected" and the generated values do not set them: <list>. Choose the "custom" profile and supply your own values, or copy the profile into your values repository, replace those values, and tick "I replaced or reviewed the profile's example values".
```

## Root cause

1. A profile file defines one clusterset with the profile's name, and a cluster inherits it only when its ClusterSet names it. Choosing a profile did not change the ClusterSet.
2. The `managed-disconnected` profile carries a mirror host, a CA ConfigMap, image mirror mappings, an operator catalog, placeholder release signatures and version labels for site1. Preflight never writes catalogs, tag mirrors or release signatures, so a cluster in that ClusterSet always inherits them.

## Resolution

Fixed in `ado-preflight-redesign` (source). Choosing a profile now sets the ClusterSet to the same name unless you typed a ClusterSet yourself; clearing the field hands it back to the profile. Saved values are not rewritten.

When the cluster would inherit site infrastructure, Step 5 and generation block. Pick one:

1. Choose the `custom` profile and put your own clusterset values in your values repository.
2. Copy the profile file into your values repository, replace the site1 values, and tick **I replaced or reviewed the profile's example values**. The block becomes a warning. Preflight cannot check what you did.
3. Set a different ClusterSet that no shipped profile defines.

For the version label, set `openshift-version` in the cluster labels, or review the profile before turning on `openshift-upgrade`. Preflight does not edit the upstream profile or chart.

## Discovery

```bash
# What the profile sets that a cluster would inherit (read your own AutoShift checkout)
rg -n "site1|openshift-version|releaseSignatures|catalogs|tagMirrors" autoshift/values/clustersets/managed-disconnected.yaml
# Render the generated values with the pinned chart (no cluster contact)
npm run check:autoshift-render
```

## Verification

Choose `managed-disconnected`: the ClusterSet field shows `managed-disconnected` and says it follows the profile. With Disconnected on and nothing replaced, Review & Validate lists `Profile example values`. After ticking the box it is a warning. `node --test tests/autoshift-profile-defaults.test.mjs` passes.

## Simpler

The shipped disconnected profile is written for someone else's site. If your cluster joins that group without its own values for the same settings, AutoShift fills them in from the example. Preflight now stops you until you have replaced them or said you did.
