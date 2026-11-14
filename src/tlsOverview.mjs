/**
 * Read-only TLS / Skip-verify overview for Step 1.
 * Does not invent a global TLS controller — each row mirrors an existing form field.
 */

export function buildTlsOverview(source = {}) {
  const gitSkip = source?.git?.skip_tls_verify === true
    || source?.git?.skip_tls_verify === 'true'
    || source?.git?.skip_tls_verify === 1;
  const rows = [
    {
      id: 'aap',
      label: 'AAP / Controller API',
      path: 'aap.skip_tls_verify',
      skipVerify: source?.aap?.skip_tls_verify === true,
      editableIn: 'Configure AAP → General'
    },
    {
      id: 'openshift',
      label: 'OpenShift API',
      path: 'openshift.skip_tls_verify',
      skipVerify: source?.openshift?.skip_tls_verify !== false,
      editableIn: 'Configure OpenShift → General'
    },
    {
      id: 'git',
      label: 'Git (SCM clone / push)',
      path: 'git.skip_tls_verify',
      skipVerify: gitSkip,
      editableIn: 'Step 2 → Git configuration'
    },
    {
      id: 'keycloak_gateway',
      label: 'AAP Gateway → Keycloak',
      path: 'aap.auth.keycloak_oidc.verify_ssl (inverted)',
      skipVerify: source?.aap?.auth?.keycloak_oidc?.enabled === true
        && source?.aap?.auth?.keycloak_oidc?.verify_ssl === false,
      editableIn: 'Configure AAP → Authentication',
      applicable: source?.aap?.auth?.keycloak_oidc?.enabled === true
    }
  ].filter(row => row.applicable !== false);

  return {
    rows,
    // UI-only preference — never claim it mutates all connections until wired.
    preference: {
      default_skip_verify: source?.tls_preferences?.default_skip_verify === true,
      apply_to_all: false
    },
    note: 'Per-connection Skip TLS settings above are Available. A single global TLS preference that updates every integration is Under Construction and does not change these rows yet.'
  };
}
