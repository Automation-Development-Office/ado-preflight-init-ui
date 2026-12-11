/**
 * Step 1 — Credential protection (C2).
 * Compact panel under Vault password. No general login.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Button, FormGroup, TextInput } from '@patternfly/react-core';
import {
  CP_BOUND_HELP,
  CP_CHANGE_HELP,
  CP_MISMATCH_WARNING,
  CP_SETUP_TOKEN_HELP
} from './credentialProtectionCopy.mjs';

export {
  CP_BOUND_HELP,
  CP_CHANGE_HELP,
  CP_MISMATCH_WARNING,
  CP_SETUP_TOKEN_HELP
} from './credentialProtectionCopy.mjs';

/**
 * @param {object} props
 * @param {string} props.vaultPassword — current Step 1 aap.vault_password
 * @param {boolean} [props.vaultEditedSinceBind]
 * @param {(next: boolean) => void} [props.onVaultEditedSinceBindChange]
 * @param {string} [props.mutedTextColor]
 * @param {string} [props.borderColor]
 * @param {string} [props.fieldBg]
 * @param {string} [props.fieldColor]
 * @param {typeof fetch} [props.fetchImpl]
 */
export function CredentialProtectionPanel({
  vaultPassword = '',
  vaultEditedSinceBind = false,
  onVaultEditedSinceBindChange,
  mutedTextColor = '#6a6e73',
  borderColor = '#d2d2d2',
  fetchImpl = globalThis.fetch.bind(globalThis)
}) {
  const [status, setStatus] = useState({
    loading: true,
    state: 'unbound',
    bound: false,
    boundAt: null,
    error: ''
  });
  const [setupToken, setSetupToken] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showSetupToken, setShowSetupToken] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [actionOk, setActionOk] = useState('');
  const [changeOpen, setChangeOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNew, setConfirmNew] = useState('');
  const [showChangeSecrets, setShowChangeSecrets] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const res = await fetchImpl('/api/credential-protection/status', {
        credentials: 'same-origin',
        headers: { Accept: 'application/json' }
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body.ok === false) {
        setStatus({
          loading: false,
          state: body.state || 'corrupt',
          bound: false,
          boundAt: null,
          error: body.error || 'Credential protection status is unavailable.'
        });
        return;
      }
      setStatus({
        loading: false,
        state: body.state,
        bound: Boolean(body.bound),
        boundAt: body.boundAt || null,
        passwordChangedAt: body.passwordChangedAt || null,
        error: ''
      });
      if (body.bound && onVaultEditedSinceBindChange) {
        // Bound refresh does not clear mismatch — parent tracks vault edits.
      }
    } catch {
      setStatus({
        loading: false,
        state: 'corrupt',
        bound: false,
        boundAt: null,
        error: 'Credential protection status could not be loaded.'
      });
    }
  }, [fetchImpl, onVaultEditedSinceBindChange]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  async function activate() {
    setActionError('');
    setActionOk('');
    const password = String(vaultPassword || '');
    if (!String(setupToken || '').trim()) {
      setActionError('Paste the infrastructure-issued setup token.');
      return;
    }
    if (!password) {
      setActionError('Set the Vault password above, then confirm it here.');
      return;
    }
    if (password !== confirmPassword) {
      setActionError('Confirmation does not match the Vault password.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetchImpl('/api/credential-protection/bind', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          setupToken: String(setupToken).trim(),
          password,
          confirmPassword
        })
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.ok) {
        setActionError(body.error || 'Activation failed.');
        return;
      }
      setSetupToken('');
      setConfirmPassword('');
      setActionOk('Credential protection is active.');
      if (onVaultEditedSinceBindChange) onVaultEditedSinceBindChange(false);
      await refresh();
    } catch {
      setActionError('Activation failed. Check transport and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function submitChangePassword() {
    setActionError('');
    setActionOk('');
    setBusy(true);
    try {
      const res = await fetchImpl('/api/credential-protection/change-password', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          currentPassword,
          newPassword,
          confirmNewPassword: confirmNew
        })
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.ok) {
        setActionError(body.error || 'Password change failed.');
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNew('');
      setChangeOpen(false);
      setActionOk(
        'Protection password updated. Update the Vault password field to match if you use it for Ansible Vault.'
      );
      if (onVaultEditedSinceBindChange) onVaultEditedSinceBindChange(false);
      await refresh();
    } catch {
      setActionError('Password change failed. Check transport and try again.');
    } finally {
      setBusy(false);
    }
  }

  const panelStyle = {
    marginTop: 12,
    padding: '12px 14px',
    border: `1px solid ${borderColor}`,
    borderRadius: 8,
    background: 'transparent'
  };

  if (status.loading) {
    return (
      <div style={panelStyle} data-testid="credential-protection-panel" aria-busy="true">
        <div style={{ fontWeight: 600 }}>Credential protection</div>
        <div style={{ color: mutedTextColor, fontSize: 12, marginTop: 4 }}>Checking status…</div>
      </div>
    );
  }

  if (status.state === 'corrupt') {
    return (
      <div style={panelStyle} data-testid="credential-protection-panel" role="alert">
        <div style={{ fontWeight: 600 }}>Credential protection</div>
        <div style={{ color: '#c9190b', fontSize: 13, marginTop: 6 }}>
          {status.error || 'Store corrupted. Repair via infrastructure access (credential-protection-reset).'}
        </div>
      </div>
    );
  }

  if (status.bound) {
    return (
      <div style={panelStyle} data-testid="credential-protection-panel" aria-labelledby="ado-cp-title">
        <div id="ado-cp-title" style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
          Credential protection
          <span style={{
            fontSize: 12,
            fontWeight: 600,
            color: '#3e8635',
            border: '1px solid #3e8635',
            borderRadius: 4,
            padding: '0 6px'
          }}
          >
            Active
          </span>
        </div>
        <p style={{ color: mutedTextColor, fontSize: 13, margin: '8px 0' }}>{CP_BOUND_HELP}</p>
        {vaultEditedSinceBind && (
          <p role="status" style={{ color: '#f0ab00', fontSize: 13, margin: '0 0 8px' }}>
            {CP_MISMATCH_WARNING}
          </p>
        )}
        {actionOk && (
          <p role="status" style={{ color: '#3e8635', fontSize: 13, margin: '0 0 8px' }}>{actionOk}</p>
        )}
        {actionError && (
          <p role="alert" style={{ color: '#c9190b', fontSize: 13, margin: '0 0 8px' }}>{actionError}</p>
        )}
        {!changeOpen ? (
          <Button variant="secondary" isSmall onClick={() => { setChangeOpen(true); setActionError(''); setActionOk(''); }}>
            Change protection password
          </Button>
        ) : (
          <div style={{ marginTop: 8 }}>
            <p style={{ color: mutedTextColor, fontSize: 12, marginTop: 0 }}>{CP_CHANGE_HELP}</p>
            <FormGroup label="Current protection password" isRequired>
              <TextInput
                type={showChangeSecrets ? 'text' : 'password'}
                value={currentPassword}
                onChange={(_, v) => setCurrentPassword(v)}
                autoComplete="current-password"
              />
            </FormGroup>
            <FormGroup label="New protection password" isRequired style={{ marginTop: 8 }}>
              <TextInput
                type={showChangeSecrets ? 'text' : 'password'}
                value={newPassword}
                onChange={(_, v) => setNewPassword(v)}
                autoComplete="new-password"
              />
            </FormGroup>
            <FormGroup label="Confirm new password" isRequired style={{ marginTop: 8 }}>
              <TextInput
                type={showChangeSecrets ? 'text' : 'password'}
                value={confirmNew}
                onChange={(_, v) => setConfirmNew(v)}
                autoComplete="new-password"
              />
            </FormGroup>
            <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
              <Button variant="secondary" isSmall onClick={() => setShowChangeSecrets((s) => !s)}>
                {showChangeSecrets ? 'Hide' : 'Show'}
              </Button>
              <Button variant="primary" isSmall isDisabled={busy} onClick={submitChangePassword}>
                Update protection password
              </Button>
              <Button
                variant="link"
                isSmall
                onClick={() => {
                  setChangeOpen(false);
                  setCurrentPassword('');
                  setNewPassword('');
                  setConfirmNew('');
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Unbound
  return (
    <div style={panelStyle} data-testid="credential-protection-panel" aria-labelledby="ado-cp-title">
      <div id="ado-cp-title" style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
        Credential protection
        <span style={{
          fontSize: 12,
          fontWeight: 600,
          color: '#6a6e73',
          border: `1px solid ${borderColor}`,
          borderRadius: 4,
          padding: '0 6px'
        }}
        >
          Not activated
        </span>
      </div>
      <p style={{ color: mutedTextColor, fontSize: 13, margin: '8px 0' }}>
        Activate protection to securely download OpenShift authentication credentials.
        Required before generating OpenShift installation credentials. Other Preflight workflows remain available.
      </p>
      <FormGroup label="One-time setup token" isRequired>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <TextInput
            type={showSetupToken ? 'text' : 'password'}
            value={setupToken}
            onChange={(_, v) => setSetupToken(v)}
            placeholder="Enter infrastructure-issued setup token"
            autoComplete="off"
          />
          <Button variant="secondary" onClick={() => setShowSetupToken((s) => !s)}>
            {showSetupToken ? 'Hide' : 'Show'}
          </Button>
        </div>
        <pre style={{
          color: mutedTextColor,
          fontSize: 11,
          marginTop: 6,
          whiteSpace: 'pre-wrap',
          fontFamily: 'var(--pf-v5-global--FontFamily--monospace, monospace)'
        }}
        >
          {CP_SETUP_TOKEN_HELP}
        </pre>
      </FormGroup>
      <FormGroup label="Confirm Vault password" isRequired style={{ marginTop: 8 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <TextInput
            type={showConfirm ? 'text' : 'password'}
            value={confirmPassword}
            onChange={(_, v) => setConfirmPassword(v)}
            placeholder="Re-enter the Vault password above"
            autoComplete="new-password"
          />
          <Button variant="secondary" onClick={() => setShowConfirm((s) => !s)}>
            {showConfirm ? 'Hide' : 'Show'}
          </Button>
        </div>
      </FormGroup>
      {actionError && (
        <p role="alert" style={{ color: '#c9190b', fontSize: 13, margin: '8px 0 0' }}>{actionError}</p>
      )}
      {actionOk && (
        <p role="status" style={{ color: '#3e8635', fontSize: 13, margin: '8px 0 0' }}>{actionOk}</p>
      )}
      <div style={{ marginTop: 10 }}>
        <Button variant="primary" isDisabled={busy} onClick={activate}>
          Activate credential protection
        </Button>
      </div>
    </div>
  );
}

export default CredentialProtectionPanel;
