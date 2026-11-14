// Feature availability metadata (pure helpers, no React) so it can be unit tested with node --test.
// React components live in FeatureStatus.jsx.

export const FEATURE_STATUS = {
  available: { id: 'available', label: 'Available', tone: 'success' },
  under_construction: { id: 'under_construction', label: 'Under Construction', tone: 'warning' },
  planned: { id: 'planned', label: 'Planned', tone: 'muted' }
};

export const UNDER_CONSTRUCTION_DEFAULT_HINT = 'Under Construction — Ansible automation integration pending.';
export const PLANNED_DEFAULT_HINT = 'Planned — not yet available.';

export function resolveFeatureStatus(status) {
  const id = typeof status === 'string' ? status : status?.id;
  return FEATURE_STATUS[id] || FEATURE_STATUS.available;
}

// Short string for disabled actions. Empty for available features.
export function featureStatusHint(status, reason) {
  const resolved = resolveFeatureStatus(status);
  const custom = typeof reason === 'string' ? reason.trim() : '';
  if (resolved.id === 'available') return '';
  if (custom) return custom;
  return resolved.id === 'under_construction' ? UNDER_CONSTRUCTION_DEFAULT_HINT : PLANNED_DEFAULT_HINT;
}

// PatternFly Label color for a feature status tone.
export const FEATURE_TONE_LABEL_COLOR = { success: 'green', warning: 'orange', muted: 'grey' };

export function featureStatusLabelColor(status) {
  return FEATURE_TONE_LABEL_COLOR[resolveFeatureStatus(status).tone] || 'grey';
}
