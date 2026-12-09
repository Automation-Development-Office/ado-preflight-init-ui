/**
 * Registry trust for a disconnected install (O2).
 *
 * What this checks, locally, with no network:
 *   - every certificate in the additional trust bundle parses (PEM, X.509)
 *   - none is expired or not yet valid, and none expires soon
 *   - a bundle holds public certificates only (a private key is refused)
 *   - the same certificate is not pasted twice
 *   - when the bundle holds a server (leaf) certificate, it names the mirror registry host
 *
 * What it cannot check, and says so:
 *   - that the registry presents a certificate this bundle verifies
 *   - that the registry is reachable, or that DNS resolves it
 *   A CA certificate carries no host name. Whether the registry's own certificate was issued
 *   by it needs a TLS connection, which Preflight does not make. That row is "not checked".
 *
 * Declaring "my registry certificate is publicly trusted" is a statement. It is reported as a
 * warning and never as a pass.
 *
 * TLS verification is never turned off. Nothing here, and nothing Preflight writes, carries a
 * skip-TLS switch.
 *
 * Node only (node:crypto). No file, no socket, no process. Nothing it returns holds certificate
 * text: it returns counts, roles, dates and SHA-256 fingerprints of public certificates.
 */

import crypto from 'node:crypto';
import { scanForSecrets } from './secretGuard.mjs';
import { installConfigRules } from './openshiftReleaseMatrix.mjs';
import { hostnameOf } from './imageContentSources.mjs';

const EXPIRY_WARNING_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const text = (value) => String(value ?? '').trim();

export const TRUST_POLICIES = Object.freeze(['Proxyonly', 'Always']);
export { hostnameOf };

/** An IPv4 or IPv6 literal (no name lookup, no socket). */
function isIpLiteral(host) {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || (host.includes(':') && /^[0-9A-Fa-f:.]+$/.test(host));
}

function fingerprint(cert) {
  return cert.fingerprint256.replace(/:/g, '').toLowerCase();
}

/**
 * @param {string} bundleText  PEM text
 * @param {{ hosts?: string[], now?: Date }} [options]  `hosts` are mirror registry hosts (host[:port])
 * @returns {{
 *   errors: string[], warnings: string[],
 *   certificates: Array<{ role: 'ca'|'server', notBefore: string, notAfter: string, sha256: string, coversHosts: string[] }>,
 *   count: number,   PEM blocks found (unique certificates are in `certificates`)
 *   hostChecks: Array<{ host: string, status: 'pass'|'fail'|'not_checked', detail: string }>
 * }}
 */
export function analyzeTrustBundle(bundleText, { hosts = [], now = new Date() } = {}) {
  const errors = [];
  const warnings = [];
  const certificates = [];
  const body = text(bundleText);
  const hostnames = [...new Set(hosts.map(hostnameOf).filter(Boolean))];
  if (!body) return { errors, warnings, certificates, count: 0, hostChecks: [] };
  if (scanForSecrets(body).includes('a private key block')) {
    errors.push('The additional trust bundle contains a private key. Remove it: a trust bundle holds public certificates only.');
    return { errors, warnings, certificates, count: 0, hostChecks: [] };
  }
  const blocks = body.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) || [];
  if (!blocks.length) {
    errors.push('The additional trust bundle has no PEM certificate ("-----BEGIN CERTIFICATE-----"). Paste the CA certificate of the mirror registry.');
    return { errors, warnings, certificates, count: 0, hostChecks: [] };
  }

  let unreadable = 0;
  let expired = 0;
  let notYet = 0;
  let soon = 0;
  let duplicates = 0;
  const seen = new Set();
  const parsed = [];
  blocks.forEach((block) => {
    let cert;
    try {
      cert = new crypto.X509Certificate(block);
    } catch {
      unreadable += 1;
      return;
    }
    const print = fingerprint(cert);
    if (seen.has(print)) {
      duplicates += 1;
      return;
    }
    seen.add(print);
    const from = new Date(cert.validFrom);
    const to = new Date(cert.validTo);
    if (to.getTime() < now.getTime()) expired += 1;
    else if (from.getTime() > now.getTime()) notYet += 1;
    else if (to.getTime() - now.getTime() < EXPIRY_WARNING_DAYS * DAY_MS) soon += 1;
    parsed.push(cert);
    const coversHosts = hostnames.filter((host) => (isIpLiteral(host) ? cert.checkIP(host) : cert.checkHost(host)));
    certificates.push({
      role: cert.ca ? 'ca' : 'server',
      notBefore: from.toISOString(),
      notAfter: to.toISOString(),
      sha256: print,
      coversHosts
    });
  });

  const plural = (n) => `${n} certificate${n === 1 ? '' : 's'}`;
  if (unreadable) errors.push(`The additional trust bundle has ${plural(unreadable)} that cannot be read. Check the PEM text.`);
  if (expired) errors.push(`The additional trust bundle has ${plural(expired)} that has expired.`);
  if (notYet) warnings.push(`The additional trust bundle has ${plural(notYet)} that is not valid yet. Check the clock on this host and on the nodes.`);
  if (soon) warnings.push(`The additional trust bundle has ${plural(soon)} that expires within ${EXPIRY_WARNING_DAYS} days.`);
  if (duplicates) warnings.push(`The additional trust bundle repeats ${plural(duplicates)}. The duplicates add nothing.`);

  // Host names. Only a server certificate can name a host.
  const hostChecks = [];
  const servers = certificates.filter((entry) => entry.role === 'server');
  hostnames.forEach((host) => {
    if (!certificates.length) return;
    if (servers.length) {
      const covered = servers.some((entry) => entry.coversHosts.includes(host));
      if (covered) {
        hostChecks.push({ host, status: 'pass', detail: `A server certificate in the bundle names ${host}.` });
      } else {
        hostChecks.push({ host, status: 'fail', detail: `The bundle holds a server certificate but none of them names ${host}. Check the certificate is for this registry host.` });
        errors.push(`The additional trust bundle holds a server certificate that does not name the mirror registry host "${host}".`);
      }
    } else {
      hostChecks.push({
        host,
        status: 'not_checked',
        detail: `The bundle holds only CA certificates, which carry no host name. Whether the registry certificate for ${host} was issued by one of them needs a TLS connection. Not checked.`
      });
    }
  });

  return { errors, warnings, certificates, count: blocks.length, hostChecks };
}

/**
 * Which additionalTrustBundlePolicy to write.
 *
 * Preflight writes Proxyonly or Always only when the form says so. It never chooses Always for
 * you (O2.1): Red Hat documents the parameter and its two values, but nothing Preflight has read
 * says which one a given disconnected install needs, because that depends on whether the
 * cluster uses a proxy and on what must trust the mirror CA after installation. Earlier
 * Preflight versions wrote Always automatically for a disconnected install with a trust bundle.
 * A saved form that left the policy automatic now omits it (installer default Proxyonly) and
 * says so, so the change is visible and nothing is switched on silently.
 *
 * @param {object} args
 * @param {object} args.profile      release profile (src/openshiftReleaseMatrix.mjs)
 * @param {boolean} args.disconnected
 * @param {boolean} args.hasBundle
 * @param {string} [args.requested]  the form value: '' (automatic), Proxyonly or Always
 * @returns {{
 *   value: string|null, source: 'form'|'omitted', decisionNeeded: boolean,
 *   warnings: string[], errors: string[]
 * }}
 *   `value` null means the field is left out and the installer default (Proxyonly) applies.
 *   `decisionNeeded` is true when a disconnected install has a bundle and the policy was left
 *   automatic: the person has not decided, and the readiness result says so.
 */
export function resolveTrustPolicy({ profile, disconnected, hasBundle, requested = '' }) {
  const rules = installConfigRules(profile);
  const warnings = [];
  const errors = [];
  const asked = text(requested);
  const normalized = TRUST_POLICIES.find((policy) => policy.toLowerCase() === asked.toLowerCase()) || '';
  const omitted = (decisionNeeded = false) => ({ value: null, source: 'omitted', decisionNeeded, warnings, errors });
  if (asked && !normalized) {
    errors.push(`Trust bundle policy "${asked}" is not one the installer reads. Use Proxyonly or Always, or leave it automatic.`);
    return omitted();
  }
  if (!hasBundle) {
    if (normalized) warnings.push('A trust bundle policy is set but there is no additional trust bundle, so the policy is not written.');
    return omitted();
  }
  if (!rules.trustPolicyConfigurable) {
    if (normalized && normalized !== rules.trustPolicyDefault) {
      warnings.push(`This release always uses ${rules.trustPolicyDefault}. The ${normalized} setting is not written.`);
    }
    return omitted();
  }
  if (normalized) return { value: normalized, source: 'form', decisionNeeded: false, warnings, errors };
  if (disconnected) {
    warnings.push(`additionalTrustBundlePolicy is not written, so the installer default (${rules.trustPolicyDefault}) applies. Preflight does not choose Always for you: whether this install needs it depends on whether the cluster uses a proxy and on what must trust the mirror CA after installation, which Preflight cannot read. Choose Proxyonly or Always in the form to decide. Earlier Preflight versions wrote Always automatically here.`);
    return omitted(true);
  }
  // Connected with a bundle (for a proxy): the installer default is what was always meant.
  return omitted();
}
