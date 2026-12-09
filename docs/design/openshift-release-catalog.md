# OpenShift release catalog

Status: source change, not yet deployed or runtime-verified. Retrieved from Red Hat on 2026-12-07.

The Install OpenShift form used to default to `4.18` and said "4.18 to 4.20". Red Hat has since made 4.21, 4.22 and 5.0 generally available. This document describes how Preflight now chooses a default, lists releases and decides what it may call "validated".

## Two different questions

| Question | Answered by | Changes when |
|---|---|---|
| Which releases exist, which is newest, and what is their Red Hat support phase? | The **release catalog** (`src/openshiftReleaseCatalog.mjs`, data in `src/openshiftReleaseCatalogData.mjs`) | A maintainer runs `scripts/update-openshift-release-catalog.mjs`, or a connected user presses **Refresh releases** |
| For which releases did Preflight compare the files it generates with Red Hat documentation? | **Release profiles** (`RELEASE_PROFILES` in `src/openshiftReleaseMatrix.mjs`) | Someone reads the documentation for a new release and adds a profile, with evidence ids |

The catalog can never make a release validated. A refreshed catalog that lists 5.1 shows 5.1 as **Not validated by Preflight** until a profile exists.

## Facts the catalog and profiles rest on (2026-12-07)

| Release | Generally available | Validated |
|---|---|---|
| 4.18 | 2025-02-25 | Yes (older supported: extended update support) |
| 4.19 | 2025-06-17 | Yes |
| 4.20 | 2025-10-21 | Yes |
| 4.21 | 2026-02-03 | Yes, compared with 4.20 |
| 4.22 | 2026-06-09 | Yes, compared with 4.20 |
| 5.0 | 2026-11-03 | Yes, compared with 4.22. A new major version |

Sources, all public: the Red Hat product life cycle API, the OpenShift update graph for each `stable-X.Y` channel, the Agent-based Installer and oc-mirror v2 pages on docs.redhat.com for 4.21, 4.22 and 5.0, and the `mirror.openshift.com` client directory layout. Each is an entry in `EVIDENCE` with its retrieval date.

"Validated" means the generated `install-config.yaml`, `agent-config.yaml` and `imageset-config.yaml` were compared with the Red Hat parameter pages for that release. Preflight did not run `openshift-install` or `oc-mirror` for any of them.

## Default

`defaultMinor(catalog, now)` is the newest generally available minor that has a validated profile (5.0 on 2026-12-07). It is used only for a **new** configuration:

* `agentInstallerDefaults.openshift_version` in `src/App.jsx`.
* A blank value the server has to fill so the rest of the validator can run. The readiness model still fails a blank on its own row (`defaulted-openshift_version`), so a blank is never a quiet choice.

A newer published minor is offered in the list, labelled, and is never the default.

## A saved or imported release is never changed

| Situation | Behaviour |
|---|---|
| Release present in a saved profile, an imported preflight JSON or the draft | Kept exactly, even `4.18`, a typo or a future release. The form describes it and may warn. It does not move it |
| A saved profile or imported block with **no** release key | Keeps the meaning it had when it was saved: `LEGACY_UNSET_RELEASE` (`4.18`). It does not silently become today's default |
| Pressing **Refresh releases** or the bundled catalog changing in a new build | Changes the lists and the date. Never the selection |
| **Latest stable patch** | An explicit pick. Writes the resolved exact release into the field and says where it came from (bundled or refreshed catalog, with its date) |

## Connected and disconnected

| | Connected | Disconnected |
|---|---|---|
| Choices | Minor list, patch list including **Latest stable patch**, typing | Minor list, patch list **without** the latest-patch shortcut, typing |
| Refresh | Optional button | Not shown. Nothing needs the internet |
| Minor-only value | Readiness row `release-exact` is a **warning** until an exact release is chosen (the installer you download decides the release, so tools, mirror and cluster must agree) | Fails in the mirror checks (`release-version`) as before. A bounded range (`openshift_version` plus `openshift_version_max`) stays the explicit alternative |
| Statements about the mirror | Not made | The form says the list shows releases Red Hat published, **not what is in your mirror**. Preflight cannot see the registry |

## Refresh

`POST /api/openshift-releases/refresh` (server side, `src/openshiftReleaseRefresh.mjs`):

* GET only, no credential, no request body used. The browser cannot name a URL, a channel or a path. Only a plain `X.Y` minor read from Red Hat's own reply can reach a query string.
* Two fixed sources. An operator can point them at an internal mirror of those APIs with `ADO_RELEASE_LIFECYCLE_URL` and `ADO_RELEASE_GRAPH_URL` (configuration, not request data).
* 12 second timeout and an 8 MB cap. It uses Node's built-in `fetch`. Behind a proxy, Node 22.21 or later reads `HTTPS_PROXY` when `NODE_USE_ENV_PROXY=1` is set on the container. That path was not tested here.
* Every failure is a normal reply (`ok: false`, a reason, the bundled date). The form keeps the bundled catalog and says so. A minor whose update graph cannot be read keeps its bundled list, or is left out. A release is never invented.
* The result is not stored. Reloading the page returns to the bundled catalog.

`GET /api/openshift-releases/catalog` returns the bundled catalog and the current choices with no network.

## Updating the bundled catalog

On a connected workstation:

```bash
node scripts/update-openshift-release-catalog.mjs --check   # print what it would write
node scripts/update-openshift-release-catalog.mjs           # rewrite src/openshiftReleaseCatalogData.mjs
```

Review the diff. A new minor needs a profile in `openshiftReleaseMatrix.mjs` before the form can call it validated or default to it.

## What changed for each generated artifact

| Artifact | 4.21, 4.22 | 5.0 |
|---|---|---|
| `install-config.yaml` | Same fields as 4.20 | Same fields as 4.22 (`apiVIPs`, `ingressVIPs`, `platform: none` for one node, `architecture`, mirror key, trust policy) |
| `agent-config.yaml` | Same | Same |
| `imageset-config.yaml` (oc-mirror v2, `v2alpha1`) | Same | Same shape. 5.0 deprecates `mirror.platform.architectures` for `platforms`; Preflight keeps `architectures` (omitted for `amd64`) and records a note for other architectures |
| IDMS and ITMS previews | Unchanged. They remain previews; oc-mirror writes the real ones | Unchanged |
| ISO and PXE handoff | Download links for the chosen architecture and release | Same |
| Installer and `oc` downloads | `mirror.openshift.com/pub/openshift-v4/<arch>/clients/ocp/<release>/` and `stable-<minor>` for a minor. oc-mirror comes from the Hybrid Cloud Console downloads page | Same |
| AutoShift and ACM enrollment | Unchanged. The hub minimum is its own rule (`hubDiscovery`) | Unchanged |
| Airgap Architect mapping | Passes the release through as before | Passes it through. **Whether the companion app's own version list includes 5.0 was not checked** |

## What was not verified

* No installer, `oc-mirror` or `oc` was run against 4.21, 4.22 or 5.0, and no cluster was built.
* Airgap Architect's own supported versions were not read.
* The IBM Z note comes from the 5.0 documentation. It was not reproduced.
* A catalog is a snapshot: a release Red Hat withdrew after the snapshot can still be listed.

## Per-method compatibility (O4.2)

The catalog and the release profiles above answer "does this release exist" and "were the Agent-based Installer files compared with documentation". They say nothing about AutoShift, ACM, the multicluster engine, OpenShift GitOps or Airgap Architect. `src/methodCompatibility.mjs` answers that, for one installation method and one release, with its own evidence table and without reading the catalog. A catalog refresh therefore cannot promote a release. See `docs/design/o4-autoshift-acm-integration.md` section 10.
