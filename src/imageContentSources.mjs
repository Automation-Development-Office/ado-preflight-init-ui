/**
 * Disconnected registry image content sources: one parser for every consumer.
 *
 * The form field "Disconnected registry image content sources" is documented as one
 * mapping per line:
 *
 *     quay.io/openshift-release-dev/ocp-release: registry.example.com:5000/ocp4/openshift4
 *
 * (text before the first ": " is the source repository, text after it is the mirror).
 *
 * Two places read that field with two different rules, and neither matched the form:
 *
 *   - install-config generation split the line on EVERY colon and kept the first two
 *     pieces, so the mirror lost its port and path
 *     ("registry.example.com:5000/ocp4/openshift4" became "registry.example.com");
 *   - the Airgap Architect mapping only looked for the words "source:" and "mirrors:",
 *     so a documented line produced no mapping at all and the registry mappings were
 *     silently left out of the airgap state.
 *
 * This module is the single parser. It accepts:
 *
 *   colon     source: mirror[, mirror]                  (the documented form)
 *   keyword   - source: X mirrors: Y                     (one line)
 *   yaml      - source: X \n  mirrors: Y   or   mirrors:\n  - Y
 *
 * and reports every malformed line with its line number. It is pure: no I/O, and it
 * never prints more than the repository names the person typed.
 */

import { scrubMessages } from './secretGuard.mjs';

const LINE_COMMENT = /^\s*#/;
// A container repository reference: host[:port]/path... with no scheme, spaces or digest/tag.
const REPO_REF = /^(?:[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?(?::\d{1,5})?)(?:\/[A-Za-z0-9._-]+)*$/;
const PORT_ONLY = /^\d{1,5}(?:\/|$)/;

const clean = (value) => String(value ?? '').trim();

function splitMirrors(value) {
  return clean(value)
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

/** `a: b` form. The delimiter is the first colon followed by whitespace. */
function splitColonLine(line) {
  const spaced = line.match(/^(.*?)\s*:\s+(.+)$/);
  if (spaced && !/\s/.test(spaced[1].trim())) return { source: spaced[1].trim(), rest: spaced[2].trim() };
  // Tolerated older spelling with no space: "a:b". Never split on a port colon.
  for (let index = line.indexOf(':'); index !== -1; index = line.indexOf(':', index + 1)) {
    const left = line.slice(0, index).trim();
    const right = line.slice(index + 1).trim();
    if (left && right && !PORT_ONLY.test(right) && REPO_REF.test(left)) return { source: left, rest: right };
  }
  return null;
}

const KEY_SOURCE = /^source:\s*(\S*)\s*(.*)$/i;
const KEY_MIRRORS = /^mirrors?:\s*(.*)$/i;

/**
 * @param {string|Array} value  the form text, or an already-parsed list
 * @returns {{
 *   entries: Array<{source: string, mirrors: string[], line: number}>,
 *   errors: string[],
 *   warnings: string[],
 *   format: 'empty'|'colon'|'keyword'|'yaml'|'mixed'
 * }}
 */
export function parseImageContentSources(value) {
  const errors = [];
  const warnings = [];
  const entries = [];
  const formats = new Set();

  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      const mirrors = Array.isArray(item?.mirrors) ? item.mirrors.map(clean).filter(Boolean) : splitMirrors(item?.mirrors);
      entries.push({ source: clean(item?.source), mirrors, line: index + 1 });
    });
    formats.add('yaml');
  } else {
    const lines = String(value ?? '').split(/\r?\n/);
    let current = null;
    let inMirrorList = false;
    const startEntry = (source, lineNo) => {
      current = { source, mirrors: [], line: lineNo };
      entries.push(current);
      inMirrorList = false;
    };

    lines.forEach((raw, index) => {
      const lineNo = index + 1;
      if (!clean(raw) || LINE_COMMENT.test(raw)) return;
      const bulleted = /^\s*-\s*/.test(raw);
      const body = raw.replace(/^\s*-\s*/, '').trim();

      const sourceKey = body.match(KEY_SOURCE);
      if (sourceKey) {
        startEntry(sourceKey[1], lineNo);
        const trailing = sourceKey[2].trim();
        if (trailing) {
          const inline = trailing.match(KEY_MIRRORS);
          if (inline) {
            current.mirrors.push(...splitMirrors(inline[1]));
            formats.add('keyword');
          } else {
            errors.push(`Line ${lineNo}: unexpected text after the source "${sourceKey[1]}". Use "mirrors: <registry>/<path>" or put the mirror on its own line.`);
          }
        } else {
          formats.add('yaml');
        }
        if (!sourceKey[1]) {
          errors.push(`Line ${lineNo}: "source:" has no repository after it.`);
        }
        return;
      }

      const mirrorKey = body.match(KEY_MIRRORS);
      if (mirrorKey && !bulleted) {
        if (!current) {
          errors.push(`Line ${lineNo}: "mirrors:" appears before any "source:" line.`);
          return;
        }
        formats.add('yaml');
        const listed = splitMirrors(mirrorKey[1]);
        if (listed.length) {
          current.mirrors.push(...listed);
          inMirrorList = false;
        } else {
          inMirrorList = true;
        }
        return;
      }

      if (inMirrorList && bulleted && current) {
        current.mirrors.push(...splitMirrors(body));
        return;
      }

      const colon = splitColonLine(body);
      if (colon) {
        formats.add('colon');
        entries.push({ source: colon.source, mirrors: splitMirrors(colon.rest), line: lineNo });
        current = null;
        inMirrorList = false;
        return;
      }

      // A bare repository with no mirror. Kept as an entry so it can be reported.
      formats.add('colon');
      entries.push({ source: body, mirrors: [], line: lineNo });
      current = null;
      inMirrorList = false;
    });
  }

  const seen = new Map();
  for (const entry of entries) {
    const where = `Line ${entry.line}`;
    if (!entry.source) {
      errors.push(`${where}: the source repository is empty.`);
    } else if (!REPO_REF.test(entry.source)) {
      errors.push(`${where}: "${entry.source}" is not a repository name. Use host/path with no https:// and no tag or digest.`);
    }
    if (!entry.mirrors.length) {
      errors.push(`${where}: "${entry.source || '(empty)'}" has no mirror. Write it as source: mirror.`);
    }
    for (const mirror of entry.mirrors) {
      if (!REPO_REF.test(mirror)) {
        errors.push(`${where}: mirror "${mirror}" is not a repository name. Use host[:port]/path with no https:// and no tag or digest.`);
      }
    }
    if (entry.source) {
      if (seen.has(entry.source)) {
        warnings.push(`${where}: "${entry.source}" is listed twice (also line ${seen.get(entry.source)}). The later line is used.`);
      }
      seen.set(entry.source, entry.line);
    }
  }

  const format = entries.length === 0
    ? 'empty'
    : formats.size === 1 ? [...formats][0] : 'mixed';
  // The messages quote repository names the person typed; withhold anything secret-looking.
  return { entries, errors: scrubMessages(errors), warnings: scrubMessages(warnings), format };
}

/** Entries that can go in install-config imageContentSources: a source and at least one valid mirror. */
export function usableImageContentSources(parsed) {
  const wanted = new Map();
  for (const entry of parsed?.entries || []) {
    if (!entry.source || !REPO_REF.test(entry.source)) continue;
    const mirrors = entry.mirrors.filter((mirror) => REPO_REF.test(mirror));
    if (!mirrors.length) continue;
    wanted.set(entry.source, { source: entry.source, mirrors });
  }
  return [...wanted.values()];
}

/** The documented text form, one mapping per line. */
export function serializeImageContentSources(entries) {
  return (entries || [])
    .filter((entry) => entry?.source)
    .map((entry) => `${entry.source}: ${(entry.mirrors || []).join(', ')}`)
    .join('\n');
}

/**
 * Split "host[:port]/path" into registry host and the path under it.
 * `registry.example.com:5000/ocp4/openshift4` -> host `registry.example.com:5000`, path `ocp4/openshift4`.
 */
export function splitRegistryReference(reference) {
  const text = clean(reference);
  const slash = text.indexOf('/');
  if (slash === -1) return { host: text, path: '' };
  return { host: text.slice(0, slash), path: text.slice(slash + 1) };
}

/** `registry.example.com:5000` -> `registry.example.com`. An IPv6 address in brackets is returned bare. */
export function hostnameOf(hostWithPort) {
  const value = clean(hostWithPort);
  const bracket = value.match(/^\[([^\]]+)\](?::\d+)?$/);
  if (bracket) return bracket[1];
  return value.replace(/:\d{1,5}$/, '');
}
