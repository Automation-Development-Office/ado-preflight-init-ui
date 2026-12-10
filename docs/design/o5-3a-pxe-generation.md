# O5.3A — PXE Installation Media (as built)

Status: source complete. Nothing is deployed. Fixture installers are used in tests. Real PXE artifacts are generated only after rebuild and live DEV acceptance.

## Goal

Enable **PXE boot files** generation in the same installation engine used for ISO (`installIsoService`). ISO remains the default. Media selection and optional Boot artifacts base URL live on Step 3 (Install OpenShift); Step 5 reviews them read-only. No second engine.

## Workflow

```text
Step 3 media: iso | pxe ──► Step 5 Review (read-only) ──► Step 6 Installation Console
                                           │
                              /api/openshift-agent/iso/*
                                           │
                    installIsoService (workspace, lock, spawn, redact, download)
                                           │
              verified managed openshift-install
                → agent create image      (ISO)
                → agent create pxe-files  (PXE)
```

| Capability | Behavior |
|---|---|
| Step 3 PXE radio | Enabled; ISO still default; Step 5 summarizes only |
| PXE-only fields | Boot artifacts base URL (validated when set) |
| Generation | `openshift-install agent create pxe-files --dir …` |
| Downloads | Per-file + ZIP archive + copyable boot config + PUBLISH.md |
| Monitor / verify | Same workspace APIs as ISO |
| Media switch | Clears in-console job view only; does not delete prior workspaces |
| `/api/openshift-agent/run` | Remains closed |

## API additions

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/openshift-agent/iso/:id/pxe/archive` | ZIP of PXE files + PUBLISH.md |
| GET | `/api/openshift-agent/iso/:id/pxe/:file` | Individual kernel / initrd / rootfs / iPXE |

Existing assess/generate/status/cancel/monitor/verify routes accept `media: "pxe"`.

## Out of scope (later)

- O5.3B Air-Gapped Installation method radio
- DHCP / TFTP / BMC automation
- Live PXE boot of lab nodes (operator procedure after rebuild)
