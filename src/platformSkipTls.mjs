/**
 * Shared Skip TLS contract for Keycloak, LDAP Federation, and IdM.
 *
 * Step 1 global Skip TLS writes the same per-connection fields AAP and OpenShift
 * already use. After that, each connection's own checkbox wins. Missing values
 * verify certificates. Plain ldap:// without StartTLS is not a TLS connection.
 */

function text(value) {
  return String(value ?? '').trim();
}

export function skipTlsEnabled(value) {
  return value === true;
}

export function tlsModeFromSkip(skip) {
  return skipTlsEnabled(skip) ? 'skip' : 'verify';
}

export function parseLdapTransport(ldapUrl, startTls = false) {
  const raw = text(ldapUrl);
  let protocol = '';
  try {
    protocol = new URL(raw).protocol.toLowerCase();
  } catch {
    protocol = raw.toLowerCase().startsWith('ldaps:')
      ? 'ldaps:'
      : raw.toLowerCase().startsWith('ldap:')
        ? 'ldap:'
        : '';
  }
  const ldaps = protocol === 'ldaps:';
  const ldap = protocol === 'ldap:';
  const useStartTls = ldap && startTls === true;
  const tlsApplicable = ldaps || useStartTls;
  return {
    protocol,
    ldaps,
    ldap,
    startTls: useStartTls,
    tlsApplicable,
    encrypted: tlsApplicable,
    transportLabel: ldaps
      ? 'LDAPS'
      : useStartTls
        ? 'LDAP with StartTLS'
        : ldap
          ? 'Plain LDAP'
          : 'LDAP'
  };
}

export function keycloakSkipTls(data = {}) {
  return skipTlsEnabled(data?.component_config?.rhbk?.skip_tls_verify);
}

export function ldapFederationSkipTls(data = {}) {
  return skipTlsEnabled(data?.component_config?.rhbk?.federation_skip_tls_verify);
}

export function ldapFederationStartTls(data = {}) {
  return data?.component_config?.rhbk?.federation_start_tls === true;
}

export function idmSkipTls(data = {}) {
  return skipTlsEnabled(data?.component_config?.idm?.skip_tls_verify);
}

export function keycloakTlsMode(data = {}) {
  return tlsModeFromSkip(keycloakSkipTls(data));
}

export function ldapFederationTlsRequest(data = {}) {
  const rhbk = data?.component_config?.rhbk || {};
  const transport = parseLdapTransport(rhbk.federation_ldap_url, rhbk.federation_start_tls === true);
  return {
    ...transport,
    mode: transport.tlsApplicable ? tlsModeFromSkip(rhbk.federation_skip_tls_verify) : 'verify',
    skipTls: transport.tlsApplicable && skipTlsEnabled(rhbk.federation_skip_tls_verify)
  };
}

/** Ansible rhbk_verify_ssl is the inverse of Skip TLS. Unset means verify. */
export function rhbkVerifySslFromSkip(skip) {
  return skipTlsEnabled(skip) ? false : true;
}

export function idmValidateCertsFromSkip(skip) {
  return skipTlsEnabled(skip) ? false : true;
}

/**
 * Keycloak LDAP federation TLS knobs.
 * Plain LDAP never sets StartTLS or claims certificate verification.
 */
export function ldapFederationGeneratedTls({ ldapUrl, startTls, skipTls } = {}) {
  const transport = parseLdapTransport(ldapUrl, startTls === true);
  if (!transport.tlsApplicable) {
    return {
      startTls: 'false',
      useTruststoreSpi: 'ldapsOnly',
      tlsApplicable: false
    };
  }
  return {
    startTls: transport.startTls ? 'true' : 'false',
    useTruststoreSpi: skipTlsEnabled(skipTls)
      ? 'never'
      : (transport.startTls ? 'always' : 'ldapsOnly'),
    tlsApplicable: true
  };
}
