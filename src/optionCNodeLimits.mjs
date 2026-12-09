/**
 * What AutoShift-managed provisioning (Option C) cannot describe about the node inventory (O4.3).
 *
 * The Node Inventory is shared with the Agent-Based Installer, which supports more than the
 * pinned AutoShift cluster-install schema does. A node list that is fine for Method A can be
 * unusable for Option C. This module says which settings those are. It only reads.
 *
 *   - It never changes a node. Switching method keeps every node field as it was.
 *   - It never flattens a bond, drops a NIC or changes addressing to make a list "fit".
 *   - Method A and Method B (Agent-Based Installer) are not affected: their artifacts are built
 *     from the same nodes, unchanged.
 *
 * Each limitation is `blocking`: the pinned schema (`clusterInstall.hosts`,
 * `clusterInstall.networking`) has one interface layout for the cluster, one default route and
 * no bond field. `src/autoshiftValues.mjs` reports the same conditions when it generates values,
 * and tests keep the two in step.
 */

const text = (value) => String(value ?? '').trim();

const nameOf = (node, index) => text(node?.hostname) || `node ${index + 1}`;

/**
 * @param {object} agent  `openshift.agent_installer`
 * @returns {Array<{ id: string, title: string, detail: string, nodes: string[], blocking: boolean, fix: string }>}
 */
export function optionCNodeLimitations(agent) {
  const nodes = Array.isArray(agent?.nodes) ? agent.nodes : [];
  const out = [];
  if (!nodes.length) return out;

  const bonded = nodes.map((node, index) => ({ node, index })).filter(({ node }) => node?.bondEnabled === true);
  if (bonded.length) {
    out.push({
      id: 'bonded-interfaces',
      title: 'Bonded NICs',
      detail: 'AutoShift cluster install has no bond field, so a bond cannot be described.',
      nodes: bonded.map(({ node, index }) => nameOf(node, index)),
      blocking: true,
      fix: 'Turn bonding off for AutoShift provisioning, or add the bond to your values file by hand. The node settings are kept as they are.'
    });
  }

  const staticNodes = nodes.filter((node) => node?.networkMode === 'static');
  if (staticNodes.length > 0 && staticNodes.length < nodes.length) {
    const dhcp = nodes.map((node, index) => ({ node, index })).filter(({ node }) => node?.networkMode !== 'static');
    out.push({
      id: 'mixed-addressing',
      title: 'Mixed DHCP and static addressing',
      detail: 'AutoShift describes one interface layout for the whole cluster, so every node must be static or every node must be DHCP.',
      nodes: dhcp.map(({ node, index }) => nameOf(node, index)),
      blocking: true,
      fix: 'Make all nodes DHCP or all nodes static. Nodes are not changed for you. Method A accepts a mix.'
    });
  }

  // Interface layout and route are only compared when every node is static (the mixed case is
  // already reported above and has no layout to compare).
  if (staticNodes.length > 0 && staticNodes.length === nodes.length) {
    const names = [...new Set(staticNodes.map((node) => text(node.interfaceName) || 'eno1'))];
    if (names.length > 1) {
      out.push({
        id: 'different-interface-names',
        title: 'Different interface names',
        detail: `Static nodes use different interface names (${names.join(', ')}). AutoShift describes one interface layout for the cluster.`,
        nodes: staticNodes.map((node) => nameOf(node, nodes.indexOf(node))),
        blocking: true,
        fix: 'Use one interface name on every static node.'
      });
    }
    const gateways = [...new Set(staticNodes.map((node) => text(node.gateway)).filter(Boolean))];
    if (gateways.length > 1) {
      out.push({
        id: 'different-gateways',
        title: 'Different gateways',
        detail: `Static nodes use different gateways (${gateways.join(', ')}). AutoShift takes one default route for the cluster.`,
        nodes: staticNodes.map((node) => nameOf(node, nodes.indexOf(node))),
        blocking: true,
        fix: 'Use one gateway for the cluster.'
      });
    }
  }
  return out;
}

/** One line per limitation, for a validator. Never quotes a value other than host names. */
export function optionCNodeLimitationMessages(agent) {
  return optionCNodeLimitations(agent).map((item) => `${item.title} on ${item.nodes.join(', ')}: ${item.detail} ${item.fix}`);
}
