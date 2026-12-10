---
id: install-openshift-pxe-generation
component: ado-preflight
status: source-fixed
keywords: troubleshooting, install, openshift, pxe, generation
---

# Install OpenShift — PXE generation (O5.3A)

component: ado-preflight-redesign Install OpenShift (PXE boot media)
status: source-fixed
keywords: PXE, pxe-files, boot artifacts, iPXE, Generate PXE, media-unsupported, boot_artifacts_base_url

## Symptoms

- Installation media / PXE selection was misplaced on Step 5 Review (or previously disabled with “Not available in this phase”).
- Installation Console only offered Generate ISO.
- Assess/generate returned `media-unsupported`.

## Root cause

PXE scaffolding (handoff rows, validators, `boot_artifacts_base_url`) existed, but earlier releases either disabled the PXE radio or kept editable media fields on Step 5 Review instead of Step 3 Install OpenShift.

## Resolution (source)

1. Place Installation media + optional Boot artifacts base URL on Step 3; show the URL only when PXE is selected; Step 5 summarizes read-only.
2. Run `openshift-install agent create pxe-files` in the same installation workspace engine as ISO.
3. Serve individual files and a ZIP archive; provide copyable boot configuration and PUBLISH.md.
4. Reuse monitoring and verification on the same workspace.
5. Switching media does not delete prior ISO/PXE workspaces.

## Verification

- Unit: `tests/install-iso-service.test.mjs` (PXE generation, archive, coexistence with ISO).
- Focused e2e: Step 3 PXE radio + URL; Step 5 read-only summary + Edit returns to Step 3.
- Live (after rebuild): prepare tools → Step 3 PXE → Step 5 review → Generate PXE → download archive → publish → PXE-boot → Start monitoring.

## Technical verification (fixture / documented installer behavior)

Do not treat this as a substitute for live PXE boots. Commands and artifacts below match
`installIsoService` + the upstream `openshift-install agent create pxe-files` contract.

### Generated command

```text
openshift-install agent create pxe-files --dir <workspace>/work --log-level=info
```

ISO uses the same engine with `agent create image` instead of `pxe-files`.

### Expected artifact manifest (after successful generation)

| Kind | Typical file name | Required |
|------|-------------------|----------|
| kernel | `agent.<arch>-vmlinuz` | yes |
| initrd | `agent.<arch>-initrd.img` | yes |
| rootfs | `agent.<arch>-rootfs.img` | yes |
| ipxe | `agent.<arch>.ipxe` | when `bootArtifactsBaseURL` was set in agent-config |
| archive | `<cluster>-pxe-boot-files.zip` | always (store-only ZIP of the files + `PUBLISH.md`) |
| publish | `PUBLISH.md` | always |

### `bootArtifactsBaseURL` / Preflight `boot_artifacts_base_url`

| Workflow | Required before Generate PXE? |
|----------|-------------------------------|
| PXE with installer-written iPXE script | Optional in Preflight validation (empty is allowed). When set, it must be `http://` or `https://` with a host. The installer embeds it in `agent-config.yaml` and writes `.ipxe` that references that base for kernel/initrd/rootfs URLs. |
| PXE without a base URL | Allowed to generate; kernel/initrd/rootfs still collected. No `.ipxe` from the fixture/installer path that gates on the URL. Publish markdown still describes how to host the files. |
| ISO | Not used |

Invalid non-empty URLs fail assess/generate with `pxe-base-url-invalid` before the installer runs.

### Kernel arguments / root filesystem reference

When the installer emits an iPXE script, kernel lines reference the published base URL, for example
`kernel <base>/agent.<arch>-vmlinuz` with `rootfs_url=<base>/agent.<arch>-rootfs.img` (exact flags are release- and installer-specific). Preflight does not rewrite those URLs after generation; it surfaces the script under copyable boot configuration.

### Archive creation (bounded memory)

PXE archives are built with `writeStoreZipFromPaths`: each member is CRC'd and copied from disk in 1 MiB chunks into a `.partial` file, then renamed into place. ZIP64 extras are used when a member or offset exceeds 4 GiB. Capacity checks include `maxPxeArchiveBytes` plus the estimated ZIP size. Incomplete `.partial` archives are removed on failure or cancel. Individual file downloads are unchanged. Small handoff ZIPs may still use in-memory `createStoreZip`.

### Persistence and coexistence

- Workspaces live under `PREFLIGHT_ISO_DIR` as `iso-<id>/` with `meta.json` recording `media: pxe|iso`.
- `listInstallations()` rescans that directory, so PXE (and ISO) artifacts recover across process restarts when the directory is persistent.
- Switching media on Step 3 does not delete prior workspaces; ISO and PXE runs get distinct installation ids and coexist.

## Notes

Confirm root device hints before PXE-booting multi-disk hosts. Preflight does not configure DHCP, TFTP or BMC.
