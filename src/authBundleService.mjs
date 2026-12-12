/**
 * C3/C4 — authorize encrypted auth bundles and confirmed credential removal.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  AUTH_BUNDLE_LIBRARY,
  AUTH_BUNDLE_MAX_FILE_BYTES,
  buildAuthBundleReadme,
  buildEncryptedAuthBundle,
  sanitizeAuthBundleFileName
} from './authBundle.mjs';

const PUBLIC = Object.freeze({
  'credential-protection-required':
    'Configure credential protection under Installation Security in the Install OpenShift Quick Action before downloading authentication credentials.',
  'credential-protection-corrupt':
    'Credential protection is unavailable because its store is corrupted.',
  unbound: 'Credential protection is not active.',
  'invalid-password': 'The password is incorrect.',
  'rate-limited': 'Too many attempts. Try again later.',
  'insecure-transport': 'Secure transport is required for this download.',
  'origin-rejected': 'Request origin was rejected.',
  'historical-not-adopted':
    'This installation predates credential protection. An infrastructure administrator must run '
    + 'credential-protection-adopt <installationId> before download is allowed.',
  'installation-not-found': 'Installation was not found.',
  'auth-artifacts-missing': 'Authentication files are not available for this installation.',
  'auth-artifacts-removed':
    'Authentication files were removed from Preflight. Use your saved encrypted bundle.',
  'auth-artifact-unsafe': 'Authentication files could not be read safely.',
  'auth-artifact-too-large': 'Authentication files exceed the allowed size.',
  'monitor-active':
    'Monitoring is still active. Stop monitoring or wait for completion before continuing.',
  'verify-running':
    'Verification is still running. Wait for it to finish before continuing.',
  'install-active':
    'Installation is still active. Wait for it to finish before removing credentials.',
  'archive-failed': 'The encrypted archive could not be generated.',
  'confirmation-required':
    'Confirm that you saved and decrypted the archive, then authorize removal with your Vault password.',
  'auth-bundle-not-delivered':
    'Download the encrypted authentication bundle before removing retained credentials.',
  'cleanup-in-progress': 'Credential cleanup is already in progress for this installation.',
  'partial-deletion':
    'Some authentication files could not be removed. Retry removal after checking filesystem permissions.',
  'cleanup-failed': 'Credential cleanup failed. Retry the removal.',
  'metadata-write-failed':
    'Credentials were removed but lifecycle metadata could not be saved. Refresh status and retry if needed.',
  'cleanup-busy': 'Another credential operation is in progress for this installation.'
});

export function publicAuthBundleError(code) {
  return PUBLIC[code] || 'Authentication bundle request failed.';
}

function audit(emit, event, fields = {}) {
  if (typeof emit !== 'function') return;
  try {
    emit({
      type: 'credential-protection',
      event,
      at: new Date().toISOString(),
      ...fields
    });
  } catch {
    /* never throw from audit */
  }
}

export function createAuthBundleService({
  credentialProtectionService,
  installIsoService,
  eventFn = null
} = {}) {
  if (!credentialProtectionService || !installIsoService) {
    throw new Error('authBundleService requires credentialProtectionService and installIsoService');
  }

  async function readAuthFile(installationId, kind) {
    const opened = await installIsoService.openSecureArtifact(installationId, kind);
    if (!opened?.ok) {
      return {
        ok: false,
        code: opened?.code === 'installation-not-found'
          ? 'installation-not-found'
          : opened?.code === 'auth-artifacts-removed'
            ? 'auth-artifacts-removed'
            : 'auth-artifacts-missing'
      };
    }
    if (opened.bytes > AUTH_BUNDLE_MAX_FILE_BYTES) {
      return { ok: false, code: 'auth-artifact-too-large' };
    }
    if (path.basename(opened.filePath) !== kind) {
      return { ok: false, code: 'auth-artifact-unsafe' };
    }
    try {
      const buf = await fsp.readFile(opened.filePath);
      return { ok: true, buffer: buf, bytes: buf.length };
    } catch {
      return { ok: false, code: 'auth-artifacts-missing' };
    }
  }

  async function authorizeInstallation(req, { installationId, password, action }) {
    const id = String(installationId || '').trim();
    const emit = eventFn;

    const bound = await credentialProtectionService.requireBoundForCredentialProducingInstall();
    if (!bound.ok) {
      audit(emit, `${action}-denied`, { installationId: id, reason: bound.code });
      return { ok: false, code: bound.code };
    }

    const verified = await credentialProtectionService.verify(req, password);
    if (!verified.ok) {
      audit(emit, `${action}-denied`, { installationId: id, reason: verified.code });
      return { ok: false, code: verified.code, retryAfterSec: verified.retryAfterSec };
    }

    const status = await installIsoService.getStatus(id);
    if (!status?.ok) {
      audit(emit, `${action}-denied`, { installationId: id, reason: 'installation-not-found' });
      return { ok: false, code: 'installation-not-found' };
    }

    const authz = await credentialProtectionService.installationCredentialAuthorization({
      installationId: id,
      createdAt: status.createdAt
    });
    if (!authz.ok || !authz.authorized) {
      audit(emit, `${action}-denied`, {
        installationId: id,
        reason: authz.code || 'historical-not-adopted'
      });
      return { ok: false, code: authz.code || 'historical-not-adopted' };
    }

    return {
      ok: true,
      id,
      status,
      verifiedPassword: verified.verifiedPassword,
      authorization: authz.reason || 'authorized'
    };
  }

  async function createBundle(req, { installationId, password }) {
    const emit = eventFn;
    const gate = await authorizeInstallation(req, {
      installationId,
      password,
      action: 'auth-bundle'
    });
    if (!gate.ok) return gate;
    const { id, status } = gate;

    if (status.credentialsRemoved === true || status.clusterAccess?.credentialsRemoved === true) {
      audit(emit, 'auth-bundle-denied', { installationId: id, reason: 'auth-artifacts-removed' });
      return { ok: false, code: 'auth-artifacts-removed' };
    }
    if (status.clusterAccess?.cleanupStatus === 'in_progress') {
      audit(emit, 'auth-bundle-denied', { installationId: id, reason: 'cleanup-in-progress' });
      return { ok: false, code: 'cleanup-in-progress' };
    }
    if (status.monitor?.active) {
      audit(emit, 'auth-bundle-denied', { installationId: id, reason: 'monitor-active' });
      return { ok: false, code: 'monitor-active' };
    }
    if (status.verification?.status === 'running') {
      audit(emit, 'auth-bundle-denied', { installationId: id, reason: 'verify-running' });
      return { ok: false, code: 'verify-running' };
    }

    return installIsoService.withAuthCredentialLock(id, async () => {
      // Re-check under lock (removal may have started).
      const lockedStatus = await installIsoService.getStatus(id);
      if (!lockedStatus?.ok) return { ok: false, code: 'installation-not-found' };
      if (lockedStatus.credentialsRemoved || lockedStatus.clusterAccess?.credentialsRemoved) {
        return { ok: false, code: 'auth-artifacts-removed' };
      }
      if (lockedStatus.clusterAccess?.cleanupStatus === 'in_progress') {
        return { ok: false, code: 'cleanup-in-progress' };
      }

      audit(emit, 'auth-bundle-authorized', {
        installationId: id,
        authorization: gate.authorization
      });

      const kube = await readAuthFile(id, 'kubeconfig');
      if (!kube.ok) {
        audit(emit, 'auth-bundle-denied', { installationId: id, reason: kube.code });
        return kube;
      }
      const admin = await readAuthFile(id, 'kubeadmin-password');
      if (!admin.ok) {
        audit(emit, 'auth-bundle-denied', { installationId: id, reason: admin.code });
        return admin;
      }

      const consoleUrl = lockedStatus.verification?.summary?.consoleUrl
        || lockedStatus.summary?.consoleUrl
        || '';
      const readme = buildAuthBundleReadme({
        clusterName: lockedStatus.clusterName,
        consoleUrl
      });

      let zipBuffer;
      try {
        audit(emit, 'auth-bundle-encrypt-start', { installationId: id });
        zipBuffer = await buildEncryptedAuthBundle({
          password: gate.verifiedPassword,
          kubeconfig: kube.buffer,
          kubeadminPassword: admin.buffer,
          readme
        });
      } catch (err) {
        audit(emit, 'auth-bundle-encrypt-failed', {
          installationId: id,
          reason: err?.code || 'archive-failed'
        });
        return { ok: false, code: err?.code || 'archive-failed' };
      }

      const fileName = sanitizeAuthBundleFileName(lockedStatus.clusterName);
      audit(emit, 'auth-bundle-ready', {
        installationId: id,
        bytes: zipBuffer.length,
        fileName,
        library: AUTH_BUNDLE_LIBRARY.name,
        note: 'archive-bytes-ready-for-http-response'
      });

      return {
        ok: true,
        zipBuffer,
        fileName,
        bytes: zipBuffer.length,
        installationId: id,
        clusterName: lockedStatus.clusterName,
        library: AUTH_BUNDLE_LIBRARY
      };
    });
  }

  /**
   * Confirmed removal after authorized encrypted bundle delivery.
   * Operator acknowledgment that the archive was decrypted is required; the server
   * cannot independently prove successful decryption.
   */
  async function removeBundle(req, {
    installationId,
    password,
    confirmed = false,
    acknowledged = false
  }) {
    const emit = eventFn;
    const gate = await authorizeInstallation(req, {
      installationId,
      password,
      action: 'auth-bundle-remove'
    });
    if (!gate.ok) return gate;
    const { id, status } = gate;

    if (status.monitor?.active) {
      audit(emit, 'auth-bundle-remove-denied', { installationId: id, reason: 'monitor-active' });
      return { ok: false, code: 'monitor-active' };
    }
    if (status.verification?.status === 'running') {
      audit(emit, 'auth-bundle-remove-denied', { installationId: id, reason: 'verify-running' });
      return { ok: false, code: 'verify-running' };
    }
    if (status.state === 'generating' || status.state === 'running') {
      audit(emit, 'auth-bundle-remove-denied', { installationId: id, reason: 'install-active' });
      return { ok: false, code: 'install-active' };
    }
    if (!status.clusterAccess?.authBundleDelivered
      && !status.credentialLifecycle?.authBundleAuthorizedDeliveryAt) {
      audit(emit, 'auth-bundle-remove-denied', {
        installationId: id,
        reason: 'auth-bundle-not-delivered'
      });
      return { ok: false, code: 'auth-bundle-not-delivered' };
    }
    if (!confirmed || !acknowledged) {
      audit(emit, 'auth-bundle-remove-denied', {
        installationId: id,
        reason: 'confirmation-required'
      });
      return { ok: false, code: 'confirmation-required' };
    }

    audit(emit, 'auth-bundle-remove-authorized', {
      installationId: id,
      authorization: gate.authorization
    });

    const result = await installIsoService.removeAuthCredentials(id, {
      confirmed: true,
      acknowledged: true
    });
    if (!result?.ok) {
      audit(emit, 'auth-bundle-remove-failed', {
        installationId: id,
        reason: result?.code || 'cleanup-failed'
      });
      return {
        ok: false,
        code: result?.code || 'cleanup-failed',
        removedPaths: result?.removedPaths,
        reportedExtraCredentialArtifacts: result?.reportedExtraCredentialArtifacts
      };
    }

    audit(emit, 'auth-bundle-remove-complete', {
      installationId: id,
      alreadyRemoved: Boolean(result.alreadyRemoved)
    });
    return {
      ok: true,
      installationId: id,
      alreadyRemoved: Boolean(result.alreadyRemoved),
      credentialsRemoved: true,
      removedPaths: result.removedPaths || [],
      reportedExtraCredentialArtifacts: result.reportedExtraCredentialArtifacts || [],
      credentialLifecycle: result.credentialLifecycle || null,
      // Explicit: decryption success is operator-acknowledged, not server-proven.
      operatorAcknowledgedDecryption: true
    };
  }

  return {
    createBundle,
    removeBundle,
    publicError: publicAuthBundleError
  };
}
