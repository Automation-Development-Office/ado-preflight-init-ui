// What counts as internal infrastructure topology. JavaScript port of the collection's
// roles/bootstrap_generate_playbook_repo/files/ado_topology_rules.py; keep them in step.
// (tests/topology-gate.test.mjs runs both on one corpus and compares the answers.)
//
// Internal hostnames, domains, API endpoints, SMTP relays, IP addresses and LDAP base DNs show
// how an environment is built. Bootstrap routes them into Ansible Vault; the credential gate
// refuses to commit or push them in plaintext. Nothing here returns or prints a value.

export const REF_PREFIX = 'vault_topology_';

const KEY_TOKENS = new Set([
  'host', 'hosts', 'hostname', 'hostnames', 'fqdn', 'fqdns', 'domain', 'domains',
  'server', 'servers', 'address', 'addresses', 'addr', 'ip', 'ips', 'url', 'urls',
  'uri', 'uris', 'endpoint', 'endpoints', 'issuer', 'relay', 'gateway', 'nameserver',
  'nameservers', 'dns', 'cidr', 'registry', 'registries', 'proxy', 'mirror'
]);

const URL_SCHEMES = new Set([
  'http', 'https', 'ldap', 'ldaps', 'smtp', 'smtps', 'tcp', 'ssh', 'git', 'redis', 'rediss', 'postgres',
  'postgresql', 'mysql', 'mongodb', 'amqp', 'amqps', 'kafka', 'nfs', 'wss', 'ws', 'ftp', 'sftp'
]);
const URL_RE = /^(?<scheme>[A-Za-z][A-Za-z0-9+.-]*):\/\/(?:[^/@\s]+@)?(?<host>\[[0-9A-Fa-f:]+\]|[^/:?#\s]+)(?::\d+)?(?:[/?#]\S*)?$/;
const HOSTNAME_RE = /^(?=.{4,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}(?::\d{1,5})?$/;
const LDAP_DN_RE = /^(?:[A-Za-z]+=[^,]+,\s*)*dc=[^,]+(?:,\s*dc=[^,]+)+$/i;
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}(?:\/\d{1,2})?(?::\d{1,5})?$/;

const PUBLIC_SUFFIXES = [
  'redhat.com', 'redhat.io', 'openshift.com', 'ansible.com', 'quay.io', 'docker.io',
  'github.com', 'githubusercontent.com', 'gitlab.com', 'k8s.io', 'kubernetes.io', 'pypi.org'
];
const PLACEHOLDER_SUFFIXES = [
  'example.com', 'example.org', 'example.net', 'example.edu', 'example.internal',
  '.example', '.test', '.invalid', '.localhost', '.svc', '.svc.cluster.local', '.cluster.local'
];
const PLACEHOLDER_HOSTS = new Set(['localhost', 'localhost.localdomain']);
const COLLECTION_NAMESPACES = new Set(['ansible', 'infra', 'redhat', 'community', 'kubernetes', 'containers', 'amazon', 'awx']);
const COLLECTION_NAMES = new Set([
  'builtin', 'posix', 'utils', 'netcommon', 'windows', 'controller', 'hub', 'eda', 'platform', 'general', 'crypto',
  'docker', 'podman', 'core', 'k8s', 'openshift', 'operator', 'satellite', 'aws', 'cloud', 'rhel', 'ocp'
]);
const FILE_EXTENSIONS = new Set([
  'yml', 'yaml', 'json', 'txt', 'conf', 'cfg', 'ini', 'toml', 'py', 'sh', 'j2', 'jinja', 'crt', 'pem', 'key',
  'cer', 'csr', 'md', 'xml', 'csv', 'log', 'tar', 'gz', 'tgz', 'zip', 'html', 'js', 'css', 'rpm', 'iso', 'qcow2',
  'img', 'sql', 'service', 'repo', 'env', 'pub', 'p12', 'jks', 'der'
]);

export function hostOf(value) {
  const text = String(value).trim();
  const match = URL_RE.exec(text);
  let host = match ? match.groups.host : text;
  if (host.startsWith('[')) return host.replace(/^\[|\]$/g, '').toLowerCase();
  if (host.split(':').length - 1 === 1) host = host.split(':')[0];
  return host.toLowerCase().replace(/\.+$/, '');
}

function inSuffixes(host, suffixes) {
  return suffixes.some(suffix => {
    const bare = suffix.replace(/^\./, '');
    return host === bare || host.endsWith(`.${bare}`);
  });
}

function validOctets(text) {
  const parts = text.split('.');
  return parts.length === 4 && parts.every(p => /^\d{1,3}$/.test(p) && Number(p) <= 255);
}

export function isPlaceholderHost(host) {
  if (PLACEHOLDER_HOSTS.has(host) || inSuffixes(host, PLACEHOLDER_SUFFIXES)) return true;
  if (host === '::1' || host === '::') return true;
  if (validOctets(host)) return host.startsWith('127.') || host === '0.0.0.0';
  return false;
}

export function isPublicHost(host) {
  return inSuffixes(host, PUBLIC_SUFFIXES);
}

export function keyWords(key) {
  const spaced = String(key).replace(/([a-z0-9])([A-Z])/g, '$1_$2');
  return new Set(spaced.toLowerCase().split(/[^A-Za-z0-9]+/).filter(Boolean));
}

export function keyHintsTopology(key) {
  for (const word of keyWords(key)) if (KEY_TOKENS.has(word)) return true;
  return false;
}

function validIpv4(text) {
  return validOctets(text.split('/')[0].split(':')[0]);
}

// 10.0.0.1-10.0.0.9, 10.0.0.100-200 or "10.0.0.1, 10.0.0.2": a range or list of addresses.
function isIpSequence(text) {
  const parts = text.split(/\s*[-,;]\s*|\s+/).filter(Boolean);
  if (parts.length < 2) return false;
  const addresses = parts.filter(part => part.includes('.'));
  if (!addresses.length || !addresses.every(part => validIpv4(part) && IPV4_RE.test(part))) return false;
  if (!parts.every(part => part.includes('.') || /^\d{1,3}$/.test(part))) return false;
  return !addresses.every(part => isPlaceholderHost(hostOf(part)));
}

// "dns1.corp.example.net, dns2.corp.example.net": a list of host names (host-like keys only).
function isHostList(text) {
  const parts = text.split(/\s*[,;]\s*|\s+/).filter(Boolean);
  if (parts.length < 2 || !parts.every(part => HOSTNAME_RE.test(part))) return false;
  return parts.some(part => !isPlaceholderHost(hostOf(part)) && !isPublicHost(hostOf(part)));
}

export function isTopologyValue(value, keyHint = false) {
  if (typeof value !== 'string') return false;
  const text = value.trim();
  if (!text || text.length > 2048 || text.includes('{{') || text.includes('{%') || text.includes('\n')) return false;
  if (LDAP_DN_RE.test(text)) {
    return !isPlaceholderHost(text.toLowerCase().replaceAll('dc=', '').replaceAll(',', '.'));
  }
  const url = URL_RE.exec(text);
  if (url && URL_SCHEMES.has(url.groups.scheme.toLowerCase())) {
    const host = hostOf(text);
    return Boolean(host) && !isPlaceholderHost(host) && !isPublicHost(host);
  }
  if (IPV4_RE.test(text) && validIpv4(text)) return !isPlaceholderHost(hostOf(text));
  if (isIpSequence(text)) return true;
  if (keyHint && isHostList(text)) return true;
  if (keyHint && HOSTNAME_RE.test(text)) {
    const host = hostOf(text);
    const labels = host.split('.');
    if (FILE_EXTENSIONS.has(labels[labels.length - 1])) return false;
    if (labels.length === 3 && COLLECTION_NAMESPACES.has(labels[0]) && COLLECTION_NAMES.has(labels[1])) return false;
    return !isPlaceholderHost(host) && !isPublicHost(host);
  }
  return false;
}

const KEY_LINE = /^(?<indent>\s*)(?<dash>-\s+)?["']?(?<key>[A-Za-z0-9_.-]+)["']?\s*:(?:\s+(?<value>.*?))?\s*$/;
const ITEM_LINE = /^(?<indent>\s*)-\s+(?<value>.*?)\s*$/;

function unquote(value) {
  const text = value.trim();
  if (text.length >= 2 && text[0] === text[text.length - 1] && (text[0] === "'" || text[0] === '"')) return text.slice(1, -1);
  return text;
}

/** Plaintext topology values in YAML text as `{ line, key }`. Values are never returned. */
export function scanYamlTopology(text) {
  const found = [];
  const ancestors = []; // [indent, key] for keys that open a block
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const stripped = line.trim();
    if (!stripped || stripped.startsWith('#') || stripped === '---' || stripped === '...') continue;
    const keyMatch = KEY_LINE.exec(line);
    if (keyMatch) {
      const { indent: lead, dash, key } = keyMatch.groups;
      const indent = lead.length + (dash ? dash.length : 0);
      while (ancestors.length && ancestors[ancestors.length - 1][0] >= indent) ancestors.pop();
      const value = keyMatch.groups.value;
      if (value === undefined || value === '') {
        ancestors.push([indent, key]);
        continue;
      }
      if ('|>[{&*!'.includes(value[0])) continue;
      const hint = keyHintsTopology(key) || ancestors.some(([, name]) => keyHintsTopology(name));
      if (isTopologyValue(unquote(value), hint)) found.push({ line: i + 1, key });
      continue;
    }
    const item = ITEM_LINE.exec(line);
    if (item) {
      const indent = item.groups.indent.length;
      while (ancestors.length && ancestors[ancestors.length - 1][0] > indent) ancestors.pop();
      const value = item.groups.value;
      if (!value || '|>[{&*!'.includes(value[0])) continue;
      const hint = ancestors.some(([, name]) => keyHintsTopology(name));
      if (isTopologyValue(unquote(value), hint)) {
        found.push({ line: i + 1, key: ancestors.length ? ancestors[ancestors.length - 1][1] : '-' });
      }
    }
  }
  return found;
}
