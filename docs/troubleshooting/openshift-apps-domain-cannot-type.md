---
id: openshift-apps-domain-cannot-type
component: ado-preflight-redesign Configure OpenShift (OpenShift Apps Domain field)
status: source-fixed
keywords: apps domain, OpenShift Apps Domain, cannot type, stuck at apps.ocp-dev, field resets, apps_domain, apps_domain_manual, Detect from cluster, Reset to suggested, Configure OpenShift
---

# OpenShift Apps Domain cannot be typed past a label

## Problem

In Configure OpenShift or Step 3, the Apps Domain field would not accept a full domain such as `apps.ocp-dev.dev.rhlab`. Typing stopped after `apps.ocp-dev`, and the field could not be cleared.

## Symptoms

- The cursor stays after `ocp-dev`; the next `.` seems to be ignored.
- Deleting the value brings the old value back.
- The suggested value is `apps.prod.rhlab` (from the infrastructure domain) when the API URL is `https://api.ocp-dev.dev.rhlab:6443`.

## Error text

No error was shown. Current builds validate when you leave the field and show, for example:

```text
Use a full domain such as apps.cluster.example.
```

## Root cause

1. Every keystroke removed leading and trailing dots, so a dot typed at the end of a label was discarded before the next letter arrived.
2. The field displayed the infrastructure-derived domain whenever the stored value was empty, and an effect wrote it back while the value was not marked manual, so the field could not be cleared and a non-manual value was overwritten.
3. The suggestion came from the infrastructure domain, not from the API URL.

## Resolution

Fixed in `ado-preflight-redesign` (source, `src/appsDomain.mjs`). The field keeps exactly what you type (whitespace aside), suggests `apps.<x>` from `https://api.<x>:6443`, and never replaces a typed value. The payload keys `apps_domain` and `apps_domain_manual` are unchanged. Use **Detect from cluster** to read the real domain, and **Reset to suggested** to drop your value.

1. Rebuild and restart Preflight with the fix.
2. Open Configure OpenShift, General tab. Type or paste the apps domain.
3. Optionally click **Detect from cluster** (needs the API token).

## Discovery commands

```bash
# What the cluster itself says its apps domain is (read-only)
oc get ingresses.config.openshift.io cluster -o jsonpath='{.spec.domain}{"\n"}'
```

## Verification

Typing `apps.ocp-dev.dev.rhlab` one character at a time leaves the whole value in the field. Switching tabs, saving the draft and reopening keep it. The exported preflight JSON has `openshift.apps_domain` equal to it and `openshift.apps_domain_manual: true`.

## Simpler

The box used to tidy your text while you were still typing, and it refilled itself from a guess. It now leaves your text alone, offers a guess from the API address, and can ask the cluster for the real answer.
