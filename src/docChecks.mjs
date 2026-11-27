// Pure documentation checks. No file or network access: callers pass in text.
// Used by scripts/check-docs-fresh.mjs (build gate) and tests/docs-freshness.test.mjs,
// so the build and the unit tests apply exactly the same rules.
import { documentSectionIds, resolveDocLink } from './docsCatalog.mjs';

const posixDirname = path => {
  const parts = String(path).split('/');
  parts.pop();
  return parts.join('/');
};

function normalizeRelative(fromPath, target) {
  const base = posixDirname(fromPath).split('/').filter(Boolean);
  for (const part of String(target).split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!base.length) return null;
      base.pop();
    } else base.push(part);
  }
  return base.join('/');
}

/** Markdown link targets outside fenced code blocks. */
export function linksIn(text) {
  const links = [];
  let fenced = false;
  String(text).split('\n').forEach(line => {
    if (/^\s*```/.test(line)) { fenced = !fenced; return; }
    if (fenced) return;
    for (const match of line.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) links.push(match[1]);
  });
  return links;
}

/**
 * Broken relative links and anchors.
 * @param {Map<string,string>} sources repo-relative path -> markdown text (the files to check)
 * @param {{ read:(rel:string)=>string|null, exists:(rel:string)=>boolean }} fs
 *   read() returns a markdown file's text (or null), exists() answers for any other file or folder.
 * @returns {string[]} one line per problem
 */
export function findBrokenLinks(sources, fs) {
  const problems = [];
  for (const [from, text] of sources) {
    for (const href of linksIn(text)) {
      if (/^(https?:|mailto:)/i.test(href)) continue;
      if (href.startsWith('#')) {
        if (!documentSectionIds(text).has(decodeURIComponent(href.slice(1)))) {
          problems.push(`${from}: ${href} (no such section in this file)`);
        }
        continue;
      }
      const hashAt = href.indexOf('#');
      const target = hashAt >= 0 ? href.slice(0, hashAt) : href;
      const resolved = normalizeRelative(from, target);
      if (resolved === null) {
        problems.push(`${from}: ${href} (leaves the repository)`);
        continue;
      }
      const isMarkdown = /\.md$/i.test(target);
      const targetText = isMarkdown ? (sources.get(resolved) ?? fs.read(resolved)) : null;
      if (isMarkdown ? targetText == null : !fs.exists(resolved)) {
        problems.push(`${from}: ${href} (missing file)`);
        continue;
      }
      if (hashAt >= 0 && isMarkdown) {
        const link = resolveDocLink(from, href);
        if (link?.section && !documentSectionIds(targetText).has(link.section)) {
          problems.push(`${from}: ${href} (no such section)`);
        }
      }
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Content boundaries: each article holds only its own content, and renders that content.
// ---------------------------------------------------------------------------

function bodyOf(text) {
  return String(text).replace(/^---\n[\s\S]*?\n---\n?/, '');
}

/** Lines outside fenced code, with their fence state resolved. */
function proseLines(text) {
  const lines = [];
  let fenced = false;
  bodyOf(text).split('\n').forEach(line => {
    if (/^\s*```/.test(line)) { fenced = !fenced; return; }
    if (!fenced) lines.push(line);
  });
  return lines;
}

const TEMPLATE_PREFIX = 'docs/components/';

const normalizeBlock = block => block.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** Paragraphs (not tables, lists of links, headings, or code) long enough to be real prose. */
function proseParagraphs(text) {
  return proseLines(text).join('\n').split(/\n{2,}/)
    .map(normalizeBlock)
    .filter(block => block.length >= 160 && !block.startsWith('|') && !block.startsWith('#'));
}

/**
 * Structure and isolation checks on source documents.
 * - exactly one H1, and no two `##` sections with the same title (they would share an id)
 * - generated blocks open and close once each, under unique names
 * - a long paragraph is never repeated in a second document (a shared block pasted or
 *   generated into unrelated articles shows up here)
 * @param {Map<string,string>} files repo-relative path -> markdown text
 * @param {{ allowShared?: string[] }} options normalized text fragments that may legitimately repeat
 */
export function findContentBoundaryProblems(files, { allowShared = [] } = {}) {
  const problems = [];
  const owners = new Map();
  for (const [path, text] of files) {
    const lines = proseLines(text);
    const h1 = lines.filter(line => /^# \S/.test(line));
    if (h1.length !== 1) problems.push(`${path}: ${h1.length} top-level headings (expected exactly one title)`);
    const seen = new Set();
    lines.filter(line => /^## \S/.test(line)).forEach(line => {
      const title = line.replace(/^##\s+/, '').trim().toLowerCase();
      if (seen.has(title)) problems.push(`${path}: duplicate section "${line.replace(/^##\s+/, '').trim()}"`);
      seen.add(title);
    });
    const begins = [...String(text).matchAll(/<!-- generated:begin (\S+) -->/g)].map(match => match[1]);
    const ends = [...String(text).matchAll(/<!-- generated:end (\S+) -->/g)].map(match => match[1]);
    if (begins.join(',') !== ends.join(',')) problems.push(`${path}: generated blocks are not opened and closed in pairs`);
    if (new Set(begins).size !== begins.length) problems.push(`${path}: a generated block name is used twice`);
    for (const paragraph of new Set(proseParagraphs(text))) {
      if (!owners.has(paragraph)) owners.set(paragraph, new Set());
      owners.get(paragraph).add(path);
    }
  }
  for (const [paragraph, paths] of owners) {
    if (paths.size < 2 || allowShared.some(fragment => paragraph.includes(fragment.toLowerCase()))) continue;
    // Component pages are generated from one template, so the template's standard sentences
    // repeat across them. Sharing between a component page and any other kind of document
    // (a guide, the README, a roadmap) is never template text and is always flagged.
    if ([...paths].every(path => path.startsWith(TEMPLATE_PREFIX))) continue;
    problems.push(`content shared by ${[...paths].join(' and ')}: "${paragraph.slice(0, 70)}…"`);
  }
  return problems;
}

const plainText = value => String(value ?? '')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/^[ \t]*>[ \t]?/gm, '')
  .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/[*_`]/g, '')
  .replace(/\\\|/g, '|')
  .replace(/\s+/g, ' ')
  .trim()
  .toLowerCase();

/**
 * Check the article model the Documentation viewer builds from one document.
 * - every piece of text in the model comes from that document (nothing foreign)
 * - nothing is left as raw markdown (a table printed as pipes, a code fence printed as text)
 * - tables and code blocks in the source become table and code blocks in the model
 */
export function findRenderModelProblems(path, text, model) {
  const problems = [];
  const source = plainText(bodyOf(text));
  const texts = [];
  let tables = 0;
  let codes = 0;
  // Section ids are DOM ids and React keys. A repeat makes React keep stale sections from the
  // article opened before, so another document's content appears on this page.
  const seenIds = new Set();
  const walk = blocks => (blocks || []).forEach(block => {
    if (block.type === 'section' || block.type === 'procedure' || block.type === 'callout') {
      if (block.id && seenIds.has(block.id)) problems.push(`${path}: section id "${block.id}" is used twice`);
      if (block.id) seenIds.add(block.id);
      if (block.title) texts.push(block.title);
      walk(block.blocks);
    } else if (block.type === 'table') {
      tables += 1;
      [...(block.header || []), ...(block.rows || []).flat()].forEach(cell => texts.push(cell));
    } else if (block.type === 'code') {
      codes += 1;
    } else if (block.type === 'list') {
      (block.items || []).forEach(item => texts.push(item));
    } else if (block.text) {
      texts.push(block.text);
      if (/^\s*\|.*\|\s*$/m.test(block.text) && /\|\s*:?-{3,}/.test(block.text)) problems.push(`${path}: a table is shown as raw markdown`);
      if (/```/.test(block.text)) problems.push(`${path}: a code fence is shown as plain text`);
    }
  });
  if (model.lede) texts.push(model.lede);
  walk(model.blocks);
  // The viewer adds a synthetic "Overview" heading for text that precedes the first section.
  texts.forEach(value => {
    const piece = plainText(value);
    if (piece.length >= 8 && piece !== 'overview' && !source.includes(piece)) {
      problems.push(`${path}: text not found in this document: "${piece.slice(0, 60)}"`);
    }
  });
  // Nothing from the source may be dropped on the way to the page.
  const shown = ` ${texts.map(plainText).join(' ')} `;
  proseLines(text).forEach(line => {
    if (/^\s*#{1,6}\s/.test(line) || /^\s*\|?\s*:?-{2,}/.test(line)) return;
    const pieces = line.includes('|') && /^\s*\|/.test(line)
      ? line.split(/(?<!\\)\|/)
      : [line.replace(/^\s*([-*+]|\d+[.)])\s+/, '')];
    pieces.map(plainText).filter(piece => piece.length >= 25).forEach(piece => {
      if (!shown.includes(piece)) problems.push(`${path}: source text missing from the page: "${piece.slice(0, 60)}"`);
    });
  });
  const sourceTables = (proseLines(text).join('\n').match(/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/gm) || []).length;
  const sourceFences = (bodyOf(text).match(/^\s*```/gm) || []).length / 2;
  if (tables !== sourceTables) problems.push(`${path}: ${sourceTables} table(s) in the source, ${tables} rendered`);
  if (codes !== sourceFences) problems.push(`${path}: ${sourceFences} code block(s) in the source, ${codes} rendered`);
  return problems;
}

/** Two bundle entries with the same text are retrieved and cited twice. */
export function findDuplicateDocuments(documents) {
  const byText = new Map();
  for (const doc of documents) {
    if (String(doc.text).length < 300) continue;
    byText.set(doc.text, [...(byText.get(doc.text) || []), doc.path]);
  }
  return [...byText.values()].filter(paths => paths.length > 1).map(paths => `identical text indexed under ${paths.join(' and ')}`);
}

/** `infra.automation_development_office-2.1.4.tar.gz` -> `2.1.4` */
export function collectionVersion(archiveName) {
  return String(archiveName || '').match(/-(\d+(?:\.\d+)+)\.tar\.gz$/)?.[1] || '';
}

/**
 * Component pages name the roles they run ("Roles used (collection 2.1.4): `a`, `b`.").
 * Every named role must have a README in the bundle, and the version must be the
 * collection the bundle was built from. A mismatch means the page was written against
 * an older or newer collection than the one Preflight executes.
 */
export function findRoleReferenceProblems(componentPages, bundleRoleReadmePaths, archiveName) {
  const problems = [];
  const version = collectionVersion(archiveName);
  for (const [path, text] of componentPages) {
    for (const match of text.matchAll(/Roles used \(collection ([^)]+)\):\s*([^\n]+)/g)) {
      if (version && match[1].trim() !== version) {
        problems.push(`${path}: written for collection ${match[1].trim()}, bundle has ${version}`);
      }
      for (const role of match[2].matchAll(/`([a-z0-9_]+)`/g)) {
        const readme = `infra.automation_development_office/roles/${role[1]}/README.md`;
        if (!bundleRoleReadmePaths.has(readme)) problems.push(`${path}: role ${role[1]} has no README in the bundle`);
      }
    }
  }
  return problems;
}

/**
 * Compare the bundle's recorded hashes with the files on disk.
 * @param {{ documents:Array<{path:string}>, manifest?:Record<string,string> }} bundle
 * @param {Map<string,string>} fileHashes bundle path -> sha256 of the file currently on disk
 * @param {string[]} required bundle paths that must be indexed (new docs must not be skipped)
 * @param {string} prefix bundle path prefix that maps to files in this repository
 */
export function findBundleStaleness(bundle, fileHashes, required, prefix) {
  const problems = [];
  const manifest = bundle.manifest || {};
  if (!Object.keys(manifest).length) {
    return ['bundle has no hash manifest: rebuild with python3 scripts/build-assistant-knowledge.py'];
  }
  for (const path of required) {
    if (!(path in manifest)) problems.push(`${path}: not indexed in the Assistant bundle`);
  }
  for (const [path, recorded] of Object.entries(manifest)) {
    if (!path.startsWith(prefix)) continue;
    const current = fileHashes.get(path);
    if (current === undefined) problems.push(`${path}: indexed in the bundle but no longer in the repository`);
    else if (current !== recorded) problems.push(`${path}: changed since the bundle was built`);
  }
  return problems;
}

/**
 * Role READMEs in the collection Preflight executes versus the ADO source checkout.
 * Both arguments map role name -> sha256 of its README.
 */
export function findCollectionReadmeDrift(archiveReadmes, sourceReadmes) {
  const problems = [];
  for (const [role, hash] of sourceReadmes) {
    if (!archiveReadmes.has(role)) problems.push(`roles/${role}/README.md: in the ADO source, not in the bundled collection`);
    else if (archiveReadmes.get(role) !== hash) problems.push(`roles/${role}/README.md: differs between the ADO source and the bundled collection`);
  }
  for (const role of archiveReadmes.keys()) {
    if (!sourceReadmes.has(role)) problems.push(`roles/${role}/README.md: in the bundled collection, not in the ADO source`);
  }
  return problems;
}
