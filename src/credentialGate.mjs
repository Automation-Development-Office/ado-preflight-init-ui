// Credential gate for Preflight Init. Same rules as the collection's
// roles/bootstrap_generate_playbook_repo/files/ado_credential_gate.py; keep them in step.
//
// It checks what Git will record (the index: tracked files and newly staged files, using the
// staged content) and fails closed on credential file names, private keys, token patterns and
// literal password/token values. Ansible Vault ciphertext, template/variable references and
// clearly synthetic values pass. In the repo profile it also refuses plaintext internal hostnames,
// endpoints and IP addresses in group_vars and configs (rule plaintext-topology; Bootstrap routes them into Vault). Findings name the file, rule and key; they never carry a value.

import { execFileSync } from 'node:child_process';
import { scanYamlTopology } from './topologyRules.mjs';

export const EXIT_FINDINGS = 3;
export const ALLOW_FILE = '.credential-gate-allow';
const MAX_BYTES = 2 * 1024 * 1024;

const FORBIDDEN_NAMES = [
  /^\.?vault[_-]?pass(word)?(\..+)?$/i,
  /^.+\.vault[_-]?pass$/i,
  /^ado-extra-vars\.json$/i,
  /^tmp-ado-preflight-.*\.json$/i,
  /^ado-preflight-.*\.json$/i,
  /^\.env(\..+)?$/i
];
const FIXTURE_NAME = /\.fixture\.(json|ya?ml)$/i;
const ENCRYPTED_PREFLIGHT = /\.json\.vault\.yml$/i;
const LOCKFILES = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.ya?ml|poetry\.lock|Pipfile\.lock|Cargo\.lock|go\.sum)$/;

const TOKEN_PATTERNS = [
  ['github-token', /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g],
  ['github-token', /\bgithub_pat_[A-Za-z0-9_]{40,}\b/g],
  ['gitlab-token', /\bglpat-[A-Za-z0-9_-]{20,}\b/g],
  ['openshift-token', /\bsha256~[A-Za-z0-9_-]{40,}\b/g],
  ['aws-access-key', /\bAKIA[0-9A-Z]{16}\b/g],
  ['slack-token', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g],
  ['jwt', /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}\b/g]
];
const SYNTHETIC_TOKEN = /fake|example|dummy|synthetic|regression|do-not|placeholder|not-secret|test/i;
const PRIVATE_KEY = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----([\s\S]*?)-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----/g;

// No leading word boundary: camelCase names such as userPassword are caught too.
const SECRET_KEY = /(?:password|passwd|passphrase|token|api[_-]?key|private[_-]?key|client[_-]?secret|secret[_-]?key|secret[_-]?access[_-]?key|bind[_-]?credential|bearer)s?$/i;
const KEY_VALUE = /^\s*(?:-\s+)?["']?(?<key>[A-Za-z0-9_.-]+)["']?\s*[:=]\s*(?<value>.*?)\s*,?\s*$/;
const REFERENCE_VALUE = /^(?:\{\{.*\}\}|\$\{.*\}|\$\(.*\)|\$[A-Za-z_][A-Za-z0-9_]*|<[^>]*>|%[sd]|\[redacted\]|\*{3,}|!vault.*|lookup\(.*|vault_[A-Za-z0-9_]+|true|false|null|none|~|\|[-+]?|>[-+]?|always|on_create|on_change|never)$/i;
// Well-known weak passwords (changeme, password123, ...) are NOT markers: they are real values
// someone would try first, so the gate treats them as credentials.
const SYNTHETIC_VALUE = /(?:^|[^a-z])(?:example|fake|dummy|placeholder|synthetic|sample|redacted|yourpassword|your-|molecule|not-secret)(?:$|[^a-z])|^x{3,}$|^0{6,}$|^1234(56)?$/i;

const PROSE_SUFFIXES = ['.md', '.rst', '.txt', '.adoc'];
const STRUCTURED_SUFFIXES = ['.json', '.yml', '.yaml', '.env', '.cfg', '.ini', '.conf', '.toml', '.properties'];
const TOPOLOGY_PATH = /(^|\/)(group_vars|configs)\//;
const TEST_ZONE = /(^|\/)(tests?|molecule|fixtures?|examples?)(\/|$)/i;

/** "repo": generated bootstrap repo or pod checkout, all data. "source": code repository. */
export const PROFILES = ['repo', 'source'];

const basename = p => p.split('/').pop();

export function isLiteralSecret(value) {
  const text = String(value ?? '').trim().replace(/^["']|["']$/g, '').trim();
  if (text.length < 4) return false;
  if (REFERENCE_VALUE.test(text)) return false;
  if (text.includes('{{') || text.includes('${')) return false;
  // An expression (`(x | default(y))`, `lookup(...)`) is code, not a literal.
  if (text.startsWith('(') || /\s\|\s|\w\(.*\)/.test(text)) return false;
  if (SYNTHETIC_VALUE.test(text)) return false;
  return true;
}

function looksReal(value) {
  const text = String(value ?? '').trim().replace(/^["']|["']$/g, '');
  return text.length >= 20 && /[A-Z]/.test(text) && /[a-z]/.test(text) && /[0-9]/.test(text);
}

function globToRegExp(glob) {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0000/g, '.*');
  return new RegExp(`^${escaped}$`);
}

export function parseAllowList(text) {
  return String(text || '')
    .split('\n')
    .map(line => line.trim())
    .filter(line => line && !line.startsWith('#'));
}

function* walkJson(node, trail = '') {
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) yield* walkJson(node[i], `${trail}[${i}]`);
  } else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      const here = trail ? `${trail}.${key}` : key;
      if (value && typeof value === 'object') yield* walkJson(value, here);
      else yield [here, key, value];
    }
  }
}

export function scanText(path, text, { fixture = false, profile = 'repo' } = {}) {
  const findings = [];
  if (text.trimStart().startsWith('$ANSIBLE_VAULT')) return findings;

  for (const [rule, pattern] of TOKEN_PATTERNS) {
    const matches = [...text.matchAll(new RegExp(pattern.source, 'g'))];
    if (matches.some(m => !SYNTHETIC_TOKEN.test(m[0]))) findings.push({ path, rule, detail: 'token pattern' });
  }
  for (const match of text.matchAll(new RegExp(PRIVATE_KEY.source, 'g'))) {
    // A real key body is hundreds of characters; a few characters is a test string.
    if (match[1].replace(/\s/g, '').length >= 64 && !/fake|example|synthetic|placeholder|dummy/i.test(match[1])) {
      findings.push({ path, rule: 'private-key', detail: 'private key block' });
    }
  }

  const lowered = path.toLowerCase();
  if (fixture || PROSE_SUFFIXES.some(s => lowered.endsWith(s))) return findings;
  if (!STRUCTURED_SUFFIXES.some(s => lowered.endsWith(s))) return findings;
  const inTestZone = TEST_ZONE.test(lowered);
  // Only a test directory above group_vars/configs exempts a file. An environment that is itself
  // named test, molecule or examples (group_vars/all/<env>/) is a real environment.
  const topologyScope = TOPOLOGY_PATH.exec(lowered);
  const topologyExempt = !!topologyScope && TEST_ZONE.test(lowered.slice(0, topologyScope.index + 1));
  if (profile === 'repo' && topologyScope && /\.ya?ml$/.test(lowered) && !topologyExempt) {
    for (const { line, key } of scanYamlTopology(text)) {
      findings.push({ path, rule: 'plaintext-topology', detail: `${key} line ${line}` });
    }
  }
  if (profile === 'source' && !lowered.endsWith('.json')) return findings;
  const isSecret = value => isLiteralSecret(value) && (inTestZone ? looksReal(value) : true);

  if (lowered.endsWith('.json')) {
    let document = null;
    try { document = JSON.parse(text); } catch { document = null; }
    if (document !== null) {
      for (const [trail, key, value] of walkJson(document)) {
        if (SECRET_KEY.test(key) && typeof value === 'string' && isSecret(value)) {
          findings.push({ path, rule: 'literal-secret', detail: `${trail} (length ${value.trim().length})` });
        }
      }
      return findings;
    }
  }
  text.split(/\r?\n/).forEach((line, index) => {
    const match = KEY_VALUE.exec(line);
    if (!match) return;
    const { key, value } = match.groups;
    if (SECRET_KEY.test(key) && isSecret(value)) {
      findings.push({ path, rule: 'literal-secret', detail: `${key} line ${index + 1}` });
    }
  });
  return findings;
}

/** `entries` are `{path, blob}`; `readBlob(blob)` returns a Buffer or null. */
export function scanEntries(entries, readBlob, { allow = [], profile = 'repo' } = {}) {
  const allowers = allow.map(globToRegExp);
  const findings = [];
  for (const { path, blob } of entries) {
    const name = basename(path);
    if (LOCKFILES.test(path)) continue;
    const approved = allowers.some(re => re.test(path));
    const fixture = FIXTURE_NAME.test(name);
    const forbidden = FORBIDDEN_NAMES.some(re => re.test(name));
    if (forbidden && !ENCRYPTED_PREFLIGHT.test(name) && !((fixture || approved) && /^ado-preflight-/i.test(name))) {
      findings.push({ path, rule: 'forbidden-file', detail: 'credential file name' });
      continue;
    }
    if (approved) continue;
    const data = readBlob(blob);
    if (!data || data.length > MAX_BYTES || data.subarray(0, 4096).includes(0)) continue;
    findings.push(...scanText(path, data.toString('utf8'), { fixture, profile }));
  }
  return findings;
}

function git(repo, args, input) {
  return execFileSync('git', args, { cwd: repo, input, maxBuffer: 256 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] });
}

export function indexEntries(repo) {
  const raw = git(repo, ['ls-files', '-z', '--stage']).toString('utf8');
  const entries = [];
  for (const record of raw.split('\0')) {
    if (!record) continue;
    const tab = record.indexOf('\t');
    const [mode, blob] = record.slice(0, tab).split(/\s+/);
    if (mode === '160000') continue;
    entries.push({ path: record.slice(tab + 1), blob });
  }
  return entries;
}

/** Files recorded by a commit (what a push would publish). */
export function treeEntries(repo, rev) {
  const raw = git(repo, ['ls-tree', '-r', '-z', rev]).toString('utf8');
  const entries = [];
  for (const record of raw.split('\0')) {
    if (!record) continue;
    const tab = record.indexOf('\t');
    const [, kind, blob] = record.slice(0, tab).split(/\s+/);
    if (kind === 'blob') entries.push({ path: record.slice(tab + 1), blob });
  }
  return entries;
}

export function blobReader(repo) {
  const cache = new Map();
  return blob => {
    if (!cache.has(blob)) {
      try { cache.set(blob, git(repo, ['cat-file', 'blob', blob])); } catch { cache.set(blob, null); }
    }
    return cache.get(blob);
  };
}

/** Scan the Git index of `repo`. Returns `{ok, findings}`. */
export function scanRepo(repo, { profile = 'repo', rev = null } = {}) {
  const read = blobReader(repo);
  const entries = rev ? treeEntries(repo, rev) : indexEntries(repo);
  const allowEntry = entries.find(e => e.path === ALLOW_FILE);
  const allow = allowEntry ? parseAllowList((read(allowEntry.blob) || Buffer.alloc(0)).toString('utf8')) : [];
  const findings = scanEntries(entries, read, { allow, profile });
  return { ok: findings.length === 0, findings };
}

export function formatFindings(findings) {
  return findings.map(f => `  ${f.path}: ${f.rule}: ${f.detail}`).join('\n');
}
