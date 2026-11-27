/**
 * Review step for Keycloak discovery. Pure: no I/O, no React.
 *
 * Discovery returns what Keycloak said. Nothing is written to the form until the user reviews
 * it and applies it. This file decides, for each discovered value:
 *
 *   relation   how it compares with what the form holds now
 *                new      the form field is empty            selected by default
 *                same     the form already holds this value  nothing to do
 *                differs  the form holds something else      NOT selected by default, so a
 *                         value the user typed (a manual override) is never replaced silently
 *                none     Keycloak gave no value             nothing to apply
 *   canApply   whether a value can be applied (an ambiguous value needs a choice first)
 *
 * and turns the user's selection into the form updates. Only these form fields can be written:
 * authorization_url, access_token_url, public_key, key, secret, groups_claim. Not the name, the
 * slug, the enabled flag, the TLS setting, the group maps or anything outside the OIDC block.
 *
 * Guard: the realm public key is public and the client secret is private. The two are kept
 * apart. A secret is written only from the `secret` row, and never when it equals a public key
 * discovery found.
 */

import { FIELD_STATE, normalizePublicKey } from './keycloakDiscovery.mjs';

export const APPLYABLE_FIELDS = Object.freeze([
  'authorization_url',
  'access_token_url',
  'public_key',
  'key',
  'secret',
  'groups_claim'
]);

const text = (value) => (typeof value === 'string' ? value.trim() : '');

function sameValue(id, a, b) {
  if (id === 'public_key') {
    const left = normalizePublicKey(a);
    const right = normalizePublicKey(b);
    if (left.ok && right.ok) return left.base64 === right.base64;
  }
  return text(a) === text(b);
}

/**
 * @param {{ discovery: object, current: Record<string, any>, choices?: Record<string, string> }} args
 *   `current` is the form's keycloak_oidc block. `choices` maps a field id to the candidate value
 *   the user picked for an ambiguous field.
 */
export function buildReviewRows({ discovery, current = {}, choices = {} }) {
  const fields = Array.isArray(discovery?.fields) ? discovery.fields : [];
  return fields
    .filter((field) => APPLYABLE_FIELDS.includes(field.id) || field.id === 'issuer')
    .map((field) => {
      const id = field.id;
      const applyable = APPLYABLE_FIELDS.includes(id);
      const candidates = Array.isArray(field.candidates) ? field.candidates : [];
      const chosen = text(choices[id]);
      let value = text(field.value);
      let choice = false;
      if (!value && field.state === FIELD_STATE.ambiguous && chosen) {
        const known = candidates.some((entry) => text(entry.value) === chosen);
        if (known) { value = chosen; choice = true; }
      }
      const held = text(current[id]);
      let relation = 'none';
      if (value) relation = !held ? 'new' : (sameValue(id, held, value) ? 'same' : 'differs');
      const canApply = applyable && Boolean(value) && relation !== 'same';
      return {
        id,
        label: field.label,
        formPath: applyable ? id : null,
        state: field.state,
        detail: field.detail || '',
        discovered: value,
        current: held,
        relation,
        canApply,
        defaultSelected: canApply && relation === 'new',
        secret: id === 'secret',
        ambiguous: field.state === FIELD_STATE.ambiguous && !value,
        choice,
        candidates,
        referenceOnly: !applyable
      };
    });
}

/** The ids selected by default: only values for fields that are empty in the form. */
export function defaultSelection(rows) {
  return rows.filter((row) => row.defaultSelected).map((row) => row.id);
}

/**
 * @returns {{ updates: Record<string,string>, applied: string[], skipped: Array<{ id: string, reason: string }> }}
 */
export function selectionToUpdates({ rows, selected = [], discovery }) {
  const updates = {};
  const applied = [];
  const skipped = [];
  const publicKeys = new Set(
    (discovery?.fields || [])
      .filter((field) => field.id === 'public_key')
      .flatMap((field) => [text(field.value), ...((field.candidates || []).map((entry) => text(entry.value)))])
      .filter(Boolean)
  );
  const wanted = new Set(selected);
  rows.forEach((row) => {
    if (!wanted.has(row.id)) return;
    if (!row.formPath || !APPLYABLE_FIELDS.includes(row.formPath)) {
      skipped.push({ id: row.id, reason: 'This value is for reference. It is not a form field.' });
      return;
    }
    if (!row.discovered) {
      skipped.push({ id: row.id, reason: 'Nothing was discovered for this field.' });
      return;
    }
    if (row.id === 'secret' && publicKeys.has(row.discovered)) {
      skipped.push({ id: row.id, reason: 'This value is a public key, not a client secret.' });
      return;
    }
    if (row.id === 'public_key' && !normalizePublicKey(row.discovered).ok) {
      skipped.push({ id: row.id, reason: 'This is not a valid RSA public key.' });
      return;
    }
    updates[row.formPath] = row.id === 'public_key' ? normalizePublicKey(row.discovered).base64 : row.discovered;
    applied.push(row.id);
  });
  return { updates, applied, skipped };
}

/**
 * Group names to suggest in the superuser and organization map inputs. The style follows what
 * the groups mapper produces: with "Full group path" on, tokens carry /team/admins, not admins.
 */
export function groupSuggestions(discovery) {
  const style = (discovery?.fields || []).find((field) => field.id === 'groups_claim')?.groupValueStyle;
  const groups = Array.isArray(discovery?.groups) ? discovery.groups : [];
  const values = groups.map((group) => (style === 'path' ? group.path : group.name)).filter(Boolean);
  return { style: style || 'unknown', values: [...new Set(values)] };
}
