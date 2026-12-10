---
id: openshift-installation-tools-prepare-and-upload
component: ado-preflight-redesign Install OpenShift (Installation Tools)
status: source-fixed
keywords: Download & Prepare the OpenShift installer, signature on the checksum file is not valid, OpenShift Installation Tools, Download & Prepare, Upload & Prepare, Prepare in Preflight, Upload installer, sha256sum.txt.gpg, signature not valid, integrity-only, publisher not established, downloads disabled, insufficient storage, managed tools, oc 5.0.3, openshift-install not installed, disconnected upload, mirror.openshift.com, Remove managed tool
---

# Install OpenShift: prepare or upload installation tools

## Problem

You need `openshift-install` (and optionally a release-matched `oc` or `oc-mirror`) inside Preflight for a later Method A installation, or you need to download the official archives to your workstation. The OpenShift Installation Tools card shows Not available, Needs verification files, Insufficient storage, or refuses Prepare because the installation is Disconnected.

## Symptoms

- OpenShift Installer status is **Not available** / **Not installed**.
- **Download & Prepare** says choose a full release such as 4.22.24.
- Disconnected mode shows **Upload & Prepare** instead of Download & Prepare.
- Upload with only `sha256sum.txt` says the checksum matches but the publisher is not established.
- Prepare fails with insufficient storage or managed limit.
- Container still has `oc` 5.0.3 at `/usr/local/bin/oc` and no `openshift-install`.

## Error text

```text
Choose a full release such as 4.22.24. Preflight does not choose a patch release for you.
This installation is Disconnected, so Preflight makes no outside request. Upload the archive instead.
The checksum file matches the archive, but nothing shows who made it. Add the Red Hat signed file sha256sum.txt.gpg.
There is not enough free space. Free some space or remove a prepared tool, then try again.
```

## Root cause

Installation tools are prepared on demand. They are not baked into the image (except the system `oc`). Connected Prepare downloads only from `mirror.openshift.com` and verifies the archive before extraction. Disconnected mode never makes an external request. An uploaded checksum without Red Hat's signature proves integrity only, not authenticity, so Preflight will not execute that binary. Free space is checked against a reserve (2 GiB by default) and a managed-tools cap.

## Resolution

1. Pick an **exact** OpenShift release in Cluster details.
2. **Connected:** use **Download & Prepare** inside Preflight, or open **Download tools to workstation instead** for the installer Preflight will use later.
3. **Disconnected:** upload the Red Hat `.tar.gz` plus `sha256sum.txt.gpg` from the same clients/ocp/<release>/ directory.
4. If storage is low, **Remove** a managed tool you no longer need, or **Clear temporary files**.
5. Prepare does not boot machines. After tools are ready, use the Installation Console to Generate ISO, then Start monitoring after you boot nodes. `POST /api/openshift-agent/run` stays closed.

## Discovery commands

```bash
curl -s http://127.0.0.1:8099/api/openshift-agent/tools/contract | python3 -c "import json,sys; print(json.load(sys.stdin)['contract']['version'])"
curl -s http://127.0.0.1:8099/api/openshift-agent/tools/storage | python3 -c "import json,sys; print(json.load(sys.stdin)['storage'])"
```

## Verification

Source level only. Unit and endpoint tests cover official URL resolution, safe archives, checksum mismatch, architecture mismatch, disconnected no-download, storage refusal, concurrent prepare, and the unchanged `/run` 409 gate. Runtime verification on a rebuilt container was **not** done.

## Simpler

Use the Installation Tools card under the release selector. Connected downloads from Red Hat; disconnected uploads what you already downloaded, with the signed checksum file. Preparing a tool is not installing OpenShift.


## Checksum signature is not valid

### Symptoms
- Download & Prepare fails with "The signature on the checksum file is not valid. Do not use these files."
- Or a more specific message: unknown signing key, unsupported signature format, checksum mismatch.

### Root cause
Preflight verifies `sha256sum.txt.gpg` with the bundled Red Hat release key before extracting. A failed signature never becomes executable and never downgrades to unsigned trust.

### Resolution
1. Confirm the release directory on mirror.openshift.com matches the selected exact release.
2. Retry Download & Prepare so Preflight re-fetches the small checksum and signature files.
3. In Disconnected mode, upload the official `sha256sum.txt.gpg` from the same release directory as the archive.
4. Do not bypass verification or use an unsigned checksum as proof of publisher trust.

### Status
source-fixed
