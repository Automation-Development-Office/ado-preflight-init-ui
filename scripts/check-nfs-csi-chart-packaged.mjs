#!/usr/bin/env node
/**
 * Packaging gate: required bundled NFS CSI chart must exist in collections/.
 * Host-side only — does not touch pods or Git.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  NFS_CSI_DEFAULT_CHART_VERSION,
  validatePackagedNfsCsiCharts
} from '../src/nfsCsiChartAvailability.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const result = validatePackagedNfsCsiCharts(path.join(root, 'collections'), {
  requiredVersion: NFS_CSI_DEFAULT_CHART_VERSION
});

if (!result.ok) {
  console.error(`NFS CSI chart packaging check FAILED: ${result.error}`);
  process.exit(1);
}

console.log(
  `NFS CSI chart packaging OK: ${result.requiredVersion} in ${path.basename(result.tarPath)} `
  + `(${result.charts.map((c) => c.version).join(', ')})`
);
