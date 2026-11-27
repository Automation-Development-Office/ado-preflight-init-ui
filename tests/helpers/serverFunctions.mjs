/**
 * Load real top-level functions from server.js into a vm sandbox.
 *
 * server.js has no exports and starts listening on import, so tests that must prove the
 * *server's* behavior (not a hand-copied mirror) extract the named function plus every
 * top-level function it transitively calls, and run that source unchanged.
 *
 * Limits, on purpose:
 * - Only top-level `function name(` declarations that close with a `}` in column 0.
 * - Top-level constants and requires are NOT carried over. A function that needs one throws
 *   ReferenceError, so the test fails loudly instead of silently using a stub.
 * - The sandbox has no fs, network, or process access.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SERVER_SOURCE = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const LINES = SERVER_SOURCE.split('\n');

function indexTopLevelFunctions() {
  const found = {};
  LINES.forEach((line, i) => {
    const match = line.match(/^(?:async )?function\s+([A-Za-z0-9_$]+)\s*\(/);
    if (!match) return;
    const out = [];
    for (let j = i; j < LINES.length; j += 1) {
      out.push(LINES[j]);
      if (j > i && LINES[j] === '}') break;
      // one-line function
      if (j === i && /\{.*\}\s*$/.test(LINES[j])) break;
    }
    found[match[1]] = out.join('\n');
  });
  return found;
}

const FUNCTIONS = indexTopLevelFunctions();

/** Drop comments and string text so a word in a message is not mistaken for an identifier. */
function codeOnly(body) {
  return String(body)
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:'"\\])\/\/.*$/gm, '$1')
    .replace(/`(?:\\.|[^`\\])*`/g, (template) => (template.match(/\$\{[^}]*\}/g) || []).join(' '))
    .replace(/'(?:\\.|[^'\\\n])*'/g, "''")
    .replace(/"(?:\\.|[^"\\\n])*"/g, '""');
}

/**
 * Top-level `const x = require('./local')` / `const { a, b } = require('./local')` statements.
 * Only repo-relative modules are ever carried over (never fs, child_process, https, ...).
 */
function indexLocalRequires() {
  const found = [];
  const pattern = /^const\s+(\{[^}]*\}|[A-Za-z0-9_$]+)\s*=\s*require\('(\.\/[^']+)'\)(\.[A-Za-z0-9_$]+)?;/gm;
  let match;
  while ((match = pattern.exec(SERVER_SOURCE)) !== null) {
    const binding = match[1];
    const names = binding.startsWith('{')
      ? binding.slice(1, -1).split(',').map((part) => part.split(':').pop().trim()).filter(Boolean)
      : [binding];
    found.push({ statement: match[0], names });
  }
  return found;
}

const LOCAL_REQUIRES = indexLocalRequires();

/**
 * Top-level `const NAME = <literal>;` (arrays, objects, sets, numbers, strings, regexes).
 * Evaluated inside the sandbox, which has no fs/process/network, so anything that is not
 * a self-contained literal throws ReferenceError instead of doing something.
 */
function indexTopLevelConsts() {
  const found = {};
  LINES.forEach((line, i) => {
    const match = line.match(/^const\s+([A-Za-z0-9_$]+)\s*=(?!\s*require\()/);
    if (!match) return;
    const out = [];
    for (let j = i; j < LINES.length; j += 1) {
      out.push(LINES[j]);
      if (j === i && /;\s*$/.test(LINES[j])) break;
      if (j > i && /^[\]\)\}]+[^;]*;\s*$/.test(LINES[j])) break;
    }
    found[match[1]] = { index: i, code: out.join('\n') };
  });
  return found;
}

const CONSTS = indexTopLevelConsts();

export function serverFunctionNames() {
  return Object.keys(FUNCTIONS);
}

/**
 * @param {string[]} names functions to expose
 * @returns {Record<string, Function>} the functions, evaluated in an isolated context
 */
export function loadServerFunctions(names) {
  const missing = names.filter((name) => !FUNCTIONS[name]);
  if (missing.length) throw new Error(`server.js has no top-level function(s): ${missing.join(', ')}`);

  const need = new Set(names);
  const needConsts = new Set();
  const bodyOf = (name) => (FUNCTIONS[name] ? FUNCTIONS[name] : CONSTS[name].code);
  const queue = [...names];
  const mentions = (body, name) => new RegExp(`(?<![\\w$])(?<!\\w\\.)${name.replace(/\$/g, '\\$')}\\b`).test(codeOnly(body));
  while (queue.length) {
    const body = bodyOf(queue.pop());
    Object.keys(FUNCTIONS).forEach((other) => {
      if (need.has(other) || !mentions(body, other)) return;
      need.add(other);
      queue.push(other);
    });
    Object.keys(CONSTS).forEach((other) => {
      if (needConsts.has(other) || !mentions(body, other)) return;
      // Locals such as `app` or `server` shadow these in many helpers. A const that builds a
      // server or touches fs/process/network is never carried over; if code truly needs it,
      // the ReferenceError is loud.
      if (/\b(express|createServer|require|spawn|process|fs|https?)\s*[.(]/.test(codeOnly(CONSTS[other].code))) return;
      needConsts.add(other);
      queue.push(other);
    });
  }

  const functionCode = [...need].map((name) => FUNCTIONS[name]).join('\n');
  const constCode = [...needConsts]
    .sort((a, b) => CONSTS[a].index - CONSTS[b].index)
    .map((name) => CONSTS[name].code)
    .join('\n');
  const allCode = `${functionCode}\n${constCode}`;
  const requireCode = LOCAL_REQUIRES
    .filter(({ names: bound }) => bound.some((name) => mentions(allCode, name)))
    .map(({ statement }) => statement)
    .join('\n');
  const code = `${requireCode}\n${constCode}\n${functionCode}`;
  const localRequire = createRequire(path.join(ROOT, 'server.js'));
  const exposed = names.map((name) => `__exports.${name} = ${name};`).join('\n');
  const context = vm.createContext({ JSON, Math, Date, Array, Object, String, Number, Boolean, Set, Map, RegExp, URL, __exports: {}, require: (id) => {
    if (!String(id).startsWith('./')) throw new Error(`extracted server code may only require local modules, not ${id}`);
    return localRequire(id);
  } });
  vm.runInContext(`${code}\n${exposed}`, context, { filename: 'server.js(extracted)' });
  return context.__exports;
}
