/**
 * Node inventory operations for the Install OpenShift node list: generate, clone, mirror
 * previous and apply to selected.
 *
 * One rule runs through all of them: a setting that is the same across machines (role,
 * network mode, interface names, bond, addressing defaults, labels, taints) may be copied.
 * A value that names one machine (hostname, MAC addresses, static IP, disk, BMC address and
 * credentials, the row id) is never copied. Anything this module does not list as reusable is
 * unique by default, so a field added later cannot start spreading between machines.
 *
 * Every operation is a plan first: it returns the changes it would make and the resulting
 * node list, and changes nothing. The caller shows the plan and applies it.
 *
 * Pure. No I/O. No access to the form state.
 */

/** Reusable settings, by the group a person selects in "Apply to selected". */
export const NODE_FIELD_GROUPS = Object.freeze({
  role: { label: 'Role', fields: ['role'] },
  networkMode: { label: 'Network mode (DHCP or static)', fields: ['networkMode'] },
  interfaces: { label: 'Interface names', fields: ['interfaceName', 'secondaryInterfaceName'] },
  bond: { label: 'Bond (on or off, name, mode)', fields: ['bondEnabled', 'bondName', 'bondMode'] },
  addressing: { label: 'Prefix length, gateway and DNS', fields: ['prefixLength', 'gateway', 'dnsServers'] },
  labelsTaints: { label: 'Labels and taints', fields: ['labels', 'taints'] }
});

export const NODE_GROUP_IDS = Object.freeze(Object.keys(NODE_FIELD_GROUPS));

/** Every reusable field. Role is a reusable setting, but Clone and Mirror keep their own rules for it. */
export const REUSABLE_NODE_FIELDS = Object.freeze(NODE_GROUP_IDS.flatMap((id) => NODE_FIELD_GROUPS[id].fields));

/** Named for documentation and the preview. Not a filter: anything not reusable is unique. */
export const UNIQUE_NODE_FIELDS = Object.freeze([
  'id', 'hostname', 'macAddress', 'secondaryMacAddress', 'ipAddress', 'diskDevice', 'bmcIP'
]);

export const NODE_FIELD_LABELS = Object.freeze({
  role: 'Role',
  networkMode: 'Network',
  interfaceName: 'Interface',
  secondaryInterfaceName: 'Second interface',
  bondEnabled: 'Bond two NICs',
  bondName: 'Bond name',
  bondMode: 'Bond mode',
  prefixLength: 'Prefix length',
  gateway: 'Gateway',
  dnsServers: 'DNS servers',
  labels: 'Labels',
  taints: 'Taints'
});

export const MAX_NODES = 50;

const text = (value) => String(value ?? '').trim();

/** A stable key for a row: its id, or its position when an imported node has none. */
export function nodeKey(node, index) {
  return node?.id ? String(node.id) : `index-${index}`;
}

/** A node as the form creates it. Matches the defaults App.jsx has always used. */
export function blankAgentNode({ id = '', hostname = '', role = 'worker' } = {}) {
  return {
    id,
    hostname,
    role,
    macAddress: '',
    interfaceName: 'eno1',
    bondEnabled: false,
    bondName: 'bond0',
    bondMode: 'active-backup',
    secondaryInterfaceName: 'eno2',
    secondaryMacAddress: '',
    networkMode: 'dhcp',
    ipAddress: '',
    prefixLength: 24,
    gateway: '',
    dnsServers: '',
    diskDevice: '',
    labels: '',
    taints: ''
  };
}

/**
 * The next free hostname. A trailing number is incremented and keeps its zero padding
 * (ocp-m3 gives ocp-m4, node-09 gives node-10). A name without one gets -2, -3 and so on.
 */
export function uniqueHostname(base, existing = []) {
  const taken = new Set(existing.map((name) => text(name).toLowerCase()).filter(Boolean));
  const name = text(base) || 'node';
  const match = name.match(/^(.*?)(\d+)$/);
  const prefix = match ? match[1] : `${name}-`;
  const width = match ? match[2].length : 0;
  let number = match ? Number(match[2]) + 1 : 2;
  for (let guard = 0; guard < 10000; guard += 1, number += 1) {
    const candidate = `${prefix}${String(number).padStart(width, '0')}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `${name}-${Date.now()}`;
}

const copyFields = (target, source, fields, { skipEmpty }) => {
  const changes = [];
  fields.forEach((field) => {
    const value = source[field];
    const isBoolean = typeof value === 'boolean';
    const isNumber = typeof value === 'number' && !Number.isNaN(value);
    const empty = !isBoolean && !isNumber && (value === undefined || value === null || text(value) === '');
    if (empty && skipEmpty) return;
    const next = empty ? '' : value;
    const before = target[field] === undefined || target[field] === null ? (isBoolean ? false : '') : target[field];
    if (before === next || (!isBoolean && String(before) === String(next))) return;
    changes.push({ field, label: NODE_FIELD_LABELS[field] || field, from: before, to: next });
    target[field] = next;
  });
  return changes;
};

/**
 * Clone: a new node from the reusable settings of the source. The source is never touched.
 * Role is kept. Unique values start empty, and the hostname is a free one.
 */
export function cloneNode(source, nodes = [], id = '') {
  const copy = blankAgentNode({ id, role: source?.role === 'master' ? 'master' : 'worker' });
  copyFields(copy, source || {}, REUSABLE_NODE_FIELDS.filter((field) => field !== 'role'), { skipEmpty: false });
  copy.hostname = uniqueHostname(source?.hostname || 'node', nodes.map((node) => node.hostname));
  return copy;
}

/**
 * Mirror previous: what copying the preceding node's reusable settings onto this one would
 * change. Keeps this node's hostname, MAC addresses, IP, disk, BMC values and role. A value
 * the previous node has not filled in is skipped, so mirroring never blanks anything.
 *
 * @returns {{ changes: Array, node: object }}
 */
export function planMirrorPrevious(target, source) {
  const node = { ...target };
  const changes = copyFields(node, source || {}, REUSABLE_NODE_FIELDS.filter((field) => field !== 'role'), { skipEmpty: true });
  return { changes, node };
}

/** Role changes are valid only if the cluster shape stays valid. */
function roleProblem(nodes, topology) {
  const masters = nodes.filter((node) => node.role === 'master').length;
  const workers = nodes.filter((node) => node.role === 'worker').length;
  if (nodes.some((node) => !['master', 'worker'].includes(node.role))) return 'A role must be Control plane or Worker.';
  if (topology === 'sno') {
    if (masters !== 1 || workers > 0) return 'A single node cluster has exactly one control plane node and no workers.';
    return '';
  }
  if (masters < 3) return `That would leave ${masters} control plane node${masters === 1 ? '' : 's'}. A cluster needs at least three.`;
  return '';
}

/**
 * Apply to selected: copy chosen groups of settings from one node to the other selected
 * nodes. The source is not a target. Nothing is copied unless its group is chosen.
 *
 * @param {object} args
 * @param {Array}  args.nodes
 * @param {string} args.sourceKey   nodeKey of the node to copy from
 * @param {string[]} args.targetKeys nodeKeys to copy to
 * @param {string[]} args.groups    keys of NODE_FIELD_GROUPS
 * @param {string} [args.topology]  'ha' | 'sno', for the role check
 * @returns {{ ok: boolean, errors: string[], targets: Array, skipped: Array, nodes: Array }}
 */
export function planApplyToSelected({ nodes = [], sourceKey, targetKeys = [], groups = [], topology = 'ha' }) {
  const errors = [];
  const skipped = [];
  const keyed = nodes.map((node, index) => ({ node, index, key: nodeKey(node, index) }));
  const source = keyed.find((item) => item.key === sourceKey);
  const chosen = [...new Set(groups)].filter((group) => NODE_FIELD_GROUPS[group]);
  if (!source) errors.push('Choose the node to copy from.');
  if (!chosen.length) errors.push('Choose at least one group of settings to copy.');
  const targetItems = keyed.filter((item) => targetKeys.includes(item.key) && item.key !== sourceKey);
  if (!targetItems.length) errors.push('Select at least one other node to apply to.');
  if (errors.length) return { ok: false, errors, targets: [], skipped, nodes };

  const next = nodes.map((node) => ({ ...node }));
  const targets = targetItems.map((item) => ({
    key: item.key, index: item.index, hostname: nodes[item.index].hostname || `Node ${item.index + 1}`, changes: []
  }));

  chosen.forEach((group) => {
    const fields = NODE_FIELD_GROUPS[group].fields;
    if (group === 'role') {
      const trial = next.map((node) => ({ ...node }));
      targetItems.forEach((item) => { trial[item.index].role = source.node.role; });
      const problem = roleProblem(trial, topology);
      if (problem) {
        skipped.push({ group, reason: problem });
        return;
      }
    }
    targets.forEach((target) => {
      target.changes.push(...copyFields(next[target.index], source.node, fields, { skipEmpty: false }));
    });
  });

  return { ok: true, errors, targets, skipped, nodes: next };
}

/**
 * Generate nodes: append control plane nodes and workers with free hostnames, the reusable
 * settings of a template node and every unique value empty.
 *
 * @param {object} args
 * @param {Array}  args.nodes         the current list, kept as is
 * @param {number} args.controlPlane  how many control plane nodes to add
 * @param {number} args.workers       how many workers to add
 * @param {string} [args.masterPrefix]
 * @param {string} [args.workerPrefix]
 * @param {object} [args.template]    node whose reusable settings the new nodes share
 * @param {string} [args.topology]
 * @param {() => string} [args.makeId]
 */
export function generateNodes({
  nodes = [], controlPlane = 0, workers = 0, masterPrefix = 'ocp-m', workerPrefix = 'ocp-w',
  template = null, topology = 'ha', makeId = () => ''
}) {
  const errors = [];
  const cp = Math.max(0, Math.floor(Number(controlPlane) || 0));
  const wk = Math.max(0, Math.floor(Number(workers) || 0));
  if (cp + wk === 0) errors.push('Enter how many control plane nodes or workers to generate.');
  if (nodes.length + cp + wk > MAX_NODES) errors.push(`A cluster is limited to ${MAX_NODES} nodes here.`);
  const existingMasters = nodes.filter((node) => node.role === 'master').length;
  if (topology === 'sno' && (existingMasters + cp > 1 || wk > 0 || nodes.some((node) => node.role === 'worker'))) {
    errors.push('A single node cluster has one control plane node and no workers.');
  }
  const mPrefix = text(masterPrefix) || 'ocp-m';
  const wPrefix = text(workerPrefix) || 'ocp-w';
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(mPrefix) || !/^[a-z0-9][a-z0-9-]*$/i.test(wPrefix)) {
    errors.push('A name pattern may hold letters, digits and dashes.');
  }
  if (errors.length) return { ok: false, errors, nodes, added: [] };

  const names = nodes.map((node) => node.hostname);
  const added = [];
  const make = (role, prefix) => {
    let number = 1;
    const taken = new Set([...names, ...added.map((node) => node.hostname)].map((name) => text(name).toLowerCase()));
    while (taken.has(`${prefix}${number}`.toLowerCase())) number += 1;
    const node = blankAgentNode({ id: makeId(), hostname: `${prefix}${number}`, role });
    if (template) copyFields(node, template, REUSABLE_NODE_FIELDS.filter((field) => field !== 'role'), { skipEmpty: false });
    added.push(node);
  };
  for (let i = 0; i < cp; i += 1) make('master', mPrefix);
  for (let i = 0; i < wk; i += 1) make('worker', wPrefix);
  return { ok: true, errors, nodes: [...nodes, ...added], added };
}

/** One readable line for a value in a preview. */
export function describeNodeValue(value) {
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  const shown = text(value);
  return shown || '(empty)';
}

/* ---------- Inventory row summaries (display only) ---------- */

export const NODE_STATUS = Object.freeze({
  ready: 'Ready',
  needs_configuration: 'Needs configuration',
  invalid: 'Invalid'
});

// Messages the installer validator writes for a value that has not been entered yet.
const MISSING_VALUE = /\b(is|are) required( when [a-z ]+)?\.$/;

/**
 * Row status from the errors the installer validation already reported for this node.
 * This does not validate anything. "Needs configuration" means every reported problem is a
 * value that has not been entered yet. "Invalid" means at least one entered value is wrong
 * (bad format, duplicate, outside the network). No errors means Ready.
 *
 * @param {string[]} errors  errors already attributed to this node by the validator
 * @param {object} node
 * @returns {'ready'|'needs_configuration'|'invalid'}
 */
export function nodeStatus(errors = [], node = {}) {
  if (!errors.length) return 'ready';
  const missing = (error) => {
    const message = String(error);
    if (MISSING_VALUE.test(message)) return true;
    // The validator words an empty gateway as "must be a valid IP address".
    if (/gateway must be a valid IP/.test(message) && !text(node?.gateway)) return true;
    return false;
  };
  return errors.every(missing) ? 'needs_configuration' : 'invalid';
}

/** DHCP, Static or Bond for the inventory row. */
export function nodeNetworkLabel(node = {}) {
  const addressing = node.networkMode === 'static' ? 'Static' : 'DHCP';
  return node.bondEnabled ? `Bond \u00b7 ${addressing}` : addressing;
}

/** One short line naming the NICs (and the address for a static node). */
export function nodeInterfaceSummary(node = {}) {
  const nics = node.bondEnabled
    ? `${text(node.bondName) || 'bond0'}: ${text(node.interfaceName) || '?'} + ${text(node.secondaryInterfaceName) || '?'}`
    : (text(node.interfaceName) || 'no interface');
  if (node.networkMode === 'static') {
    const address = text(node.ipAddress);
    return address ? `${nics} \u00b7 ${address}/${text(node.prefixLength) || '24'}` : `${nics} \u00b7 no IP`;
  }
  return nics;
}

/* ---------- The request behind the row status (no credentials) ---------- */

/** Cluster fields the node status reads. Nothing else is sent while you type. */
export const NODE_VALIDATION_CLUSTER_FIELDS = Object.freeze([
  'topology', 'machine_network_cidr', 'api_vip', 'ingress_vip', 'rendezvous_ip'
]);

/** Node fields the node status reads. */
export const NODE_VALIDATION_NODE_FIELDS = Object.freeze([
  'id', 'hostname', 'role', 'macAddress', 'interfaceName', 'bondEnabled', 'bondName', 'bondMode',
  'secondaryInterfaceName', 'secondaryMacAddress', 'networkMode', 'ipAddress', 'prefixLength',
  'gateway', 'dnsServers', 'diskDevice', 'labels', 'taints'
]);

/**
 * The body for POST /api/openshift-agent/validate-nodes. An allowlist, not a filter: the pull
 * secret, SSH key, proxy URLs, trust bundle, registry mappings and every other setting cannot
 * be in it, whatever the form holds. The server applies the same allowlist again.
 */
export function nodeValidationBody(config = {}) {
  const source = config && typeof config === 'object' ? config : {};
  const body = {};
  NODE_VALIDATION_CLUSTER_FIELDS.forEach((key) => {
    if (source[key] !== undefined && source[key] !== null) body[key] = source[key];
  });
  body.nodes = (Array.isArray(source.nodes) ? source.nodes : []).map((node) => {
    const out = {};
    NODE_VALIDATION_NODE_FIELDS.forEach((key) => {
      if (node?.[key] !== undefined && node?.[key] !== null) out[key] = node[key];
    });
    return out;
  });
  return body;
}

/**
 * Which inventory columns fit, by the inventory's own width in pixels (not the window's):
 * full shows every column, medium drops Interfaces, narrow also moves Role and Network under the
 * hostname, tight also shortens the status and action columns. Unknown width (0) means full.
 */
export const NODE_DENSITY = { full: 960, medium: 800, narrow: 520 };
export function densityForWidth(width) {
  if (!width || width >= NODE_DENSITY.full) return 'full';
  if (width >= NODE_DENSITY.medium) return 'medium';
  if (width >= NODE_DENSITY.narrow) return 'narrow';
  return 'tight';
}
