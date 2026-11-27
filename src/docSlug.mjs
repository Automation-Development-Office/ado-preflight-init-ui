// Single definition of how a Markdown heading becomes a documentation section id.
// The docs viewer (docsCatalog.mjs), the Assistant citations (assistantKnowledge.mjs),
// and the doc-alignment tests all use this so a link cannot point at an id that the
// viewer will not produce.

export function plainInline(value) {
  return String(value || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*_]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function slugifyHeading(text) {
  return plainInline(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}
