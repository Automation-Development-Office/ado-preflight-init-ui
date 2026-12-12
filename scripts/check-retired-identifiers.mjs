#!/usr/bin/env node
/**
 * Static gate: retired S1/security identifiers must not remain as live references
 * in application source. Catches "setIncludeSecrets is not defined" class regressions
 * before container replacement.
 *
 * Does not scan tests/ (they may assert rejection of includeSecrets: true).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Identifiers that must not appear as free references in app UI/source after S1 removals. */
const FORBIDDEN = Object.freeze([
  // Plaintext Include Secrets export UI (state setter without declaration crashed production).
  'setIncludeSecrets',
  // Pod Terminal (removed).
  'PodTerminal',
  'setPodTerminalOpen',
  'podTerminalOpen'
]);

const SCAN_DIRS = ['src'];
const EXTENSIONS = new Set(['.js', '.jsx', '.mjs', '.ts', '.tsx']);

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist') continue;
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (EXTENSIONS.has(path.extname(name))) out.push(full);
  }
  return out;
}

const hits = [];
for (const dir of SCAN_DIRS) {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) continue;
  for (const file of walk(abs)) {
    const text = fs.readFileSync(file, 'utf8');
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      // Allow comments that document the retirement.
      if (/^\s*\/\//.test(line) || /^\s*\*/.test(line)) continue;
      for (const id of FORBIDDEN) {
        const re = new RegExp(`\\b${id}\\b`);
        if (re.test(line)) {
          hits.push(`${path.relative(ROOT, file)}:${i + 1}: ${id}`);
        }
      }
    }
  }
}

if (hits.length) {
  console.error('RETIRED IDENTIFIER CHECK FAILED:');
  for (const h of hits) console.error(`  ${h}`);
  console.error('Remove dangling references to retired plaintext export / Pod Terminal APIs.');
  process.exit(1);
}

console.log('Retired identifier check OK (src/)');
