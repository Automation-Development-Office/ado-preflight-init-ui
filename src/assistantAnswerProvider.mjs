import { answerQuestion } from './assistantKnowledge.mjs';

/**
 * The conversation UI calls this boundary and renders the result.
 * It does not know whether the answer came from local search or, later,
 * a disconnected ADO-only model.
 *
 * A provider receives { question, documents, history } and returns the
 * same object shape as answerQuestion(): answer, documents, commands,
 * kind, topic, guide, followUp, groupVars.
 *
 * The current provider is local ADO search only. No model and no network.
 */
const BUNDLE_MISSING = 'The documentation bundle did not load. This is not a search miss. Rebuild and restart preflight, then ask again.';

/**
 * Predefined walkthroughs do not need the documentation bundle.
 * Any other question refuses instead of inventing an answer.
 */
const OFFLINE_WALKTHROUGHS = [
  {
    ask: 'how do i install aap on openshift?',
    guide: 'aap',
    topic: 'install-aap',
    answer: 'Let’s walk through installing a new AAP instance on OpenShift. Use “Show me” to follow the existing form.'
  },
  {
    ask: 'show me how to use not using aap',
    guide: 'local',
    topic: 'not-using-aap',
    answer: 'Let’s walk through Not using AAP: generate the playbook repo in this pod, then run the generated playbooks here (no Controller). Use “Show me” to jump to each form section. After Bootstrap, use each playbook’s Options (state / channel / -e) and Preview ? for a step-through explain.'
  }
];

export function answerWithoutBundle(question) {
  const asked = String(question || '').trim().toLowerCase();
  const walkthrough = OFFLINE_WALKTHROUGHS.find(item => item.ask === asked);
  if (walkthrough) {
    return {
      kind: 'guide',
      guide: walkthrough.guide,
      topic: walkthrough.topic,
      answer: walkthrough.answer,
      documents: [],
      commands: []
    };
  }
  return {
    kind: 'unavailable',
    topic: '',
    answer: BUNDLE_MISSING,
    documents: [],
    commands: []
  };
}

export function localAdoSearchProvider({ question, documents, history, sessionContext = null }) {
  if (!Array.isArray(documents)) return answerWithoutBundle(question);
  return answerQuestion(question, documents, history, sessionContext);
}

export async function requestAssistantAnswer(input, provider = localAdoSearchProvider) {
  return provider(input);
}
