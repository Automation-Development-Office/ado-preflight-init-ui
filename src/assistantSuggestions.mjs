const SUGGESTION_LIMIT = 5;

function roleName(docPath) {
  const match = String(docPath || '').match(/\/roles\/([a-z0-9_]+)\/readme\.md$/i);
  return match ? match[1] : '';
}

function isSkippedPath(docPath) {
  const path = String(docPath || '').replace(/\\/g, '/').toLowerCase();
  return path.includes('/.pytest_cache/')
    || path.includes('/molecule/')
    || path.includes('/extensions/molecule/');
}

function isTroubleshooting(docPath) {
  return /\/docs\/troubleshooting\/[a-z0-9-]+\.md$/i.test(String(docPath || '').replace(/\\/g, '/'));
}

function firstHeading(text) {
  const match = String(text || '').match(/^#\s+(.+)$/m);
  return match ? match[1].replace(/\s+#+\s*$/, '').trim() : '';
}

function frontMatter(text) {
  const block = String(text || '').match(/^---\n([\s\S]*?)\n---/);
  const meta = {};
  if (!block) return meta;
  block[1].split('\n').forEach((line) => {
    const match = line.match(/^([a-z_]+):\s*(.*)$/);
    if (match) meta[match[1]] = match[2].trim();
  });
  return meta;
}

function fileLabel(docPath) {
  const parts = String(docPath || '').split('/');
  return parts[parts.length - 1] || docPath;
}

/** exact, contains, or every word (3+ letters) appears in the label. */
function matchQuality(haystack, query) {
  const hay = String(haystack || '').toLowerCase();
  const q = String(query || '').trim().toLowerCase();
  if (!q || !hay) return '';
  if (hay === q) return 'exact';
  if (hay.includes(q)) return 'contains';
  const tokens = q.split(/[^a-z0-9_.]+/).filter((token) => token.length > 2);
  if (tokens.length > 1 && tokens.every((token) => hay.includes(token))) return 'tokens';
  return '';
}

function rankFor(kind, quality) {
  const exact = quality === 'exact';
  if (kind === 'role') return exact ? 0 : 1;
  if (kind === 'troubleshooting') return exact ? 2 : 3;
  if (kind === 'guide') return 4;
  return 5;
}

function prefersRole(query) {
  return /[a-z0-9]+_[a-z0-9_]+/.test(String(query || ''));
}

/** What selecting a suggestion does. Typed questions stay on answerQuestion(). */
export function suggestionAction(item) {
  if (item?.kind === 'guide') return { type: 'walkthrough', ask: item.ask, guide: item.id || '' };
  if (item?.kind === 'troubleshooting') return { type: 'troubleshooting', ask: item.ask };
  return { type: 'documentation', ask: item.ask || '' };
}

/**
 * Up to five composer suggestions from titles already in the local bundle.
 * Role names, then troubleshooting topics, then the first heading of a document.
 * README bodies are not scanned.
 */
export function suggestTopics(documents, query, guides = []) {
  const q = String(query || '').trim().toLowerCase();
  if (q.length < 2) return [];
  const found = [];

  (guides || []).forEach((guide) => {
    const quality = matchQuality(`${guide.label || ''} ${guide.ask || ''}`, q);
    if (!quality) return;
    found.push({
      kind: 'guide',
      id: guide.id,
      label: guide.label,
      detail: 'Walkthrough',
      ask: guide.ask,
      rank: rankFor('guide', quality)
    });
  });

  (documents || []).forEach((doc) => {
    const path = String(doc?.path || '');
    if (!path || isSkippedPath(path)) return;
    const heading = firstHeading(doc.text);

    const role = roleName(path);
    if (role) {
      const fqcn = `infra.automation_development_office.${role}`;
      const quality = matchQuality(`${role} ${fqcn}`, q);
      if (quality) {
        found.push({
          kind: 'role',
          label: fqcn,
          detail: 'Documentation',
          ask: fqcn,
          rank: rankFor('role', quality)
        });
        return;
      }
      const headingQuality = matchQuality(`${heading} ${fileLabel(path)}`, q);
      if (heading && headingQuality) {
        found.push({
          kind: 'doc',
          label: heading,
          detail: 'Documentation',
          ask: heading,
          rank: rankFor('doc', headingQuality)
        });
      }
      return;
    }

    if (isTroubleshooting(path)) {
      const meta = frontMatter(doc.text);
      const label = heading || meta.id || 'Troubleshooting';
      const fields = [meta.id, meta.component, meta.keywords, label].filter(Boolean).join(' ');
      const quality = matchQuality(fields, q);
      if (!quality) return;
      found.push({
        kind: 'troubleshooting',
        label,
        detail: 'Troubleshooting',
        ask: label,
        rank: rankFor('troubleshooting', quality)
      });
      return;
    }

    const quality = matchQuality(`${heading} ${fileLabel(path)}`, q);
    if (!heading || !quality) return;
    found.push({
      kind: 'doc',
      label: heading,
      detail: 'Documentation',
      ask: heading,
      rank: rankFor('doc', quality)
    });
  });

  const seen = new Set();
  const ranked = found
    .sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label))
    .filter((item) => {
      const key = `${item.kind}:${String(item.ask || '').toLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  const ordered = prefersRole(q)
    ? ranked
    : [...ranked.filter(item => item.kind === 'guide'), ...ranked.filter(item => item.kind !== 'guide')];
  return ordered.slice(0, SUGGESTION_LIMIT);
}
