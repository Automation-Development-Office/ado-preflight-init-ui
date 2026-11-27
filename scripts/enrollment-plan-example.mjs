#!/usr/bin/env node
/**
 * Print example ACM enrollment plans and simulations (Milestone 3A, Phase 1).
 *
 *   node scripts/enrollment-plan-example.mjs [auto|manual|existing|blocked|failure]
 *
 * Offline and read-only: it builds a plan from a made-up healthy hub (the fixtures the tests
 * use) and prints it. No network, no cluster, no file is written. The numbers and names are
 * examples, not a lab.
 */
import {
  buildEnrollmentPlan, enrollmentInputsFromForm, evaluateEnrollmentPrerequisites, serializePlan, simulateEnrollment
} from '../src/acmEnrollment.mjs';
import { READY_ATTEST, discoveryFrom, formData, healthyProbes, managedCluster } from '../tests/helpers/enrollmentFixtures.mjs';

const scenarios = {
  auto: () => ({ data: formData({ attest: READY_ATTEST }), probes: healthyProbes() }),
  manual: () => ({ data: formData({ importMethod: 'manual', attest: READY_ATTEST }), probes: healthyProbes() }),
  existing: () => ({ data: formData({ attest: READY_ATTEST }), probes: healthyProbes({ clusters: [managedCluster()] }) }),
  blocked: () => ({ data: formData({ clusterSet: 'managed' }), probes: healthyProbes({ sets: ['other'], controllerPods: [] }) }),
  failure: () => ({ data: formData({ attest: READY_ATTEST }), probes: healthyProbes(), failAt: 'create-managed-cluster' })
};

const name = process.argv[2] || 'auto';
if (!scenarios[name]) {
  console.error(`Unknown scenario ${name}. Use: ${Object.keys(scenarios).join(', ')}`);
  process.exit(2);
}
const { data, probes, failAt } = scenarios[name]();
const inputs = enrollmentInputsFromForm(data);
const discovery = discoveryFrom(probes);
const prerequisites = evaluateEnrollmentPrerequisites({ inputs, discovery });
const plan = buildEnrollmentPlan({ inputs, discovery, prerequisites });
const simulation = simulateEnrollment(plan, { failAt });

console.log(`# scenario: ${name}\n`);
console.log('## prerequisites');
for (const entry of prerequisites.items) console.log(`${entry.state.padEnd(11)} ${entry.basis.padEnd(9)} ${entry.id}`);
console.log(`overall: ${prerequisites.state}\n`);
console.log('## plan');
process.stdout.write(serializePlan(plan));
console.log('\n## simulation');
console.log(simulation.label);
console.log(`outcome: ${simulation.outcome}`);
for (const action of simulation.actions) console.log(`${String(action.order).padStart(2)}. SIMULATED ${action.status.padEnd(20)} ${action.stage}`);
console.log(simulation.message);
