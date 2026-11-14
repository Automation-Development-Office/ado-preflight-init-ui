/**
 * Operation-aware Bootstrap button / review labels.
 * Label only — does not change which handler runs.
 */

import { resolveBootstrapExecutionOwnership } from './bootstrapExecutionOwnership.mjs';

/**
 * @returns {{
 *   operationId: string,
 *   operationTitle: string,
 *   bootstrapButtonLabel: string,
 *   bootstrapAgainLabel: string,
 *   executable: boolean,
 *   ownership: object
 * }}
 */
export function resolveBootstrapOperationLabels({
  data = {},
  preferredOperation = null
} = {}) {
  const ownership = resolveBootstrapExecutionOwnership({
    data,
    preferredOperation
  });

  return {
    operationId: ownership.operationId,
    operationTitle: ownership.operationLabel,
    bootstrapButtonLabel: ownership.bootstrapButtonLabel,
    bootstrapAgainLabel: ownership.executable
      ? `${ownership.bootstrapButtonLabel} again`
      : ownership.bootstrapButtonLabel,
    executable: ownership.executable,
    ownership
  };
}
