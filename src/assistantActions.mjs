/**
 * Navigation phrases that map to steps showAssistantStep already highlights.
 * Anything else stays a documentation question.
 */
const ROUTES = [
  {
    step: 'git',
    pattern: /show me where to configure git|where (?:do i|should i|to) configure git|show me (?:the )?git configuration/i
  },
  {
    step: 'install',
    pattern: /show me where to install aap|show me the install aap form|show me install aap/i
  }
];

export function navigationStep(question) {
  const asked = String(question || '').trim();
  const route = ROUTES.find(item => item.pattern.test(asked));
  return route ? route.step : '';
}
