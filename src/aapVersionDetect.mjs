/**
 * AAP product version helpers: configured value, Contoller ping detection, mismatch.
 *
 * Contoller /api/controller/v2/ping/ returns a Contoller/AWX version string
 * (for example "4.7.0"). Map that to the AAP product compact code used in
 * preflight JSON (`aap.version`: "24" | "25" | "26" | "27").
 *
 * Never silently rewrite an imported configured version — callers warn and
 * let the operator adopt the detected value.
 */

export const AAP_VERSION_OPTIONS = Object.freeze([
  { value: '24', label: '2.4' },
  { value: '25', label: '2.5' },
  { value: '26', label: '2.6' },
  { value: '27', label: '2.7' }
]);

const AAP_VERSION_DOTTED = Object.fromEntries(
  AAP_VERSION_OPTIONS.map((option) => [option.value, option.label])
);

/** Contoller major.minor → AAP compact product code (best-effort). */
const CONTROLLER_MINOR_TO_AAP = Object.freeze({
  4: '24',
  5: '25',
  6: '26',
  7: '27'
});

export function aapDottedVersion(raw, fallback = '2.7') {
  const value = String(raw || '').trim();
  if (AAP_VERSION_DOTTED[value]) return AAP_VERSION_DOTTED[value];
  if (Object.values(AAP_VERSION_DOTTED).includes(value)) return value;
  return fallback;
}

export function aapCompactVersion(raw, fallback = '27') {
  const value = String(raw || '').trim();
  if (AAP_VERSION_OPTIONS.some((option) => option.value === value)) return value;
  const dotted = aapDottedVersion(value, AAP_VERSION_DOTTED[fallback] || '2.7');
  const match = AAP_VERSION_OPTIONS.find((option) => option.label === dotted);
  return match ? match.value : fallback;
}

/**
 * Map Contoller/AWX version string (e.g. "4.7.2") to AAP compact code.
 * Returns null when the version cannot be mapped confidently.
 */
export function mapControllerVersionToAapCompact(controllerVersion = '') {
  const text = String(controllerVersion || '').trim();
  if (!text) return null;
  const match = text.match(/^(\d+)\.(\d+)/);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  if (major === 4 && CONTROLLER_MINOR_TO_AAP[minor]) {
    return CONTROLLER_MINOR_TO_AAP[minor];
  }
  // Some deployments report product-style "2.7.x" in ping.
  if (major === 2 && [4, 5, 6, 7].includes(minor)) {
    return String(20 + minor);
  }
  return null;
}

/**
 * Extract a detectable AAP compact version from a Contoller ping JSON body.
 */
export function detectAapVersionFromPing(ping = {}) {
  if (!ping || typeof ping !== 'object') {
    return { detected: null, source: '', controllerVersion: '' };
  }
  const candidates = [
    ping.version,
    ping.controller_version,
    ping.tower_version,
    ping?.instance_groups?.[0]?.version
  ].filter(Boolean);
  for (const candidate of candidates) {
    const compact = mapControllerVersionToAapCompact(candidate);
    if (compact) {
      return {
        detected: compact,
        source: 'ping',
        controllerVersion: String(candidate)
      };
    }
  }
  return {
    detected: null,
    source: '',
    controllerVersion: String(candidates[0] || '')
  };
}

/**
 * Compare configured vs detected AAP versions.
 * @returns {{ mismatch: boolean, configured: string, detected: string|null, message: string }}
 */
export function aapVersionMismatch(configuredRaw, detectedCompact) {
  const configured = aapCompactVersion(configuredRaw, '');
  const detected = detectedCompact
    ? aapCompactVersion(detectedCompact, '')
    : null;
  if (!detected) {
    return {
      mismatch: false,
      configured: configured || '',
      detected: null,
      message: ''
    };
  }
  if (!configured) {
    return {
      mismatch: true,
      configured: '',
      detected,
      message: `Detected AAP ${aapDottedVersion(detected)} from Contoller. Select that version or keep your configured value.`
    };
  }
  if (configured === detected) {
    return {
      mismatch: false,
      configured,
      detected,
      message: `Detected AAP ${aapDottedVersion(detected)} matches the configured version.`
    };
  }
  return {
    mismatch: true,
    configured,
    detected,
    message:
      `Configured AAP ${aapDottedVersion(configured)} does not match detected `
      + `AAP ${aapDottedVersion(detected)} (Contoller reported a different product generation). `
      + 'Adopt the detected version or confirm the configured value is intentional.'
  };
}
