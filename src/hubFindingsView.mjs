/**
 * Short, separate lines for a hub check (O4.3). One line per finding, in the order a person reads
 * them: can we reach the hub, is the token accepted, what releases are installed, are the required
 * APIs and operators there, and (derived, not read) how that compares with the chosen method.
 *
 * Connectivity and compatibility are different things. A hub that answers says nothing about
 * whether its release works with the chosen method. A fact the token could not read is shown as
 * "not read", never as missing.
 *
 * Pure. No I/O.
 */

const REASON_TEXT = Object.freeze({
  denied: 'permission denied, which does not mean it is missing',
  unreachable: 'the hub did not give a usable answer',
  not_requested: 'not checked'
});

/**
 * @param {object} findings  `report.findings` from the hub check (see buildHubFindings)
 * @returns {Array<{ id: string, label: string, text: string, tone: 'ok'|'warn'|'muted'|'error' }>}
 */
export function hubFindingsView(findings) {
  if (!findings || typeof findings !== 'object') return [];
  const lines = [];
  const add = (id, label, text, tone) => lines.push({ id, label, text, tone });

  const connectivity = findings.connectivity?.state;
  add('connectivity', 'Connection',
    connectivity === 'reachable' ? 'the hub answered' : (connectivity === 'unreachable' ? 'the hub did not answer' : 'not checked'),
    connectivity === 'reachable' ? 'ok' : (connectivity === 'unreachable' ? 'error' : 'muted'));

  const authentication = findings.authentication?.state;
  add('authentication', 'Token',
    { authenticated: 'accepted', denied: 'rejected for every request that was answered', not_established: 'not established' }[authentication] || 'not checked',
    authentication === 'authenticated' ? 'ok' : (authentication === 'denied' ? 'error' : 'muted'));

  const openshift = findings.openshift || {};
  if (openshift.state === 'read') add('openshift', 'Hub OpenShift', `${openshift.version}${openshift.channel ? ` (${openshift.channel})` : ''}`, 'ok');
  else if (openshift.state === 'absent') add('openshift', 'Hub OpenShift', 'no ClusterVersion was found', 'warn');
  else add('openshift', 'Hub OpenShift', `not read (${REASON_TEXT[openshift.reason] || 'not checked'})`, 'muted');

  for (const [id, label] of [['acm', 'ACM'], ['mce', 'Multicluster engine'], ['gitops', 'OpenShift GitOps']]) {
    const fact = findings[id] || {};
    if (fact.state === 'installed') {
      const health = fact.healthy === false ? ', not healthy' : '';
      add(id, label, `${fact.version || 'version not reported'} installed${fact.channel ? ` (channel ${fact.channel})` : ''}${health}`, fact.healthy === false ? 'warn' : 'ok');
    } else if (fact.state === 'subscribed') {
      add(id, label, 'subscribed, nothing installed yet', 'warn');
    } else if (fact.state === 'absent') {
      add(id, label, 'no Subscription found', id === 'mce' ? 'muted' : 'warn');
    } else {
      add(id, label, `not read (${REASON_TEXT[fact.reason] || 'not checked'})`, 'muted');
    }
  }

  const required = findings.requiredApis || {};
  const notMet = (required.items || []).filter((item) => item.state === 'not_met').length;
  const unknown = (required.items || []).filter((item) => item.state === 'unknown').length;
  add('requiredApis', 'Required APIs and operators',
    required.state === 'met' ? 'all found' : (required.state === 'not_met' ? `${notMet} not met${unknown ? `, ${unknown} not read` : ''}` : `incomplete, ${unknown} not read`),
    required.state === 'met' ? 'ok' : (required.state === 'not_met' ? 'error' : 'muted'));
  return lines;
}

/** One derived line from an O4.2 assessment. Counts only; the evidence stays with the release selector. */
export function hubCompatibilityLine(assessment) {
  if (!assessment?.summary) return null;
  const applicable = (assessment.components || []).filter((item) => item.applicable);
  const supported = assessment.summary.supported.length;
  const notVerified = assessment.summary.notVerified.length;
  const unsupported = assessment.summary.unsupported.length;
  const parts = [];
  if (supported) parts.push(`${supported} documented or validated`);
  if (notVerified) parts.push(`${notVerified} not verified`);
  if (unsupported) parts.push(`${unsupported} unsupported`);
  return {
    id: 'compatibility',
    label: 'Compatibility with this method',
    text: `${parts.join(', ') || 'nothing to assess'} of ${applicable.length}. Derived from the releases above and the selected release. Connectivity does not establish it.`,
    tone: unsupported ? 'error' : (notVerified ? 'warn' : 'ok')
  };
}
