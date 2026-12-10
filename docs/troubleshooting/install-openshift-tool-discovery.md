---
keywords: installation tools, prerequisites, openshift-install, PREFLIGHT_TOOLS_DIR, readiness, never downloads, O5.2.4
status: source-fixed
---

# Install OpenShift — tool discovery vs installer prerequisites (O5.2.4)

## Component
Preflight Init — Installation Tools panel and Installer prerequisites / readiness tiers.

## Symptoms
- Installation Tools shows OpenShift Installer **Prepared** (exact release, signed by Red Hat) and a prepared oc.
- Installer prerequisites (Advanced / Validate readiness) shows **Failed: openshift-install — Not found**, tells the operator to set `OPENSHIFT_INSTALL_BIN`, claims Preflight never downloads tools, claims version matching and monitoring are later phases, and reports `/usr/local/bin/oc` instead of the prepared managed CLI.

## Error text (examples)
- `Not found. Set OPENSHIFT_INSTALL_BIN … Preflight never downloads it at run time.`
- `Matching the binary to the release is a later phase.`
- `Starting the installer from Preflight is not available yet.`

## Root cause
Legacy `resolveOpenshiftInstallBin` / `buildInstallerPrerequisites` probed `PATH` and `OPENSHIFT_INSTALL_BIN` only. Installation Tools and ISO generation already used managed storage under `PREFLIGHT_TOOLS_DIR`. After O5.2.3 persistence wiring, prepared binaries lived on the managed mount while the prerequisites panel still used the legacy probe — contradictory readiness in the same workflow.

## Resolution
1. Prepare tools with Installation Tools (Download & Prepare / Upload & Prepare).
2. Confirm Installation Tools and Installer prerequisites both report the prepared installer and matching version.
3. Prefer the managed oc shown as Prepared over the container image oc when both exist.
4. Use Step 6 Installation Console for Generate ISO, Start monitoring and Verify. `POST /api/openshift-agent/run` stays closed.
5. After prepare/remove or release/architecture change, prerequisites refresh without downloading an already prepared binary again.

## Discovery commands
```bash
# Managed inventory (authoritative)
curl -sS -X POST http://127.0.0.1:<port>/api/openshift-agent/tools/inventory \
  -H 'Content-Type: application/json' \
  -d '{"release":"4.22.24","architecture":"amd64","disconnected":false}' \
  | jq '.tools[] | {id,state,managed,detected}'

# Prerequisites must agree with inventory
curl -sS -X POST http://127.0.0.1:<port>/api/openshift-agent/prerequisites \
  -H 'Content-Type: application/json' \
  -d '{"release":"4.22.24","architecture":"amd64","disconnected":false}' \
  | jq '.checks,.source'
```

## Verification
- Unit: `tests/install-tools-prerequisites-o524.test.mjs`
- After rebuild: prepared 4.22.24 installer passes prerequisites; image-only oc mismatch fails until a matching managed oc is prepared; no “never downloads” copy in the Install OpenShift workflow.

## Status
source-fixed
