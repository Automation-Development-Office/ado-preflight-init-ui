/**
 * Shared OpenShift API Token help copy (popover + docs alignment).
 * Example uses 8h — never ship 876000h (100 year) examples again.
 */

export const OPENSHIFT_TOKEN_HELP_DURATION = '8h';

export const OPENSHIFT_TOKEN_OC_COMMANDS = `# Create service account
oc create serviceaccount ansible-sa \\
  -n kube-system

# Assign cluster role
oc adm policy add-cluster-role-to-user \\
  cluster-admin \\
  system:serviceaccount:kube-system:ansible-sa

# Generate an 8-hour token
oc create token ansible-sa \\
  -n kube-system --duration=${OPENSHIFT_TOKEN_HELP_DURATION}`;

export const OPENSHIFT_TOKEN_HELP = Object.freeze({
  intro: 'Generate a service account token for OpenShift automation.',
  warningTitle: 'Administrative privileges',
  warningBody:
    'This example grants cluster-admin privileges. Use appropriately scoped RBAC permissions for production environments.',
  expirationTitle: 'Token expiration',
  expirationBody:
    'The requested lifetime is 8 hours. Actual expiration is determined by the API server. '
    + 'The service account and role binding remain after expiration.',
  footer:
    'Paste the generated token into the OpenShift API Token field, or use Generate API Token from Kubeconfig.',
  commands: OPENSHIFT_TOKEN_OC_COMMANDS
});
