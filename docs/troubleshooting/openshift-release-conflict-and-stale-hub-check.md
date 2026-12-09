---
id: openshift-release-conflict-and-stale-hub-check
component: ado-preflight-redesign Install OpenShift (AutoShift release, Check hub results, Option C node limits)
status: source-fixed
keywords: OpenShift release conflict, release selector says, earlier Option C setting, Keep selector value, Use saved value, openshift_patch_version, AutoShift needs an exact release, minor version, Check hub result is stale, hub check stale, not used, Check hub again, Hub API connectivity, not read permission denied, Compatibility with this method, bonded interfaces Option C, mixed DHCP static Option C, AutoShift-managed provisioning node settings
---

# Install OpenShift: release conflict, a stale Check hub result, or Option C node limits

## Problem

On Install OpenShift with an AutoShift method you see one of three things and want to know what to do:

1. The Option C panel says the release selector and an earlier Option C setting disagree, or that AutoShift needs an exact release.
2. A **Check hub** result says it is stale and shows no findings.
3. The Option C panel lists nodes it cannot carry (bonds, mixed DHCP and static addressing), and Review is blocked.

## Symptoms

- "The release selector says 4.20 but an earlier Option C setting says 4.21.1 (a different minor version). Choose which one to keep. Neither was changed." with the buttons **Keep selector value** and **Use saved value**.
- "AutoShift provisioning needs an exact release (major.minor.patch). The release selector holds 5.0, which is a minor version. Pick a patch release in Cluster details. Preflight does not choose one for you."
- "Release saved in an earlier Option C field", with **Use it in the selector**.
- "The hub URL changed since the last check, so those results are out of date and are not used. Press Check hub to read the hub again." The hub findings are not shown.
- "Hub API connectivity: reachable" next to "Compatibility with this method: Not verified".
- "ACM: not read (permission denied, which does not mean it is missing)".
- "Bonded NICs" or "Mixed DHCP and static addressing" with the node names under AutoShift-managed provisioning.

## Error text

```text
OpenShift release conflict: The release selector says 4.20 but an earlier Option C setting says 4.21.1 (a different minor version). Choose which one to keep. Neither was changed.
OpenShift version (x.y.z): AutoShift provisioning needs an exact release (major.minor.patch). The release selector holds 5.0, which is a minor version. Pick a patch release in Cluster details. Preflight does not choose one for you.
Node inventory (AutoShift): Bonded NICs on node-a, node-b: AutoShift cluster install has no bond field, so a bond cannot be described. Turn bonding off for AutoShift provisioning, or add the bond to your values file by hand. The node settings are kept as they are.
```

## Root cause

- **Release.** Option C used to carry its own patch field in addition to the release selector. The selector is now the one source, and AutoShift's `openshiftVersion` is derived from it. A profile or import saved earlier may still carry `autoshift.openshift_patch_version`. If it names a release that disagrees with the selector, Preflight cannot know which one you meant, so it keeps both, chooses neither and blocks Review. A selector that holds only a minor cannot give an exact release, and Preflight does not choose a patch for you. An imported file with no selector release starts the selector at the form default (4.18), so an earlier Option C release of another minor shows as a conflict.
- **Stale hub check.** A Check hub result belongs to the hub URL, credential, TLS setting and GitOps namespace it was read with. You changed one, so the hub it describes may not be the hub you now point at. The result is dropped and stays dropped if you put the old value back, because the hub may have changed in between.
- **Connectivity is not compatibility.** A reachable hub with a valid token says nothing about whether ACM, the multicluster engine, OpenShift GitOps or AutoShift support the release you are installing. The compatibility line is derived from the releases that were read and what Preflight has on record, and stays Not verified where no source says either way.
- **Not read.** The token was denied reading that resource, or the API did not answer. That is not the same as the operator being missing.
- **Node limits.** The AutoShift provisioning schema Preflight pins has no bond field and describes one interface layout, one gateway and one addressing mode for the whole cluster. Bonded interfaces and a mix of DHCP and static nodes cannot be written into it without flattening the bond or changing the addressing, and Preflight will not do that.

## Resolution

1. **Conflict.** Choose **Keep selector value** (keeps the selector release and clears the earlier Option C value) or **Use saved value** (makes the earlier value the selector release and clears the duplicate). To avoid the conflict, pick the release in the selector yourself: that replaces an earlier Option C value and says so.
2. **Minor only.** Pick a patch release (for example `5.0.3`) in the release selector in Cluster details, or type an exact release.
3. **Earlier Option C release in use.** Press **Use it in the selector** so the selector is the one source.
4. **Stale check.** Press **Check hub** again with the connection you want to use.
5. **Not verified / not read.** Nothing to fix. Open **Evidence and limits** under OpenShift version for the reason. If the token was denied, give it read access to the named resource, or accept that the line stays unread.
6. **Node limits.** Change the nodes yourself, or choose Agent-Based Installer or Agent-Based Installer + AutoShift, which accept them. Preflight keeps your nodes as they are when you switch methods.

## Discovery commands

```bash
# What the hub check reads. Read only, no Secret is requested. Use your own hub URL and token.
curl -s -X POST http://127.0.0.1:8099/api/openshift/hub-discovery \
  -H 'Content-Type: application/json' \
  -d '{"api_host":"https://api.hub.example.com:6443","token":"<token>","target_cluster":"site1"}' \
  | python3 -c "import json,sys; f=json.load(sys.stdin)['findings']; print({k:(v.get('state') or v.get('status')) for k,v in f.items() if isinstance(v,dict)})"
```

## Verification

Source level only. With a selector of `4.20` and an earlier Option C value of `4.21.1`, the Option C panel shows the conflict and both buttons, Review blocks, and the generated values file is unchanged until a button is pressed. After **Keep selector value** the conflict is gone and the earlier value is cleared. After a Check hub, changing the hub host shows "not used" and no findings; restoring the host does not bring them back. Runtime verification on a rebuilt container was **not** done.

## Simpler

There is one place to choose the OpenShift release. If an older setting disagrees, Preflight asks you which one you meant instead of guessing. A hub check is only good for the hub and login it used, so change either and it asks you to check again.
