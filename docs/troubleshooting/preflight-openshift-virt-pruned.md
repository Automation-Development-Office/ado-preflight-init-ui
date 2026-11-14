---
keywords: openshift_virt, provision, prune, component_apps, step 0, job template missing
component: openshift_virt
status: source-fixed
---

# OpenShift Virt selection pruned before Contoller generation

## Symptoms

- Preflight bootstrap (Using AAP) selects OpenShift Virtualization / `openshift_virt`.
- Bootstrap recap or Contoller lacks **Provision OpenShift Virt VM** job template.
- Selected component apps list shows only `patching,satellite` (or similar) without `openshift_virt`.

## Error text

May appear with register/patch failures:

```text
Unable to create job_template … Playbook not found for project
```

Virt may be missing entirely from selection before JT generate (no virt JT attempt).

## Root cause

`pruneInactiveComponentApps` treated catalog app ids listed **directly** in `components[]`
(e.g. API/CLI payload `components: ["openshift_virt", …]`) as stale leftovers and
**dropped** them, while also clearing `component_apps.provision` because the group
`provision` was not listed. UI selection normally uses `components: ["provision"]` +
`component_apps.provision: ["openshift_virt"]` and was fine; API-shaped payloads were not.

## Resolution

Preflight Init (`ado-preflight-redesign`) promotes direct catalog app ids into
`component_apps.<group>` before prune (`component-selection.js`). Prefer UI shape:

```json
{
  "components": ["provision", "patching", "satellite"],
  "component_apps": { "provision": ["openshift_virt"] },
  "component_options": { "satellite": ["satellite_client_tools"] }
}
```

## Discovery

```bash
# After bootstrap, check selected apps in /api/bootstrap/result
curl -s http://127.0.0.1:8099/api/bootstrap/result | jq '.selectedComponents,.selectedComponentApps'
```

## Verification

- Unit: `tests/component-selection.test.mjs` (openshift_virt survives prune).
- Contoller: Provision JT present only after successful bootstrap **and** playbooks on Contoller SCM.

## Related

- Contoller SCM / `auto_push=false`: [preflight-controller-playbook-scm.md](preflight-controller-playbook-scm.md)
- Empty `rhel_servers` group: intentional when no hosts — see AAP host onboarding guide.
