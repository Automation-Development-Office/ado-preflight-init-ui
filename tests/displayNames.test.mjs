import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACRONYM_TOKENS,
  DISPLAY_NAMES,
  SHORT_DISPLAY_NAMES,
  displayName,
  hasBrokenAcronymCasing,
  shortDisplayName,
  titleCaseIdentifier
} from '../src/displayNames.mjs';
import { friendlyRoleName } from '../src/docsCatalog.mjs';

test('short catalog titles use correct acronym capitalization', () => {
  assert.equal(shortDisplayName('aap'), 'AAP Configuration');
  assert.equal(shortDisplayName('acm'), 'ACM Operator');
  assert.equal(shortDisplayName('acs'), 'ACS Security');
  assert.equal(shortDisplayName('idm'), 'IdM');
  assert.equal(shortDisplayName('gitops'), 'OpenShift GitOps');
  assert.ok(!hasBrokenAcronymCasing(shortDisplayName('aap')));
  assert.ok(!hasBrokenAcronymCasing(shortDisplayName('acm')));
  assert.ok(!hasBrokenAcronymCasing(shortDisplayName('acs')));
});

test('full display names keep product branding without broken acronyms', () => {
  assert.equal(displayName('aap'), 'Ansible Automation Platform (AAP)');
  assert.equal(displayName('acm'), 'Red Hat Advanced Cluster Management (ACM)');
  assert.equal(displayName('acs'), 'Red Hat Advanced Cluster Security (ACS)');
  assert.equal(DISPLAY_NAMES.aap, displayName('aap'));
  assert.ok(Object.keys(SHORT_DISPLAY_NAMES).length >= 3);
});

test('titleCaseIdentifier never produces Aap/Acm/Acs/Ocp/Rhel/Idm', () => {
  for (const [raw, expected] of Object.entries(ACRONYM_TOKENS)) {
    assert.equal(titleCaseIdentifier(raw), expected, raw);
  }
  assert.equal(titleCaseIdentifier('aap_configuration'), 'AAP Configuration');
  assert.equal(titleCaseIdentifier('acm_operator'), 'ACM Operator');
  assert.equal(titleCaseIdentifier('acs_security'), 'ACS Security');
  assert.equal(titleCaseIdentifier('ocp_virtualization'), 'OCP Virtualization');
  assert.equal(titleCaseIdentifier('rhel_repos'), 'RHEL Repos');
  assert.equal(titleCaseIdentifier('idm_server'), 'IdM Server');
  assert.equal(titleCaseIdentifier('rhacs_policy'), 'RHACS Policy');
  assert.equal(titleCaseIdentifier('gitops_sync'), 'GitOps Sync');
  assert.ok(!hasBrokenAcronymCasing(titleCaseIdentifier('aap')));
  assert.ok(!hasBrokenAcronymCasing(titleCaseIdentifier('acs_report')));
});

test('docs friendlyRoleName / humanize fallback preserves acronyms', () => {
  assert.equal(friendlyRoleName('aap_configuration'), 'AAP Configuration');
  assert.equal(friendlyRoleName('acs_report'), 'ACS Vulnerability Reports');
  assert.equal(friendlyRoleName('acm'), 'Advanced Cluster Management');
  // Unknown role ids must not title-case into Aap/Acm/Acs.
  assert.equal(friendlyRoleName('acs_custom_policy'), 'ACS Custom Policy');
  assert.ok(!hasBrokenAcronymCasing(friendlyRoleName('aap_unknown_helper')));
});
