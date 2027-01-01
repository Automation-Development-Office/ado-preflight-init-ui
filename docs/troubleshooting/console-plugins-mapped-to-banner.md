---
id: console-plugins-mapped-to-banner
component: console
status: source-fixed
keywords: console plugins, console banner, Configure Console Banner, Configure Console Plugins, wrong job template, workflow
---

# Console plugins generated Configure Console Banner

## Problem

Selecting **Console plugins**, with **Console Banner** unchecked, generated `ADO | Configure Console Banner` and the Console Banner workflow node. The Console plugins form also showed Hostname, Storage, and Replicas.

## Symptoms

- Step 4 and Step 5 show Console plugins.
- Controller has `ADO | Configure Console Banner` and no `ADO | Configure Console Plugins`.
- The OpenShift workflow runs Configure Console Banner.
- The form asks for Hostname, StorageClass, and Replicas.

## Error text

There is often no error. Bootstrap succeeds and creates the wrong job template.

## Root cause

Catalog component `console` is **Console plugins**. OpenShift option `console_banner` is **Console Banner**. Generation, the job-template map, the workflow catalog, and Without AAP playbook selection all used the same key `console` for both. That key pointed at the Console Banner playbook and job template. The Console plugins form had no dedicated renderer, so it used the generic Hostname / Storage / Replicas fields.

## Resolution

1. Rebuild and ship the collection that maps `console` to `ADO | Configure Console Plugins` and `console_banner` to `ADO | Configure Console Banner`.
2. Restart Preflight so the Console plugins form and discovery endpoint are present.
3. Run Bootstrap again. Managed workflow reconciliation drops a Console Banner node when Console Banner is not selected, and adds Configure Console Plugins when Console plugins is selected.
4. Do not rename or reuse `ADO | Configure Console Banner`. Leave existing legitimate Console Banner templates in place.

## Discovery

- Step 5 planned automation and workflow preview.
- Generated `configs/` job templates and `workflows/ado-openshift-workflow-bootstrap.wf.yml`.
- Preflight JSON: `component_apps.openshift` contains `console` for Console plugins; `component_options.openshift` contains `console_banner` for Console Banner.

## Verification

- Console plugins only: plugins playbook and `ADO | Configure Console Plugins`; no banner job template.
- Console Banner only: banner playbook and `ADO | Configure Console Banner`; no plugins job template.
- Both selected: both playbooks and both job templates, each once.
- Neither selected: neither playbook nor job template.

## Status

source-fixed
