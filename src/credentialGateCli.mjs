#!/usr/bin/env node
// node src/credentialGateCli.mjs [--repo DIR] [--profile repo|source] [--rev COMMIT ...]
// Exit 0 clean, 3 findings, 2 usage/git error. Never prints a credential value.
import { resolve } from 'node:path';
import { EXIT_FINDINGS, PROFILES, formatFindings, scanRepo } from './credentialGate.mjs';

const args = process.argv.slice(2);
const option = name => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const revs = args.flatMap((arg, at) => (arg === '--rev' ? [args[at + 1]] : []));
const profile = option('--profile') || 'repo';
if (!PROFILES.includes(profile)) {
  console.error(`unknown --profile ${profile} (use ${PROFILES.join(' or ')})`);
  process.exit(2);
}
const repo = resolve(option('--repo') || '.');
try {
  const results = (revs.length ? revs : [null]).map(rev => scanRepo(repo, { profile, rev }));
  const findings = results.flatMap(r => r.findings);
  const ok = findings.length === 0;
  if (ok) {
    console.log('credential gate: no credential files or literal secrets in the index');
    process.exit(0);
  }
  console.error('CREDENTIAL GATE: refusing to commit or push. Real credentials must not enter Git.');
  console.error(formatFindings(findings));
  console.error('Remove these files from the index (git rm --cached), keep secrets in Ansible Vault or the runtime, '
    + 'and list reviewed synthetic fixtures in .credential-gate-allow.');
  if (findings.some(f => f.rule === 'plaintext-topology')) {
    console.error('plaintext-topology: internal hostnames and endpoints must be Vault-encrypted. Re-run Bootstrap with '
      + 'vault encryption on (it routes them into the vault files), or run ado_topology.py migrate.');
  }
  process.exit(EXIT_FINDINGS);
} catch (err) {
  console.error(`credential gate could not read the repository: ${err.message}`);
  process.exit(2);
}
