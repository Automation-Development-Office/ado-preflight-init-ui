/**
 * NIC bonding for Agent-based Installer hosts: the modes Preflight offers, what each needs from
 * the switch, and the checks that keep the preview and the exported agent-config.yaml consistent.
 *
 * The NMState itself is written by `buildHostNetworkConfig` in server.js. This module does not
 * write NMState. It validates the bond settings a person typed and, separately, verifies the
 * NMState that was generated, so a UI field can never produce a bond the generator does not
 * write. It adds no bond option beyond `mode` and the `miimon` the generator already sets.
 *
 * What "supported" means here. NMState's `link-aggregation.mode` accepts seven kernel bonding
 * modes. Preflight offers the five that the Red Hat Agent-based Installer documentation and
 * the OpenShift networking documentation describe for bare metal hosts. `balance-rr` and
 * `broadcast` are accepted when they are already saved, with a warning, because Preflight has
 * not verified them for the Agent-based Installer. Anything else is an error.
 *
 * Pure. No I/O.
 */

/** Modes offered in the form, in the order they are shown. */
export const BOND_MODES = Object.freeze([
  {
    value: 'active-backup',
    label: 'active-backup (one NIC carries traffic, the other takes over)',
    switch: 'No switch configuration. The two NICs may go to different switches.'
  },
  {
    value: '802.3ad',
    label: '802.3ad (LACP)',
    switch: 'The switch ports for both NICs must be configured as one LACP port channel before the host boots. See the LACP note.'
  },
  {
    value: 'balance-xor',
    label: 'balance-xor',
    switch: 'The switch ports normally need a static (non-LACP) port channel.'
  },
  {
    value: 'balance-tlb',
    label: 'balance-tlb (adaptive transmit load balancing)',
    switch: 'No switch configuration.'
  },
  {
    value: 'balance-alb',
    label: 'balance-alb (adaptive load balancing)',
    switch: 'No switch configuration.'
  }
]);

/** Accepted by NMState, not verified for the Agent-based Installer. Allowed with a warning. */
export const UNVERIFIED_BOND_MODES = Object.freeze(['balance-rr', 'broadcast']);

export const ACCEPTED_BOND_MODES = Object.freeze([...BOND_MODES.map((mode) => mode.value), ...UNVERIFIED_BOND_MODES]);

export const LACP_NOTE = '802.3ad (LACP) only works when the switch ports for both NICs are configured as one LACP port channel. If they are not, the bond has no link partner and the host can come up with no network, so it cannot download its image or reach the rendezvous host. Preflight cannot check the switch. Use active-backup if you are not sure.';

const text = (value) => String(value ?? '').trim();

export function normalizeBondMode(mode) {
  return text(mode).toLowerCase() || 'active-backup';
}

/** An interface name Linux accepts: 1 to 15 characters, no spaces or slashes. */
export function isValidInterfaceName(name) {
  return /^[A-Za-z0-9_.:-]{1,15}$/.test(text(name)) && !/^\.{1,2}$/.test(text(name));
}

/**
 * Checks on the bond fields of one node. Only what the form can get wrong: it does not repeat
 * the required-field messages validateAgentInstaller already writes.
 *
 * @returns {{ errors: string[], warnings: string[] }}
 */
export function checkBondSettings(node, label = 'node') {
  const errors = [];
  const warnings = [];
  if (node?.bondEnabled !== true) return { errors, warnings };

  const first = text(node.interfaceName);
  const second = text(node.secondaryInterfaceName);
  const bond = text(node.bondName);
  const mode = normalizeBondMode(node.bondMode);

  if (bond && !isValidInterfaceName(bond)) {
    errors.push(`${label} bond name "${bond}" is not a valid interface name. Use up to 15 letters, digits, dots, dashes or underscores, for example bond0.`);
  }
  if (bond && (bond === first || bond === second)) {
    errors.push(`${label} bond name must differ from its physical interfaces (${[first, second].filter(Boolean).join(' and ')}).`);
  }
  if (first && !isValidInterfaceName(first)) {
    errors.push(`${label} interface name "${first}" is not a valid interface name.`);
  }
  if (second && !isValidInterfaceName(second)) {
    errors.push(`${label} second interface name "${second}" is not a valid interface name.`);
  }
  if (text(node.bondMode) && !ACCEPTED_BOND_MODES.includes(mode)) {
    errors.push(`${label} bond mode "${text(node.bondMode)}" is not one Preflight writes. Use ${BOND_MODES.map((item) => item.value).join(', ')}.`);
  } else if (UNVERIFIED_BOND_MODES.includes(mode)) {
    warnings.push(`${label} bond mode ${mode} is accepted by NMState, but Preflight has not verified it for the Agent-based Installer. Prefer active-backup or 802.3ad.`);
  }
  return { errors, warnings };
}

/** The switch requirement, once per mode, for a list of nodes. */
export function bondModeWarnings(nodes) {
  const warnings = [];
  const modes = new Set((nodes || []).filter((node) => node?.bondEnabled === true).map((node) => normalizeBondMode(node.bondMode)));
  if (modes.has('802.3ad')) warnings.push(LACP_NOTE);
  if (modes.has('balance-xor')) {
    warnings.push('balance-xor usually needs the two switch ports in a static port channel. Preflight cannot check the switch.');
  }
  return warnings;
}

const interfaceByName = (config, name) => (config?.interfaces || []).find((item) => item.name === name);
const hasAddress = (item) => item?.ipv4?.enabled === true && (item.ipv4.dhcp === true || (item.ipv4.address || []).length > 0);

/**
 * Verify generated NMState (the `networkConfig` of one host) for internal consistency.
 * These are properties of the generated document, so a failure is a Preflight defect or an
 * input that slipped past the field checks.
 *
 * @returns {string[]} problems, empty when consistent
 */
export function verifyBondNetworkConfig(networkConfig, label = 'node') {
  const problems = [];
  const interfaces = networkConfig?.interfaces || [];
  const bonds = interfaces.filter((item) => item.type === 'bond');
  if (!bonds.length) return problems;
  if (bonds.length > 1) problems.push(`${label} has more than one bond interface.`);
  const names = interfaces.map((item) => item.name);
  if (new Set(names).size !== names.length) problems.push(`${label} NMState repeats an interface name.`);

  bonds.forEach((bond) => {
    const aggregation = bond['link-aggregation'] || {};
    const ports = aggregation.port || [];
    if (ports.length !== 2 || new Set(ports).size !== 2) {
      problems.push(`${label} bond ${bond.name} must have exactly two distinct ports.`);
    }
    if (!ACCEPTED_BOND_MODES.includes(aggregation.mode)) {
      problems.push(`${label} bond ${bond.name} has an unsupported mode.`);
    }
    ports.forEach((port) => {
      const slave = interfaceByName(networkConfig, port);
      if (!slave) {
        problems.push(`${label} bond port ${port} has no interface entry.`);
      } else if (slave.type !== 'ethernet') {
        problems.push(`${label} bond port ${port} is not an ethernet interface.`);
      } else if (hasAddress(slave) || slave.ipv4?.dhcp === true) {
        problems.push(`${label} bond port ${port} has an IP configuration. Addresses belong on the bond.`);
      }
    });
    if (!hasAddress(bond)) problems.push(`${label} bond ${bond.name} has no IPv4 addressing (DHCP or static).`);
  });

  const withAddress = interfaces.filter((item) => item.type !== 'bond' && hasAddress(item));
  if (withAddress.length) {
    problems.push(`${label} has an IP on ${withAddress.map((item) => item.name).join(', ')} next to the bond.`);
  }
  const hops = (networkConfig.routes?.config || []).map((route) => route['next-hop-interface']);
  hops.forEach((hop) => {
    if (!bonds.some((bond) => bond.name === hop)) problems.push(`${label} default route leaves through ${hop}, not the bond.`);
  });
  return problems;
}
