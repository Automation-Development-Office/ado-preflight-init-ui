/**
 * Install OpenShift — Installation Security (credential protection).
 * Not shown on general Step 1. Reuses the Step 1 Vault password; no general login.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Button, FormGroup, TextInput } from '@patternfly/react-core';
import {
  CP_BOUND_HELP,
  CP_CHANGE_HELP,
  CP_MISMATCH_WARNING,
  CP_PROTECT_HELP,
  CP_PROTECT_TITLE,
  CP_REQUIRED_BEFORE,
  CP_SECTION_TITLE,
  CP_SETUP_TOKEN_HELP,
  CP_VAULT_MISSING
} from './credentialProtectionCopy.mjs';

export {
  CP_BOUND_HELP,
  CP_CHANGE_HELP,
  CP_MISMATCH_WARNING,
  CP_PROTECT_HELP,
  CP_PROTECT_TITLE,
  CP_REQUIRED_BEFORE,
  CP_SECTION_TITLE,
  CP_SETUP_TOKEN_HELP,
  CP_VAULT_MISSING
} from './credentialProtectionCopy.mjs';

/**
 * @param {object} props
 * @param {string} props.vaultPassword — Step 1 aap.vault_password (reused; not a second secret)
 * @param {boolean} [props.vaultEditedSinceBind]
 * @param {(next: boolean) => void} [props.onVaultEditedSinceBindChange]
 * @param {string} [props.mutedTextColor]
 * @param {string} [props.borderColor]
 * @param {typeof fetch} [props.fetchImpl]
 * @param {(status: object) => void} [props.onStatusChange] — notify parent (readiness / console)
 */
export function CredentialProtectionPanel({
  vaultPassword = '',
  vaultEditedSinceBind = false,
  onVaultEditedSinceBindChange,
  mutedTextColor = '#6a6e73',
  borderColor = '#d2d2d2',
  fetchImpl = globalThis.fetch.bind(globalThis),
  onStatusChange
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

  const publishStatus = useCallback((next) => {
    setStatus(next);
    if (typeof onStatusChange === 'function') onStatusChange(next);
  }, [onStatusChange]);

  const refresh = useCallback(async () => {
    try {
      const res = await fetchImpl('/api/credential-protection/status', {
        credentials: 'same-origin',
        headers: { Accept: 'application/json' }
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body.ok === false) {
        const failState = body.state
          || (body.code === 'credential-protection-storage-unavailable'
            ? 'storage-unavailable'
            : null)
          || (body.code === 'credential-protection-corrupt' ? 'corrupt' : null)
          || 'storage-unavailable';
        publishStatus({
          loading: false,
          state: failState,
          bound: false,
          boundAt: null,
          error: body.error || 'Credential protection status is unavailable.'
        });
        return;
      }
      publishStatus({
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
      publishStatus({
        loading: false,
        state: 'storage-unavailable',
        bound: false,
        boundAt: null,
        error: 'Credential protection status could not be loaded.'
      });
    }
  }, [fetchImpl, onVaultEditedSinceBindChange, publishStatus]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  async function activate() {
    setActionError('');
    setActionOk('');
    const password = String(vaultPassword || '');
    if (!password.trim()) {
      setActionError(CP_VAULT_MISSING);
      return;
    }
    if (!String(setupToken || '').trim()) {
      setActionError('Paste the infrastructure-issued setup token.');
      return;
    }
    if (password !== String(confirmPassword || '')) {
      setActionError('Password and confirmation do not match.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetchImpl('/api/credential-protection/bind', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          setupToken: String(setupToken).trim(),
          password,
          confirmPassword: String(confirmPassword)
        })
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body.ok === false) {
        setActionError(body.error || 'Activation failed.');
        return;
      }
      setSetupToken('');
      setConfirmPassword('');
      setActionOk('Credential protection is active for this Preflight instance.');
      if (onVaultEditedSinceBindChange) onVaultEditedSinceBindChange(false);
      await refresh();
    } catch {
      setActionError('Activation request failed.');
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
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          currentPassword,
          newPassword,
          confirmNewPassword: confirmNew
        })
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body.ok === false) {
        setActionError(body.error || 'Password change failed.');
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNew('');
      setChangeOpen(false);
      setActionOk('Protection password updated.');
      if (onVaultEditedSinceBindChange) onVaultEditedSinceBindChange(false);
      await refresh();
    } catch {
      setActionError('Password change request failed.');
    } finally {
      setBusy(false);
    }
  }

  const panelStyle = {
    marginTop: 0,
    padding: 0,
    border: 'none',
    background: 'transparent'
  };

  const sectionStyle = {
    marginBottom: 16,
    padding: '14px 16px',
    border: `1px solid ${borderColor}`,
    borderRadius: 8,
    background: 'transparent'
  };

  const badge = (label, tone) => (
    <span style={{
      fontSize: 12,
      fontWeight: 600,
      color: tone,
      border: `1px solid ${tone}`,
      borderRadius: 4,
      padding: '0 6px'
    }}
    >
      {label}
    </span>
  );

  function sectionShell(body) {
    return (
      <div
        style={sectionStyle}
        data-testid="credential-protection-panel"
        data-cp-state={status.state}
        aria-labelledby="ado-install-security-title"
      >
        <div id="ado-install-security-title" style={{ fontWeight: 700, marginBottom: 8 }}>
          {CP_SECTION_TITLE}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontWeight: 600 }}>{CP_PROTECT_TITLE}</span>
          {badge('Required', '#c9190b')}
        </div>
        <p style={{ color: mutedTextColor, fontSize: 13, margin: '8px 0' }}>{CP_PROTECT_HELP}</p>
        <div style={{ fontSize: 13, marginBottom: 8 }}>
          <span style={{ color: mutedTextColor }}>Use existing Vault password</span>
          <span style={{ marginLeft: 8, fontWeight: 600 }}>
            {String(vaultPassword || '').trim() ? 'Set in Step 1' : 'Missing — set in Step 1'}
          </span>
        </div>
        {body}
      </div>
    );
  }

  if (status.loading) {
    return sectionShell(
      <div style={panelStyle} aria-busy="true">
        <div style={{ fontSize: 13 }}>
          Protection status
          {' '}
          <span style={{ color: mutedTextColor }}>Checking…</span>
        </div>
      </div>
    );
  }

  if (status.state === 'corrupt' || status.state === 'storage-unavailable') {
    return sectionShell(
      <div style={panelStyle} role="alert">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
          <span style={{ fontSize: 13 }}>Protection status</span>
          {badge(status.state === 'storage-unavailable' ? 'Unavailable' : 'Corrupted', '#c9190b')}
        </div>
        <div style={{ color: '#c9190b', fontSize: 13 }}>
          {status.error || (status.state === 'storage-unavailable'
            ? 'Credential protection storage is unavailable. Check PREFLIGHT_AUTH_DIR mount permissions.'
            : 'Store corrupted. Repair via infrastructure access (credential-protection-reset).')}
        </div>
      </div>
    );
  }

  if (status.bound) {
    return sectionShell(
      <div style={panelStyle}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
          <span style={{ fontSize: 13 }}>Protection status</span>
          {badge('Active', '#3e8635')}
        </div>
        <p style={{ color: mutedTextColor, fontSize: 13, margin: '0 0 8px' }}>{CP_BOUND_HELP}</p>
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

  // Unbound — Not configured (required; no disable override)
  return sectionShell(
    <div style={panelStyle}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <span style={{ fontSize: 13 }}>Protection status</span>
        {badge('Not configured', '#6a6e73')}
      </div>
      <p style={{ color: mutedTextColor, fontSize: 13, margin: '0 0 8px' }}>
        Configure credential protection.
        {' '}
        {CP_REQUIRED_BEFORE}
        {' '}
        Planning and configuration remain available until you generate installation media.
      </p>
      <FormGroup label="One-time setup token" isRequired>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <TextInput
            type={showSetupToken ? 'text' : 'password'}
            value={setupToken}
            onChange={(_, v) => setSetupToken(v)}
            placeholder="Enter infrastructure-issued setup token"
            autoComplete="off"
            data-testid="cp-setup-token"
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
            placeholder="Re-enter the Step 1 Vault password"
            autoComplete="new-password"
            data-testid="cp-confirm-vault"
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
        <Button
          variant="primary"
          isDisabled={busy}
          onClick={activate}
          data-testid="cp-configure-protection"
        >
          Configure credential protection
        </Button>
      </div>
    </div>
  );
}

export default CredentialProtectionPanel;
