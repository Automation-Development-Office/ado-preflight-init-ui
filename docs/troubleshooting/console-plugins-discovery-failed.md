---
id: console-plugins-discovery-failed
component: console
status: source-fixed
keywords: discover plugins, ConsolePlugin, access denied, authentication failed, console cluster
---

# Console plugin discovery failed

## Problem

**Discover plugins** cannot list registered console plug-ins or the currently enabled list.

## Symptoms

- The Console plugins form shows an authentication, access denied, or unavailable message.
- The plugin table stays empty.
- The form does not invent plug-in names.

## Error text

```text
Authentication failed: the OpenShift token was rejected.
```

```text
Access denied: the identity cannot list ConsolePlugin resources or read consoles.operator.openshift.io/cluster.
```

```text
consoles.operator.openshift.io/cluster was not found. This form configures the existing OpenShift console.
```

## Root cause

Discovery is a read-only OpenShift API call that uses the Step 3 connection. A missing token, a rejected token, missing list/get permission, or a cluster without the Console operator stops the table. Discovery does not install operators and does not change `spec.plugins`.

## Resolution

1. Set the OpenShift API host and token in Step 3.
2. Use a token that can list `consoleplugins.console.openshift.io` and get `consoles.operator.openshift.io/cluster`.
3. Click **Discover plugins** again.
4. If no ConsolePlugin resources are registered, install the operator that provides the plug-in first. This form does not install operators.
5. After discovery, choose Keep current, Enable, or Disable for each listed plug-in, then run Bootstrap.

## Discovery

- Step 3 OpenShift connection test.
- `POST /api/openshift/console-plugins` (read-only GET of ConsolePlugin and Console cluster).
- `oc get consoleplugin` and `oc get consoles.operator.openshift.io cluster -o jsonpath='{.spec.plugins}'`.

## Verification

- The table shows actual ConsolePlugin names from the cluster.
- Installed is Yes for every discovered row.
- Enabled matches the Console operator `spec.plugins` list.
- A failed discovery does not write enable or disable lists.

## Status

source-fixed
