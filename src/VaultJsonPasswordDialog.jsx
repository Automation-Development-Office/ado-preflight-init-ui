/**
 * Password dialog for Download Encrypted JSON / Import Encrypted JSON.
 * Export may reuse Step 1 Vault password without displaying it.
 * Import always asks for a password (file may use a different vault).
 */
import React, { useEffect, useState } from 'react';
import {
  Button,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalVariant,
  Radio
} from '@patternfly/react-core';

export default function VaultJsonPasswordDialog({
  isOpen = false,
  mode = 'export', // 'export' | 'import'
  hasStep1Password = false,
  busy = false,
  error = '',
  onCancel,
  onConfirm
}) {
  const [exportMode, setExportMode] = useState(hasStep1Password ? 'existing' : 'enter');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [localError, setLocalError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setExportMode(hasStep1Password ? 'existing' : 'enter');
    setPassword('');
    setConfirm('');
    setLocalError('');
  }, [isOpen, hasStep1Password, mode]);

  if (!isOpen) return null;

  const title = mode === 'import'
    ? 'Import Encrypted JSON'
    : 'Download Encrypted JSON';

  const submit = () => {
    setLocalError('');
    if (mode === 'export' && exportMode === 'existing' && hasStep1Password) {
      onConfirm({ useExisting: true, password: '' });
      return;
    }
    const pwd = String(password || '');
    if (!pwd) {
      setLocalError('Vault password is required.');
      return;
    }
    if (mode === 'export' && pwd !== String(confirm || '')) {
      setLocalError('Password and confirmation do not match.');
      return;
    }
    onConfirm({ useExisting: false, password: pwd });
  };

  const inputStyle = {
    width: '100%',
    minHeight: 36,
    padding: '6px 10px',
    borderRadius: 4,
    border: '1px solid #8a8d90',
    fontSize: 14
  };

  return (
    <Modal
      variant={ModalVariant.small}
      isOpen={isOpen}
      onClose={busy ? undefined : onCancel}
      aria-label={title}
    >
      <ModalHeader title={title} />
      <ModalBody>
        <p style={{ marginTop: 0, color: '#6a6e73', fontSize: 13 }}>
          {mode === 'import'
            ? 'Enter the Vault password used to encrypt this file. Step 1 password is not reused — the file may use a different password.'
            : 'Encrypts the full configuration (including credentials) with ansible-vault. Compatible with the ansible-vault CLI.'}
        </p>

        {mode === 'export' && hasStep1Password && (
          <div style={{ marginBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, fontSize: 13 }}>
              <span aria-hidden="true">✓</span>
              <span>Vault password is already filled in Step 1</span>
            </div>
            <Radio
              id="vault-json-use-existing"
              name="vault-json-export-mode"
              label="Use existing Vault password"
              description="Password comes from Step 1 and is never displayed."
              isChecked={exportMode === 'existing'}
              onChange={() => setExportMode('existing')}
              isDisabled={busy}
            />
            <Radio
              id="vault-json-enter-new"
              name="vault-json-export-mode"
              label="Enter a different Vault password"
              description="Password and confirmation required. Not saved to Step 1."
              isChecked={exportMode === 'enter'}
              onChange={() => setExportMode('enter')}
              isDisabled={busy}
              style={{ marginTop: 8 }}
            />
          </div>
        )}

        {(mode === 'import' || exportMode === 'enter' || !hasStep1Password) && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <label style={{ fontWeight: 600, fontSize: 13 }}>
              Vault password
              <input
                type="password"
                autoComplete="new-password"
                value={password}
                disabled={busy}
                onChange={(e) => setPassword(e.target.value)}
                style={{ ...inputStyle, marginTop: 4, display: 'block' }}
                aria-label="Vault password"
              />
            </label>
            {mode === 'export' && (
              <label style={{ fontWeight: 600, fontSize: 13 }}>
                Confirm password
                <input
                  type="password"
                  autoComplete="new-password"
                  value={confirm}
                  disabled={busy}
                  onChange={(e) => setConfirm(e.target.value)}
                  style={{ ...inputStyle, marginTop: 4, display: 'block' }}
                  aria-label="Confirm Vault password"
                />
              </label>
            )}
          </div>
        )}

        {(localError || error) && (
          <p role="alert" style={{ color: '#c9190b', marginBottom: 0, marginTop: 12, fontSize: 13 }}>
            {localError || error}
          </p>
        )}
      </ModalBody>
      <ModalFooter>
        <Button variant="primary" onClick={submit} isDisabled={busy} isLoading={busy}>
          {mode === 'import' ? 'Decrypt and import' : 'Encrypt and download'}
        </Button>
        <Button variant="link" onClick={onCancel} isDisabled={busy}>
          Cancel
        </Button>
      </ModalFooter>
    </Modal>
  );
}
