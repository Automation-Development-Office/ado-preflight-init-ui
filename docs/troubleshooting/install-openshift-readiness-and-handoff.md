---
id: install-openshift-readiness-and-handoff
component: ado-preflight-redesign Install OpenShift (readiness, ISO and PXE handoff, handoff bundle)
status: source-fixed
keywords: installation readiness, handoff bundle, Needs external action, Not verified, Blocked, boot media, ISO, PXE, openshift-install agent create image, rendezvous IP, Duplicate IP rendezvous, silently defaulted, example values, install-config.redacted.yaml, handoff-manifest.yaml, HANDOFF.md, READINESS.md, handoff-bundle
---

# Install OpenShift: what is ready, what is not, and the handoff bundle

## Problem

The Install OpenShift workspace generated `install-config.yaml` and `agent-config.yaml` and a pass/fail list, but did not say which artifacts exist, which are made elsewhere, or what must happen before nodes boot. A static control plane node that used the rendezvous IP was also rejected.

## Symptoms

- "Generated" looks like "ready to boot", but no ISO or PXE file exists.
- `Duplicate IP: <address>.` on a static control plane node whose address equals the rendezvous IP.
- A field left blank is filled in by the builder and the file differs from the form.
- Lab example values from the form reach the generated files.

## Error text

```text
Duplicate IP: 192.0.2.10.
Rendezvous IP belongs to a control plane node
```

## Root cause

1. Readiness was one flat list. It did not separate form errors, outside work and checks Preflight cannot do.
2. The validator seeded its set of used addresses with the rendezvous IP, so a node that owns it looked like a duplicate.
3. The builders defaulted blank fields without reporting them.

## Resolution

Fixed in `ado-preflight-redesign` (source). The workspace shows readiness per part with five states (Ready, Needs configuration, Needs external action, Not verified, Blocked), an artifact inventory (generated, referenced, missing, pending external creation), separate ISO and PXE stages, and **Download handoff bundle**. The validator now seeds only the VIPs and requires the rendezvous IP to be a control plane node's own address.

To use it:

1. Open Install OpenShift, run **Validate** or **Generate and preview**.
2. Fix every **Needs configuration** row. Each one sits beside the part it concerns.
3. Download the bundle. Create the ISO or PXE files yourself with `openshift-install agent create image --dir <install-dir>` (or `agent create pxe-files`), from a bundle that includes the credentials (tick the box and keep that ZIP private). The default bundle has a redacted `install-config.redacted.yaml` that cannot create usable boot media.
4. Check DNS, DHCP, NTP, TCP 8090 and the mirror registry yourself. Preflight lists them as Not verified.

## O3.1: Blocked, identifiers and the credentials ZIP

- A part shows **Blocked** with nothing listed under "Blocked until these are fixed" when its own choice is unsupported or unsafe (release older than 4.18, architecture not accepted, topology other than `ha` or `sno`, a private key in the trust bundle). Change the choice or remove the content. A part that waits for another part names it.
- Programs read `handoff-manifest.yaml`: `readiness_contract_version`, `state_precedence`, and per capability `state`, `own_state`, `blocked_by` and rows as `id` and `status`. The ids are stable; the text on the page is not.
- A ZIP named `...-with-credentials.zip` holds the pull secret in plain text. Store it like a password and delete it when the boot media is built. Preflight keeps no copy and logs nothing from it. Its manifest has no checksum for the files that hold credentials.

## Discovery commands

```bash
# What the bundle says it holds (no secrets in this file)
unzip -p <cluster>-installation-handoff-no-credentials.zip handoff-manifest.yaml
# Which rows still need action
unzip -p <cluster>-installation-handoff-no-credentials.zip READINESS.md
```

## Verification

The readiness view shows Start installation as Blocked. `handoff-manifest.yaml` has `boot_media_created: false`. A static control plane node with the rendezvous IP passes. Nothing in Preflight created an ISO, ran the installer or contacted a registry.

## Simpler

Generated files are text. Boot media is made later, on your host. Preflight tells you which of the two you have, and never marks what it could not see as passed.
