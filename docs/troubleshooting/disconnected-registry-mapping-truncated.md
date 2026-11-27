---
id: disconnected-registry-mapping-truncated
component: ado-preflight-redesign Install OpenShift (Disconnected registry image content sources)
status: source-fixed
keywords: Disconnected registry image content sources, imageContentSources, mirror truncated, registry port dropped, source: mirror, Airgap Architect, imageset empty, no mapping, mirrors, install-config
---

# Disconnected registry mappings lose the port or are dropped

## Problem

The Install OpenShift form says to write one `source: mirror` line per mapping. In an older build the install-config and the Airgap Architect mapping could disagree with what was typed.

## Symptoms

- The generated `install-config.yaml` has `imageContentSources` with a mirror that stops at the host, for example `registry.example.com` instead of `registry.example.com:5000/ocp4/openshift4`.
- The Airgap Architect handoff shows no registry mapping for a line written as `source: mirror`.
- Nodes cannot pull release images from the mirror, or the installer asks for the public registry.

## Error text

No error was shown. The line was accepted and changed silently. Current builds show, per line:

```text
Line 1: "quay.io/a/b" has no mirror. Write it as source: mirror.
Line 1: mirror "https://registry.example.com/x" is not a repository name. Use host[:port]/path with no https:// and no tag or digest.
```

## Root cause

1. Two parsers read the same field. The install-config one split each line at its second colon, which cut a mirror that has a port. The Airgap one only recognised the words `source:` and `mirrors:`, so the documented `source: mirror` line produced nothing.
2. Neither one reported the problem.

## Resolution

Fixed in `ado-preflight-redesign` (source). One parser, `src/imageContentSources.mjs`, serves the install-config, the validator and the Airgap mapping. It accepts `source: mirror`, `- source: X mirrors: Y` and YAML, keeps ports and paths, and reports a source with no mirror or a mirror with `https://`, a tag or a digest, with the line number. Step 5 blocks Continue on these.

To get past an install that already used a truncated mapping:

1. Rebuild and restart Preflight with the fix. Open Install OpenShift.
2. Check the mapping lines. Write each as `source: host[:port]/path`.
3. Generate the install files again. Do not reuse the earlier media.

## Discovery commands

```bash
# What the generated install-config actually contains (no secrets in this key)
rg -n -A4 "imageContentSources" install-config.yaml
# Does the mirror answer on its port
curl -sk https://registry.example.com:5000/v2/ -o /dev/null -w '%{http_code}\n'
```

## Verification

Step 5 shows no mapping error. The generated `imageContentSources` mirror equals what was typed, port and path included. The Airgap mapping preview lists the same mappings.

## Simpler

Each mapping is one line: the public name, a colon, then your registry with its port and path. An older build cut the line short at the port without telling you. The fixed build keeps it whole and tells you which line is wrong.
