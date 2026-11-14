import React, { useEffect, useMemo, useRef, useState } from 'react';
import { loadAssistantKnowledge } from './docsKnowledge.mjs';
import {
  DOC_CATEGORIES,
  DOC_COLLAPSIBLE_CATEGORIES,
  DOC_DEFAULT_EXPANDED,
  buildDocsToc,
  searchDocuments,
  groupSearchResults,
  relatedDocuments,
  suggestDocQueries,
  findComponentDocument,
  parseFrontmatter,
  parseDocInlines,
  prepareArticleView,
  highlightMatches,
  guideNavigationTarget
} from './docsCatalog.mjs';

// Presentational only. Renders the SAME bundle the ADO Assistant searches.
// Markdown is turned into React text nodes; raw HTML is never injected.

function Inlines({ text }) {
  return parseDocInlines(text).map((t, i) => {
    if (t.type === 'code') return <code key={i} className="ado-docs-inline-code">{t.text}</code>;
    if (t.type === 'strong') return <strong key={i}>{t.text}</strong>;
    if (t.type === 'em') return <em key={i}>{t.text}</em>;
    if (t.type === 'link') {
      return <a key={i} href={t.href} target="_blank" rel="noopener noreferrer">{t.text}</a>;
    }
    return <React.Fragment key={i}>{t.text}</React.Fragment>;
  });
}

function Highlighted({ text, query }) {
  return highlightMatches(text, query).map((part, i) => (
    part.type === 'mark'
      ? <mark key={i} className="ado-docs-mark">{part.text}</mark>
      : <React.Fragment key={i}>{part.text}</React.Fragment>
  ));
}

function CodeBlock({ text, lang }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="ado-docs-code">
      <div className="ado-docs-code-bar">
        <span className="ado-docs-code-lang">{lang || 'code'}</span>
        <button type="button" className="ado-docs-copy" onClick={copy}>
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre><code>{text}</code></pre>
    </div>
  );
}

function BlockView({ block }) {
  const inl = value => <Inlines text={value} />;
  if (block.type === 'heading') {
    const Tag = `h${Math.min(6, Math.max(3, block.level + 1))}`;
    return <Tag className={`ado-docs-h ado-docs-h${Math.min(4, block.level)}`}>{inl(block.text)}</Tag>;
  }
  if (block.type === 'list') {
    const List = block.ordered ? 'ol' : 'ul';
    return (
      <List className={`ado-docs-list${block.ordered ? ' ado-docs-list-steps' : ''}`}>
        {block.items.map((it, j) => <li key={j}>{inl(it)}</li>)}
      </List>
    );
  }
  if (block.type === 'code') return <CodeBlock text={block.text} lang={block.lang} />;
  if (block.type === 'table') {
    return (
      <div className="ado-docs-table-wrap">
        <table className="ado-docs-table">
          <thead>
            <tr>{block.header.map((h, j) => <th key={j}>{inl(h)}</th>)}</tr>
          </thead>
          <tbody>
            {block.rows.map((r, j) => (
              <tr key={j}>{r.map((c, k) => <td key={k}>{inl(c)}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return <p className="ado-docs-p">{inl(block.text)}</p>;
}

function ArticleBody({ model }) {
  return (
    <div className="ado-docs-markdown">
      {model.blocks.map((b, i) => {
        if (b.type === 'section' || b.type === 'procedure') {
          return (
            <section key={b.id || i} id={b.id} className={`ado-docs-section${b.quiet ? ' is-quiet' : ''}${b.type === 'procedure' ? ' is-procedure' : ''}`}>
              <h2 className={`ado-docs-section-title${b.quiet ? ' is-quiet' : ''}`}>{b.title}</h2>
              <div className="ado-docs-section-body">
                {b.blocks.map((child, j) => <BlockView key={j} block={child} />)}
              </div>
            </section>
          );
        }
        if (b.type === 'callout') {
          return (
            <aside key={b.id || i} id={b.id} className={`ado-docs-callout ado-docs-callout-${b.tone || 'note'}`}>
              <div className="ado-docs-callout-title">
                <span className="ado-docs-callout-icon" aria-hidden="true">{b.tone === 'warning' ? '!' : 'i'}</span>
                {b.title}
              </div>
              <div className="ado-docs-callout-body">
                {b.blocks.map((child, j) => <BlockView key={j} block={child} />)}
              </div>
            </aside>
          );
        }
        return <BlockView key={i} block={b} />;
      })}
    </div>
  );
}

function categoryTitle(id) {
  return (DOC_CATEGORIES.find(c => c.id === id) || {}).title || id;
}

function buildAskContext(selected, body, lede) {
  const excerpt = (lede || body || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*`|_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 420);
  return [
    `Using the local documentation article "${selected.title}" (${selected.path}).`,
    selected.roleLabel ? `Ansible role: ${selected.roleLabel}.` : '',
    excerpt ? `Article context: ${excerpt}` : '',
    'Explain this guide and how to use it in Preflight Init. Prefer this article and related troubleshooting.'
  ].filter(Boolean).join('\n');
}

export default function DocumentationWorkspace({
  isDark,
  onAskAssistant,
  onOpenAction,
  onShowInForm,
  initialPath = '',
  initialCategory = '',
  initialComponentId = '',
  initialQuery = '',
  focusKey = 0
}) {
  const [state, setState] = useState({ status: 'loading', documents: [], error: '' });
  const [query, setQuery] = useState(initialQuery || '');
  const [selectedPath, setSelectedPath] = useState(initialPath || '');
  const [expandedCats, setExpandedCats] = useState(() => new Set(DOC_DEFAULT_EXPANDED));
  const [componentFilter, setComponentFilter] = useState('');
  const [suggestOpen, setSuggestOpen] = useState(false);
  const searchRef = useRef(null);
  const articleRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    loadAssistantKnowledge()
      .then(({ documents }) => {
        if (!cancelled) setState({ status: 'ready', documents, error: '' });
      })
      .catch(e => {
        if (!cancelled) setState({ status: 'error', documents: [], error: e.message || String(e) });
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (initialPath) setSelectedPath(initialPath);
    if (initialQuery) {
      setQuery(initialQuery);
      setSuggestOpen(false);
    }
    if (initialCategory) {
      setExpandedCats(prev => new Set([...prev, initialCategory]));
    }
  }, [focusKey, initialPath, initialCategory, initialQuery]);

  const toc = useMemo(() => buildDocsToc(state.documents), [state.documents]);
  const flat = useMemo(
    () => toc.flatMap(g => g.items.map(item => ({ ...item, categoryId: g.categoryId }))),
    [toc]
  );

  useEffect(() => {
    if (!initialComponentId || state.status !== 'ready') return;
    const hit = findComponentDocument(state.documents, initialComponentId);
    if (hit?.path) {
      setSelectedPath(hit.path);
      setExpandedCats(prev => new Set([...prev, 'components']));
      setComponentFilter(String(initialComponentId).replace(/_/g, ' '));
    }
  }, [initialComponentId, state.status, state.documents, focusKey]);

  // Expand the category that owns the selected article.
  useEffect(() => {
    const item = flat.find(d => d.path === selectedPath);
    if (item?.categoryId) {
      setExpandedCats(prev => new Set([...prev, item.categoryId]));
    }
  }, [selectedPath, flat]);

  const results = useMemo(() => searchDocuments(state.documents, query), [state.documents, query]);
  const groupedResults = useMemo(() => groupSearchResults(results), [results]);
  const suggestions = useMemo(
    () => suggestDocQueries(state.documents, query, 8),
    [state.documents, query]
  );
  const searching = query.trim().length >= 2;

  const selected = useMemo(() => {
    const byPath = flat.find(d => d.path === selectedPath);
    if (byPath) return byPath;
    const gs = toc.find(g => g.categoryId === 'getting-started');
    if (gs?.items?.length) return { ...gs.items[0], categoryId: gs.categoryId };
    return flat[0] || null;
  }, [flat, toc, selectedPath]);

  const selectedDoc = selected && state.documents.find(d => d.path === selected.path);
  const rawBody = selectedDoc ? parseFrontmatter(selectedDoc.text).body : '';
  const article = useMemo(
    () => prepareArticleView(rawBody, selected?.title || ''),
    [rawBody, selected?.title]
  );
  const related = useMemo(
    () => (selected ? relatedDocuments(state.documents, selected.path, 5) : []),
    [state.documents, selected]
  );
  const navTarget = selected ? guideNavigationTarget(selected.path) : null;

  useEffect(() => {
    if (articleRef.current) articleRef.current.scrollTop = 0;
  }, [selected?.path, searching]);

  const open = path => {
    setSelectedPath(path);
    setQuery('');
    setSuggestOpen(false);
  };

  const ask = seed => {
    if (typeof onAskAssistant === 'function') onAskAssistant(seed || '');
  };

  const askAboutPage = () => {
    if (!selected) return;
    ask(buildAskContext(selected, rawBody, article.lede || selected.snippet));
  };

  const toggleCat = id => {
    setExpandedCats(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const filterTocItems = (group) => {
    if (!DOC_COLLAPSIBLE_CATEGORIES.has(group.categoryId) || !componentFilter.trim()) {
      return group.items;
    }
    if (group.categoryId !== 'components' && group.categoryId !== 'troubleshooting') {
      return group.items;
    }
    const q = componentFilter.trim().toLowerCase();
    return group.items.filter(item => {
      const hay = `${item.title} ${item.roleName || ''} ${item.roleLabel || ''} ${item.path}`.toLowerCase();
      return hay.includes(q);
    });
  };

  const crumb = selected
    ? `${categoryTitle(selected.categoryId)} / ${selected.title}`
    : '';

  const showInForm = () => {
    if (selected?.helpId && typeof onOpenAction === 'function') {
      onOpenAction({ type: 'help', target: selected.helpId });
      return;
    }
    if (navTarget?.type === 'help' && typeof onOpenAction === 'function') {
      onOpenAction(navTarget);
      return;
    }
    if (navTarget?.type === 'wizard' && typeof onShowInForm === 'function') {
      onShowInForm({ wizardStep: navTarget.step, path: selected.path, title: selected.title });
      return;
    }
    if (navTarget?.type === 'assistant') {
      askAboutPage();
      return;
    }
    if (selected?.roleName && typeof onShowInForm === 'function') {
      onShowInForm({ componentId: selected.roleName, path: selected.path, title: selected.title });
      return;
    }
    if (typeof onShowInForm === 'function') {
      onShowInForm({ path: selected?.path, title: selected?.title });
    }
  };

  const canShowInForm = Boolean(
    selected?.helpId
    || navTarget?.type === 'wizard'
    || navTarget?.type === 'help'
    || (selected?.roleName && typeof onShowInForm === 'function')
  );

  return (
    <section className="ado-docs-workspace" data-theme={isDark ? 'dark' : 'light'}>
      <header className="ado-docs-hero">
        <div className="ado-docs-hero-row">
          <div>
            <h2 className="ado-docs-title">Documentation</h2>
            <p className="ado-docs-subtitle">ADO Preflight Init guides and automation reference</p>
          </div>
          <button
            type="button"
            className="ado-docs-ask-btn"
            onClick={() => (selected && !searching ? askAboutPage() : ask(query.trim() ? `Explain ${query.trim()}` : ''))}
          >
            Ask Assistant
          </button>
        </div>

        <div className="ado-docs-search-wrap" ref={searchRef}>
          <input
            type="search"
            className="ado-docs-search"
            aria-label="Search documentation"
            placeholder="Search documentation, components, commands…"
            value={query}
            onChange={e => {
              setQuery(e.target.value);
              setSuggestOpen(true);
            }}
            onFocus={() => setSuggestOpen(true)}
            onBlur={() => window.setTimeout(() => setSuggestOpen(false), 150)}
            autoComplete="off"
          />
          {suggestOpen && !searching && suggestions.length > 0 && (
            <ul className="ado-docs-suggest" role="listbox">
              {suggestions.map(s => (
                <li key={s.path}>
                  <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => open(s.path)}>
                    <span className="ado-docs-suggest-title">{s.title}</span>
                    <span className="ado-docs-suggest-cat">{categoryTitle(s.categoryId)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </header>

      {state.status === 'loading' && (
        <div className="ado-docs-state" role="status">Loading documentation…</div>
      )}
      {state.status === 'error' && (
        <div className="ado-docs-state ado-docs-state-error" role="alert">
          <strong>Documentation is unavailable.</strong>
          <p>{state.error}</p>
        </div>
      )}
      {state.status === 'ready' && !toc.length && (
        <div className="ado-docs-state">
          No documentation was found in the bundle. Rebuild the assistant knowledge bundle and restart preflight.
        </div>
      )}

      {state.status === 'ready' && toc.length > 0 && (
        <div className="ado-docs-layout">
          <nav className="ado-docs-toc" aria-label="Documentation browse">
            <div className="ado-docs-toc-heading">Browse</div>
            {toc.map(group => {
              const expanded = expandedCats.has(group.categoryId);
              const showCount = DOC_COLLAPSIBLE_CATEGORIES.has(group.categoryId);
              const items = filterTocItems(group);
              const forceCollapsed = showCount && !expanded;
              return (
                <div key={group.categoryId} className={`ado-docs-toc-group${expanded ? ' is-open' : ''}`}>
                  <button
                    type="button"
                    className="ado-docs-toc-group-btn"
                    aria-expanded={expanded}
                    onClick={() => toggleCat(group.categoryId)}
                  >
                    <span className="ado-docs-toc-chevron" aria-hidden="true">{expanded ? '▾' : '▸'}</span>
                    <span className="ado-docs-toc-group-title">{group.title}</span>
                    {showCount && <span className="ado-docs-toc-count">{group.items.length}</span>}
                  </button>
                  {!forceCollapsed && group.categoryId === 'components' && (
                    <input
                      type="search"
                      className="ado-docs-toc-filter"
                      placeholder="Find a component…"
                      aria-label="Filter components"
                      value={componentFilter}
                      onChange={e => setComponentFilter(e.target.value)}
                    />
                  )}
                  {!forceCollapsed && (
                    <ul className="ado-docs-toc-list">
                      {items.map(item => {
                        const active = !searching && selected && selected.path === item.path;
                        return (
                          <li key={item.path}>
                            <button
                              type="button"
                              className={`ado-docs-toc-link${active ? ' is-active' : ''}`}
                              aria-current={active ? 'page' : undefined}
                              title={item.roleLabel || item.path}
                              onClick={() => open(item.path)}
                            >
                              {item.title}
                            </button>
                          </li>
                        );
                      })}
                      {items.length === 0 && (
                        <li className="ado-docs-toc-empty">No matches</li>
                      )}
                    </ul>
                  )}
                </div>
              );
            })}
          </nav>

          <main className="ado-docs-viewer" ref={articleRef}>
            {searching ? (
              <div className="ado-docs-results">
                <div className="ado-docs-results-meta">
                  {results.length} result{results.length === 1 ? '' : 's'} for “{query.trim()}”
                </div>
                {!results.length && (
                  <div className="ado-docs-empty">
                    <p>No documentation matches that search.</p>
                    <p className="ado-docs-empty-hint">Try a component name, command, or symptom — or ask the local Assistant.</p>
                    <button type="button" className="ado-docs-text-btn" onClick={() => ask(`Explain ${query.trim()}`)}>
                      Ask ADO Assistant
                    </button>
                  </div>
                )}
                {groupedResults.map(group => (
                  <div key={group.categoryId} className="ado-docs-result-group">
                    <h3 className="ado-docs-result-group-title">{group.title}</h3>
                    <ul className="ado-docs-result-list">
                      {group.items.slice(0, 40).map(hit => (
                        <li key={hit.path}>
                          <button type="button" className="ado-docs-result-link" onClick={() => open(hit.path)}>
                            <span className="ado-docs-result-title">
                              <Highlighted text={hit.title} query={query} />
                            </span>
                            <span className="ado-docs-result-cat">{categoryTitle(hit.categoryId)}</span>
                            {hit.roleLabel && <span className="ado-docs-result-role">{hit.roleLabel}</span>}
                            {hit.snippet && (
                              <span className="ado-docs-result-snippet">
                                <Highlighted text={hit.snippet} query={query} />
                              </span>
                            )}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            ) : selected ? (
              <div className="ado-docs-reader">
                <article className="ado-docs-article">
                  <div className="ado-docs-crumb">{crumb.toUpperCase()}</div>
                  <h1 className="ado-docs-article-title">{selected.title}</h1>
                  {selected.roleLabel && (
                    <div className="ado-docs-role-line">
                      Ansible role: <code>{selected.roleLabel}</code>
                    </div>
                  )}
                  {(article.lede || selected.snippet) && (
                    <p className="ado-docs-lede">
                      <Inlines text={article.lede || selected.snippet} />
                    </p>
                  )}

                  <div className="ado-docs-actions">
                    {canShowInForm && (
                      <button type="button" className="ado-docs-action ado-docs-action-primary" onClick={showInForm}>
                        Show in Preflight Init
                      </button>
                    )}
                    <button type="button" className="ado-docs-action" onClick={askAboutPage}>
                      Ask about this guide
                    </button>
                    {selected.roleName && (
                      <button
                        type="button"
                        className="ado-docs-action"
                        onClick={() => ask(
                          `Explain the ${selected.roleLabel || selected.roleName} component and how to configure it in Preflight.\nArticle: ${selected.path}`
                        )}
                      >
                        Explain this component
                      </button>
                    )}
                  </div>

                  <div className="ado-docs-divider" />

                  <ArticleBody model={article} />

                  {related.length > 0 && (
                    <footer className="ado-docs-related">
                      <h2 className="ado-docs-related-title">Related articles</h2>
                      <ul>
                        {related.map(r => (
                          <li key={r.path}>
                            <button type="button" className="ado-docs-text-btn" onClick={() => open(r.path)}>
                              {r.title}
                            </button>
                            <span className="ado-docs-related-cat"> · {categoryTitle(r.categoryId)}</span>
                          </li>
                        ))}
                      </ul>
                    </footer>
                  )}
                </article>

                {article.outline.length > 2 && (
                  <aside className="ado-docs-onpage" aria-label="On this page">
                    <div className="ado-docs-onpage-title">On this page</div>
                    <ul>
                      {article.outline.map(item => (
                        <li key={item.id}>
                          <a href={`#${item.id}`} onClick={e => {
                            e.preventDefault();
                            document.getElementById(item.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                          }}
                          >
                            {item.title}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </aside>
                )}
              </div>
            ) : (
              <div className="ado-docs-empty">Select a document from Browse.</div>
            )}
          </main>
        </div>
      )}
    </section>
  );
}
