/**
 * Node connectivity check — address validation and inventory target selection.
 *
 * ICMP execution lives in nodeConnectivityService.mjs. This module stays pure so
 * unit tests cover range bounds, machine-network restriction, and inventory
 * derivation without spawning ping.
 */

export const CONNECTIVITY_MAX_ADDRESSES = 256;
export const CONNECTIVITY_DEFAULT_CONCURRENCY = 8;
export const CONNECTIVITY_PING_TIMEOUT_MS = 1000;

/** Shown when the runtime policy blocks unprivileged ICMP (expected in restricted SCC). */
export const ICMP_POLICY_UNAVAILABLE_MESSAGE =
  'ICMP connectivity checks are unavailable under the current container security policy. No security configuration changes are required to continue installation.';

/** Shown when /usr/bin/ping is missing from the image. */
export const ICMP_UTILITY_UNAVAILABLE_MESSAGE =
  'Connectivity utility unavailable: /usr/bin/ping is not present in this Preflight image.';

const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export function text(value) {
  return String(value == null ? '' : value).trim();
}

export function parseIpv4(value) {
  const match = IPV4_RE.exec(text(value));
  if (!match) return null;
  const parts = match.slice(1).map(Number);
  if (parts.some((part) => part > 255)) return null;
  return parts.join('.');
}

export function ipv4ToInt(value) {
  const ip = parseIpv4(value);
  if (!ip) return null;
  const parts = ip.split('.').map(Number);
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

export function intToIpv4(value) {
  const n = value >>> 0;
  return `${(n >>> 24) & 255}.${(n >>> 16) & 255}.${(n >>> 8) & 255}.${n & 255}`;
}

/**
 * Destinations that must never be pinged (user targets or expanded ranges).
 * Probe/capability checks may still use loopback internally — that path never
 * accepts user-supplied addresses.
 */
export function isForbiddenDestination(value) {
  const address = ipv4ToInt(value);
  if (address === null) return true;
  // 0.0.0.0 unspecified
  if (address === 0) return true;
  // 255.255.255.255 limited broadcast
  if (address === 0xffffffff) return true;
  // 127.0.0.0/8 loopback
  if ((address >>> 24) === 127) return true;
  // 169.254.0.0/16 link-local
  if ((address >>> 16) === 0xa9fe) return true;
  // 224.0.0.0/4 multicast
  if ((address >>> 28) === 0xe) return true;
  return false;
}

export function forbiddenDestinationMessage(ip) {
  return `Address ${text(ip) || '(invalid)'} is not allowed (loopback, multicast, link-local, broadcast, and unspecified destinations are rejected).`;
}

export function parseCidr(cidr) {
  const raw = text(cidr);
  const slash = raw.indexOf('/');
  if (slash < 0) return null;
  const base = ipv4ToInt(raw.slice(0, slash));
  const prefix = Number(raw.slice(slash + 1));
  if (base === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null;
  const size = 2 ** (32 - prefix);
  const start = Math.floor(base / size) * size;
  return { cidr: `${intToIpv4(start)}/${prefix}`, start, end: start + size - 1, prefix };
}

export function ipInCidr(ip, cidr) {
  const address = ipv4ToInt(ip);
  const range = typeof cidr === 'object' && cidr ? cidr : parseCidr(cidr);
  if (address === null || !range) return false;
  return address >= range.start && address <= range.end;
}

/**
 * Build inventory-derived connectivity targets from agent_installer form values.
 * Deduplicates by IP. DHCP nodes without an address are listed as unknown (not pinged).
 */
export function buildInventoryTargets(config = {}) {
  const nodes = Array.isArray(config.nodes) ? config.nodes : [];
  const machineNetwork = parseCidr(config.machine_network_cidr);
  const seen = new Set();
  const targets = [];

  const push = ({ ip, hostname, role, source, known }) => {
    const address = known ? parseIpv4(ip) : '';
    if (known) {
      if (!address || seen.has(address)) return;
      seen.add(address);
    }
    targets.push({
      ip: address || null,
      hostname: text(hostname) || null,
      role: text(role) || null,
      source,
      known: Boolean(known && address),
      note: known && address
        ? null
        : 'IP address is not yet known'
    });
  };

  nodes.forEach((node, index) => {
    const hostname = text(node?.hostname) || `Node ${index + 1}`;
    const role = text(node?.role) || null;
    const staticIp = parseIpv4(node?.ipAddress);
    const isStatic = text(node?.networkMode).toLowerCase() === 'static';
    if (isStatic && staticIp) {
      push({
        ip: staticIp,
        hostname,
        role,
        source: 'node',
        known: true
      });
    } else {
      push({
        ip: null,
        hostname,
        role,
        source: 'node',
        known: false
      });
    }
  });

  const rendezvous = parseIpv4(config.rendezvous_ip);
  if (rendezvous && !seen.has(rendezvous)) {
    const owner = nodes.find((node) => parseIpv4(node?.ipAddress) === rendezvous);
    push({
      ip: rendezvous,
      hostname: text(owner?.hostname) || 'Rendezvous',
      role: text(owner?.role) || 'rendezvous',
      source: 'rendezvous',
      known: true
    });
  }

  return {
    machineNetworkCidr: machineNetwork?.cidr || text(config.machine_network_cidr) || null,
    machineNetwork,
    targets,
    knownAddresses: targets.filter((row) => row.known).map((row) => row.ip),
    unknownCount: targets.filter((row) => !row.known).length
  };
}

/**
 * Suggest a custom range from known inventory addresses (min–max). Never the whole subnet.
 */
export function suggestCustomRange(knownAddresses = []) {
  const ints = knownAddresses.map(ipv4ToInt).filter((value) => value !== null).sort((a, b) => a - b);
  if (!ints.length) return { start: null, end: null };
  return { start: intToIpv4(ints[0]), end: intToIpv4(ints[ints.length - 1]) };
}

/**
 * Validate and expand a custom inclusive IPv4 range.
 * Must stay inside the machine network when that CIDR is known.
 * Hard cap: CONNECTIVITY_MAX_ADDRESSES.
 */
export function expandCustomRange({ start, end, machineNetworkCidr } = {}) {
  const startIp = parseIpv4(start);
  const endIp = parseIpv4(end);
  if (!startIp || !endIp) {
    return {
      ok: false,
      code: 'invalid-address',
      message: 'Enter valid IPv4 start and end addresses (example: 192.168.2.10–192.168.2.19).'
    };
  }
  const startInt = ipv4ToInt(startIp);
  const endInt = ipv4ToInt(endIp);
  if (startInt > endInt) {
    return {
      ok: false,
      code: 'range-order',
      message: 'The start address must be less than or equal to the end address.'
    };
  }
  const count = endInt - startInt + 1;
  if (count > CONNECTIVITY_MAX_ADDRESSES) {
    return {
      ok: false,
      code: 'range-too-large',
      message: `Custom ranges are limited to ${CONNECTIVITY_MAX_ADDRESSES} addresses. Narrow the start and end.`
    };
  }
  const network = parseCidr(machineNetworkCidr);
  if (!network) {
    return {
      ok: false,
      code: 'machine-network-required',
      message: 'Set the machine network CIDR before running a custom IP range check.'
    };
  }
  if (!ipInCidr(startIp, network) || !ipInCidr(endIp, network)) {
    return {
      ok: false,
      code: 'outside-machine-network',
      message: `Addresses must fall inside the configured machine network (${network.cidr}).`
    };
  }
  const addresses = [];
  for (let value = startInt; value <= endInt; value += 1) {
    const ip = intToIpv4(value);
    if (isForbiddenDestination(ip)) {
      return {
        ok: false,
        code: 'forbidden-destination',
        message: forbiddenDestinationMessage(ip)
      };
    }
    if (network.prefix < 31 && (value === network.start || value === network.end)) {
      return {
        ok: false,
        code: 'forbidden-destination',
        message: `Address ${ip} is the network or broadcast address for ${network.cidr} and cannot be checked.`
      };
    }
    addresses.push(ip);
  }
  return { ok: true, start: startIp, end: endIp, addresses, count };
}

/**
 * Resolve the address list that will be pinged for a check request.
 * mode: inventory | custom
 */
export function resolveCheckPlan(config = {}, options = {}) {
  const inventory = buildInventoryTargets(config);
  const mode = text(options.mode || 'inventory').toLowerCase() === 'custom' ? 'custom' : 'inventory';
  const suggested = suggestCustomRange(inventory.knownAddresses);

  if (mode === 'custom') {
    const expanded = expandCustomRange({
      start: options.start || suggested.start,
      end: options.end || suggested.end,
      machineNetworkCidr: inventory.machineNetworkCidr
    });
    if (!expanded.ok) {
      return { ok: false, mode, inventory, suggested, error: expanded };
    }
    const byIp = new Map(inventory.targets.filter((row) => row.known).map((row) => [row.ip, row]));
    const targets = expanded.addresses.map((ip) => {
      const known = byIp.get(ip);
      return {
        ip,
        hostname: known?.hostname || null,
        role: known?.role || null,
        source: known?.source || 'custom',
        known: true,
        note: null
      };
    });
    return {
      ok: true,
      mode,
      inventory,
      suggested,
      targets,
      pingAddresses: expanded.addresses,
      skippedUnknown: []
    };
  }

  const pingAddresses = inventory.knownAddresses.slice();
  if (!pingAddresses.length) {
    return {
      ok: false,
      mode,
      inventory,
      suggested,
      error: {
        code: 'no-known-addresses',
        message: 'No configured node IP addresses or rendezvous IP are available to check. Enter static IPs, set the rendezvous IP, or use a custom range.'
      }
    };
  }
  const forbidden = pingAddresses.filter((ip) => isForbiddenDestination(ip));
  if (forbidden.length) {
    return {
      ok: false,
      mode,
      inventory,
      suggested,
      error: {
        code: 'forbidden-destination',
        message: forbiddenDestinationMessage(forbidden[0])
      }
    };
  }
  // Still restrict inventory pings to the machine network when CIDR is known.
  if (inventory.machineNetwork) {
    const net = inventory.machineNetwork;
    const outside = pingAddresses.filter((ip) => !ipInCidr(ip, net));
    if (outside.length) {
      return {
        ok: false,
        mode,
        inventory,
        suggested,
        error: {
          code: 'outside-machine-network',
          message: `These inventory addresses fall outside the machine network (${inventory.machineNetworkCidr}): ${outside.join(', ')}.`
        }
      };
    }
    if (net.prefix < 31) {
      const netOrBcast = pingAddresses.filter((ip) => {
        const n = ipv4ToInt(ip);
        return n === net.start || n === net.end;
      });
      if (netOrBcast.length) {
        return {
          ok: false,
          mode,
          inventory,
          suggested,
          error: {
            code: 'forbidden-destination',
            message: `Address ${netOrBcast[0]} is the network or broadcast address for ${net.cidr} and cannot be checked.`
          }
        };
      }
    }
  }
  if (pingAddresses.length > CONNECTIVITY_MAX_ADDRESSES) {
    return {
      ok: false,
      mode,
      inventory,
      suggested,
      error: {
        code: 'range-too-large',
        message: `Inventory checks are limited to ${CONNECTIVITY_MAX_ADDRESSES} addresses.`
      }
    };
  }
  return {
    ok: true,
    mode,
    inventory,
    suggested,
    targets: inventory.targets.filter((row) => row.known),
    pingAddresses,
    skippedUnknown: inventory.targets.filter((row) => !row.known)
  };
}
