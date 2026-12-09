/**
 * The Airgap Architect companion's imageset is a PROPOSAL, never the imageset (O2.1).
 *
 * Preflight owns the form and the one authoritative builder (src/imagesetBuilder.mjs). Before
 * O2.1 the mapping endpoint replaced its own imageset with the companion's text, so the file a
 * person downloaded could name a different release, architecture or catalog than the form
 * said, and nothing checked it. Now:
 *
 *   1. The companion's text is read here (a strict reader for the block-style YAML oc-mirror
 *      files use; anything it does not understand makes the proposal unreadable, never guessed).
 *   2. It is compared with Preflight's validated selection. A different release, architecture,
 *      catalog or channel is a CONFLICT. Preflight's choice stays, the conflict is reported.
 *   3. What the companion adds that Preflight does not have (an operator package, an additional
 *      image) and that passes the checks below is a SUGGESTED ADDITION.
 *   4. The server merges the additions into the validated selection and regenerates the final
 *      file with buildImageSet. The companion's text is never returned as the imageset.
 *
 * Nothing the person selected is overwritten: additions only add, conflicts change nothing.
 * Every addition and every refusal is listed so none is silent.
 *
 * Pure. No I/O. No network.
 */

import { scanForSecrets } from './secretGuard.mjs';

const TOP_LEVEL = Object.freeze(['apiVersion', 'kind', 'archiveSize', 'mirror']);

/* ------------------------------------------------------------ strict YAML subset */

class Unsupported extends Error {}

function stripComment(line) {
  let quote = '';
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i);
    }
  }
  return line;
}

function scalar(rest) {
  const value = rest.trim();
  if (value === '[]') return [];
  if (value === '{}') return {};
  if (/^[[{|>&*!%@`]/.test(value)) throw new Unsupported('flow style, block scalar, anchor or tag');
  if (value.startsWith('"')) {
    if (value.length < 2 || !value.endsWith('"')) throw new Unsupported('unterminated string');
    return value.slice(1, -1).replace(/\\(["\\])/g, '$1');
  }
  if (value.startsWith("'")) {
    if (value.length < 2 || !value.endsWith("'")) throw new Unsupported('unterminated string');
    return value.slice(1, -1).replace(/''/g, "'");
  }
  if (value === '' || value === '~' || value === 'null') return null;
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (/^-?\d+$/.test(value)) return Number(value);
  return value;
}

const KEY = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s:#'"[\]{}&*!|>%@`-][^:]*?|-[^\s:][^:]*?):(?:[ \t]+(.*))?$/;

/** Parse block-style YAML. Returns { ok: true, value } or { ok: false, reason }. Never throws. */
export function parseBlockYaml(input) {
  try {
    const lines = [];
    String(input ?? '').replace(/\r/g, '').split('\n').forEach((original, index) => {
      if (/^---\s*$/.test(original) || /^\.\.\.\s*$/.test(original)) return;
      const stripped = stripComment(original);
      if (!stripped.trim()) return;
      const lead = stripped.match(/^[ \t]*/)[0];
      if (lead.includes('\t')) throw new Unsupported(`a tab indent on line ${index + 1}`);
      lines.push({ indent: lead.length, content: stripped.trim(), number: index + 1 });
    });
    if (!lines.length) return { ok: false, reason: 'The text is empty.' };

    let pos = 0;
    const isDash = (line) => line.content === '-' || line.content.startsWith('- ');

    const parseNode = (indent) => (isDash(lines[pos]) ? parseSeq(indent) : parseMap(indent));

    const parseMap = (indent) => {
      const map = {};
      while (pos < lines.length && lines[pos].indent === indent && !isDash(lines[pos])) {
        const line = lines[pos];
        const match = KEY.exec(line.content);
        if (!match) throw new Unsupported(`line ${line.number}`);
        let key = match[1];
        if (key.startsWith('"') || key.startsWith("'")) key = String(scalar(key));
        if (Object.prototype.hasOwnProperty.call(map, key)) throw new Unsupported(`a repeated key "${key}" on line ${line.number}`);
        const rest = match[2];
        pos += 1;
        if (rest === undefined || rest.trim() === '') {
          const next = lines[pos];
          if (next && next.indent > indent) map[key] = parseNode(next.indent);
          else if (next && next.indent === indent && isDash(next)) map[key] = parseSeq(indent);
          else map[key] = null;
        } else {
          map[key] = scalar(rest);
        }
      }
      if (pos < lines.length && lines[pos].indent > indent) throw new Unsupported(`an unexpected indent on line ${lines[pos].number}`);
      return map;
    };

    const parseSeq = (indent) => {
      const list = [];
      while (pos < lines.length && lines[pos].indent === indent && isDash(lines[pos])) {
        const line = lines[pos];
        const after = line.content === '-' ? '' : line.content.slice(1);
        const rest = after.trim();
        const offset = indent + 1 + (after.length - after.trimStart().length);
        if (!rest) {
          pos += 1;
          const next = lines[pos];
          list.push(next && next.indent > indent ? parseNode(next.indent) : null);
        } else if (KEY.test(rest) && !/^["'].*["']$/.test(rest)) {
          // "- key: value": the item is a mapping whose first key sits after the dash.
          lines[pos] = { indent: offset, content: rest, number: line.number };
          list.push(parseMap(offset));
        } else {
          pos += 1;
          list.push(scalar(rest));
        }
      }
      return list;
    };

    const value = parseNode(lines[0].indent);
    if (pos < lines.length) throw new Unsupported(`line ${lines[pos].number}`);
    return { ok: true, value };
  } catch (error) {
    if (error instanceof Unsupported) return { ok: false, reason: `The text uses YAML Preflight does not read (${error.message}).` };
    return { ok: false, reason: 'The text could not be read as YAML.' };
  }
}

/* ------------------------------------------------------------------ the proposal */

const asList = (value) => (Array.isArray(value) ? value : []);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const str = (value) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '');

const CATALOG = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?(\/[a-z0-9][a-z0-9._-]*)+(:[A-Za-z0-9][A-Za-z0-9._-]{0,127})?$/;
const PACKAGE = /^[a-z0-9][a-z0-9._-]{0,127}$/;
const CHANNEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const IMAGE = /^[A-Za-z0-9][A-Za-z0-9.-]*(:\d{1,5})?\/[A-Za-z0-9._/-]+(?::[A-Za-z0-9._-]{1,128}|@sha256:[a-f0-9]{64})?$/;

/** Read the companion's imageset text into the few things Preflight compares. */
export function readCompanionProposal(yamlText) {
  const parsed = parseBlockYaml(yamlText);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  const doc = parsed.value;
  if (!isObject(doc)) return { ok: false, reason: 'The companion text is not an ImageSetConfiguration.' };
  if (str(doc.apiVersion) !== 'mirror.openshift.io/v2alpha1' || str(doc.kind) !== 'ImageSetConfiguration') {
    return { ok: false, reason: 'The companion text is not an oc-mirror v2alpha1 ImageSetConfiguration, so none of it was used.' };
  }
  const mirror = isObject(doc.mirror) ? doc.mirror : {};
  const platform = isObject(mirror.platform) ? mirror.platform : {};
  const channel = isObject(asList(platform.channels)[0]) ? asList(platform.channels)[0] : null;
  const architectures = asList(platform.architectures).map(str).filter(Boolean);
  const operators = asList(mirror.operators).filter(isObject).map((entry) => ({
    catalog: str(entry.catalog),
    packages: asList(entry.packages).filter(isObject).map((pkg) => ({
      name: str(pkg.name),
      channels: asList(pkg.channels).filter(isObject).map((item) => str(item.name)).filter(Boolean)
    }))
  }));
  const additionalImages = asList(mirror.additionalImages).filter(isObject).map((item) => ({ name: str(item.name) }));
  return {
    ok: true,
    unsupportedTopLevel: Object.keys(doc).filter((key) => !TOP_LEVEL.includes(key)),
    release: channel
      ? { channel: str(channel.name), minVersion: str(channel.minVersion), maxVersion: str(channel.maxVersion) }
      : null,
    architectures: architectures.length ? architectures : ['amd64'],
    operators,
    additionalImages
  };
}

const minorOf = (channel) => str(channel).replace(/^stable-/, '');

/**
 * Compare the companion's proposal with Preflight's validated selection.
 *
 * @param {object} args
 * @param {object} args.release         resolveMirrorRelease result (the authority)
 * @param {Array}  args.operators       [{ catalog, packages: [{ name, channels: [name] }] }]
 * @param {Array}  args.additionalImages [{ name }]
 * @param {string} args.text            the companion's imageset text
 * @returns {{
 *   status: 'none'|'unreadable'|'consistent'|'additions'|'conflicts',
 *   reason: string,
 *   conflicts: Array<{ kind: string, detail: string }>,
 *   additions: { operators: Array, additionalImages: Array },
 *   ignored: Array<{ kind: string, detail: string }>,
 *   unsupportedTopLevel: string[],
 *   proposal: object|null
 * }}
 */
export function reviewCompanionImageSet({ release, operators = [], additionalImages = [], text }) {
  const empty = { conflicts: [], additions: { operators: [], additionalImages: [] }, ignored: [], unsupportedTopLevel: [], proposal: null };
  if (!str(text)) return { status: 'none', reason: 'The companion returned no imageset.', ...empty };
  const found = readCompanionProposal(text);
  if (!found.ok) return { status: 'unreadable', reason: found.reason, ...empty };

  const conflicts = [];
  const ignored = [];
  const additions = { operators: [], additionalImages: [] };
  const authorityMinor = minorOf(release?.channel);

  // Release. Preflight's value is authoritative whether or not the companion agrees.
  if (found.release) {
    const theirs = `${found.release.channel} ${found.release.minVersion || '?'} to ${found.release.maxVersion || '?'}`;
    if (!release?.executable) {
      conflicts.push({ kind: 'release', detail: `Preflight has no executable release (${release?.notExecutable ? 'only a minor version was entered' : 'the release is not valid'}). The companion chose ${theirs}. It was not adopted: enter the release in the form.` });
    } else if (
      found.release.channel !== release.channel
      || found.release.minVersion !== release.minVersion
      || found.release.maxVersion !== release.maxVersion
    ) {
      conflicts.push({ kind: 'release', detail: `The companion chose ${theirs}. The form chose ${release.channel} ${release.minVersion} to ${release.maxVersion}. The form's release is used.` });
    }
  }

  // Architecture.
  const arch = release?.architecture || 'amd64';
  if (found.architectures.length !== 1 || found.architectures[0] !== arch) {
    conflicts.push({ kind: 'architecture', detail: `The companion lists ${found.architectures.join(', ')}. The form chose ${arch}. The form's architecture is used.` });
  }

  // Operators.
  const byRepo = new Map(operators.map((entry) => [String(entry.catalog).split(':')[0], entry]));
  found.operators.forEach((theirs) => {
    if (!theirs.catalog || !CATALOG.test(theirs.catalog)) {
      ignored.push({ kind: 'catalog', detail: 'An operator catalog in the companion text is not a valid image reference and was ignored.' });
      return;
    }
    const tag = theirs.catalog.match(/:([A-Za-z0-9._-]+)$/)?.[1] || '';
    const ours = byRepo.get(theirs.catalog.split(':')[0]);
    if (ours && ours.catalog !== theirs.catalog) {
      conflicts.push({ kind: 'catalog', detail: `The companion uses ${theirs.catalog}. The form uses ${ours.catalog}. The form's catalog is used.` });
      return;
    }
    if (!ours && authorityMinor && /^v\d+\.\d+$/.test(tag) && tag.slice(1) !== authorityMinor) {
      conflicts.push({ kind: 'catalog', detail: `The companion suggests ${theirs.catalog}, a catalog for ${tag.slice(1)}. The release is ${authorityMinor}. It was not added.` });
      return;
    }
    const ourPackages = new Map((ours?.packages || []).map((pkg) => [pkg.name, pkg]));
    const newPackages = [];
    theirs.packages.forEach((pkg) => {
      if (!PACKAGE.test(pkg.name) || pkg.channels.some((channel) => !CHANNEL.test(channel))) {
        ignored.push({ kind: 'package', detail: `A package in ${theirs.catalog} has a name or channel that is not valid and was ignored.` });
        return;
      }
      const mine = ourPackages.get(pkg.name);
      if (!mine) {
        newPackages.push({ name: pkg.name, channels: pkg.channels });
        return;
      }
      if (!pkg.channels.length) return;
      if (!mine.channels.length) {
        ignored.push({ kind: 'channel', detail: `${pkg.name}: the companion suggests channel ${pkg.channels.join(', ')}. The form leaves the channel open on purpose, so it was not filled in. Set it in the form.` });
        return;
      }
      const same = pkg.channels.length === mine.channels.length && pkg.channels.every((channel) => mine.channels.includes(channel));
      if (!same) {
        conflicts.push({ kind: 'channel', detail: `${pkg.name}: the companion uses channel ${pkg.channels.join(', ')}. The form uses ${mine.channels.join(', ')}. The form's channel is used.` });
      }
    });
    if (newPackages.length) additions.operators.push({ catalog: ours ? ours.catalog : theirs.catalog, packages: newPackages });
  });

  // Additional images.
  const known = new Set(additionalImages.map((image) => image.name));
  found.additionalImages.forEach((image) => {
    if (!image.name || !IMAGE.test(image.name)) {
      ignored.push({ kind: 'image', detail: 'An additional image in the companion text is not a valid image reference and was ignored.' });
    } else if (!known.has(image.name) && !additions.additionalImages.some((item) => item.name === image.name)) {
      additions.additionalImages.push({ name: image.name });
    }
  });

  // Nothing with a credential in it is ever merged.
  if (scanForSecrets(JSON.stringify(additions)).length) {
    return {
      status: 'unreadable',
      reason: 'The companion text holds something that looks like a credential, so none of it was used.',
      ...empty
    };
  }

  const count = additions.operators.reduce((sum, entry) => sum + entry.packages.length, 0) + additions.additionalImages.length;
  const status = conflicts.length ? 'conflicts' : (count ? 'additions' : 'consistent');
  return {
    status,
    reason: '',
    conflicts,
    additions,
    ignored,
    unsupportedTopLevel: found.unsupportedTopLevel,
    proposal: {
      release: found.release,
      architectures: found.architectures,
      operatorCatalogs: found.operators.length,
      additionalImages: found.additionalImages.length
    }
  };
}

/** The additions as readable lines, for the response and the warnings. */
export function describeAdditions(additions) {
  return [
    ...additions.operators.flatMap((entry) => entry.packages.map((pkg) => `${pkg.name}${pkg.channels.length ? ` (${pkg.channels.join(', ')})` : ''} from ${entry.catalog}`)),
    ...additions.additionalImages.map((image) => `image ${image.name}`)
  ];
}

/** The validated selection plus the additions. Neither input is changed. */
export function mergeAdditions({ operators = [], additionalImages = [] }, additions) {
  const merged = operators.map((entry) => ({
    ...entry,
    packages: entry.packages.map((pkg) => ({ ...pkg, channels: [...(pkg.channels || [])] }))
  }));
  additions.operators.forEach((added) => {
    const target = merged.find((entry) => entry.catalog === added.catalog);
    if (target) {
      added.packages.forEach((pkg) => {
        if (!target.packages.some((existing) => existing.name === pkg.name)) target.packages.push({ name: pkg.name, channels: [...pkg.channels] });
      });
    } else {
      merged.push({ catalog: added.catalog, packages: added.packages.map((pkg) => ({ name: pkg.name, channels: [...pkg.channels] })) });
    }
  });
  const images = [...additionalImages.map((image) => ({ ...image }))];
  additions.additionalImages.forEach((image) => {
    if (!images.some((existing) => existing.name === image.name)) images.push({ name: image.name });
  });
  return { operators: merged, additionalImages: images };
}
