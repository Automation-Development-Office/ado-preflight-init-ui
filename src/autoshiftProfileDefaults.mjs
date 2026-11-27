/**
 * Values a shipped AutoShift profile carries that this installation did not choose.
 *
 * AutoShift merges a cluster's values, then its clusterset's, then the global defaults,
 * and the first one that sets a key wins (policy-rendered-config-maps.yaml; verified by
 * rendering the pinned chart). A key the generated cluster file does not set therefore
 * comes from the profile, whatever the profile author meant it for.
 *
 * Two shipped profiles carry values that are wrong for most installations:
 *
 *   managed-disconnected  an example site called "site1": mirror host, CA ConfigMap, image
 *                         mirror mappings, operator catalog, placeholder release signatures,
 *                         and version labels. Most are infrastructure addresses. Applying
 *                         them to another site points the cluster at a registry that does
 *                         not exist for it.
 *   managed, sbx          `openshift-version: '4.22.18'`, a concrete patch version. AutoShift
 *                         reads it as the target version, and it only acts on it when
 *                         `openshift-upgrade` is 'true' (docs/ocp-upgrade.md).
 *
 * The table below is copied from `autoshift/values/clustersets/*.yaml` at the pinned
 * revision (afa72330). Preflight does not rewrite the upstream chart or the profile.
 * It reports what would be inherited, blocks when that is site infrastructure, and lets
 * a person say they have replaced or reviewed it.
 *
 * Pure. No I/O.
 */

import { parseImageContentSources, usableImageContentSources } from './imageContentSources.mjs';

export const PROFILE_EXAMPLE_REVISION = 'afa72330a2d9e09cc51dbd2ebed96345e0f863bc';

/**
 * severity 'block'  site infrastructure: wrong for any other site
 * severity 'warn'   a version or channel the person should look at
 * covered           how the generated cluster file overrides it, or null when it never does
 */
export const PROFILE_EXAMPLES = Object.freeze({
  'managed-disconnected': {
    site: 'site1',
    entries: [
      { id: 'mirror-host', label: 'mirror registry host (registry.site1.example.com:8443)', severity: 'block', covered: 'mirrorHost' },
      { id: 'mirror-ca', label: 'mirror CA ConfigMap (site1-mirror-ca)', severity: 'block', covered: 'mirrorCa' },
      { id: 'mirrors', label: 'image mirror mappings (including the hub registry redirect)', severity: 'block', covered: 'mirrors' },
      { id: 'tag-mirrors', label: 'tag mirror mapping for ocp-release', severity: 'block', covered: null },
      { id: 'catalogs', label: 'operator catalog (redhat-operator-index, tag v4.22)', severity: 'block', covered: null },
      { id: 'release-signatures', label: 'release signatures (placeholder digests)', severity: 'block', covered: null },
      { id: 'openshift-version', label: 'label openshift-version 4.22.18', severity: 'warn', covered: 'label:openshift-version' },
      { id: 'upgrade-channel', label: 'label openshift-upgrade-channel stable-4.22', severity: 'warn', covered: 'label:openshift-upgrade-channel' }
    ]
  },
  managed: {
    site: null,
    entries: [
      { id: 'openshift-version', label: 'label openshift-version 4.22.18', severity: 'warn', covered: 'label:openshift-version' }
    ]
  },
  sbx: {
    site: null,
    entries: [
      { id: 'openshift-version', label: 'label openshift-version 4.22.18', severity: 'warn', covered: 'label:openshift-version' }
    ]
  }
});

function text(value) {
  return String(value ?? '').trim();
}

/** Keys of `key: value` lines. Values are not read. */
export function labelKeys(labelText) {
  return new Set(
    text(labelText)
      .split('\n')
      .map((line) => /^\s*([A-Za-z0-9][A-Za-z0-9._/-]*)\s*:/.exec(line)?.[1])
      .filter(Boolean)
  );
}

/**
 * What the form already overrides: the same three things the values generator writes into
 * the cluster file when Disconnected is on.
 */
export function coverageFromForm(agent, cfg, { disconnected = false } = {}) {
  const usable = disconnected ? usableImageContentSources(parseImageContentSources(agent?.disconnected_registry)) : [];
  return {
    mirrorHost: usable.length > 0,
    mirrorCa: Boolean(text(cfg?.mirror_ca_ref_name)) && usable.length > 0,
    mirrors: usable.length > 0
  };
}

/**
 * What this cluster would inherit.
 *
 * A cluster inherits a profile only when its ClusterSet is the clusterset the profile file
 * defines, which has the profile's name. A `custom` profile or any other ClusterSet
 * inherits nothing from the shipped files.
 *
 * @returns {{ inherits: boolean, site: string|null, blocking: object[], warnings: object[] }}
 */
export function profileInheritance({ profile, clusterSet, labelText = '', covered = {} } = {}) {
  const definition = PROFILE_EXAMPLES[text(profile)];
  if (!definition || text(clusterSet) !== text(profile)) {
    return { inherits: false, site: null, blocking: [], warnings: [] };
  }
  const keys = labelKeys(labelText);
  const inherited = definition.entries.filter((entry) => {
    if (entry.covered === null) return true;
    if (entry.covered.startsWith('label:')) return !keys.has(entry.covered.slice('label:'.length));
    return !covered[entry.covered];
  });
  return {
    inherits: true,
    site: definition.site,
    blocking: inherited.filter((entry) => entry.severity === 'block'),
    warnings: inherited.filter((entry) => entry.severity === 'warn')
  };
}

/**
 * The messages for a person. None of them quotes a form value: the labels named are the
 * upstream profile's, not the user's.
 *
 * Without `reviewed`, inherited site infrastructure is an error. With it, a warning that
 * says the person took responsibility.
 */
export function profileInheritanceMessages(result, { profile, reviewed = false } = {}) {
  const errors = [];
  const warnings = [];
  if (!result.inherits) return { errors, warnings };

  if (result.blocking.length) {
    const list = result.blocking.map((entry) => entry.label).join('; ');
    const base = `The "${profile}" profile ships example values for another site (${result.site}) that this cluster would inherit because its ClusterSet is "${profile}" and the generated values do not set them: ${list}.`;
    if (reviewed) {
      warnings.push(`${base} You confirmed the profile's example values were replaced or reviewed. Preflight cannot check that.`);
    } else {
      errors.push(`${base} Choose the "custom" profile and supply your own values, or copy the profile into your values repository, replace those values, and tick "I replaced or reviewed the profile's example values".`);
    }
  }
  if (result.warnings.length) {
    const list = result.warnings.map((entry) => entry.label).join('; ');
    warnings.push(`The "${profile}" profile sets ${list}. This cluster inherits it unless its labels set it. AutoShift treats openshift-version as the target version and acts on it only when openshift-upgrade is 'true'. Set the label here, or review the profile before enabling upgrades.`);
  }
  return { errors, warnings };
}
