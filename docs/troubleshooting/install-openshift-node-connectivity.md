---
component: Install OpenShift
status: source-fixed
keywords: node connectivity, ICMP, ping, Check Node Connectivity, Step 6, diagnostic
---

# Install OpenShift — Node connectivity check

## Symptoms

- Need to see whether expected node IPs answer ICMP from the Preflight pod before or after boot.
- Want a bounded ping sweep without leaving the Step 6 console.

## What it is

Step 6 **Check Node Connectivity** runs ICMP checks from inside Preflight against:

- Configured static node IPs and the rendezvous IP (default), or
- An optional custom start–end range (max 256 addresses) inside the machine network CIDR.

Results show hostname, role, IP, reachable/unreachable, latency when available, totals, and completion time.

## What it is not

- Not installation readiness or cluster health.
- Not proof a node is powered off when ping times out (ICMP may be blocked).
- Does not interrupt, replace, or reset ISO/PXE generation or monitoring.
- Does not block Generate ISO/PXE solely because a node does not reply.

## ICMP unavailable

Rootless Podman and restricted OpenShift SCCs often deny unprivileged ICMP. Preflight reports **ICMP unavailable** separately from unreachable nodes and does not require a privileged container.

## How to use

1. Open Install OpenShift → Step 6 (ADO Bootstrap Console).
2. Click **Check Node Connectivity** (between Generate ISO/PXE and Actions).
3. Review inventory targets (DHCP nodes without IPs show “not yet known”).
4. Optionally choose a custom range such as `192.168.2.10`–`192.168.2.19`.
5. **Run check**. Use **Cancel** or **Run again** as needed.

## API (operators / CLI parity)

- `POST /api/openshift-agent/connectivity/targets`
- `POST /api/openshift-agent/connectivity/check` → poll `GET …/operations/:id`
- `POST /api/openshift-agent/connectivity/cancel/:id`

## Verification

Focused e2e with `PREFLIGHT_CONNECTIVITY_STUB=1` covers inventory, custom range, and that `/api/openshift-agent/run` stays unused.
