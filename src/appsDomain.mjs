/**
 * OpenShift Apps Domain helpers. Pure: no React, no network.
 *
 * Why this module exists. The Apps Domain field used to rewrite what the user typed on every
 * keystroke (it stripped leading and trailing dots), so a dot typed between two labels was
 * discarded the moment it was typed and the cursor could never get past "apps.ocp-dev". The
 * field also showed "saved value, else the infrastructure-derived value", so it could not be
 * cleared, and the suggestion came from the infrastructure domain instead of the API URL the user
 * had just entered.
 *
 * Rules, in one place:
 *   - while typing, nothing is normalised except whitespace (never a dot);
 *   - the full value is cleaned and validated on blur and on save, never by blocking input;
 *   - a value the user chose is never replaced by a suggestion. A suggestion only follows the API
 *     URL while the field is empty or still equals the previous suggestion;
 *   - the payload contract is unchanged: `apps_domain_manual` means "non-empty and different from
 *     the infrastructure-derived value" (what server.js and the collection overlay already do).
 */

/** Hostname part of an API URL (`https://api.ocp-dev.dev.rhlab:6443/` -> `api.ocp-dev.dev.rhlab`). */
export function hostnameFromApiUrl(apiUrl) {
  let text = String(apiUrl ?? '').trim();
  if (!text) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`;
  try {
    return new URL(text).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/** `api.<cluster>.<base>` -> `apps.<cluster>.<base>`. Empty when the host does not follow `api.`. */
export function appsDomainFromApiUrl(apiUrl) {
  const host = hostnameFromApiUrl(apiUrl);
  const match = /^api\.(.+)$/.exec(host);
  if (!match) return '';
  const rest = match[1].replace(/^\.+|\.+$/g, '');
  // "https://api." while the user is still typing: nothing to suggest yet.
  if (!rest || !rest.includes('.')) return '';
  return `apps.${rest}`;
}

/** `prod.rhlab` -> `apps.prod.rhlab`. Same rule the server and the collection overlay use. */
export function appsDomainFromInfrastructure(domain) {
  const d = String(domain ?? '').trim().replace(/^\.+|\.+$/g, '');
  if (!d) return '';
  if (d.startsWith('apps.')) return d;
  return `apps.${d}`;
}

/**
 * The value to suggest. The API URL wins because it names the cluster the user is configuring.
 * The infrastructure domain is the fallback when the API URL gives nothing.
 *
 * @returns {{value: string, source: 'api-url'|'infrastructure'|''}}
 */
export function suggestAppsDomain({ apiHost, domain } = {}) {
  const fromApi = appsDomainFromApiUrl(apiHost);
  if (fromApi) return { value: fromApi, source: 'api-url' };
  const fromInfra = appsDomainFromInfrastructure(domain);
  if (fromInfra) return { value: fromInfra, source: 'infrastructure' };
  return { value: '', source: '' };
}

/** What typing is allowed to change: whitespace only. Dots, case and partial labels stay. */
export function typedAppsDomain(value) {
  return String(value ?? '').replace(/\s+/g, '');
}

/** The settled value, applied on blur and on save: no scheme, path or edge dots. Case is kept. */
export function cleanAppsDomain(value) {
  return String(value ?? '')
    .trim()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    .replace(/[/?#].*$/, '')
    .replace(/\s+/g, '')
    .replace(/^\.+|\.+$/g, '');
}

const LABEL = /^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;

/**
 * Validate the complete domain. Empty is valid (the suggestion fills it); this never runs per
 * keystroke. The message names the problem and the fix.
 *
 * @returns {{valid: boolean, message: string}}
 */
export function validateAppsDomain(value) {
  const text = cleanAppsDomain(value);
  if (!text) return { valid: true, message: '' };
  if (text.length > 253) return { valid: false, message: 'The apps domain is longer than 253 characters.' };
  const labels = text.split('.');
  if (labels.length < 2) {
    return { valid: false, message: 'Enter the full apps domain, for example apps.cluster.example.com.' };
  }
  const bad = labels.find((label) => !LABEL.test(label));
  if (bad !== undefined) {
    return {
      valid: false,
      message: bad === ''
        ? 'The apps domain has an empty part (two dots in a row).'
        : `"${bad}" is not a valid DNS label. Use letters, digits and hyphens, and do not start or end with a hyphen.`
    };
  }
  return { valid: true, message: '' };
}

/**
 * Where the current value stands against the suggestion:
 *   empty      nothing entered
 *   suggested  equals the suggestion (it follows the API URL)
 *   manual     the user's own value (never replaced by a suggestion)
 */
export function appsDomainState({ value, apiHost, domain } = {}) {
  const current = cleanAppsDomain(value);
  if (!current) return 'empty';
  const suggestion = suggestAppsDomain({ apiHost, domain }).value;
  return suggestion && current.toLowerCase() === suggestion.toLowerCase() ? 'suggested' : 'manual';
}

/**
 * The payload flag. Unchanged contract: manual = non-empty and different from the
 * infrastructure-derived value. With no infrastructure domain the server has nothing to derive,
 * so the value is kept either way.
 */
export function payloadManualFlag({ value, domain } = {}) {
  const current = cleanAppsDomain(value);
  const derived = appsDomainFromInfrastructure(domain);
  return Boolean(current) && Boolean(derived) && current !== derived;
}

/**
 * The value after the SUGGESTION changed (the API URL or the infrastructure domain was edited).
 * A suggestion follows its source; a value the user chose stays. `current` empty or equal to the
 * previous suggestion means "not chosen by the user".
 */
export function appsDomainFollowingSuggestion({ current, previous, next } = {}) {
  const typed = String(current ?? '');
  const settled = cleanAppsDomain(typed);
  const before = cleanAppsDomain(previous);
  const after = cleanAppsDomain(next);
  const followsSuggestion = !settled || (before && settled.toLowerCase() === before.toLowerCase());
  if (!followsSuggestion) return { value: typed, changed: false, followed: false };
  // No suggestion any more (for example the API URL is half typed and there is no infrastructure
  // domain): a suggestion that was never the user's own goes away with it.
  return { value: after, changed: after !== typed, followed: true };
}

/** The value after the API URL changed. See appsDomainFollowingSuggestion. */
export function appsDomainAfterApiChange({ current, previousApiHost, nextApiHost, domain } = {}) {
  return appsDomainFollowingSuggestion({
    current,
    previous: suggestAppsDomain({ apiHost: previousApiHost, domain }).value,
    next: suggestAppsDomain({ apiHost: nextApiHost, domain }).value
  });
}

/**
 * Value to show in the field. Always the stored value: no hidden fallback, so the field can be
 * emptied. The suggestion is the placeholder.
 */
export function appsDomainInputValue(stored) {
  return String(stored ?? '');
}

/**
 * What the empty field becomes once it is no longer being edited. Never replaces a value.
 */
export function appsDomainFillWhenIdle({ current, apiHost, domain, editing = false } = {}) {
  if (editing) return null;
  if (cleanAppsDomain(current)) return null;
  const suggestion = suggestAppsDomain({ apiHost, domain }).value;
  return suggestion || null;
}

/** How a detected cluster value relates to what is in the field. */
export function compareDetectedAppsDomain({ detected, current, apiHost, domain } = {}) {
  const found = cleanAppsDomain(detected);
  if (!found) return 'none';
  const state = appsDomainState({ value: current, apiHost, domain });
  if (state === 'empty') return 'apply';
  const settled = cleanAppsDomain(current);
  if (settled.toLowerCase() === found.toLowerCase()) return 'same';
  // A suggestion is a guess: the cluster's own answer replaces it. A manual value is the user's.
  return state === 'suggested' ? 'apply' : 'offer';
}
