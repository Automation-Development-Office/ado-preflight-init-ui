/**
 * Offline Helm render of generated AutoShift values against a local checkout of the
 * pinned upstream chart.
 *
 * What it does:
 *   1. `helm template` the top-level `autoshift` chart with the same value files, in the
 *      same order, the reference Argo CD Application lists:
 *        autoshift/values/global.yaml
 *        <generated>/global.yaml
 *        autoshift/values/clustersets/<profile>.yaml      (unless profile is custom)
 *        <generated>/clusters/<cluster>.yaml
 *   2. Read the two child Applications that chart renders (`autoshift-cluster-config-maps`,
 *      `autoshift-cluster-labels`) and `helm template` the real child charts with the
 *      `valuesObject` each Application carries. That is exactly what Argo CD does.
 *   3. Return the rendered ConfigMaps so a caller can compare them with the generated values.
 *
 * What it never does: install a chart, run `helm dependency update`, contact a cluster, a
 * registry or Git, or write inside the AutoShift checkout. Everything is written to a
 * temporary directory that is removed afterwards.
 *
 * Not rendered here, by design of upstream: the PolicyGenerator policies
 * (`cluster-install`, `disconnected-mirror`, ...) use ACM hub templates that only evaluate
 * on a hub. This harness proves the VALUES are accepted and reach the ConfigMaps. It does
 * not prove the policies converge.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

import { AUTOSHIFT_SCHEMA_REVISION } from '../../src/autoshiftSchema.mjs';
import { scrubMessage } from '../../src/secretGuard.mjs';

export const DEFAULT_CHECKOUT = process.env.AUTOSHIFT_CHECKOUT || '/tmp/autoshift-src/autoshiftv2';

const require = createRequire(import.meta.url);

function loadYamlParser() {
  try {
    return require('js-yaml');
  } catch {
    return null;
  }
}

function run(file, args, options = {}) {
  return execFileSync(file, args, {
    encoding: 'utf8',
    timeout: 60000,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options
  });
}

/**
 * Check the tools and the checkout. Never throws.
 * @returns {{ok: boolean, problems: string[], helm: string, helmVersion: string, checkout: string, commit: string, yaml: object|null}}
 */
export function locateTooling(checkout = DEFAULT_CHECKOUT) {
  const problems = [];
  let helmVersion = '';
  try {
    helmVersion = run('helm', ['version', '--short']).trim();
  } catch {
    problems.push('helm is not installed or not on PATH.');
  }
  const yaml = loadYamlParser();
  if (!yaml) problems.push('js-yaml is not installed (npm install).');

  let commit = '';
  if (!fs.existsSync(path.join(checkout, 'autoshift', 'Chart.yaml'))) {
    problems.push(`No AutoShift checkout at ${checkout}. Clone auto-shift/autoshiftv2 and check out ${AUTOSHIFT_SCHEMA_REVISION.commit.slice(0, 8)}, or set AUTOSHIFT_CHECKOUT.`);
  } else {
    try {
      commit = run('git', ['-C', checkout, 'rev-parse', 'HEAD']).trim();
    } catch {
      problems.push(`${checkout} is not a Git checkout, so its revision cannot be confirmed.`);
    }
    if (commit && commit !== AUTOSHIFT_SCHEMA_REVISION.commit) {
      problems.push(`The checkout is at ${commit.slice(0, 8)}, not the pinned ${AUTOSHIFT_SCHEMA_REVISION.commit.slice(0, 8)}.`);
    }
  }
  return { ok: problems.length === 0, problems, helm: 'helm', helmVersion, checkout, commit, yaml };
}

/**
 * Where a failure came from. Reported with the exact message, never guessed silently.
 *   generated-values     the upstream validators or schema rejected a value we generated
 *   upstream-dependency  the chart could not be built (missing dependency, bad chart)
 *   tooling              helm, js-yaml or the checkout is not usable
 *   unclassified         anything else; the raw message is returned
 */
export function classifyFailure(message) {
  const body = String(message || '');
  if (/validation failed|is not a recognized field|is required|unknown field|does not match|schema/i.test(body)) {
    return 'generated-values';
  }
  if (/dependenc|no repository definition|charts\/|chart.*not found|Chart\.yaml file is missing/i.test(body)) {
    return 'upstream-dependency';
  }
  if (/ENOENT|not found in PATH|command not found/i.test(body)) return 'tooling';
  return 'unclassified';
}

function helmTemplate(helm, release, chartDir, valueFiles, setValues = {}) {
  const args = ['template', release, chartDir];
  valueFiles.forEach((file) => args.push('-f', file));
  Object.entries(setValues).forEach(([key, value]) => args.push('--set', `${key}=${value}`));
  return run(helm, args);
}

const findFile = (files, suffix) => files.find((file) => file.path === suffix || file.path.endsWith(`/${suffix}`));

/**
 * @param {object} input
 * @param {{path: string, content: string}[]} input.files   generateAutoshiftValues().files
 * @param {string} input.clusterName
 * @param {string} input.profile        'managed', 'managed-disconnected', 'sbx' or 'custom'
 * @param {object} [input.tooling]      result of locateTooling()
 * @returns {{ok: boolean, stage?: string, source?: string, message?: string, rendered?: object}}
 */
export function renderGeneratedValues({ files, clusterName, profile, tooling = locateTooling() }) {
  if (!tooling.ok) {
    return { ok: false, stage: 'tooling', source: 'tooling', message: tooling.problems.join(' ') };
  }
  const yaml = tooling.yaml;
  const chartRoot = path.join(tooling.checkout, 'autoshift');
  const globalFile = findFile(files, 'global.yaml');
  const clusterFile = findFile(files, `clusters/${clusterName}.yaml`);
  if (!globalFile || !clusterFile) {
    return { ok: false, stage: 'input', source: 'generated-values', message: 'The generated files do not include global.yaml and the cluster file.' };
  }

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'autoshift-render-'));
  try {
    const writeFile = (name, content) => {
      const target = path.join(work, name);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
      return target;
    };
    const valueFiles = [path.join(chartRoot, 'values', 'global.yaml'), writeFile('site/global.yaml', globalFile.content)];
    if (profile && profile !== 'custom') {
      valueFiles.push(path.join(chartRoot, 'values', 'clustersets', `${profile}.yaml`));
    }
    valueFiles.push(writeFile(`site/clusters/${clusterName}.yaml`, clusterFile.content));

    let top;
    try {
      top = helmTemplate(tooling.helm, 'autoshift', chartRoot, valueFiles, {
        autoshiftGitRepo: 'https://git.example.com/autoshiftv2.git',
        autoshiftGitBranchTag: 'main'
      });
    } catch (error) {
      const message = scrubMessage(String(error.stderr || error.message));
      return { ok: false, stage: 'autoshift chart', source: classifyFailure(message), message };
    }

    const docs = yaml.loadAll(top).filter(Boolean);
    const applications = Object.fromEntries(docs.filter((doc) => doc.kind === 'Application').map((doc) => [doc.metadata.name, doc]));
    const appSet = docs.find((doc) => doc.kind === 'ApplicationSet');
    const children = {
      configMaps: ['autoshift-cluster-config-maps', 'cluster-config-maps'],
      labels: ['autoshift-cluster-labels', 'cluster-labels']
    };
    const configMaps = {};
    for (const [key, [applicationName, chartName]] of Object.entries(children)) {
      const application = applications[applicationName];
      const valuesObject = application?.spec?.sources?.[0]?.helm?.valuesObject;
      if (!valuesObject) {
        return { ok: false, stage: `${applicationName} application`, source: 'upstream-dependency', message: `The autoshift chart did not render ${applicationName} with a valuesObject.` };
      }
      const valuesPath = writeFile(`child/${chartName}.json`, JSON.stringify(valuesObject));
      let out;
      try {
        out = helmTemplate(tooling.helm, chartName, path.join(tooling.checkout, 'policies', 'stable', chartName), [valuesPath]);
      } catch (error) {
        const message = scrubMessage(String(error.stderr || error.message));
        return { ok: false, stage: `${chartName} chart`, source: classifyFailure(message), message };
      }
      configMaps[key] = yaml.loadAll(out).filter((doc) => doc && doc.kind === 'ConfigMap');
    }

    const byName = (list, name) => list.find((doc) => doc.metadata.name === name);
    const clusterConfigMap = byName(configMaps.configMaps, `managed-cluster-config.${clusterName}`);
    const clusterLabelMap = byName(configMaps.labels, `managed-cluster.${clusterName}`);
    const clusterSetConfigs = {};
    for (const doc of configMaps.configMaps) {
      const match = doc.metadata.name.match(/^cluster-set-config\.(.+)$/);
      if (match) clusterSetConfigs[match[1]] = JSON.parse(doc.data.config);
    }
    return {
      ok: true,
      rendered: {
        applicationSet: appSet?.metadata?.name || '',
        applications: Object.keys(applications),
        clusterConfig: clusterConfigMap ? JSON.parse(clusterConfigMap.data.config) : null,
        clusterLabels: clusterLabelMap ? JSON.parse(clusterLabelMap.data.labels) : null,
        clusterSetConfigs,
        configMapNames: [...configMaps.configMaps, ...configMaps.labels].map((doc) => doc.metadata.name)
      }
    };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/**
 * Compare the rendered ConfigMaps with what was generated.
 * @returns {{ok: boolean, problems: string[]}}
 */
export function compareWithGenerated({ files, clusterName, rendered, yaml }) {
  const problems = [];
  const clusterFile = findFile(files, `clusters/${clusterName}.yaml`);
  const doc = yaml.load(clusterFile.content);
  const cluster = doc?.clusters?.[clusterName] || {};
  const expectedConfig = cluster.config || {};
  const expectedLabels = Object.fromEntries(
    Object.entries(cluster.labels || {}).map(([key, value]) => [`autoshift.io/${key}`, String(value)])
  );

  if (!rendered.clusterConfig) {
    problems.push(`No ConfigMap managed-cluster-config.${clusterName} was rendered.`);
  } else if (JSON.stringify(sortKeys(rendered.clusterConfig)) !== JSON.stringify(sortKeys(expectedConfig))) {
    problems.push(`The rendered cluster config for ${clusterName} differs from the generated config.`);
  }
  if (Object.keys(expectedLabels).length) {
    if (!rendered.clusterLabels) {
      problems.push(`No ConfigMap managed-cluster.${clusterName} was rendered.`);
    } else {
      for (const [key, value] of Object.entries(expectedLabels)) {
        if (rendered.clusterLabels[key] !== value) problems.push(`Label ${key} did not reach the rendered labels.`);
      }
    }
  }
  return { ok: problems.length === 0, problems };
}

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys(value[key])]));
  }
  return value;
}
