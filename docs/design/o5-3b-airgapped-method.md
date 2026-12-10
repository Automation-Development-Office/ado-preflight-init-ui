# O5.3B — Air-Gapped Installation method (as built)

Status: source complete. Nothing is deployed.

## Goal

Add **Air-Gapped Installation** as the fourth Installation method radio. Reuse the Agent-Based Installer engine. Force target disconnected configuration. Keep Step 1 as Preflight connectivity.

## Method id

`install_method: airgapped` (`INSTALL_METHOD_AIRGAPPED`)

| Property | Value |
|---|---|
| usesAgentInstaller | true |
| needsHub | false |
| forcesDisconnected | true |

## Connectivity layers

| Layer | Owner | Resolver |
|---|---|---|
| Step 1 Connected / Disconnected | Preflight network access and tool Download vs Upload | `preflightToolsDisconnected(source)` → Installation Tools |
| Air-Gapped method | Target cluster disconnected config forced on | `disconnectedState(source).value === true` (forcedByMethod) |
| AutoShift methods | Optional **Target cluster connectivity** advanced checkbox (replaces the removed main Network access checkbox) | `disconnectedState` |
| Legacy `agent` + `disconnected: true` | Preserved; explicit override still wins over Step 1 | `disconnectedState` |

Air-Gapped must **not** switch Installation Tools to Upload & Prepare when Step 1 is Connected.

## Combinations supported

- Connected Preflight → connected target (Agent, Step 1 Connected)
- Connected Preflight → air-gapped target (Air-Gapped method, or AutoShift with target disconnected)
- Disconnected Preflight → air-gapped target (Step 1 Disconnected and/or Air-Gapped method)
- Existing disconnected AutoShift configurations

## Out of scope

- Separate air-gapped execution engine
- Opening `/api/openshift-agent/run`
- UI redesign beyond the fourth radio and checkbox relocation
