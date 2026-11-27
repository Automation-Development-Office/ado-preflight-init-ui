---
id: aap-install-controller-route-wait-gateway-race
component: infra.automation_development_office.install_aap
status: source-fixed
keywords: Wait for operator to create the automation controller route, aap_ocp_install, install-platform, gateway detection, gateway-only, AAP 2.7, api_found, attempts 60, resources, Check platform API for gateway detection, controller route, Install AAP failed after 15 minutes, infra.aap_utilities
---

# Install AAP: controller route wait fails although AAP is up

## Problem

Install AAP runs for about 20 minutes, then fails at `install-platform | Wait for operator to create the automation controller route`. The platform and the gateway are up. The Workflow Progress row `Wait for AAP to answer` shows `Failed 99%`.

## Symptoms

- Failed task: `install-platform | Wait for operator to create the automation controller route`.
- Log: `fatal: ... {"api_found": true, "attempts": 60, "changed": false, "resources": []}` after 60 `FAILED - RETRYING` lines.
- Before it, `Ensure automation platform login is available` retried and then passed.
- The AAP route answers in a browser and the platform condition `Successful=True` shows later.
- `Generate env vars and vault` is **not** the failure. Older consoles labeled it that way by mistake.

## Error text

```text
TASK [infra.aap_utilities.aap_ocp_install : install-platform | Wait for operator to create the automation controller route]
fatal: [localhost]: FAILED! => {"api_found": true, "attempts": 60, "changed": false, "resources": []}
```

## Root cause

AAP 2.7 serves Controller, Hub and EDA through the gateway and creates no per-component routes. `infra.aap_utilities.aap_ocp_install` decides this with **one** `GET <route>/api/` and no retry (`install-platform | Check platform API for gateway detection`, `failed_when: false`). When the route answers `/` before `/api/` says it is an AAP gateway, the role concludes it is not gateway-only and waits 60 x 15 seconds for routes that never appear. The wait fails although AAP is up.

With license mode `rhn` or `manifest`, the ADO rescue then treated that failure as fatal.

## Resolution

Fixed in `infra.automation_development_office` `install_aap` (source). When that wait is the only failure and the platform route is stored, the rescue re-checks `<route>/api/` with retries (`install_aap_gateway_recheck_retries`, default 40, and `install_aap_gateway_recheck_delay`, default 15 seconds). If the gateway answers as an AAP gateway, the install is accepted for every license mode and the license step runs next. If it never answers and a license was requested, the run fails and names the route.

The upstream role in `infra.aap_utilities` is unchanged. Rebuild the collection and the Preflight Init image, restart 8099, and run Install AAP again.

## Simpler

The installer asked AAP "are you the new kind?" once, a moment too early, got no clear answer, and then waited a long time for pieces the new kind does not have. ADO now asks again, several times, before it decides the install failed.

## Discovery

```bash
oc -n <aap-namespace> get ansibleautomationplatform -o jsonpath='{range .items[*].status.conditions[*]}{.type}={.status} @{.lastTransitionTime}{"\n"}{end}'
oc -n <aap-namespace> get route
oc -n <aap-namespace> get pods
# 200 means the route identifies itself as the AAP gateway
curl -sk https://<aap-route>/api/ | head -c 200
```

## Verification

- Status: **source-fixed**. The rescue was tested locally against a stub gateway for four cases: gateway answers or stays silent, with license mode `rhn` and `none`. A later run on the cluster showed the new rescue accepting the install (`gateway confirmed`) and going on to the license step. No complete clean run is recorded yet.
- A good run logs `Accept the platform install at the gateway ... (gateway confirmed)`.
- Read the failure from the first `fatal:` line of the run, not from the earlier `FAILED - RETRYING` lines. Retries that later pass are normal.

## Related

- [Install AAP: Wait for Controller config API before license activation](aap-install-license-wait-wrong-host.md)
- [Install AAP: gateway without Controller or Hub](aap-install-gateway-without-controller-hub.md)

## Sources

- infra.automation_development_office/roles/install_aap/README.md
