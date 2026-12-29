/**
 * Discover GitLab TLS issuers and existing TLS secrets from OpenShift.
 * Discovery never selects cert-manager automatically.
 */

export async function discoverGitlabTlsResources({ namespace = 'gitlab-system', get }) {
  const ns = String(namespace || 'gitlab-system').trim() || 'gitlab-system';
  const issuers = [];
  const secrets = [];

  const clusterIssuers = await get('/apis/cert-manager.io/v1/clusterissuers');
  for (const item of clusterIssuers?.body?.items || []) {
    const name = String(item?.metadata?.name || '').trim();
    if (name) issuers.push({ kind: 'ClusterIssuer', name, namespace: '' });
  }

  const namespacedIssuers = await get(`/apis/cert-manager.io/v1/namespaces/${ns}/issuers`);
  for (const item of namespacedIssuers?.body?.items || []) {
    const name = String(item?.metadata?.name || '').trim();
    if (name) issuers.push({ kind: 'Issuer', name, namespace: ns });
  }

  const secretList = await get(`/api/v1/namespaces/${ns}/secrets`);
  for (const item of secretList?.body?.items || []) {
    const name = String(item?.metadata?.name || '').trim();
    const type = String(item?.type || '');
    if (name && type === 'kubernetes.io/tls') {
      secrets.push({ name, namespace: ns });
    }
  }

  return {
    ok: true,
    namespace: ns,
    issuers,
    tlsSecrets: secrets,
    certManagerDetected: Boolean(clusterIssuers?.ok || namespacedIssuers?.ok),
    message: issuers.length
      ? `Found ${issuers.length} cert-manager issuer${issuers.length === 1 ? '' : 's'}.`
      : 'No cert-manager Issuer or ClusterIssuer was found. TLS can still use the OpenShift ingress certificate, an existing TLS Secret, or a manual certificate.'
  };
}
