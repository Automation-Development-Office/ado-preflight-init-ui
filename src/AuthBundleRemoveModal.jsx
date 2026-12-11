/**
 * Step 6 — Confirmed removal of retained authentication credentials (C4).
 * Password stays local to this modal; never written to wizard/global storage.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Button,
  Checkbox,
  FormGroup,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalVariant,
  TextInput
} from '@patternfly/react-core';

const SECRET_REVEAL_MS = 30000;

export function AuthBundleRemoveModal({
  isOpen,
  onClose,
  onRemoved,
  installationId,
  fetchImpl = globalThis.fetch.bind(globalThis),
  mutedTextColor = '#6a6e73'
}) {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const revealTimer = useRef(null);

  function clearSecrets() {
    setPassword('');
    setShowPassword(false);
    setAcknowledged(false);
    setError('');
    if (revealTimer.current) {
      clearTimeout(revealTimer.current);
      revealTimer.current = null;
    }
  }

  useEffect(() => {
    if (!isOpen) clearSecrets();
    return () => clearSecrets();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  function toggleShow() {
    const next = !showPassword;
    setShowPassword(next);
    if (revealTimer.current) clearTimeout(revealTimer.current);
    if (next) {
      revealTimer.current = setTimeout(() => setShowPassword(false), SECRET_REVEAL_MS);
    }
  }

  const canRemove = Boolean(acknowledged && String(password || '').trim() && !busy);

  async function removeCredentials() {
    if (!canRemove) return;
    setError('');
    setBusy(true);
    try {
      const res = await fetchImpl(
        `/api/openshift-agent/iso/${encodeURIComponent(installationId)}/auth-bundle/remove`,
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            password,
            confirmed: true,
            acknowledged: true,
            archiveSavedAndDecrypted: true
          })
        }
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error || (res.status === 429
          ? 'Too many attempts. Try again later.'
          : 'Credential removal failed.'));
        clearSecrets();
        setBusy(false);
        return;
      }
      clearSecrets();
      onRemoved?.(body);
      onClose?.({ removed: true });
    } catch {
      setError('Credential removal failed. Check transport and try again.');
      clearSecrets();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      variant={ModalVariant.medium}
      isOpen={isOpen}
      onClose={() => { clearSecrets(); onClose?.({ removed: false, kept: true }); }}
      aria-label="Remove stored credentials"
      data-testid="auth-bundle-remove-modal"
    >
      <ModalHeader title="Encrypted authentication bundle generated" />
      <ModalBody>
        <p style={{ fontSize: 13, marginTop: 0 }}>
          Your encrypted credentials have been sent to your browser.
        </p>
        <p style={{ fontSize: 13 }}>
          For security, we recommend removing the authentication files from Preflight once you
          have verified your download.
        </p>
        <p style={{ fontSize: 13, marginBottom: 4 }}><strong>Credentials to remove</strong></p>
        <ul style={{ fontSize: 13, marginTop: 0 }}>
          <li><code>kubeconfig</code></li>
          <li><code>kubeadmin-password</code></li>
        </ul>
        <Checkbox
          id="ado-auth-bundle-ack"
          data-testid="auth-bundle-remove-ack"
          isChecked={acknowledged}
          onChange={(_, checked) => setAcknowledged(Boolean(checked))}
          label="I have saved the encrypted archive and verified that I can decrypt it."
        />
        <p role="note" style={{ fontSize: 13, color: '#c9190b', marginTop: 12 }}>
          This action is irreversible. Your installed OpenShift cluster will not be affected,
          but Preflight will no longer retain these credentials.
        </p>
        <FormGroup label="Vault password" isRequired>
          <div style={{ display: 'flex', gap: 8 }}>
            <TextInput
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(_, v) => setPassword(v)}
              placeholder="Enter your established Vault password"
              autoComplete="current-password"
              validated={error ? 'error' : 'default'}
              data-testid="auth-bundle-remove-password"
            />
            <Button variant="secondary" onClick={toggleShow}>{showPassword ? 'Hide' : 'Show'}</Button>
          </div>
        </FormGroup>
        <p style={{ fontSize: 12, color: mutedTextColor, marginBottom: 0 }}>
          Removal requires your established Vault password. Preflight cannot independently prove
          that you decrypted the archive; the checkbox is your acknowledgment.
        </p>
        {error ? (
          <p role="alert" style={{ color: '#c9190b', fontSize: 13 }}>{error}</p>
        ) : null}
      </ModalBody>
      <ModalFooter>
        <Button
          variant="link"
          data-testid="auth-bundle-keep-for-now"
          onClick={() => { clearSecrets(); onClose?.({ removed: false, kept: true }); }}
          isDisabled={busy}
        >
          Keep for now
        </Button>
        <Button
          variant="danger"
          data-testid="auth-bundle-remove-confirm"
          onClick={removeCredentials}
          isDisabled={!canRemove}
        >
          {busy ? 'Removing…' : 'Remove credentials'}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

export default AuthBundleRemoveModal;
