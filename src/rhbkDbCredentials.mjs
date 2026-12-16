/**
 * Shared RHBK PostgreSQL credential contract for readiness, Review, form UX,
 * and bootstrap payload shape. Mirrors install_rhbk Quay-style resolution:
 * blank db_password → automatically managed (reuse Secret or generate once).
 * Custom Advanced password is optional and never defaults to the admin password.
 */

import { hasConfiguredSecret } from './preflightSecrets.mjs';
import {
  rhbkShowsInstall,
  rhbkShowsStandalone,
  rhbkShowsExistingConnection
} from './rhbkClients.mjs';

function rhbkCfg(data) {
  return data?.component_config?.rhbk || {};
}

function rhbkOpts(data) {
  return Array.isArray(data?.component_options?.rhbk)
    ? data.component_options.rhbk
    : [];
}

/** True when this run deploys Keycloak (OpenShift install or standalone). */
export function rhbkIsInstalling(data = {}) {
  const opts = rhbkOpts(data);
  return rhbkShowsInstall(opts) || rhbkShowsStandalone(opts);
}

/**
 * Effective database credential mode for Review / readiness messaging.
 * @returns {{ mode: 'auto'|'custom'|'n/a', reviewLabel: string, hasCustomPassword: boolean, dbUser: string }}
 */
export function rhbkDbCredentialStatus(data = {}) {
  const cfg = rhbkCfg(data);
  const installing = rhbkIsInstalling(data);
  const hasCustom = hasConfiguredSecret(cfg.db_password);
  const dbUser = String(cfg.db_user || cfg.rhbk_db_user || 'keycloak').trim() || 'keycloak';

  if (!installing) {
    return {
      mode: 'n/a',
      reviewLabel: 'Not required (configuration only)',
      hasCustomPassword: false,
      dbUser
    };
  }
  if (hasCustom) {
    return {
      mode: 'custom',
      reviewLabel: 'Custom (set)',
      hasCustomPassword: true,
      dbUser
    };
  }
  return {
    mode: 'auto',
    reviewLabel: 'Automatically managed',
    hasCustomPassword: false,
    dbUser
  };
}

/**
 * Guided install requires the Keycloak admin password only.
 * Database password is never required here — blank means auto-managed.
 */
export function rhbkInstallRequiresAdminPassword(data = {}) {
  return rhbkIsInstalling(data) || rhbkShowsExistingConnection(rhbkOpts(data));
}

/**
 * Review summary fragment for RHBK DB credentials (never plaintext).
 */
export function rhbkDbPasswordReviewSummary(data = {}) {
  const status = rhbkDbCredentialStatus(data);
  if (status.mode === 'n/a') return null;
  return `db_password: ${status.reviewLabel}`;
}

/**
 * Normalize form defaults for the RHBK DB contract (idempotent).
 */
export function ensureRhbkDbCredentialDefaults(rhbk = {}) {
  const out = rhbk && typeof rhbk === 'object' ? rhbk : {};
  if (out.db_password === undefined) out.db_password = '';
  if (out.db_user === undefined || out.db_user === null || out.db_user === '') {
    out.db_user = 'keycloak';
  }
  if (out.postgres_storage_size === undefined) out.postgres_storage_size = '';
  return out;
}
