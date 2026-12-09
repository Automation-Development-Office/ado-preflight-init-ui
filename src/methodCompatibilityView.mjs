/**
 * Presentation of a method compatibility assessment (O4.2). The assessment in
 * `methodCompatibility.mjs` holds the findings. This file only words them, so the wording can
 * change without touching a finding, and the readiness adapter never reads these strings.
 */

import { INSTALL_METHOD_AUTOSHIFT } from './openshiftInstallMethods.mjs';
import { COMPAT_BASES, COMPAT_STATUS } from './methodCompatibility.mjs';

const SHORT_BY_METHOD = Object.freeze({
  [INSTALL_METHOD_AUTOSHIFT]: { autoshift_target: 'AutoShift provisioning' }
});

const SHORT = Object.freeze({
  agent_installer_artifacts: 'Agent-based Installer',
  acm_hub: 'ACM hub platform',
  acm_target: 'ACM managing this cluster',
  mce_hub: 'MCE hub platform',
  mce_target: 'MCE provisioning this cluster',
  autoshift_hub: 'AutoShift on the hub',
  autoshift_target: 'AutoShift managing this cluster',
  gitops_hub: 'OpenShift GitOps on the hub',
  airgap_architect: 'Airgap Architect',
  operator_catalog: 'Operator catalog and channels'
});

export const TONES = Object.freeze({
  documented_support: 'ok',
  documentation_validated: 'ok',
  runtime_verified: 'ok',
  not_verified: 'muted',
  unsupported: 'error'
});

function sentence(item) {
  const where = item.role === 'hub'
    ? (item.evaluatedOpenShift ? `hub ${item.evaluatedOpenShift}` : 'hub release not read')
    : `OpenShift ${item.evaluatedOpenShift}`;
  switch (item.status) {
    case COMPAT_STATUS.DOCUMENTATION_VALIDATED:
      return 'Artifact generation validated against documentation.';
    case COMPAT_STATUS.DOCUMENTED_SUPPORT:
      return `Documented support (${where}).`;
    case COMPAT_STATUS.RUNTIME_VERIFIED:
      return `Runtime verified (${where}).`;
    case COMPAT_STATUS.UNSUPPORTED:
      return `Unsupported (${where}).`;
    default:
      return item.role === 'hub' && !item.evaluatedOpenShift
        ? 'Not verified. The hub release has not been read.'
        : (item.role === 'hub'
          ? `Compatibility not verified for this hub release (${item.evaluatedOpenShift}).`
          : 'Compatibility not verified for this release.');
  }
}

/**
 * @returns {{ heading: string, lines: Array<{id: string, text: string, status: string, tone: string}>,
 *   details: Array<object>, hubKnown: boolean, blocked: boolean }}
 */
export function compatibilityView(assessment) {
  const selected = assessment?.selected || {};
  const heading = selected.valid
    ? `OpenShift ${selected.raw} selected.`
    : (selected.raw ? `"${selected.raw}" is not a release.` : 'No OpenShift release selected.');
  const applicable = (assessment?.components || []).filter((item) => item.applicable);
  const lines = applicable.map((item) => {
    const label = SHORT_BY_METHOD[assessment.method]?.[item.id] || SHORT[item.id] || item.label;
    return { id: item.id, text: `${label}: ${sentence(item)}`, status: item.status, tone: TONES[item.status] || 'muted' };
  });
  const details = applicable.map((item) => ({
    id: item.id,
    label: SHORT_BY_METHOD[assessment.method]?.[item.id] || SHORT[item.id] || item.label,
    statusLabel: item.statusLabel,
    basis: COMPAT_BASES[item.basis] || COMPAT_BASES.none,
    componentVersion: item.componentVersion,
    evaluatedOpenShift: item.evaluatedOpenShift,
    limitation: item.limitation,
    evidence: item.evidence.map((entry) => ({
      title: entry.title,
      url: entry.url,
      checkedOn: entry.checkedOn || 'not read',
      note: entry.note
    }))
  }));
  return {
    heading,
    lines,
    details,
    hubKnown: Boolean(assessment?.hub?.known),
    blocked: assessment?.summary?.planning === 'blocked'
  };
}

/**
 * What a hub check (`POST /api/openshift/hub-discovery`) tells the assessment. Only the hub's own
 * OpenShift, ACM and GitOps releases are read, and only when the check read them. An item that was
 * not read leaves the field empty, which the assessment treats as "not read".
 */
export function hubFactsFromReport(report) {
  // O4.3: the normalized findings carry the INSTALLED releases only. A release an upgrade is moving
  // to is not installed, and a fact that was not read stays empty ("not read"), never "absent".
  const findings = report?.findings;
  if (findings && typeof findings === 'object' && findings.contractVersion) {
    const installed = (fact) => (fact?.state === 'installed' && /^\d+\.\d+/.test(String(fact.version || '')) ? String(fact.version).trim() : '');
    return {
      openshift: findings.openshift?.state === 'read' && /^\d+\.\d+/.test(String(findings.openshift.version || '')) ? String(findings.openshift.version).trim() : '',
      acm: installed(findings.acm),
      mce: installed(findings.mce),
      gitops: installed(findings.gitops)
    };
  }
  // A report without findings (an older server, or a test double): read the same facts from items.
  const items = Array.isArray(report?.items) ? report.items : [];
  const item = (id) => items.find((entry) => entry?.id === id && entry.state !== 'unknown') || null;
  const versionOf = (entry) => /\bversion (\d+\.\d+(?:\.\d+)?)/.exec(String(entry?.value || ''))?.[1] || '';
  const openshift = item('openshift-version');
  return {
    openshift: /^\d+\.\d+/.test(String(openshift?.value || '')) ? String(openshift.value).trim() : '',
    acm: versionOf(item('acm-operator')),
    mce: versionOf(item('mce-operator')),
    gitops: versionOf(item('gitops-operator'))
  };
}
