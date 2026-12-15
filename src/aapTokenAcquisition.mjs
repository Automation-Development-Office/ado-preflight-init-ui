/**
 * AAP OAuth and Galaxy/Hub API token acquisition helpers.
 *
 * Builds customer-instance links for token management pages (same idea as opening
 * the customer's cluster console for an OpenShift API token). Links open in a new
 * tab so the Preflight draft is never discarded.
 *
 * Automated mint/validate lives in aapOauthAcquire.mjs (server). Effective
 * General → Galaxy inheritance lives in aapSharedToken.mjs (shared contract).
 *
 * Verified against AAP 2.7 platform UI (ocp-dev) SPA routes and Red Hat docs for
 * 2.4–2.7. Exact SPA shells return 200 for many paths; prefer documented /
 * SPA-registered routes below.
 */

import { galaxyTokenSatisfied } from './aapSharedToken.mjs';

function trimHost(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}

function withHttps(host) {
  const raw = trimHost(host);
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  return `https://${raw}`;
}

function majorMinor(version) {
  const text = String(version || '').trim();
  const match = /^(\d+)\.(\d+)/.exec(text);
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]), text };
}

/** Normalize AAP version for URL selection. Unknown → treat as gateway (2.5+). */
export function classifyAapVersion(version) {
  const mm = majorMinor(version);
  if (!mm) return 'gateway';
  if (mm.major === 2 && mm.minor <= 4) return 'controller-2.4';
  if (mm.major === 2 && mm.minor === 5) return 'gateway-2.5';
  if (mm.major === 2 && mm.minor >= 6) return 'gateway-2.6-plus';
  return 'gateway';
}

/**
 * Controller / platform OAuth (personal / API) token management URL.
 *
 * | Version | UI navigation | Link |
 * |---------|---------------|------|
 * | 2.4 | Users → (your user) → Tokens | `{host}/#/users` |
 * | 2.5 | Access Management → Users → Tokens | `{host}/access/users` |
 * | 2.6–2.7 | Access Management → API Tokens | `{host}/access/api-tokens` |
 *
 * Live AAP 2.7 SPA registers `ApiTokens` as path `api-tokens` under Access Management.
 * Component `/api/controller/v2/tokens/` is gone on 2.7; UI creates gateway tokens.
 */
export function buildAapOauthTokenUrl({ hostname = '', version = '' } = {}) {
  const base = withHttps(hostname);
  if (!base) return null;
  const kind = classifyAapVersion(version);
  if (kind === 'controller-2.4') {
    return {
      url: `${base}/#/users`,
      label: 'Get AAP OAuth token',
      instruction: 'Open Users, select your account, open Tokens, create a token with Write scope, then paste it here. The value is shown only once.',
      kind
    };
  }
  if (kind === 'gateway-2.5') {
    return {
      url: `${base}/access/users`,
      label: 'Get AAP OAuth token',
      instruction: 'Open Access Management → Users → your account → Tokens, create a personal access token (leave Application blank), then paste it here.',
      kind
    };
  }
  return {
    url: `${base}/access/api-tokens`,
    label: 'Get AAP OAuth token',
    instruction: 'Open Access Management → API Tokens, create an API token with the permissions your jobs need, then paste it here. The value is shown only once.',
    kind: kind === 'gateway-2.6-plus' ? kind : 'gateway'
  };
}

/**
 * Galaxy / Automation Hub API token page.
 *
 * | Target | Where | Link |
 * |--------|-------|------|
 * | Private Hub on AAP gateway (2.5+) | Automation Content → Connect to Hub / API token | `{hub}/content/token` (SPA path `token`; `/ui/token` redirects into the platform shell) |
 * | Standalone / classic private Hub | API token management | `{hub}/ui/token` |
 * | Red Hat Automation Hub (console) | Hybrid Cloud Console offline token | `https://console.redhat.com/ansible/automation-hub/token` |
 * | Community Galaxy | Public Galaxy — no Hub API token for anonymous pull | null (instructions only) |
 */
export function classifyGalaxyServer(hostname = '') {
  const host = trimHost(hostname).toLowerCase().replace(/^https?:\/\//, '');
  if (!host) return 'unknown';
  if (host.includes('console.redhat.com') || host.includes('cloud.redhat.com')) {
    return 'redhat-console';
  }
  if (host === 'galaxy.ansible.com' || host.endsWith('.galaxy.ansible.com')) {
    return 'community-galaxy';
  }
  // Same host as Controller / apps route → private Hub on platform gateway.
  if (host.includes('aap') || host.includes('hub') || host.includes('galaxy')) {
    return 'private-hub';
  }
  return 'private-hub';
}

export function buildGalaxyApiTokenUrl({
  hubHostname = '',
  aapHostname = '',
  version = '',
  serverHint = ''
} = {}) {
  const hint = String(serverHint || '').trim().toLowerCase();
  if (hint === 'community' || hint === 'community-galaxy') {
    return {
      url: null,
      label: 'Get Galaxy API token',
      instruction: 'Community Galaxy (galaxy.ansible.com) does not require a Hub API token for anonymous collection pulls. Leave this blank unless you use authenticated Galaxy access.',
      kind: 'community-galaxy'
    };
  }
  if (hint === 'redhat' || hint === 'redhat-console') {
    return {
      url: 'https://console.redhat.com/ansible/automation-hub/token',
      label: 'Get Galaxy API token',
      instruction: 'Open Red Hat Automation Hub token management, load the offline token, copy it, and paste it here. Store it securely — it authenticates ansible-galaxy to console.redhat.com.',
      kind: 'redhat-console'
    };
  }

  const hub = withHttps(hubHostname) || withHttps(aapHostname);
  const kind = classifyGalaxyServer(hubHostname || aapHostname);
  if (kind === 'redhat-console') {
    return buildGalaxyApiTokenUrl({ serverHint: 'redhat' });
  }
  if (kind === 'community-galaxy') {
    return buildGalaxyApiTokenUrl({ serverHint: 'community' });
  }
  if (!hub) {
    return {
      url: null,
      label: 'Get Galaxy API token',
      instruction: 'Enter the Automation Hub hostname (or AAP hostname for gateway Hub) to open API token management.',
      kind: 'unknown'
    };
  }

  const aapKind = classifyAapVersion(version);
  // Gateway / unified platform: Hub "Connect to Hub" is SPA path `token` under content.
  if (aapKind !== 'controller-2.4') {
    return {
      url: `${hub}/content/token`,
      label: 'Get Galaxy API token',
      instruction: 'Open Automation Content → Connect to Hub (API token), load the token, copy it, and paste it here. This is for ansible-galaxy collection auth — not for container registry login.',
      kind: 'private-hub-gateway'
    };
  }
  return {
    url: `${hub}/ui/token`,
    label: 'Get Galaxy API token',
    instruction: 'Open Automation Content → API token (or /ui/token), load the token, copy it, and paste it here.',
    kind: 'private-hub-classic'
  };
}

/**
 * Whether the shared Galaxy API token field must be filled for the current AAP options.
 * Uses the shared resolver: inherited General OAuth satisfies same-instance private Hub;
 * Community Galaxy may be anonymous; overrides and per-credential tokens still count.
 */
export function galaxyApiTokenRequired(aap = {}) {
  if (!aap || aap.galaxy_setup_enabled !== true) return false;
  return !galaxyTokenSatisfied(aap);
}
