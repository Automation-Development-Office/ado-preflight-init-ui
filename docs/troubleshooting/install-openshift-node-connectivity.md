---
component: Install OpenShift
status: source-fixed
keywords: node connectivity, ICMP, ping, Check Node Connectivity, Step 6, diagnostic, custom IP range, security policy
---

# Install OpenShift — Node connectivity check

## Symptoms

- Need to see whether expected node IPs answer ICMP from the Preflight pod before or after boot.
- Want a bounded ping sweep without leaving the Step 6 console.
- Custom IP range fields missing or inventory table still shown after selecting Custom IP range.

## What it is

Step 6 **Check Node Connectivity** runs ICMP checks from inside Preflight against:

- Configured static node IPs and the rendezvous IP (default), or
- An optional custom start–end range (max 256 addresses) inside the machine network CIDR.

Results show hostname, role, IP, and one of:

| Outcome | Meaning |
|---|---|
| Reachable | ICMP reply received |
| No ICMP response | Ping ran; no reply (not proof the node is offline) |
| ICMP prohibited by runtime security policy | Unprivileged ICMP blocked by container policy |
| Connectivity utility unavailable | `/usr/bin/ping` missing from the image |
| Invalid target configuration | Bad range, out of network, or forbidden destination |
| Check cancelled | Operator cancelled the sweep |

## What it is not

- Not installation readiness or cluster health.
- Not proof a node is powered off when ping times out (ICMP may be blocked).
- Does not interrupt, replace, or reset ISO/PXE generation or monitoring.
- Does not block Generate ISO/PXE solely because a node does not reply.
- Does not require privileged containers, NET_RAW, host networking, SCC changes, or SELinux exceptions.

## ICMP unavailable

Rootless Podman and restricted OpenShift SCCs often deny unprivileged ICMP. Preflight reports:

> ICMP connectivity checks are unavailable under the current container security policy. No security configuration changes are required to continue installation.

That outcome is separate from “No ICMP response” for a reachable-policy environment. Continue installation without changing security configuration.

## How to use

1. Open Install OpenShift → Step 6 (ADO Bootstrap Console).
2. Click **Check Node Connectivity** (between Generate ISO/PXE and Actions).
3. **Configured node inventory** — review the inventory targets table (DHCP nodes without IPs show “not yet known”).
4. **Custom IP range** — Start/End fields and calculated target count appear; the inventory table is hidden. Range must stay inside the machine network; Preflight does not auto-sweep an entire subnet.
5. **Run check** (enabled when the range is valid and ICMP is available). Use **Cancel** or **Run again** as needed.

## Security controls (source)

- Validated IPv4 targets only; machine-network scoped; max 256 addresses.
- Rejects loopback, multicast, link-local, broadcast, unspecified, and network/broadcast of the machine CIDR.
- Fixed `/usr/bin/ping` argv array; `shell: false`; no user-supplied command arguments.
- One active sweep at a time; request rate limited; bounded concurrency and timeouts.
- Image packages `iputils` with SUID/SGID and file capabilities stripped (non-root USER 1001 unchanged).

## API (operators / CLI parity)

- `POST /api/openshift-agent/connectivity/targets`
- `POST /api/openshift-agent/connectivity/check` → poll `GET …/operations/:id`
- `POST /api/openshift-agent/connectivity/cancel/:id`

## Verification

- Unit tests (`tests/node-connectivity.test.mjs`): validation, injection prevention, policy vs utility failures, cancel, overlap, rate limit — **mocked ping**.
- Focused e2e with `PREFLIGHT_CONNECTIVITY_STUB=1`: inventory, custom range UX, ISO/PXE path unused.
- **Unverified until image rebuild**: `iputils` present in the runtime image, no elevated bits on `/usr/bin/ping`, live OpenShift restricted-SCC ICMP behavior.
