/**
 * Synthetic Step 6 playbook-runner fixture for visual QA.
 * Activate with ?visualFixture=playbook-runner (no Bootstrap).
 */

export const PLAYBOOK_RUNNER_VISUAL_FIXTURE_QUERY = 'playbook-runner';

export function isPlaybookRunnerVisualFixture(search = '') {
  try {
    const params = new URLSearchParams(
      String(search || (typeof window !== 'undefined' ? window.location.search : ''))
    );
    return params.get('visualFixture') === PLAYBOOK_RUNNER_VISUAL_FIXTURE_QUERY;
  } catch {
    return false;
  }
}

/** Three available playbooks across categories for layout / selection checks. */
export function buildPlaybookRunnerVisualFixturePlan() {
  return {
    planId: 'visual-fixture-playbook-runner',
    environment: 'dev',
    steps: [
      {
        id: 'cert_manager_ingress',
        title: 'ADO | Update Default Ingress Certificate',
        playbook: 'playbooks/cert-manager/ado-update-default-ingress-cert-bootstrap.yml',
        available: true,
        makes_changes: true
      },
      {
        id: 'cert_manager_deploy',
        title: 'ADO | Deploy cert-manager',
        playbook: 'playbooks/cert-manager/ado-deploy-and-configure-bootstrap.yml',
        available: true,
        makes_changes: true
      },
      {
        id: 'openshift_htpasswd',
        title: 'ADO | Configure OpenShift HTPasswd',
        playbook: 'playbooks/openshift/ado-create-htpass-user-bootstrap.yml',
        available: true,
        makes_changes: true
      }
    ]
  };
}
