import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  AlertVariant,
  Button,
  Checkbox,
  Form,
  FormGroup,
  Grid,
  GridItem,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalVariant,
  TextInput
} from '@patternfly/react-core';
import {
  DEFAULT_CLUSTER_ROLE,
  DEFAULT_SA_NAME,
  DEFAULT_SA_NAMESPACE,
  buildReviewedTarget,
  parseDurationSeconds
} from './openshiftSaTokenGenerate.mjs';

const DURATION_OPTIONS = [
  { label: '1 hour', value: '1h' },
  { label: '8 hours', value: '8h' },
  { label: '24 hours', value: '24h' }
];

/**
 * Compact modal: upload kubeconfig → review → generate SA token.
 * Native file input is unfiltered — contents are validated after selection.
 * Kubeconfig stays in React state only; cleared on close/success/failure/cancel.
 */
export default function OpenShiftGenerateTokenModal({
  isOpen = false,
  onClose,
  apiHost = '',
  skipTls = false,
  onSuccess
}) {
  const [step, setStep] = useState('upload'); // upload | review
  const [kubeconfigText, setKubeconfigText] = useState('');
  const [fileName, setFileName] = useState('');
  const [contexts, setContexts] = useState([]);
  const [contextName, setContextName] = useState('');
  const [previewServer, setPreviewServer] = useState('');
  const [insecureSuggested, setInsecureSuggested] = useState(false);
  const [hasCaData, setHasCaData] = useState(false);
  const [serviceAccount, setServiceAccount] = useState(DEFAULT_SA_NAME);
  const [namespace, setNamespace] = useState(DEFAULT_SA_NAMESPACE);
  const [duration, setDuration] = useState('8h');
  const [clusterRole, setClusterRole] = useState(DEFAULT_CLUSTER_ROLE);
  const [confirmRole, setConfirmRole] = useState(false);
  const [confirmInsecureTls, setConfirmInsecureTls] = useState(false);
  const [populateHost, setPopulateHost] = useState(false);
  const [plan, setPlan] = useState(null);
  const [reviewed, setReviewed] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [partialCreated, setPartialCreated] = useState(null);
  const [previewError, setPreviewError] = useState('');
  const fileRef = useRef(null);
  const abortRef = useRef(null);

  const disposeKubeconfig = () => {
    setKubeconfigText('');
    setFileName('');
    setContexts([]);
    setContextName('');
    setPreviewServer('');
    setInsecureSuggested(false);
    setHasCaData(false);
    setPreviewError('');
    if (fileRef.current) fileRef.current.value = '';
  };

  const resetAll = () => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    disposeKubeconfig();
    setStep('upload');
    setServiceAccount(DEFAULT_SA_NAME);
    setNamespace(DEFAULT_SA_NAMESPACE);
    setDuration('8h');
    setClusterRole(DEFAULT_CLUSTER_ROLE);
    setConfirmRole(false);
    setConfirmInsecureTls(false);
    setPopulateHost(false);
    setPlan(null);
    setReviewed(null);
    setBusy(false);
    setError('');
    setPartialCreated(null);
  };

  useEffect(() => {
    if (!isOpen) resetAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const close = () => {
    resetAll();
    onClose?.();
  };

  const failAndDispose = (message, created = null, failedStage = '') => {
    disposeKubeconfig();
    setPlan(null);
    setReviewed(null);
    setStep('upload');
    setBusy(false);
    setError(
      created && (created.sa || created.binding)
        ? `${message} Already created: `
          + `service account=${created.sa ? 'yes' : 'no'}, `
          + `role binding=${created.binding ? 'yes' : 'no'}`
          + (failedStage ? ` (failed at ${failedStage}).` : '.')
          + ' Preflight did not delete those resources.'
        : message
    );
    setPartialCreated(created && (created.sa || created.binding) ? created : null);
  };

  const onFile = async (file) => {
    setError('');
    setPartialCreated(null);
    setPreviewError('');
    disposeKubeconfig();
    if (!file) return;
    const text = await file.text();
    setKubeconfigText(text);
    setFileName(file.name || 'kubeconfig');
    try {
      const res = await fetch('/api/openshift/kubeconfig-inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kubeconfig: text })
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.ok) {
        disposeKubeconfig();
        setPreviewError(body.error || 'Kubeconfig could not be inspected.');
        return;
      }
      setContexts(Array.isArray(body.contexts) ? body.contexts : []);
      setContextName(body.contextName || '');
      setPreviewServer(body.server || '');
      setInsecureSuggested(body.insecureSkipTlsSuggested === true);
      setHasCaData(body.hasCertificateAuthorityData === true);
    } catch (err) {
      disposeKubeconfig();
      setPreviewError(err?.message || 'Kubeconfig inspect failed.');
    }
  };

  const wantsInsecure = skipTls === true || insecureSuggested === true;

  const canContinue = Boolean(kubeconfigText)
    && !previewError
    && confirmRole
    && !busy
    && (!wantsInsecure || confirmInsecureTls)
    && (Boolean(String(apiHost || '').trim()) || populateHost);

  const continueToReview = async () => {
    setBusy(true);
    setError('');
    setPartialCreated(null);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await fetch('/api/openshift/generate-sa-token/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          kubeconfig: kubeconfigText,
          context: contextName,
          api_host: apiHost,
          skip_tls_verify: skipTls === true,
          confirm_insecure_tls: confirmInsecureTls === true,
          service_account: serviceAccount,
          namespace,
          duration,
          cluster_role: clusterRole,
          confirm_cluster_role: confirmRole,
          populate_api_host: populateHost || !String(apiHost || '').trim()
        })
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.ok) {
        failAndDispose(body.error || 'Could not build the review plan.', body.created || null, body.failedStage || '');
        return;
      }
      setPlan(body.plan || null);
      setReviewed(body.reviewed || buildReviewedTarget({
        apiHost: body.apiHost,
        contextName: body.contextName,
        namespace: body.namespace,
        serviceAccount: body.serviceAccount,
        clusterRole: body.clusterRole,
        durationSeconds: body.durationSeconds,
        skipTls: body.skipTls === true,
        confirmClusterRole: confirmRole
      }));
      setStep('review');
      setBusy(false);
    } catch (err) {
      if (err?.name === 'AbortError') {
        disposeKubeconfig();
        setBusy(false);
        return;
      }
      failAndDispose(err?.message || 'Review preview failed.');
    } finally {
      abortRef.current = null;
    }
  };

  const confirmGenerate = async () => {
    setBusy(true);
    setError('');
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await fetch('/api/openshift/generate-sa-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          kubeconfig: kubeconfigText,
          context: contextName,
          api_host: apiHost,
          skip_tls_verify: skipTls === true,
          confirm_insecure_tls: confirmInsecureTls === true,
          service_account: serviceAccount,
          namespace,
          duration,
          cluster_role: clusterRole,
          confirm_cluster_role: confirmRole,
          confirm_mutations: true,
          populate_api_host: populateHost || !String(apiHost || '').trim(),
          reviewed
        })
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.ok) {
        failAndDispose(
          body.error || 'Token generation failed.',
          body.created || null,
          body.failedStage || ''
        );
        return;
      }
      const token = String(body.token || '');
      resetAll();
      onSuccess?.({
        token,
        expirationTimestamp: body.expirationTimestamp || null,
        apiHost: body.apiHost || '',
        populatedApiHost: body.populatedApiHost === true,
        warnings: body.warnings || []
      });
      onClose?.();
    } catch (err) {
      if (err?.name === 'AbortError') {
        disposeKubeconfig();
        setBusy(false);
        return;
      }
      failAndDispose(err?.message || 'Token generation failed.');
    } finally {
      abortRef.current = null;
    }
  };

  const hostEmpty = !String(apiHost || '').trim();
  const durationLabel = DURATION_OPTIONS.find((o) => o.value === duration)?.label
    || `${parseDurationSeconds(duration)}s`;

  return (
    <Modal
      variant={ModalVariant.medium}
      className="ado-ocp-generate-token-modal"
      isOpen={isOpen}
      onClose={close}
      aria-labelledby="ocp-generate-token-title"
      data-testid="ocp-generate-token-modal"
    >
      <ModalHeader
        title={step === 'review' ? 'Confirm token generation' : 'Generate API Token'}
        labelId="ocp-generate-token-title"
        description={
          step === 'upload'
            ? 'Generate a service account token using an existing kubeconfig.'
            : undefined
        }
      />
      <ModalBody>
        {step === 'upload' && (
          <Form className="ado-ocp-generate-token-form" isHorizontal={false}>
            <FormGroup label="Kubeconfig" isRequired fieldId="ocp-generate-token-file">
              <div
                className="ado-kubeconfig-drop"
                data-testid="ocp-generate-token-upload"
              >
                <div className="ado-kubeconfig-drop-copy">
                  <strong>{fileName || 'Select your kubeconfig file'}</strong>
                  <div className="ado-kubeconfig-drop-hint">
                    Any filename supported. Contents validated after selection.
                  </div>
                </div>
                <input
                  ref={fileRef}
                  id="ocp-generate-token-file"
                  type="file"
                  data-testid="ocp-generate-token-file"
                  aria-label="Browse kubeconfig files"
                  onChange={(e) => onFile(e.target.files?.[0] || null)}
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  data-testid="ocp-generate-token-browse"
                  onClick={() => fileRef.current?.click()}
                >
                  Browse files
                </Button>
                <div className="ado-kubeconfig-drop-footnote">
                  Used temporarily and never saved by Preflight.
                </div>
              </div>
            </FormGroup>

            {contexts.length > 1 && (
              <FormGroup label="Context">
                <select
                  data-testid="ocp-generate-token-context"
                  value={contextName}
                  onChange={(e) => setContextName(e.target.value)}
                  className="ado-ocp-generate-select"
                >
                  {contexts.map((name) => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </select>
              </FormGroup>
            )}

            {previewServer && (
              <p className="ado-ocp-generate-server" data-testid="ocp-generate-token-kube-server">
                Server: <code>{previewServer}</code>
                {hasCaData ? ' · embedded CA' : ''}
              </p>
            )}

            <Grid hasGutter className="ado-ocp-generate-fields">
              <GridItem span={6}>
                <FormGroup label="Service account">
                  <TextInput
                    data-testid="ocp-generate-token-sa"
                    value={serviceAccount}
                    onChange={(_, v) => setServiceAccount(v)}
                  />
                </FormGroup>
              </GridItem>
              <GridItem span={6}>
                <FormGroup label="Namespace">
                  <TextInput
                    data-testid="ocp-generate-token-namespace"
                    value={namespace}
                    onChange={(_, v) => setNamespace(v)}
                  />
                </FormGroup>
              </GridItem>
              <GridItem span={6}>
                <FormGroup label="Token duration">
                  <select
                    data-testid="ocp-generate-token-duration"
                    value={duration}
                    onChange={(e) => setDuration(e.target.value)}
                    className="ado-ocp-generate-select"
                  >
                    {DURATION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </FormGroup>
              </GridItem>
              <GridItem span={6}>
                <FormGroup label="Cluster role">
                  <TextInput
                    data-testid="ocp-generate-token-role"
                    value={clusterRole}
                    onChange={(_, v) => setClusterRole(v)}
                  />
                </FormGroup>
              </GridItem>
            </Grid>

            <Alert
              variant={AlertVariant.warning}
              isInline
              isPlain
              title="Elevated privileges"
              data-testid="ocp-generate-token-privilege-alert"
              className="ado-ocp-generate-alert"
            >
              Cluster-admin grants unrestricted cluster access. Use least-privilege RBAC where possible.
            </Alert>
            <Checkbox
              id="ocp-generate-confirm-role"
              data-testid="ocp-generate-token-confirm-role"
              className="ado-ocp-generate-check"
              isChecked={confirmRole}
              onChange={(_, checked) => setConfirmRole(checked)}
              label="I acknowledge the requested privileges."
            />

            {wantsInsecure && (
              <>
                <Alert
                  variant={AlertVariant.warning}
                  isInline
                  isPlain
                  title="TLS verification disabled"
                  data-testid="ocp-generate-token-insecure-alert"
                  className="ado-ocp-generate-alert"
                >
                  Certificate verification would be skipped
                  {skipTls ? ' (form setting)' : ''}
                  {insecureSuggested ? ' (kubeconfig insecure-skip-tls-verify)' : ''}
                  .
                </Alert>
                <Checkbox
                  id="ocp-generate-confirm-insecure"
                  data-testid="ocp-generate-token-confirm-insecure"
                  className="ado-ocp-generate-check"
                  isChecked={confirmInsecureTls}
                  onChange={(_, checked) => setConfirmInsecureTls(checked)}
                  label="I approve skipping certificate verification."
                />
              </>
            )}

            {hostEmpty && (
              <Checkbox
                id="ocp-generate-populate-host"
                data-testid="ocp-generate-token-populate-host"
                className="ado-ocp-generate-check"
                isChecked={populateHost}
                onChange={(_, checked) => setPopulateHost(checked)}
                label="Set OpenShift API URL from the selected kubeconfig context"
              />
            )}

            {previewError && (
              <Alert variant={AlertVariant.danger} isInline isPlain title="Invalid kubeconfig">
                {previewError}
              </Alert>
            )}
            {error && (
              <Alert variant={AlertVariant.danger} isInline isPlain title="Generation failed" data-testid="ocp-generate-token-error">
                {error}
                {partialCreated && (
                  <div data-testid="ocp-generate-token-partial-created" style={{ marginTop: 6 }}>
                    Created before failure — service account: {partialCreated.sa ? 'yes' : 'no'};
                    {' '}role binding: {partialCreated.binding ? 'yes' : 'no'}. No automatic rollback.
                  </div>
                )}
              </Alert>
            )}
          </Form>
        )}

        {step === 'review' && reviewed && (
          <div data-testid="ocp-generate-token-review">
            <Alert
              variant={AlertVariant.warning}
              isInline
              isPlain
              title="Confirm before cluster changes"
              className="ado-ocp-generate-alert"
            >
              Review the exact target. Confirming creates or reuses the listed resources and mints a token.
              {reviewed.clusterRole === DEFAULT_CLUSTER_ROLE
                ? ' This grants cluster-admin privileges.'
                : ''}
            </Alert>
            <dl className="ado-ocp-generate-review-dl">
              <dt>OpenShift API URL</dt>
              <dd data-testid="ocp-review-api-host"><code>{reviewed.apiHost}</code></dd>
              <dt>Kubeconfig context</dt>
              <dd data-testid="ocp-review-context"><code>{reviewed.contextName}</code></dd>
              <dt>Namespace</dt>
              <dd data-testid="ocp-review-namespace"><code>{reviewed.namespace}</code></dd>
              <dt>Service account</dt>
              <dd data-testid="ocp-review-sa"><code>{reviewed.serviceAccount}</code></dd>
              <dt>Cluster role</dt>
              <dd data-testid="ocp-review-role"><code>{reviewed.clusterRole}</code></dd>
              <dt>Token duration</dt>
              <dd data-testid="ocp-review-duration">{durationLabel} ({reviewed.durationSeconds}s)</dd>
              <dt>TLS</dt>
              <dd data-testid="ocp-review-tls">
                {reviewed.skipTls ? 'Skip verification (operator approved)' : 'Verify certificates'}
              </dd>
              <dt>Service account action</dt>
              <dd data-testid="ocp-review-sa-action">{plan?.serviceAccount || '—'}</dd>
              <dt>Role binding action</dt>
              <dd data-testid="ocp-review-binding-action">
                {plan?.clusterRoleBinding || '—'}
                {plan?.bindingName ? ` (${plan.bindingName})` : ''}
              </dd>
              <dt>Token request</dt>
              <dd data-testid="ocp-review-token-action">{plan?.tokenRequest || 'create'}</dd>
            </dl>
          </div>
        )}
      </ModalBody>
      <ModalFooter>
        {step === 'upload' && (
          <>
            <Button variant="link" onClick={close} isDisabled={busy}>
              Cancel
            </Button>
            <Button
              variant="primary"
              data-testid="ocp-generate-token-continue"
              isDisabled={!canContinue}
              isLoading={busy}
              onClick={continueToReview}
            >
              Continue to review
            </Button>
          </>
        )}
        {step === 'review' && (
          <>
            <Button variant="link" onClick={close} isDisabled={busy}>
              Cancel
            </Button>
            <Button
              variant="secondary"
              data-testid="ocp-generate-token-back"
              onClick={() => { setStep('upload'); setError(''); }}
              isDisabled={busy}
            >
              Back
            </Button>
            <Button
              variant="primary"
              data-testid="ocp-generate-token-submit"
              isDisabled={busy}
              isLoading={busy}
              onClick={confirmGenerate}
            >
              Confirm and generate token
            </Button>
          </>
        )}
      </ModalFooter>
    </Modal>
  );
}
