/**
 * P0-B — Accepted-run fingerprint must use the submitted wizard body (production
 * buildAcceptedRunSnapshot), not the prepared/normalized execution payload.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

import { acceptExecution } from '../src/executionAcceptance.mjs';
import { createReviewTokenService } from '../src/reviewToken.mjs';
import {
  buildAcceptedRunSnapshot,
  configurationFingerprintDigest
} from '../src/bootstrapRunState.mjs';
import { isBootstrapRunStaleForForm } from '../src/bootstrapConfigIdentity.mjs';
import { stripExecutionControlKeys } from '../src/executionAcceptance.mjs';
import { loadServerFunctions } from './helpers/serverFunctions.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixture = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'e2e/fixtures/focused-run.json'), 'utf8')
);

const serverFns = loadServerFunctions(['pruneInactiveComponentApps', 'normalizePreflightPayload']);
const normalizeSelection = (c) => serverFns.pruneInactiveComponentApps(c);
const normalizePayload = (c) => serverFns.normalizePreflightPayload(c);

describe('P0-B harness fingerprint matches production submitted semantics', () => {
  it('submitted digest equals production snapshot; prepared digest differs', () => {
    const tokens = createReviewTokenService({ ttlSeconds: 120 });
    const accepted = acceptExecution({
      body: { ...fixture },
      reviewTokens: tokens,
      normalizeSelection,
      normalizePayload,
      focusedExecutionEnabled: true,
      eligibleEndpoints: ['bootstrap']
    });
    assert.equal(accepted.ok, true);

    const submitted = stripExecutionControlKeys(fixture);
    const submittedDigest = configurationFingerprintDigest(submitted);
    const preparedDigest = configurationFingerprintDigest(accepted.payload);
    const production = buildAcceptedRunSnapshot({
      runId: 'proof',
      data: accepted.payload,
      submittedData: submitted
    });

    assert.notEqual(
      submittedDigest,
      preparedDigest,
      'fixture must exercise normalize-derived fingerprint fields'
    );
    assert.equal(production.fingerprintDigest, submittedDigest);
    assert.notEqual(production.fingerprintDigest, preparedDigest);
  });

  it('unchanged draft is not stale against the submitted digest (prepared would falsely detach)', () => {
    const tokens = createReviewTokenService({ ttlSeconds: 120 });
    const accepted = acceptExecution({
      body: { ...fixture },
      reviewTokens: tokens,
      normalizeSelection,
      normalizePayload,
      focusedExecutionEnabled: true,
      eligibleEndpoints: ['bootstrap']
    });
    assert.equal(accepted.ok, true);

    const submittedDigest = configurationFingerprintDigest(stripExecutionControlKeys(fixture));
    const preparedDigest = configurationFingerprintDigest(accepted.payload);

    assert.equal(
      isBootstrapRunStaleForForm({
        formData: fixture,
        runFingerprintDigest: submittedDigest
      }),
      false,
      'submitted digest keeps the completed run current for an unchanged draft'
    );
    assert.equal(
      isBootstrapRunStaleForForm({
        formData: fixture,
        runFingerprintDigest: preparedDigest
      }),
      true,
      'prepared digest incorrectly detaches the same unchanged draft'
    );
  });

  it('a real configuration edit still marks the run stale against the submitted digest', () => {
    const submittedDigest = configurationFingerprintDigest(stripExecutionControlKeys(fixture));
    const edited = structuredClone(fixture);
    edited.git = { ...(edited.git || {}), branch: 'changed-branch-for-stale-proof' };
    assert.equal(
      isBootstrapRunStaleForForm({
        formData: edited,
        runFingerprintDigest: submittedDigest
      }),
      true
    );
  });
});
