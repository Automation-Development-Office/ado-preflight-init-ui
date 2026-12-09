# O5.1a — OpenShift Installation Tools Management (as built)

Status: source complete. Nothing is deployed. Preparing a tool is not an installation.

## Goal

Prepare and verify `openshift-install`, `oc` and `oc-mirror` for a real Method A Agent-based installation in DEV, without permanently bundling installer versions into the container image.

O5.1b (ISO generation) is documented in `o5-iso-generation.md`. O5.2 (monitoring) and O4.5–O4.7 (ACM UI) remain out of scope for tools management.

## Architecture

```text
UI (InstallToolsPanel) ──► /api/openshift-agent/tools/*
                              │
              installToolsService (orchestration, locks)
                              │
     catalog · download · trust (OpenPGP) · archive (safe tar) · ELF · version probe · storage
```

| Module | Role |
|---|---|
| `src/installToolsCatalog.mjs` | Tool ids, version rules, official file names, states, errors, limits |
| `src/redhatReleaseKey.mjs` | Bundled Red Hat release key 2 + published fingerprint |
| `src/openpgpVerify.mjs` | Pure verifier for `sha256sum.txt.gpg` (no `gpg` binary) |
| `src/installToolsTrust.mjs` | Trust ladder and key loading |
| `src/installToolsManifest.mjs` | Parse `sha256sum.txt` |
| `src/installToolsArchive.mjs` | Safe gzip+ustar extract (one binary, no traversal/links/devices) |
| `src/installToolsElf.mjs` | Architecture from ELF header (no execution) |
| `src/installToolsDownload.mjs` | HTTPS GET to `mirror.openshift.com` only |
| `src/installToolsStorage.mjs` | Managed root, space checks, safe remove |
| `src/installToolsVersion.mjs` | Version probe after trust (`execFile`, no shell) |
| `src/installToolsService.mjs` | Inventory, prepare, upload, remove |
| `src/installToolsMultipart.mjs` | Streaming multipart reader for upload |
| `src/InstallToolsPanel.jsx` | Compact UI under release/architecture selectors |

## Trust model

| Level | How established | Executable? |
|---|---|---|
| `publisher-signed` | `sha256sum.txt.gpg` verifies with Red Hat key 2 (or admin-mounted keys) and digest matches | Yes |
| `origin-https` | `sha256sum.txt` fetched from `mirror.openshift.com` over verified HTTPS and digest matches | Yes |
| `administrator-trusted` | Archive from `PREFLIGHT_TOOLS_MOUNTED_DIR` with matching manifest | Yes |
| `integrity-only` | Uploaded `sha256sum.txt` matches only | **No** |
| `image-provided` | Binary shipped in the container image (e.g. `/usr/local/bin/oc`) | Yes (not verified by Preflight) |

An uploaded checksum alone never becomes executable.

## Version and architecture

- **Installer:** exact selected release. Never silently picks another patch.
- **oc:** same minor or newer (Red Hat client skew rule).
- **oc-mirror:** same minor (conservative; archive name is unversioned).
- **Runtime architecture** (where Preflight runs) must match a binary prepared for execution inside Preflight.
- **Target / workstation architecture** may differ for "Download to workstation".
- `/usr/local/bin/oc` is never overwritten.

## Storage

- Default managed root: `PREFLIGHT_TOOLS_DIR` or `<workRoot>/install-tools` (temporary).
- Optional: `PREFLIGHT_TOOLS_MOUNTED_DIR`, `PREFLIGHT_TOOLS_TRUSTED_KEYS_DIR`.
- `PREFLIGHT_TOOLS_DOWNLOADS=false` disables connected prepare.
- Reserve: 2 GiB default (`PREFLIGHT_TOOLS_RESERVE_BYTES`). Cap: 6 GiB default (`PREFLIGHT_TOOLS_MAX_MANAGED_BYTES`).
- Remove and clear-temporary never touch system binaries, mounted tools or paths outside the managed root.

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/openshift-agent/tools/contract` | Static contract |
| GET | `/api/openshift-agent/tools/storage` | Free space and usage |
| POST | `/api/openshift-agent/tools/inventory` | Status for current release / mode |
| POST | `/api/openshift-agent/tools/downloads` | Official workstation URLs (connected) |
| POST | `/api/openshift-agent/tools/prepare` | Connected on-demand prepare |
| POST | `/api/openshift-agent/tools/upload` | Multipart archive (+ manifest/signature) |
| GET | `/api/openshift-agent/tools/operations/:id` | Progress |
| POST | `/api/openshift-agent/tools/remove` | Remove managed copy |
| POST | `/api/openshift-agent/tools/clear-temporary` | Clear quarantine/tmp |

`/api/openshift-agent/run` remains 409 `agent-install-execution-not-enabled`.

## Known limitations

- Connected prepare in automated tests uses fixtures; live DEV acceptance still needs a real download after rebuild.
- Administrator-mounted tools directory discovery of a specific release archive is reserved for a follow-up if needed; upload is the primary disconnected path.
- Version probe requires libraries present in the image; a verified binary that cannot run is reported and not kept.
