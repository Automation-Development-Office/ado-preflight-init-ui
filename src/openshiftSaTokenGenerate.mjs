/**
 * Generate a short-lived OpenShift/Kubernetes service-account token from an
 * uploaded kubeconfig. Cluster mutations only when explicitly confirmed.
 */

import {
  safeApiHost,
  createOpenshiftTransport,
  decodeCertificateAuthorityData,
  ERROR_KIND
} from './ocpApiTransport.mjs';
import {
  inspectKubeconfig,
  kubeconfigMatchesApiHost
} from './openshiftKubeconfigParse.mjs';
import {
  authenticateOpenShiftPassword,
  buildEphemeralKubeconfigFromToken,
  revokeTemporaryUserOAuthToken
} from './openshiftPasswordAuth.mjs';

export const DEFAULT_SA_NAME = 'ansible-sa';
export const DEFAULT_SA_NAMESPACE = 'kube-system';
export const DEFAULT_CLUSTER_ROLE = 'cluster-admin';
export const DEFAULT_TOKEN_DURATION_SECONDS = 8 * 60 * 60;

const DNS1123 = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;

function emptyCreated() {
  return { sa: false, binding: false };
}

function fail(code, error, extra = {}) {
  return {
    ok: false,
    code,
    error,
    created: extra.created || emptyCreated(),
    failedStage: extra.failedStage || 'validation',
    ...extra
  };
}

export function parseDurationSeconds(raw, fallback = DEFAULT_TOKEN_DURATION_SECONDS) {
  if (raw == null || raw === '') return fallback;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return Math.floor(raw);
  const text = String(raw).trim().toLowerCase();
  const match = text.match(/^(\d+)(s|m|h|d)?$/);
  if (!match) return fallback;
  const n = Number(match[1]);
  const unit = match[2] || 's';
  if (unit === 'd') return n * 86400;
  if (unit === 'h') return n * 3600;
  if (unit === 'm') return n * 60;
  return n;
}

/** True when a TokenRequest expirationTimestamp is in the past (or unparsable → false). */
export function isOpenShiftTokenExpired(expirationTimestamp, nowMs = Date.now()) {
  const text = String(expirationTimestamp || '').trim();
  if (!text) return false;
  const ms = Date.parse(text);
  if (!Number.isFinite(ms)) return false;
  return ms <= nowMs;
}

/** Allowed feature_scope values for username/password SA token generation. */
export const OPENSHIFT_PASSWORD_AUTH_SCOPES = Object.freeze([
  'configure-openshift',
  'install-aap',
  'normal-wizard'
]);

export function isOpenShiftPasswordAuthScope(scope) {
  return OPENSHIFT_PASSWORD_AUTH_SCOPES.includes(String(scope || '').trim());
}

export function bindingName(saName, clusterRole) {
  return `${saName}-${clusterRole}`.slice(0, 253);
}

function normBool(value) {
  return value === true;
}

function normText(value) {
  return String(value || '').trim();
}

/**
 * Build the reviewed snapshot the UI must confirm and the server must re-check.
 */
export function buildReviewedTarget({
  apiHost = '',
  contextName = '',
  namespace = DEFAULT_SA_NAMESPACE,
  serviceAccount = DEFAULT_SA_NAME,
  clusterRole = DEFAULT_CLUSTER_ROLE,
  durationSeconds = DEFAULT_TOKEN_DURATION_SECONDS,
  skipTls = false,
  confirmClusterRole = false,
  authMethod = 'kubeconfig'
} = {}) {
  const method = String(authMethod || 'kubeconfig').trim() === 'password' ? 'password' : 'kubeconfig';
  return {
    apiHost: safeApiHost(apiHost),
    contextName: normText(contextName),
    namespace: normText(namespace) || DEFAULT_SA_NAMESPACE,
    serviceAccount: normText(serviceAccount) || DEFAULT_SA_NAME,
    clusterRole: normText(clusterRole) || DEFAULT_CLUSTER_ROLE,
    durationSeconds: parseDurationSeconds(durationSeconds),
    skipTls: normBool(skipTls),
    confirmClusterRole: normBool(confirmClusterRole),
    authMethod: method
  };
}

export function reviewedTargetsMatch(reviewed, expected) {
  if (!reviewed || typeof reviewed !== 'object') {
    return { ok: false, field: 'reviewed' };
  }
  const left = buildReviewedTarget(reviewed);
  const right = buildReviewedTarget(expected);
  const keys = Object.keys(right);
  for (const key of keys) {
    if (left[key] !== right[key]) return { ok: false, field: key };
  }
  return { ok: true, reviewed: left };
}

function subjectMatches(subjects, saName, ns) {
  return (Array.isArray(subjects) ? subjects : []).some(
    (s) => s
      && s.kind === 'ServiceAccount'
      && String(s.name) === saName
      && String(s.namespace || '') === ns
  );
}

function roleRefMatches(ref, role) {
  return String(ref?.kind || '') === 'ClusterRole'
    && String(ref?.name || '') === role
    && (!ref?.apiGroup || String(ref.apiGroup) === 'rbac.authorization.k8s.io');
}

/**
 * Classify existing SA / ClusterRoleBinding without mutating.
 * @returns {{ ok: true, saAction: 'create'|'reuse', bindingAction: 'create'|'reuse' }
 *   | { ok: false, code, error, ... }}
 */
export function classifyRbacPlan({ saGet, crbGet, saName, namespace, clusterRole, crbName }) {
  let saAction = 'create';
  if (saGet?.ok) saAction = 'reuse';
  else if (saGet && saGet.kind !== ERROR_KIND.NOT_FOUND) {
    if (saGet.kind === ERROR_KIND.FORBIDDEN || saGet.kind === ERROR_KIND.UNAUTHORIZED) {
      return fail('insufficient-permissions', 'Insufficient permissions to read the service account.');
    }
    return fail('cluster-error', saGet.message || 'Could not read the service account.');
  }

  let bindingAction = 'create';
  if (crbGet?.ok) {
    const ref = crbGet.body?.roleRef || {};
    const subjects = crbGet.body?.subjects;
    if (!roleRefMatches(ref, clusterRole)) {
      return fail(
        'binding-conflict',
        `ClusterRoleBinding "${crbName}" already exists with roleRef `
          + `${ref.kind || '(none)'}/${ref.name || '(none)'}, not ClusterRole/${clusterRole}. `
          + 'Resolve the conflict in the cluster before generating a token. Preflight will not overwrite it.',
        { failedStage: 'validation', conflict: { resource: 'clusterrolebinding', name: crbName } }
      );
    }
    if (!subjectMatches(subjects, saName, namespace)) {
      return fail(
        'binding-conflict',
        `ClusterRoleBinding "${crbName}" already exists but does not bind `
          + `system:serviceaccount:${namespace}:${saName}. `
          + 'Resolve the conflict in the cluster before generating a token. Preflight will not overwrite it.',
        { failedStage: 'validation', conflict: { resource: 'clusterrolebinding', name: crbName } }
      );
    }
    bindingAction = 'reuse';
  } else if (crbGet && crbGet.kind !== ERROR_KIND.NOT_FOUND) {
    if (crbGet.kind === ERROR_KIND.FORBIDDEN || crbGet.kind === ERROR_KIND.UNAUTHORIZED) {
      return fail('insufficient-permissions', 'Insufficient permissions to review ClusterRoleBindings.');
    }
    return fail('cluster-error', crbGet.message || 'Could not review ClusterRoleBindings.');
  }

  return { ok: true, saAction, bindingAction };
}

function resolveTlsPolicy({
  formSkipTls,
  kubeInsecureSuggested,
  confirmInsecureTls,
  certificateAuthorityData
}) {
  const wantsInsecure = formSkipTls === true || kubeInsecureSuggested === true;
  if (wantsInsecure) {
    if (!confirmInsecureTls) {
      return fail(
        'insecure-tls-confirmation-required',
        'TLS verification would be skipped for this connection. Confirm insecure TLS explicitly before continuing.'
      );
    }
    return { ok: true, skipTls: true, certificateAuthorityData: '' };
  }

  const caRaw = String(certificateAuthorityData || '').trim();
  if (caRaw) {
    const ca = decodeCertificateAuthorityData(caRaw);
    if (!ca) {
      return fail(
        'invalid-ca',
        'Kubeconfig certificate-authority-data is missing or is not a valid PEM certificate.'
      );
    }
    return { ok: true, skipTls: false, certificateAuthorityData: caRaw };
  }
  return { ok: true, skipTls: false, certificateAuthorityData: '' };
}

/**
 * Resolve kubeconfig text from either an uploaded kubeconfig or username/password.
 * Password mode authenticates via challenging-client and builds an ephemeral kubeconfig.
 */
async function resolveKubeconfigMaterial(options = {}) {
  const authMethod = String(options.authMethod || 'kubeconfig').trim() === 'password'
    ? 'password'
    : 'kubeconfig';
  if (authMethod === 'kubeconfig') {
    const kubeconfig = String(options.kubeconfig || '');
    if (!kubeconfig.trim()) {
      return fail('missing-kubeconfig', 'Kubeconfig is required.');
    }
    return {
      ok: true,
      authMethod,
      kubeconfig,
      temporaryUserToken: '',
      passwordAuth: null
    };
  }

  const apiHost = safeApiHost(options.apiHost);
  if (!apiHost) {
    return fail('api-host-required', 'Set the OpenShift API URL before using username and password.');
  }
  const authed = await authenticateOpenShiftPassword({
    apiHost,
    username: options.username,
    password: options.password,
    skipTls: options.skipTls === true,
    confirmInsecureTls: options.confirmInsecureTls === true,
    requestImpl: options.passwordRequestImpl || null
  });
  if (!authed.ok) return authed;

  const kubeconfig = buildEphemeralKubeconfigFromToken({
    apiHost,
    token: authed.token,
    skipTls: options.skipTls === true,
    contextName: 'preflight-password-auth'
  });
  if (!kubeconfig) {
    return fail('password-auth-failed', 'Could not build a temporary kubeconfig from the OAuth token.');
  }
  return {
    ok: true,
    authMethod,
    kubeconfig,
    temporaryUserToken: authed.token,
    passwordAuth: {
      expiresIn: authed.expiresIn,
      authHost: authed.authHost || ''
    }
  };
}

async function prepareContext(options) {
  const {
    kubeconfig: kubeconfigInput,
    contextName = '',
    apiHost = '',
    populateApiHost = false,
    skipTls = false,
    confirmInsecureTls = false,
    serviceAccount = DEFAULT_SA_NAME,
    namespace = DEFAULT_SA_NAMESPACE,
    duration = DEFAULT_TOKEN_DURATION_SECONDS,
    clusterRole = DEFAULT_CLUSTER_ROLE,
    confirmClusterRole = false,
    confirmMutations = false,
    reviewed = null,
    requireReviewed = true,
    createTransport = createOpenshiftTransport,
    allowMutating = false,
    authMethod: authMethodInput = 'kubeconfig',
    username = '',
    password = '',
    passwordRequestImpl = null
  } = options;

  const saName = String(serviceAccount || DEFAULT_SA_NAME).trim();
  const ns = String(namespace || DEFAULT_SA_NAMESPACE).trim();
  const role = String(clusterRole || DEFAULT_CLUSTER_ROLE).trim();
  const seconds = parseDurationSeconds(duration);
  const authMethod = String(authMethodInput || 'kubeconfig').trim() === 'password'
    ? 'password'
    : 'kubeconfig';

  if (!DNS1123.test(saName) || !DNS1123.test(ns) || !DNS1123.test(role)) {
    return fail('invalid-names', 'Service account, namespace, and cluster role must be valid DNS-1123 names.');
  }
  if (!confirmMutations && allowMutating) {
    return fail(
      'confirmation-required',
      'Review and confirm before Preflight creates or updates cluster objects.'
    );
  }

  const material = await resolveKubeconfigMaterial({
    authMethod,
    kubeconfig: kubeconfigInput,
    apiHost,
    username,
    password,
    skipTls,
    confirmInsecureTls,
    passwordRequestImpl
  });
  if (!material.ok) return material;
  const kubeconfig = material.kubeconfig;

  const inspected = inspectKubeconfig(kubeconfig, {
    contextName: authMethod === 'password' ? 'preflight-password-auth' : contextName
  });
  if (!inspected.ok) return fail(inspected.code, inspected.error);

  const formHost = safeApiHost(apiHost);
  const kubeHost = safeApiHost(inspected.server);
  if (!kubeHost) {
    return fail('invalid-host', 'Kubeconfig server URL is not a usable https address.');
  }

  let resolvedHost = formHost;
  if (formHost) {
    const match = kubeconfigMatchesApiHost(inspected.server, formHost, safeApiHost);
    if (!match.ok) {
      return fail(
        'cluster-mismatch',
        `Kubeconfig cluster (${match.kubeHost}) does not match the configured OpenShift API URL (${match.formHost}).`,
        { kubeHost: match.kubeHost, formHost: match.formHost }
      );
    }
  } else if (populateApiHost) {
    resolvedHost = kubeHost;
  } else {
    return fail(
      'api-host-required',
      'Set the OpenShift API URL, or confirm populating it from the selected kubeconfig context.'
    );
  }

  if (role === DEFAULT_CLUSTER_ROLE && !confirmClusterRole) {
    return fail(
      'privilege-confirmation-required',
      'cluster-admin grants unrestricted administrative access. Confirm Elevated privileges before continuing.'
    );
  }

  const tls = resolveTlsPolicy({
    formSkipTls: skipTls === true,
    kubeInsecureSuggested: inspected.insecureSkipTlsSuggested === true,
    confirmInsecureTls: confirmInsecureTls === true,
    certificateAuthorityData: inspected.certificateAuthorityData
  });
  if (!tls.ok) return tls;

  const expectedReviewed = buildReviewedTarget({
    apiHost: resolvedHost,
    contextName: inspected.contextName,
    namespace: ns,
    serviceAccount: saName,
    clusterRole: role,
    durationSeconds: seconds,
    skipTls: tls.skipTls,
    confirmClusterRole,
    authMethod
  });

  if (requireReviewed) {
    const matchReviewed = reviewedTargetsMatch(reviewed, expectedReviewed);
    if (!matchReviewed.ok) {
      return fail(
        'review-mismatch',
        `Reviewed configuration does not match the request (${matchReviewed.field}). Re-open the review and confirm again.`
      );
    }
  }

  const creds = inspected.credentials;
  const transport = createTransport({
    apiHost: resolvedHost,
    token: creds.type === 'token' ? creds.token : '',
    clientCertificateData: creds.type === 'client-cert' ? creds.clientCertificateData : '',
    clientKeyData: creds.type === 'client-cert' ? creds.clientKeyData : '',
    certificateAuthorityData: tls.certificateAuthorityData,
    skipTls: tls.skipTls,
    allowMutating
  });

  if (typeof transport.get !== 'function') {
    return fail('transport-unavailable', 'OpenShift transport is unavailable.');
  }
  if (allowMutating && typeof transport.post !== 'function') {
    return fail('transport-unavailable', 'OpenShift mutating transport is unavailable.');
  }

  return {
    ok: true,
    inspected,
    resolvedHost,
    saName,
    ns,
    role,
    seconds,
    tls,
    transport,
    expectedReviewed,
    populatedApiHost: !formHost && populateApiHost === true,
    authMethod,
    temporaryUserToken: material.temporaryUserToken || '',
    passwordAuth: material.passwordAuth || null
  };
}

/**
 * Read-only plan: which resources would be created or reused.
 */
export async function previewOpenShiftSaTokenPlan(options = {}) {
  const prepared = await prepareContext({
    ...options,
    confirmMutations: true,
    requireReviewed: false,
    allowMutating: false
  });
  if (!prepared.ok) return prepared;

  const { transport, saName, ns, role, resolvedHost, inspected, seconds, tls, expectedReviewed } = prepared;
  const crbName = bindingName(saName, role);

  const nsGet = await transport.get(`/api/v1/namespaces/${encodeURIComponent(ns)}`);
  if (!nsGet.ok) {
    if (nsGet.kind === ERROR_KIND.NOT_FOUND) {
      return fail('namespace-missing', `Namespace "${ns}" was not found on the cluster.`);
    }
    if (nsGet.kind === ERROR_KIND.FORBIDDEN || nsGet.kind === ERROR_KIND.UNAUTHORIZED) {
      return fail('insufficient-permissions', nsGet.message || 'Insufficient permissions to read namespaces.');
    }
    return fail('cluster-error', nsGet.message || 'Could not read the namespace.');
  }

  const saPath = `/api/v1/namespaces/${encodeURIComponent(ns)}/serviceaccounts/${encodeURIComponent(saName)}`;
  const crbPath = `/apis/rbac.authorization.k8s.io/v1/clusterrolebindings/${encodeURIComponent(crbName)}`;
  const [saGet, crbGet] = await Promise.all([transport.get(saPath), transport.get(crbPath)]);
  const plan = classifyRbacPlan({ saGet, crbGet, saName, namespace: ns, clusterRole: role, crbName });
  if (!plan.ok) return plan;

  // Discard temporary password-auth materials from the preview result (never return them).
  if (prepared.temporaryUserToken) {
    await revokeTemporaryUserOAuthToken({
      apiHost: resolvedHost,
      token: prepared.temporaryUserToken,
      skipTls: tls.skipTls
    }).catch(() => ({ discarded: true }));
  }

  return {
    ok: true,
    apiHost: resolvedHost,
    contextName: inspected.contextName,
    serviceAccount: saName,
    namespace: ns,
    clusterRole: role,
    durationSeconds: seconds,
    skipTls: tls.skipTls,
    insecureSkipTlsSuggested: inspected.insecureSkipTlsSuggested === true,
    hasCertificateAuthorityData: Boolean(inspected.certificateAuthorityData),
    authMethod: prepared.authMethod || 'kubeconfig',
    reviewed: expectedReviewed,
    plan: {
      serviceAccount: plan.saAction,
      clusterRoleBinding: plan.bindingAction,
      bindingName: crbName,
      tokenRequest: 'create'
    }
  };
}

/**
 * @param {object} options
 */
export async function generateOpenShiftSaToken(options = {}) {
  const prepared = await prepareContext({
    ...options,
    requireReviewed: options.requireReviewed !== false,
    allowMutating: true
  });
  if (!prepared.ok) return prepared;

  const {
    transport,
    saName,
    ns,
    role,
    resolvedHost,
    inspected,
    seconds,
    populatedApiHost,
    temporaryUserToken,
    authMethod,
    tls
  } = prepared;
  const created = emptyCreated();
  const crbName = bindingName(saName, role);

  const discardTempUserToken = async () => {
    if (!temporaryUserToken) return;
    await revokeTemporaryUserOAuthToken({
      apiHost: resolvedHost,
      token: temporaryUserToken,
      skipTls: tls?.skipTls === true
    }).catch(() => ({ discarded: true }));
  };

  try {
    const nsGet = await transport.get(`/api/v1/namespaces/${encodeURIComponent(ns)}`);
    if (!nsGet.ok) {
      if (nsGet.kind === ERROR_KIND.NOT_FOUND) {
        return fail('namespace-missing', `Namespace "${ns}" was not found on the cluster.`);
      }
      if (nsGet.kind === ERROR_KIND.FORBIDDEN || nsGet.kind === ERROR_KIND.UNAUTHORIZED) {
        return fail('insufficient-permissions', nsGet.message || 'Insufficient permissions to read namespaces.');
      }
      return fail('cluster-error', nsGet.message || 'Could not read the namespace.');
    }

    const saPath = `/api/v1/namespaces/${encodeURIComponent(ns)}/serviceaccounts/${encodeURIComponent(saName)}`;
    const crbPath = `/apis/rbac.authorization.k8s.io/v1/clusterrolebindings/${encodeURIComponent(crbName)}`;
    const [saGet, crbGet] = await Promise.all([transport.get(saPath), transport.get(crbPath)]);
    const plan = classifyRbacPlan({ saGet, crbGet, saName, namespace: ns, clusterRole: role, crbName });
    if (!plan.ok) return plan;

    if (plan.saAction === 'create') {
      const saBody = {
        apiVersion: 'v1',
        kind: 'ServiceAccount',
        metadata: { name: saName, namespace: ns }
      };
      const saCreate = await transport.post(
        `/api/v1/namespaces/${encodeURIComponent(ns)}/serviceaccounts`,
        saBody
      );
      if (!saCreate.ok) {
        if (saCreate.kind === ERROR_KIND.FORBIDDEN || saCreate.kind === ERROR_KIND.UNAUTHORIZED) {
          return fail(
            'insufficient-permissions',
            'Insufficient permissions to create the service account.',
            { created, failedStage: 'serviceaccount' }
          );
        }
        return fail(
          'sa-create-failed',
          saCreate.message || 'Could not create the service account.',
          { created, failedStage: 'serviceaccount' }
        );
      }
      created.sa = true;
    }

    if (plan.bindingAction === 'create') {
      const crbBody = {
        apiVersion: 'rbac.authorization.k8s.io/v1',
        kind: 'ClusterRoleBinding',
        metadata: { name: crbName },
        roleRef: {
          apiGroup: 'rbac.authorization.k8s.io',
          kind: 'ClusterRole',
          name: role
        },
        subjects: [{ kind: 'ServiceAccount', name: saName, namespace: ns }]
      };
      const crbCreate = await transport.post('/apis/rbac.authorization.k8s.io/v1/clusterrolebindings', crbBody);
      if (!crbCreate.ok) {
        if (crbCreate.kind === ERROR_KIND.FORBIDDEN || crbCreate.kind === ERROR_KIND.UNAUTHORIZED) {
          return fail(
            'insufficient-permissions',
            'Insufficient permissions to create the ClusterRoleBinding.',
            { created, failedStage: 'clusterrolebinding' }
          );
        }
        return fail(
          'binding-create-failed',
          crbCreate.message || 'Could not create the ClusterRoleBinding.',
          { created, failedStage: 'clusterrolebinding' }
        );
      }
      created.binding = true;
    }

    const tokenBody = {
      apiVersion: 'authentication.k8s.io/v1',
      kind: 'TokenRequest',
      spec: {
        audiences: ['https://kubernetes.default.svc'],
        expirationSeconds: seconds
      }
    };
    const tokenRes = await transport.post(`${saPath}/token`, tokenBody);
    if (!tokenRes.ok) {
      if (tokenRes.kind === ERROR_KIND.FORBIDDEN || tokenRes.kind === ERROR_KIND.UNAUTHORIZED) {
        return fail(
          'insufficient-permissions',
          'Insufficient permissions to create a service account token.',
          { created, failedStage: 'token' }
        );
      }
      return fail(
        'token-failed',
        tokenRes.message || 'Could not create a service account token.',
        { created, failedStage: 'token' }
      );
    }

    const token = String(tokenRes.body?.status?.token || '').trim();
    if (!token) {
      return fail('token-empty', 'The API did not return a token.', { created, failedStage: 'token' });
    }
    const expirationTimestamp = String(tokenRes.body?.status?.expirationTimestamp || '').trim() || null;

    return {
      ok: true,
      token,
      expirationTimestamp,
      apiHost: resolvedHost,
      populatedApiHost,
      serviceAccount: saName,
      namespace: ns,
      clusterRole: role,
      contextName: inspected.contextName,
      durationSeconds: seconds,
      authMethod: authMethod || 'kubeconfig',
      created,
      plan: {
        serviceAccount: plan.saAction,
        clusterRoleBinding: plan.bindingAction,
        bindingName: crbName,
        tokenRequest: 'create'
      },
      warnings: []
    };
  } finally {
    // Always discard temporary user OAuth material. Revoke when the API allows;
    // local discard alone does not guarantee the cluster revoked the token.
    await discardTempUserToken();
  }
}
