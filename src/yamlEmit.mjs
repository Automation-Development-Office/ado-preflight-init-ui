/**
 * Small, deterministic YAML writer for generated values files.
 *
 * Preflight has no YAML library dependency, and generated files must be stable (same
 * input, same bytes) so a Git diff shows only real changes. Block style only.
 * A string is written bare only when it starts with a letter and uses letters, digits,
 * dots, dashes, underscores and slashes, and is not true/false/yes/no/null. Everything
 * else is single-quoted, so `true`, `4.20.8`, `no` and `$ref/x` never change type. Numbers and booleans are
 * written bare. `undefined` and `null` keys are skipped.
 */

const SAFE_KEY = /^[A-Za-z_][A-Za-z0-9_.\/-]*$/;
// Plain (unquoted) strings only when they cannot change type or read as syntax.
const PLAIN_STRING = /^[A-Za-z][A-Za-z0-9_.\/-]*$/;
const RESERVED = new Set(['true', 'false', 'yes', 'no', 'on', 'off', 'null', 'y', 'n']);

function scalar(value) {
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  const text = String(value ?? '');
  if (/[\r\n]/.test(text)) {
    throw new Error('Multi-line values are not written to generated values files.');
  }
  if (PLAIN_STRING.test(text) && !RESERVED.has(text.toLowerCase())) return text;
  return `'${text.replace(/'/g, "''")}'`;
}

function key(name) {
  return SAFE_KEY.test(name) ? name : scalar(name);
}

function isContainer(value) {
  return value !== null && typeof value === 'object';
}

function emit(value, indent) {
  const pad = ' '.repeat(indent);
  if (Array.isArray(value)) {
    if (!value.length) return [`${pad}[]`];
    const lines = [];
    for (const item of value) {
      if (isContainer(item) && !Array.isArray(item)) {
        const inner = emit(item, indent + 2);
        if (!inner.length) {
          lines.push(`${pad}- {}`);
        } else {
          inner[0] = `${pad}- ${inner[0].slice(indent + 2)}`;
          lines.push(...inner);
        }
      } else if (Array.isArray(item)) {
        lines.push(`${pad}-`);
        lines.push(...emit(item, indent + 2));
      } else {
        lines.push(`${pad}- ${scalar(item)}`);
      }
    }
    return lines;
  }
  const lines = [];
  for (const [name, child] of Object.entries(value)) {
    if (child === undefined || child === null) continue;
    if (isContainer(child)) {
      const empty = Array.isArray(child) ? child.length === 0 : Object.keys(child).length === 0;
      if (empty) {
        lines.push(`${pad}${key(name)}: ${Array.isArray(child) ? '[]' : '{}'}`);
      } else {
        lines.push(`${pad}${key(name)}:`);
        lines.push(...emit(child, indent + 2));
      }
    } else {
      lines.push(`${pad}${key(name)}: ${scalar(child)}`);
    }
  }
  return lines;
}

/** @param {object} value  @param {string[]} [header]  comment lines, written without the leading # */
export function toYamlText(value, header = []) {
  const head = header.map((line) => (line ? `# ${line}` : '#'));
  const body = emit(value, 0);
  return `${[...head, ...(head.length ? [''] : []), ...body].join('\n')}\n`;
}
