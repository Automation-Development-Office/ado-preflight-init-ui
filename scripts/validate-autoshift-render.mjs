#!/usr/bin/env node
/**
 * Render the generated AutoShift values (Options B and C, connected and disconnected)
 * against a local checkout of the pinned upstream chart, offline.
 *
 *   node scripts/validate-autoshift-render.mjs [--json]
 *   AUTOSHIFT_CHECKOUT=/path/to/autoshiftv2 node scripts/validate-autoshift-render.mjs
 *
 * Exit codes: 0 all rendered and matched, 1 a case failed, 2 tooling or checkout missing.
 * Read-only: no install, no cluster, no network, nothing written under the checkout.
 */

import { generateAutoshiftValues } from '../src/autoshiftValues.mjs';
import {
  FIXTURE_CASES,
  FIXTURE_CLUSTER,
  fixtureSource
} from './lib/autoshiftFixtures.mjs';
import {
  compareWithGenerated,
  locateTooling,
  renderGeneratedValues
} from './lib/autoshiftRender.mjs';

const asJson = process.argv.includes('--json');
const tooling = locateTooling();
const report = { checkout: tooling.checkout, commit: tooling.commit, helm: tooling.helmVersion, tooling: tooling.problems, cases: [] };

if (!tooling.ok) {
  if (asJson) console.log(JSON.stringify(report, null, 2));
  else {
    console.error('Cannot render:');
    tooling.problems.forEach((problem) => console.error(`  - ${problem}`));
  }
  process.exit(2);
}

function renderCase({ id, method, disconnected }, { createCluster = false, bogus = false } = {}) {
  const source = fixtureSource(method, disconnected);
  const generated = generateAutoshiftValues(source);
  if (!generated.ok) return { id, ok: false, stage: 'generate', source: 'generated-values', message: generated.errors.join(' ') };
  let files = generated.files;
  if (createCluster) {
    files = files.map((file) => (file.path.endsWith(`clusters/${FIXTURE_CLUSTER}.yaml`)
      ? {
        ...file,
        content: file.content
          .replace("createCluster: 'false'", `createCluster: 'true'${bogus ? '\n        bogusKey: 1' : ''}`)
      }
      : file));
  }
  const profile = source.openshift.agent_installer.autoshift.profile;
  const rendered = renderGeneratedValues({ files, clusterName: FIXTURE_CLUSTER, profile, tooling });
  if (!rendered.ok) return { id, ...rendered };
  const compared = compareWithGenerated({ files, clusterName: FIXTURE_CLUSTER, rendered: rendered.rendered, yaml: tooling.yaml });
  return {
    id,
    ok: compared.ok,
    stage: 'compare',
    message: compared.problems.join(' '),
    applicationSet: rendered.rendered.applicationSet,
    configMaps: rendered.rendered.configMapNames
  };
}

for (const item of FIXTURE_CASES) {
  report.cases.push(renderCase(item));
}
// Upstream validates a cluster install only when createCluster is 'true'. Prove it passes
// when it is, and that the validator is live by breaking one value.
const optionC = FIXTURE_CASES.find((item) => item.method === 'autoshift' && !item.disconnected);
report.cases.push({ ...renderCase(optionC, { createCluster: true }), id: 'option-c-connected-createCluster-true' });
const control = renderCase(optionC, { createCluster: true, bogus: true });
report.cases.push({
  id: 'negative-control (must fail)',
  ok: control.ok === false && control.source === 'generated-values' && /bogusKey/.test(String(control.message)),
  stage: control.stage,
  message: control.ok
    ? 'The broken value was accepted, so the validator is not proof of anything.'
    : (/bogusKey/.test(String(control.message)) ? control.message : `Rejected, but not for the broken value: ${control.message}`),
  expectedFailure: true
});

const failed = report.cases.filter((item) => !item.ok);
if (asJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`AutoShift checkout ${tooling.commit.slice(0, 8)}  ${tooling.helmVersion}`);
  for (const item of report.cases) {
    const detail = item.expectedFailure
      ? `rejected as expected (${item.stage}): ${String(item.message).split('\n').find((line) => line.trim()) || ''}`
      : (item.ok ? 'rendered, ConfigMaps match the generated values' : `FAILED at ${item.stage} [${item.source || 'compare'}]: ${item.message}`);
    console.log(`${item.ok ? 'PASS' : 'FAIL'}  ${item.id}  ${detail}`);
  }
}
process.exit(failed.length ? 1 : 0);
