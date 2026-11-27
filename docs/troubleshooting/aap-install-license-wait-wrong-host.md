---
id: aap-install-license-wait-wrong-host
component: infra.automation_development_office.install_aap
status: source-fixed
keywords: Wait for Controller config API before license activation, license activation, Controller config API, install_aap, activate_license, license_mode rhn, attempts 30, censored, no_log, Detailed error protected by Ansible no_log, Generate Bootstrap Repo and Configure AAP, Install AAP license, wrong AAP host, 401, 503
---

# Install AAP: "Wait for Controller config API before license activation" fails

## Problem

Install AAP finishes the operator, the platform and the gateway, then the run fails at the license step. The console says only `Task failed. Detailed error protected by Ansible no_log`. The AAP you just installed is up and its admin login works.

## Symptoms

- Failed playbook: `Generate Bootstrap Repo and Configure AAP`.
- Failed task: `Wait for Controller config API before license activation`.
- Console failure line: `Task failed. Detailed error protected by Ansible no_log.` Exit code 2.
- The log shows 30 `FAILED - RETRYING ... (30 retries left)` lines, then `fatal: ... "attempts": 30 ... censored`.
- Workflow Progress shows the AAP install rows complete and the run failed after them.
- The earlier `FAILED - RETRYING` lines for the operator or route waits recovered. They are not the cause.
- License mode is `rhn` or `manifest` (not `none`).

## Error text

```text
TASK [... install_aap : Wait for Controller config API before license activation]
fatal: [localhost]: FAILED! => {"attempts": 30, "censored": "the output has been hidden due to the fact that 'no_log: true' was specified for this result", "changed": false}
```

## Root cause

1. **The license step called the wrong AAP.** It built the URL `https://<host>/api/controller/v2/config/` from the configured AAP hostname (`hostname` / `aap_hostname`) before it used the route of the platform the run had just installed. In the observed run the configured hostname belonged to a different, already-existing AAP, which answered `503`. The freshly installed AAP was never asked. The gateway log of the new AAP showed none of the 30 requests.
2. **`no_log` hid it.** The task hides its whole result, so the host and the HTTP status never reached the console.

## Resolution

Fixed in `infra.automation_development_office` `install_aap` (source):

- After an install, the license step uses the route that `aap_ocp_install` stored for that platform. The configured hostname is used only for license-only runs, or when no installed route is known.
- A failure now names the host, the last HTTP status and which host was used. The admin password is never printed.

Rebuild the collection and the Preflight Init image, restart 8099, and run Install AAP again. Until then you can work around it by making the AAP hostname in Step 3 / General match the AAP that was installed (the route from `oc -n <aap-namespace> get route`), or by setting license mode to `none` and attaching the license afterwards.

## Simpler

The run installed a new AAP and then tried to put the license on the old one named in the form. The old one was not answering, so the step timed out, and Ansible hid the address it tried. The step now licenses the AAP it just installed and says which address it used when it fails.

## Discovery

```bash
# The route of the AAP that was installed (use the AAP namespace from Install AAP)
oc -n <aap-namespace> get route
oc -n <aap-namespace> get ansibleautomationplatform -o jsonpath='{range .items[*].status.conditions[*]}{.type}={.status}{"\n"}{end}'

# Does the installed AAP answer? 401 without a password is the healthy answer.
curl -sk -o /dev/null -w '%{http_code}\n' https://<installed-route>/api/controller/v2/config/

# Does the host the run used answer? 503 / no connection means it is the wrong host.
curl -sk -o /dev/null -w '%{http_code}\n' https://<configured-aap-hostname>/api/controller/v2/config/

# The two hostnames the run had (Step 3 AAP hostname, Install AAP hostname)
grep -n '"hostname"' ado-preflight-<env>.json
```

## Verification

- Status: **source-fixed**. The install role was changed and tested locally against a stub gateway. No new runtime run is recorded yet.
- After the rebuild, the Install AAP run completes the license step against the installed route, or fails with a message that names the host and the HTTP status.
- `ansible-lint --offline` passes for the collection and `yamllint` passes for the touched files.

## Related

- [Install AAP: gateway answers late, controller route wait fails](aap-install-controller-route-wait-gateway-race.md)
- [Ansible `no_log` overrides](ansible-no-log-overrides.md)

## Sources

- infra.automation_development_office/roles/install_aap/README.md
