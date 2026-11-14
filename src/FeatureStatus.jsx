import React from 'react';
import { Button, Label } from '@patternfly/react-core';
import { featureStatusHint, featureStatusLabelColor, resolveFeatureStatus } from './featureStatus.mjs';

export { FEATURE_STATUS, featureStatusHint } from './featureStatus.mjs';

// Small status badge. The reason is exposed as a tooltip (title) for non-available features.
export function FeatureStatusBadge({ status = 'available', reason, style }) {
  const resolved = resolveFeatureStatus(status);
  const hint = featureStatusHint(resolved, reason);
  return (
    <Label
      isCompact
      color={featureStatusLabelColor(resolved)}
      title={hint || undefined}
      data-testid={`feature-status-${resolved.id}`}
      style={style}
    >
      {resolved.label}
    </Label>
  );
}

// Disabled action with the status hint exposed as title + aria-description.
// A wrapper span carries the title because disabled buttons swallow hover events.
export function DisabledAction({ status = 'under_construction', reason, children, variant = 'secondary', size, style, ...rest }) {
  const hint = featureStatusHint(status, reason);
  return (
    <span title={hint || undefined} style={{ display: 'inline-block', ...style }}>
      <Button
        variant={variant}
        size={size}
        isAriaDisabled
        aria-disabled="true"
        aria-description={hint || undefined}
        onClick={(e) => e.preventDefault()}
        {...rest}
      >
        {children}
      </Button>
    </span>
  );
}
