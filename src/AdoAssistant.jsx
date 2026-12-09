import { describeExplainSubject } from './assistantCurrentExecution.mjs';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button, Tooltip } from '@patternfly/react-core';
import './ado-assistant.css';
import { navigationStep } from './assistantActions.mjs';
import {
  foldedSection,
  isLocalDocHref,
  parseAssistantMarkdown,
  sanitizeHref
} from './assistantMarkdown.mjs';
import { answerWithoutBundle, requestAssistantAnswer } from './assistantAnswerProvider.mjs';
import { describeAsk } from './assistantKnowledge.mjs';
import { isRunHistoryQuestion, loadRunHistorySummary } from './assistantRunHistory.mjs';
import { suggestionAction, suggestTopics } from './assistantSuggestions.mjs';

function GroupVarsPanel({ groupVars }) {
  const files = groupVars?.files || [];
  const [selected, setSelected] = useState(groupVars?.defaultFile || files[0]?.name || '');
  useEffect(() => {
    setSelected(groupVars?.defaultFile || files[0]?.name || '');
  }, [groupVars?.dir, groupVars?.defaultFile]);
  if (!groupVars) return null;
  const current = files.find(f => f.name === selected) || files[0];
  const contentHasState = /^state:\s*\S+/m.test(String(current?.content || ''));
  const playbook = String(groupVars.playbook || '');
  const showStateHint = /cert-manager|htpass|deploy|bootstrap/i.test(playbook);
  return (
    <div className="ado-assistant-group-vars">
      <p className="ado-assistant-answer-heading">
        group_vars on disk ({groupVars.dir || 'group_vars/all/<env>'})
      </p>
      {showStateHint && (
        <p className="ado-assistant-group-vars-state">
          <strong>state</strong>
          {contentHasState
            ? ' — see this file (below). Controller survey / Additional options -e state=absent still override.'
            : " — not in this file yet. Roles use state|default('present') so install runs without -e state. Use Common extra vars (state=absent) or -e state=absent to uninstall. Re-run Bootstrap to write state: present into vars_*.yml."}
        </p>
      )}
      {groupVars.error && !files.length ? (
        <p className="ado-assistant-answer-line">{groupVars.error}</p>
      ) : (
        <>
          <label className="ado-assistant-group-vars-label" htmlFor={`ado-gv-${groupVars.dir}-${current?.name || 'file'}`}>
            File
          </label>
          <select
            id={`ado-gv-${groupVars.dir}-${current?.name || 'file'}`}
            className="ado-assistant-group-vars-select"
            value={current?.name || ''}
            onChange={e => setSelected(e.target.value)}
          >
            {files.map(f => (
              <option key={f.name} value={f.name}>
                {f.path}{f.preferred ? ' ★' : ''}{f.vault ? ' (vault)' : ''}
              </option>
            ))}
          </select>
          {current && (
            <pre className="ado-assistant-group-vars-pre" tabIndex={0}>
              {current.content || '# (empty)'}
            </pre>
          )}
          <small className="ado-assistant-group-vars-hint">
            ★ = playbook vars_files for this component. Secrets / vault / PEM redacted.
          </small>
        </>
      )}
    </div>
  );
}

function InlineText({ tokens, onOpenDoc }) {
  return (tokens || []).map((token, index) => {
    if (token.type === 'strong') return <strong key={index}>{token.text}</strong>;
    if (token.type === 'em') return <em key={index}>{token.text}</em>;
    if (token.type === 'code') return <code key={index}>{token.text}</code>;
    if (token.type === 'link') {
      const href = sanitizeHref(token.href);
      if (!href) return <span key={index}>{token.text}</span>;
      if (isLocalDocHref(href)) {
        return (
          <button
            key={index}
            type="button"
            className="ado-assistant-md-link"
            onClick={() => {
              const hashAt = href.indexOf('#');
              onOpenDoc?.(hashAt >= 0 ? href.slice(0, hashAt) : href, hashAt >= 0 ? href.slice(hashAt + 1) : '');
            }}
          >
            {token.text}
          </button>
        );
      }
      return (
        <a
          key={index}
          className="ado-assistant-md-link"
          href={href}
          target={/^https?:\/\//i.test(href) ? '_blank' : undefined}
          rel={/^https?:\/\//i.test(href) ? 'noopener noreferrer' : undefined}
        >
          {token.text}
        </a>
      );
    }
    return <span key={index}>{token.text}</span>;
  });
}

function CodeFence({ language, text, onCopy }) {
  const label = String(language || 'text').toLowerCase();
  const pretty = label === 'bash' || label === 'shell' || label === 'sh'
    ? 'Bash · Secrets redacted'
    : label === 'text'
      ? 'Text'
      : `${label.charAt(0).toUpperCase()}${label.slice(1)}`;
  return (
    <div className="ado-assistant-code">
      <div className="ado-assistant-code-bar">
        <span className="ado-assistant-code-lang">{pretty}</span>
        <button type="button" className="ado-assistant-code-copy" onClick={() => onCopy?.(text)}>
          Copy
        </button>
      </div>
      <pre className="ado-assistant-code-pre"><code>{text}</code></pre>
    </div>
  );
}

function MarkdownBlocks({ blocks, onCopy, onOpenDoc, commandTexts }) {
  return blocks.map((block, index) => {
    if (block.type === 'paragraph') {
      return <p key={index}><InlineText tokens={block.inlines} onOpenDoc={onOpenDoc} /></p>;
    }
    if (block.type === 'blockquote') {
      return (
        <blockquote key={index} className="ado-assistant-md-quote">
          <InlineText tokens={block.inlines} onOpenDoc={onOpenDoc} />
        </blockquote>
      );
    }
    if (block.type === 'hr') return <hr key={index} className="ado-assistant-md-hr" />;
    if (block.type === 'list') {
      const Tag = block.ordered ? 'ol' : 'ul';
      return (
        <Tag key={index}>
          {block.items.map((item, itemIndex) => (
            <li key={itemIndex}><InlineText tokens={item} onOpenDoc={onOpenDoc} /></li>
          ))}
        </Tag>
      );
    }
    if (block.type === 'table') {
      return (
        <div key={index} className="ado-assistant-md-table-wrap">
          <table className="ado-assistant-md-table">
            <thead>
              <tr>
                {(block.header || []).map((cell, cellIndex) => (
                  <th key={cellIndex}><InlineText tokens={cell} onOpenDoc={onOpenDoc} /></th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(block.rows || []).map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, cellIndex) => (
                    <td key={cellIndex}><InlineText tokens={cell} onOpenDoc={onOpenDoc} /></td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    if (block.type === 'code') {
      const body = String(block.text || '').trim();
      if (commandTexts?.has(body)) return null;
      return (
        <CodeFence
          key={index}
          language={block.language}
          text={block.text}
          onCopy={onCopy}
        />
      );
    }
    return null;
  });
}

function MarkdownAnswer({ text, onCopy, onOpenDoc, commandTexts }) {
  const blocks = parseAssistantMarkdown(text);
  const sections = [];
  let current = { title: '', level: 3, folded: '', blocks: [] };
  const push = () => {
    if (current.title || current.blocks.length) sections.push(current);
  };
  blocks.forEach(block => {
    if (block.type !== 'heading') {
      current.blocks.push(block);
      return;
    }
    push();
    current = {
      title: block.text,
      level: block.level || 3,
      folded: foldedSection(block.text),
      blocks: []
    };
  });
  push();
  return (
    <div className="ado-assistant-answer ado-assistant-md">
      {sections.map((section, index) => {
        const body = (
          <MarkdownBlocks
            blocks={section.blocks}
            onCopy={onCopy}
            onOpenDoc={onOpenDoc}
            commandTexts={commandTexts}
          />
        );
        if (!section.title) return <div key={index} className="ado-assistant-md-chunk">{body}</div>;
        if (section.folded) {
          return (
            <details key={index} className="ado-assistant-fold">
              <summary>{section.title}</summary>
              {body}
            </details>
          );
        }
        const Heading = section.level <= 2 ? 'h2' : 'h3';
        return (
          <section key={index} className="ado-assistant-md-section">
            <Heading className={section.level <= 2 ? 'ado-assistant-md-title' : 'ado-assistant-md-heading'}>
              {section.title}
            </Heading>
            {body}
          </section>
        );
      })}
    </div>
  );
}

const WALKTHROUGHS = [
  { id: 'aap', label: 'Install AAP on OpenShift', ask: 'How do I install AAP on OpenShift?' },
  { id: 'local', label: 'Not using AAP', ask: 'Show me how to use Not using AAP' }
];

/** Only phrases answerQuestion() already treats as troubleshooting follow-ups. */
function followUpChips(message) {
  if (!message || message.pending || message.kind !== 'documented') return [];
  if (!String(message.answer || '').includes('documented troubleshooting entry')) return [];
  const chips = [];
  if (message.commands?.length) chips.push({ label: 'Show commands', ask: 'Give me the commands' });
  chips.push({ label: 'Explain the fix', ask: 'How do I fix it' });
  return chips;
}

const DEFAULT_WIDTH = 480;

function clampWidth(value) {
  const max = Math.max(320, Math.min(960, (typeof window !== 'undefined' ? window.innerWidth : 1200) - 24));
  return Math.min(max, Math.max(320, value));
}

const guides = {
  aap: {
    label: 'Install AAP on OpenShift',
    steps: [
      ['install', 'Enable installation', 'Open Install AAP and select “Install AAP on OpenShift”. Leave Controller configuration off for an install-only run.'],
      ['connection', 'Connect to OpenShift', 'Enter your cluster API URL and API token in the form. Keep credentials in the form, not in this conversation. Review TLS certificate verification for your cluster.'],
      ['namespace', 'Choose the namespace', 'Enter the namespace for the new AAP instance. Use your environment’s naming convention.'],
      ['version', 'Choose version and operator scope', 'Select the intended AAP version and operator scope. Check existing operator installations first: multiple operator versions cannot coexist on the same cluster.'],
      ['storage', 'Choose storage', 'Choose a storage class appropriate for AAP. Review the route host, replicas, and license settings in the same form.'],
      ['review', 'Review before running', 'Review the normal Preflight validation and bootstrap settings. In a disconnected environment, the required operator catalog, images, collections, and execution environment must already be available internally. This walkthrough does not check their availability or start an installation.']
    ]
  },
  local: {
    label: 'Not using AAP',
    steps: [
      ['local-mode', 'Choose Not using AAP', 'On Step 1 — Environment & Platform Selection, choose Not using AAP. Bootstrap will generate the playbook repository in this pod without configuring Controller. The Step 3 AAP tab is hidden in this mode.'],
      ['local-env', 'Name the environment', 'Still on Step 1, set the environment name and domain, tick your target platforms, and set the vault password. Then complete Step 2 — Git configuration and Step 3 — Platform Configuration (OpenShift tab) for the cluster you will deploy to. Secrets stay in the form (and later vault files), not in this chat.'],
      ['local-components', 'Select components', 'On Step 4 — Components & Profiles, choose a profile or pick components and configure them. Those selections drive the generated playbooks and the ordered local run list. Review them on Step 5 — Review & Validate.'],
      ['local-bootstrap', 'Run Bootstrap', 'On Step 6 — Bootstrap Execution, use Run Bootstrap in the ADO Bootstrap Console. That only generates the repository and group_vars (no Controller). Wait for the run to finish and read the result in the log.'],
      ['local-options', 'Common extra vars + Additional options', 'On Step 6, Common extra vars (shown once Bootstrap has produced a playbook plan) sets state=present|absent for every playbook (install vs uninstall). Additional ansible-playbook options in the console is for rare global flags. Prefer each playbook’s Options for channel / freeform -e.'],
      ['local-playbooks', 'Run generated playbooks', 'On Step 6 after Bootstrap, open Generated Playbooks. Check the playbooks to run, use Options and Preview on each row, Preview Commands for all checked items, then Run Selected Playbooks. Click ? on a preview line for a step-through explanation in this assistant.'],
      ['local-acm-fleet', 'ACM Fleet Management UI', 'After ACM succeeds, refresh the OpenShift console. Open Fleet Management (or All Clusters). ADO enables acm + mce Console plug-ins by default; if missing, re-run the ACM playbook with state=present.']
    ]
  }
};

function GuideProgress({ guideId, installed, connectionReady, namespaceReady, notUsingAap, envReady, componentsReady, localPlanReady }) {
  if (guideId === 'local') {
    return (
      <>
        <ul className="ado-assistant-progress">
          <li>{notUsingAap ? '✓' : '○'} Not using AAP selected</li>
          <li>{envReady ? '✓' : '○'} Environment and domain entered</li>
          <li>{componentsReady ? '✓' : '○'} Components selected</li>
          <li>{localPlanReady ? '✓' : '○'} Bootstrap completed (local playbook plan ready)</li>
        </ul>
        <small>Progress reflects form state only — not a successful cluster deploy.</small>
      </>
    );
  }
  return (
    <>
      <ul className="ado-assistant-progress">
        <li>{installed ? '✓' : '○'} Install AAP selected</li>
        <li>{connectionReady ? '✓' : '○'} API host and token entered</li>
        <li>{namespaceReady ? '✓' : '○'} Namespace entered</li>
      </ul>
      <small>Entered values are not a connectivity or deployment check.</small>
    </>
  );
}

function ClearIcon() {
  return <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M9 3h6l1 2h4v2H4V5h4l1-2zm1 6h2v9h-2V9zm4 0h2v9h-2V9zM7 9h2v9H7V9z"/></svg>;
}
function ExpandIcon() {
  return <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M4 10V4h6v2H6v4H4zm14 0V6h-4V4h6v6h-2zM4 14h2v4h4v2H4v-6zm14 6h-6v-2h4v-4h2v6z"/></svg>;
}
function RestoreIcon() {
  return <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M8 4h2v4h4V6h2v6H8V4zm8 10v6h-2v-4h-4v-2h6z"/></svg>;
}
function CloseIcon() {
  return <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12 19 17.6 17.6 19 12 13.4 6.4 19 5 17.6 10.6 12 5 6.4z"/></svg>;
}
function SendIcon() {
  return <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M12 4l6 8h-4v8h-4v-8H6l6-8z"/></svg>;
}
function AssistantMark() {
  return <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 4v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/></svg>;
}

export default function AdoAssistant({
  open,
  onClose,
  onShow,
  onOpenDoc,
  seedMessage,
  onSeedConsumed,
  seedAsk,
  onSeedAskConsumed,
  sessionContext = null,
  executionContext = null,
  installed,
  connectionReady,
  namespaceReady,
  notUsingAap,
  envReady,
  componentsReady,
  localPlanReady,
  dark
}) {
  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState([]);
  const [knowledge, setKnowledge] = useState(null);
  const [error, setError] = useState('');
  const [highlight, setHighlight] = useState(-1);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [guidesOpen, setGuidesOpen] = useState(false);
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  const [expanded, setExpanded] = useState(false);
  const [showJump, setShowJump] = useState(false);
  const heading = useRef(null);
  const composerRef = useRef(null);
  const transcriptRef = useRef(null);
  const knowledgeRef = useRef(null);
  const sessionContextRef = useRef(sessionContext);
  const executionContextRef = useRef(executionContext);
  const widthBeforeExpand = useRef(DEFAULT_WIDTH);
  const messagesRef = useRef(messages);
  const followLatestRef = useRef(true);
  const programmaticScroll = useRef(false);
  const scrollIntent = useRef(null);
  messagesRef.current = messages;
  knowledgeRef.current = knowledge;
  sessionContextRef.current = sessionContext;
  executionContextRef.current = executionContext;

  const loadKnowledge = () => {
    if (knowledge) return Promise.resolve(knowledge);
    const load = url => fetch(url).then(r => {
      if (!r.ok) throw new Error(`Documentation bundle unavailable (${r.status}). Rebuild and restart preflight.`);
      return r.json();
    });
    return load('/api/assistant/knowledge')
      .catch(() => load('/assistant-knowledge.json'))
      .then(bundle => {
        setKnowledge(bundle);
        setError('');
        return bundle;
      })
      .catch(e => {
        setError(e.message);
        return null;
      });
  };

  useEffect(() => {
    if (!open) return;
    composerRef.current?.focus();
    if (!knowledgeRef.current) loadKnowledge();
  }, [open]);

  useEffect(() => {
    if (!open || !seedMessage) return;
    setMessages(m => [...m, {
      question: seedMessage.question,
      answer: seedMessage.answer,
      documents: seedMessage.documents || [],
      commands: seedMessage.commands || [],
      groupVars: seedMessage.groupVars || null,
      // An explanation of one playbook command. Labelled against the current execution when shown.
      explain: true,
      playbook: seedMessage.playbook || '',
      title: seedMessage.title || ''
    }].slice(-40));
    onSeedConsumed?.();
  }, [open, seedMessage]);

  useEffect(() => {
    if (!open || !seedAsk) return;
    const asked = String(seedAsk || '').trim();
    // Snapshot before clearing focusComponent in the parent (Ask Assistant seed).
    const sessionSnapshot = sessionContextRef.current;
    onSeedAskConsumed?.();
    if (asked) submitQuestion(asked, sessionSnapshot);
  }, [open, seedAsk]);

  useEffect(() => {
    if (!open) return;
    document.documentElement.style.setProperty('--ado-assistant-width', `${width}px`);
  }, [open, width]);

  useEffect(() => {
    const node = transcriptRef.current;
    if (!open || !node) return undefined;
    const onScroll = () => {
      const distance = node.scrollHeight - node.scrollTop - node.clientHeight;
      const near = distance < 72;
      setShowJump(!near && messagesRef.current.length > 0);
      if (programmaticScroll.current) return;
      followLatestRef.current = near;
    };
    node.addEventListener('scroll', onScroll, { passive: true });
    return () => node.removeEventListener('scroll', onScroll);
  }, [open]);

  useLayoutEffect(() => {
    const intent = scrollIntent.current;
    const node = transcriptRef.current;
    if (!open || !intent || !node) return;
    if (intent.part === 'answer' && !followLatestRef.current) {
      scrollIntent.current = null;
      setShowJump(true);
      return;
    }
    const target = node.querySelector(`[data-exchange="${intent.key}"] [data-message-part="${intent.part}"]`);
    scrollIntent.current = null;
    if (!target) return;
    programmaticScroll.current = true;
    target.scrollIntoView({ block: intent.part === 'answer' ? 'start' : 'nearest' });
    window.requestAnimationFrame(() => {
      programmaticScroll.current = false;
      const distance = node.scrollHeight - node.scrollTop - node.clientHeight;
      setShowJump(distance >= 72 && messagesRef.current.length > 0);
    });
  }, [messages, open]);

  useEffect(() => {
    if (!open) return;
    const masthead = document.getElementById('ado-masthead');
    if (!masthead) return;
    const update = () => document.documentElement.style.setProperty('--ado-masthead-height', `${masthead.getBoundingClientRect().bottom}px`);
    const observer = new ResizeObserver(update);
    observer.observe(masthead);
    update();
    return () => observer.disconnect();
  }, [open]);

  const suggestions = useMemo(
    () => (suggestOpen ? suggestTopics(knowledge?.documents, question, WALKTHROUGHS) : []),
    [suggestOpen, knowledge, question]
  );
  const followUps = useMemo(() => {
    const last = [...messages].reverse().find(item => !item.pending && item.answer);
    return followUpChips(last);
  }, [messages]);

  if (!open) return null;

  const submitQuestion = async (raw, sessionOverride = null) => {
    const asked = String(raw ?? question).trim();
    if (!asked) return;
    const exchangeKey = `${Date.now()}-${messagesRef.current.length}`;
    let sessionForAsk = sessionOverride || sessionContextRef.current;
    const askedExecution = executionContextRef.current
      ? { key: executionContextRef.current.key, headline: executionContextRef.current.headline }
      : null;
    setQuestion('');
    setSuggestOpen(false);
    setHighlight(-1);
    setGuidesOpen(false);
    followLatestRef.current = true;
    scrollIntent.current = { key: exchangeKey, part: 'user' };
    composerRef.current?.focus();
    const navStep = navigationStep(asked);
    if (navStep) onShow?.(navStep);
    const history = messagesRef.current
      .filter(item => !item.pending && item.answer)
      .map(item => ({
        question: item.question,
        topic: item.topic,
        answer: item.answer
      }));
    // Show a short label for article-seeded asks; the seed text carries the article path.
    setMessages(current => [...current, { key: exchangeKey, question: describeAsk(asked), pending: true }].slice(-40));
    // A question about an earlier run is answered from Run History (text only), read at ask time.
    if (isRunHistoryQuestion(asked)) {
      sessionForAsk = { ...(sessionForAsk || {}), runHistory: await loadRunHistorySummary() };
    }
    let docs = knowledgeRef.current?.documents;
    if (!Array.isArray(docs)) {
      const bundle = await loadKnowledge();
      docs = bundle?.documents;
    }
    let result;
    if (!Array.isArray(docs)) {
      result = answerWithoutBundle(asked);
    } else {
      try {
        result = await requestAssistantAnswer({
          question: asked,
          documents: docs,
          history,
          sessionContext: sessionForAsk
        });
      } catch (err) {
        result = {
          kind: 'unavailable',
          answer: err?.message || 'The documentation bundle did not load. This is not a search miss. Rebuild and restart preflight, then ask again.',
          documents: [],
          commands: []
        };
      }
    }
    if (!result || typeof result.answer !== 'string') {
      result = {
        kind: 'unavailable',
        answer: 'The documentation bundle did not load. This is not a search miss. Rebuild and restart preflight, then ask again.',
        documents: [],
        commands: []
      };
    }
    setMessages(current => {
      // Match on the exchange key. The pending row shows a short label (describeAsk),
      // so comparing question text never matched article-seeded asks and left the
      // row on "Searching local ADO documentation…" forever.
      const index = current.findLastIndex(item => item.pending && item.key === exchangeKey);
      if (index < 0) return current;
      const next = current.slice();
      scrollIntent.current = { key: current[index].key, part: 'answer' };
      next[index] = {
        key: current[index].key,
        question: describeAsk(asked),
        step: 0,
        // A session answer quotes the current execution as it was then. It is labelled if that changed.
        ...(result.contextual && askedExecution ? { askedExecution } : {}),
        ...result
      };
      return next;
    });
    composerRef.current?.focus();
  };

  const activateSuggestion = (item) => {
    const action = suggestionAction(item);
    setSuggestOpen(false);
    setHighlight(-1);
    if (!action.ask) return;
    submitQuestion(action.ask);
  };

  const ask = (event) => {
    event.preventDefault();
    if (suggestOpen && highlight >= 0 && suggestions[highlight]) {
      activateSuggestion(suggestions[highlight]);
      return;
    }
    submitQuestion(question);
  };

  const jumpToLatest = () => {
    const node = transcriptRef.current;
    if (!node) return;
    followLatestRef.current = true;
    programmaticScroll.current = true;
    node.scrollTo({ top: node.scrollHeight });
    window.requestAnimationFrame(() => {
      programmaticScroll.current = false;
      setShowJump(false);
    });
  };

  const onComposerKeyDown = (event) => {
    if (event.key === 'Escape') {
      if (suggestOpen) {
        event.stopPropagation();
        setSuggestOpen(false);
        setHighlight(-1);
      } else if (guidesOpen) {
        event.stopPropagation();
        setGuidesOpen(false);
      }
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      if (suggestOpen && suggestions.length && highlight >= 0) {
        event.preventDefault();
        activateSuggestion(suggestions[highlight]);
        return;
      }
      if (!suggestOpen || !suggestions.length || highlight < 0) {
        event.preventDefault();
        submitQuestion(question);
      }
      return;
    }
    if (!suggestOpen || !suggestions.length) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlight(index => (index + 1) % suggestions.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlight(index => (index <= 0 ? suggestions.length - 1 : index - 1));
    }
  };

  const moveStep = (index, delta) => {
    setMessages(current => current.map((item, itemIndex) => {
      if (itemIndex !== index || !guides[item.guide]) return item;
      const count = guides[item.guide].steps.length;
      const step = Math.min(count - 1, Math.max(0, (item.step || 0) + delta));
      return { ...item, step };
    }));
  };

  const startResize = (event) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = width;
    const move = (ev) => {
      setExpanded(false);
      setWidth(clampWidth(startWidth + (startX - ev.clientX)));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const toggleExpand = () => {
    if (expanded) {
      setExpanded(false);
      setWidth(clampWidth(widthBeforeExpand.current || DEFAULT_WIDTH));
      return;
    }
    widthBeforeExpand.current = width;
    setExpanded(true);
    setWidth(clampWidth(Math.min(960, Math.round(window.innerWidth * 0.7))));
  };

  const copyCommand = async text => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      setError('Could not copy. Select the command and copy it manually.');
    }
  };

  return (
    <aside
      className={`ado-assistant ${dark ? 'dark' : ''}${expanded ? ' is-expanded' : ''}`}
      aria-labelledby="ado-assistant-title"
      onKeyDown={event => { if (event.key === 'Escape' && !suggestOpen && !guidesOpen) onClose(); }}
    >
      <div
        className="ado-assistant-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize ADO Assistant"
        onPointerDown={startResize}
      />
      <header>
        <div className="ado-assistant-title">
          <h2 id="ado-assistant-title" ref={heading} tabIndex={-1}>ADO Assistant</h2>
          <span className="ado-assistant-offline" title="Answers come from the local documentation bundle">Offline</span>
        </div>
        <div className="ado-assistant-header-actions">
          <Tooltip content="Clear">
            <Button variant="plain" className="ado-assistant-icon-btn" aria-label="Clear conversation" onClick={() => { setMessages([]); setQuestion(''); setError(''); }}>
              <ClearIcon />
            </Button>
          </Tooltip>
          <Tooltip content={expanded ? 'Restore' : 'Expand'}>
            <Button variant="plain" className="ado-assistant-icon-btn" aria-label={expanded ? 'Restore' : 'Expand'} onClick={toggleExpand}>
              {expanded ? <RestoreIcon /> : <ExpandIcon />}
            </Button>
          </Tooltip>
          <Tooltip content="Close">
            <Button variant="plain" className="ado-assistant-icon-btn" aria-label="Close ADO Assistant" onClick={onClose}>
              <CloseIcon />
            </Button>
          </Tooltip>
        </div>
      </header>
      {executionContext && (
        <div
          className="ado-assistant-current"
          data-testid="assistant-current-execution"
          data-available={executionContext.available ? 'true' : 'false'}
          data-source={executionContext.source || 'none'}
        >
          <strong>{executionContext.headline}</strong>
          {executionContext.available && executionContext.excluded?.length > 0 && (
            <span> · Saved, not in this run: {executionContext.excluded.join(', ')}</span>
          )}
          {!executionContext.available && (
            <span> · Open Step 5 or Step 6 to see the reviewed plan. Answers here are documentation, not a statement about what will run.</span>
          )}
        </div>
      )}
      <div className="ado-assistant-body" ref={transcriptRef} aria-live="polite">
        {messages.length === 0 && (
          <div className="ado-assistant-empty">
            <p className="ado-assistant-empty-title">How can I help with ADO?</p>
            <p>Ask about a role, a troubleshooting topic, or start a walkthrough. Answers come from the local ADO documentation bundle.</p>
            <div className="ado-assistant-walkthroughs">
              {WALKTHROUGHS.map(item => (
                <Button key={item.id} type="button" variant="secondary" onClick={() => submitQuestion(item.ask)}>{item.label}</Button>
              ))}
            </div>
          </div>
        )}
        {messages.map((item, index) => {
          const guideDef = item.guide && guides[item.guide] ? guides[item.guide] : null;
          const guideStep = guideDef ? guideDef.steps[item.step || 0] || guideDef.steps[0] : null;
          return (
            <div key={item.key || `${item.question}-${index}`} data-exchange={item.key || index} className="ado-assistant-message">
              <div className="ado-assistant-user" data-message-part="user">
                <p>{item.question}</p>
              </div>
              <div className={`ado-assistant-reply${item.kind === 'none' ? ' is-none' : ''}${item.kind === 'unavailable' ? ' is-unavailable' : ''}`} data-message-part="answer">
                <div className="ado-assistant-reply-meta">
                  <span className="ado-assistant-mark" aria-hidden="true"><AssistantMark /></span>
                  <span className="ado-assistant-reply-label">ADO Assistant</span>
                  <span className="ado-assistant-offline is-inline">Offline</span>
                </div>
                <div className="ado-assistant-reply-body">
                {!item.pending && item.explain && (() => {
                  const subject = describeExplainSubject({ message: item, execution: executionContext });
                  return (
                    <p
                      className={`ado-assistant-subject is-${subject.kind}`}
                      data-testid="assistant-subject"
                      data-kind={subject.kind}
                    >
                      <strong>{subject.label}</strong>
                      {subject.note ? <span> {subject.note}</span> : null}
                    </p>
                  );
                })()}
                {!item.pending && item.askedExecution && executionContext && item.askedExecution.key !== executionContext.key && (
                  <p className="ado-assistant-subject is-component-information" data-testid="assistant-earlier-answer">
                    <strong>Earlier answer.</strong> When you asked: {item.askedExecution.headline}. Now: {executionContext.headline}.
                  </p>
                )}
                {!item.pending && item.historical && item.label && (
                  <p
                    className="ado-assistant-subject is-historical"
                    data-testid="assistant-historical-label"
                    data-kind={item.kind === 'run-history' ? 'run-history' : 'documented-issue'}
                  >
                    <strong>{item.label}</strong>
                    <span>
                      {item.kind === 'run-history'
                        ? ' Read from Run History. It is not part of the current execution.'
                        : ' Documentation of a problem that was found and fixed. It is not a record of a run in this session and not part of the current execution.'}
                    </span>
                  </p>
                )}
                {item.pending && <p>Searching local ADO documentation…</p>}
                {!item.pending && item.kind === 'unavailable' && <p className="ado-assistant-unavailable" role="alert">{item.answer}</p>}
                {!item.pending && item.kind !== 'unavailable' && (
                  <MarkdownAnswer
                    text={item.answer}
                    onCopy={copyCommand}
                    onOpenDoc={onOpenDoc}
                    commandTexts={new Set((item.commands || []).map(command => String(command.text || '').trim()))}
                  />
                )}
                {item.followUp && <p className="ado-assistant-follow-up">{item.followUp}</p>}
                {item.commands?.map(command => (
                  <CodeFence
                    key={`${command.label}-${command.text.slice(0, 24)}`}
                    language="bash"
                    text={command.text}
                    onCopy={copyCommand}
                  />
                ))}
                {item.groupVars && <GroupVarsPanel groupVars={item.groupVars} />}
                {guideDef && guideStep && (
                  <div className="ado-assistant-step">
                    <small>{guideDef.label} — step {(item.step || 0) + 1} of {guideDef.steps.length}</small>
                    <h3>{guideStep[1]}</h3>
                    <p>{guideStep[2]}</p>
                    <Button variant="primary" onClick={() => onShow?.(guideStep[0])}>Show me</Button>
                    <div className="ado-assistant-navigation">
                      <Button variant="link" isDisabled={!item.step} onClick={() => moveStep(index, -1)}>Back</Button>
                      <Button variant="link" isDisabled={(item.step || 0) >= guideDef.steps.length - 1} onClick={() => moveStep(index, 1)}>Next</Button>
                    </div>
                    <GuideProgress
                      guideId={item.guide}
                      installed={installed}
                      connectionReady={connectionReady}
                      namespaceReady={namespaceReady}
                      notUsingAap={notUsingAap}
                      envReady={envReady}
                      componentsReady={componentsReady}
                      localPlanReady={localPlanReady}
                    />
                  </div>
                )}
                {(item.documents?.length > 0 || (!item.pending && item.answer)) && (
                  <div className="ado-assistant-actions">
                    {!item.pending && item.answer && (
                      <button type="button" className="ado-assistant-chip" onClick={() => copyCommand(item.answer)}>Copy</button>
                    )}
                    {item.documents?.length > 0 && (
                      <details className="ado-assistant-sources">
                        <summary>Sources</summary>
                        {item.documents.map(doc => (
                          <button
                            key={`${doc.path}#${doc.section || ''}`}
                            type="button"
                            className="ado-assistant-source"
                            onClick={() => onOpenDoc?.(doc.path, doc.section || '')}
                          >
                            {doc.sectionTitle ? `${doc.sectionTitle} — ${doc.path}` : doc.path}
                          </button>
                        ))}
                      </details>
                    )}
                  </div>
                )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      {error && <p className="ado-assistant-error" role="alert">{error}</p>}
      <form className="ado-assistant-composer" onSubmit={ask} onKeyDown={onComposerKeyDown}>
        {showJump && (
          <button type="button" className="ado-assistant-jump" onClick={jumpToLatest}>Jump to latest</button>
        )}
        {suggestOpen && suggestions.length > 0 && (
          <ul className="ado-assistant-suggestions" id="ado-assistant-suggestions" role="listbox" aria-label="Suggested topics">
            {suggestions.map((item, index) => (
              <li key={`${item.kind}-${item.ask}`} role="presentation">
                <button
                  type="button"
                  role="option"
                  id={`ado-suggest-${index}`}
                  aria-selected={index === highlight}
                  className={`ado-assistant-suggestion${index === highlight ? ' is-active' : ''}`}
                  onMouseDown={event => event.preventDefault()}
                  onMouseEnter={() => setHighlight(index)}
                  onClick={() => activateSuggestion(item)}
                >
                  {item.label}
                  <small>{item.detail}</small>
                </button>
              </li>
            ))}
          </ul>
        )}
        {followUps.length > 0 && (
          <div className="ado-assistant-follow-ups">
            {followUps.map(item => (
              <button key={item.ask} type="button" className="ado-assistant-chip" onClick={() => submitQuestion(item.ask)}>{item.label}</button>
            ))}
          </div>
        )}
        <div className="ado-assistant-field">
          <textarea
            ref={composerRef}
            aria-label="Ask ADO Assistant"
            aria-autocomplete="list"
            aria-controls="ado-assistant-suggestions"
            aria-expanded={suggestOpen && suggestions.length > 0}
            aria-activedescendant={highlight >= 0 ? `ado-suggest-${highlight}` : undefined}
            placeholder={messages.length ? 'Ask a follow-up...' : 'Ask about ADO, OpenShift, AAP, or troubleshooting'}
            rows={3}
            value={question}
            onChange={event => {
              setQuestion(event.target.value);
              setSuggestOpen(true);
              setHighlight(-1);
            }}
          />
          <div className="ado-assistant-field-actions">
            <div className="ado-assistant-guides">
              <button
                type="button"
                className="ado-assistant-chip"
                aria-expanded={guidesOpen}
                aria-label="Guides"
                onClick={() => setGuidesOpen(openGuides => !openGuides)}
              >
                Guides
              </button>
              {guidesOpen && (
                <div className="ado-assistant-guides-menu" role="menu">
                  {WALKTHROUGHS.map(item => (
                    <button key={item.id} type="button" role="menuitem" onClick={() => submitQuestion(item.ask)}>{item.label}</button>
                  ))}
                </div>
              )}
            </div>
            <button type="submit" className="ado-assistant-send" aria-label="Send" disabled={!question.trim()}>
              <SendIcon />
            </button>
          </div>
        </div>
        <small className="ado-assistant-ground">ADO documentation only</small>
      </form>
    </aside>
  );
}
