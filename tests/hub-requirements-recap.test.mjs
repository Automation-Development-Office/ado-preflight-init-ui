import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  describeHubRequirementsRecap,
  hubRequirementsRecapLine,
  HUB_REQUIREMENTS_RECAP_HUB_NAMES,
  HUB_REQUIREMENTS_RECAP_TYPE_DIR,
  HUB_REQUIREMENTS_RECAP_MISSING,
  HUB_REQUIREMENTS_RECAP_VARS_ONLY
} from '../src/hubRequirementsRecap.mjs';

const HUB_REQUIREMENTS = `---
# Controller project sync installs from Hub/Galaxy — no vendored collection trees in git.
collections:
  - name: infra.automation_development_office
  - name: kubernetes.core
# ado-preflight-dependency-refresh: 2026-12-21T13:05:15.267Z
`;

test('Hub publish flags do not decide requirements recap text', () => {
  assert.equal(
    describeHubRequirementsRecap({ requirementsText: HUB_REQUIREMENTS }),
    HUB_REQUIREMENTS_RECAP_HUB_NAMES
  );
});

test('generated type:dir requirements are reported from the file, not publish flags', () => {
  const vendored = `collections:\n  - name: infra.automation_development_office\n    type: dir\n    source: ./infra-automation_development_office\n`;
  assert.equal(
    describeHubRequirementsRecap({ requirementsText: vendored }),
    HUB_REQUIREMENTS_RECAP_TYPE_DIR
  );
});

test('vars-only runs skip requirements generation', () => {
  assert.equal(
    describeHubRequirementsRecap({ requirementsText: HUB_REQUIREMENTS, varsOnly: true }),
    HUB_REQUIREMENTS_RECAP_VARS_ONLY
  );
});

test('missing generated requirements.yml is reported as not generated', () => {
  assert.equal(
    describeHubRequirementsRecap({ requirementsText: '' }),
    HUB_REQUIREMENTS_RECAP_MISSING
  );
});

test('recap line reads the generated repo file and ignores hub publish flags', () => {
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-req-recap-'));
  fs.mkdirSync(path.join(repoDir, 'collections'));
  fs.writeFileSync(path.join(repoDir, 'collections', 'requirements.yml'), HUB_REQUIREMENTS);
  const line = hubRequirementsRecapLine({
    aap: {
      hub_publish_ado_collection: false,
      hub_publish_preflight_collections: false
    },
    git: { vars_only: false }
  }, repoDir);
  assert.equal(line, `AAP Hub/Galaxy requirements.yml: ${HUB_REQUIREMENTS_RECAP_HUB_NAMES}`);
  fs.rmSync(repoDir, { recursive: true, force: true });
});
