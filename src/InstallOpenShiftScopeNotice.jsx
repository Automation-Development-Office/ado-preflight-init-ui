import React from 'react';
import { Alert, Button } from '@patternfly/react-core';

/**
 * Shown by Step 5 and Step 6 when Install OpenShift is the operation and Components & Profiles
 * work is also saved. It says what this operation leaves out and offers an explicit way to run
 * full Bootstrap instead. It never changes a saved component and never starts anything.
 *
 * `scope` comes from describeInstallOpenShiftScope().
 */
export default function InstallOpenShiftScopeNotice({ scope, onSwitchToBootstrap, idPrefix = 'install-scope' }) {
  if (!scope || scope.applies !== true || scope.savedComponentsExcluded !== true) return null;
  return (
    <Alert
      isInline
      variant="info"
      title="Saved components are not included in this installation preparation"
      data-testid={`${idPrefix}-saved-components-notice`}
      style={{ marginTop: 12 }}
    >
      <p style={{ margin: '0 0 6px' }}>{scope.message}</p>
      {scope.labels.length > 0 && (
        <p style={{ margin: '0 0 6px', fontSize: 13 }} data-testid={`${idPrefix}-saved-components-list`}>
          Saved: {scope.labels.join(', ')}
        </p>
      )}
      <p style={{ margin: '0 0 8px' }}>{scope.bootstrapNote}</p>
      {typeof onSwitchToBootstrap === 'function' && (
        <Button
          type="button"
          variant="secondary"
          onClick={onSwitchToBootstrap}
          data-testid={`${idPrefix}-switch-to-bootstrap`}
        >
          {scope.switchLabel}
        </Button>
      )}
    </Alert>
  );
}
