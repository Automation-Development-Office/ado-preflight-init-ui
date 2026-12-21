/**
 * Read-only LDAP Federation connection test.
 *
 * Reuses the Group Mapping LDAP transport: connect, bind, then a Users DN base
 * search. It never writes to LDAP and never returns user entries or membership
 * values. User-entered DNs are checked, never rewritten.
 */

import { detectLdapVendor } from './ldapGroupDefaults.mjs';
import { LDAP_ERROR, LDAP_ERROR_MESSAGE, parseLdapUrl, withLdapConnection } from './ldapClient.mjs';
import { parseLdapTransport } from './platformSkipTls.mjs';

const LDAP_INVALID_CREDENTIALS = 49;
const LDAP_INVALID_DN_SYNTAX = 34;
const LDAP_NO_SUCH_OBJECT = 32;

function text(value) {
  return String(value ?? '').trim();
}

function row(id, label, status, detail = '') {
  return { id, label, status, detail: String(detail || '') };
}

export function inspectLdapDn(value, label) {
  const raw = String(value ?? '');
  const trimmed = raw.trim();
  if (!trimmed) return `${label} is required.`;
  if (/^["']/.test(trimmed) || /["']$/.test(trimmed)) {
    return `${label} looks malformed because it starts or ends with a quotation mark. Preflight will not change the value. Remove the extra quote and test again.`;
  }
  if (!trimmed.includes('=')) {
    return `${label} is not a valid distinguished name. Preflight will not change the value.`;
  }
  return '';
}

function vendorLabel(vendor) {
  if (vendor === 'freeipa') return 'FreeIPA / IdM';
  if (vendor === 'ad') return 'Active Directory';
  if (vendor === '389') return '389 Directory Server';
  return 'Generic LDAP';
}

function detectVendorFromDirectory({ vendorName = '', namingContexts = [], usersDn = '', bindDn = '', ldapUrl = '', configuredVendor = '' } = {}) {
  const vendor = String(vendorName || '').toLowerCase();
  if (/freeipa|ipa|redhat/.test(vendor)) return 'freeipa';
  if (/microsoft|active directory/.test(vendor)) return 'ad';
  if (/389/.test(vendor)) return '389';
  const contexts = namingContexts.map((item) => String(item).toLowerCase());
  if (contexts.some((item) => item.includes('cn=accounts'))) return 'freeipa';
  return detectLdapVendor({
    federation_provider: configuredVendor,
    federation_users_dn: usersDn,
    federation_bind_dn: bindDn,
    federation_ldap_url: ldapUrl
  });
}

function attrValues(entry, name) {
  const attrs = entry?.attributes || {};
  const key = Object.keys(attrs).find((item) => item.toLowerCase() === name.toLowerCase());
  return key ? attrs[key] : [];
}

/**
 * @param {object} input
 * @param {string} input.ldapUrl
 * @param {string} input.bindDn
 * @param {string} input.bindPassword
 * @param {string} input.usersDn
 * @param {string} [input.vendor]
 * @param {{ mode?: 'verify'|'skip' }} [input.tls]
 * @param {boolean} [input.startTls]
 * @param {Function} [input.connect]
 */
export async function runLdapConnectionTest(input = {}) {
  const ldapUrl = text(input.ldapUrl);
  const bindDn = String(input.bindDn ?? '');
  const usersDn = String(input.usersDn ?? '');
  const parsed = parseLdapUrl(ldapUrl);
  const transport = parseLdapTransport(ldapUrl, input.startTls === true);
  const tlsApplicable = parsed.ok && transport.tlsApplicable;
  const tlsMode = tlsApplicable && input.tls?.mode === 'skip' ? 'skip' : 'verify';
  const tlsNotApplicable = transport.ldap && !transport.startTls
    ? 'Not applicable — plain LDAP is not encrypted'
    : 'Not applicable';

  const fail = (code, summary, extra = {}) => ({
    ok: false,
    verified: false,
    code,
    summary,
    detectedVendor: extra.detectedVendor || '',
    detectedVendorLabel: extra.detectedVendorLabel || '',
    usersDnReadable: extra.usersDnReadable === true,
    rows: extra.rows || []
  });

  if (!parsed.ok) {
    return fail('bad-url', LDAP_ERROR_MESSAGE[LDAP_ERROR.BAD_URL], {
      rows: [row('ldap', 'LDAP server', 'fail', LDAP_ERROR_MESSAGE[LDAP_ERROR.BAD_URL])]
    });
  }

  const bindProblem = inspectLdapDn(bindDn, 'Bind DN');
  if (bindProblem) {
    return fail(/quotation mark/.test(bindProblem) || /not a valid/.test(bindProblem) ? 'malformed-bind-dn' : 'missing-bind-dn', bindProblem, {
      rows: [
        row('ldap', 'LDAP server', 'not_checked'),
        row('tls', 'TLS verification', tlsApplicable ? 'not_checked' : 'skipped', tlsApplicable ? '' : tlsNotApplicable),
        row('bind', 'Bind authentication', 'fail', bindProblem)
      ]
    });
  }

  const usersProblem = inspectLdapDn(usersDn, 'Users DN');
  if (usersProblem) {
    return fail(/required/.test(usersProblem) ? 'missing-users-dn' : 'malformed-users-dn', usersProblem, {
      rows: [
        row('ldap', 'LDAP server', 'not_checked'),
        row('users', 'Users DN', 'fail', usersProblem)
      ]
    });
  }

  if (!String(input.bindPassword ?? '')) {
    return fail('missing-password', 'Enter the LDAP bind password.');
  }

  const connect = input.connect || withLdapConnection;
  const found = await connect({
    url: ldapUrl,
    bindDn: text(bindDn),
    password: String(input.bindPassword),
    tls: { mode: tlsMode },
    startTls: transport.startTls,
    timeoutMs: 8000,
    policy: input.policy
  }, async (session) => {
    const root = await session.search({
      baseDn: '',
      scope: 0,
      sizeLimit: 5,
      timeLimit: 5,
      filter: { present: 'objectClass' },
      attributes: ['namingContexts', 'defaultNamingContext', 'vendorName', 'vendorVersion']
    });
    const namingContexts = [
      ...attrValues(root[0], 'namingContexts'),
      ...attrValues(root[0], 'defaultNamingContext')
    ];
    const vendorName = attrValues(root[0], 'vendorName')[0] || '';
    let usersEntries = [];
    let usersError = null;
    try {
      usersEntries = await session.search({
        baseDn: text(usersDn),
        scope: 0,
        sizeLimit: 1,
        timeLimit: 5,
        filter: { present: 'objectClass' },
        attributes: ['objectClass']
      });
    } catch (err) {
      usersError = err;
    }
    return { namingContexts, vendorName, usersEntries, usersError };
  });

  if (!found || found.ok === false) {
    const kind = found?.kind || LDAP_ERROR.NETWORK;
    if (kind === LDAP_ERROR.BIND) {
      if (found.resultCode === LDAP_INVALID_DN_SYNTAX) {
        return fail('malformed-bind-dn', 'LDAP rejected the Bind DN syntax. Preflight will not change the value. Check the Bind DN and test again.', {
          rows: [
            row('ldap', 'LDAP server', 'pass', 'Reachable'),
            row('tls', 'TLS verification', tlsApplicable ? (tlsMode === 'skip' ? 'skipped' : 'pass') : 'skipped', tlsApplicable ? '' : tlsNotApplicable),
            row('bind', 'Bind authentication', 'fail', 'Malformed Bind DN')
          ]
        });
      }
      return fail(found.resultCode === LDAP_INVALID_CREDENTIALS ? 'invalid-credentials' : 'bind-failed', 'LDAP bind failed. Check the Bind DN and password. Preflight will not change the Bind DN.', {
        rows: [
          row('ldap', 'LDAP server', 'pass', 'Reachable'),
          row('tls', 'TLS verification', tlsApplicable ? (tlsMode === 'skip' ? 'skipped' : 'pass') : 'skipped', tlsApplicable ? '' : tlsNotApplicable),
          row('bind', 'Bind authentication', 'fail', 'Invalid credentials')
        ]
      });
    }
    if (kind === LDAP_ERROR.TLS) {
      return fail('tls-failed', LDAP_ERROR_MESSAGE[LDAP_ERROR.TLS], {
        rows: [
          row('ldap', 'LDAP server', 'pass', 'Reachable'),
          row('tls', 'TLS verification', 'fail', LDAP_ERROR_MESSAGE[LDAP_ERROR.TLS])
        ]
      });
    }
    if (kind === LDAP_ERROR.SEARCH) {
      return fail('missing-users-dn', `Users DN "${text(usersDn)}" was not found or is not readable. Preflight will not change the value.`, {
        rows: [
          row('ldap', 'LDAP server', 'pass', 'Reachable'),
          row('bind', 'Bind authentication', 'pass', 'Bind successful'),
          row('users', 'Users DN', 'fail', 'Not found or not readable')
        ]
      });
    }
    return fail(kind === LDAP_ERROR.DNS || kind === LDAP_ERROR.REFUSED || kind === LDAP_ERROR.TIMEOUT || kind === LDAP_ERROR.NETWORK || kind === LDAP_ERROR.BLOCKED ? 'unreachable' : kind, found?.message || LDAP_ERROR_MESSAGE[LDAP_ERROR.NETWORK], {
      rows: [row('ldap', 'LDAP server', 'fail', found?.message || LDAP_ERROR_MESSAGE[LDAP_ERROR.NETWORK])]
    });
  }

  const detectedVendor = detectVendorFromDirectory({
    vendorName: found.vendorName,
    namingContexts: found.namingContexts,
    usersDn: text(usersDn),
    bindDn: text(bindDn),
    ldapUrl,
    configuredVendor: input.vendor
  });
  const usersMissing = Boolean(found.usersError)
    || found.usersError?.resultCode === LDAP_NO_SUCH_OBJECT
    || !Array.isArray(found.usersEntries)
    || found.usersEntries.length === 0;
  if (usersMissing) {
    return fail('missing-users-dn', `Users DN "${text(usersDn)}" was not found or is not readable. Preflight will not change the value.`, {
      detectedVendor,
      detectedVendorLabel: vendorLabel(detectedVendor),
      rows: [
        row('ldap', 'LDAP server', 'pass', 'Reachable'),
        row('bind', 'Bind authentication', 'pass', 'Bind successful'),
        row('users', 'Users DN', 'fail', 'Not found or not readable')
      ]
    });
  }

  return {
    ok: true,
    verified: true,
    code: 'connected',
    summary: 'Connected — Bind successful',
    detectedVendor,
    detectedVendorLabel: vendorLabel(detectedVendor),
    usersDnReadable: true,
    rows: [
      row('ldap', 'LDAP server', 'pass', 'Reachable'),
      row('tls', 'TLS verification', tlsApplicable ? (tlsMode === 'skip' ? 'skipped' : 'pass') : 'skipped', tlsApplicable ? (tlsMode === 'skip' ? 'Skipped' : 'Verified') : tlsNotApplicable),
      row('bind', 'Bind authentication', 'pass', 'Bind successful'),
      row('users', 'Users DN', 'pass', 'Readable'),
      row('vendor', 'Directory type', 'pass', vendorLabel(detectedVendor))
    ]
  };
}
