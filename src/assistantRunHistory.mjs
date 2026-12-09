/**
 * Questions about an EARLIER run ("What happened in the previous run?").
 *
 * Pure: no React. The only I/O is `loadRunHistorySummary`, which reads the same list Run History
 * shows (GET /api/history/runs) and keeps status text only.
 *
 * Why this exists. With no retained run, the Assistant answered "What happened in the previous
 * run?" from the closest documentation page, a troubleshooting entry about a fixed defect, under a
 * banner that says "Current execution". A documented past issue is not execution history. Rules:
 *   - A question about an earlier run is answered from Run History, never from documentation.
 *   - With no retained run the answer is "No previous runs are retained."
 *   - With retained runs the answer names the latest one (status, environment, job, time) and
 *     points at Run History for the log. It never quotes a log, a config or a secret.
 *   - If Run History cannot be read, the answer says so. It does not guess.
 */

const RUN_WORDS = '(?:bootstrap\\s+|playbook\\s+|install\\s+)?(?:run|runs|bootstrap|execution)';
const WHEN = '(?:previous|last|earlier|prior|past|most recent|latest|older)';

// Specific on purpose. A troubleshooting question that merely mentions "the earlier run" ("Launch
// Workflow is disabled and the earlier run console is shown") or "why did <error> fail" stays
// documentation: a history question asks about the run, so it opens with a question or request word,
// or it is a short phrase about the run itself.
const ASKS = '(?:what|how|did|was|were|tell|show|summari[sz]e|explain|describe|status|when|which|give|list)';
const PATTERNS = [
  new RegExp(`^\\s*${ASKS}\\b.{0,50}\\b${WHEN}\\s+${RUN_WORDS}\\b`),
  new RegExp(`^\\s*(?:the\\s+)?${WHEN}\\s+${RUN_WORDS}\\b.{0,12}$`),
  new RegExp(`^\\s*what happened\\b.{0,40}\\b(?:run|bootstrap|execution)\\b`),
  new RegExp(`^\\s*did\\s+(?:the|my|that|last|previous)?\\s*(?:bootstrap|run)\\b.{0,30}\\b(?:fail|succeed|complete|finish|work|pass)\\b`)
];
// Help about the Run History screen itself is documentation, not a question about a run.
const SCREEN_HELP = /\b(what does|what is|how do i|how to|where is|where do|explain)\b.{0,40}\brun history\b|\brun history (show|screen|page|retention|setting)/;

export function isRunHistoryQuestion(question) {
  const q = String(question || '').toLowerCase();
  if (!q.trim() || SCREEN_HELP.test(q)) return false;
  return PATTERNS.some((re) => re.test(q));
}

const text = (value, max = 80) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * Reduce the GET /api/history/runs body to what an answer may say.
 * @returns {{known: false}|{known: true, retained: number, latest: null|{
 *   job: string, status: string, environment: string, title: string, startedAt: number|null, duration: string
 * }}}
 */
export function summarizeRunHistory(body) {
  if (!body || typeof body !== 'object' || !Array.isArray(body.runs)) return { known: false };
  const retained = Number.isFinite(Number(body.retained)) ? Number(body.retained) : body.runs.length;
  const first = body.runs[0];
  const latest = first && typeof first === 'object'
    ? {
      job: text(first.jobLabel || (first.jobNumber ? `#${first.jobNumber}` : ''), 16),
      status: text(first.status, 24),
      environment: text(first.environment, 48),
      title: text(first.title, 80),
      startedAt: Number.isFinite(Number(first.startedAt)) && Number(first.startedAt) > 0 ? Number(first.startedAt) : null,
      duration: text(first.duration, 24)
    }
    : null;
  return { known: true, retained: Math.max(0, retained), latest };
}

/** Reads the retained-run list. Never throws; an unreadable list is `{known: false}`. */
export async function loadRunHistorySummary(fetchImpl = (typeof fetch === 'function' ? fetch : null)) {
  if (!fetchImpl) return { known: false };
  try {
    const response = await fetchImpl('/api/history/runs?limit=1&sort=latest');
    if (!response || !response.ok) return { known: false };
    return summarizeRunHistory(await response.json());
  } catch {
    return { known: false };
  }
}

function when(startedAt) {
  if (!startedAt) return '';
  try {
    return new Date(startedAt).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
  } catch {
    return '';
  }
}

/**
 * The answer to a question about an earlier run, or null when the question is not about one.
 * @param {string} question
 * @param {object|null} session  Assistant session context. `session.runHistory` is a summarizeRunHistory() value.
 */
export function buildRunHistoryAnswer(question, session = null) {
  if (!isRunHistoryQuestion(question)) return null;
  const history = session?.runHistory && typeof session.runHistory === 'object' ? session.runHistory : { known: false };
  const current = session?.currentExecution?.available === true ? session.currentExecution.headline : '';
  const base = { kind: 'run-history', topic: 'run-history', documents: [], commands: [], contextual: false, historical: true };

  if (history.known !== true) {
    return {
      ...base,
      label: 'Run history',
      answer: [
        'Run History could not be read just now, so I cannot say whether an earlier run exists.',
        'Open Run History from the left menu to see the retained runs. I will not describe a run I cannot see.'
      ].join('\n\n')
    };
  }
  if (history.retained === 0 || !history.latest) {
    return {
      ...base,
      label: 'Run history',
      answer: [
        'No previous runs are retained.',
        'Run History is empty, so there is no earlier execution to explain.'
          + (current ? ` What is planned next is shown in Step 5 and Step 6 (${current}).` : ' Open Step 5 or Step 6 to see what the next run will do.')
      ].join('\n\n')
    };
  }
  const run = history.latest;
  const lines = [
    `Latest retained run (from Run History): ${[run.job, run.title].filter(Boolean).join(' ') || 'a run'}`,
    `Status: ${run.status || 'unknown'}`,
    run.environment ? `Environment: ${run.environment}` : '',
    when(run.startedAt) ? `Started: ${when(run.startedAt)}` : '',
    run.duration ? `Duration: ${run.duration}` : ''
  ].filter(Boolean).map((line) => `- ${line}`);
  return {
    ...base,
    label: 'Run history',
    answer: [
      `This is an earlier run, not the current plan. ${history.retained} run${history.retained === 1 ? ' is' : 's are'} retained.`,
      lines.join('\n'),
      'Open Run History for the full log, events and result of this run. The Assistant does not read or repeat log text.',
      current ? `Current plan (not yet run): ${current}` : ''
    ].filter(Boolean).join('\n\n')
  };
}
