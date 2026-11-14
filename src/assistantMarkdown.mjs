const SECTION = /^(Problem|Likely cause|Check first|Resolution|Verification|Simpler|Additional details|What this playbook does|Current configuration|Ansible command|Configuration files|Command-line extra vars|Form sources|Prerequisites|Expected changes)$/i;

function stripTags(value) {
  return String(value || '').replace(/<[^>]*>/g, '');
}

function pushText(tokens, value) {
  const text = stripTags(value);
  if (text) tokens.push({ type: 'text', text });
}

/** Allow only safe hrefs — no javascript:/data:; keep offline docs paths usable. */
export function sanitizeHref(href) {
  const raw = String(href || '').trim();
  if (!raw) return '';
  if (/^(javascript|data|vbscript):/i.test(raw)) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith('#') || raw.startsWith('/') || raw.startsWith('./') || raw.startsWith('../')) return raw;
  // Local documentation / role paths (no scheme)
  if (/^[a-zA-Z0-9._@+%-]+([/:.][a-zA-Z0-9._@+%-]+)+$/.test(raw)) return raw;
  return '';
}

/** Inline marks only. Tags are removed so the answer cannot run HTML. */
export function parseInlines(value) {
  const input = stripTags(value);
  const tokens = [];
  const pattern = /(\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*|__([^_]+)__|`([^`]+)`|(^|[^*_])\*([^*\n]+)\*|(^|[^_])_([^_\n]+)_)/g;
  let last = 0;
  let match = pattern.exec(input);
  while (match) {
    const lead = match[7] || match[9] || '';
    pushText(tokens, input.slice(last, match.index) + lead);
    if (match[2] != null) {
      const href = sanitizeHref(match[3]);
      if (href) tokens.push({ type: 'link', text: stripTags(match[2]), href });
      else pushText(tokens, stripTags(match[2]));
    } else if (match[4] != null || match[5] != null) {
      tokens.push({ type: 'strong', text: stripTags(match[4] || match[5]) });
    } else if (match[6] != null) {
      tokens.push({ type: 'code', text: stripTags(match[6]) });
    } else if (match[8] != null || match[10] != null) {
      tokens.push({ type: 'em', text: stripTags(match[8] || match[10]) });
    }
    last = match.index + match[0].length;
    match = pattern.exec(input);
  }
  pushText(tokens, input.slice(last));
  return tokens;
}

function isTableSeparator(line) {
  return /^\s*\|?[\s-:|]+\|[\s-:|]*\|?\s*$/.test(line) && /---/.test(line);
}

function splitTableRow(line) {
  let row = String(line || '').trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|')) row = row.slice(0, -1);
  return row.split('|').map(cell => parseInlines(cell.trim()));
}

function parseTable(lines, start) {
  const header = splitTableRow(lines[start]);
  let index = start + 1;
  if (index >= lines.length || !isTableSeparator(lines[index])) return null;
  index += 1;
  const rows = [];
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim() || !line.includes('|') || isTableSeparator(line)) break;
    if (/^\s*[-*#>]/.test(line) || /^\s*\d+[.)]\s/.test(line)) break;
    rows.push(splitTableRow(line));
    index += 1;
  }
  return { block: { type: 'table', header, rows }, next: index };
}

function parseProse(source) {
  const blocks = [];
  const lines = String(source || '').replace(/\r\n/g, '\n').split('\n');
  let index = 0;
  const flushParagraph = (buffer) => {
    const text = buffer.join(' ').replace(/[ \t]+/g, ' ').trim();
    buffer.length = 0;
    if (text) blocks.push({ type: 'paragraph', inlines: parseInlines(text) });
  };
  const paragraph = [];
  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();
    const heading = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    const section = trimmed.match(SECTION);
    const status = trimmed.match(/^Status:\s*(.*)$/);

    if (!trimmed) {
      flushParagraph(paragraph);
      index += 1;
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      flushParagraph(paragraph);
      blocks.push({ type: 'hr' });
      index += 1;
      continue;
    }

    if (trimmed.includes('|') && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
      flushParagraph(paragraph);
      const table = parseTable(lines, index);
      if (table) {
        blocks.push(table.block);
        index = table.next;
        continue;
      }
    }

    if (heading || section || status) {
      flushParagraph(paragraph);
      if (status) {
        blocks.push({ type: 'heading', level: 3, text: 'Additional details' });
        if (status[1]) blocks.push({ type: 'paragraph', inlines: parseInlines(`Status: ${status[1]}`) });
      } else if (heading) {
        blocks.push({
          type: 'heading',
          level: Math.min(6, heading[1].length),
          text: stripTags(heading[2].trim())
        });
      } else {
        blocks.push({ type: 'heading', level: 3, text: stripTags(section[1].trim()) });
      }
      index += 1;
      continue;
    }

    if (/^>\s?/.test(line)) {
      flushParagraph(paragraph);
      const quoteLines = [];
      while (index < lines.length && /^>\s?/.test(lines[index])) {
        quoteLines.push(lines[index].replace(/^>\s?/, ''));
        index += 1;
      }
      blocks.push({ type: 'blockquote', inlines: parseInlines(quoteLines.join(' ').trim()) });
      continue;
    }

    const bullet = line.match(/^\s*[-*]\s+(.+)$/);
    const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (bullet || ordered) {
      flushParagraph(paragraph);
      const items = [];
      const kind = bullet ? 'bullet' : 'ordered';
      while (index < lines.length) {
        const current = lines[index];
        const item = kind === 'bullet'
          ? current.match(/^\s*[-*]\s+(.+)$/)
          : current.match(/^\s*\d+[.)]\s+(.+)$/);
        if (!item) break;
        items.push(parseInlines(item[1]));
        index += 1;
      }
      blocks.push({ type: 'list', ordered: kind === 'ordered', items });
      continue;
    }

    paragraph.push(trimmed);
    index += 1;
  }
  flushParagraph(paragraph);
  return blocks;
}

export function parseAssistantMarkdown(source) {
  const text = String(source || '').replace(/\r\n/g, '\n');
  const blocks = [];
  const fence = /```([a-zA-Z0-9_-]*)[^\n]*\n([\s\S]*?)```/g;
  let last = 0;
  let match = fence.exec(text);
  while (match) {
    if (match.index > last) blocks.push(...parseProse(text.slice(last, match.index)));
    blocks.push({
      type: 'code',
      language: String(match[1] || '').trim().toLowerCase() || 'text',
      text: match[2].replace(/\n$/, '')
    });
    last = fence.lastIndex;
    match = fence.exec(text);
  }
  if (last < text.length) blocks.push(...parseProse(text.slice(last)));
  return blocks;
}

export function foldedSection(title) {
  const name = String(title || '').trim().toLowerCase();
  if (name === 'verification' || name === 'additional details') return title.trim();
  return '';
}

/** True when href should open via Documentation workspace / local bundle. */
export function isLocalDocHref(href) {
  const value = String(href || '').trim();
  if (!value || /^https?:\/\//i.test(value) || value.startsWith('#')) return false;
  return (
    value.includes('infra.automation_development_office/')
    || value.startsWith('docs/')
    || value.startsWith('roles/')
    || /\.md$/i.test(value)
  );
}
