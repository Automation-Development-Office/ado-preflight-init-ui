/**
 * Step 6 — Download encrypted authentication bundle (C3).
 * Password stays local to this modal; never written to wizard/global storage.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Button,
  FormGroup,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalVariant,
  TextInput
} from '@patternfly/react-core';

const SECRET_REVEAL_MS = 30000;

export function AuthBundleDownloadModal({
  isOpen,
  onClose,
  installationId,
  clusterName,
  fetchImpl = globalThis.fetch.bind(globalThis),
  mutedTextColor = '#6a6e73'
}) {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const revealTimer = useRef(null);

  function clearSecrets() {
    setPassword('');
    setShowPassword(false);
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

  async function download() {
    if (busy) return;
    setError('');
    if (!String(password || '').trim()) {
      setError('Enter the established Vault password.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetchImpl(
        `/api/openshift-agent/iso/${encodeURIComponent(installationId)}/auth-bundle`,
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', Accept: 'application/zip' },
          body: JSON.stringify({ password })
        }
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body.error || (res.status === 429
          ? 'Too many attempts. Try again later.'
          : 'Download failed.'));
        clearSecrets();
        setBusy(false);
        return;
      }
      const blob = await res.blob();
      const disposition = res.headers.get('content-disposition') || '';
      const match = /filename="([^"]+)"/i.exec(disposition);
      const fileName = match?.[1] || `${clusterName || 'cluster'}-auth.zip`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      clearSecrets();
      onClose?.({ downloaded: true });
    } catch {
      setError('Download failed. Check transport and try again.');
      clearSecrets();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      variant={ModalVariant.small}
      isOpen={isOpen}
      onClose={() => { clearSecrets(); onClose?.({ downloaded: false }); }}
      aria-label="Download authentication bundle"
    >
      <ModalHeader title="Download authentication bundle" />
      <ModalBody>
        <p style={{ fontSize: 13, marginTop: 0 }}>Your archive will contain:</p>
        <ul style={{ fontSize: 13, marginTop: 0 }}>
          <li><code>kubeconfig</code></li>
          <li><code>kubeadmin-password</code></li>
          <li><code>README.txt</code></li>
        </ul>
        <p style={{ fontSize: 13, color: mutedTextColor }}>
          Entries are encrypted with WinZip AES-256 (AE-2). Extract with 7-Zip, WinZip, or another
          AES-ZIP tool using your established Vault password. Preflight does not claim FIPS compliance.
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
            />
            <Button variant="secondary" onClick={toggleShow}>{showPassword ? 'Hide' : 'Show'}</Button>
          </div>
        </FormGroup>
        <p style={{ fontSize: 12, color: mutedTextColor, marginBottom: 0 }}>
          Your password will be verified before the AES-256 encrypted archive is generated.
        </p>
        {error ? (
          <p role="alert" style={{ color: '#c9190b', fontSize: 13 }}>{error}</p>
        ) : null}
      </ModalBody>
      <ModalFooter>
        <Button
          variant="link"
          onClick={() => { clearSecrets(); onClose?.({ downloaded: false }); }}
          isDisabled={busy}
        >
          Cancel
        </Button>
        <Button variant="primary" onClick={download} isDisabled={busy}>
          {busy ? 'Preparing…' : 'Download ZIP'}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

export default AuthBundleDownloadModal;
