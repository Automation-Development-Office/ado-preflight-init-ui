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
  Popover,
  TextInput
} from '@patternfly/react-core';
import {
  ExclamationTriangleIcon,
  LockIcon,
  OutlinedQuestionCircleIcon
} from '@patternfly/react-icons';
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
  { label: '24 hours', value: '24h' },
  { label: '7 days', value: '7d' },
  { label: '30 days', value: '30d' }
];

const SECRET_REVEAL_MS = 30000;

const AUTH_HELP = (
  <>
    <p style={{ marginTop: 0 }}>
      Username and password authenticate temporarily through the cluster OAuth
      challenging-client flow (kubeadmin and IdPs that accept a password challenge).
      Browser-only SSO or MFA is not supported — use a kubeconfig or paste a manual API token.
    </p>
    <p>
      The OpenShift API URL and TLS settings come from the form connection fields.
      Login credentials and temporary user OAuth tokens are discarded after the service
      account token is minted. They are never saved or exported.
    </p>
  </>
);

const DURATION_HELP = (
  <p style={{ marginTop: 0, marginBottom: 0 }}>
    Actual token expiration is determined by the OpenShift API server and is shown
    after generation. It may differ from the requested duration.
  </p>
);

function InfoTip({ label, body, testId }) {
  return (
    <Popover
      headerContent={label}
      bodyContent={<div style={{ maxWidth: 320, fontSize: 13 }}>{body}</div>}
      position="right"
    >
      <Button
        type="button"
        variant="plain"
        aria-label={`${label} help`}
        data-testid={testId}
        className="ado-ocp-generate-info-btn"
      >
        <OutlinedQuestionCircleIcon />
      </Button>
    </Popover>
  );
}

/**
 * Compact modal: username/password (default when enabled) or kubeconfig
 * → review → generate SA token.
 * Credentials stay in React state only; cleared on close/success/failure/cancel.
 */
export default function OpenShiftGenerateTokenModal({
  isOpen = false,
  onClose,
  apiHost = '',
  skipTls = false,
  onSuccess,
  /**
   * When true (normal wizard OpenShift, Configure OpenShift, Install AAP),
   * offer username/password (default) and kubeconfig. Install OpenShift never enables this.
   */
  allowPasswordAuth = false,
  /** Server defense-in-depth scope for password auth (see OPENSHIFT_PASSWORD_AUTH_SCOPES). */
  featureScope = 'configure-openshift'
}) {
  const [step, setStep] = useState('upload'); // upload | review
  const [authMethod, setAuthMethod] = useState(allowPasswordAuth ? 'password' : 'kubeconfig');
  const [kubeconfigText, setKubeconfigText] = useState('');
  const [fileName, setFileName] = useState('');
  const [contexts, setContexts] = useState([]);
  const [contextName, setContextName] = useState('');
  const [previewServer, setPreviewServer] = useState('');
  const [insecureSuggested, setInsecureSuggested] = useState(false);
  const [hasCaData, setHasCaData] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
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
  const passwordRevealTimer = useRef(null);

  const passwordMode = allowPasswordAuth && authMethod === 'password';
  const defaultAuthMethod = allowPasswordAuth ? 'password' : 'kubeconfig';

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

  const disposePassword = () => {
    setUsername('');
    setPassword('');
    setShowPassword(false);
    if (passwordRevealTimer.current) {
      clearTimeout(passwordRevealTimer.current);
      passwordRevealTimer.current = null;
    }
  };

  const resetAll = () => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    disposeKubeconfig();
    disposePassword();
    setAuthMethod(defaultAuthMethod);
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

  useEffect(() => {
    if (!allowPasswordAuth && authMethod === 'password') setAuthMethod('kubeconfig');
  }, [allowPasswordAuth, authMethod]);

  useEffect(() => () => {
    if (passwordRevealTimer.current) clearTimeout(passwordRevealTimer.current);
  }, []);

  const close = () => {
    resetAll();
    onClose?.();
  };

  const failAndDispose = (message, created = null, failedStage = '') => {
    disposeKubeconfig();
    disposePassword();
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

  const togglePasswordReveal = () => {
    if (showPassword) {
      setShowPassword(false);
      if (passwordRevealTimer.current) {
        clearTimeout(passwordRevealTimer.current);
        passwordRevealTimer.current = null;
      }
      return;
    }
    setShowPassword(true);
    if (passwordRevealTimer.current) clearTimeout(passwordRevealTimer.current);
    passwordRevealTimer.current = setTimeout(() => {
      setShowPassword(false);
      passwordRevealTimer.current = null;
    }, SECRET_REVEAL_MS);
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

  const wantsInsecure = skipTls === true || (!passwordMode && insecureSuggested === true);
  const hostEmpty = !String(apiHost || '').trim();

  const canContinue = passwordMode
    ? Boolean(String(apiHost || '').trim())
      && Boolean(String(username || '').trim())
      && Boolean(password)
      && confirmRole
      && !busy
      && (!wantsInsecure || confirmInsecureTls)
    : Boolean(kubeconfigText)
      && !previewError
      && confirmRole
      && !busy
      && (!wantsInsecure || confirmInsecureTls)
      && (Boolean(String(apiHost || '').trim()) || populateHost);

  const requestBody = (extra = {}) => {
    const base = {
      api_host: apiHost,
      skip_tls_verify: skipTls === true,
      confirm_insecure_tls: confirmInsecureTls === true,
      service_account: serviceAccount,
      namespace,
      duration,
      cluster_role: clusterRole,
      confirm_cluster_role: confirmRole,
      ...extra
    };
    if (passwordMode) {
      return {
        ...base,
        auth_mode: 'password',
        feature_scope: featureScope,
        username,
        password,
        populate_api_host: false
      };
    }
    return {
      ...base,
      auth_mode: 'kubeconfig',
      kubeconfig: kubeconfigText,
      context: contextName,
      populate_api_host: populateHost || !String(apiHost || '').trim()
    };
  };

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
        body: JSON.stringify(requestBody())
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
        confirmClusterRole: confirmRole,
        authMethod: passwordMode ? 'password' : 'kubeconfig'
      }));
      setStep('review');
      setBusy(false);
    } catch (err) {
      if (err?.name === 'AbortError') {
        disposeKubeconfig();
        disposePassword();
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
        body: JSON.stringify(requestBody({
          confirm_mutations: true,
          reviewed
        }))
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
        disposePassword();
        setBusy(false);
        return;
      }
      failAndDispose(err?.message || 'Token generation failed.');
    } finally {
      abortRef.current = null;
    }
  };

  const durationLabel = DURATION_OPTIONS.find((o) => o.value === duration)?.label
    || `${parseDurationSeconds(duration)}s`;

  const description = step === 'upload'
    ? 'Generate a service account token for OpenShift automation.'
    : undefined;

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
        description={description}
      />
      <ModalBody>
        {step === 'upload' && (
          <Form className="ado-ocp-generate-token-form" isHorizontal={false}>
            {allowPasswordAuth && (
              <FormGroup label="Authentication method" fieldId="ocp-generate-auth-method">
                <div
                  className="ado-ocp-generate-auth-radios"
                  data-testid="ocp-generate-auth-method"
                  role="radiogroup"
                  aria-label="Authentication method"
                >
                  <label className="ado-ocp-generate-radio">
                    <input
                      type="radio"
                      name="ocp-generate-auth"
                      value="password"
                      checked={authMethod === 'password'}
                      data-testid="ocp-generate-auth-password"
                      onChange={() => {
                        setAuthMethod('password');
                        disposeKubeconfig();
                        setError('');
                        setPreviewError('');
                      }}
                    />
                    Username / Password
                  </label>
                  <label className="ado-ocp-generate-radio">
                    <input
                      type="radio"
                      name="ocp-generate-auth"
                      value="kubeconfig"
                      checked={authMethod === 'kubeconfig'}
                      data-testid="ocp-generate-auth-kubeconfig"
                      onChange={() => {
                        setAuthMethod('kubeconfig');
                        disposePassword();
                        setError('');
                      }}
                    />
                    Kubeconfig
                  </label>
                </div>
              </FormGroup>
            )}

            {!passwordMode && (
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
            )}

            {passwordMode && (
              <div data-testid="ocp-generate-password-inherits-general">
                <Grid hasGutter className="ado-ocp-generate-cred-row">
                  <GridItem span={6}>
                    <FormGroup label="Username" isRequired>
                      <TextInput
                        data-testid="ocp-generate-username"
                        value={username}
                        onChange={(_, v) => setUsername(v)}
                        autoComplete="username"
                        placeholder="OpenShift username"
                      />
                    </FormGroup>
                  </GridItem>
                  <GridItem span={6}>
                    <FormGroup label="Password" isRequired>
                      <div className="ado-ocp-password-field">
                        <TextInput
                          data-testid="ocp-generate-password"
                          type={showPassword ? 'text' : 'password'}
                          value={password}
                          onChange={(_, v) => setPassword(v)}
                          autoComplete="current-password"
                          placeholder="Enter password"
                          aria-label="OpenShift password"
                        />
                        <button
                          type="button"
                          className="ado-ocp-password-toggle"
                          data-testid="ocp-generate-password-reveal"
                          onClick={togglePasswordReveal}
                          aria-pressed={showPassword}
                        >
                          {showPassword ? 'Hide' : 'Show'}
                        </button>
                      </div>
                    </FormGroup>
                  </GridItem>
                </Grid>
                <div className="ado-ocp-generate-never-saved" data-testid="ocp-generate-never-saved">
                  <LockIcon aria-hidden className="ado-ocp-generate-lock" />
                  <span>Login credentials are never saved.</span>
                  <InfoTip
                    label="Authentication details"
                    body={AUTH_HELP}
                    testId="ocp-generate-auth-help"
                  />
                </div>
              </div>
            )}

            {!passwordMode && contexts.length > 1 && (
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

            {!passwordMode && previewServer && (
              <p className="ado-ocp-generate-server" data-testid="ocp-generate-token-kube-server">
                Server: <code>{previewServer}</code>
                {hasCaData ? ' · embedded CA' : ''}
              </p>
            )}

            <div className="ado-ocp-generate-section">
              <div className="ado-ocp-generate-section-title">Service account configuration</div>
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
                  <FormGroup
                    label={(
                      <span className="ado-ocp-generate-label-with-info">
                        Token duration
                        <InfoTip
                          label="Token duration"
                          body={DURATION_HELP}
                          testId="ocp-generate-duration-help"
                        />
                      </span>
                    )}
                  >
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
            </div>

            <div
              className="ado-ocp-generate-security"
              data-testid="ocp-generate-token-security"
            >
              <div className="ado-ocp-generate-section-title">Security acknowledgements</div>
              <div
                className="ado-ocp-generate-warn-block"
                data-testid="ocp-generate-token-privilege-alert"
              >
                <div className="ado-ocp-generate-warn-title">
                  <ExclamationTriangleIcon aria-hidden />
                  <strong>Elevated privileges</strong>
                </div>
                <p className="ado-ocp-generate-warn-text">
                  Cluster-admin grants unrestricted cluster access.
                </p>
                <Checkbox
                  id="ocp-generate-confirm-role"
                  data-testid="ocp-generate-token-confirm-role"
                  className="ado-ocp-generate-check"
                  isChecked={confirmRole}
                  onChange={(_, checked) => setConfirmRole(checked)}
                  label="I acknowledge the requested privileges."
                />
              </div>

              {wantsInsecure && (
                <div
                  className="ado-ocp-generate-warn-block"
                  data-testid="ocp-generate-token-insecure-alert"
                >
                  <div className="ado-ocp-generate-warn-title">
                    <ExclamationTriangleIcon aria-hidden />
                    <strong>TLS verification disabled</strong>
                  </div>
                  <Checkbox
                    id="ocp-generate-confirm-insecure"
                    data-testid="ocp-generate-token-confirm-insecure"
                    className="ado-ocp-generate-check"
                    isChecked={confirmInsecureTls}
                    onChange={(_, checked) => setConfirmInsecureTls(checked)}
                    label="I approve skipping certificate verification."
                  />
                </div>
              )}
            </div>

            {!passwordMode && hostEmpty && (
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
              <dt>Authentication</dt>
              <dd data-testid="ocp-review-auth-method">
                {reviewed.authMethod === 'password' ? 'Username and password' : 'Kubeconfig'}
              </dd>
              <dt>OpenShift API URL</dt>
              <dd data-testid="ocp-review-api-host"><code>{reviewed.apiHost}</code></dd>
              <dt>{reviewed.authMethod === 'password' ? 'Auth context' : 'Kubeconfig context'}</dt>
              <dd data-testid="ocp-review-context"><code>{reviewed.contextName}</code></dd>
              <dt>Namespace</dt>
              <dd data-testid="ocp-review-namespace"><code>{reviewed.namespace}</code></dd>
              <dt>Service account</dt>
              <dd data-testid="ocp-review-sa"><code>{reviewed.serviceAccount}</code></dd>
              <dt>Cluster role</dt>
              <dd data-testid="ocp-review-role"><code>{reviewed.clusterRole}</code></dd>
              <dt>Requested token duration</dt>
              <dd data-testid="ocp-review-duration">{durationLabel} ({reviewed.durationSeconds}s)</dd>
              <dt>Actual expiration</dt>
              <dd data-testid="ocp-review-actual-expiry">
                Returned by the OpenShift API after generation (may differ from the requested duration).
              </dd>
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
