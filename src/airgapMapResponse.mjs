/**
 * The response boundary of POST /api/airgap-architect/map.
 *
 * The endpoint maps the Install OpenShift form to disconnected-installer pieces: an
 * oc-mirror ImageSetConfiguration, a field manual and, for AutoShift methods, the
 * AutoShift content list. It is not the place installer configuration is produced. That
 * is /api/openshift-agent/generate, which is untouched.
 *
 * Why an allowlist. The endpoint used to return the whole mapping state: the Airgap
 * Architect wizard state (pull secret, SSH public key, trust bundle), install-config.yaml
 * and agent-config.yaml, and the raw body of the companion's reply. Redacting an
 * arbitrary object only works for secrets someone thought of. Building the response from
 * named fields cannot leak a field nobody named.
 *
 * Three layers, in this order:
 *   1. buildAirgapMapResponse copies only the fields below.
 *   2. Free text (messages, imageset, field manual) is scrubbed, and any file content
 *      that still holds a credential is withheld whole.
 *   3. A final sweep removes every sensitive value the caller submitted, wherever it
 *      appears, and refuses to return the response if one survives.
 *
 * Pure: no I/O, no server state. The server calls these functions.
 */

import { scanForSecrets, scrubMessage, scrubPatterns, WITHHELD } from './secretGuard.mjs';

/** Placeholder the companion receives in place of a pull secret. Parses as an empty auths map. */
export const AIRGAP_PULL_SECRET_PLACEHOLDER = '{"auths":{}}';

/** What this endpoint no longer returns, reported so a caller is not left guessing. */
export const AIRGAP_WITHHELD_FIELDS = Object.freeze([
  'architectState',
  'installConfig',
  'agentConfig',
  'additionalManifests',
  'installerPieces.install-config.yaml',
  'installerPieces.agent-config.yaml',
  'remote.body'
]);

/** Installer pieces the mapping may return. Everything else is a name only. */
export const AIRGAP_RETURNED_PIECES = Object.freeze(['imageset-config.yaml', 'FIELD_MANUAL.md']);

const SSH_PUBLIC_KEY_LINE = /\b(?:ssh-(?:ed25519|rsa|dss)|ecdsa-sha2-nistp(?:256|384|521)|sk-(?:ssh-ed25519|ecdsa-sha2-nistp256)@openssh\.com)\s+[A-Za-z0-9+/]{20,}={0,3}(?:[ \t]+[^\s"',;]+)?/g;
const SSH_REDACTED = '[ssh public key withheld]';

/** Keys whose string value is sensitive wherever it sits in the submitted body. */
const SENSITIVE_KEY = /(?:password|passwd|secret|token|private_?key|pull_?secret|ssh_?(?:public_?)?key|trust_?bundle|kubeconfig|api_?key)/i;
/** A key that names or points at a secret (a Secret name, a reference) holds no secret itself. */
const REFERENCE_KEY = /(?:name|ref|reference|namespace|path|url|file|label|labels|enabled|type|mode)s?$/i;
/** A value shorter than this is not swept: it would also match ordinary words. */
const MIN_SWEEP_LENGTH = 6;

/** Remove OpenSSH public key lines. A public key is not a secret, but it is not returned here. */
export function redactSshPublicKeys(text) {
  return String(text ?? '').replace(SSH_PUBLIC_KEY_LINE, SSH_REDACTED);
}

/** Pattern scrub plus SSH public keys. For any text that leaves this endpoint. */
export function scrubForMapResponse(text) {
  return redactSshPublicKeys(scrubPatterns(text));
}

/** Same, plus the long-token rule. For messages, where a pasted blob must not be echoed. */
export function scrubMessageForMapResponse(text) {
  return redactSshPublicKeys(scrubMessage(text));
}

/**
 * Every sensitive string value in the submitted body, at any depth. These are the values
 * the final sweep looks for. Placeholders and short values are skipped.
 */
export function collectSensitiveValues(body) {
  const found = new Set();
  const visit = (value, key = '') => {
    if (typeof value === 'string') {
      if (SENSITIVE_KEY.test(key) && !REFERENCE_KEY.test(key) && value.length >= MIN_SWEEP_LENGTH && value !== AIRGAP_PULL_SECRET_PLACEHOLDER) {
        found.add(value);
        // A multi-line value (trust bundle, key) is also swept line by line so a
        // reflowed copy still matches.
        value.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length >= 16).forEach((line) => found.add(line));
      }
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item) => visit(item, key));
      return;
    }
    if (value && typeof value === 'object') {
      Object.entries(value).forEach(([childKey, child]) => visit(child, childKey));
    }
  };
  visit(body);
  // Longest first, so a whole value is replaced before any line of it.
  return [...found].sort((a, b) => b.length - a.length);
}

/** Replace every known sensitive value in a string. */
function sweepString(text, secrets) {
  let out = text;
  for (const secret of secrets) {
    if (out.includes(secret)) out = out.split(secret).join(WITHHELD);
  }
  return out;
}

/** Deep copy of value with every string swept. Non-JSON values are dropped. */
function sweepDeep(value, secrets) {
  if (typeof value === 'string') return sweepString(value, secrets);
  if (Array.isArray(value)) return value.map((item) => sweepDeep(item, secrets));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [sweepString(key, secrets), sweepDeep(child, secrets)]));
  }
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return value;
  return undefined;
}

/** True when the sweep has nothing left to find in the serialized response. */
export function containsSensitiveValue(response, secrets) {
  const text = JSON.stringify(response);
  return secrets.some((secret) => text.includes(secret) || text.includes(JSON.stringify(secret).slice(1, -1)));
}

function deepScrub(value) {
  if (typeof value === 'string') return scrubForMapResponse(value);
  if (Array.isArray(value)) return value.map(deepScrub);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, deepScrub(child)]));
  }
  return value;
}

/**
 * The Airgap Architect wizard state without credentials, as sent to the companion.
 *
 * The companion copies the pull secret, SSH key and trust bundle into an install-config
 * that Preflight discards (installer artifacts come from /api/openshift-agent/generate).
 * It needs none of them to write an imageset or a field manual, so none are sent.
 */
export function credentialFreeArchitectState(state) {
  // Scrub first: the placeholder is itself shaped like a pull secret and would be rewritten.
  const copy = deepScrub(JSON.parse(JSON.stringify(state || {})));
  if (copy.blueprint && typeof copy.blueprint === 'object') {
    copy.blueprint.blueprintPullSecretEphemeral = AIRGAP_PULL_SECRET_PLACEHOLDER;
  }
  copy.credentials = { sshPublicKey: '' };
  copy.trust = { additionalTrustBundle: '' };
  return copy;
}

/** The few facts about the mapped cluster that are safe to show. */
export function architectSummary(state) {
  const nodes = Array.isArray(state?.hostInventory?.nodes) ? state.hostInventory.nodes : [];
  return {
    clusterName: scrubForMapResponse(state?.blueprint?.clusterName || ''),
    baseDomain: scrubForMapResponse(state?.blueprint?.baseDomain || ''),
    platform: state?.blueprint?.platform || '',
    method: state?.methodology?.method || '',
    version: state?.version?.selectedVersion || state?.release?.patchVersion || '',
    channel: state?.version?.selectedChannel || state?.release?.channel || '',
    nodeCount: nodes.length,
    mirrorSourceCount: Array.isArray(state?.globalStrategy?.mirroring?.sources) ? state.globalStrategy.mirroring.sources.length : 0
  };
}

/**
 * The companion address with no credentials, path or query. A configured address can
 * carry user:password@, and only the origin is useful to show.
 */
export function companionOrigin(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  try {
    const url = new URL(text);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** A text file the response returns: scrubbed, and withheld whole if a credential remains. */
function releasableFile(name, content, warnings) {
  const text = redactSshPublicKeys(String(content ?? ''));
  const kinds = scanForSecrets(text);
  if (kinds.length) {
    warnings.push(`${name} was withheld because it contains ${kinds.join(', ')}. Preflight does not return credentials in a mapping.`);
    return '';
  }
  return text;
}

/** An error text from the companion or the network, safe to show. */
export function safeErrorText(error) {
  const message = error && typeof error === 'object' && 'message' in error ? error.message : error;
  return scrubMessageForMapResponse(String(message ?? 'unknown error')).slice(0, 300);
}

/**
 * Build the response from named fields only.
 *
 * parts: {
 *   valid, errors, warnings, mode,
 *   architectState,            // used for the summary and field manual only, never returned
 *   imagesetHint, imagesetConfigYaml, fieldManual, autoshiftAirgap,
 *   companion: { configured, origin },
 *   remote: { ok, status, files: [names], error },
 *   remoteDiffSummary,
 *   additionalPieces: [names]
 * }
 * secrets: the sensitive values from the submitted body (collectSensitiveValues).
 *
 * Throws only if a submitted sensitive value survives all three layers; the caller then
 * returns a generic error that quotes nothing.
 */
export function buildAirgapMapResponse(parts, secrets = []) {
  const warnings = (Array.isArray(parts.warnings) ? parts.warnings : []).map(scrubMessageForMapResponse);
  const errors = (Array.isArray(parts.errors) ? parts.errors : []).map(scrubMessageForMapResponse);

  const imagesetConfigYaml = releasableFile('imageset-config.yaml', parts.imagesetConfigYaml, warnings);
  const fieldManual = releasableFile('FIELD_MANUAL.md', parts.fieldManual, warnings);

  const remote = parts.remote
    ? {
        ok: parts.remote.ok === true,
        status: Number.isInteger(parts.remote.status) ? parts.remote.status : undefined,
        files: Array.isArray(parts.remote.files) ? parts.remote.files.map((name) => scrubMessageForMapResponse(name).slice(0, 120)) : [],
        error: parts.remote.error ? safeErrorText(parts.remote.error) : undefined
      }
    : null;

  const origin = parts.companion?.origin || null;
  const response = {
    valid: parts.valid === true,
    errors,
    warnings,
    mode: parts.mode === 'remote' ? 'remote' : 'local',
    role: { form: 'ado-preflight-ui', installerPieces: 'ado-airgap-architect' },
    companion: { configured: Boolean(parts.companion?.configured), origin },
    // Kept for callers that read it; the origin only, never a credential or path.
    architectUrl: origin,
    architect: architectSummary(parts.architectState),
    imagesetHint: deepScrub(parts.imagesetHint || null),
    imagesetConfigYaml,
    fieldManual,
    autoshiftAirgap: parts.autoshiftAirgap ? deepScrub(parts.autoshiftAirgap) : null,
    installerPieces: {
      'imageset-config.yaml': imagesetConfigYaml,
      'FIELD_MANUAL.md': fieldManual
    },
    // O2.1: whether Preflight has an executable release, and the planning-only file when it
    // does not. The planning file is never an imageset; it says so in its first line.
    releasePlan: parts.releasePlan
      ? {
          executable: parts.releasePlan.executable === true,
          rangeKind: scrubMessageForMapResponse(parts.releasePlan.rangeKind || 'unknown'),
          channel: scrubMessageForMapResponse(parts.releasePlan.channel || ''),
          minVersion: scrubMessageForMapResponse(parts.releasePlan.minVersion || ''),
          maxVersion: scrubMessageForMapResponse(parts.releasePlan.maxVersion || ''),
          notExecutable: parts.releasePlan.notExecutable ? deepScrub(parts.releasePlan.notExecutable) : null,
          planningYaml: releasableFile('imageset-planning.yaml', parts.releasePlan.planningYaml, warnings)
        }
      : null,
    // O2.1: what the companion proposed, what Preflight kept, what it added, what conflicted.
    companionReview: parts.companionReview ? deepScrub(parts.companionReview) : null,
    remote,
    remoteDiffSummary: parts.remoteDiffSummary ? deepScrub(parts.remoteDiffSummary) : null,
    withheld: [...AIRGAP_WITHHELD_FIELDS]
  };

  const swept = sweepDeep(response, secrets);
  if (containsSensitiveValue(swept, secrets)) {
    throw new Error('The mapping response still contained a submitted credential and was not returned.');
  }
  return swept;
}

/** The response when the mapping itself fails. Quotes nothing from the request. */
export function airgapMapFailureResponse() {
  return {
    valid: false,
    errors: ['The Airgap mapping failed. Check the Preflight log for the reason; no request values are shown here.'],
    warnings: []
  };
}
