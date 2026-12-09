/**
 * How TLS verification for "AAP Gateway -> Keycloak" (aap.auth.keycloak_oidc.verify_ssl) is
 * actually read. Pure: no I/O, no React.
 *
 * The collection (infra.ado roles/bootstrap_generate_env_vars/tasks/generate_gateway_auth.yml)
 * reads the value as `oidc.get("verify_ssl", False) is not True`. Only the JSON boolean `true`
 * keeps verification on. Anything else, including a missing key, `null`, the string "true" and
 * the number 1, writes `ADDITIONAL_UNVERIFIED_ARGS: { VERIFY_SSL: false }` on the authenticator.
 *
 * That is the compatibility contract. This module only names the cases so the screens, the
 * review, the run plan and the server log say the same thing. It never rewrites a value.
 *
 *   verify          `true`. The gateway verifies the Keycloak certificate.
 *   skip            `false`. Verification is off, and was chosen.
 *   legacy-skip     Missing or `null`. Verification is off because the setting was saved before
 *                   Preflight wrote it. The collection default is "skip".
 *   unrecognized    Anything else (a string, a number). The collection treats it as "skip", which
 *                   is probably not what whoever wrote it meant.
 */

export const GATEWAY_TLS_MODE = Object.freeze({
  verify: 'verify',
  skip: 'skip',
  legacySkip: 'legacy-skip',
  unrecognized: 'unrecognized'
});

export function gatewayTlsMode(value) {
  if (value === true) return GATEWAY_TLS_MODE.verify;
  if (value === false) return GATEWAY_TLS_MODE.skip;
  if (value === undefined || value === null) return GATEWAY_TLS_MODE.legacySkip;
  return GATEWAY_TLS_MODE.unrecognized;
}

/** True when the collection will write VERIFY_SSL: false. Mirrors `is not True`. */
export function gatewayTlsIsSkipped(value) {
  return value !== true;
}

const MODE_TEXT = Object.freeze({
  [GATEWAY_TLS_MODE.verify]: 'verification on',
  [GATEWAY_TLS_MODE.skip]: 'verification off (chosen)',
  [GATEWAY_TLS_MODE.legacySkip]: 'verification off (not set in the saved configuration; the collection default is off)',
  [GATEWAY_TLS_MODE.unrecognized]: 'verification off (the saved value is not true or false, and the collection reads anything but true as off)'
});

/** One sentence for the review and the run log. Never contains the value itself. */
export function gatewayTlsSummary(value) {
  return `AAP Gateway to Keycloak: ${MODE_TEXT[gatewayTlsMode(value)]}.`;
}
