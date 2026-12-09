---
id: install-openshift-node-inventory
component: ado-preflight-redesign Install OpenShift (Nodes step)
status: source-fixed
keywords: node wizard, node inventory, clipped, Remove button cut off, table wider than card, narrow window, 1280px, compact table, collapsed nodes, Edit, Collapse, Add node, Generate nodes, Apply to selected, Select all, node status, Ready, Needs configuration, Invalid, long scroll
---

# Install OpenShift: nodes are a compact inventory, not a stack of forms

## Problem

The Nodes step showed every node as a large open form. Five nodes meant five screens of fields, so finding or comparing nodes meant a long scroll.

## Symptoms

- One tall card per node, all expanded.
- (Later defect) At about 1280 pixels wide, a bonded static node with a long message made the table wider than its card: **Remove** and the right side of the open editor were cut off.
- Select all, Collapse all and the bulk buttons mixed with instruction text above the cards.
- No quick way to see which node still needs a MAC address.

## Error text

None. This was a layout problem, not an error message.

## Root cause

The step rendered the full node editor inside every card and only offered a per-card collapse that defaulted to open.

## Resolution

Fixed in `ado-preflight-redesign` (source). The Nodes step is a table with one row per node. Every node starts collapsed.

1. Read the row: hostname, role, network (DHCP, Static or Bond), the NICs and a status.
2. **Edit** opens that node's editor directly under its row. **Collapse** closes it and keeps what you typed.
3. **Add node** adds one node with default settings and a free hostname, and opens it. It inherits nothing from another node. **Generate nodes** and **Apply to selected** open a panel only when clicked.
4. **Clone** is on the row and copies the reusable settings. **Mirror previous** is in the row's more-actions menu. Neither copies a hostname, MAC address, IP or disk.
5. Row status: `Ready`, `Needs configuration` (a required value is empty) or `Invalid` (a value was entered but is wrong). It comes from the installer's own validator, run on the node and network fields only. That request never carries the pull secret or any other credential. `Checking` means the answer has not arrived yet. `Not checked` means the validation could not be reached.

6. The table never grows past its card. The columns shown follow the inventory's own width (so the Assistant panel narrows it too): Interfaces is dropped below about 960 px, Role and Network move under the hostname below about 800 px, and Status and the action buttons shorten below about 520 px. Long hostnames and messages wrap or end in an ellipsis. Edit, Clone, Remove and the menu always stay visible, and there is no sideways scrolling.
7. `validate-nodes` returns only the messages that belong to a node. A cluster-wide message such as "Pull secret is required." is not part of that reply. **Validate** still reports it.

## Discovery commands

```bash
# The same node errors from the command line. Send only node and network fields; no credential is needed:
curl -s -X POST http://127.0.0.1:<port>/api/openshift-agent/validate-nodes -H 'Content-Type: application/json' -d @<nodes-and-network-fields>.json | jq .errors
```

## Verification

At 700, 900, 1280, 1440 and 1920 px wide, with a long hostname and a node with several long messages, the table stays inside its card, the action buttons are visible, and an open editor fits. Five nodes show as five rows with no editor open. Clicking Edit on one node opens exactly one editor under its row. Clearing a node's MAC address changes its status to `Needs configuration`, and typing a bad value changes it to `Invalid`. `agent-config.yaml` for the same nodes is unchanged.

## Simpler

One line per node. Open one only when you need to change it.
