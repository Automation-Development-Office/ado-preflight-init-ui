/**
 * Read-only check: is OpenShift Virtualization installed and ready on the
 * cluster the VM will be created on?
 *
 * Only GET requests, only these two lists. It never installs or changes anything.
 * Installing the operator is the OpenShift platform's job (the OpenShift
 * Virtualization component), not the VM form's.
 *
 * Four outcomes, kept apart on purpose:
 *   ready             operator CSV Succeeded and HyperConverged Available
 *   not_installed     no operator CSV and no HyperConverged resource
 *   not_ready         installed, but the CSV or HyperConverged is not healthy
 *   unable_to_verify  the check could not read the cluster (authentication
 *                     failed, unreachable, timeout). This is NOT "not installed".
 *   access_denied     the token is valid but may not read the resources (403).
 *                     This is NOT "not installed" either.
 */

export const OCP_VIRT_OPERATOR_NAMESPACE = 'openshift-cnv';

export const OCP_VIRT_CHECK_PATHS = Object.freeze({
  csv: `/apis/operators.coreos.com/v1alpha1/namespaces/${OCP_VIRT_OPERATOR_NAMESPACE}/clusterserviceversions`,
  hyperconverged: `/apis/hco.kubevirt.io/v1beta1/namespaces/${OCP_VIRT_OPERATOR_NAMESPACE}/hyperconvergeds`,
  kubevirt: `/apis/kubevirt.io/v1/namespaces/${OCP_VIRT_OPERATOR_NAMESPACE}/kubevirts`
});

export const OCP_VIRT_CHECK_STATUS = Object.freeze({
  READY: 'ready',
  NOT_INSTALLED: 'not_installed',
  NOT_READY: 'not_ready',
  UNABLE_TO_VERIFY: 'unable_to_verify',
  ACCESS_DENIED: 'access_denied'
});

export const OCP_VIRT_STATUS_LABELS = Object.freeze({
  ready: 'Installed and ready',
  not_installed: 'Not installed',
  not_ready: 'Installed, not ready',
  unable_to_verify: 'Unable to verify',
  access_denied: 'Access denied'
});

const CSV_NAME_RE = /^kubevirt-hyperconverged-operator/i;

function list(value) {
  return Array.isArray(value) ? value.filter(Boolean) : [];
}

/** forbidden | unauthorized | other, from the typed kind when present, else the HTTP status. */
function failureKind(error = {}) {
  const kind = String(error.kind || '');
  if (kind === 'forbidden' || kind === 'unauthorized') return kind;
  const status = Number(error.status);
  if (status === 403) return 'forbidden';
  if (status === 401) return 'unauthorized';
  return 'other';
}

/** Old-style error with only a message and no kind or status: can't tell 401 from 403. */
function looksLikePermissionProblem(error = {}) {
  return /token was rejected|rbac|forbidden|unauthori[sz]ed/i.test(String(error.error || ''));
}

const conditionSummary = (conditions) => list(conditions).map((c) => ({
  type: String(c.type || ''),
  status: String(c.status || ''),
  reason: String(c.reason || '')
}));

function conditionByType(conditions, type) {
  return list(conditions).find((c) => c?.type === type) || null;
}

/**
 * @param {{ csvList?: object, hyperconvergedList?: object,
 *   errors?: Array<{ path?: string, error?: string, status?: number }> }} raw
 *   `errors` holds failures other than 404. A 404 (missing CRD or empty
 *   namespace) is an empty list, not an error.
 */
export function classifyOcpVirtualization(raw = {}) {
  const errors = list(raw.errors).map((e) => ({
    path: e.path || '',
    error: e.error || String(e),
    status: e.status,
    kind: e.kind
  }));

  const csv = list(raw.csvList?.items)
    .find((item) => CSV_NAME_RE.test(String(item?.metadata?.name || ''))) || null;
  const hco = list(raw.hyperconvergedList?.items)[0] || null;
  // undefined = KubeVirt was not read, so it is not part of the verdict.
  const kubevirtRead = raw.kubevirtList !== undefined && raw.kubevirtList !== null;
  const kubevirt = kubevirtRead ? (list(raw.kubevirtList?.items)[0] || null) : null;

  const details = {
    namespace: OCP_VIRT_OPERATOR_NAMESPACE,
    csvName: csv?.metadata?.name || '',
    csvPhase: csv?.status?.phase || '',
    hyperconvergedName: hco?.metadata?.name || '',
    hyperconvergedAvailable: null,
    hyperconvergedConditions: conditionSummary(hco?.status?.conditions),
    kubevirtName: kubevirt?.metadata?.name || '',
    kubevirtAvailable: null,
    kubevirtConditions: conditionSummary(kubevirt?.status?.conditions),
    problemConditions: []
  };

  const result = (status, message) => ({
    status,
    label: OCP_VIRT_STATUS_LABELS[status],
    message,
    readOnly: true,
    details,
    errors
  });

  if (errors.length) {
    // Could not read everything: never certify ready, never claim missing.
    const kinds = errors.map(failureKind);
    if (kinds.includes('unauthorized')) {
      return result(
        OCP_VIRT_CHECK_STATUS.UNABLE_TO_VERIFY,
        'Authentication failed: the OpenShift token was rejected, so OpenShift Virtualization could not be checked. '
        + 'This does not mean it is missing. Check the token, then check again.'
      );
    }
    if (kinds.includes('forbidden')) {
      return result(
        OCP_VIRT_CHECK_STATUS.ACCESS_DENIED,
        'Access denied: the OpenShift token lacks permission to read OpenShift Virtualization resources. '
        + 'This does not mean it is missing. Use a token that can read operator, HyperConverged and KubeVirt '
        + `resources in ${OCP_VIRT_OPERATOR_NAMESPACE}, then check again.`
      );
    }
    if (errors.some(looksLikePermissionProblem)) {
      return result(
        OCP_VIRT_CHECK_STATUS.UNABLE_TO_VERIFY,
        'The OpenShift token could not read OpenShift Virtualization resources (permission denied). '
        + 'This does not mean it is missing. Use a token that can read operator and HyperConverged resources in '
        + `${OCP_VIRT_OPERATOR_NAMESPACE}, then check again.`
      );
    }
    return result(
      OCP_VIRT_CHECK_STATUS.UNABLE_TO_VERIFY,
      `Could not reach the OpenShift API to check OpenShift Virtualization (${errors[0].error}). `
      + 'Check the API host, network and TLS setting, then check again.'
    );
  }

  if (!csv && !hco) {
    return result(
      OCP_VIRT_CHECK_STATUS.NOT_INSTALLED,
      'OpenShift Virtualization is not installed on this cluster. Install it by selecting '
      + '"OpenShift Virtualization" under the OpenShift platform in Components, then check again. '
      + 'The VM form does not install it.'
    );
  }

  if (hco) {
    const available = conditionByType(hco.status?.conditions, 'Available');
    details.hyperconvergedAvailable = String(available?.status || '').toLowerCase() === 'true';
    details.problemConditions = list(hco.status?.conditions)
      .filter((c) => (
        (c.type === 'Degraded' && String(c.status).toLowerCase() === 'true')
        || (c.type === 'Progressing' && String(c.status).toLowerCase() === 'true')
        || (c.type === 'Available' && String(c.status).toLowerCase() !== 'true')
      ))
      .map((c) => ({ type: c.type, reason: c.reason || '', message: c.message || '' }));
  }

  if (!csv) {
    return result(
      OCP_VIRT_CHECK_STATUS.NOT_READY,
      `A HyperConverged resource exists but the operator ClusterServiceVersion was not found in ${OCP_VIRT_OPERATOR_NAMESPACE}. `
      + 'OpenShift Virtualization looks partly removed or still installing.'
    );
  }
  if (details.csvPhase !== 'Succeeded') {
    return result(
      OCP_VIRT_CHECK_STATUS.NOT_READY,
      `The OpenShift Virtualization operator is ${details.csvPhase || 'in an unknown state'} `
      + `(${details.csvName}). Wait for it to reach Succeeded, then check again.`
    );
  }
  if (!hco) {
    return result(
      OCP_VIRT_CHECK_STATUS.NOT_READY,
      'The OpenShift Virtualization operator is installed but no HyperConverged resource exists, '
      + 'so virtual machines cannot run yet.'
    );
  }
  if (!details.hyperconvergedAvailable) {
    const why = details.problemConditions[0];
    return result(
      OCP_VIRT_CHECK_STATUS.NOT_READY,
      `HyperConverged ${details.hyperconvergedName} is not Available`
      + `${why?.reason ? ` (${why.type}: ${why.reason})` : ''}. Wait for it to become Available, then check again.`
    );
  }

  if (kubevirtRead) {
    if (!kubevirt) {
      return result(
        OCP_VIRT_CHECK_STATUS.NOT_READY,
        `HyperConverged is Available but no KubeVirt resource was found in ${OCP_VIRT_OPERATOR_NAMESPACE}, `
        + 'so virtual machines cannot run yet.'
      );
    }
    const kubevirtAvailable = conditionByType(kubevirt.status?.conditions, 'Available');
    details.kubevirtAvailable = String(kubevirtAvailable?.status || '').toLowerCase() === 'true';
    if (!details.kubevirtAvailable) {
      return result(
        OCP_VIRT_CHECK_STATUS.NOT_READY,
        `KubeVirt ${details.kubevirtName} is not Available. Wait for it to become Available, then check again.`
      );
    }
  }

  return result(
    OCP_VIRT_CHECK_STATUS.READY,
    `OpenShift Virtualization is installed and ready (${details.csvName}, HyperConverged ${details.hyperconvergedName} Available`
    + `${kubevirtRead ? ', KubeVirt Available' : ''}).`
  );
}
