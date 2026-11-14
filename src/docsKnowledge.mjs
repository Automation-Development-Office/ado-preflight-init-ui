// Shared loader for the bundled ADO documentation (same bundle the Assistant uses).

const SOURCES = ['/api/assistant/knowledge', '/assistant-knowledge.json'];

async function loadFrom(url, fetchImpl) {
  const response = await fetchImpl(url);
  if (!response || !response.ok) {
    throw new Error(`${url} returned ${response ? response.status : 'no response'}`);
  }
  const bundle = await response.json();
  const documents = bundle && Array.isArray(bundle.documents) ? bundle.documents : null;
  if (!documents) throw new Error(`${url} has no documents array`);
  return {
    documents: documents
      .filter(doc => doc && typeof doc.path === 'string')
      .map(doc => ({ path: doc.path, text: String(doc.text || '') })),
    source: url,
    collection: bundle.collection || ''
  };
}

/**
 * Try /api/assistant/knowledge, then /assistant-knowledge.json.
 * Returns { documents: [{path,text}], source }.
 */
export async function loadAssistantKnowledge(fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function') throw new Error('Documentation bundle unavailable: fetch is not available.');
  const failures = [];
  for (const url of SOURCES) {
    try {
      return await loadFrom(url, fetchImpl);
    } catch (e) {
      failures.push(e && e.message ? e.message : String(e));
    }
  }
  throw new Error(`Documentation bundle unavailable (${failures.join('; ')}). Rebuild and restart preflight.`);
}
