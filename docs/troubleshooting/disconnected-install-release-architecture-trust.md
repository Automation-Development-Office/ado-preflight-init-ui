---
id: disconnected-install-release-architecture-trust
component: ado-preflight-redesign Install OpenShift (release, architecture, mirror, trust, imageset)
status: source-fixed
keywords: Highest release to mirror, openshift_version_max, PLANNING ONLY, minor version no executable imageset, 4.18.999, Decision needed, trust policy automatic Always, PREVIEW NOT VALIDATED, apiVIP apiVIPs, single node platform none, SNO VIPs, architecture amd64 arm64, additionalTrustBundlePolicy, Proxyonly, Always, imageContentSources, imageDigestSources, IDMS ITMS, ImageDigestMirrorSet, ImageTagMirrorSet, imageset-config.yaml, metadata storageConfig skipTLS, minor version range, oc-mirror v2alpha1, TRANSFER.md, manifest.yaml, staging destination
---

# Disconnected install files had the wrong shape for the release

## Problem

The files Preflight generated for the Agent-based Installer did not match what Red Hat documents, and three code paths wrote three different imagesets.

## Symptoms

- `install-config.yaml` has `apiVIP` (singular) next to `ingressVIPs`.
- A single-node cluster is written as `baremetal` with VIPs, and the installer rejects it or ignores the platform.
- `platform:` for compute and control plane is a bare key.
- Every cluster is `amd64`, with no way to choose `arm64`.
- The bundle `imageset-config.yaml` has `metadata`, `storageConfig` and `skipTLS: true`. `oc mirror --v2` reports unknown fields, or TLS verification is off.
- A minor version such as `4.18` became `4.18.0` in one imageset and a range in another.
- The nodes do not trust the mirror registry although a trust bundle was entered.

## Error text

```text
Release 4.17: OpenShift 4.17 is older than the releases Preflight generates installation files for (4.18, 4.19, 4.20, 4.21, 4.22 and 5.0).
CPU architecture "riscv" is not one the installer accepts. Use amd64, arm64, ppc64le, s390x.
additionalTrustBundlePolicy is written as Always so the bundle also reaches the nodes. That is a Preflight choice, not a documented default.
```

## Root cause

1. The install-config writer assumed one shape for every release and architecture.
2. The YAML writer rendered an empty mapping as null.
3. `buildBundleImageSet`, `buildOcMirrorImagesetHint` and the AutoShift renderer were separate generators.
4. The trust policy was fixed at `Proxyonly`, which adds the bundle to the cluster only when a proxy is set.

## Resolution

Fixed in `ado-preflight-redesign` (source). A release and architecture matrix (`src/openshiftReleaseMatrix.mjs`) validates the release, architecture and declared installer version. The install-config writer (`src/installConfigDocument.mjs`) writes `apiVIPs` and `ingressVIPs` for multi-node, `platform: none` for a single node, `{}` for an empty mapping, the chosen architecture and the trust policy. One imageset builder (`src/imagesetBuilder.mjs`) writes oc-mirror v2alpha1 with no `metadata`, `storageConfig` or `skipTLS`, keeps a minor as a range and keeps catalogs, packages and channels.

To get past a bundle written by an older build:

1. Rebuild and restart Preflight with the fix. Open Install OpenShift.
2. Check **OpenShift version**, **CPU architecture** and, for a disconnected install, **Trust bundle policy** and **Install-time mirror key**.
3. Run **Generate and preview**, then **Prepare installation bundle** again. Do not reuse the earlier files or boot media.
4. Mirror with the new `imageset-config.yaml` and apply the ImageDigestMirrorSet and ImageTagMirrorSet files oc-mirror writes. The `post-install/` files are previews.

## O2.1 follow-up: ranges, trust policy and previews

An earlier fix turned a minor version into `X.Y.0` to `X.Y.999`, wrote `additionalTrustBundlePolicy: Always` for every disconnected install with a bundle, and described the IDMS and ITMS files as previews only in the manifest. Those were too confident.

- A minor version (for example `4.18`) no longer produces an imageset. The preview shows a `PLANNING ONLY` file and the message "Enter a full release such as 4.18.5, or set Highest release to mirror to bound a range." For a range, enter the lowest release in **OpenShift version** and the highest in **Highest release to mirror** (same minor version).
- The trust bundle policy is written only when you choose it in **Trust bundle policy**. With a bundle and no choice the readiness list shows **Decision needed** and the installer default applies. A configuration saved before this change loses the automatic `Always`: choose it again if the cluster needs it.
- The `post-install/` files say `PREVIEW, NOT VALIDATED`. The manifest lists the mirror path layout, the preview API version and, if chosen, `imageDigestSources` as unverified.

## Discovery commands

```bash
# Platform and VIP keys in the install-config (no secrets in these keys)
rg -n "apiVIP|ingressVIP|^platform:|none:|architecture:|additionalTrustBundlePolicy|imageContentSources|imageDigestSources" install-config.yaml
# Imageset fields oc-mirror v2alpha1 does not define
rg -n "^metadata:|^storageConfig:|skipTLS" imageset-config.yaml
# Checksums recorded in the bundle manifest
rg -n -A6 "^checksums:" manifest.yaml
```

## Verification

`install-config.yaml` has `apiVIPs` and `ingressVIPs` (or `platform: none: {}` for one node). `imageset-config.yaml` starts with `apiVersion: mirror.openshift.io/v2alpha1` and has no `metadata` or `storageConfig`. The manifest lists the architecture and which compatibility rules are unverified. Registry content, certificate acceptance and the installer are still Not checked: Preflight does not run oc-mirror or read a registry.

## Simpler

Older builds wrote one install file for every case. The new build picks the right shape for the release and the number of nodes, uses one imageset writer, and tells you which rules it could confirm in Red Hat documentation and which are its own choices.
