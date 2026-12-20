import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
import {
  EXECUTION_MODE_ACK,
  acknowledgeExecutionModeFromBootstrap,
  applyExecutionModeAckResponse,
  beginExecutionModeAck,
  executionModeAckBlockReason,
  executionModeAuthorizationCurrent,
  idleExecutionModeAck,
  nextExecutionModeNotifySeq
} from '../src/executionModeAck.mjs';

test('notify sequence stays ahead of an earlier page load after refresh', () => {
  const first = nextExecutionModeNotifySeq(0, 1000);
  const second = nextExecutionModeNotifySeq(first, 1000);
  const afterRefresh = nextExecutionModeNotifySeq(0, 2000);
  assert.equal(first, 1000);
  assert.equal(second, 1001);
  assert.ok(afterRefresh > second);
});

test('successful mode acknowledgement makes the selected mode current', () => {
  const pending = beginExecutionModeAck(idleExecutionModeAck(), true);
  assert.equal(pending.status, EXECUTION_MODE_ACK.pending);
  assert.equal(executionModeAuthorizationCurrent(pending, true), false);
  const acked = applyExecutionModeAckResponse({
    requestSeq: 1,
    latestSeq: 1,
    selectedAapEnabled: true,
    responseOk: true,
    responseAapEnabled: true
  });
  assert.equal(acked.status, EXECUTION_MODE_ACK.acked);
  assert.equal(executionModeAuthorizationCurrent(acked, true), true);
  assert.equal(executionModeAckBlockReason(acked, true), null);
});

test('failed notification keeps the selected mode unconfirmed and blocks authorization', () => {
  const failed = applyExecutionModeAckResponse({
    requestSeq: 2,
    latestSeq: 2,
    selectedAapEnabled: true,
    responseOk: false,
    error: 'Cannot change execution mode while Bootstrap admission or a run is in progress.'
  });
  assert.equal(failed.status, EXECUTION_MODE_ACK.failed);
  assert.equal(failed.selectedAapEnabled, true);
  assert.equal(executionModeAuthorizationCurrent(failed, true), false);
  assert.match(executionModeAckBlockReason(failed, true), /admission or a run is in progress/);
});

test('retry after failure can acknowledge the same selected mode', () => {
  const failed = applyExecutionModeAckResponse({
    requestSeq: 3,
    latestSeq: 3,
    selectedAapEnabled: false,
    responseOk: false,
    error: 'network'
  });
  const retry = beginExecutionModeAck(failed, false);
  assert.equal(retry.status, EXECUTION_MODE_ACK.pending);
  assert.equal(retry.selectedAapEnabled, false);
  const recovered = applyExecutionModeAckResponse({
    requestSeq: 4,
    latestSeq: 4,
    selectedAapEnabled: false,
    responseOk: true,
    responseAapEnabled: false
  });
  assert.equal(recovered.status, EXECUTION_MODE_ACK.acked);
  assert.equal(executionModeAuthorizationCurrent(recovered, false), true);
});

test('a delayed older response cannot restore the previous mode', () => {
  const first = applyExecutionModeAckResponse({
    requestSeq: 5,
    latestSeq: 6,
    selectedAapEnabled: true,
    responseOk: true,
    responseAapEnabled: true
  });
  assert.equal(first, null);
  const current = applyExecutionModeAckResponse({
    requestSeq: 6,
    latestSeq: 6,
    selectedAapEnabled: false,
    responseOk: true,
    responseAapEnabled: false
  });
  assert.equal(current.acknowledgedAapEnabled, false);
  assert.equal(executionModeAuthorizationCurrent(current, false), true);
  assert.equal(executionModeAuthorizationCurrent(current, true), false);
});

test('an accepted bootstrap can establish the selected mode after a failed notify', () => {
  const established = acknowledgeExecutionModeFromBootstrap({
    selectedAapEnabled: true,
    acceptedAapEnabled: true
  });
  assert.equal(established.status, EXECUTION_MODE_ACK.acked);
  assert.equal(executionModeAuthorizationCurrent(established, true), true);
});

test('App.jsx waits for mode acknowledgement and ignores stale notify responses', () => {
  const app = fs.readFileSync(path.join(root, '../src/App.jsx'), 'utf8');
  assert.match(app, /notifyExecutionMode/);
  assert.match(app, /execution-mode-ack-retry/);
  assert.match(app, /seq: requestSeq/);
  assert.match(app, /executionModeAckBlockReason/);
  assert.match(app, /markExecutionModeFromAcceptedBootstrap/);
});

test('historical bootstrap mode is not current authorization for a later selection', () => {
  const historical = acknowledgeExecutionModeFromBootstrap({
    selectedAapEnabled: true,
    acceptedAapEnabled: false
  });
  assert.equal(historical.status, EXECUTION_MODE_ACK.failed);
  assert.equal(executionModeAuthorizationCurrent(historical, true), false);
});
