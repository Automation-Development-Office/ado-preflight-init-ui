/**
 * Credential-protection HTTP API (C2).
 * No sessions. Sensitive mutations require CP transport + Origin rules.
 */
import express from 'express';
import { publicCredentialProtectionError } from './credentialProtectionService.mjs';

function sendError(res, status, code) {
  res.status(status).json({
    ok: false,
    code,
    error: publicCredentialProtectionError(code)
  });
}

export function createCredentialProtectionRouter(cpService) {
  const router = express.Router();

  router.get('/status', async (_req, res) => {
    try {
      const result = await cpService.status();
      res.setHeader('Cache-Control', 'no-store');
      if (
        result.code === 'credential-protection-corrupt'
        || result.code === 'credential-protection-storage-unavailable'
      ) {
        res.status(503).json({
          ok: false,
          code: result.code,
          error: publicCredentialProtectionError(result.code),
          state: result.state || (result.code === 'credential-protection-storage-unavailable'
            ? 'storage-unavailable'
            : 'corrupt'),
          bound: false,
          setupAvailable: false,
          passwordChangeAvailable: false
        });
        return;
      }
      res.json({
        ok: true,
        state: result.state,
        bound: result.bound,
        boundAt: result.boundAt || null,
        passwordChangedAt: result.passwordChangedAt || null,
        setupAvailable: result.setupAvailable,
        passwordChangeAvailable: result.passwordChangeAvailable
      });
    } catch {
      // Unexpected throw — do not assume corruption (may be storage/permission).
      sendError(res, 503, 'credential-protection-storage-unavailable');
    }
  });

  router.post('/bind', async (req, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const result = await cpService.bind(req, {
        setupToken: body.setupToken ?? body.setup_token,
        password: body.password,
        confirmPassword: body.confirmPassword ?? body.confirm_password
      });
      res.setHeader('Cache-Control', 'no-store');
      if (!result.ok) {
        const status = result.code === 'rate-limited'
          ? 429
          : result.code === 'insecure-transport' || result.code === 'origin-rejected'
            ? 403
            : result.code === 'already-bound'
              ? 409
              : 400;
        if (result.code === 'rate-limited' && result.retryAfterSec) {
          res.setHeader('Retry-After', String(result.retryAfterSec));
        }
        sendError(res, status, result.code);
        return;
      }
      res.status(200).json({
        ok: true,
        state: 'bound',
        boundAt: result.boundAt
      });
    } catch {
      sendError(res, 503, 'credential-protection-corrupt');
    }
  });

  router.post('/change-password', async (req, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const result = await cpService.changePassword(req, {
        currentPassword: body.currentPassword ?? body.current_password,
        newPassword: body.newPassword ?? body.new_password,
        confirmNewPassword: body.confirmNewPassword ?? body.confirm_new_password
      });
      res.setHeader('Cache-Control', 'no-store');
      if (!result.ok) {
        const status = result.code === 'rate-limited'
          ? 429
          : result.code === 'insecure-transport' || result.code === 'origin-rejected'
            ? 403
            : result.code === 'invalid-password'
              ? 401
              : 400;
        if (result.code === 'rate-limited' && result.retryAfterSec) {
          res.setHeader('Retry-After', String(result.retryAfterSec));
        }
        sendError(res, status, result.code);
        return;
      }
      res.json({
        ok: true,
        passwordChangedAt: result.passwordChangedAt
      });
    } catch {
      sendError(res, 503, 'credential-protection-corrupt');
    }
  });

  /**
   * Readiness probe for UI (no secrets). Same gate as server-side install generate.
   */
  router.get('/install-readiness', async (_req, res) => {
    try {
      const result = await cpService.requireBoundForCredentialProducingInstall();
      res.setHeader('Cache-Control', 'no-store');
      if (!result.ok) {
        res.status(result.code === 'credential-protection-corrupt' ? 503 : 409).json({
          ok: false,
          code: result.code,
          error: result.message || publicCredentialProtectionError(result.code),
          ready: false
        });
        return;
      }
      res.json({ ok: true, ready: true, boundAt: result.boundAt });
    } catch {
      sendError(res, 503, 'credential-protection-corrupt');
    }
  });

  return router;
}
