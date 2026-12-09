---
id: openshift-release-selection-outdated
component: ado-preflight-redesign Install OpenShift (OpenShift version, release catalog, Refresh releases)
status: source-fixed
keywords: OpenShift version 4.18 default, 4.18 to 4.20 supported, release catalog, Refresh releases, Latest stable patch, 5.0, 4.21, 4.22, not validated by Preflight, older supported, bundled release catalog updated, Could not refresh, disconnected exact release, release-exact
---

# Install OpenShift still offered 4.18 and described 4.18 to 4.20 as the supported range

## Problem

The Install OpenShift form started every new configuration at `4.18` and said Preflight writes installation files for "4.18 to 4.20". Red Hat had made 4.21, 4.22 and 5.0 generally available, so the default and the description were out of date.

## Symptoms

- A new form shows `4.18` in OpenShift version.
- The help text under OpenShift version says "Preflight writes installation files for 4.18 to 4.20".
- 4.21 or 4.22 is accepted only with a warning that it is "newer than" the verified releases.
- There is no way to see which patch releases exist.

## Error text

```text
OpenShift 4.21 is not one of the releases Preflight has validated (4.18, 4.19, 4.20, 4.21, 4.22 and 5.0).
Could not refresh. Red Hat release dates could not be read (fetch failed). Using the bundled catalog of 2026-12-07. Your selection is unchanged.
```

The first line is what an unvalidated release such as 5.1 produces now (4.21 no longer does). The second is what a failed **Refresh releases** shows.

## Root cause

1. The default was a literal in `src/App.jsx` and `server.js`, and the supported range was a literal in the help text and in three messages.
2. Preflight had profiles for 4.18, 4.19 and 4.20 only.

## Resolution

Fixed in `ado-preflight-redesign` (source). See `docs/design/openshift-release-catalog.md`.

1. A release catalog lists releases and Red Hat support dates. It is bundled with the build (and shows its own date) and can be refreshed by a connected user. It never makes a release validated.
2. Release profiles now cover 4.18, 4.19, 4.20, 4.21, 4.22 and 5.0, each compared with Red Hat documentation.
3. A new form starts at the newest validated minor (5.0 on 2026-12-07). A saved or imported release is never changed.
4. OpenShift version has a minor list, a patch list (**Latest stable patch** for connected installs) and a text box for an exact release. A disconnected install gets no refresh and no latest-patch shortcut.

If you are not on the fixed build, type the release yourself. 4.21 and 4.22 generate correct files today; the warning is the only difference.

## Discovery commands

```bash
# Which releases this build validated and which catalog it carries (no network)
curl -s http://127.0.0.1:8099/api/openshift-releases/catalog | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['validatedMinors'], d['catalog']['updatedAt'], d['choices']['defaultMinor'])"
# Where an old literal could still hide
rg -n "4\.18 to 4\.20|openshift_version: '4\.18'" src server.js
```

## Verification

A new form shows OpenShift version `5.0` (or the newest validated minor of your build), the line "Latest stable, validated", and "Bundled release catalog, updated <date>". Choosing 4.18 shows "Older supported". Typing `5.9` shows "Not validated by Preflight" and the generated files carry a warning. With the network blocked, **Refresh releases** reports that it could not refresh, keeps the bundled catalog and leaves the selected release as it was. Runtime verification on a rebuilt 8099 container was **not** done.

## Simpler

The form used to hard-code one version. It now reads a list of releases that ships with Preflight, picks the newest one it has checked against Red Hat's documentation, and never changes a release you already chose.
